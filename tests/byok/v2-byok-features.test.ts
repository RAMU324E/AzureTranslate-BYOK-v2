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
import "../../src/manga/manga-vision.js";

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

interface MangaVisionGlobal {
  parseMangaGlossary(raw: string): Array<{ src: string; dst: string }>;
  formatGlossaryHint(entries: Array<{ src: string; dst: string }>): string;
  pushPageMemory(
    pairs: Array<{ text: string; zh: string }>,
    meta?: { pageUrl?: string; pageOrder?: number } | null,
  ): void;
  buildMangaVisionMessages(
    count: number,
    targetLang: string,
    glossaryHint?: string,
    allowExtra?: boolean,
    meta?: { pageUrl?: string; pageOrder?: number } | null,
  ): { systemPrompt: string; userPrompt: string };
  buildFullPageExtraMessages(
    targetLang: string,
    glossaryHint?: string,
  ): { systemPrompt: string; userPrompt: string };
  recognizeWithVisionLLM(
    ctx: { canvas: { width: number; height: number } },
    boxes: Array<{ bounding: [number, number, number, number]; label?: number }>,
    iouFn?: ((a: number[], b: number[]) => number) | null,
    meta?: Record<string, unknown> | null,
  ): Promise<{
    hasKey: boolean;
    items: Array<{ text: string; zh: string; orientation?: string } | null>;
    extras: Array<{
      text: string;
      zh: string;
      orientation?: string;
      bounding: number[];
    }>;
  } | null>;
}

describe("v2 manga-vision cross-page prefix caching and Big-3 wire compatibility", () => {
  const getVision = () =>
    (globalThis as unknown as { BYOKMangaVision: MangaVisionGlobal })
      .BYOKMangaVision;

  it("keeps systemPrompt 100% byte-identical across pages with different bubble counts, allowExtra flags, and chapter memories", () => {
    const vision = getVision();
    const chapterUrl = "https://manga.example.com/series/ch-42";
    const glossaryHint = vision.formatGlossaryHint(
      vision.parseMangaGlossary("アスカ => 明日香\nシンジ => 真嗣"),
    );

    const page1 = vision.buildMangaVisionMessages(
      4,
      "zh-CN",
      glossaryHint,
      true,
      { pageUrl: chapterUrl, pageOrder: 0 },
    );

    vision.pushPageMemory(
      [
        { text: "アスカ、行くよ！", zh: "明日香，出发了！" },
        { text: "あんたバカァ？", zh: "你是笨蛋吗？" },
      ],
      { pageUrl: chapterUrl, pageOrder: 0 },
    );

    const page2 = vision.buildMangaVisionMessages(
      9,
      "zh-CN",
      glossaryHint,
      false,
      { pageUrl: chapterUrl, pageOrder: 1 },
    );

    // Chapter-static systemPrompt must be 100% byte-identical for cross-page prefix cache hits
    expect(page1.systemPrompt).toBe(page2.systemPrompt);
    expect(page1.systemPrompt).toContain("アスカ => 明日香");
    expect(page1.systemPrompt).not.toContain("#1 ~ #4");
    expect(page1.systemPrompt).not.toContain("#1 ~ #9");
    expect(page1.systemPrompt).not.toContain("明日香，出发了！");

    // Dynamic per-page count and previous-page memory stay exclusively in userPrompt
    expect(page1.userPrompt).toContain("4 个编号框（#1 ~ #4）");
    expect(page1.userPrompt).not.toContain("明日香，出发了！");
    expect(page2.userPrompt).toContain("9 个编号框（#1 ~ #9）");
    expect(page2.userPrompt).toContain("明日香，出发了！");
    expect(page2.userPrompt).toContain("本次不要输出 @EXTRA");

    const fullPage = vision.buildFullPageExtraMessages("zh-CN", glossaryHint);
    expect(fullPage.systemPrompt).toContain("アスカ => 明日香");
    expect(fullPage.userPrompt).toContain("@EXTRA");
  });

  it("wires static systemPrompt and latest thinking/fallback rules across OpenAI, Claude, Gemini, and OpenAI Responses", async () => {
    const vision = getVision();

    const fake2d = {
      imageSmoothingEnabled: true,
      imageSmoothingQuality: "high",
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      font: "",
      textAlign: "center",
      textBaseline: "middle",
      drawImage: () => undefined,
      fillRect: () => undefined,
      strokeRect: () => undefined,
      fillText: () => undefined,
      save: () => undefined,
      restore: () => undefined,
      setLineDash: () => undefined,
      getImageData: (_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
      }),
    };

    const getCtxSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockImplementation(() => fake2d as unknown as RenderingContext);
    const toDataUrlSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toDataURL")
      .mockReturnValue("data:image/jpeg;base64,QUJDRA==");

    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = 800;
    srcCanvas.height = 1200;
    const srcCtx = { canvas: srcCanvas };
    const boxes4 = [
      { bounding: [600, 80, 120, 180] as [number, number, number, number] },
      { bounding: [380, 100, 120, 180] as [number, number, number, number] },
      { bounding: [580, 420, 130, 190] as [number, number, number, number] },
      { bounding: [220, 460, 130, 190] as [number, number, number, number] },
    ];
    const boxes2 = boxes4.slice(0, 2);

    const origFetch = globalThis.fetch;
    try {
      // 1. OpenAI-compatible reasoning model (gpt-5.4) + cross-page byte-identical system message
      const openAiBodies: Array<Record<string, unknown>> = [];
      globalThis.fetch = vi.fn(async (_url, init) => {
        openAiBodies.push(JSON.parse(String(init?.body || "{}")));
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "#1 [V]: テスト1 ||| 测试1\n#2 [H]: テスト2 ||| 测试2\n#3 [V]: テスト3 ||| 测试3\n#4 [H]: テスト4 ||| 测试4",
                },
              },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch;

      await vision.recognizeWithVisionLLM(srcCtx, boxes4, null, {
        pageUrl: "https://manga.example.com/ch-99",
        pageOrder: 0,
        visionCfg: {
          key: "sk-test",
          apiUrl: "https://api.openai.com/v1/chat/completions",
          providerKind: "openai-compatible",
          model: "gpt-5.4",
          targetLang: "zh-CN",
          reasoningEffort: "medium",
          mangaGlossary: "レイ => 丽",
        },
      });
      await vision.recognizeWithVisionLLM(srcCtx, boxes2, null, {
        pageUrl: "https://manga.example.com/ch-99",
        pageOrder: 1,
        visionCfg: {
          key: "sk-test",
          apiUrl: "https://api.openai.com/v1/chat/completions",
          providerKind: "openai-compatible",
          model: "gpt-5.4",
          targetLang: "zh-CN",
          reasoningEffort: "medium",
          mangaGlossary: "レイ => 丽",
        },
      });

      expect(openAiBodies).toHaveLength(2);
      const msgsP1 = openAiBodies[0].messages as Array<{
        role: string;
        content: unknown;
      }>;
      const msgsP2 = openAiBodies[1].messages as Array<{
        role: string;
        content: unknown;
      }>;
      expect(msgsP1[0].role).toBe("system");
      expect(msgsP1[0].content).toBe(msgsP2[0].content);
      expect(openAiBodies[0].max_completion_tokens).toBe(32768);
      expect(openAiBodies[0].max_tokens).toBeUndefined();
      expect(openAiBodies[0].temperature).toBeUndefined();
      expect(openAiBodies[0].reasoning_effort).toBe("medium");

      // 2. Claude ephemeral cache_control + extended thinking on high + HTTP 400 plain-system fallback
      const claudeBodies: Array<Record<string, unknown>> = [];
      let claudeCall = 0;
      globalThis.fetch = vi.fn(async (_url, init) => {
        claudeCall++;
        claudeBodies.push(JSON.parse(String(init?.body || "{}")));
        if (claudeCall === 1) {
          return new Response("strict proxy rejected cache_control/thinking", {
            status: 400,
          });
        }
        return new Response(
          JSON.stringify({
            content: [{ type: "text", text: "#1 [V]: 原文 ||| 译文" }],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch;

      await vision.recognizeWithVisionLLM(srcCtx, boxes2.slice(0, 1), null, {
        visionCfg: {
          key: "sk-ant-test",
          apiUrl: "https://api.anthropic.com/v1/messages",
          providerKind: "claude",
          model: "claude-sonnet-4-6",
          targetLang: "zh-CN",
          reasoningEffort: "high",
        },
      });

      expect(claudeBodies).toHaveLength(2);
      expect(claudeBodies[0].system).toEqual([
        {
          type: "text",
          text: expect.any(String),
          cache_control: { type: "ephemeral" },
        },
      ]);
      expect(claudeBodies[0].thinking).toEqual({
        type: "enabled",
        budget_tokens: 2048,
      });
      expect(claudeBodies[0].temperature).toBeUndefined();
      // Fallback on 400 uses plain string system and strips thinking
      expect(typeof claudeBodies[1].system).toBe("string");
      expect(claudeBodies[1].thinking).toBeUndefined();

      // 3. Gemini system_instruction + Gemini 3 thinkingLevel + Gemini 2.5 Pro budget=0 -> 128 clamp
      const geminiBodies: Array<Record<string, unknown>> = [];
      globalThis.fetch = vi.fn(async (_url, init) => {
        geminiBodies.push(JSON.parse(String(init?.body || "{}")));
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: "#1 [H]: Hello ||| 你好" }] } },
            ],
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch;

      await vision.recognizeWithVisionLLM(srcCtx, boxes2.slice(0, 1), null, {
        visionCfg: {
          key: "g-key",
          apiUrl:
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash:generateContent",
          providerKind: "gemini",
          model: "gemini-3-flash",
          targetLang: "zh-CN",
          reasoningEffort: "low",
        },
      });
      await vision.recognizeWithVisionLLM(srcCtx, boxes2.slice(0, 1), null, {
        visionCfg: {
          key: "g-key",
          apiUrl:
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
          providerKind: "gemini",
          model: "gemini-2.5-pro",
          targetLang: "zh-CN",
          reasoningEffort: "none",
        },
      });

      expect(
        (geminiBodies[0].system_instruction as { parts: Array<{ text: string }> })
          .parts[0].text,
      ).toContain("视觉本地化专家");
      expect(
        (geminiBodies[0].generationConfig as { thinkingConfig: unknown })
          .thinkingConfig,
      ).toEqual({ thinkingLevel: "LOW" });
      expect(
        (geminiBodies[1].generationConfig as { thinkingConfig: unknown })
          .thinkingConfig,
      ).toEqual({ thinkingBudget: 128 });

      // 4. OpenAI Responses instructions + user input_text/input_image
      const respBodies: Array<Record<string, unknown>> = [];
      globalThis.fetch = vi.fn(async (_url, init) => {
        respBodies.push(JSON.parse(String(init?.body || "{}")));
        return new Response(
          JSON.stringify({ output_text: "#1 [H]: Hi ||| 嗨" }),
          { status: 200 },
        );
      }) as unknown as typeof fetch;

      await vision.recognizeWithVisionLLM(srcCtx, boxes2.slice(0, 1), null, {
        visionCfg: {
          key: "sk-resp",
          apiUrl: "https://api.openai.com/v1/responses",
          providerKind: "openai-responses",
          model: "gpt-5.4",
          targetLang: "zh-CN",
          reasoningEffort: "low",
        },
      });

      expect(typeof respBodies[0].instructions).toBe("string");
      expect(respBodies[0].reasoning).toEqual({ effort: "low" });
      const respInput = respBodies[0].input as Array<{
        role: string;
        content: Array<{ type: string; text?: string }>;
      }>;
      expect(respInput[0].role).toBe("user");
      expect(respInput[0].content[0].type).toBe("input_text");
      expect(respInput[0].content[0].text).toContain("1 个编号框（#1 ~ #1）");
      expect(respInput[0].content[1].type).toBe("input_image");
    } finally {
      globalThis.fetch = origFetch;
      getCtxSpy.mockRestore();
      toDataUrlSpy.mockRestore();
    }
  });

  it("caps runtime manga concurrency conservatively on mobile phones and tablets while preserving desktop values", async () => {
    const { resolveRuntimeMangaConcurrency } = await import(
      "../../src/content/features/manga/index"
    );
    const origUa = navigator.userAgent;
    const origScreen = window.screen;
    try {
      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/135.0.0.0",
        configurable: true,
      });
      expect(resolveRuntimeMangaConcurrency(10)).toBe(10);

      Object.defineProperty(navigator, "userAgent", {
        value: "Mozilla/5.0 (Linux; Android 15; Mobile) Chrome/135.0.0.0",
        configurable: true,
      });
      Object.defineProperty(window, "screen", {
        value: { width: 390, height: 844 },
        configurable: true,
      });
      expect(resolveRuntimeMangaConcurrency(10)).toBe(3);
      expect(resolveRuntimeMangaConcurrency(2)).toBe(2);

      Object.defineProperty(window, "screen", {
        value: { width: 820, height: 1180 },
        configurable: true,
      });
      expect(resolveRuntimeMangaConcurrency(10)).toBe(5);
    } finally {
      Object.defineProperty(navigator, "userAgent", {
        value: origUa,
        configurable: true,
      });
      Object.defineProperty(window, "screen", {
        value: origScreen,
        configurable: true,
      });
    }
  });

  it("packs valid CRX3 header with Cr24 v3 magic and stable 32-char extension ID", async () => {
    const crypto = await import("node:crypto");
    // @ts-expect-error ESM packaging script has no .d.ts declaration
    const { createCrx3Buffer } = (await import("../../scripts/pack-crx.mjs")) as {
      createCrx3Buffer: (
        zipBuffer: Buffer,
        privateKey: unknown,
      ) => { crxBuffer: Buffer; extensionId: string };
    };
    const { privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });
    const fakeZip = Buffer.from("PK\x03\x04test-zip-payload", "binary");
    const { crxBuffer, extensionId } = createCrx3Buffer(fakeZip, privateKey);

    expect(crxBuffer.subarray(0, 4).toString("ascii")).toBe("Cr24");
    expect(crxBuffer.readUInt32LE(4)).toBe(3);
    const headerLen = crxBuffer.readUInt32LE(8);
    expect(headerLen).toBeGreaterThan(256);
    expect(crxBuffer.subarray(12 + headerLen).equals(fakeZip)).toBe(true);
    expect(extensionId).toMatch(/^[a-p]{32}$/);
  });

  it("normalizes single-page reader URLs (E-Hentai, nhentai, query pages) into one chapter memory bucket", () => {
    const vision = getVision() as ReturnType<typeof getVision> & {
      normalizeChapterBucketKey?: (url: string) => string;
      formatRecentMemoryHint?: (meta?: Record<string, unknown>) => string;
    };
    expect(vision.normalizeChapterBucketKey).toBeTypeOf("function");
    const norm = vision.normalizeChapterBucketKey!;

    // E-Hentai / ExHentai: different per-page hashes but same gallery ID share one bucket
    expect(norm("https://e-hentai.org/s/abc12345/987654-1")).toBe(
      norm("https://e-hentai.org/s/def67890/987654-2"),
    );
    expect(norm("https://e-hentai.org/s/abc12345/987654-1")).not.toBe(
      norm("https://e-hentai.org/s/abc12345/111111-1"),
    );

    // nhentai trailing numeric page segments share one bucket
    expect(norm("https://nhentai.net/g/543210/1/")).toBe(
      norm("https://nhentai.net/g/543210/2/"),
    );

    // Query pagination (?page=1 vs ?page=2) shares one bucket
    expect(norm("https://reader.example.com/manga/demo/ch1?page=1")).toBe(
      norm("https://reader.example.com/manga/demo/ch1?page=2"),
    );

    // Cross-page memory pushed on E-Hentai page 1 is recalled on page 2
    vision.pushPageMemory(
      [{ text: "カグヤ", zh: "辉夜" }],
      { pageUrl: "https://e-hentai.org/s/aaa111/777888-1", pageOrder: 0 },
    );
    const hint = vision.formatRecentMemoryHint!({
      pageUrl: "https://e-hentai.org/s/bbb222/777888-2",
      pageOrder: 1,
    });
    expect(hint).toContain("カグヤ => 辉夜");

    // MangaDex UUID chapter pages share one bucket
    expect(
      norm("https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc/1"),
    ).toBe(
      norm("https://mangadex.org/chapter/12345678-1234-1234-1234-123456789abc/2"),
    );

    // Subpath /p/2 merges with /p/1, while root-level /p/<id> stays distinct
    expect(norm("https://reader.example.com/manga/demo/p/1")).toBe(
      norm("https://reader.example.com/manga/demo/p/2"),
    );
    expect(norm("https://reader.example.com/p/12345")).not.toBe(
      norm("https://reader.example.com/p/67890"),
    );

    // Negative collision guards: distinct gallery/chapter IDs must NEVER merge
    expect(norm("https://nhentai.net/g/1234/")).not.toBe(
      norm("https://nhentai.net/g/5678/"),
    );
    expect(norm("https://site.test/chapter/1")).not.toBe(
      norm("https://site.test/chapter/2"),
    );
    expect(norm("https://site.test/manga/naruto/1")).not.toBe(
      norm("https://site.test/manga/naruto/2"),
    );
    expect(norm("https://site.test/games/12")).not.toBe(
      norm("https://site.test/games/34"),
    );
  });

  it("renders box-drawing/unicode dashes vertically with seamless joins and never splits —— or …… across columns", () => {
    const renderer = (
      globalThis as unknown as {
        BYOKMangaRenderer: {
          breakTextIntoVerticalColumns: (
            text: string,
            maxRows: number,
            sz?: number,
          ) => string[][];
          renderVerticalText: (
            ctx: unknown,
            text: string,
            box: { bounding: [number, number, number, number] },
            colors: { primary: string; secondary: string },
          ) => void;
        };
      }
    ).BYOKMangaRenderer;

    // Box-drawing ── (U+2500), heavy ━━ (U+2501), en-dash –– (U+2013), fullwidth －－ (U+FF0D), two-em ⸺
    for (const sample of [
      "──这是怎么回事？",
      "━━这是怎么回事？",
      "––这是怎么回事？",
      "－－这是怎么回事？",
      "⸺这是怎么回事？",
    ]) {
      const cols = renderer.breakTextIntoVerticalColumns(sample, 8, 18);
      expect(cols[0]!.slice(0, 2)).toEqual(["—", "—"]);
    }

    // Inseparable pair protection (including maxRows === 1): —— and …… must stay together
    for (const maxRows of [1, 4]) {
      const splitDashCols = renderer.breakTextIntoVerticalColumns("你好呀——这是真的", maxRows, 18);
      for (const col of splitDashCols) {
        const dashCount = col.filter((ch) => ch === "—").length;
        expect(dashCount === 0 || dashCount === 2).toBe(true);
      }
    }
    const splitEllipsisCols = renderer.breakTextIntoVerticalColumns("真是的……怎么会", 4, 18);
    for (const col of splitEllipsisCols) {
      const ellipsisCount = col.filter((ch) => ch === "…").length;
      expect(ellipsisCount === 0 || ellipsisCount === 2).toBe(true);
    }

    // renderVerticalText must stroke one uninterrupted vertical segment for U+2500 ── and never call fillText("─")
    const filledTexts: string[] = [];
    const verticalSegments: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    let curX = 0;
    let curY = 0;
    const mockCtx = {
      canvas: { width: 400, height: 400 },
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn((x: number, y: number) => {
        curX = x;
        curY = y;
      }),
      lineTo: vi.fn((x: number, y: number) => {
        verticalSegments.push({ x1: curX, y1: curY, x2: x, y2: y });
      }),
      arcTo: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      strokeText: vi.fn(),
      fillText: vi.fn((t: string) => {
        filledTexts.push(t);
      }),
      measureText: vi.fn(() => ({ width: 16 })),
      font: "",
      textAlign: "center",
      textBaseline: "middle",
      fillStyle: "#000",
      strokeStyle: "#000",
      lineWidth: 1,
      lineCap: "butt",
      lineJoin: "round",
    };

    renderer.renderVerticalText(
      mockCtx,
      "──这是怎么回事？",
      { bounding: [20, 20, 120, 220] },
      { primary: "#ffffff", secondary: "#000000" },
    );

    expect(filledTexts).not.toContain("─");
    expect(filledTexts).not.toContain("—");
    const vertDashSegs = verticalSegments.filter(
      (s) => Math.abs(s.x1 - s.x2) < 0.01 && Math.abs(s.y2 - s.y1) > 5,
    );
    // Single uninterrupted vertical bar spanning both em-dash cells (prevents halo cut-through on complex backgrounds)
    expect(vertDashSegs).toHaveLength(1);
    expect(vertDashSegs[0]!.y2 - vertDashSegs[0]!.y1).toBeGreaterThan(24);
  });

  it("preserves halftone texture contrast during borderless inpainting while staying flat on solid backgrounds", () => {
    const renderer = (
      globalThis as unknown as {
        BYOKMangaRenderer: {
          inpaintBoxBilinearEdge: (
            ctx: unknown,
            x: number,
            y: number,
            w: number,
            h: number,
          ) => boolean;
        };
      }
    ).BYOKMangaRenderer;

    const runInpaintOnPattern = (
      fillFn: (x: number, y: number) => [number, number, number],
      box: [number, number, number, number] = [36, 36, 48, 48],
    ) => {
      const W = 120;
      const H = 120;
      const buf = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const [r, g, b] = fillFn(x, y);
          const o = (y * W + x) * 4;
          buf[o] = r;
          buf[o + 1] = g;
          buf[o + 2] = b;
          buf[o + 3] = 255;
        }
      }
      // Put fake black text all the way to the box edges & corners to verify 100% erasure + zero edge contamination
      const [bx, by, bw, bh] = box;
      for (let y = by; y < by + bh; y++) {
        for (let x = bx; x < bx + bw; x++) {
          const o = (y * W + x) * 4;
          buf[o] = 0;
          buf[o + 1] = 0;
          buf[o + 2] = 0;
        }
      }
      const mockCtx = {
        canvas: { width: W, height: H },
        getImageData(rx: number, ry: number, rw: number, rh: number) {
          const data = new Uint8ClampedArray(rw * rh * 4);
          for (let py = 0; py < rh; py++) {
            for (let px = 0; px < rw; px++) {
              const so = ((ry + py) * W + (rx + px)) * 4;
              const doff = (py * rw + px) * 4;
              data[doff] = buf[so]!;
              data[doff + 1] = buf[so + 1]!;
              data[doff + 2] = buf[so + 2]!;
              data[doff + 3] = 255;
            }
          }
          return { data, width: rw, height: rh };
        },
        putImageData(imgData: { data: Uint8ClampedArray; width: number; height: number }, rx: number, ry: number) {
          for (let py = 0; py < imgData.height; py++) {
            for (let px = 0; px < imgData.width; px++) {
              const so = (py * imgData.width + px) * 4;
              const doff = ((ry + py) * W + (rx + px)) * 4;
              buf[doff] = imgData.data[so]!;
              buf[doff + 1] = imgData.data[so + 1]!;
              buf[doff + 2] = imgData.data[so + 2]!;
              buf[doff + 3] = 255;
            }
          }
        },
      };
      const ok = renderer.inpaintBoxBilinearEdge(mockCtx, bx, by, bw, bh);
      const vals: number[] = [];
      for (let y = by; y < by + bh; y++) {
        for (let x = bx; x < bx + bw; x++) {
          vals.push(buf[(y * W + x) * 4]!);
        }
      }
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((a, v) => a + (v - mean) * (v - mean), 0) / vals.length;
      const cornerVal = buf[(by * W + bx) * 4]!;
      return { ok, mean, std: Math.sqrt(variance), cornerVal };
    };

    // High-frequency halftone foliage surround -> interior must retain real texture contrast (not flat gray)
    const textured = runInpaintOnPattern((x, y) =>
      ((x >> 1) + (y >> 1)) % 2 === 0 ? [45, 45, 45] : [205, 205, 205],
    );
    expect(textured.ok).toBe(true);
    expect(textured.std).toBeGreaterThan(25);
    expect(textured.mean).toBeGreaterThan(80);
    expect(textured.mean).toBeLessThan(170);

    // Smooth solid gray surround with black text touching every edge & corner -> 100% erased, flat, zero false noise
    const solid = runInpaintOnPattern(() => [150, 150, 150]);
    expect(solid.ok).toBe(true);
    expect(solid.std).toBeLessThan(2);
    expect(Math.abs(solid.mean - 150)).toBeLessThan(2);
    expect(Math.abs(solid.cornerVal - 150)).toBeLessThan(2);

    // Edge-clamped box at (0, 0) and tiny box (w = 6) must not throw or leave corner un-erased
    const edgeClamped = runInpaintOnPattern(() => [160, 160, 160], [0, 0, 24, 24]);
    expect(edgeClamped.ok).toBe(true);
    expect(edgeClamped.cornerVal).toBeGreaterThan(80);
    const tiny = runInpaintOnPattern(() => [160, 160, 160], [40, 40, 6, 12]);
    expect(tiny.ok).toBe(true);
  });

  it("erases small clipped kanji touching only one edge of a white prose box while still protecting real bubble contours", () => {
    const renderer = (
      globalThis as unknown as {
        BYOKMangaRenderer: {
          eraseSolidBubbleContourAware: (
            ctx: unknown,
            x: number,
            y: number,
            w: number,
            h: number,
            primaryColor: string,
          ) => boolean;
        };
      }
    ).BYOKMangaRenderer;

    const W = 400;
    const H = 260;
    const buf = new Uint8ClampedArray(W * H * 4).fill(255);
    const setPx = (x: number, y: number, v: number) => {
      const o = (y * W + x) * 4;
      buf[o] = v;
      buf[o + 1] = v;
      buf[o + 2] = v;
      buf[o + 3] = 255;
    };

    // Box [20, 20, 320, 180] -> padded region [17..343, 17..203]
    // 1) Draw a clipped kanji glyph (20x20 black + anti-aliased gray rim) touching ONLY the bottom padded edge y=202
    for (let y = 184; y <= 202; y++) {
      for (let x = 60; x <= 78; x++) {
        const isRim = x === 60 || x === 78 || y === 184;
        setPx(x, y, isRim ? 155 : 20);
      }
    }

    // 2) Draw a real continuous dark bubble border along the entire top-left corner (touches top & left edges)
    for (let x = 17; x <= 140; x++) {
      for (let y = 17; y <= 23; y++) setPx(x, y, 15);
    }
    for (let y = 17; y <= 120; y++) {
      for (let x = 17; x <= 23; x++) setPx(x, y, 15);
    }

    const mockCtx = {
      canvas: { width: W, height: H },
      getImageData(rx: number, ry: number, rw: number, rh: number) {
        const data = new Uint8ClampedArray(rw * rh * 4);
        for (let py = 0; py < rh; py++) {
          for (let px = 0; px < rw; px++) {
            const so = ((ry + py) * W + (rx + px)) * 4;
            const doff = (py * rw + px) * 4;
            data[doff] = buf[so]!;
            data[doff + 1] = buf[so + 1]!;
            data[doff + 2] = buf[so + 2]!;
            data[doff + 3] = 255;
          }
        }
        return { data, width: rw, height: rh };
      },
      putImageData(imgData: { data: Uint8ClampedArray; width: number; height: number }, rx: number, ry: number) {
        for (let py = 0; py < imgData.height; py++) {
          for (let px = 0; px < imgData.width; px++) {
            const so = (py * imgData.width + px) * 4;
            const doff = ((ry + py) * W + (rx + px)) * 4;
            buf[doff] = imgData.data[so]!;
            buf[doff + 1] = imgData.data[so + 1]!;
            buf[doff + 2] = imgData.data[so + 2]!;
            buf[doff + 3] = 255;
          }
        }
      },
    };

    const ok = renderer.eraseSolidBubbleContourAware(mockCtx, 20, 20, 320, 180, "#ffffff");
    expect(ok).toBe(true);

    // Clipped bottom-edge kanji (including pad rim y=202) MUST be completely erased to white
    expect(buf[(192 * W + 69) * 4]).toBe(255);
    expect(buf[(202 * W + 69) * 4]).toBe(255);

    // Real corner-wrapping bubble contour MUST stay protected (dark)
    expect(buf[(20 * W + 80) * 4]).toBeLessThan(40);
    expect(buf[(80 * W + 20) * 4]).toBeLessThan(40);
  });

  it("splits side-by-side saturated vertical bars separated by a white slit while skipping white manga bubbles", () => {
    const renderer = (
      globalThis as unknown as {
        BYOKMangaRenderer: {
          detectAndSplitColoredTwinBars: (
            ctx: unknown,
            box: { bounding: [number, number, number, number] },
            text: string,
            colors: { primary: string; secondary: string },
            useVertical: boolean,
          ) => {
            erasePerPart?: boolean;
            parts: Array<{ rect: [number, number, number, number]; text: string; colors: { primary: string; secondary: string } }>;
          } | null;
        };
      }
    ).BYOKMangaRenderer;

    const W = 200;
    const H = 260;
    const makeCtx = (paintFn: (x: number, y: number) => [number, number, number]) => {
      const buf = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const [r, g, b] = paintFn(x, y);
          const o = (y * W + x) * 4;
          buf[o] = r;
          buf[o + 1] = g;
          buf[o + 2] = b;
          buf[o + 3] = 255;
        }
      }
      return {
        canvas: { width: W, height: H },
        getImageData(rx: number, ry: number, rw: number, rh: number) {
          const data = new Uint8ClampedArray(rw * rh * 4);
          for (let py = 0; py < rh; py++) {
            for (let px = 0; px < rw; px++) {
              const so = ((ry + py) * W + (rx + px)) * 4;
              const doff = (py * rw + px) * 4;
              data[doff] = buf[so]!;
              data[doff + 1] = buf[so + 1]!;
              data[doff + 2] = buf[so + 2]!;
              data[doff + 3] = 255;
            }
          }
          return { data, width: rw, height: rh };
        },
      };
    };

    // Two red bars: x=20..70 and x=84..134 with a white slit x=71..83 (and a thin blue arrow crossing y=110..122)
    const redTwinCtx = makeCtx((x, y) => {
      if (y >= 20 && y <= 230 && ((x >= 20 && x <= 70) || (x >= 84 && x <= 134))) {
        return [230, 20, 20];
      }
      if (y >= 110 && y <= 122 && x >= 71 && x <= 83) {
        return [60, 110, 200];
      }
      return [255, 255, 255];
    });

    const split = renderer.detectAndSplitColoredTwinBars(
      redTwinCtx,
      { bounding: [20, 20, 115, 211], originalText: "シャドウバン判定 センシティブ判定" } as unknown as {
        bounding: [number, number, number, number];
      },
      "影子封禁判定 敏感判定",
      { primary: "rgb(230,20,20)", secondary: "rgb(255,255,255)" },
      true,
    );
    expect(split).not.toBeNull();
    expect(split!.erasePerPart).toBe(true);
    // Vertical Japanese reads right-to-left: tokens[0] goes into right bar (x=84), tokens[1] into left bar (x=20)
    expect(split!.parts[0]!.text).toBe("影子封禁判定");
    expect(split!.parts[0]!.rect[0]).toBe(84);
    expect(split!.parts[0]!.rect[2]).toBe(51);
    expect(split!.parts[1]!.text).toBe("敏感判定");
    expect(split!.parts[1]!.rect[0]).toBe(20);
    expect(split!.parts[1]!.rect[2]).toBe(51);
    expect(split!.parts[0]!.colors.secondary).toBe("rgb(255,255,255)");

    // Normal white manga bubble with black text MUST return null (zero side effects)
    const whiteBubbleCtx = makeCtx((x, y) =>
      x >= 50 && x <= 55 && y >= 40 && y <= 190 ? [20, 20, 20] : [255, 255, 255],
    );
    expect(
      renderer.detectAndSplitColoredTwinBars(
        whiteBubbleCtx,
        { bounding: [20, 20, 115, 211] },
        "你好 世界",
        { primary: "#ffffff", secondary: "#000000" },
        true,
      ),
    ).toBeNull();
  });
});
