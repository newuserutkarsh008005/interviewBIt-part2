import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { csrfTokenMiddleware, requireCsrf } from "../src/middleware/security.js";

const secret = "csrf-test-secret";

function app() {
  const router = express.Router();
  router.get("/csrf", csrfTokenMiddleware(secret, { COOKIE_SECURE: "false", COOKIE_SAMESITE: "lax" }));
  router.post("/mutate", requireCsrf(secret), (_req, res) => res.json({ ok: true }));
  return express().use(cookieParser()).use(router);
}

describe("CSRF protection", () => {
  it("rejects state-changing requests without a token", async () => {
    const response = await request(app()).post("/mutate").send({});
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe("CSRF_TOKEN_INVALID");
  });

  it("accepts a signed token returned by the CSRF endpoint when cookie and header match", async () => {
    const agent = request.agent(app());
    const tokenResponse = await agent.get("/csrf");
    const token = tokenResponse.body.data.csrfToken as string;
    const response = await agent.post("/mutate").set("x-csrf-token", token).send({});
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it("rejects a modified token even when cookie and header match", async () => {
    const agent = request.agent(app());
    const tokenResponse = await agent.get("/csrf");
    const token = tokenResponse.body.data.csrfToken as string;
    const altered = `${token.slice(0, -1)}x`;
    const response = await agent.post("/mutate").set("x-csrf-token", altered).send({});
    expect(response.status).toBe(403);
  });
});
