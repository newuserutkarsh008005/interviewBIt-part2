import type { SupportedLanguage, TestCase } from "./types.js";

type QuestionSignature = {
  params?: Array<{ name?: unknown }>;
  parameters?: unknown;
};

export function getFunctionParameters(signature: unknown): string[] {
  if (!signature || typeof signature !== "object") {
    throw new Error("Question function signature is missing");
  }
  const value = signature as QuestionSignature;
  let names: string[];
  if (Array.isArray(value.params)) {
    names = value.params.map((parameter) => String(parameter?.name ?? ""));
  } else if (typeof value.parameters === "string") {
    names = value.parameters.split(",").map((name) => name.trim()).filter(Boolean);
  } else {
    throw new Error("Question function parameters are unsupported");
  }

  if (names.length === 0 || names.some((name) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name))) {
    throw new Error("Question function parameter names are invalid");
  }
  return names;
}

export function functionArgumentsForTest(test: any, parameters: string[]): unknown[] {
  if (Array.isArray(test?.args)) return test.args;
  if (Array.isArray(test?.input)) return test.input;
  if (test?.input && typeof test.input === "object") {
    return parameters.map((name) => {
      if (!Object.prototype.hasOwnProperty.call(test.input, name)) {
        throw new Error(`Test input is missing parameter: ${name}`);
      }
      return test.input[name];
    });
  }
  if (typeof test?.stdin === "string") {
    const parsed = JSON.parse(test.stdin);
    if (!Array.isArray(parsed)) throw new Error("Function test stdin must encode an argument array");
    return parsed;
  }
  throw new Error("Question test case does not contain function arguments");
}

function canonicalizeJson(value: any): any {
  if (Array.isArray(value)) return value.map(canonicalizeJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalizeJson(value[key])]));
  }
  return value;
}

export function serializeFunctionExpected(value: unknown): string {
  if (value === undefined) throw new Error("Question test case is missing its expected output");
  const serialized = JSON.stringify(canonicalizeJson(value));
  if (serialized === undefined) throw new Error("Question expected output cannot be serialized");
  return serialized;
}

export function buildFunctionHarness(
  language: SupportedLanguage,
  sourceCode: string,
  functionName: string
): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(functionName)) {
    throw new Error("Question function name is invalid");
  }

  if (language === "python") {
    return `${sourceCode.trimEnd()}

# InterviewBit function-test harness
import json as __ib_json
import sys as __ib_sys
__ib_args = __ib_json.loads(__ib_sys.stdin.read() or "[]")
__ib_result = ${functionName}(*__ib_args)
def __ib_canonical(value):
    if isinstance(value, dict):
        return {key: __ib_canonical(value[key]) for key in sorted(value)}
    if isinstance(value, list):
        return [__ib_canonical(item) for item in value]
    return value
print(__ib_json.dumps(__ib_canonical(__ib_result), separators=(",", ":"), ensure_ascii=False))
`;
  }

  if (language === "javascript") {
    return `${sourceCode.trimEnd()}

// InterviewBit function-test harness
let __ib_input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (__ib_chunk) => { __ib_input += __ib_chunk; });
process.stdin.on("end", () => {
  try {
    const __ib_args = JSON.parse(__ib_input || "[]");
    const __ib_result = ${functionName}(...__ib_args);
    const __ib_canonical = (__ib_value) => {
      if (Array.isArray(__ib_value)) return __ib_value.map(__ib_canonical);
      if (__ib_value && typeof __ib_value === "object") {
        return Object.fromEntries(Object.keys(__ib_value).sort().map((__ib_key) => [__ib_key, __ib_canonical(__ib_value[__ib_key])]));
      }
      return __ib_value;
    };
    Promise.resolve(__ib_result).then((__ib_value) => {
      const __ib_output = JSON.stringify(__ib_canonical(__ib_value));
      if (__ib_output === undefined) throw new Error("Function returned an unserializable value");
      process.stdout.write(__ib_output);
    }).catch((__ib_error) => {
      console.error(__ib_error);
      process.exitCode = 1;
    });
  } catch (__ib_error) {
    console.error(__ib_error);
    process.exitCode = 1;
  }
});
`;
  }

  throw new Error(`Function wrappers are not implemented for ${language}`);
}

export function toExecutionTestCases(
  question: any,
  language: SupportedLanguage,
  maxTests: number
): { sourceCodeLanguageSupported: boolean; functionName: string; testCases: TestCase[] } {
  const functionName = String(question?.functionName ?? "");
  if (!question?.starterCode || typeof question.starterCode[language] !== "string") {
    throw new Error(`Question does not provide a ${language} starter template`);
  }
  const parameters = getFunctionParameters(question.signature);
  const rawTests = Array.isArray(question.testCases) ? question.testCases : [];
  if (rawTests.length === 0) throw new Error("Question has no test cases");
  if (rawTests.length > maxTests) throw new Error(`Question has ${rawTests.length} tests, above the configured per-submission limit of ${maxTests}`);

  const testCases = rawTests.map((test: any, index: number) => ({
    position: Number.isInteger(test?.position) ? test.position : index + 1,
    stdin: JSON.stringify(functionArgumentsForTest(test, parameters)),
    expectedOutput: serializeFunctionExpected(test?.expectedOutput ?? test?.expected),
    hidden: test?.isHidden !== false ||
      String(test?.category ?? "").toUpperCase() === "HIDDEN" ||
      String(test?.visibility ?? "").toUpperCase() === "HIDDEN"
  }));

  return { sourceCodeLanguageSupported: true, functionName, testCases };
}
