import { describe, expect, it } from "vitest";
import {
  buildFunctionHarness,
  functionArgumentsForTest,
  getFunctionParameters,
  serializeFunctionExpected,
  toExecutionTestCases
} from "../src/modules/execution/function-wrapper.js";

describe("function execution wrapper", () => {
  it("reads modern parameter metadata", () => {
    expect(getFunctionParameters({
      params: [{ name: "nums", type: "integer[]" }, { name: "target", type: "integer" }]
    })).toEqual(["nums", "target"]);
  });

  it("reads legacy linked-list parameter metadata", () => {
    expect(getFunctionParameters({ parameters: "values, left, right" })).toEqual(["values", "left", "right"]);
  });

  it("converts positional test arguments", () => {
    expect(functionArgumentsForTest({ args: [[1, 2, 3], 2] }, ["nums", "target"])).toEqual([[1, 2, 3], 2]);
  });

  it("converts object-shaped linked-list inputs using signature order", () => {
    expect(functionArgumentsForTest({ input: { values: [1, 2, 3], pos: 1 } }, ["values", "pos"]))
      .toEqual([[1, 2, 3], 1]);
  });

  it("serializes expected return values as JSON", () => {
    expect(serializeFunctionExpected([2, 1])).toBe("[2,1]");
    expect(serializeFunctionExpected("hello")).toBe('"hello"');
    expect(serializeFunctionExpected(true)).toBe("true");
    expect(serializeFunctionExpected({ z: 1, a: { y: 2, b: 3 } })).toBe('{"a":{"b":3,"y":2},"z":1}');
  });

  it("creates Python and JavaScript invocation harnesses", () => {
    expect(buildFunctionHarness("python", "def reverseList(values):\n    return values[::-1]", "reverseList"))
      .toContain("reverseList(*__ib_args)");
    expect(buildFunctionHarness("javascript", "function reverseList(values) { return values.reverse(); }", "reverseList"))
      .toContain("reverseList(...__ib_args)");
  });

  it("maps the linked-list JSON contract into executable test cases", () => {
    const plan = toExecutionTestCases({
      functionName: "reverseList",
      signature: { parameters: "values", returns: "number[]" },
      starterCode: { python: "def reverseList(values): pass" },
      testCases: [
        { input: { values: [1, 2] }, expectedOutput: [2, 1], isHidden: false, category: "NORMAL" },
        { input: { values: [1, 2, 3] }, expectedOutput: [3, 2, 1], isHidden: true, category: "EDGE" }
      ]
    }, "python", 32);

    expect(plan.functionName).toBe("reverseList");
    expect(plan.testCases).toEqual([
      { position: 1, stdin: "[[1,2]]", expectedOutput: "[2,1]", hidden: false },
      { position: 2, stdin: "[[1,2,3]]", expectedOutput: "[3,2,1]", hidden: true }
    ]);
  });

  it("fails closed for missing visibility and missing expected output", () => {
    const legacyVisibility = toExecutionTestCases({
      functionName: "solve",
      signature: { params: [{ name: "value" }] },
      starterCode: { python: "def solve(value): return value" },
      testCases: [{ args: [1], expected: 1 }]
    }, "python", 32);
    expect(legacyVisibility.testCases[0]?.hidden).toBe(true);

    expect(() => toExecutionTestCases({
      functionName: "solve",
      signature: { params: [{ name: "value" }] },
      starterCode: { python: "def solve(value): return value" },
      testCases: [{ args: [1], isHidden: false }]
    }, "python", 32)).toThrow(/missing its expected output/i);
  });

  it("rejects empty and oversized test suites", () => {
    const base = {
      functionName: "solve",
      signature: { params: [{ name: "value" }] },
      starterCode: { python: "def solve(value): return value" }
    };
    expect(() => toExecutionTestCases({ ...base, testCases: [] }, "python", 32)).toThrow(/no test cases/i);
    expect(() => toExecutionTestCases({
      ...base,
      testCases: Array.from({ length: 33 }, (_, index) => ({ args: [index], expected: index }))
    }, "python", 32)).toThrow(/above the configured per-submission limit/i);
  });

  it("rejects languages without a question starter template", () => {
    expect(() => toExecutionTestCases({
      functionName: "solve",
      signature: { params: [{ name: "value" }] },
      starterCode: { python: "def solve(value): return value" },
      testCases: [{ args: [1], expected: 1 }]
    }, "cpp", 32)).toThrow(/does not provide a cpp starter template/i);
  });
});
