import { echoResponseSchema, errorResponseSchema } from "@lnm/shared";
import http from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../../app";

// Integration (SC3 demonstration, end-to-end over real HTTP — cold start tolerated by
// the server project's 30s testTimeout): a deliberately invalid body must return the
// centralized error shape with the right status — never a crash, never an HTML page.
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
});

const post = (body?: string) =>
  fetch(`${baseUrl}/api/echo`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body }),
  });

describe("POST /api/echo", () => {
  it("echoes a valid message with 200", async () => {
    const res = await post(JSON.stringify({ message: "hello" }));
    expect(res.status).toBe(200);
    const body = echoResponseSchema.parse(await res.json());
    expect(body.message).toBe("hello");
  });

  it("returns 422 VALIDATION_ERROR with details for an invalid message", async () => {
    const res = await post(JSON.stringify({ message: 42 }));
    expect(res.status).toBe(422);
    const body = errorResponseSchema.parse(await res.json());
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details).toBeDefined();
  });

  it("returns 400 MALFORMED_JSON for a body that is not JSON at all (Pitfall 10)", async () => {
    const res = await post("not-json");
    expect(res.status).toBe(400);
    const body = errorResponseSchema.parse(await res.json());
    expect(body.error.code).toBe("MALFORMED_JSON");
  });

  it("returns 422 when no body is sent (validate tolerates undefined req.body)", async () => {
    const res = await post();
    expect(res.status).toBe(422);
    const body = errorResponseSchema.parse(await res.json());
    expect(body.error.code).toBe("VALIDATION_ERROR");
  });
});
