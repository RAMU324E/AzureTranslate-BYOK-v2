import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const storageState = vi.hoisted(() => ({
  data: {} as Record<string, unknown>,
  get: vi.fn(),
  set: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("webextension-polyfill", () => ({
  default: {
    storage: {
      local: {
        get: storageState.get,
        set: storageState.set,
        remove: storageState.remove,
      },
    },
  },
}));

import { TranslationCache } from "./cache";
import { TranslationScheduler } from "./scheduler";
import { ClaudeService } from "./services/claude";
import { GeminiService } from "./services/gemini";
import { OpenAICompatibleService } from "./services/openai-compatible";
import { OpenAIResponsesService } from "./services/openai-responses";
import {
  USAGE_FLUSH_DELAY_MS,
  USAGE_STATS_STORAGE_KEY,
  _resetUsageStatsMemoryForTests,
  clearUsageStats,
  computePromptCacheHitRate,
  flushUsageStats,
  getUsageStats,
  localDateKey,
  recordLocalCacheHit,
  recordUsage,
  summarizeUsageRange,
} from "./usage-stats";

function sse(...events: unknown[]): Response {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
      "data: [DONE]\n\n",
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
}

beforeEach(() => {
  storageState.data = {};
  storageState.get.mockReset().mockImplementation(async (key?: string) => {
    if (!key) return { ...storageState.data };
    return key in storageState.data
      ? { [key]: structuredClone(storageState.data[key]) }
      : {};
  });
  storageState.set
    .mockReset()
    .mockImplementation(async (items: Record<string, unknown>) => {
      for (const [key, value] of Object.entries(items)) {
        storageState.data[key] = structuredClone(value);
      }
    });
  storageState.remove.mockReset().mockImplementation(async (key: string) => {
    delete storageState.data[key];
  });
  _resetUsageStatsMemoryForTests();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("usage-stats persistence and aggregation", () => {
  it("coalesces rapid recordUsage and recordLocalCacheHit writes into a single throttled flush", async () => {
    vi.useFakeTimers();
    const today = new Date(2026, 4, 15, 10, 0, 0);
    vi.setSystemTime(today);

    recordUsage({
      serviceId: "claude",
      scene: "web",
      inputTokens: 1000,
      cachedTokens: 600,
      outputTokens: 200,
      date: today,
    });
    recordUsage({
      serviceId: "claude",
      scene: "manga",
      inputTokens: 500,
      cachedTokens: 250,
      outputTokens: 100,
      date: today,
    });
    recordLocalCacheHit({
      serviceId: "claude",
      scene: "web",
      count: 4,
      date: today,
    });

    // Not flushed before the throttle window elapses.
    expect(storageState.set).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(USAGE_FLUSH_DELAY_MS + 50);
    expect(storageState.set).toHaveBeenCalledTimes(1);

    const key = localDateKey(today);
    const persisted = storageState.data[USAGE_STATS_STORAGE_KEY] as Record<
      string,
      unknown
    >;
    expect(persisted).toHaveProperty(key);

    // Simulate MV3 service worker restart and verify stats reload cleanly.
    _resetUsageStatsMemoryForTests();
    const loaded = await getUsageStats();
    const summary = summarizeUsageRange(loaded, 1, today);
    expect(summary.total).toEqual({
      requests: 2,
      inputTokens: 1500,
      cachedTokens: 850,
      outputTokens: 300,
      localCacheHits: 4,
    });
    expect(summary.totalTokens).toBe(1800);
    expect(summary.promptCacheHitPercent).toBe(56.7);
    expect(summary.byService.claude?.requests).toBe(2);
    expect(summary.byScene.web?.localCacheHits).toBe(4);
    expect(summary.byScene.manga?.inputTokens).toBe(500);
  });

  it("prunes entries older than 30 days and summarizes 1/7/30 day ranges", async () => {
    const now = new Date(2026, 4, 30, 12, 0, 0);
    vi.useFakeTimers();
    vi.setSystemTime(now);

    const dToday = new Date(2026, 4, 30);
    const d5DaysAgo = new Date(2026, 4, 25);
    const d20DaysAgo = new Date(2026, 4, 10);
    const d40DaysAgo = new Date(2026, 3, 20);

    recordUsage({
      serviceId: "openai-compatible",
      scene: "web",
      inputTokens: 100,
      cachedTokens: 50,
      outputTokens: 20,
      date: dToday,
    });
    recordUsage({
      serviceId: "gemini",
      scene: "pdf",
      inputTokens: 400,
      cachedTokens: 100,
      outputTokens: 80,
      date: d5DaysAgo,
    });
    recordUsage({
      serviceId: "claude",
      scene: "epub",
      inputTokens: 1000,
      cachedTokens: 800,
      outputTokens: 200,
      date: d20DaysAgo,
    });
    recordUsage({
      serviceId: "old-service",
      scene: "web",
      inputTokens: 9999,
      outputTokens: 9999,
      date: d40DaysAgo,
    });

    await flushUsageStats();
    const stats = await getUsageStats();

    expect(stats[localDateKey(d40DaysAgo)]).toBeUndefined();
    expect(stats[localDateKey(d20DaysAgo)]).toBeDefined();

    const s1 = summarizeUsageRange(stats, 1, now);
    expect(s1.total.inputTokens).toBe(100);
    expect(s1.totalTokens).toBe(120);

    const s7 = summarizeUsageRange(stats, 7, now);
    expect(s7.total.inputTokens).toBe(500);
    expect(s7.total.cachedTokens).toBe(150);
    expect(s7.total.outputTokens).toBe(100);

    const s30 = summarizeUsageRange(stats, 30, now);
    expect(s30.total.inputTokens).toBe(1500);
    expect(s30.total.cachedTokens).toBe(950);
    expect(s30.total.outputTokens).toBe(300);
    expect(s30.totalTokens).toBe(1800);
  });

  it("clamps prompt cache hit rate safely to [0, 1] and clears stats cleanly", async () => {
    expect(computePromptCacheHitRate(0, 0)).toBe(0);
    expect(computePromptCacheHitRate(100, 0)).toBe(0);
    expect(computePromptCacheHitRate(250, 1000)).toBe(0.25);
    expect(computePromptCacheHitRate(2000, 1000)).toBe(1);

    recordUsage({
      serviceId: "openai-compatible",
      scene: "assistant",
      inputTokens: 300,
      cachedTokens: 400, // exceeds inputTokens; should normalize safely
      outputTokens: 50,
    });
    await flushUsageStats();

    const beforeClear = summarizeUsageRange(await getUsageStats(), 1);
    expect(beforeClear.total.cachedTokens).toBeLessThanOrEqual(
      beforeClear.total.inputTokens,
    );
    expect(beforeClear.promptCacheHitRate).toBeLessThanOrEqual(1);

    await clearUsageStats();
    expect(await getUsageStats()).toEqual({});
    expect(storageState.remove).toHaveBeenCalledWith(USAGE_STATS_STORAGE_KEY);
  });
});

describe("AI adapter cachedTokens & streaming usage capture", () => {
  const translateReq = {
    texts: ["hello"],
    from: "en" as const,
    to: "zh-CN" as const,
  };

  it("captures OpenAI-compatible cached_tokens, prompt_cache_hit_tokens, and guards stream_options to official OpenAI URL only", async () => {
    const capturedBodies: Array<{ url: string; body: Record<string, unknown> }> =
      [];

    // 1) Non-streaming OpenAI prompt_tokens_details.cached_tokens
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedBodies.push({
          url,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "- id: 1\n  text: 你好" } }],
            usage: {
              prompt_tokens: 500,
              completion_tokens: 40,
              prompt_tokens_details: { cached_tokens: 320 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const res1 = await new OpenAICompatibleService().translate(
      translateReq,
      new AbortController().signal,
    );
    expect(res1.usage).toEqual({
      inputTokens: 500,
      cachedTokens: 320,
      outputTokens: 40,
    });

    // 2) DeepSeek prompt_cache_hit_tokens
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "- id: 1\n  text: 你好" } }],
            usage: {
              prompt_tokens: 600,
              completion_tokens: 50,
              prompt_cache_hit_tokens: 450,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const res2 = await new OpenAICompatibleService({
      baseUrl: "https://api.deepseek.com/v1",
    }).translate(translateReq, new AbortController().signal);
    expect(res2.usage).toEqual({
      inputTokens: 600,
      cachedTokens: 450,
      outputTokens: 50,
    });

    // 3) Official OpenAI streaming adds stream_options.include_usage and parses chunk.usage
    capturedBodies.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedBodies.push({
          url,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return sse(
          { choices: [{ delta: { content: "- id: 1\n  text: 你好" } }] },
          {
            choices: [],
            usage: {
              prompt_tokens: 800,
              completion_tokens: 60,
              prompt_tokens_details: { cached_tokens: 640 },
            },
          },
        );
      }),
    );
    const resOfficial = await new OpenAICompatibleService({
      baseUrl: "https://api.openai.com/v1",
      stream: true,
    }).translate(translateReq, new AbortController().signal);
    expect(capturedBodies[0]?.body.stream_options).toEqual({
      include_usage: true,
    });
    expect(resOfficial.usage).toEqual({
      inputTokens: 800,
      cachedTokens: 640,
      outputTokens: 60,
    });

    // 4) Third-party relay streaming NEVER sends stream_options, yet still parses chunk.usage if returned
    capturedBodies.length = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedBodies.push({
          url,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return sse(
          { choices: [{ delta: { content: "- id: 1\n  text: 你好" } }] },
          {
            choices: [],
            usage: {
              prompt_tokens: 300,
              completion_tokens: 25,
              prompt_cache_hit_tokens: 180,
            },
          },
        );
      }),
    );
    const resRelay = await new OpenAICompatibleService({
      baseUrl: "https://relay.example.com/v1",
      stream: true,
    }).translate(translateReq, new AbortController().signal);
    expect(capturedBodies[0]?.body).not.toHaveProperty("stream_options");
    expect(resRelay.usage).toEqual({
      inputTokens: 300,
      cachedTokens: 180,
      outputTokens: 25,
    });
  });

  it("captures OpenAI Responses cached_tokens in JSON and SSE response.completed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            output_text: '- id: 1\n  text: "你好"',
            usage: {
              input_tokens: 900,
              output_tokens: 45,
              input_tokens_details: { cached_tokens: 720 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const resJson = await new OpenAIResponsesService().translate(
      translateReq,
      new AbortController().signal,
    );
    expect(resJson.usage).toEqual({
      inputTokens: 900,
      cachedTokens: 720,
      outputTokens: 45,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse(
          { type: "response.output_text.delta", delta: '- id: 1\n  text: "你好"' },
          {
            type: "response.completed",
            response: {
              usage: {
                input_tokens: 1200,
                output_tokens: 70,
                input_tokens_details: { cached_tokens: 1000 },
              },
            },
          },
        ),
      ),
    );
    const resSse = await new OpenAIResponsesService({ stream: true }).translate(
      translateReq,
      new AbortController().signal,
    );
    expect(resSse.usage).toEqual({
      inputTokens: 1200,
      cachedTokens: 1000,
      outputTokens: 70,
    });
  });

  it("captures Claude cache_read_input_tokens in JSON and SSE message_start + message_delta", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse(
          {
            type: "message_start",
            message: {
              usage: {
                input_tokens: 50,
                cache_creation_input_tokens: 150,
                cache_read_input_tokens: 800,
                output_tokens: 1,
              },
            },
          },
          {
            type: "content_block_delta",
            delta: { type: "text_delta", text: "- id: 1\n  text: 你好" },
          },
          {
            type: "message_delta",
            usage: { output_tokens: 35 },
          },
        ),
      ),
    );
    const res = await new ClaudeService({ stream: true }).translate(
      translateReq,
      new AbortController().signal,
    );
    expect(res.usage).toEqual({
      inputTokens: 1000,
      cachedTokens: 800,
      outputTokens: 35,
    });
    expect(res.usage!.cachedTokens!).toBeLessThanOrEqual(
      res.usage!.inputTokens!,
    );
  });

  it("captures Gemini cachedContentTokenCount in JSON and SSE", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: "- id: 1\n  text: 你好" }] } },
            ],
            usageMetadata: {
              promptTokenCount: 700,
              cachedContentTokenCount: 500,
              candidatesTokenCount: 30,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const resJson = await new GeminiService().translate(
      translateReq,
      new AbortController().signal,
    );
    expect(resJson.usage).toEqual({
      inputTokens: 700,
      cachedTokens: 500,
      outputTokens: 30,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse(
          {
            candidates: [{ content: { parts: [{ text: "- id: 1\n" }] } }],
            usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 5 },
          },
          {
            candidates: [{ content: { parts: [{ text: "  text: 你好" }] } }],
            usageMetadata: {
              promptTokenCount: 700,
              cachedContentTokenCount: 490,
              candidatesTokenCount: 28,
            },
          },
        ),
      ),
    );
    const resSse = await new GeminiService({ stream: true }).translate(
      translateReq,
      new AbortController().signal,
    );
    expect(resSse.usage).toEqual({
      inputTokens: 700,
      cachedTokens: 490,
      outputTokens: 28,
    });
  });

  it("records scheduler usage and local cache hits with inferred scene", async () => {
    const cache = new TranslationCache({ indexedDB: null });
    await cache.set(
      { serviceId: "openai-compatible", from: "en", to: "zh-CN", text: "cached" },
      { text: "已缓存", ts: Date.now() },
    );

    const scheduler = new TranslationScheduler({
      cache,
      services: [
        {
          id: "openai-compatible",
          name: "OpenAI",
          maxBatchSize: 10,
          maxBatchChars: 10_000,
          rateLimit: { rps: 100, concurrency: 2 },
          placeholder: { open: "{", close: "}" },
          translate: async ({ texts }) => ({
            texts: texts.map(() => "新译文"),
            usage: { inputTokens: 400, cachedTokens: 200, outputTokens: 60 },
          }),
        },
      ],
    });

    await scheduler.translateParagraphs({
      tabId: 1,
      requestId: "pdf-1",
      items: [
        { id: "a", text: "cached" },
        { id: "b", text: "fresh" },
      ],
      from: "en",
      to: "zh-CN",
      serviceId: "openai-compatible",
      onResult: () => undefined,
    });

    await flushUsageStats();
    const summary = summarizeUsageRange(await getUsageStats(), 1);
    expect(summary.total).toEqual({
      requests: 1,
      inputTokens: 400,
      cachedTokens: 200,
      outputTokens: 60,
      localCacheHits: 1,
    });
    expect(summary.byScene.pdf?.localCacheHits).toBe(1);
    expect(summary.byScene.pdf?.cachedTokens).toBe(200);
  });

  it("captures assistant streaming usage via consumeAssistantUsage across adapters", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string) => {
        if (url.includes("anthropic")) {
          return Promise.resolve(
            sse(
              {
                type: "message_start",
                message: {
                  usage: {
                    input_tokens: 40,
                    cache_read_input_tokens: 260,
                  },
                },
              },
              {
                type: "content_block_delta",
                delta: { type: "text_delta", text: "Claude reply" },
              },
              { type: "message_delta", usage: { output_tokens: 18 } },
            ),
          );
        }
        if (url.includes("generativelanguage")) {
          return Promise.resolve(
            sse({
              candidates: [{ content: { parts: [{ text: "Gemini reply" }] } }],
              usageMetadata: {
                promptTokenCount: 200,
                cachedContentTokenCount: 120,
                candidatesTokenCount: 15,
              },
            }),
          );
        }
        if (url.includes("/responses")) {
          return Promise.resolve(
            sse(
              { type: "response.output_text.delta", delta: "Responses reply" },
              {
                type: "response.completed",
                response: {
                  usage: {
                    input_tokens: 350,
                    output_tokens: 22,
                    input_tokens_details: { cached_tokens: 250 },
                  },
                },
              },
            ),
          );
        }
        return Promise.resolve(
          sse(
            { choices: [{ delta: { content: "OpenAI reply" } }] },
            {
              choices: [],
              usage: {
                prompt_tokens: 500,
                completion_tokens: 30,
                prompt_tokens_details: { cached_tokens: 400 },
              },
            },
          ),
        );
      }),
    );

    const reqOpenAi = { kind: "chat" as const, text: "hi", service: "openai-compatible" };
    const reqResp = { kind: "chat" as const, text: "hi", service: "openai-responses" };
    const reqClaude = { kind: "chat" as const, text: "hi", service: "claude" };
    const reqGemini = { kind: "chat" as const, text: "hi", service: "gemini" };

    const openai = new OpenAICompatibleService();
    const responses = new OpenAIResponsesService();
    const claude = new ClaudeService();
    const gemini = new GeminiService();

    await openai.onPartial!(reqOpenAi, () => undefined, new AbortController().signal);
    await responses.onPartial!(reqResp, () => undefined, new AbortController().signal);
    await claude.onPartial!(reqClaude, () => undefined, new AbortController().signal);
    await gemini.onPartial!(reqGemini, () => undefined, new AbortController().signal);

    expect(openai.consumeAssistantUsage(reqOpenAi)).toEqual({
      inputTokens: 500,
      cachedTokens: 400,
      outputTokens: 30,
    });
    expect(openai.consumeAssistantUsage(reqOpenAi)).toBeUndefined();
    expect(responses.consumeAssistantUsage(reqResp)).toEqual({
      inputTokens: 350,
      cachedTokens: 250,
      outputTokens: 22,
    });
    expect(claude.consumeAssistantUsage(reqClaude)).toEqual({
      inputTokens: 300,
      cachedTokens: 260,
      outputTokens: 18,
    });
    expect(gemini.consumeAssistantUsage(reqGemini)).toEqual({
      inputTokens: 200,
      cachedTokens: 120,
      outputTokens: 15,
    });
  });

  it("sanitizes null/invalid/out-of-range usage and preserves SSE counts via Math.max across all 4 adapters", async () => {
    // 1) OpenAI Responses: null/NaN -> undefined (no phantom usage); floats & cached > input -> sanitized & clamped
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            output_text: '- id: 1\n  text: "你好"',
            usage: {
              input_tokens: null,
              output_tokens: null,
              input_tokens_details: { cached_tokens: null },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ).mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            output_text: '- id: 1\n  text: "你好"',
            usage: {
              input_tokens: 100.9,
              output_tokens: -5,
              input_tokens_details: { cached_tokens: 250 },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const respSvc = new OpenAIResponsesService();
    const respNull = await respSvc.translate(
      translateReq,
      new AbortController().signal,
    );
    expect(respNull.usage).toBeUndefined();
    const respClamped = await respSvc.translate(
      translateReq,
      new AbortController().signal,
    );
    expect(respClamped.usage).toEqual({
      inputTokens: 100,
      cachedTokens: 100,
      outputTokens: 0,
    });

    // 2) Claude: null usage -> undefined; message_delta with 0s does not overwrite message_start counts
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            content: [{ type: "text", text: "- id: 1\n  text: 你好" }],
            usage: { input_tokens: null, output_tokens: null },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ).mockResolvedValueOnce(
        sse(
          {
            type: "message_start",
            message: {
              usage: {
                input_tokens: 100,
                cache_creation_input_tokens: 50,
                cache_read_input_tokens: 600,
                output_tokens: 2,
              },
            },
          },
          {
            type: "content_block_delta",
            delta: { type: "text_delta", text: "- id: 1\n  text: 你好" },
          },
          {
            type: "message_delta",
            usage: {
              input_tokens: 0,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 0,
              output_tokens: 40,
            },
          },
        ),
      ),
    );
    const claudeNull = await new ClaudeService().translate(
      translateReq,
      new AbortController().signal,
    );
    expect(claudeNull.usage).toBeUndefined();
    const claudeStream = await new ClaudeService({ stream: true }).translate(
      translateReq,
      new AbortController().signal,
    );
    expect(claudeStream.usage).toEqual({
      inputTokens: 750,
      cachedTokens: 600,
      outputTokens: 40,
    });

    // 3) OpenAI-compatible SSE: trailing usage: {} does not wipe prior counts; cachedTokens clamped <= inputTokens
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse(
          { choices: [{ delta: { content: "- id: 1\n  text: 你好" } }] },
          {
            choices: [],
            usage: {
              prompt_tokens: 200.8,
              completion_tokens: 19.7,
              prompt_tokens_details: { cached_tokens: 999 },
            },
          },
          { choices: [], usage: {} },
        ),
      ),
    );
    const openAiSse = await new OpenAICompatibleService({
      stream: true,
    }).translate(translateReq, new AbortController().signal);
    expect(openAiSse.usage).toEqual({
      inputTokens: 200,
      cachedTokens: 200,
      outputTokens: 19,
    });

    // 4) Gemini SSE: final chunk omitting cachedContentTokenCount does not wipe prior cached count
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse(
          {
            candidates: [{ content: { parts: [{ text: "- id: 1\n" }] } }],
            usageMetadata: {
              promptTokenCount: 500,
              cachedContentTokenCount: 400,
              candidatesTokenCount: 10,
            },
          },
          {
            candidates: [{ content: { parts: [{ text: "  text: 你好" }] } }],
            usageMetadata: {
              promptTokenCount: 500,
              candidatesTokenCount: 30,
            },
          },
        ),
      ),
    );
    const geminiSse = await new GeminiService({ stream: true }).translate(
      translateReq,
      new AbortController().signal,
    );
    expect(geminiSse.usage).toEqual({
      inputTokens: 500,
      cachedTokens: 400,
      outputTokens: 30,
    });
  });

  it("clears stale WeakMap assistant usage before retrying the same AssistantRequest object", async () => {
    const sharedReq = { kind: "chat" as const, text: "hi", service: "test" };

    // OpenAI-compatible
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              choices: [{ message: { content: "ok" } }],
              usage: { prompt_tokens: 100, completion_tokens: 10 },
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ choices: [{ message: { content: "ok2" } }] }),
            { status: 200 },
          ),
        ),
    );
    const openai = new OpenAICompatibleService();
    await openai.completePrompt(sharedReq, new AbortController().signal);
    // Retry WITHOUT consuming first; second call has no usage -> must clear stale entry
    await openai.completePrompt(sharedReq, new AbortController().signal);
    expect(openai.consumeAssistantUsage(sharedReq)).toBeUndefined();

    // OpenAI Responses
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              output_text: "ok",
              usage: { input_tokens: 100, output_tokens: 10 },
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ output_text: "ok2" }), { status: 200 }),
        ),
    );
    const responses = new OpenAIResponsesService();
    await responses.completePrompt(sharedReq, new AbortController().signal);
    await responses.completePrompt(sharedReq, new AbortController().signal);
    expect(responses.consumeAssistantUsage(sharedReq)).toBeUndefined();

    // Claude
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              content: [{ type: "text", text: "ok" }],
              usage: { input_tokens: 100, output_tokens: 10 },
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({ content: [{ type: "text", text: "ok2" }] }),
            { status: 200 },
          ),
        ),
    );
    const claude = new ClaudeService();
    await claude.completePrompt(sharedReq, new AbortController().signal);
    await claude.completePrompt(sharedReq, new AbortController().signal);
    expect(claude.consumeAssistantUsage(sharedReq)).toBeUndefined();

    // Gemini
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "ok" }] } }],
              usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10 },
            }),
            { status: 200 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: "ok2" }] } }],
            }),
            { status: 200 },
          ),
        ),
    );
    const gemini = new GeminiService();
    await gemini.completePrompt(sharedReq, new AbortController().signal);
    await gemini.completePrompt(sharedReq, new AbortController().signal);
    expect(gemini.consumeAssistantUsage(sharedReq)).toBeUndefined();
  });

  it("guards usage-stats against prototype keys and malformed array payloads", async () => {
    const todayKey = localDateKey(new Date());
    storageState.data[USAGE_STATS_STORAGE_KEY] = {
      [todayKey]: {
        total: { requests: 1, inputTokens: 10, cachedTokens: 0, outputTokens: 5, localCacheHits: 0 },
        byService: Object.assign(Object.create(null), {
          __proto__: { requests: 99, inputTokens: 999, cachedTokens: 0, outputTokens: 0, localCacheHits: 0 },
          constructor: { requests: 99, inputTokens: 999, cachedTokens: 0, outputTokens: 0, localCacheHits: 0 },
          toString: { requests: 99, inputTokens: 999, cachedTokens: 0, outputTokens: 0, localCacheHits: 0 },
          claude: { requests: 1, inputTokens: 10, cachedTokens: 0, outputTokens: 5, localCacheHits: 0 },
        }),
        byScene: ["bad-array"],
      },
      "2026-05-01": ["also-bad-array"],
    };

    const loaded = await getUsageStats();
    expect(Object.keys(loaded[todayKey]?.byService ?? {})).toEqual(["claude"]);
    expect(loaded[todayKey]?.byScene).toEqual({});

    // Recording with prototype keys safely normalizes to "unknown" without crashing
    recordUsage({ serviceId: "toString", scene: "web", inputTokens: 20, outputTokens: 5 });
    recordUsage({ serviceId: "__proto__", scene: "web", inputTokens: 30, outputTokens: 5 });
    recordLocalCacheHit({ serviceId: "constructor", scene: "web", count: 2 });
    await flushUsageStats();

    const after = await getUsageStats();
    expect(after[todayKey]?.byService.unknown?.inputTokens).toBe(50);
    expect(after[todayKey]?.byService.unknown?.localCacheHits).toBe(2);
    expect(
      Object.prototype.hasOwnProperty.call(after[todayKey]?.byService ?? {}, "toString"),
    ).toBe(false);
  });
});
