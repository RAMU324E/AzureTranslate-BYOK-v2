import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { normalizeAsrCacheKey } from "../../src/background/asr-service";
import { resolveVisionConfig } from "../../src/background/manga-service";
import { matchRule } from "../../src/background/rules/match";
import { TranslationScheduler } from "../../src/background/scheduler";
import type { TranslationCache } from "../../src/background/cache";
import { detectPageLanguage } from "../../src/content/extract/language";
import { calcIoU, nmsBoxes } from "../../src/manga/detector";
import { sanitizeLogMessage } from "../../src/shared/byok-debug";
import { DEFAULT_CONFIG } from "../../src/shared/config";
import { detectLang, normalizeLang } from "../../src/shared/lang";
import { matchMangaHost } from "../../src/shared/manga-sites";
import "../../src/manga/manga-renderer.js";

describe("v2 BYOK manga sites, debug sanitization, and detector NMS", () => {
  it("matches built-in manga domains, custom wildcards, and exclusions", () => {
    expect(matchMangaHost("rawkuma.net").matched).toBe(true);
    expect(matchMangaHost("wfwf557.com").matched).toBe(true);
    expect(matchMangaHost("sub.mangadex.org").matched).toBe(true);
    expect(matchMangaHost("news.ycombinator.com").matched).toBe(false);

    expect(
      matchMangaHost("manga.example.com", "manga.example.com").source,
    ).toBe("custom");

    expect(
      matchMangaHost("reader.my-site.org", "*.my-site.org").source,
    ).toBe("custom");
    const excluded = matchMangaHost("rawkuma.net", "-rawkuma.net");
    expect(excluded.matched).toBe(false);
    expect(excluded.excluded).toBe(true);
  });

  it("redacts API keys, Bearer tokens, and query keys in debug logs", () => {
    const raw =
      "Bearer sk-abc123456789012345 url=https://api.test/v1?key=AIzaSyDummySecret1234567890 apiKey=zk-TestSecretKey987654321";
    const safe = sanitizeLogMessage(raw);
    expect(safe).not.toContain("abc123456789012345");
    expect(safe).not.toContain("AIzaSyDummySecret");
    expect(safe).not.toContain("TestSecretKey987654321");
    expect(safe).toContain("Bearer ***");
  });

  it("suppresses overlapping and contained boxes in detector NMS", () => {
    const kept = nmsBoxes([
      { label: 1, probability: 0.92, area: 10000, bounding: [10, 10, 100, 100] },
      { label: 1, probability: 0.8, area: 9000, bounding: [12, 12, 95, 95] },
      { label: 2, probability: 0.7, area: 900, bounding: [20, 20, 30, 30] },
      { label: 1, probability: 0.85, area: 4000, bounding: [300, 300, 80, 50] },
    ]);
    expect(kept).toHaveLength(2);
    expect(calcIoU([0, 0, 10, 10], [0, 0, 10, 10])).toBe(1);
    expect(calcIoU([0, 0, 10, 10], [20, 20, 10, 10])).toBe(0);
  });
});

describe("v2 BYOK Big-3 vision resolver and ASR cache key", () => {
  it("resolves OpenAI-compatible, Claude, and Gemini vision configs cleanly", () => {
    const cfgOpenAi = structuredClone(DEFAULT_CONFIG);
    cfgOpenAi.manga.visionService = "openai-compatible";
    cfgOpenAi.services["openai-compatible"] = {
      kind: "openai-compatible",
      enabled: true,
      baseUrl: "https://relay.example.com/v1/chat/completions",
      apiKey: "test-key",
      model: "gpt-4o-mini",
      reasoningEffort: "medium",
    };
    const rOpenAi = resolveVisionConfig(cfgOpenAi);
    expect(rOpenAi?.providerKind).toBe("openai-compatible");
    expect(rOpenAi?.apiUrl).toBe("https://relay.example.com/v1/chat/completions");

    const cfgClaude = structuredClone(DEFAULT_CONFIG);
    cfgClaude.manga.visionService = "claude";
    cfgClaude.services.claude = {
      kind: "claude",
      enabled: true,
      baseUrl: "https://api.anthropic.com/v1",
      apiKey: "claude-key",
      model: "claude-sonnet-4-20250514",
    };
    const rClaude = resolveVisionConfig(cfgClaude);
    expect(rClaude?.providerKind).toBe("claude");
    expect(rClaude?.apiUrl).toBe("https://api.anthropic.com/v1/messages");

    const cfgGemini = structuredClone(DEFAULT_CONFIG);
    cfgGemini.manga.visionService = "gemini";
    cfgGemini.services.gemini = {
      kind: "gemini",
      enabled: true,
      apiKey: "gemini-key",
      model: "gemini-2.5-flash",
      reasoningEffort: "low",
    };
    const rGemini = resolveVisionConfig(cfgGemini);
    expect(rGemini?.providerKind).toBe("gemini");
    expect(rGemini?.apiUrl).toContain("gemini-2.5-flash:generateContent");

    // Preset routing: DeepSeek without custom baseUrl must use DeepSeek preset (NOT api.openai.com)
    const cfgDeepSeek = structuredClone(DEFAULT_CONFIG);
    cfgDeepSeek.manga.visionService = "deepseek";
    cfgDeepSeek.services.deepseek = {
      kind: "openai-compatible",
      enabled: true,
      apiKey: "ds-test-key",
    };
    const rDs = resolveVisionConfig(cfgDeepSeek);
    expect(rDs?.apiUrl).toContain("api.deepseek.com");
    expect(rDs?.apiUrl).not.toContain("api.openai.com");

    // Keyless local Ollama must be selectable without apiKey
    const cfgOllama = structuredClone(DEFAULT_CONFIG);
    cfgOllama.manga.visionService = "ollama";
    cfgOllama.services.ollama = {
      kind: "openai-compatible",
      enabled: true,
      model: "qwen2.5vl",
    };
    const rOllama = resolveVisionConfig(cfgOllama);
    expect(rOllama?.apiUrl).toContain("11434/v1/chat/completions");
    expect(rOllama?.model).toBe("qwen2.5vl");

    // Fresh default config (no keys, ollama disabled) must return null instead of disabled ollama
    expect(resolveVisionConfig(structuredClone(DEFAULT_CONFIG))).toBeNull();
  });

  it("normalizes ASR cache keys while preserving episode/video params", () => {
    const k1 = normalizeAsrCacheKey(
      "https://www.youtube.com/watch?v=abc123&t=42s&utm_source=x#top",
      "whisper-large-v3-turbo",
      "ja",
    );
    const k2 = normalizeAsrCacheKey(
      "https://www.youtube.com/watch?v=abc123",
      "whisper-large-v3-turbo",
      "ja",
    );
    expect(k1).toBe(k2);
  });
});

describe("v2 base bug fixes (lang, reddit rules, same_text cache guard)", () => {
  it("handles zh-Latn safely and detects kanji-heavy Japanese at >=3% kana", () => {
    expect(normalizeLang("zh-Latn")).toBe("auto");
    expect(normalizeLang("zh-Latn-pinyin")).toBe("auto");
    expect(normalizeLang("und")).toBe("auto");
    expect(detectLang("東京都渋谷区道玄坂一丁目二番三号の郵便局")).toBe("ja");
  });

  it("overrides misleading html lang when substantial body text disagrees", () => {
    document.documentElement.lang = "zh-CN";
    document.body.textContent =
      "This is a long English discussion thread on a social media platform where the user interface language is set to Chinese, so the html lang attribute reports zh-CN even though all posts and comments in the feed are written in natural English for international readers to discuss software engineering and design.";
    expect(detectPageLanguage(document)).toBe("en");
  });

  it("matches modern Reddit Shreddit selectors and curated social rules", () => {
    const modern = matchRule("https://www.reddit.com/r/programming/comments/123/test");
    expect(modern.id).toBe("reddit");
    expect(modern.selectors).toContain("shreddit-post [slot='title']");
    expect(modern.selectors).toContain("shreddit-comment [slot='comment']");

    expect(matchRule("https://bsky.app/profile/test.bsky.social").id).toBe(
      "curated-bluesky",
    );
    expect(matchRule("https://gitlab.com/org/repo").id).toBe("curated-gitlab");
  });

  it("prevents same_text or empty translation cache poisoning", async () => {
    const store = new Map<string, { text: string; ts: number }>();
    const cache = {
      getMany: async (keys: readonly unknown[]) =>
        keys.map((k) => store.get(JSON.stringify(k))),
      setMany: async (
        entries: readonly { key: unknown; value: { text: string; ts: number } }[],
      ) => {
        for (const e of entries) store.set(JSON.stringify(e.key), e.value);
      },
      clear: async () => {
        store.clear();
      },
      count: async () => store.size,
    } as unknown as TranslationCache;

    const echoService = {
      id: "echo-svc",
      name: "Echo",
      placeholder: { open: "{", close: "}" },
      maxBatchSize: 10,
      maxBatchChars: 4000,
      rateLimit: { concurrency: 2, rps: 100 },
      translate: async (req: { texts: string[] }) => ({
        texts: req.texts, // returns untranslated source verbatim!
      }),
    };

    const scheduler = new TranslationScheduler({
      cache,
      services: [echoService],
    });

    await scheduler.translateParagraphs({
      tabId: 1,
      serviceId: "echo-svc",
      from: "en",
      to: "zh-CN",
      items: [{ id: "p1", text: "Hello world" }],
      onResult: () => undefined,
    });

    expect(store.size).toBe(0);
  });

  it("sanitizes stray dialogue slashes while preserving numeric/date slashes and obeys box orientation", () => {
    const renderer = (
      globalThis as unknown as {
        BYOKMangaRenderer: {
          sanitizeNormalDialogueText(text: string): string;
          decideBoxVertical(
            box: {
              bounding: [number, number, number, number];
              originalText?: string;
              orientation?: string;
              _pixelOrientation?: string;
            },
            text: string,
            dir?: string,
            consensus?: boolean,
          ): boolean;
        };
      }
    ).BYOKMangaRenderer;

    expect(renderer.sanitizeNormalDialogueText("本来 / 就是这么计划的呢")).toBe(
      "本来就是这么计划的呢",
    );
    expect(renderer.sanitizeNormalDialogueText("当然/会来依赖我")).toBe(
      "当然会来依赖我",
    );
    expect(renderer.sanitizeNormalDialogueText("24/7全天候营业")).toBe(
      "24/7全天候营业",
    );

    // Tall phone SMS box explicitly tagged horizontal must render horizontally
    expect(
      renderer.decideBoxVertical(
        {
          bounding: [0, 0, 320, 460],
          originalText: "昨夜の配信の34分12秒でスマホ通知がありましたね。",
          orientation: "horizontal",
        },
        "昨晚直播的34分12秒有手机通知吧。",
        "vertical",
        true,
      ),
    ).toBe(false);

    // 1:1 circular vertical speech bubble tagged vertical must render vertically
    expect(
      renderer.decideBoxVertical(
        {
          bounding: [0, 0, 180, 170],
          originalText: "彼と私が力を合わせ問題は解決し",
          orientation: "vertical",
        },
        "他和我携手合作问题就会解决",
        "vertical",
        true,
      ),
    ).toBe(true);

    // Pixel projection fallback when VLM tag is absent
    expect(
      renderer.decideBoxVertical(
        {
          bounding: [0, 0, 320, 460],
          originalText: "昨夜の配信で通知がありました。",
          _pixelOrientation: "horizontal",
        },
        "昨晚直播里有通知。",
        "vertical",
        true,
      ),
    ).toBe(false);
  });
});
