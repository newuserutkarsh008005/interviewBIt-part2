import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { InterviewService, type InterviewMode } from "./interview.service.js";

export function createInterviewRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const service = new InterviewService(prisma);

  router.post("/", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    const schema = z.object({
      mode: z.enum(["ADAPTIVE", "COMPANY", "STRESS"]),
      durationSec: z.coerce.number().int().min(300).max(7200).optional(),
      companySlug: z.string().min(1).max(100).optional()
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_INTERVIEW_REQUEST", message: "Invalid interview request", details: parsed.error.issues } });
      return;
    }
    try {
      const durationSec = parsed.data.durationSec ?? (parsed.data.mode === "STRESS" ? 2700 : 3600);
      const result = await service.create(req.user!.id, parsed.data.mode as InterviewMode, durationSec, parsed.data.companySlug);
      if (result.conflict) {
        res.status(409).json({ error: { code: "ACTIVE_INTERVIEW_EXISTS", message: "An interview is already active", interviewId: (result.interview as any).id } });
        return;
      }
      res.status(201).json({ data: await service.get(req.user!.id, (result.interview as any).id) });
    } catch {
      res.status(500).json({ error: { code: "INTERVIEW_CREATE_FAILED", message: "Could not create interview" } });
    }
  });

  router.get("/", requireAuth(prisma, env), async (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    res.json({ data: await service.history(req.user!.id, page, limit) });
  });

  router.get("/:id", requireAuth(prisma, env), async (req, res) => {
    const interview = await service.get(req.user!.id, String(req.params.id));
    if (!interview) {
      res.status(404).json({ error: { code: "INTERVIEW_NOT_FOUND", message: "Interview not found" } });
      return;
    }
    res.json({ data: interview });
  });

  router.get("/:id/report", requireAuth(prisma, env), async (req, res) => {
    const interview = await service.get(req.user!.id, String(req.params.id));
    if (!interview) {
      res.status(404).json({ error: { code: "INTERVIEW_NOT_FOUND", message: "Interview not found" } });
      return;
    }
    if (interview.status !== "COMPLETED" || !interview.reports) {
      res.status(409).json({ error: { code: "REPORT_NOT_READY", message: "The interview report is available after completion" } });
      return;
    }
    res.json({ data: interview.reports });
  });

  const mutate = (action: "start" | "pause" | "resume" | "complete" | "abandon") => async (req: any, res: any) => {
    try {
      const interview = await service[action](req.user!.id, String(req.params.id));
      if (!interview) {
        res.status(404).json({ error: { code: "INTERVIEW_NOT_FOUND", message: "Interview not found" } });
        return;
      }
      res.json({ data: interview });
    } catch (error) {
      res.status(409).json({ error: { code: "INVALID_INTERVIEW_TRANSITION", message: error instanceof Error ? error.message : "Invalid transition" } });
    }
  };

  router.post("/:id/start", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("start") as any);
  router.post("/:id/pause", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("pause") as any);
  router.post("/:id/resume", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("resume") as any);
  router.post("/:id/complete", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("complete") as any);
  router.post("/:id/abandon", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), mutate("abandon") as any);

  return router;
}
