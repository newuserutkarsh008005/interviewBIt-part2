import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { loadEnvironment } from "../src/config/environment.js";
import { createAuthRouter } from "../src/modules/auth/auth.routes.js";
import { hashToken } from "../src/modules/auth/crypto.js";
import { signAccessToken } from "../src/modules/auth/tokens.js";

describe("logout with bearer authentication", () => {
  it("revokes the bearer access token when no access cookie is present", async () => {
    const env = loadEnvironment({
      NODE_ENV: "test", JWT_ACCESS_SECRET: "test-jwt-secret", CSRF_SECRET: "test-csrf-secret",
      COOKIE_SECURE: "false", COOKIE_SAMESITE: "lax"
    });
    const upsert = vi.fn().mockResolvedValue({});
    const prisma = { revokedToken: { upsert }, refreshSession: {} } as never;
    const app = express();
    app.use(cookieParser());
    app.use("/auth", createAuthRouter(prisma, env));

    const accessToken = signAccessToken(env, { sub: "user-1", role: "CANDIDATE", sid: "session-1" });
    const nonce = "csrf-nonce";
    const csrfToken = `${nonce}.${createHmac("sha256", env.CSRF_SECRET!).update(nonce).digest("base64url")}`;
    const response = await request(app).post("/auth/logout")
      .set("authorization", `Bearer ${accessToken}`)
      .set("Cookie", `csrf_token=${csrfToken}`)
      .set("x-csrf-token", csrfToken);

    expect(response.status).toBe(200);
    expect(response.body.data.loggedOut).toBe(true);
    expect(upsert).toHaveBeenCalledWith({
      where: { tokenHash: hashToken(accessToken) },
      create: { userId: "user-1", tokenHash: hashToken(accessToken), expiresAt: expect.any(Date), reason: "USER_LOGOUT" },
      update: { expiresAt: expect.any(Date), reason: "USER_LOGOUT" }
    });
  });
});
