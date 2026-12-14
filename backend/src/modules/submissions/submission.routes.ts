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

function stdinForTest(args: unknown): string {
  if (typeof args === "string") return args;
  if (Array.isArray(args)) {
    if (args.length === 1) {
      const single = args[0];
      if (Array.isArray(single)) return single.map((value) => String(value)).join(" ");
      return typeof single === "string" ? single : String(single);
    }
    return args.map((value) => Array.isArray(value) ? value.join(" ") : String(value)).join("\n");
  }
  if (args == null) return "";
  if (typeof args === "object") return JSON.stringify(args);
  return String(args);
}

function outputForTest(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return JSON.stringify(value);
}

function toCandidateSubmission(submission: any) {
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
    evaluatedAt: submission.evaluatedAt
  };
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
      sourceCode: z.string().min(1).max(env.ONLINECOMPILER_MAX_SOURCE_BYTES),
      stdin: z.string().max(env.ONLINECOMPILER_MAX_STDIN_LENGTH).default(""),
      idempotencyKey: z.string().min(1).max(200).optional()
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_SUBMISSION", message: "Invalid submission request", details: parsed.error.issues } });
      return;
    }

    const idempotencyKey = parsed.data.idempotencyKey ?? req.header("Idempotency-Key");
    if (parsed.data.kind === "SUBMIT" && !idempotencyKey) {
      res.status(400).json({ error: { code: "IDEMPOTENCY_KEY_REQUIRED", message: "SUBMIT requests must include an Idempotency-Key header or idempotencyKey field" } });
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
    let runtimeMs: number | null = null;
    let memoryKb: number | null = null;
    let diagnostics: any = null;
    let providerStatus = "success";

    try {
      if (parsed.data.kind === "RUN") {
        const raw = await executions.runVisible({ language: parsed.data.language as any, sourceCode: parsed.data.sourceCode, stdin: parsed.data.stdin });
        const result = raw[0];
        if (result) {
          verdict = result.verdict === "Accepted" ? "ACCEPTED" : result.verdict === "Wrong Answer" ? "WRONG_ANSWER" : result.verdict === "Compilation Error" ? "COMPILATION_ERROR" : result.verdict === "Runtime Error" ? "RUNTIME_ERROR" : result.verdict === "Time Limit Exceeded" ? "TIME_LIMIT_EXCEEDED" : "INTERNAL_ERROR";
          stdout = result.stdout || null;
          stderr = result.stderr || null;
          compileOutput = result.exception;
          runtimeMs = result.executionTime;
          memoryKb = result.memoryUsed;
          providerStatus = result.providerStatus;
        }
      } else {
        const questionRecord = await findQuestionRecord(interviewQuestion.question.slug);
        const tests = (questionRecord?.testCases ?? []).map((test: any, index: number) => ({
          position: test.position ?? index + 1,
          stdin: stdinForTest(test.args ?? test.stdin ?? test.input ?? ""),
          expectedOutput: outputForTest(test.expectedOutput ?? test.expected),
          hidden: test.isHidden !== false ||
            String(test.category ?? "").toUpperCase() === "HIDDEN" ||
            String(test.visibility ?? "").toUpperCase() === "HIDDEN"
        })).slice(0, env.ONLINECOMPILER_MAX_TEST_CASES);

        const evaluated = await executions.evaluateHidden({ language: parsed.data.language as any, sourceCode: parsed.data.sourceCode, testCases: tests });
        passedTests = evaluated.passed;
        totalTests = evaluated.total;
        verdict = evaluated.verdict === "Accepted" ? "ACCEPTED" : evaluated.verdict === "Wrong Answer" ? "WRONG_ANSWER" : evaluated.verdict === "Compilation Error" ? "COMPILATION_ERROR" : evaluated.verdict === "Runtime Error" ? "RUNTIME_ERROR" : evaluated.verdict === "Time Limit Exceeded" ? "TIME_LIMIT_EXCEEDED" : "INTERNAL_ERROR";

        const firstVisibleIndex = tests.findIndex((test: any) => test.hidden === false);
        const publicResult = firstVisibleIndex >= 0 ? evaluated.results[firstVisibleIndex] : undefined;
        stdout = publicResult?.stdout || null;
        stderr = publicResult?.stderr || null;
        compileOutput = publicResult?.exception ?? null;
        runtimeMs = publicResult?.executionTime ?? null;
        memoryKb = publicResult?.memoryUsed ?? null;
        providerStatus = publicResult?.providerStatus ?? "success";
        diagnostics = {
          results: evaluated.results.map((result, index) => {
            const test = tests[index];
            const hidden = test?.hidden !== false;
            return {
              position: test?.position,
              verdict: result.verdict,
              passed: result.passed,
              ...(hidden ? {} : { stdout: result.stdout, stderr: result.stderr })
            };
          })
        };
      }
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

    // RUN is exploratory: it must not change official attempts, question status or rating.
    if (parsed.data.kind === "SUBMIT") {
      await prisma.interviewQuestion.update({
        where: { id: interviewQuestion.id },
        data: {
          attempts: { increment: 1 },
          status: verdict === "ACCEPTED" ? "SOLVED" : "IN_PROGRESS",
          submittedAt: new Date(),
          finalVerdict: verdict
        }
      });
      await ratingService.handleSubmissionCompleted(completed);
    }

    res.json({ data: toCandidateSubmission(completed) });
  });

  router.get("/", requireAuth(prisma, env), async (req, res) => {
    const page = Math.max(1, Number(req.query.page || 1));
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 20)));
    const [items, total] = await Promise.all([
      prisma.codeSubmission.findMany({ where: { userId: req.user!.id }, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.codeSubmission.count({ where: { userId: req.user!.id } })
    ]);
    res.json({ data: { items: items.map(toCandidateSubmission), page, limit, total } });
  });

  return router;
}
