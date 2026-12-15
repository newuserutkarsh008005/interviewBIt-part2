import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import passport from "passport";
import { rateLimit } from "express-rate-limit";
import pino from "pino";
import { FeatureUnavailableError } from "./common/http.js";
import { createSystemRouter } from "./modules/system/system.routes.js";
import { createUserRouter } from "./modules/users/user.routes.js";
import { createCompanyRouter } from "./modules/companies/company.routes.js";
import { createPracticeRouter } from "./modules/practice/practice.routes.js";
import { createReportRouter } from "./modules/reports/report.routes.js";
import { createAnalyticsRouter } from "./modules/analytics/analytics.routes.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import type { Environment } from "./config/environment.js";
import { createAuthRouter } from "./modules/auth/auth.routes.js";
import { createExecutionRouter } from "./modules/execution/execution.routes.js";
import { createQuestionRouter } from "./modules/questions/question.routes.js";
import { createAiRouter } from "./modules/ai/ai.routes.js";
import { createInterviewRouter } from "./modules/interviews/interview.routes.js";
import { createSubmissionRouter } from "./modules/submissions/submission.routes.js";

export function createApp(prisma: PrismaClient, env: Environment) {
  const app = express();
  app.disable("x-powered-by");
  // Trust only the explicitly configured number of proxy hops so req.ip and rate limits
  // use the client address behind a known reverse proxy without trusting arbitrary XFF.
  if (env.TRUST_PROXY_HOPS > 0) app.set("trust proxy", env.TRUST_PROXY_HOPS);
  app.use(helmet());
  app.use(cors({
    origin: env.CORS_ORIGINS.split(",").map((value) => value.trim()),
    credentials: true
  }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(passport.initialize());

  const logger = pino({ level: env.NODE_ENV === "test" ? "silent" : env.LOG_LEVEL });
  app.use((req, res, next) => {
    const requestId = req.get("x-request-id")?.slice(0, 100) || crypto.randomUUID();
    res.setHeader("x-request-id", requestId);
    res.locals.requestId = requestId;
    const started = Date.now();
    // Path only: query strings can carry OAuth codes, and bodies and headers carry source and tokens.
    const path = req.path;
    res.on("finish", () => logger.info({ requestId, method: req.method, path, status: res.statusCode, ms: Date.now() - started }, "request"));
    next();
  });

  app.get("/health", async (_req, res) => {
    if (env.HEALTH_CHECK_ENABLED !== "true") {
      res.status(503).json({ status: "disabled" });
      return;
    }
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ status: "ok", database: "ok" });
    } catch {
      res.status(503).json({ status: "degraded", database: "unavailable" });
    }
  });

  const limiter = (limit: number) => rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (_req, res) => void res.status(429).json({ error: { code: "RATE_LIMITED", message: "Too many requests; try again later" } })
  });
  const max = env.RATE_LIMIT_MAX_REQUESTS;
  const general = limiter(max * 6);
  const signIn = limiter(max);
  const ai = limiter(max);
  // Shared by everything that runs code, to stay within the execution provider's free quota.
  const execution = limiter(Math.max(1, Math.min(20, max)));

  app.use("/api/v1", general);
  app.use(["/api/v1/auth/google", "/api/v1/auth/refresh", "/api/v1/auth/logout"], signIn);
  // Only requests that run code count: reading history does not spend the quota.
  app.post(["/api/v1/execution/run", "/api/v1/submissions", "/api/v1/practice/submissions"], execution);

  app.use("/api/v1", createSystemRouter(prisma, env));
  app.use("/api/v1/auth", createAuthRouter(prisma, env));
  app.use("/api/v1/users", createUserRouter(prisma, env));
  app.use("/api/v1/execution", createExecutionRouter(prisma, env));
  app.use("/api/v1/questions", createQuestionRouter(env, prisma));
  app.use("/api/v1/companies", createCompanyRouter(prisma, env));
  app.use("/api/v1/practice", createPracticeRouter(prisma, env));
  app.use("/api/v1/ai", ai, createAiRouter(prisma, env));
  app.use("/api/v1/interviews", createInterviewRouter(prisma, env));
  app.use("/api/v1/submissions", createSubmissionRouter(prisma, env));
  app.use("/api/v1/reports", createReportRouter(prisma, env));
  app.use("/api/v1", createAnalyticsRouter(prisma, env));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = typeof error.status === "number" ? error.status : 500;
    // Our own "not available yet" message is meant to be read; other server errors are not.
    if (error instanceof FeatureUnavailableError) {
      res.status(503).json({ error: { code: error.code, message: error.message, requestId: res.locals.requestId } });
      return;
    }
    if (status >= 500) logger.error({ requestId: res.locals.requestId, name: error.name, code: error.code }, "request failed");
    res.status(status).json({
      error: {
        // Server-side error codes can come from the database or a library; they are not for clients.
        code: status >= 500 ? "INTERNAL_ERROR" : error.code || "BAD_REQUEST",
        message: status >= 500 ? "Internal server error" : error.message,
        requestId: res.locals.requestId
      }
    });
  };
  app.use(errorHandler);
  return app;
}
