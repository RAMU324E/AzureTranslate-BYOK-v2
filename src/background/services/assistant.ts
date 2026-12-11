import type {
  AssistantChatMessage,
  AssistantRequest,
} from "../../shared/k-assistant";

const DEFAULT_ASSISTANT_INSTRUCTION =
  "请直接、准确地完成用户请求。保留事实、术语和必要格式，不添加寒暄或无关说明。";

const PROMPT_LANG_LABELS: Readonly<Record<string, string>> = {
  auto: "自动检测的源语言",
  "zh-CN": "简体中文 (Simplified Chinese, zh-CN)",
  "zh-TW": "繁體中文 (Traditional Chinese, zh-TW)",
  en: "英语 (English, en)",
  ja: "日语 (Japanese, ja)",
  ko: "韩语 (Korean, ko)",
  fr: "法语 (French, fr)",
  de: "德语 (German, de)",
  es: "西班牙语 (Spanish, es)",
  ru: "俄语 (Russian, ru)",
  pt: "葡萄牙语 (Portuguese, pt)",
  it: "意大利语 (Italian, it)",
  ar: "阿拉伯语 (Arabic, ar)",
  vi: "越南语 (Vietnamese, vi)",
  th: "泰语 (Thai, th)",
};

export function formatPromptLanguageLabel(code?: string, fallback = "简体中文"): string {
  const trimmed = code?.trim();
  if (!trimmed) return fallback;
  return PROMPT_LANG_LABELS[trimmed] ?? trimmed;
}

/** Build the shared single-text translation instruction for assistant adapters. */
export function buildTranslateInstruction(
  from = "auto",
  to = "zh-CN",
  style?: { label: string; styleGuide: string },
  glossary?: readonly { k: string; v: string }[],
): string {
  const fromLabel = formatPromptLanguageLabel(from, "自动检测的源语言");
  const toLabel = formatPromptLanguageLabel(to, "简体中文 (Simplified Chinese, zh-CN)");
  const lines = [
    `将用户文本从${fromLabel}地道翻译为${toLabel}。按目标语言习惯自然重组句式，避免生硬直译与翻译腔；只输出唯一最终译文，严禁开场白、解释或夹带括号注释/备选译法（除非原文自带括号）。`,
  ];
  if (style) {
    lines.push(`Translation style (${style.label}): ${style.styleGuide}`);
  }
  if (glossary?.length) {
    lines.push(
      `Required terminology (strictly use these translations):\n${glossary.map(({ k, v }) => `${k} => ${v}`).join("\n")}`,
    );
  }
  return lines.join("\n");
}

export function assistantInstruction(request: AssistantRequest): string {
  if (request.instruction?.trim()) return request.instruction.trim();
  if (request.kind === "translate") {
    return buildTranslateInstruction(request.from, request.to);
  }
  return DEFAULT_ASSISTANT_INSTRUCTION;
}

export function assistantConversation(
  request: AssistantRequest,
): AssistantChatMessage[] {
  return [...(request.history ?? []), { role: "user", content: request.text }];
}
