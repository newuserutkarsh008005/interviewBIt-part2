import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import passport from "passport";
import { rateLimit } from "express-rate-limit";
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
  app.use(helmet());
  app.use(cors({
    origin: env.CORS_ORIGINS.split(",").map((value) => value.trim()),
    credentials: true
  }));
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(passport.initialize());

  app.use((req, res, next) => {
    const requestId = req.get("x-request-id") || crypto.randomUUID();
    res.setHeader("x-request-id", requestId);
    res.locals.requestId = requestId;
    next();
  });

  app.get("/health", async (_req, res) => {
    if (env.HEALTH_CHECK_ENABLED !== "true") {
      res.status(503).json({ status: "disabled" });
      return;
    }
    try {
      await prisma.$queryRaw\`SELECT 1\`;
      res.json({ status: "ok", database: "ok" });
    } catch {
      res.status(503).json({ status: "degraded", database: "unavailable" });
    }
  });

  const authLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: env.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: "draft-8",
    legacyHeaders: false
  });

  const executionLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    limit: Math.max(1, Math.min(20, env.RATE_LIMIT_MAX_REQUESTS)),
    standardHeaders: "draft-8",
    legacyHeaders: false
  });

  app.use("/api/v1/auth", authLimiter, createAuthRouter(prisma, env));
  app.use("/api/v1/execution", executionLimiter, createExecutionRouter(prisma, env));
  app.use("/api/v1/questions", createQuestionRouter(prisma, env));
  app.use("/api/v1/ai", authLimiter, createAiRouter(prisma, env));
  app.use("/api/v1/interviews", authLimiter, createInterviewRouter(prisma, env));
  app.use("/api/v1/submissions", executionLimiter, createSubmissionRouter(prisma, env));

  app.use((_req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
  });

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const status = typeof error.status === "number" ? error.status : 500;
    res.status(status).json({
      error: {
        code: error.code || "INTERNAL_ERROR",
        message: status >= 500 ? "Internal server error" : error.message,
        requestId: res.locals.requestId
      }
    });
  };
  app.use(errorHandler);
  return app;
}
