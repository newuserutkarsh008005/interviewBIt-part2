import { Router } from "express";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { JUDGED_LANGUAGES } from "../execution/judge.js";
import { ONLINECOMPILER_COMPILERS, OnlineCompilerProvider } from "../execution/onlinecompiler.provider.js";
import { openApiDocument, docsPage, toYaml } from "./openapi.js";

export const API_VERSION = "1.0.0";
const PROVIDER_CACHE_MS = 5 * 60_000;

export function createSystemRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const provider = new OnlineCompilerProvider({ baseUrl: env.ONLINECOMPILER_BASE_URL, apiKey: env.ONLINECOMPILER_API_KEY ?? "", timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT });
  let checked: { at: number; status: string } | null = null;

  const database = async () => {
    try { await prisma.$queryRaw`SELECT 1`; return "ok"; } catch { return "unavailable"; }
  };
  /* Asks for the public compiler list, so it uses no execution quota. Cached so it cannot be used to flood the provider. */
  const execution = async () => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") return "disabled";
    if (!env.ONLINECOMPILER_API_KEY) return "unconfigured";
    if (!checked || Date.now() - checked.at > PROVIDER_CACHE_MS) {
      let status = "unavailable";
      try { if ((await provider.verifySupportedLanguages()).length) status = "reachable"; } catch { /* unavailable */ }
      checked = { at: Date.now(), status };
    }
    return checked.status;
  };

  router.get("/health", async (_req, res) => {
    const db = await database();
    res.status(db === "ok" ? 200 : 503).json({ data: { status: db === "ok" ? "ok" : "degraded", database: db } });
  });
  router.get("/health/database", async (_req, res) => {
    const status = await database();
    res.status(status === "ok" ? 200 : 503).json({ data: { status } });
  });
  router.get("/health/execution", async (_req, res) => {
    const status = await execution();
    res.status(status === "unavailable" ? 503 : 200).json({ data: { status } });
  });

  router.get("/languages", (_req, res) => {
    res.json({
      data: Object.keys(ONLINECOMPILER_COMPILERS).map((id) => ({
        id, rawRun: true, questionJudging: (JUDGED_LANGUAGES as readonly string[]).includes(id)
      }))
    });
  });

  router.get("/config", (_req, res) => {
    res.json({
      data: {
        features: {
          googleLogin: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GOOGLE_CALLBACK_URL),
          codeExecution: env.EXECUTION_PROVIDER === "onlinecompiler" && Boolean(env.ONLINECOMPILER_API_KEY),
          ai: env.AI_PROVIDER === "gemini" && Boolean(env.AI_API_KEY)
        },
        interview: { modes: ["ADAPTIVE", "COMPANY", "STRESS"], minDurationSec: 300, maxDurationSec: 7200, defaultDurationSec: 3600, stressDefaultDurationSec: 2700, questionsPerInterview: 3 },
        limits: { maxSourceBytes: env.ONLINECOMPILER_MAX_SOURCE_BYTES, codeExecutionsPerWindow: Math.max(1, Math.min(20, env.RATE_LIMIT_MAX_REQUESTS)), rateLimitWindowSec: Math.round(env.RATE_LIMIT_WINDOW_MS / 1000) }
      }
    });
  });

  router.get("/version", (_req, res) => { res.json({ data: { api: "v1", version: API_VERSION } }); });
  router.get("/openapi.json", (_req, res) => { res.json(openApiDocument); });
  router.get("/openapi.yaml", (_req, res) => { res.type("application/yaml").send(toYaml(openApiDocument)); });
  router.get("/docs", (_req, res) => { res.type("html").send(docsPage(openApiDocument)); });

  return router;
}
