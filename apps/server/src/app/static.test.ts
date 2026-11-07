import { echoResponseSchema, errorResponseSchema } from "@lnm/shared";
import type { Express } from "express";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// SC-1's automated half (07-01, D-03 same-origin production serving): the SAME app
// composition is driven over real HTTP (echo.routes.test.ts harness) in BOTH env shapes.
// env.ts parses process.env ONCE at module import (and exits on failure), so each shape
// stubs process.env, calls vi.resetModules(), and dynamically re-imports createApp —
// the STATIC_ROOT env key, NOT a NODE_ENV mutation, is the testable production gate
// (07-PATTERNS assignment 2).
//
// Production shape: NODE_ENV=production + STATIC_ROOT=<fixture dist> must serve the built
// SPA (index at /, deep links through /{*splat}, hashed assets via express.static), keep
// unmatched /api/* on the shared JSON 404 contract (never HTML — Pitfall 3/T-07-03), and
// trust exactly one proxy hop (T-07-01/T-07-02: req.ip feeds the per-IP OTP windows).
// Dev shape: no STATIC_ROOT — behavior is byte-for-byte unchanged (no statics, no
// fallback, no trust proxy; the Vite proxy flow stays untouched).

const INDEX_HTML =
  '<!doctype html><html><head><title>mp-static-fixture</title></head><body><div id="root">fixture-index</div></body></html>';
const APP_JS = "console.log('mp-static-fixture-asset');\n";

let staticRoot: string;

// The composition module (src/app.ts — one level up from this directory) is re-imported,
// never statically imported: env.ts parses process.env exactly once per module evaluation,
// so each env shape must re-evaluate the whole import graph after vi.resetModules() and
// THEN dynamically import createApp with its own stubbed process.env.
async function importCreateApp(): Promise<Express> {
  vi.resetModules();
  const { createApp } = await import("../app");
  return createApp();
}

async function startServer(
  app: Express,
): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (addr === null || typeof addr === "string") {
        reject(new Error("no port assigned"));
        return;
      }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("production shape (NODE_ENV=production + STATIC_ROOT set)", () => {
  let app: Express;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    staticRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mp-static-fixture-"));
    fs.writeFileSync(path.join(staticRoot, "index.html"), INDEX_HTML);
    fs.mkdirSync(path.join(staticRoot, "assets"));
    fs.writeFileSync(path.join(staticRoot, "assets", "app.js"), APP_JS);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("STATIC_ROOT", staticRoot);
    app = await importCreateApp();
    ({ server, baseUrl } = await startServer(app));
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.unstubAllEnvs();
    fs.rmSync(staticRoot, { recursive: true, force: true });
  });

  it("serves the built SPA at / — index.html, 200 text/html", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe(INDEX_HTML);
  });

  it("resolves deep links like /chats/abc through the /{*splat} fallback to index.html", async () => {
    const res = await fetch(`${baseUrl}/chats/abc`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toBe(INDEX_HTML);
  });

  it("serves hashed assets from the dist root via express.static (not just the fallback)", async () => {
    const res = await fetch(`${baseUrl}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(APP_JS);
  });

  it("answers unmatched /api/* with the shared JSON 404 contract — never HTML (Pitfall 3, T-07-03)", async () => {
    const res = await fetch(`${baseUrl}/api/nonexistent`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = errorResponseSchema.parse(await res.json());
    expect(body.error.code).toBe("NOT_FOUND");
  });

  it("trusts exactly one proxy hop so req.ip is the real client IP (T-07-01/T-07-02)", () => {
    expect(app.get("trust proxy")).toBe(1);
  });
});

describe("dev shape (no STATIC_ROOT — the Vite proxy flow, unchanged)", () => {
  let app: Express;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("STATIC_ROOT", undefined);
    app = await importCreateApp();
    ({ server, baseUrl } = await startServer(app));
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    vi.unstubAllEnvs();
  });

  it("keeps existing API behavior — POST /api/echo echoes a valid body with 200", async () => {
    const res = await fetch(`${baseUrl}/api/echo`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "hello" }),
    });
    expect(res.status).toBe(200);
    const body = echoResponseSchema.parse(await res.json());
    expect(body.message).toBe("hello");
  });

  it("mounts no statics — GET / stays Express's default 404", async () => {
    const res = await fetch(`${baseUrl}/`);
    expect(res.status).toBe(404);
  });

  it("sets no trust proxy (Express default — dev faces the client directly)", () => {
    expect(app.get("trust proxy")).toBeFalsy();
  });
});
