import { serviceText, type ServiceI18nKey, type ServiceUiLocale } from "./i18n";
import { getPreset } from "./presets";
import type { ReasoningEffort } from "../../shared/types";

export const REASONING_EFFORT_OPTIONS: readonly ReasoningEffort[] = [
  "default",
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "max",
];

export type ServiceFieldName = ServiceI18nKey;
export type ServiceFieldType =
  "text" | "password" | "select" | "checkbox" | "model" | "textarea";

export interface ServiceFieldDescriptor {
  name: ServiceFieldName;
  label: string;
  type: ServiceFieldType;
  required?: boolean;
  options?: readonly string[];
  optionLabels?: Readonly<Record<string, string>>;
  hint?: string;
  placeholder?: string;
  allowCustom?: boolean;
}

const effortLabels: Record<ServiceUiLocale, Record<ReasoningEffort, string>> = {
  "zh-CN": {
    default: "模型默认 (default)",
    none: "关闭思考 (none — 最快)",
    minimal: "极简思考 (minimal)",
    low: "低 (low — 快速)",
    medium: "中 (medium — 推荐)",
    high: "高 (high — 深度)",
    max: "最大 (max)",
  },
  en: {
    default: "Model Default",
    none: "None (fastest)",
    minimal: "Minimal",
    low: "Low (fast)",
    medium: "Medium (recommended)",
    high: "High",
    max: "Maximum",
  },
};

const credentials: Record<string, readonly ServiceI18nKey[]> = {
  gemini: ["apiKey", "baseUrl"],
  deepl: ["apiKey", "baseUrl", "formality"],
  "deepl-pro": ["apiKey", "baseUrl", "formality"],
  bing: [],
  "azure-translator": ["apiKey", "region", "baseUrl"],
  volc: ["appId", "secret", "region"],
  tencent: ["appId", "secret", "region"],
  baidu: ["appId", "secret"],
  youdao: ["appId", "secret"],
  caiyun: ["apiKey"],
  aliyun: ["appId", "secret", "region"],
  papago: ["appId", "secret"],
  "yandex-free": [],
  transmart: [],
  niutrans: ["apiKey", "baseUrl"],
  openl: ["apiKey", "baseUrl"],
  "azure-openai": ["apiKey", "baseUrl", "deployment", "apiVersion"],
  google: [],
  deeplx: ["baseUrl"],
  "custom-http": [
    "baseUrl",
    "method",
    "headers",
    "requestBodyTemplate",
    "responseJsonPath",
  ],
};

const aiFields: readonly ServiceI18nKey[] = [
  "apiKey",
  "baseUrl",
  "model",
  "reasoningEffort",
  "concurrency",
  "rps",
  "maxBatchSize",
  "maxBatchChars",
  "timeoutMs",
  "temperature",
  "maxTokens",
  "apiPath",
  "stream",
  "fallbackService",
  "models",
  "promptSystem",
  "promptUser",
];

const transportFields: readonly ServiceI18nKey[] = [
  "concurrency",
  "rps",
  "maxBatchSize",
  "maxBatchChars",
  "timeoutMs",
  "fallbackService",
];

function fieldType(name: ServiceFieldName): ServiceFieldType {
  if (name === "apiKey" || name === "secret") return "password";
  if (name === "stream") return "checkbox";
  if (
    name === "formality" ||
    name === "reasoningEffort" ||
    name === "reasoningEffortAssistant"
  )
    return "select";
  if (name === "model") return "model";
  if (
    name === "models" ||
    name === "promptSystem" ||
    name === "promptUser" ||
    name === "prompt" ||
    name === "headers" ||
    name === "requestBodyTemplate"
  )
    return "textarea";
  if (
    name === "temperature" ||
    name === "maxTokens" ||
    name === "timeoutMs" ||
    name === "concurrency" ||
    name === "rps" ||
    name === "maxBatchSize" ||
    name === "maxBatchChars"
  )
    return "text";
  return "text";
}

export function getModels(
  serviceId: string,
  customModels: readonly string[] = [],
): readonly string[] {
  const fixed: Record<string, readonly string[]> = {
    "openai-compatible": [
      "gpt-4.1-mini",
      "gpt-4o-mini",
      "gpt-5-mini",
      "deepseek-chat",
    ],
    "openai-responses": ["gpt-5-mini", "gpt-5", "o4-mini", "o3", "gpt-4.1-mini"],
    claude: [
      "claude-sonnet-4-6",
      "claude-haiku-4-5",
      "claude-opus-4-6",
      "claude-sonnet-4-20250514",
      "claude-3-5-sonnet-latest",
    ],
    gemini: [
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-2.5-pro",
      "gemini-3-flash-preview",
      "gemini-3.1-pro-preview",
    ],
    "azure-openai": ["gpt-4o-mini", "gpt-4o", "gpt-4.1-mini"],
  };
  return [
    ...new Set([
      ...(getPreset(serviceId)?.models ?? fixed[serviceId] ?? []),
      ...customModels,
    ]),
  ];
}

/** Generic options-page field contract with zh-CN labels and English fallback. */
export function serviceFields(
  serviceId: string,
  locale: ServiceUiLocale = "zh-CN",
): readonly ServiceFieldDescriptor[] {
  const isAi =
    Boolean(getPreset(serviceId)) ||
    [
      "openai-compatible",
      "openai-responses",
      "claude",
      "gemini",
      "azure-openai",
    ].includes(serviceId);
  const credList = credentials[serviceId] ?? (isAi ? ["apiKey", "baseUrl"] : []);
  const names = isAi
    ? Array.from(new Set([...credList, ...aiFields]))
    : Array.from(
        new Set([
          ...credList,
          ...(["google", "bing", "deeplx", "custom-http"].includes(serviceId)
            ? transportFields
            : []),
        ]),
      );
  const defaultPlaceholders: Partial<Record<ServiceFieldName, string>> = isAi
    ? {
        concurrency: "2",
        rps: "2",
        maxBatchSize: "20",
        maxBatchChars: "12000",
        timeoutMs: "30000",
      }
    : {
        concurrency: serviceId === "google" || serviceId === "bing" ? "4" : "2",
        rps: serviceId === "google" || serviceId === "bing" ? "5" : "2",
        maxBatchSize:
          serviceId === "google" || serviceId === "bing" ? "50" : "20",
        maxBatchChars: "5000",
        timeoutMs: "15000",
      };
  return names.map((name) => ({
    name,
    label: serviceText(name, locale),
    type: fieldType(name),
    ...(defaultPlaceholders[name]
      ? { placeholder: defaultPlaceholders[name] }
      : {}),
    ...(name === "apiKey" || name === "appId" || name === "secret"
      ? { required: true }
      : {}),
    ...(name === "formality"
      ? { options: ["default", "more", "less", "prefer_more", "prefer_less"] }
      : {}),
    ...(name === "reasoningEffort"
      ? {
          options: REASONING_EFFORT_OPTIONS,
          optionLabels: effortLabels[locale],
          hint:
            locale === "en"
              ? "Applies to reasoning models and manga vision; Medium is balanced, Low is faster."
              : "同时作用于推理模型与漫画视觉识图；推荐“中”，追求极速可选“低”或“关闭思考”。",
        }
      : {}),
    ...(name === "model"
      ? { options: getModels(serviceId), allowCustom: true }
      : {}),
  }));
}
