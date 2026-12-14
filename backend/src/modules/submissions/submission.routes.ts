import { Router } from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.js";
import type { Environment } from "../../config/environment.js";
import { requireAuth } from "../auth/auth.middleware.js";
import { requireCsrf } from "../../middleware/security.js";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../execution/onlinecompiler.provider.js";
import { ExecutionService } from "../execution/execution.service.js";
import { buildFunctionHarness, toExecutionTestCases } from "../execution/function-wrapper.js";
import { RatingAndMasteryService } from "../intelligence/rating.service.js";

async function findQuestionRecord(slug: string) {
  const directory = path.resolve(process.cwd(), "../question");
  const files = (await fs.readdir(directory)).filter((name) => name.endsWith(".json"));
  for (const file of files) {
    const records = JSON.parse(await fs.readFile(path.join(directory, file), "utf8"));
    const record = records.find((item: any) => item.slug === slug);
    if (record) return record;
  }
  return null;
}

function toCandidateSubmission(submission: any, publicResult?: {
  stdout?: string | null;
  stderr?: string | null;
  compileOutput?: string | null;
  diagnostics?: unknown;
}) {
  return {
    id: submission.id,
    interviewQuestionId: submission.interviewQuestionId,
    kind: submission.kind,
    language: submission.language,
    sourceCode: submission.sourceCode,
    status: submission.status,
    verdict: submission.verdict,
    passedTests: submission.passedTests,
    totalTests: submission.totalTests,
    runtimeMs: submission.runtimeMs,
    memoryKb: submission.memoryKb,
    createdAt: submission.createdAt,
    evaluatedAt: submission.evaluatedAt,
    ...(publicResult?.stdout !== undefined ? { stdout: publicResult.stdout } : {}),
    ...(publicResult?.stderr !== undefined ? { stderr: publicResult.stderr } : {}),
    ...(publicResult?.compileOutput !== undefined ? { compileOutput: publicResult.compileOutput } : {}),
    ...(publicResult?.diagnostics !== undefined ? { diagnostics: publicResult.diagnostics } : {})
  };
}

function normalizeVerdict(verdict: string): string {
  if (verdict === "Accepted") return "ACCEPTED";
  if (verdict === "Wrong Answer") return "WRONG_ANSWER";
  if (verdict === "Compilation Error") return "COMPILATION_ERROR";
  if (verdict === "Runtime Error") return "RUNTIME_ERROR";
  if (verdict === "Time Limit Exceeded") return "TIME_LIMIT_EXCEEDED";
  if (verdict === "Memory Limit Exceeded") return "RUNTIME_ERROR";
  return "INTERNAL_ERROR";
}

export function createSubmissionRouter(prisma: PrismaClient, env: Environment) {
  const router = Router();
  const provider = new OnlineCompilerProvider({
    baseUrl: env.ONLINECOMPILER_BASE_URL,
    apiKey: env.ONLINECOMPILER_API_KEY ?? "",
    timeoutMs: env.ONLINECOMPILER_REQUEST_TIMEOUT
  });
  const executions = new ExecutionService(provider);
  const ratingService = new RatingAndMasteryService(prisma);

  router.post("/", requireAuth(prisma, env), requireCsrf(env.CSRF_SECRET || "development-csrf-secret-change-me"), async (req, res) => {
    if (env.EXECUTION_PROVIDER !== "onlinecompiler") {
      res.status(503).json({ error: { code: "EXECUTION_PROVIDER_DISABLED", message: "OnlineCompiler execution is not enabled" } });
      return;
    }

    const schema = z.object({
      interviewQuestionId: z.string().uuid(),
      kind: z.enum(["RUN", "SUBMIT"]),
      language: z.enum(["c", "cpp", "java", "python", "javascript"]),
      sourceCode: z.string().min(1).refine(
        (value) => Buffer.byteLength(value, "utf8") <= env.ONLINECOMPILER_MAX_SOURCE_BYTES,
        { message: `Source code exceeds ${env.ONLINECOMPILER_MAX_SOURCE_BYTES} UTF-8 bytes` }
      ),
      idempotencyKey: z.string().max(100).regex(/^[\x20-\x7E]*$/).optional()
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_SUBMISSION", message: "Invalid submission request", details: parsed.error.issues } });
      return;
    }

    const idempotencyKey = parsed.data.idempotencyKey ?? req.header("Idempotency-Key");
    if (parsed.data.kind === "SUBMIT" && (!idempotencyKey || idempotencyKey.length > 100 || !/^[\x20-\x7E]+$/.test(idempotencyKey))) {
      res.status(400).json({ error: { code: "IDEMPOTENCY_KEY_REQUIRED", message: "SUBMIT requests must include an Idempotency-Key header or idempotencyKey field (1–100 printable ASCII characters)" } });
      return;
    }

    const interviewQuestion = await prisma.interviewQuestion.findUnique({
      where: { id: parsed.data.interviewQuestionId },
      include: { interview: true, question: true }
    });
    if (!interviewQuestion || interviewQuestion.interview.userId !== req.user!.id) {
      res.status(404).json({ error: { code: "INTERVIEW_QUESTION_NOT_FOUND", message: "Interview question not found" } });
      return;
    }

    if (interviewQuestion.interview.status !== "ACTIVE") {
      res.status(409).json({ error: { code: "INTERVIEW_NOT_ACTIVE", message: "Start the interview before submitting code" } });
      return;
    }
    if (interviewQuestion.interview.expiresAt && interviewQuestion.interview.expiresAt <= new Date()) {
      res.status(409).json({ error: { code: "INTERVIEW_EXPIRED", message: "The interview timer has expired" } });
      return;
    }
    if (interviewQuestion.status !== "IN_PROGRESS") {
      res.status(409).json({ error: { code: "QUESTION_NOT_ACTIVE", message: "Only the current active interview question can be submitted" } });
      return;
    }

    const questionRecord = await findQuestionRecord(interviewQuestion.question.slug);
    if (!questionRecord) {
      res.status(404).json({ error: { code: "QUESTION_SOURCE_NOT_FOUND", message: "Question execution definition was not found" } });
      return;
    }

    const maxTests = Math.min(env.ONLINECOMPILER_MAX_TEST_CASES, 32);
    let executionPlan;
    let executableSource: string;
    try {
      executionPlan = toExecutionTestCases(questionRecord, parsed.data.language as any, maxTests);
      executableSource = buildFunctionHarness(parsed.data.language as any, parsed.data.sourceCode, executionPlan.functionName);
    } catch (error) {
      res.status(422).json({
        error: {
          code: "QUESTION_EXECUTION_UNSUPPORTED",
          message: error instanceof Error ? error.message : "Question cannot be executed with this language"
        }
      });
      return;
    }

    const testCases = parsed.data.kind === "RUN"
      ? executionPlan.testCases.filter((test) => !test.hidden)
      : executionPlan.testCases;
    if (testCases.length === 0) {
      res.status(422).json({ error: { code: "NO_VISIBLE_TEST_CASES", message: "This question has no visible sample tests to run" } });
      return;
    }

    if (idempotencyKey) {
      const existing = await prisma.codeSubmission.findFirst({
        where: { interviewQuestionId: interviewQuestion.id, idempotencyKey }
      });
      if (existing) {
        res.json({ data: toCandidateSubmission(existing) });
        return;
      }
    }

    const languageMap: Record<string, "PYTHON" | "JAVASCRIPT" | "C" | "CPP" | "JAVA"> = {
      python: "PYTHON", javascript: "JAVASCRIPT", c: "C", cpp: "CPP", java: "JAVA"
    };

    let pending;
    try {
      pending = await prisma.codeSubmission.create({
        data: {
          id: randomUUID(), interviewQuestionId: interviewQuestion.id, kind: parsed.data.kind as any,
          idempotencyKey: idempotencyKey ?? randomUUID(), language: languageMap[parsed.data.language] as any,
          sourceCode: parsed.data.sourceCode, status: "RUNNING", userId: req.user!.id,
          passedTests: 0, totalTests: 0
        }
      });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
        res.status(409).json({ error: { code: "DUPLICATE_SUBMISSION", message: "A submission with this idempotency key already exists" } });
        return;
      }
      throw error;
    }

    let verdict = "INTERNAL_ERROR";
    let passedTests = 0;
    let totalTests = 0;
    let stdout: string | null = null;
    let stderr: string | null = null;
    let compileOutput: string | null = null;
    let diagnostics: any = null;
    let runtimeMs: number | null = null;
    let memoryKb: number | null = null;
    let providerStatus = "success";

    try {
      const evaluated = await executions.evaluateHidden({
        language: parsed.data.language as any,
        sourceCode: executableSource,
        testCases
      });
      passedTests = evaluated.passed;
      totalTests = evaluated.total;
      verdict = normalizeVerdict(evaluated.verdict);

      const firstVisibleIndex = testCases.findIndex((test) => !test.hidden);
      const publicResult = firstVisibleIndex >= 0 ? evaluated.results[firstVisibleIndex] : undefined;
      stdout = publicResult?.stdout || null;
      stderr = publicResult?.stderr || null;
      compileOutput = publicResult?.exception ?? null;
      runtimeMs = publicResult?.executionTime ?? null;
      memoryKb = publicResult?.memoryUsed ?? null;
      providerStatus = publicResult?.providerStatus ?? "success";

      diagnostics = {
        results: evaluated.results.flatMap((result, index) => {
          const test = testCases[index];
          if (!test || test.hidden) return [];
          return [{
            position: test.position,
            verdict: result.verdict,
            passed: result.passed,
            stdout: result.stdout,
            stderr: result.stderr
          }];
        })
      };
    } catch (error) {
      await prisma.codeSubmission.update({
        where: { id: pending.id },
        data: { status: "FAILED", verdict: "INTERNAL_ERROR" as any, evaluatedAt: new Date() }
      }).catch(() => {});
      if (error instanceof OnlineCompilerProviderError) {
        res.status(error.statusCode).json({ error: { code: error.code, message: error.message } });
        return;
      }
      res.status(502).json({ error: { code: "SUBMISSION_EXECUTION_FAILED", message: "Submission execution failed" } });
      return;
    }

    const freshInterview = await prisma.interview.findUnique({ where: { id: interviewQuestion.interview.id } });
    if (!freshInterview || freshInterview.status !== "ACTIVE" || (freshInterview.expiresAt && freshInterview.expiresAt <= new Date())) {
      await prisma.codeSubmission.update({
        where: { id: pending.id },
        data: { status: "FAILED", verdict: "INTERNAL_ERROR" as any, evaluatedAt: new Date() }
      }).catch(() => {});
      res.status(409).json({ error: { code: "INTERVIEW_STATE_CHANGED", message: "Interview is no longer active" } });
      return;
    }

    const completed = await prisma.codeSubmission.update({
      where: { id: pending.id },
      data: {
        status: verdict === "INTERNAL_ERROR" ? "FAILED" : "COMPLETED",
        verdict: verdict as any,
        passedTests,
        totalTests,
        stdout,
        stderr,
        compileOutput,
        runtimeMs,
        memoryKb,
        diagnostics,
        providerStatus,
        executionTime: runtimeMs,
        memoryUsed: memoryKb,
        evaluatedAt: new Date()
      }
    });

    // An incomplete or internally failed judge result is not a candidate attempt.
    if (verdict === "INTERNAL_ERROR") {
      res.status(503).json({
        error: { code: "JUDGING_INCOMPLETE", message: "The judge could not complete every test case. Please retry with a new idempotency key." }
      });
      return;
    }

    // RUN is exploratory: only official SUBMIT requests affect attempts and rating.
    if (parsed.data.kind === "SUBMIT") {
      const submittedAt = new Date();
      await prisma.$transaction(async (tx) => {
        const elapsedSec = interviewQuestion.startedAt
          ? Math.max(0, Math.round((submittedAt.getTime() - interviewQuestion.startedAt.getTime()) / 1000))
          : 0;
        await tx.interviewQuestion.update({
          where: { id: interviewQuestion.id },
          data: {
            attempts: { increment: 1 },
            status: verdict === "ACCEPTED" ? "SOLVED" : "IN_PROGRESS",
            submittedAt,
            finalVerdict: verdict,
            ...(verdict === "ACCEPTED" ? {
              finishedAt: submittedAt,
              timeSpentSec: { increment: elapsedSec }
            } : {})
          }
        });

        if (verdict === "ACCEPTED") {
          const nextQuestion = await tx.interviewQuestion.findFirst({
            where: { interviewId: interviewQuestion.interviewId, status: "PENDING" },
            orderBy: { position: "asc" }
          });
          if (nextQuestion) {
            await tx.interviewQuestion.updateMany({
              where: { id: nextQuestion.id, status: "PENDING" },
              data: { status: "IN_PROGRESS", startedAt: submittedAt }
            });
          }
        }
      });
      await ratingService.handleSubmissionCompleted(completed);
    }

    res.json({
      data: toCandidateSubmission(completed, { stdout, stderr, compileOutput, diagnostics })
    });
  });

  router.get("/", requireAuth(prisma, env), async (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const [items, total] = await Promise.all([
      prisma.codeSubmission.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.codeSubmission.count({ where: { userId: req.user!.id } })
    ]);
    res.json({ data: { items: items.map((item) => toCandidateSubmission(item)), page, limit, total } });
  });

  return router;
}
