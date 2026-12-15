import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/environment.js";

const prisma = { $queryRaw: async () => 1 } as never;

describe("rate limiting behind a trusted proxy", () => {
  it("uses the forwarded client IP only when a proxy hop is explicitly trusted", async () => {
    const env = loadEnvironment({
      NODE_ENV: "test", JWT_ACCESS_SECRET: "test-secret", CSRF_SECRET: "test-csrf",
      RATE_LIMIT_MAX_REQUESTS: "1", RATE_LIMIT_WINDOW_MS: "60000", TRUST_PROXY_HOPS: "1"
    });
    const app = createApp(prisma, env);
    const first = await request(app).get("/api/v1/auth/google").set("x-forwarded-for", "203.0.113.10");
    const second = await request(app).get("/api/v1/auth/google").set("x-forwarded-for", "203.0.113.11");
    const repeat = await request(app).get("/api/v1/auth/google").set("x-forwarded-for", "203.0.113.10");

    expect(first.status).toBe(503);
    expect(second.status).toBe(503);
    expect(repeat.status).toBe(429);
  });
});
