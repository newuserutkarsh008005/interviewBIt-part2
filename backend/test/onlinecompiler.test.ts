import { describe, expect, it, vi } from "vitest";
import { OnlineCompilerProvider, OnlineCompilerProviderError } from "../src/modules/execution/onlinecompiler.provider.js";
import { ExecutionService } from "../src/modules/execution/execution.service.js";

describe("OnlineCompiler provider", () => {
  it("sends the exact sync run contract", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      output: "2\n", error: "", status: "success", exit_code: 0, signal: null,
      truncated: false, time: "0.02", total: "0.03", memory: "8192", time_limit: 30, memory_limit: 512
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "test-key", timeoutMs: 1000 });
    const result = await provider.run({ language: "python", sourceCode: "print(2)", stdin: "" });
    expect(result).toMatchObject({ status: "success", output: "2\n", exit_code: 0 });

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.onlinecompiler.io/api/run-code-sync/");
    expect(options.headers).toMatchObject({ Authorization: "test-key", "Content-Type": "application/json" });
    expect(JSON.parse(String(options.body))).toEqual({ compiler: "python-3.14", code: "print(2)", input: "" });
  });

  it("normalizes wrong answers from run-tests", async () => {
    const provider = {
      runTests: vi.fn().mockResolvedValue({ verdict: "wrong_answer", score: 50, passed: 1, total: 2, compile_error: null,
        tests: [
          { verdict: "accepted", hidden: false, output: "3\n", error: "", exit_code: 0 },
          { verdict: "wrong_answer", hidden: true, output: "4\n", error: "", exit_code: 0 }
        ] })
    };
    const service = new ExecutionService(provider as unknown as OnlineCompilerProvider);
    const result = await service.evaluateHidden({
      language: "python", sourceCode: "print()", testCases: [
        { position: 1, stdin: "1 2", expectedOutput: "3", hidden: true },
        { position: 2, stdin: "2 3", expectedOutput: "5", hidden: true }
      ]
    });
    expect(result.verdict).toBe("Wrong Answer");
    expect(result.passed).toBe(1);
  });

  it("normalizes compilation errors", async () => {
    const provider = { runTests: vi.fn().mockResolvedValue({ verdict: "compilation_error", score: 0, passed: 0, total: 1,
      compile_error: "SyntaxError: invalid syntax", tests: [{ verdict: "compilation_error", hidden: false, error: "SyntaxError: invalid syntax" }] }) };
    const service = new ExecutionService(provider as unknown as OnlineCompilerProvider);
    const result = await service.evaluateHidden({ language: "python", sourceCode: "bad", testCases: [{ position: 1, stdin: "", expectedOutput: "", hidden: true }] });
    expect(result.verdict).toBe("Compilation Error");
  });

  it("normalizes runtime and timeout results", async () => {
    const provider = { runTests: vi.fn().mockResolvedValue({ verdict: "runtime_error", score: 0, passed: 0, total: 2,
      compile_error: null, tests: [{ verdict: "runtime_error", hidden: false, exit_code: 1, error: "Traceback" }, { verdict: "time_limit_exceeded", hidden: false, exit_code: 124, error: "" }] }) };
    const service = new ExecutionService(provider as unknown as OnlineCompilerProvider);
    const result = await service.evaluateHidden({ language: "python", sourceCode: "bad", testCases: [{ position: 1, stdin: "", expectedOutput: "", hidden: true }, { position: 2, stdin: "", expectedOutput: "", hidden: true }] });
    expect(result.results[0]?.verdict).toBe("Runtime Error");
    expect(result.results[1]?.verdict).toBe("Time Limit Exceeded");
  });

  it("passes hidden flag through to provider (Bug 1 regression)", async () => {
    const provider = {
      runTests: vi.fn().mockResolvedValue({ verdict: "accepted", score: 100, passed: 3, total: 3, compile_error: null,
        tests: [
          { verdict: "accepted", hidden: false, output: "3\n", error: "", exit_code: 0 },
          { verdict: "accepted", hidden: true, output: "5\n", error: "", exit_code: 0 },
          { verdict: "accepted", hidden: true, output: "7\n", error: "", exit_code: 0 }
        ] })
    };
    const service = new ExecutionService(provider as unknown as OnlineCompilerProvider);
    await service.evaluateHidden({
      language: "python", sourceCode: "print()", testCases: [
        { position: 1, stdin: "1 2", expectedOutput: "3", hidden: false },
        { position: 2, stdin: "2 3", expectedOutput: "5", hidden: true },
        { position: 3, stdin: "3 4", expectedOutput: "7", hidden: true }
      ]
    });
    const passedTests = provider.runTests.mock.calls[0]![0].tests;
    expect(passedTests[0].hidden).toBe(false);
    expect(passedTests[1].hidden).toBe(true);
    expect(passedTests[2].hidden).toBe(true);
  });

  it("distinguishes invalid credentials", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Invalid or inactive API key" }), { status: 404, headers: { "Content-Type": "application/json" } })));
    const provider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "bad-key", timeoutMs: 1000 });
    await expect(provider.run({ language: "python", sourceCode: "print(1)", stdin: "" })).rejects.toMatchObject({ code: "ONLINECOMPILER_INVALID_KEY", statusCode: 502 });
  });

  it("distinguishes provider outages and request timeouts", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "Execution queue unavailable" }), { status: 503, headers: { "Content-Type": "application/json" } })));
    const provider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "test-key", timeoutMs: 1000 });
    await expect(provider.run({ language: "python", sourceCode: "print(1)", stdin: "" })).rejects.toMatchObject({ code: "ONLINECOMPILER_UNAVAILABLE", statusCode: 503 });

    vi.stubGlobal("fetch", vi.fn().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    })));
    const timeoutProvider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "test-key", timeoutMs: 5 });
    await expect(timeoutProvider.run({ language: "python", sourceCode: "print(1)", stdin: "" })).rejects.toMatchObject({ code: "ONLINECOMPILER_TIMEOUT", statusCode: 504 });
  });

  it("never accepts an empty test suite", async () => {
    const provider = { runTests: vi.fn() };
    const service = new ExecutionService(provider as unknown as OnlineCompilerProvider);
    const result = await service.evaluateHidden({ language: "python", sourceCode: "pass", testCases: [] });
    expect(result).toMatchObject({ verdict: "Internal Error", passed: 0, total: 0 });
    expect(provider.runTests).not.toHaveBeenCalled();
  });

  it("rejects incomplete provider test results instead of accepting them", async () => {
    const provider = {
      runTests: vi.fn().mockResolvedValue({
        verdict: "accepted", score: 100, passed: 1, total: 1, compile_error: null,
        tests: [{ verdict: "accepted", hidden: false, output: "1", error: "", exit_code: 0 }]
      })
    };
    const service = new ExecutionService(provider as unknown as OnlineCompilerProvider);
    const result = await service.evaluateHidden({
      language: "python", sourceCode: "print(1)",
      testCases: [
        { position: 1, stdin: "", expectedOutput: "1", hidden: false },
        { position: 2, stdin: "", expectedOutput: "2", hidden: true }
      ]
    });
    expect(result.verdict).toBe("Internal Error");
    expect(result.total).toBe(2);
  });


  it("sends run-tests using the documented request contract", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      verdict: "accepted", score: 100, passed: 1, total: 1, compile_error: null,
      tests: [{ verdict: "accepted", hidden: false, output: "2", error: "", exit_code: 0 }]
    }), { status: 200, headers: { "Content-Type": "application/json" } }));
    vi.stubGlobal("fetch", fetchMock);

    const provider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "test-key", timeoutMs: 1000 });
    await provider.runTests({
      language: "python",
      sourceCode: "def solve(x): return x * 2",
      tests: [{ input: "[2]", expectedOutput: "4", hidden: true }]
    });

    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.onlinecompiler.io/api/run-tests/");
    expect(JSON.parse(String(options.body))).toEqual({
      compiler: "python-3.14",
      code: "def solve(x): return x * 2",
      tests: [{ input: "[2]", expected_output: "4", hidden: true }],
      checker: "trim",
      scoring: "all_or_nothing",
      stop_on_failure: false
    });
  });

  it("verifies the configured compiler ids against the public compiler list", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      compilers: ["gcc-15", "g++-15-cpp20", "openjdk-25", "python-3.14", "nodejs-24"].map((id) => ({ id }))
    }), { status: 200, headers: { "Content-Type": "application/json" } })));

    const provider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "test-key", timeoutMs: 1000 });
    await expect(provider.verifySupportedLanguages()).resolves.toEqual(["c", "cpp", "java", "python", "javascript"]);
  });

});
