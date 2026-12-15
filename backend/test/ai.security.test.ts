import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createAiRouter } from "../src/modules/ai/ai.routes.js";
import { csrfTokenMiddleware } from "../src/middleware/security.js";
import { signAccessToken } from "../src/modules/auth/tokens.js";
import type { Environment } from "../src/config/environment.js";

const userId = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-000000000002";
const env = {
  NODE_ENV: "test", JWT_ACCESS_SECRET: "test-secret", JWT_ACCESS_TTL_SECONDS: 900,
  JWT_ISSUER: "interviewbit", JWT_AUDIENCE: "interviewbit-api",
  CSRF_SECRET: "csrf-test-secret", AI_PROVIDER: "disabled",
  AI_API_KEY: "", AI_MODEL: "gemini-2.5-flash",
  AI_BASE_URL: "https://generativelanguage.googleapis.com",
  AI_REQUEST_TIMEOUT: 1000, AI_MAX_RETRIES: 0
} as Environment;
const prisma = {
  revokedToken: { findUnique: async () => null },
  refreshSession: { findUnique: async () => ({ id: sessionId, userId, revokedAt: null, expiresAt: new Date(Date.now() + 60_000) }) },
  user: { findUnique: async () => ({ id: userId, role: "CANDIDATE", status: "ACTIVE" }) }
} as never;
const token = signAccessToken(env, { sub: userId, role: "CANDIDATE", sid: sessionId });

function makeApp(provider = env.AI_PROVIDER, apiKey = env.AI_API_KEY) {
  const routeEnv = { ...env, AI_PROVIDER: provider, AI_API_KEY: apiKey } as Environment;
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.get("/csrf", (req, res) => csrfTokenMiddleware(env.CSRF_SECRET!, env)(req, res, () => {}));
  app.use("/ai", createAiRouter(prisma, routeEnv));
  return app;
}

describe("AI route security", () => {
  it.each(["/ai/explain", "/ai/review"])("%s rejects a request without CSRF protection", async (path) => {
    const response = await request(makeApp()).post(path)
      .set("authorization", `Bearer ${token}`)
      .send({});
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("CSRF_TOKEN_INVALID");
  });

  it.each(["/ai/explain", "/ai/review"])("%s reaches the disabled-provider response with a valid CSRF token", async (path) => {
    const agent = request.agent(makeApp());
    const csrf = await agent.get("/csrf");
    const response = await agent.post(path)
      .set("authorization", `Bearer ${token}`)
      .set("x-csrf-token", csrf.body.data.csrfToken)
      .send({});
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("AI_DISABLED");
  });
  it("does not silently use Gemini for an unimplemented provider", async () => {
    const agent = request.agent(makeApp("openai-compatible", "configured-key"));
    const csrf = await agent.get("/csrf");
    const response = await agent.post("/ai/explain")
      .set("authorization", `Bearer ${token}`)
      .set("x-csrf-token", csrf.body.data.csrfToken)
      .send({ kind: "concept" });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("AI_PROVIDER_UNSUPPORTED");
  });

  it("returns a configuration error when Gemini has no API key", async () => {
    const agent = request.agent(makeApp("gemini", ""));
    const csrf = await agent.get("/csrf");
    const response = await agent.post("/ai/explain")
      .set("authorization", `Bearer ${token}`)
      .set("x-csrf-token", csrf.body.data.csrfToken)
      .send({ kind: "concept" });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("AI_NOT_CONFIGURED");
  });

});
