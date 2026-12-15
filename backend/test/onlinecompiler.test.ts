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

  it("does not call a successful run a compilation error because of warnings", async () => {
    const provider = { run: vi.fn().mockResolvedValue({ status: "success", exit_code: 0, output: "1", error: "warning: compiled with gcc" }) };
    const [result] = await new ExecutionService(provider as unknown as OnlineCompilerProvider).runVisible({ language: "cpp", sourceCode: "x", stdin: "" });
    expect(result?.verdict).toBe("Accepted");
  });

  it("does not repeat the provider's error text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: "account secret-detail" }), { status: 400 })));
    const provider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "k", timeoutMs: 1000 });
    await expect(provider.run({ language: "python", sourceCode: "", stdin: "" })).rejects.toThrow("OnlineCompiler request failed");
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
  it("bounds the public compiler-list request with the configured timeout", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
    })));
    const provider = new OnlineCompilerProvider({ baseUrl: "https://api.onlinecompiler.io", apiKey: "", timeoutMs: 5 });
    await expect(provider.verifySupportedLanguages()).rejects.toMatchObject({
      code: "ONLINECOMPILER_TIMEOUT", statusCode: 504
    });
  });
});
