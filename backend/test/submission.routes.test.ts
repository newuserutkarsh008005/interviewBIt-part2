import { describe, expect, it, vi, beforeEach } from "vitest";
import express from "express";
import request from "supertest";
import { randomUUID } from "node:crypto";
import { createSubmissionRouter } from "../src/modules/submissions/submission.routes.js";
import type { Environment } from "../src/config/environment.js";

// --- Mocks ---

// Mock requireAuth to inject a fake user
vi.mock("../src/modules/auth/auth.middleware.js", () => ({
  requireAuth: () => (_req: any, _res: any, next: any) => {
    _req.user = { id: "user-1" };
    next();
  }
}));

// Mock CSRF to pass through
vi.mock("../src/middleware/security.js", () => ({
  requireCsrf: () => (_req: any, _res: any, next: any) => next()
}));

// Mock fs to return question records with test cases
vi.mock("node:fs/promises", () => ({
  default: {
    readdir: vi.fn().mockResolvedValue(["questions.json"]),
    readFile: vi.fn().mockResolvedValue(JSON.stringify([{
      slug: "two-sum",
      functionName: "sum",
      signature: { params: [{ name: "a" }, { name: "b" }] },
      starterCode: { python: "def sum(a, b):\n    return a + b", javascript: "function sum(a, b) { return a + b; }" },
      testCases: [
        { position: 1, args: [1, 2], expected: 3, isHidden: false, category: "NORMAL" },
        { position: 2, args: [3, 4], expected: "hidden-answer-sentinel", isHidden: true, category: "EDGE" },
        { position: 3, args: [5, 6], expected: 11, isHidden: true, category: "CORNER" }
      ]
    }]))
  }
}));

// Mock OnlineCompilerProvider
const mockRunCodeSync = vi.fn();
const mockRunTests = vi.fn();
vi.mock("../src/modules/execution/onlinecompiler.provider.js", () => {
  class OnlineCompilerProviderError extends Error {
    constructor(public code: string, message: string, public statusCode = 502) {
      super(message);
    }
  }
  class MockOnlineCompilerProvider {
    runCodeSync = mockRunCodeSync;
    runTests = mockRunTests;
    constructor(_opts: any) {}
  }
  return {
    OnlineCompilerProvider: MockOnlineCompilerProvider,
    OnlineCompilerProviderError
  };
});

// Mock ExecutionService
const mockRunVisible = vi.fn();
const mockEvaluateHidden = vi.fn();
vi.mock("../src/modules/execution/execution.service.js", () => {
  class MockExecutionService {
    runVisible = mockRunVisible;
    evaluateHidden = mockEvaluateHidden;
    constructor(_provider: any) {}
  }
  return { ExecutionService: MockExecutionService };
});

// Mock RatingAndMasteryService
const mockHandleSubmissionCompleted = vi.fn().mockResolvedValue({ ratingUpdated: false });
vi.mock("../src/modules/intelligence/rating.service.js", () => {
  class MockRatingAndMasteryService {
    handleSubmissionCompleted = mockHandleSubmissionCompleted;
    constructor(_prisma: any) {}
  }
  return { RatingAndMasteryService: MockRatingAndMasteryService };
});

// --- Prisma mock factory ---
function createMockPrisma(overrides: any = {}) {
  return {
    interviewQuestion: {
      findUnique: overrides.interviewQuestionFindUnique ?? vi.fn(),
      findFirst: overrides.interviewQuestionFindFirst ?? vi.fn().mockResolvedValue(null),
      updateMany: overrides.interviewQuestionUpdateMany ?? vi.fn().mockResolvedValue({ count: 1 }),
      update: overrides.interviewQuestionUpdate ?? vi.fn().mockResolvedValue({})
    },
    codeSubmission: {
      create: overrides.codeSubmissionCreate ?? vi.fn(),
      update: overrides.codeSubmissionUpdate ?? vi.fn().mockResolvedValue({}),
      findFirst: overrides.codeSubmissionFindFirst ?? vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0)
    },
    interview: {
      findUnique: overrides.interviewFindUnique ?? vi.fn()
    },
    $transaction: overrides.transaction ?? (async (callback: any) => callback({
      interviewQuestion: {
        findFirst: overrides.interviewQuestionFindFirst ?? vi.fn().mockResolvedValue(null),
        updateMany: overrides.interviewQuestionUpdateMany ?? vi.fn().mockResolvedValue({ count: 1 }),
        update: overrides.interviewQuestionUpdate ?? vi.fn().mockResolvedValue({})
      }
    }))
  } as any;
}

const baseEnv: Environment = {
  PORT: 3000,
  NODE_ENV: "test",
  DATABASE_URL: "",
  CSRF_SECRET: "test-secret",
  JWT_ACCESS_SECRET: "test",
  JWT_REFRESH_SECRET: "test",
  GOOGLE_CLIENT_ID: "",
  GOOGLE_CLIENT_SECRET: "",
  EXECUTION_PROVIDER: "onlinecompiler",
  ONLINECOMPILER_BASE_URL: "http://localhost:9999",
  ONLINECOMPILER_API_KEY: "test-key",
  ONLINECOMPILER_REQUEST_TIMEOUT: 30000,
  ONLINECOMPILER_MAX_SOURCE_BYTES: 65536,
  ONLINECOMPILER_MAX_STDIN_LENGTH: 10000,
  ONLINECOMPILER_MAX_TEST_CASES: 100,
  FRONTEND_URL: "http://localhost:5173",
  LOG_LEVEL: "silent"
} as any;

function buildApp(prisma: any, env = baseEnv) {
  const app = express();
  app.use(express.json());
  app.use("/submissions", createSubmissionRouter(prisma, env));
  return app;
}

const validBody = {
  interviewQuestionId: randomUUID(),
  kind: "RUN",
  language: "python",
  sourceCode: "def sum(a, b):\n    return a + b"
};

const activeInterview = {
  id: randomUUID(),
  userId: "user-1",
  status: "ACTIVE",
  expiresAt: new Date(Date.now() + 3600_000)
};

const expiredInterview = {
  ...activeInterview,
  expiresAt: new Date(Date.now() - 1000)
};

const completedInterview = {
  ...activeInterview,
  status: "COMPLETED"
};

const interviewQuestion = {
  id: validBody.interviewQuestionId,
  interviewId: randomUUID(),
  status: "IN_PROGRESS",
  startedAt: new Date(Date.now() - 60_000),
  interview: activeInterview,
  question: { slug: "two-sum" }
};

// --- Tests ---

describe("Submission routes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects RUN for expired interviews before calling OnlineCompiler", async () => {
    const prisma = createMockPrisma({
      interviewQuestionFindUnique: vi.fn().mockResolvedValue({
        ...interviewQuestion,
        interview: expiredInterview
      })
    });
    const app = buildApp(prisma);

    const res = await request(app).post("/submissions").send(validBody);

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("INTERVIEW_EXPIRED");
    expect(mockRunVisible).not.toHaveBeenCalled();
    expect(mockEvaluateHidden).not.toHaveBeenCalled();
    expect(prisma.codeSubmission.create).not.toHaveBeenCalled();
  });

  it("rejects SUBMIT for completed interviews before calling OnlineCompiler", async () => {
    const prisma = createMockPrisma({
      interviewQuestionFindUnique: vi.fn().mockResolvedValue({
        ...interviewQuestion,
        interview: completedInterview
      })
    });
    const app = buildApp(prisma);

    const res = await request(app).post("/submissions").send({ ...validBody, kind: "SUBMIT", idempotencyKey: randomUUID() });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("INTERVIEW_NOT_ACTIVE");
    expect(mockRunVisible).not.toHaveBeenCalled();
    expect(mockEvaluateHidden).not.toHaveBeenCalled();
    expect(prisma.codeSubmission.create).not.toHaveBeenCalled();
  });

  it("hidden test inputs and expected outputs never appear in candidate responses", async () => {
    const submissionId = randomUUID();
    const prisma = createMockPrisma({
      interviewQuestionFindUnique: vi.fn().mockResolvedValue(interviewQuestion),
      codeSubmissionCreate: vi.fn().mockResolvedValue({ id: submissionId }),
      codeSubmissionUpdate: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: submissionId, ...data })),
      interviewFindUnique: vi.fn().mockResolvedValue(activeInterview)
    });
    const app = buildApp(prisma);

    // Mock ExecutionService.evaluateHidden to return results for 3 test cases
    mockEvaluateHidden.mockResolvedValue({
      passed: 2, total: 3, verdict: "Wrong Answer",
      results: [
        { verdict: "Accepted", passed: true, stdout: "3\n", stderr: "", exception: null, executionTime: 10, memoryUsed: 100, providerStatus: "success" },
        { verdict: "Accepted", passed: true, stdout: "7\n", stderr: "", exception: null, executionTime: 10, memoryUsed: 100, providerStatus: "success" },
        { verdict: "Wrong Answer", passed: false, stdout: "wrong\n", stderr: "debug-info", exception: null, executionTime: 10, memoryUsed: 100, providerStatus: "success" }
      ]
    });

    const res = await request(app).post("/submissions").send({ ...validBody, kind: "SUBMIT", idempotencyKey: randomUUID() });

    expect(res.status).toBe(200);
    const diagnostics = res.body.data.diagnostics;
    expect(diagnostics).toBeDefined();
    expect(diagnostics.results).toHaveLength(1);

    // Only the visible sample result is returned.
    expect(diagnostics.results[0].stdout).toBe("3\n");
    expect(diagnostics.results[0].stderr).toBe("");

    // Hidden per-case verdicts and diagnostics are not returned.
    const responseText = JSON.stringify(res.body);
    expect(responseText).not.toContain("hidden-answer-sentinel");
    expect(responseText).not.toContain("debug-info");
    expect(responseText).not.toContain("wrong\n");
  });


  it("RUN executes only visible samples and does not update official attempts or rating", async () => {
    const submissionId = randomUUID();
    const prisma = createMockPrisma({
      interviewQuestionFindUnique: vi.fn().mockResolvedValue(interviewQuestion),
      codeSubmissionCreate: vi.fn().mockResolvedValue({ id: submissionId }),
      codeSubmissionUpdate: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: submissionId, ...data })),
      interviewFindUnique: vi.fn().mockResolvedValue(activeInterview)
    });
    mockEvaluateHidden.mockResolvedValue({
      passed: 1, total: 1, verdict: "Accepted",
      results: [{ verdict: "Accepted", passed: true, stdout: "3\n", stderr: "", executionTime: 10, memoryUsed: 100, providerStatus: "success" }]
    });

    const response = await request(buildApp(prisma)).post("/submissions").send(validBody);

    expect(response.status).toBe(200);
    expect(mockEvaluateHidden).toHaveBeenCalledWith(expect.objectContaining({
      testCases: [expect.objectContaining({ hidden: false })]
    }));
    expect(prisma.interviewQuestion.update).not.toHaveBeenCalled();
    expect(mockHandleSubmissionCompleted).not.toHaveBeenCalled();
  });

  it("requires an idempotency key for official submissions", async () => {
    const response = await request(buildApp(createMockPrisma()))
      .post("/submissions")
      .send({ ...validBody, kind: "SUBMIT" });

    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("IDEMPOTENCY_KEY_REQUIRED");
  });

  it("provider failure changes RUNNING to FAILED", async () => {
    const submissionId = randomUUID();
    const prisma = createMockPrisma({
      interviewQuestionFindUnique: vi.fn().mockResolvedValue(interviewQuestion),
      codeSubmissionCreate: vi.fn().mockResolvedValue({ id: submissionId }),
      codeSubmissionUpdate: vi.fn().mockResolvedValue({ id: submissionId, status: "FAILED" })
    });
    const app = buildApp(prisma);

    // Import the error class dynamically to match the mock
    const { OnlineCompilerProviderError } = await import("../src/modules/execution/onlinecompiler.provider.js");
    mockEvaluateHidden.mockRejectedValue(new OnlineCompilerProviderError("PROVIDER_ERROR", "Service unavailable", 503));

    const res = await request(app).post("/submissions").send(validBody);

    expect(res.status).toBe(503);
    // Verify codeSubmission.update was called with FAILED status
    expect(prisma.codeSubmission.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: submissionId },
        data: expect.objectContaining({ status: "FAILED", verdict: "INTERNAL_ERROR" })
      })
    );
  });

  it("concurrent duplicate submissions do not cause duplicate rating updates", async () => {
    const submissionId = randomUUID();
    const prisma = createMockPrisma({
      interviewQuestionFindUnique: vi.fn().mockResolvedValue(interviewQuestion),
      // First create succeeds, second throws (simulating unique constraint violation)
      codeSubmissionCreate: vi.fn()
        .mockResolvedValueOnce({ id: submissionId })
        .mockRejectedValueOnce(Object.assign(new Error("Unique constraint failed"), { code: "P2002" })),
      codeSubmissionUpdate: vi.fn().mockImplementation(({ data }) => Promise.resolve({ id: submissionId, ...data })),
      interviewFindUnique: vi.fn().mockResolvedValue(activeInterview)
    });
    const app = buildApp(prisma);

    mockEvaluateHidden.mockResolvedValue({
      passed: 1, total: 1, verdict: "Accepted",
      results: [
        { verdict: "Accepted", passed: true, stdout: "3\n", stderr: "", exception: null, executionTime: 10, memoryUsed: 100, providerStatus: "success" }
      ]
    });

    const idempotencyKey = randomUUID();
    const body = { ...validBody, kind: "SUBMIT", idempotencyKey };

    // Fire two concurrent requests
    const [res1, res2] = await Promise.all([
      request(app).post("/submissions").send(body),
      request(app).post("/submissions").send(body)
    ]);

    // One should succeed, one should get 409
    const statuses = [res1.status, res2.status].sort();
    expect(statuses).toEqual([200, 409]);

    // Rating service should be called at most once
    expect(mockHandleSubmissionCompleted).toHaveBeenCalledTimes(1);
  });

  it("rejects when execution provider is disabled", async () => {
    const prisma = createMockPrisma();
    const app = buildApp(prisma, { ...baseEnv, EXECUTION_PROVIDER: "none" } as any);

    const res = await request(app).post("/submissions").send(validBody);

    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe("EXECUTION_PROVIDER_DISABLED");
  });
});
