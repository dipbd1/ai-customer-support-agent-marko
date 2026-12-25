import { expect, test } from "vitest";
import { startService } from "./service.ts";

test("the health page names the provider and model in use, and never a key", async () => {
  const s = await startService({
    LLM_API_KEY: "main-secret", LLM_BASE_URL: "https://openrouter.ai/api/v1", LLM_MODEL: "company/model-a",
    LLM_FALLBACK_API_KEY: "fallback-secret", LLM_FALLBACK_BASE_URL: "http://localhost:8090/v1", LLM_FALLBACK_MODEL: "model-b",
  });
  try {
    const { status, body } = await s.call("GET", "/healthz");
    expect(status).toBe(200);
    expect(body).toEqual({
      ok: true, version: "dev",
      models: [
        { role: "main", provider: "openrouter.ai", model: "company/model-a" },
        { role: "fallback", provider: "localhost:8090", model: "model-b" },
      ],
    });
    expect(JSON.stringify(body)).not.toMatch(/secret/);
  } finally {
    await s.close();
  }
});
