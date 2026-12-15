import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import cookieParser from "cookie-parser";
import { createInterviewRouter } from "../src/modules/interviews/interview.routes.js";
import { csrfTokenMiddleware } from "../src/middleware/security.js";
import { signAccessToken } from "../src/modules/auth/tokens.js";
import type { Environment } from "../src/config/environment.js";

const userId = "00000000-0000-4000-8000-000000000001";
const sessionId = "00000000-0000-4000-8000-000000000002";
const env = {
  NODE_ENV: "test", JWT_ACCESS_SECRET: "test-secret", JWT_ACCESS_TTL_SECONDS: 900,
  JWT_ISSUER: "interviewbit", JWT_AUDIENCE: "interviewbit-api",
  CSRF_SECRET: "csrf-test-secret"
} as Environment;
const prisma = {
  revokedToken: { findUnique: async () => null },
  refreshSession: { findUnique: async () => ({ id: sessionId, userId, revokedAt: null, expiresAt: new Date(Date.now() + 60_000) }) },
  user: { findUnique: async () => ({ id: userId, role: "CANDIDATE", status: "ACTIVE" }) }
} as never;
const token = signAccessToken(env, { sub: userId, role: "CANDIDATE", sid: sessionId });

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(cookieParser());
  app.get("/csrf", (req, res) => csrfTokenMiddleware(env.CSRF_SECRET!, env)(req, res, () => {}));
  app.use("/interviews", createInterviewRouter(prisma, env));
  return app;
}

describe("interview creation validation", () => {
  it("requires a company slug for COMPANY mode", async () => {
    const agent = request.agent(makeApp());
    const csrf = await agent.get("/csrf");
    const response = await agent.post("/interviews")
      .set("authorization", `Bearer ${token}`)
      .set("x-csrf-token", csrf.body.data.csrfToken)
      .send({ mode: "COMPANY", durationSec: 1800 });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_INTERVIEW_REQUEST");
  });

  it("rejects a company slug for non-company modes", async () => {
    const agent = request.agent(makeApp());
    const csrf = await agent.get("/csrf");
    const response = await agent.post("/interviews")
      .set("authorization", `Bearer ${token}`)
      .set("x-csrf-token", csrf.body.data.csrfToken)
      .send({ mode: "ADAPTIVE", companySlug: "google" });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("INVALID_INTERVIEW_REQUEST");
  });
});
