import { describe, expect, it } from "vitest";
import { rankQuestions, explainChoice } from "../src/modules/intelligence/selection.js";

const context = { targetRating: 1200, seen: new Set(["attempted"]), weak: new Set(["arrays", "two-pointers"]) };

describe("adaptive question selection", () => {
  it("prioritizes unseen questions before rating proximity", () => {
    const records = [
      { slug: "attempted", rating: 1200, topic: "strings", subtopic: "string-basics", pattern: "hashing" },
      { slug: "unseen", rating: 1400, topic: "strings", subtopic: "string-basics", pattern: "hashing" }
    ];
    expect(rankQuestions(records, context).map((item) => item.slug)).toEqual(["unseen", "attempted"]);
  });

  it("prioritizes weak topic or pattern matches among equally unseen questions", () => {
    const records = [
      { slug: "ordinary", rating: 1200, topic: "strings", subtopic: "string-basics", pattern: "hashing" },
      { slug: "weak-pattern", rating: 1500, topic: "strings", subtopic: "string-basics", pattern: "two-pointers" },
      { slug: "weak-topic", rating: 1600, topic: "arrays", subtopic: "array-basics", pattern: "binary-search" }
    ];
    expect(rankQuestions(records, context).map((item) => item.slug)).toEqual(["weak-pattern", "weak-topic", "ordinary"]);
  });

  it("explains seen status and rating distance deterministically", () => {
    expect(explainChoice({ slug: "attempted", topic: "strings", subtopic: "string-basics", pattern: "hashing", rating: 1300 }, context)).toMatchObject({
      seenBefore: true, targetsWeakArea: false, ratingDistance: 100
    });
  });
});
