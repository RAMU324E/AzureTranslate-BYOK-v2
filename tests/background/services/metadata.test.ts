import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import {
  getModels,
  initTranslationServices,
  listServices,
  OPENAI_PROVIDER_PRESETS,
  serviceFields,
} from "../../../src/background/services";
import { md5 } from "../../../src/background/services/crypto";
import { phase3Services } from "../../../src/background/services/phase3";
import {
  DEFAULT_PROMPTS,
  renderPromptTemplate,
} from "../../../src/background/services/prompts";
import { phase3Config } from "../../../src/background/services/service-config";

describe("translation service metadata", () => {
  it("lists all OpenAI-compatible presets and accepts custom models", () => {
    expect(OPENAI_PROVIDER_PRESETS.map(({ id }) => id)).toEqual([
      "deepseek",
      "qwen",
      "kimi",
      "zhipu",
      "siliconcloud",
      "groq",
      "openrouter",
      "grok",
      "ollama",
      "mistral",
      "doubao",
      "hunyuan",
      "lingyiwanwu",
      "stepfun",
      "qianfan",
      "minimax",
    ]);
    expect(getModels("deepseek", ["private-model"])).toContain("private-model");
  });

  it("registers phase-3 services once", () => {
    initTranslationServices();
    initTranslationServices();
    const ids = listServices().map(({ id }) => id);
    expect(ids).toContain("gemini");
    expect(ids).toContain("azure-openai");
    expect(ids).toContain("minimax");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("exposes pair checks on every phase-3 service", () => {
    for (const service of phase3Services()) {
      expect(service.supportsPair?.("en", "zh-CN"), service.id).toBe(true);
      expect(service.supportsPair?.("en", "en"), service.id).toBe(false);
    }
  });

  it("describes generic credential and prompt fields in zh-CN with English fallback", () => {
    expect(serviceFields("tencent").map(({ name }) => name)).toEqual([
      "appId",
      "secret",
      "region",
    ]);
    expect(
      serviceFields("gemini").find(({ name }) => name === "promptSystem"),
    ).toMatchObject({
      label: "系统提示词",
      type: "textarea",
    });
    expect(
      serviceFields("deepl", "en").find(({ name }) => name === "formality")
        ?.label,
    ).toBe("Formality");
    expect(serviceFields("openai-compatible").map(({ name }) => name)).toEqual(
      expect.arrayContaining(["apiKey", "baseUrl", "model", "reasoningEffort"]),
    );
    expect(serviceFields("gemini").map(({ name }) => name)).toEqual(
      expect.arrayContaining(["apiKey", "baseUrl", "model", "reasoningEffort"]),
    );
    expect(serviceFields("claude").map(({ name }) => name)).toEqual(
      expect.arrayContaining(["apiKey", "baseUrl", "model", "reasoningEffort"]),
    );
    expect(getModels("claude")).toEqual(
      expect.arrayContaining([
        "claude-sonnet-4-6",
        "claude-haiku-4-5",
        "claude-opus-4-6",
      ]),
    );
    expect(getModels("gemini")).toEqual(
      expect.arrayContaining([
        "gemini-2.5-flash",
        "gemini-3-flash-preview",
        "gemini-3.1-pro-preview",
      ]),
    );
    expect(getModels("openai-compatible")).toEqual(
      expect.arrayContaining(["gpt-4.1-mini", "gpt-4o-mini", "gpt-5-mini"]),
    );
    expect(getModels("openai-responses")).toEqual(
      expect.arrayContaining(["gpt-5-mini", "gpt-5", "o4-mini", "o3"]),
    );
  });

  it("keeps static rules, styleGuide, and glossary in system prompt and moves per-page title/summary to user prompt for cross-page prefix caching", () => {
    for (const variant of ["default", "subtitle", "selection"] as const) {
      const reqA = {
        texts: ["hello"],
        from: "en" as const,
        to: "zh-CN" as const,
        promptPreset: "tech" as const,
        glossary: [{ k: "LLM", v: "大语言模型" }],
        context: { title: "Page A Title", summary: "Page A Summary" },
      };
      const reqB = {
        texts: ["world"],
        from: "en" as const,
        to: "zh-CN" as const,
        promptPreset: "tech" as const,
        glossary: [{ k: "LLM", v: "大语言模型" }],
        context: { title: "Different Page B", summary: "Completely new URL" },
      };

      const sysA = renderPromptTemplate(DEFAULT_PROMPTS[variant].system, reqA, "");
      const sysB = renderPromptTemplate(DEFAULT_PROMPTS[variant].system, reqB, "");
      const userA = renderPromptTemplate(DEFAULT_PROMPTS[variant].user, reqA, "- id: 1\n  text: hello");

      expect(sysA).toContain("Required terminology:\nLLM: 大语言模型");
      expect(sysA).toBe(sysB);
      expect(sysA).not.toContain("Page A Title");
      expect(sysA).not.toContain("Page A Summary");
      expect(userA).toContain("Page A Title");
      expect(userA).toContain("Page A Summary");
    }
  });

  it("renders all six prompt variables and exposes subtitle and selection variants", () => {
    expect(Object.keys(DEFAULT_PROMPTS)).toEqual([
      "default",
      "subtitle",
      "selection",
    ]);
    const rendered = renderPromptTemplate(
      "{{from}}|{{to}}|{{title}}|{{summary}}|{{glossary}}|{{text}}",
      {
        texts: ["source"],
        from: "en",
        to: "zh-CN",
        context: { title: "T", summary: "S" },
        glossary: [{ k: "A", v: "B" }],
      },
      "payload",
    );
    expect(rendered).toBe("en|zh-CN|T|S|A: B|payload");
  });

  it("implements the Baidu MD5 vector locally", () => {
    expect(md5("2015063000000001apple654781234567890")).toBe(
      "a1a7461d92e5194c5cae3182b5b24de1",
    );
  });

  it("exposes concurrency and RPS fields with per-service default placeholders", () => {
    const aiFields = serviceFields("openai-compatible");
    expect(aiFields.find((f) => f.name === "concurrency")).toMatchObject({
      label: "最大并发请求数",
      placeholder: "2",
    });
    expect(aiFields.find((f) => f.name === "rps")).toMatchObject({
      label: "每秒请求上限 (RPS)",
      placeholder: "2",
    });

    const googleFields = serviceFields("google", "en");
    expect(googleFields.find((f) => f.name === "concurrency")).toMatchObject({
      label: "Max concurrent requests",
      placeholder: "4",
    });
    expect(googleFields.find((f) => f.name === "rps")).toMatchObject({
      label: "Max requests per second (RPS)",
      placeholder: "5",
    });
  });

  it("reads pending config fields with safe defaults and migrates the old prompt name", () => {
    expect(
      phase3Config({ kind: "openai-compatible", prompt: "legacy" }),
    ).toMatchObject({
      formality: "default",
      promptSystem: "legacy",
      models: [],
      stream: false,
    });
  });
});
