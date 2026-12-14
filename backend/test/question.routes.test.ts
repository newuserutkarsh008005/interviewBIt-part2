import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createQuestionRouter } from "../src/modules/questions/question.routes.js";
import type { Environment } from "../src/config/environment.js";

vi.mock("node:fs/promises", () => ({
  default: {
    readdir: vi.fn().mockResolvedValue(["questions.json"]),
    readFile: vi.fn().mockResolvedValue(JSON.stringify([{
      slug: "candidate-safe-question",
      title: "Candidate Safe Question",
      status: "active",
      difficulty: "Easy",
      rating: 1200,
      statement: "Return the input value.",
      constraints: [],
      signature: { params: [{ name: "value" }] },
      starterCode: { python: "def solve(value): return value" },
      referenceSolution: { python: "SECRET_REFERENCE_SOLUTION" },
      interviewerIntent: "SECRET_INTERVIEWER_NOTE",
      testCases: [
        { position: 1, category: "NORMAL", isHidden: false, input: { value: 1 }, expectedOutput: 1 },
        { position: 2, category: "EDGE", isHidden: true, input: { value: 2 }, expectedOutput: "SECRET_HIDDEN_EXPECTED" },
        { position: 3, category: "NORMAL", input: { value: 3 }, expectedOutput: 3 }
      ]
    }]))
  }
}));

function buildApp() {
  const app = express();
  app.use("/questions", createQuestionRouter({} as Environment));
  return app;
}

describe("candidate question serialization", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns only explicitly visible test inputs from the list endpoint", async () => {
    const response = await request(buildApp()).get("/questions");

    expect(response.status).toBe(200);
    const question = response.body.data[0];
    expect(question.visibleTests).toHaveLength(1);
    expect(question.visibleTests[0].stdin).toEqual({ value: 1 });
    expect(question.visibleTests[0]).not.toHaveProperty("expectedOutput");

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("SECRET_HIDDEN_EXPECTED");
    expect(serialized).not.toContain("SECRET_REFERENCE_SOLUTION");
    expect(serialized).not.toContain("SECRET_INTERVIEWER_NOTE");
    expect(serialized).not.toContain('"value":3');
  });

  it("returns the same safe test projection from the detail endpoint", async () => {
    const response = await request(buildApp()).get("/questions/candidate-safe-question");

    expect(response.status).toBe(200);
    expect(response.body.data.visibleTests).toHaveLength(1);
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("SECRET_HIDDEN_EXPECTED");
    expect(serialized).not.toContain("SECRET_REFERENCE_SOLUTION");
    expect(serialized).not.toContain("SECRET_INTERVIEWER_NOTE");
    expect(serialized).not.toContain('"value":3');
  });
});
