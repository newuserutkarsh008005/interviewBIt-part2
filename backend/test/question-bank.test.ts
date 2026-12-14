import { describe, expect, it } from "vitest";
import { validateQuestionBankFiles } from "../src/modules/questions/question-bank.js";

function record(overrides: Record<string, unknown> = {}) {
  return {
    slug: "same-question",
    title: "Same Question",
    statement: "Return the value.",
    constraints: ["1 <= n <= 10"],
    difficulty: "EASY",
    rating: 1000,
    status: "DRAFT",
    topic: { slug: "arrays", name: "Arrays" },
    subtopic: { slug: "basic", name: "Basic" },
    pattern: { slug: "lookup", name: "Lookup" },
    functionName: "solve",
    signature: { params: [{ name: "value" }] },
    starterCode: { python: "def solve(value): pass" },
    expectedTimeComplexity: "O(1)",
    expectedSpaceComplexity: "O(1)",
    testCases: [{ position: 1, args: [1], expected: 1, isHidden: false }],
    ...overrides
  };
}

describe("question bank validation", () => {
  it("validates records and deterministically namespaces duplicate question and pattern slugs", () => {
    const first = record();
    const second = record({
      topic: { slug: "hashing", name: "Hashing" },
      subtopic: { slug: "hash-basics", name: "Hash Basics" },
      pattern: { slug: "lookup", name: "Lookup" }
    });
    const result = validateQuestionBankFiles([
      { file: "arrays.json", content: JSON.stringify([first]) },
      { file: "hashing.json", content: JSON.stringify([second]) }
    ]);

    expect(result.errors).toEqual([]);
    expect(result.records.map((item) => item.slug).sort()).toEqual([
      "arrays-same-question",
      "hashing-same-question"
    ]);
    expect(result.records.map((item) => item.pattern.slug).sort()).toEqual([
      "arrays-lookup",
      "hashing-lookup"
    ]);
  });

  it("allows questions in one topic to share a pattern", () => {
    const result = validateQuestionBankFiles([
      { file: "arrays.json", content: JSON.stringify([record({ slug: "first" }), record({ slug: "second" })]) }
    ]);

    expect(result.errors).toEqual([]);
    expect(result.records.map((item) => item.pattern.slug)).toEqual(["lookup", "lookup"]);
  });

  it("rejects pattern slugs that still collide after topic namespacing", () => {
    const result = validateQuestionBankFiles([
      {
        file: "collision.json",
        content: JSON.stringify([
          record({ slug: "first" }),
          record({ slug: "second", topic: { slug: "hashing", name: "Hashing" } }),
          record({ slug: "third", pattern: { slug: "arrays-lookup", name: "Arrays Lookup" } })
        ])
      }
    ]);

    expect(result.errors).toContain("duplicate pattern slug after topic namespacing: arrays-lookup");
  });

  it("rejects records without expected output or executable starter code", () => {
    const invalid = record({
      starterCode: {},
      testCases: [{ position: 1, args: [1] }]
    });
    const result = validateQuestionBankFiles([
      { file: "invalid.json", content: JSON.stringify([invalid]) }
    ]);

    expect(result.records).toHaveLength(0);
    expect(result.errors.some((error) => error.includes("expected or expectedOutput is required"))).toBe(true);
    expect(result.errors.some((error) => error.includes("starterCode"))).toBe(true);
  });

  it("rejects duplicate test positions and malformed JSON", () => {
    const invalid = record({
      testCases: [
        { position: 1, args: [1], expected: 1 },
        { position: 1, args: [2], expected: 2 }
      ]
    });
    const result = validateQuestionBankFiles([
      { file: "duplicates.json", content: JSON.stringify([invalid]) },
      { file: "broken.json", content: "{not-json" }
    ]);

    expect(result.errors.some((error) => error.includes("test case positions must be unique"))).toBe(true);
    expect(result.errors.some((error) => error.includes("invalid JSON"))).toBe(true);
  });
});
