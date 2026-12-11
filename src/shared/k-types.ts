import type { Config } from "./types";

export type UiLocale = "zh-CN" | "zh-TW" | "ja" | "en";
export type UiLocaleSetting = UiLocale | "auto";
export type SelectionTriggerMode = Config["selection"]["triggerMode"];
export type InputTriggerMode = Config["input"]["triggerMode"];
export type AiWritingPrompts = Config["aiWriting"]["prompts"];
export type PatternModeConfig = Config["translationModeUrlPattern"];
export type TranslationThemePatterns = Config["translationThemePatterns"];
export type KConfig = Config;

export const DEFAULT_INPUT_LANGUAGE_ALIASES: Record<string, string[]> = {
  en: ["en", "english", "英文", "英语"],
  "zh-CN": ["zh", "zh-cn", "中文", "简中"],
  "zh-TW": ["zht", "zh-tw", "繁中"],
  ja: ["ja", "jp", "日语", "日文"],
  ko: ["ko", "kr", "韩语", "韩文"],
  fr: ["fr", "法语"],
  de: ["de", "德语"],
  es: ["es", "西语", "西班牙语"],
  ru: ["ru", "俄语"],
};

export const DEFAULT_AI_WRITING_PROMPTS: AiWritingPrompts = {
  summarize:
    "用精炼自然的语言提炼核心结论与关键事实，保留重要数据与专有名词；只输出摘要正文，不要开场白或额外说明。",
  polish:
    "在不改变原意与关键信息的前提下润色以下内容，理顺语序、消除冗余与生硬表达；只输出润色后的正文，不要附带说明或括号备注。",
  translate:
    "将以下内容地道地翻译为目标语言，按目标语言语法与语境自然重组句式，避免直译翻译腔；只输出最终译文，不要夹带括号注释、备选译法或开场白。",
  suggestions:
    "针对以下内容提供 3 条具体、可直接采纳的改写或写作建议，每条占一行（1. 2. 3.）；不要输出开场白或总结。",
};

/** Compatibility helper for callers that already hold a schema-validated config. */
export function withKDefaults(value: unknown): KConfig {
  const config = (
    value && typeof value === "object" ? value : {}
  ) as Partial<Config>;
  return {
    ...config,
    input: {
      enabled: true,
      trigger: "//",
      triggerMode: "both",
      startingTriggerKey: "/",
      trailingTriggerKey: " ",
      trailingTriggerCount: 3,
      trailingTriggerTimeoutMs: 1_500,
      languageAliases: DEFAULT_INPUT_LANGUAGE_ALIASES,
      showTargetBar: false,
      autoTargetLanguage: true,
      targetLanguage: "auto",
      ...config.input,
    },
    selection: {
      enabled: true,
      dictionary: true,
      autoRead: false,
      triggerMode: "icon-click",
      enabledPatterns: ["<all_urls>"],
      voiceByLanguage: {},
      ...config.selection,
    },
    aiWriting: {
      enabled: true,
      ...config.aiWriting,
      prompts: {
        ...DEFAULT_AI_WRITING_PROMPTS,
        ...config.aiWriting?.prompts,
      },
    },
  } as KConfig;
}
