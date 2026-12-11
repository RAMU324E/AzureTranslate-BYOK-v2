import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { TranslationCache } from "../background/cache";
import { TranslationScheduler } from "../background/scheduler";
import {
  DEFAULT_PROMPTS,
  renderPromptTemplate,
} from "../background/services/prompts";
import type {
  ServiceTranslateResult,
  TranslationService,
} from "../background/services/base";
import {
  PROMPT_PRESETS,
  STARTER_GLOSSARY_PACKS,
  getPromptPresetMeta,
  resolvePromptPreset,
  type ConcretePromptPresetId,
} from "./prompt-presets";
import type { TranslateRequest } from "./types";

describe("prompt presets", () => {
  it("defines all 7 concrete presets with non-empty metadata and style guides", () => {
    const expectedIds: ConcretePromptPresetId[] = [
      "general",
      "tech",
      "academic",
      "social",
      "fiction",
      "acg",
      "news",
    ];
    expect(PROMPT_PRESETS.map((preset) => preset.id)).toEqual(expectedIds);
    for (const id of expectedIds) {
      const meta = getPromptPresetMeta(id);
      expect(meta.id).toBe(id);
      expect(meta.label.trim().length).toBeGreaterThan(0);
      expect(meta.shortLabel.trim().length).toBeGreaterThan(0);
      expect(meta.description.trim().length).toBeGreaterThan(0);
      expect(meta.styleGuide.trim().length).toBeGreaterThan(20);
    }
  });

  it("provides curated starter glossary packs with valid entries", () => {
    const packIds = STARTER_GLOSSARY_PACKS.map((pack) => pack.id);
    expect(packIds).toContain("ai-dev");
    expect(packIds).toContain("acg-common");

    for (const pack of STARTER_GLOSSARY_PACKS) {
      expect(pack.label.trim().length).toBeGreaterThan(0);
      expect(pack.description.trim().length).toBeGreaterThan(0);
      expect(pack.entries.length).toBeGreaterThanOrEqual(10);
      for (const entry of pack.entries) {
        expect(entry.k.trim().length).toBeGreaterThan(0);
        expect(entry.v.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it("routes hostnames accurately when preset is auto or undefined", () => {
    const cases: Array<[string | undefined, ConcretePromptPresetId]> = [
      ["github.com", "tech"],
      ["www.github.com", "tech"],
      ["developer.mozilla.org", "tech"],
      ["docs.python.org", "tech"],
      ["docs.custom-library.dev", "tech"],
      ["myproject.readthedocs.io", "tech"],
      ["huggingface.co", "tech"],
      ["deepseek.com", "tech"],
      ["ai.google.dev", "tech"],
      ["pytorch.org", "tech"],
      ["stackoverflow.com", "tech"],
      ["arxiv.org", "academic"],
      ["www.nature.com", "academic"],
      ["openreview.net", "academic"],
      ["scholar.google.com", "academic"],
      ["x.com", "social"],
      ["www.reddit.com", "social"],
      ["news.ycombinator.com", "social"],
      ["bsky.app", "social"],
      ["archiveofourown.org", "fiction"],
      ["ncode.syosetu.com", "fiction"],
      ["kakuyomu.jp", "fiction"],
      ["www.royalroad.com", "fiction"],
      ["store.steampowered.com", "acg"],
      ["steamcommunity.com", "acg"],
      ["www.pixiv.net", "acg"],
      ["vndb.org", "acg"],
      ["rawkuma.net", "acg"],
      ["www.webtoons.com", "acg"],
      ["webtoonclub.com", "acg"],
      ["mangaraw.jp", "acg"],
      ["danbooru.donmai.us", "acg"],
      ["economist.com", "news"],
      ["economical.org", "general"],
      ["www.reuters.com", "news"],
      ["www.bbc.com", "news"],
      ["www3.nhk.or.jp", "news"],
      ["www.bloomberg.com", "news"],
      ["docs.google.com", "general"],
      ["example.com", "general"],
      [undefined, "general"],
    ];

    for (const [hostname, expected] of cases) {
      expect(resolvePromptPreset("auto", hostname)).toBe(expected);
      expect(resolvePromptPreset(undefined, hostname)).toBe(expected);
    }
  });

  it("honors explicit manual preset overrides regardless of hostname", () => {
    expect(resolvePromptPreset("fiction", "github.com")).toBe("fiction");
    expect(resolvePromptPreset("tech", "archiveofourown.org")).toBe("tech");
    expect(resolvePromptPreset("general", "arxiv.org")).toBe("general");
    expect(resolvePromptPreset("acg", "reuters.com")).toBe("acg");
  });
});

describe("prompt template hardening and styleGuide injection", () => {
  it("injects expert styleGuide and v1 short-text/zero-chatter rules into default system prompt", () => {
    const rendered = renderPromptTemplate(
      DEFAULT_PROMPTS.default.system,
      {
        texts: ["Settings"],
        from: "en",
        to: "zh-CN",
        promptPreset: "tech",
        context: { title: "GitHub Repo", summary: "API documentation" },
      },
      "",
    );

    expect(rendered).toContain("complete translation unit");
    expect(rendered).toContain("NEVER ask for more context");
    expect(rendered).toContain("NEVER output explanations");
    expect(rendered).toContain(getPromptPresetMeta("tech").styleGuide);
    expect(rendered).not.toContain("{{styleGuide}}");
  });

  it("hardens subtitle and selection system prompts against chatter and context requests", () => {
    for (const variant of ["subtitle", "selection"] as const) {
      const rendered = renderPromptTemplate(
        DEFAULT_PROMPTS[variant].system,
        { texts: ["OK"], from: "en", to: "zh-CN" },
        "",
      );
      expect(rendered).toContain("complete translation unit");
      expect(rendered).toContain("NEVER ask for more context");
      expect(rendered).toContain("NEVER output explanations");
    }
  });

  it("appends Style guidance for custom promptSystem without {{styleGuide}} when non-general preset is active", () => {
    const customSystem = "Translate {{from}} to {{to}} faithfully.";
    const withTech = renderPromptTemplate(
      customSystem,
      { texts: ["Hook"], from: "en", to: "zh-CN", promptPreset: "tech" },
      "",
    );
    expect(withTech).toContain(customSystem.replace("{{from}}", "en").replace("{{to}}", "zh-CN"));
    expect(withTech).toContain(
      `\n\nStyle guidance: ${getPromptPresetMeta("tech").styleGuide}`,
    );

    const withGeneral = renderPromptTemplate(
      customSystem,
      { texts: ["Hook"], from: "en", to: "zh-CN", promptPreset: "general" },
      "",
    );
    expect(withGeneral).toBe("Translate en to zh-CN faithfully.");
  });

  it("does not append Style guidance into user prompt templates containing {{text}}", () => {
    const renderedUser = renderPromptTemplate(
      DEFAULT_PROMPTS.default.user,
      { texts: ["Hook"], from: "en", to: "zh-CN", promptPreset: "fiction" },
      '- id: 1\n  text: "Hook"',
    );
    expect(renderedUser).not.toContain("Style guidance:");
    expect(renderedUser).toContain('- id: 1\n  text: "Hook"');
  });
});

describe("scheduler promptPreset cache isolation", () => {
  it("isolates cached translations across prompt presets for identical source text", async () => {
    const seenPresets: Array<ConcretePromptPresetId | undefined> = [];
    const service: TranslationService = {
      id: "llm-mock",
      name: "LLM Mock",
      maxBatchSize: 10,
      maxBatchChars: 1000,
      rateLimit: { rps: 10_000, concurrency: 2 },
      placeholder: { open: "{", close: "}" },
      async translate(request: TranslateRequest): Promise<ServiceTranslateResult> {
        seenPresets.push(request.promptPreset);
        const tag = request.promptPreset ?? "general";
        return {
          texts: request.texts.map((text) => `[${tag}] ${text}`),
        };
      },
    };
    const cache = new TranslationCache({ indexedDB: null });
    const scheduler = new TranslationScheduler({
      cache,
      services: [service],
    });

    const outputs: string[] = [];
    const run = async (promptPreset: ConcretePromptPresetId) => {
      await scheduler.translateParagraphs({
        tabId: 1,
        items: [{ id: `p-${promptPreset}`, text: "Pull request merged" }],
        from: "en",
        to: "zh-CN",
        serviceId: "llm-mock",
        promptPreset,
        onResult: (batch) => {
          outputs.push(...batch.map((item) => item.text ?? ""));
        },
      });
    };

    await run("tech");
    await run("fiction");
    await run("tech"); // should hit tech cache
    await run("general"); // should not hit tech/fiction cache

    expect(seenPresets).toEqual(["tech", "fiction", "general"]);
    expect(outputs).toEqual([
      "[tech] Pull request merged",
      "[fiction] Pull request merged",
      "[tech] Pull request merged",
      "[general] Pull request merged",
    ]);
  });

  it("forwards promptPreset from TranslateMessage through scheduler.translate()", async () => {
    const seen: Array<ConcretePromptPresetId | undefined> = [];
    const service: TranslationService = {
      id: "llm-mock",
      name: "LLM Mock",
      maxBatchSize: 10,
      maxBatchChars: 1000,
      rateLimit: { rps: 10_000, concurrency: 2 },
      placeholder: { open: "{", close: "}" },
      async translate(request: TranslateRequest): Promise<ServiceTranslateResult> {
        seen.push(request.promptPreset);
        return { texts: request.texts.map(() => "已翻译") };
      },
    };
    const scheduler = new TranslationScheduler({
      cache: new TranslationCache({ indexedDB: null }),
      services: [service],
    });
    const emitted: unknown[] = [];

    await scheduler.translate(
      {
        type: "translate",
        requestId: "req-1",
        tabId: 7,
        paragraphs: [{ id: "p1", text: "Hello world" }],
        from: "en",
        to: "zh-CN",
        service: "llm-mock",
        promptPreset: "acg",
      },
      (msg) => emitted.push(msg),
    );

    expect(seen).toEqual(["acg"]);
    expect(emitted.length).toBeGreaterThanOrEqual(2);
  });
});
