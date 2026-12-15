export type GeminiConfig = { apiKey: string; model: string; baseUrl: string; timeoutMs: number; maxRetries: number };

export class GeminiProviderError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
    this.name = "GeminiProviderError";
  }
}

export class GeminiProvider {
  constructor(private config: GeminiConfig) {}

  async generate(prompt: string): Promise<{ text: string }> {
    if (!this.config.apiKey) throw new GeminiProviderError("AI_API_KEY is missing", false);
    const model = this.config.model || "gemini-2.5-flash";
    const url = `${this.config.baseUrl.replace(/\/$/, "")}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.config.apiKey)}`;

    let lastError: unknown;
    for (let attempt = 0; attempt <= this.config.maxRetries; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.config.timeoutMs);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.2, maxOutputTokens: 1024 } }),
          signal: controller.signal
        });
        const body = await response.json().catch(() => null) as any;
        if (!response.ok) {
          const message = body?.error?.message || `Gemini request failed (${response.status})`;
          throw new GeminiProviderError(message, response.status === 429 || response.status >= 500);
        }
        const text = body?.candidates?.[0]?.content?.parts?.map((part: { text?: string }) => part.text || "").join("") || "";
        if (!text.trim()) throw new GeminiProviderError("Gemini returned an empty response", false);
        return { text };
      } catch (error) {
        lastError = error;
        if (error instanceof GeminiProviderError && !error.retryable) break;
      } finally {
        clearTimeout(timer);
      }
    }
    throw lastError instanceof Error ? lastError : new Error("Gemini provider unavailable");
  }
}
