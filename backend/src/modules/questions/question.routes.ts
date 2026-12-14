import { Router } from "express";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Environment } from "../../config/environment.js";

const querySchema = z.object({
  topic: z.string().optional(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20)
});

async function readQuestions() {
  const directory = path.resolve(process.cwd(), "../question");
  const files = (await fs.readdir(directory)).filter((file) => file.endsWith(".json"));
  const questions = [];
  for (const file of files) {
    const parsed = JSON.parse(await fs.readFile(path.join(directory, file), "utf8"));
    if (Array.isArray(parsed)) questions.push(...parsed);
  }
  return questions;
}

/**
 * Fail closed: a test is public only when the source explicitly marks it
 * visible. Legacy/missing visibility metadata must never expose test data.
 */
function isCandidateVisibleTest(testCase: any): boolean {
  return testCase?.isHidden === false &&
    String(testCase?.category ?? "").toUpperCase() !== "HIDDEN" &&
    String(testCase?.visibility ?? "").toUpperCase() !== "HIDDEN";
}

function toCandidateTest(testCase: any) {
  return {
    position: testCase.position,
    category: testCase.category,
    stdin: testCase.stdin ?? testCase.input ?? testCase.args
  };
}

export function createQuestionRouter(_env: Environment) {
  const router = Router();

  router.get("/", async (req, res) => {
    const parsed = querySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: { code: "INVALID_QUERY", message: "Invalid question filters", details: parsed.error.issues } });
      return;
    }

    const all = await readQuestions();
    const active = all.filter((question: any) => question.status === "active");
    const filtered = active.filter((question: any) => {
      const topicMatch = !parsed.data.topic || question.topic?.slug === parsed.data.topic;
      const difficultyMatch = !parsed.data.difficulty || question.difficulty?.toUpperCase() === parsed.data.difficulty;
      const searchMatch = !parsed.data.search || `${question.title} ${question.statement}`.toLowerCase().includes(parsed.data.search.toLowerCase());
      return topicMatch && difficultyMatch && searchMatch;
    });
    const offset = (parsed.data.page - 1) * parsed.data.limit;
    const items = filtered.slice(offset, offset + parsed.data.limit).map((question: any) => ({
      slug: question.slug,
      title: question.title,
      difficulty: question.difficulty,
      rating: question.rating,
      rarity: question.rarity,
      topic: question.topic,
      subtopic: question.subtopic,
      pattern: question.pattern,
      statement: question.statement,
      constraints: question.constraints,
      signature: question.signature,
      starterCode: question.starterCode,
      expectedTimeComplexity: question.expectedTimeComplexity,
      expectedSpaceComplexity: question.expectedSpaceComplexity,
      concepts: question.concepts,
      prerequisites: question.prerequisites,
      edgeCaseConcepts: question.edgeCaseConcepts,
      visibleTests: (question.testCases ?? []).filter(isCandidateVisibleTest).map(toCandidateTest)
    }));

    res.json({ data: items, pagination: { page: parsed.data.page, limit: parsed.data.limit, total: filtered.length } });
  });

  router.get("/:slug", async (req, res) => {
    const all = await readQuestions();
    const question = all.find((item: any) => item.slug === req.params.slug && item.status === "active");
    if (!question) {
      res.status(404).json({ error: { code: "QUESTION_NOT_FOUND", message: "Question not found" } });
      return;
    }
    const safe = {
      slug: question.slug,
      title: question.title,
      difficulty: question.difficulty,
      rating: question.rating,
      topic: question.topic,
      subtopic: question.subtopic,
      pattern: question.pattern,
      statement: question.statement,
      constraints: question.constraints,
      signature: question.signature,
      starterCode: question.starterCode,
      expectedTimeComplexity: question.expectedTimeComplexity,
      expectedSpaceComplexity: question.expectedSpaceComplexity,
      concepts: question.concepts,
      prerequisites: question.prerequisites,
      edgeCaseConcepts: question.edgeCaseConcepts,
      visibleTests: (question.testCases ?? []).filter(isCandidateVisibleTest).map(toCandidateTest)
    };
    res.json({ data: safe });
  });

  return router;
}
