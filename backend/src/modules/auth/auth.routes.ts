import { Router, type RequestHandler } from "express";
import passport from "passport";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { AuthService } from "./auth.service.js";
import { configureGoogleProvider } from "./providers/google.js";
import { randomSecret, signState, verifySignedState, hashToken } from "./crypto.js";
import { secureCookieOptions, csrfTokenMiddleware, requireCsrf } from "../../middleware/security.js";
import { requireAuth, requireRole, requireOwnership } from "./auth.middleware.js";
import { verifyAccessToken } from "./tokens.js";
import { publicUser } from "../users/user.routes.js";

const isUuid = (value: string) => z.string().uuid().safeParse(value).success;

export function createAuthRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const auth = new AuthService(prisma, env);
  const cookieOptions = secureCookieOptions(env);

  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_CALLBACK_URL) {
    configureGoogleProvider({
      clientID: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      callbackURL: env.GOOGLE_CALLBACK_URL,
      onProfile: (claims) => auth.synchronizeGoogle(claims)
    });
  }

  router.get("/csrf", csrfTokenMiddleware(env.CSRF_SECRET || "development-csrf-secret-change-me", env));

  router.get("/google", (req, res, next) => {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.GOOGLE_CALLBACK_URL) {
      res.status(503).json({ error: { code: "GOOGLE_OAUTH_DISABLED", message: "Google OAuth is not configured" } });
      return;
    }
    if (!env.CSRF_SECRET) {
      res.status(503).json({ error: { code: "AUTH_SECRET_MISSING", message: "CSRF_SECRET is required" } });
      return;
    }
    const state = randomSecret(24);
    res.cookie("oauth_state", signState(env.CSRF_SECRET, state), { ...cookieOptions, maxAge: env.OAUTH_STATE_TTL_SECONDS * 1000 });
    passport.authenticate("google", { session: false, state, scope: env.GOOGLE_SCOPES.split(",").map((scope) => scope.trim()) })(req, res, next);
  });

  router.get("/google/callback", (req, res, next) => {
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const signedState = typeof req.cookies?.oauth_state === "string" ? req.cookies.oauth_state : "";
    if (!env.CSRF_SECRET || !state || !verifySignedState(env.CSRF_SECRET, signedState, state)) {
      res.status(400).json({ error: { code: "OAUTH_STATE_INVALID", message: "OAuth state validation failed" } });
      return;
    }
    res.clearCookie("oauth_state", cookieOptions);
    passport.authenticate("google", { session: false, failureMessage: false }, async (error, user) => {
      if (error) {
        res.status(401).json({ error: { code: "GOOGLE_AUTH_FAILED", message: "Google authentication failed" } });
        return;
      }
      if (!user) {
        res.status(401).json({ error: { code: "GOOGLE_AUTH_FAILED", message: "Google authentication failed" } });
        return;
      }
      try {
        const session = await auth.createSession(user, {
          ipAddress: req.ip,
          userAgent: req.get("user-agent")
        });
        res.cookie("access_token", session.accessToken, { ...cookieOptions, maxAge: env.JWT_ACCESS_TTL_SECONDS * 1000 });
        res.cookie("refresh_token", session.refreshToken, { ...cookieOptions, maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000 });
        res.redirect(`${env.FRONTEND_URL.replace(/\/$/, "")}/auth/callback?login=success`);
      } catch {
        res.status(500).json({ error: { code: "SESSION_CREATE_FAILED", message: "Could not create login session" } });
      }
    })(req, res, next);
  });

  router.post("/refresh", requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    const refreshToken = req.cookies?.refresh_token;
    if (!refreshToken) {
      res.status(401).json({ error: { code: "REFRESH_TOKEN_MISSING", message: "Refresh token is missing" } });
      return;
    }
    try {
      const rotated = await auth.refreshSession(refreshToken, { ipAddress: req.ip, userAgent: req.get("user-agent") });
      res.cookie("access_token", rotated.accessToken, { ...cookieOptions, maxAge: env.JWT_ACCESS_TTL_SECONDS * 1000 });
      res.cookie("refresh_token", rotated.refreshToken, { ...cookieOptions, maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000 });
      res.json({ data: { expiresIn: env.JWT_ACCESS_TTL_SECONDS } });
    } catch (error) {
      const code = error instanceof Error ? error.message : "";
      if (!["INVALID_REFRESH_TOKEN", "REFRESH_TOKEN_REUSE_DETECTED", "ACCOUNT_UNAVAILABLE"].includes(code)) {
        res.status(503).json({ error: { code: "AUTH_UNAVAILABLE", message: "Could not refresh the session; try again" } });
        return;
      }
      res.clearCookie("access_token", cookieOptions);
      res.clearCookie("refresh_token", cookieOptions);
      res.status(401).json({ error: { code, message: "Refresh token is invalid or revoked" } });
    }
  });

  router.post("/logout", requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    const refreshToken = req.cookies?.refresh_token;
    const accessToken = req.get("authorization")?.match(/^Bearer (.+)$/i)?.[1] ?? req.cookies?.access_token;
    if (refreshToken) await auth.revokeSession(refreshToken);
    if (accessToken) {
      try {
        const claims = verifyAccessToken(env, accessToken);
        const expiresAt = new Date(Date.now() + env.JWT_ACCESS_TTL_SECONDS * 1000);
        await auth.revokeAccessToken(claims.sub, hashToken(accessToken), expiresAt);
      } catch {
        // The access token may already be expired or malformed; logout still succeeds.
      }
    }
    res.clearCookie("access_token", cookieOptions);
    res.clearCookie("refresh_token", cookieOptions);
    res.clearCookie("oauth_state", cookieOptions);
    res.json({ data: { loggedOut: true } });
  });

  router.get("/me", requireAuth(prisma, env), (req, res) => {
    res.json({ data: publicUser(req.user) });
  });

  router.get("/sessions", requireAuth(prisma, env), async (req, res) => {
    res.json({ data: await auth.listSessions(req.user!.id) });
  });

  router.delete("/sessions/:sessionId", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    const sessionId = String(req.params.sessionId);
    const revoked = isUuid(sessionId) && await auth.revokeSessionById(req.user!.id, sessionId);
    res.status(revoked ? 200 : 404).json(revoked ? { data: { revoked: true } } : { error: { code: "SESSION_NOT_FOUND", message: "Session not found" } });
  });

  router.post("/sessions/revoke-all", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    await auth.revokeAllSessions(req.user!.id);
    res.clearCookie("access_token", cookieOptions);
    res.clearCookie("refresh_token", cookieOptions);
    res.json({ data: { revokedAll: true } });
  });

  router.get("/users/me", requireAuth(prisma, env), (req, res) => {
    res.json({ data: publicUser(req.user) });
  });

  router.patch("/users/:id/role", requireAuth(prisma, env), requireRole("ADMIN"), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    const role = req.body?.role;
    if (!["CANDIDATE", "ADMIN", "INSTITUTION", "EMPLOYER"].includes(role)) {
      res.status(400).json({ error: { code: "INVALID_ROLE", message: "Role is not valid" } });
      return;
    }
    const id = String(req.params.id);
    if (!isUuid(id) || !(await prisma.user.findUnique({ where: { id } }))) return void res.status(404).json({ error: { code: "NOT_FOUND", message: "User not found" } });
    const user = await prisma.user.update({ where: { id }, data: { role } });
    res.json({ data: { id: user.id, role: user.role } });
  });

  router.get("/users/:id", requireAuth(prisma, env), requireOwnership((req) => String(req.params.id)), async (req, res) => {
    const id = String(req.params.id);
    const user = isUuid(id) ? await prisma.user.findUnique({ where: { id } }) : null;
    if (!user) return void res.status(404).json({ error: { code: "NOT_FOUND", message: "User not found" } });
    res.json({ data: publicUser(user) });
  });

  return router;
}
