import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createQuestionRouter } from "../src/modules/questions/question.routes.js";
import type { PrismaClient } from "../src/generated/prisma/client.js";
import type { Environment } from "../src/config/environment.js";

const question = {
  slug: "candidate-safe-question",
  title: "Candidate Safe Question",
  status: "PUBLISHED",
  difficulty: "EASY",
  rating: 1200,
  rarity: "COMMON",
  statement: "Return the input value.",
  constraints: JSON.stringify(["1 <= value <= 10"]),
  signature: { params: [{ name: "value", type: "integer" }] },
  starterCode: { python: "def solve(value): return value" },
  referenceSolution: { python: "SECRET_REFERENCE_SOLUTION" },
  interviewerIntent: "SECRET_INTERVIEWER_NOTE",
  concepts: ["identity"],
  prerequisites: [],
  edgeCaseConcepts: [],
  resources: { solutionVideos: [] },
  subPattern: { slug: "identity", name: "Identity" },
  topic: { slug: "arrays", name: "Arrays" },
  Subtopic: { slug: "basic-arrays", name: "Basic Arrays" },
  Pattern: { slug: "direct-lookup", name: "Direct Lookup" },
  testCases: [
    { position: 1, category: "NORMAL", isHidden: false, args: [1], expected: 1 },
    { position: 2, category: "EDGE", isHidden: true, args: [2], expected: "SECRET_HIDDEN_EXPECTED" },
    { position: 3, category: "NORMAL", args: [3], expected: 3 }
  ]
};

function buildApp() {
  const prisma = {
    question: {
      findMany: vi.fn().mockResolvedValue([question]),
      count: vi.fn().mockResolvedValue(1),
      findFirst: vi.fn().mockResolvedValue(question)
    }
  } as unknown as PrismaClient;
  const app = express();
  app.use("/questions", createQuestionRouter(prisma, {} as Environment));
  return { app, prisma };
}

describe("database-backed candidate question API", () => {
  it("lists published questions and exposes only explicitly visible tests", async () => {
    const { app, prisma } = buildApp();
    const response = await request(app).get("/questions?topic=arrays&difficulty=EASY");

    expect(response.status).toBe(200);
    expect(response.body.data).toHaveLength(1);
    expect(response.body.data[0].testCases).toEqual([
      { position: 1, category: "NORMAL", stdin: [1] }
    ]);
    expect(prisma.question.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ status: "PUBLISHED", difficulty: "EASY", topic: { slug: "arrays" } })
    }));

    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("SECRET_HIDDEN_EXPECTED");
    expect(serialized).not.toContain("SECRET_REFERENCE_SOLUTION");
    expect(serialized).not.toContain("SECRET_INTERVIEWER_NOTE");
  });

  it("returns a safe question detail and never serializes expected outputs", async () => {
    const { app } = buildApp();
    const response = await request(app).get("/questions/candidate-safe-question");

    expect(response.status).toBe(200);
    expect(response.body.data.visibleTests).toEqual([
      { position: 1, category: "NORMAL", stdin: [1] }
    ]);
    const serialized = JSON.stringify(response.body);
    expect(serialized).not.toContain("SECRET_HIDDEN_EXPECTED");
    expect(serialized).not.toContain("SECRET_REFERENCE_SOLUTION");
    expect(serialized).not.toContain("SECRET_INTERVIEWER_NOTE");
    expect(serialized).not.toContain('"expected"');
  });

  it("returns taxonomy only from published questions", async () => {
    const { app, prisma } = buildApp();
    const response = await request(app).get("/questions/taxonomy");

    expect(response.status).toBe(200);
    expect(response.body.data).toEqual([{
      slug: "arrays",
      name: "Arrays",
      subtopics: [{ slug: "basic-arrays", name: "Basic Arrays" }],
      patterns: [{ slug: "direct-lookup", name: "Direct Lookup" }]
    }]);
    expect(prisma.question.findMany).toHaveBeenCalledWith({
      where: { status: "PUBLISHED" },
      select: { topic: true, Subtopic: true, Pattern: true }
    });
  });

  it("returns 404 for unpublished or missing questions", async () => {
    const { app, prisma } = buildApp();
    vi.mocked(prisma.question.findFirst).mockResolvedValueOnce(null as never);
    const response = await request(app).get("/questions/not-published");
    expect(response.status).toBe(404);
  });
});
