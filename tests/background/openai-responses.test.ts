import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { resolveVisionConfig } from "../../src/background/manga-service";
import { createService } from "../../src/background/services";
import {
  OpenAIResponsesService,
  extractResponsesOutputText,
} from "../../src/background/services/openai-responses";
import { DEFAULT_CONFIG } from "../../src/shared/config";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("OpenAIResponsesService (/v1/responses)", () => {
  it("sends instructions, input, reasoning effort, and parses output message blocks", async () => {
    let capturedUrl = "";
    let capturedBody: Record<string, unknown> = {};

    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        capturedUrl = url;
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        return new Response(
          JSON.stringify({
            output: [
              { type: "reasoning", content: [] },
              {
                type: "message",
                content: [
                  {
                    type: "output_text",
                    text: '- id: 1\n  text: "你好世界"',
                  },
                ],
              },
            ],
            usage: { input_tokens: 42, output_tokens: 18 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const svc = new OpenAIResponsesService({
      apiKey: "sk-test",
      baseUrl: "https://relay.example.com/v1",
      model: "gpt-5-mini",
      reasoningEffort: "medium",
      maxTokens: 2048,
    });
    const result = await svc.translate(
      { texts: ["Hello world"], from: "en", to: "zh-CN" },
      new AbortController().signal,
    );

    expect(capturedUrl).toBe("https://relay.example.com/v1/responses");
    expect(capturedBody.model).toBe("gpt-5-mini");
    expect(typeof capturedBody.instructions).toBe("string");
    expect(typeof capturedBody.input).toBe("string");
    expect(capturedBody.reasoning).toEqual({ effort: "medium" });
    expect(capturedBody.max_output_tokens).toBe(2048);
    expect(capturedBody.store).toBe(false);
    expect(result.texts).toEqual(["你好世界"]);
    expect(result.usage).toEqual({ inputTokens: 42, outputTokens: 18 });
  });

  it("retries without reasoning on HTTP 400 and parses top-level output_text", async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        calls.push(body);
        if (calls.length === 1) {
          return new Response(JSON.stringify({ error: "unsupported reasoning" }), {
            status: 400,
          });
        }
        return new Response(
          JSON.stringify({ output_text: '- id: 1\n  text: "测试成功"' }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    const svc = createService("custom-openai-responses-1", {
      kind: "openai-responses",
      name: "My Responses",
      apiKey: "sk-test",
      baseUrl: "https://relay.example.com/v1",
      model: "o4-mini",
      reasoningEffort: "high",
    });

    const result = await svc.translate(
      { texts: ["Test ok"], from: "en", to: "zh-CN" },
      new AbortController().signal,
    );

    expect(calls).toHaveLength(2);
    expect(calls[0]?.reasoning).toEqual({ effort: "high" });
    expect(calls[1]?.reasoning).toBeUndefined();
    expect(result.texts).toEqual(["测试成功"]);
  });

  it("extracts output_text and resolves manga vision config for openai-responses", () => {
    expect(extractResponsesOutputText({ output_text: "hello" })).toBe("hello");
    const resolved = resolveVisionConfig({
      ...DEFAULT_CONFIG,
      manga: { ...DEFAULT_CONFIG.manga, visionService: "openai-responses" },
      services: {
        ...DEFAULT_CONFIG.services,
        "openai-responses": {
          kind: "openai-responses",
          enabled: true,
          apiKey: "sk-resp",
          baseUrl: "https://relay.example.com/v1",
          apiPath: "/responses",
          model: "gpt-5-mini",
          reasoningEffort: "low",
        },
      },
    });
    expect(resolved).toMatchObject({
      providerKind: "openai-responses",
      apiUrl: "https://relay.example.com/v1/responses",
      model: "gpt-5-mini",
      reasoningEffort: "low",
    });
  });
});
