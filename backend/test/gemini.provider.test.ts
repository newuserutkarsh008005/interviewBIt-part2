import { afterEach, describe, expect, it, vi } from "vitest";
import { GeminiProvider } from "../src/modules/ai/gemini.provider.js";

const config = { apiKey: "test-key", model: "gemini-2.5-flash", baseUrl: "https://example.test", timeoutMs: 1000, maxRetries: 1 };
const response = (status: number, body: unknown) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body
}) as Response;

afterEach(() => vi.unstubAllGlobals());

describe("Gemini provider", () => {
  it("returns candidate text and bounds output tokens", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(200, {
      candidates: [{ content: { parts: [{ text: "Use a hash map." }] } }]
    }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(new GeminiProvider(config).generate("Explain this")).resolves.toEqual({ text: "Use a hash map." });
    const [, options] = fetchMock.mock.calls[0]!;
    expect(JSON.parse(options.body).generationConfig.maxOutputTokens).toBe(1024);
  });

  it("retries transient upstream failures", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response(503, { error: { message: "Temporarily unavailable" } }))
      .mockResolvedValueOnce(response(200, { candidates: [{ content: { parts: [{ text: "Recovered." }] } }] }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(new GeminiProvider(config).generate("Retry")).resolves.toEqual({ text: "Recovered." });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not retry permanent credential errors", async () => {
    const fetchMock = vi.fn().mockResolvedValue(response(401, { error: { message: "Invalid API key" } }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(new GeminiProvider(config).generate("No retry")).rejects.toThrow("Invalid API key");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects empty candidate responses instead of returning an empty success", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(200, { candidates: [] })));
    await expect(new GeminiProvider(config).generate("Empty")).rejects.toThrow("Gemini returned an empty response");
  });

  it("fails locally when no API key is configured", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(new GeminiProvider({ ...config, apiKey: "" }).generate("No key")).rejects.toThrow("AI_API_KEY is missing");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
