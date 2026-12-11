import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { DEFAULT_CONFIG } from "../../shared/config";
import {
  parseConfigImport,
  parseImportedConfig,
  serializeConfig,
} from "./config-transfer";

describe("config-transfer parseImportedConfig (v1 & v2)", () => {
  it("imports v2 JSON configs, strips OAuth tokens, and never leaks secrets in summary", () => {
    const raw = JSON.stringify({
      ...DEFAULT_CONFIG,
      uiTheme: "dark",
      services: {
        ...DEFAULT_CONFIG.services,
        "custom-openai-1": {
          kind: "openai-compatible",
          name: "My Relay",
          enabled: true,
          apiKey: "sk-super-secret-v2-key",
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-4o-mini",
          accessToken: "oauth-should-be-stripped",
        },
      },
    });

    const result = parseImportedConfig(raw);
    expect(result.sourceFormat).toBe("v2");
    expect(result.patch.uiTheme).toBe("dark");
    expect(result.patch.services?.["custom-openai-1"]).toMatchObject({
      kind: "openai-compatible",
      name: "My Relay",
      apiKey: "sk-super-secret-v2-key",
    });
    expect(
      (result.patch.services?.["custom-openai-1"] as unknown as Record<string, unknown>)
        .accessToken,
    ).toBeUndefined();
    expect(result.summary).not.toContain("sk-super-secret-v2-key");
    expect(result.summary).toContain("v2");
  });

  it("imports v1 BYOK configs including AI services, URL split, manga, ASR, sites, and glossaries", () => {
    const v1Payload = {
      targetLanguage: "zh-CN",
      translationMode: "translation",
      translationTheme: "paper",
      translationService: "openai",
      clientImageTranslationService: "deepseek",
      translationServices: {
        openai: {
          APIKEY: "sk-v1-openai-secret-999",
          apiUrl: "https://relay.example.com/v1/chat/completions",
          model: "gpt-4.1-mini",
          reasoningEffort: "low",
          temperature: 0.2,
          maxTokens: 2048,
          systemPrompt: "Translate accurately.",
        },
        deepseek: {
          APIKEY: "sk-v1-ds-secret-888",
          apiUrl: "https://api.deepseek.com/v1/chat/completions",
          model: "deepseek-chat",
        },
        claude: {
          apiKey: "sk-ant-secret-777",
          apiUrl: "https://api.anthropic.com/v1/messages",
          model: "claude-3-7-sonnet",
        },
        gemini: {
          apiKey: "AIza-secret-666",
          model: "gemini-2.5-flash",
          reasoningEffort: "minimal",
        },
      },
      generalRule: {
        imageRule: {
          mangaConcurrency: 8,
          mangaTextDirection: "horizontal",
          mangaFontFamily: "rounded",
          mangaFontScale: 1.15,
          mangaGlossary: "Hero=勇者",
          mangaPreloadScreens: "3",
        },
        "imageRule.add": {
          mangaCustomSites: "rawkuma.net\n*.mangadex.org",
        },
        "subtitleRule.add": {
          asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
          asrApiKey: "gsk-secret-asr-555",
          asrModel: "whisper-large-v3-turbo",
          asrLanguage: "ja",
        },
        translationUrlPattern: {
          matches: ["github.com", "news.ycombinator.com"],
          excludeMatches: ["localhost"],
        },
      },
      glossaries: [{ k: "LLM", v: "大语言模型", domain: "github.com" }],
    };

    const result = parseImportedConfig(JSON.stringify(v1Payload));
    expect(result.sourceFormat).toBe("v1");
    expect(result.patch.service).toBe("openai-compatible");
    expect(result.patch.targetLanguage).toBe("zh-CN");
    expect(result.patch.translationMode).toBe("translation");
    expect(result.patch.theme).toBe("paper");

    expect(result.patch.services?.["openai-compatible"]).toMatchObject({
      kind: "openai-compatible",
      enabled: true,
      apiKey: "sk-v1-openai-secret-999",
      baseUrl: "https://relay.example.com/v1",
      apiPath: "/chat/completions",
      model: "gpt-4.1-mini",
      reasoningEffort: "low",
      temperature: 0.2,
      maxTokens: 2048,
      promptSystem: "Translate accurately.",
    });
    expect(result.patch.services?.deepseek).toMatchObject({
      kind: "openai-compatible",
      enabled: true,
      apiKey: "sk-v1-ds-secret-888",
      baseUrl: "https://api.deepseek.com/v1",
      apiPath: "/chat/completions",
      model: "deepseek-chat",
    });
    expect(result.patch.services?.claude).toMatchObject({
      kind: "claude",
      enabled: true,
      apiKey: "sk-ant-secret-777",
      baseUrl: "https://api.anthropic.com/v1",
      apiPath: "/messages",
      model: "claude-3-7-sonnet",
    });
    expect(result.patch.services?.gemini).toMatchObject({
      kind: "gemini",
      enabled: true,
      apiKey: "AIza-secret-666",
      model: "gemini-2.5-flash",
      reasoningEffort: "minimal",
    });

    expect(result.patch.manga).toMatchObject({
      visionService: "deepseek",
      customSites: "rawkuma.net\n*.mangadex.org",
      concurrency: 8,
      direction: "horizontal",
      fontFamily: "rounded",
      fontScale: 1.15,
      glossary: "Hero=勇者",
      preloadScreens: "3",
    });

    expect(result.patch.subtitle).toMatchObject({
      asrEnabled: true,
      asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
      asrApiKey: "gsk-secret-asr-555",
      asrModel: "whisper-large-v3-turbo",
      asrLanguage: "ja",
    });

    expect(result.patch.alwaysTranslateSites).toEqual([
      "github.com",
      "news.ycombinator.com",
    ]);
    expect(result.patch.neverTranslateSites).toEqual(["localhost"]);
    expect(result.patch.glossaries).toEqual([
      { k: "LLM", v: "大语言模型", domain: "github.com" },
    ]);

    // Summary must be descriptive and NEVER contain any secret values
    expect(result.summary).toContain("已导入 v1 配置");
    expect(result.summary).toContain("OpenAI 兼容服务");
    expect(result.summary).toContain("漫画站点");
    expect(result.summary).toContain("ASR 设置");
    expect(result.summary).not.toContain("sk-v1-openai-secret-999");
    expect(result.summary).not.toContain("sk-v1-ds-secret-888");
    expect(result.summary).not.toContain("sk-ant-secret-777");
    expect(result.summary).not.toContain("AIza-secret-666");
    expect(result.summary).not.toContain("gsk-secret-asr-555");
  });

  it("supports flat top-level v1 BYOK keys and keeps legacy exports intact", () => {
    const flatV1 = {
      byokMangaCustomSites: ["site-a.com", "site-b.com"],
      byokAsrApiUrl: "https://asr.example.com/v1/audio/transcriptions",
      byokAsrApiKey: "flat-asr-secret",
      byokAsrModel: "whisper-1",
      byokAsrLanguage: "en",
    };
    const res = parseImportedConfig(JSON.stringify(flatV1));
    expect(res.sourceFormat).toBe("v1");
    expect(res.patch.manga?.customSites).toBe("site-a.com\nsite-b.com");
    expect(res.patch.subtitle?.asrApiKey).toBe("flat-asr-secret");
    expect(res.summary).not.toContain("flat-asr-secret");

    expect(() => parseImportedConfig("not-json")).toThrow();
    expect(() => parseImportedConfig(JSON.stringify({ foo: "bar" }))).toThrow();
    expect(parseConfigImport("not-json")).toEqual({
      ok: false,
      reason: "invalid-json",
    });
    expect(serializeConfig(DEFAULT_CONFIG, true)).toContain('"uiTheme"');
  });

  it("does not include untouched default services or unset manga/subtitle fields in partial v1 imports", () => {
    const partialV1 = {
      translationServices: {
        openai: {
          APIKEY: "sk-only-openai",
          apiUrl: "https://relay.example.com/v1/chat/completions",
          model: "gpt-4o-mini",
        },
      },
      byokMangaCustomSites: "comic.example.com",
    };
    const res = parseImportedConfig(JSON.stringify(partialV1));
    expect(Object.keys(res.patch.services ?? {})).toEqual(["openai-compatible"]);
    expect(res.v1MangaPatch).toEqual({ customSites: "comic.example.com" });
    expect(res.v1SubtitlePatch).toBeUndefined();
  });

  it("recognizes promptPreset in partial v2 configs", () => {
    const res = parseImportedConfig(JSON.stringify({ promptPreset: "tech" }));
    expect(res.sourceFormat).toBe("v2");
    expect(res.patch.promptPreset).toBe("tech");
  });
});
