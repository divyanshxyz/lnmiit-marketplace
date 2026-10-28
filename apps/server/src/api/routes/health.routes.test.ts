import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { prisma } from "../../lib/prisma";

// Integration (SC1): real Express app + real Neon round-trip through the shared client.
let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  server = http.createServer(createApp());
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const addr = server.address();
  if (addr === null || typeof addr === "string")
    throw new Error("no port assigned");
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await prisma.$disconnect();
});

describe("GET /api/health", () => {
  it("returns the Zod-validated health contract with a live DB probe", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body.dbConnected).toBe(true); // real Neon round-trip; cold start tolerated by testTimeout
    expect(body.service).toBe("@lnm/server");
    expect(typeof body.time).toBe("string");
    expect(Number.isNaN(new Date(body.time as string).getTime())).toBe(false);

    // Secret hygiene (T-01-01): no key's value may be or contain either connection string.
    const serialized = JSON.stringify(body);
    const databaseUrl = process.env.DATABASE_URL ?? "";
    const directUrl = process.env.DIRECT_URL ?? "";
    if (databaseUrl) expect(serialized).not.toContain(databaseUrl);
    if (directUrl) expect(serialized).not.toContain(directUrl);
  });
});
