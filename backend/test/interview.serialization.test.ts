import { describe, expect, it, vi } from "vitest";
import { InterviewService } from "../src/modules/interviews/interview.service.js";

describe("candidate interview serialization", () => {
  it("does not return reference solutions, interviewer notes or raw execution diagnostics", async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: "interview-1",
      userId: "candidate-1",
      status: "ACTIVE",
      questions: [{
        id: "interview-question-1",
        interviewId: "interview-1",
        questionId: "question-1",
        position: 1,
        status: "IN_PROGRESS",
        selectionReason: {},
        questionRatingAtSelection: 1200,
        startedAt: null,
        finishedAt: null,
        submittedAt: null,
        finalVerdict: null,
        timeSpentSec: 0,
        attempts: 0,
        question: {
          id: "question-1",
          slug: "two-sum",
          title: "Two Sum",
          statement: "Find two indices.",
          difficulty: "EASY",
          rating: 1200,
          referenceSolution: { python: "SECRET_REFERENCE" },
          interviewerIntent: "SECRET_INTERVIEWER_NOTE",
          acceptableApproaches: ["SECRET_RUBRIC"],
          skillsEvaluated: ["SECRET_SKILL"],
          failureModes: ["SECRET_FAILURE_MODE"],
          concepts: ["hash map"],
          starterCode: { python: "def solve(): pass" }
        },
        submissions: [{
          id: "submission-1",
          kind: "SUBMIT",
          language: "PYTHON",
          sourceCode: "def solve(): pass",
          status: "COMPLETED",
          verdict: "WRONG_ANSWER",
          passedTests: 1,
          totalTests: 2,
          stdout: "SECRET_HIDDEN_STDOUT",
          stderr: "SECRET_HIDDEN_STDERR",
          compileOutput: "SECRET_COMPILE_OUTPUT",
          diagnostics: { results: [{ stdout: "SECRET_DIAGNOSTIC" }] },
          runtimeMs: 10,
          memoryKb: 100,
          createdAt: new Date(),
          evaluatedAt: new Date()
        }]
      }],
      reports: null
    });
    const service = new InterviewService({ interview: { findFirst, updateMany: vi.fn().mockResolvedValue({ count: 0 }) } } as any);

    const result = await service.get("candidate-1", "interview-1");
    const question = result!.questions[0]!.question;
    const submission = result!.questions[0]!.submissions[0]!;
    const serialized = JSON.stringify(result);

    expect(question).not.toHaveProperty("referenceSolution");
    expect(question).not.toHaveProperty("interviewerIntent");
    expect(question).not.toHaveProperty("acceptableApproaches");
    expect(question).not.toHaveProperty("skillsEvaluated");
    expect(question).not.toHaveProperty("failureModes");
    expect(submission).not.toHaveProperty("stdout");
    expect(submission).not.toHaveProperty("stderr");
    expect(submission).not.toHaveProperty("compileOutput");
    expect(submission).not.toHaveProperty("diagnostics");
    expect(serialized).not.toContain("SECRET_");
  });

  it("returns null for an interview not owned by the candidate", async () => {
    const findFirst = vi.fn().mockResolvedValue(null);
    const service = new InterviewService({ interview: { findFirst, updateMany: vi.fn().mockResolvedValue({ count: 0 }) } } as any);
    await expect(service.get("candidate-1", "other-interview")).resolves.toBeNull();
  });
});
