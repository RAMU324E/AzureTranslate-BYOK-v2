import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { ClaudeService } from "./claude";
import { CustomHttpService } from "./custom-http";
import { GeminiService } from "./gemini";
import { createService, getServiceAdapter } from "./index";
import { OpenAICompatibleService } from "./openai-compatible";

describe("custom service profiles and adapter resolution", () => {
  it("resolves arbitrary custom OpenAI-compatible profile IDs with custom display name", () => {
    const service = createService("custom-openai-1731234567", {
      kind: "openai-compatible",
      name: "DS Relay",
      enabled: true,
      baseUrl: "https://relay.example.com/v1",
      apiPath: "/chat/completions",
      model: "deepseek-chat",
      apiKey: "sk-relay",
      reasoningEffort: "medium",
    });

    expect(service).toBeInstanceOf(OpenAICompatibleService);
    expect(service.id).toBe("custom-openai-1731234567");
    expect(service.name).toBe("DS Relay");
  });

  it("resolves custom Claude, Gemini, and Custom HTTP profile IDs with custom labels", () => {
    const claude = getServiceAdapter("custom-claude-work", {
      kind: "claude",
      name: "Work Claude",
      apiKey: "sk-ant-work",
      model: "claude-3-7-sonnet",
    });
    expect(claude).toBeInstanceOf(ClaudeService);
    expect(claude?.id).toBe("custom-claude-work");
    expect(claude?.name).toBe("Work Claude");

    const gemini = getServiceAdapter("custom-gemini-fast", {
      kind: "gemini",
      name: "Fast Gemini",
      apiKey: "gemini-key",
      model: "gemini-2.5-flash",
      reasoningEffort: "low",
    });
    expect(gemini).toBeInstanceOf(GeminiService);
    expect(gemini?.id).toBe("custom-gemini-fast");
    expect(gemini?.name).toBe("Fast Gemini");

    const http = getServiceAdapter("custom-http-local", {
      kind: "custom-http",
      name: "Local Relay",
      baseUrl: "http://127.0.0.1:8080/translate",
    });
    expect(http).toBeInstanceOf(CustomHttpService);
    expect(http?.id).toBe("custom-http-local");
    expect(http?.name).toBe("Local Relay");
  });

  it("preserves preset defaults while honoring custom name override on preset IDs", () => {
    const defaultPreset = createService("deepseek", {
      kind: "openai-compatible",
      apiKey: "sk-ds",
    });
    expect(defaultPreset).toBeInstanceOf(OpenAICompatibleService);
    expect(defaultPreset.name).toBe("DeepSeek");

    const renamedPreset = createService("deepseek", {
      kind: "openai-compatible",
      name: "DeepSeek Direct",
      apiKey: "sk-ds",
    });
    expect(renamedPreset.name).toBe("DeepSeek Direct");
  });
});
