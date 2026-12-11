import type {
  AssistantChatMessage,
  AssistantRequest,
} from "../../shared/k-assistant";

const DEFAULT_ASSISTANT_INSTRUCTION =
  "请直接、准确地完成用户请求。保留事实、术语和必要格式，不添加寒暄或无关说明。";

/** Build the shared single-text translation instruction for assistant adapters. */
export function buildTranslateInstruction(
  from = "自动检测",
  to = "简体中文",
  style?: { label: string; styleGuide: string },
): string {
  const core = `将用户文本从 ${from} 地道翻译为 ${to}。按目标语言习惯自然重组句式，避免生硬直译与翻译腔；只输出唯一最终译文，严禁开场白、解释或夹带括号注释/备选译法（除非原文自带括号）。`;
  return style
    ? `${core}\nTranslation style (${style.label}): ${style.styleGuide}`
    : core;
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
