import type {
  LangCode,
  RateLimit,
  ReasoningEffort,
  TranslateRequest,
} from "../../shared/types";
import type { AssistantRequest } from "../../shared/k-assistant";
import {
  BaseService,
  type ServiceTranslateResult,
  type TranslationStreamOptions,
  TranslateError,
  fetchWithTimeout,
  parseJsonResponse,
  responseError,
} from "./base";
import { LANGUAGE_MAPS } from "./language-pairs";
import {
  buildRefusalPatterns,
  buildYamlBatch,
  matchesRefusal,
  parseYamlBatch,
} from "./openai-compatible";
import {
  DEFAULT_PROMPTS,
  renderPromptTemplate,
  requestPromptVariant,
} from "./prompts";
import { readSse } from "./stream";
import { supportsPair } from "./mt-utils";
import { assistantConversation, assistantInstruction } from "./assistant";

export interface GeminiServiceOptions {
  id?: string;
  name?: string;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  prompt?: string;
  promptSystem?: string;
  promptUser?: string;
  temperature?: number;
  maxTokens?: number;
  stream?: boolean;
  reasoningEffort?: ReasoningEffort;
  ignoreResRegexs?: string[];
  timeoutMs?: number;
  maxBatchSize?: number;
  maxBatchChars?: number;
  rateLimit?: Partial<RateLimit>;
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: Array<{ text?: unknown; thought?: unknown }> };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
  };
}

function responseText(data: GeminiResponse): string | undefined {
  const content = data.candidates?.[0]?.content?.parts
    ?.filter((part) => part.thought !== true)
    .map((part) => part.text)
    .filter((text): text is string => typeof text === "string")
    .join("");
  return content || undefined;
}

export interface GeminiThinkingResolution {
  thinkingConfig:
    | { thinkingLevel: "MINIMAL" | "LOW" | "MEDIUM" | "HIGH" }
    | { thinkingBudget: number };
  reserveTokens: number;
}

export function resolveGeminiThinking(
  model: string,
  effort?: ReasoningEffort,
): GeminiThinkingResolution | undefined {
  if (!effort || effort === "default") return undefined;
  if (/gemini-[34]/i.test(model)) {
    switch (effort) {
      case "none":
      case "minimal":
        return {
          thinkingConfig: { thinkingLevel: "MINIMAL" },
          reserveTokens: 0,
        };
      case "low":
        return {
          thinkingConfig: { thinkingLevel: "LOW" },
          reserveTokens: 1_024,
        };
      case "medium":
        return {
          thinkingConfig: { thinkingLevel: "MEDIUM" },
          reserveTokens: 4_096,
        };
      case "high":
      case "max":
        return {
          thinkingConfig: { thinkingLevel: "HIGH" },
          reserveTokens: 8_192,
        };
    }
  }

  let budget: number;
  switch (effort) {
    case "none":
      budget = /gemini-2\.5-pro/i.test(model) ? 128 : 0;
      break;
    case "minimal":
      budget = 256;
      break;
    case "low":
      budget = 1_024;
      break;
    case "medium":
      budget = 4_096;
      break;
    case "high":
    case "max":
      budget = 8_192;
      break;
  }
  return {
    thinkingConfig: { thinkingBudget: budget },
    reserveTokens: budget,
  };
}

/** Gemini generateContent adapter with optional SSE streaming. */
export class GeminiService extends BaseService {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly promptSystem?: string;
  private readonly promptUser?: string;
  private readonly temperature?: number;
  private readonly maxTokens: number;
  private readonly stream: boolean;
  private readonly refusalPatterns: RegExp[];
  private readonly timeoutMs: number;
  private readonly reasoningEffort?: ReasoningEffort;
  readonly onPartial?: (
    request: AssistantRequest,
    emitCumulativeText: (text: string) => void,
    signal: AbortSignal,
  ) => Promise<string>;

  constructor(options: GeminiServiceOptions = {}) {
    super({
      id: options.id ?? "gemini",
      name: options.name ?? "Gemini",
      maxBatchSize: options.maxBatchSize ?? 20,
      maxBatchChars: options.maxBatchChars ?? 12_000,
      rateLimit: {
        rps: options.rateLimit?.rps ?? 2,
        concurrency: options.rateLimit?.concurrency ?? 2,
      },
      placeholder: { open: "{", close: "}" },
    });
    this.apiKey = options.apiKey;
    this.baseUrl =
      options.baseUrl ?? "https://generativelanguage.googleapis.com/v1beta";
    this.model = options.model ?? "gemini-2.5-flash";
    this.promptSystem = options.promptSystem ?? options.prompt;
    this.promptUser = options.promptUser;
    this.temperature = options.temperature;
    this.maxTokens = options.maxTokens ?? 4_096;
    this.stream = options.stream ?? false;
    this.refusalPatterns = buildRefusalPatterns(options.ignoreResRegexs);
    this.timeoutMs = options.timeoutMs ?? 101_000;
    this.reasoningEffort = options.reasoningEffort;
    this.onPartial = (request, emitCumulativeText, signal) =>
      this.runAssistant(request, signal, { onPartial: emitCumulativeText });
  }

  override supportsPair(from: LangCode, to: LangCode): boolean {
    return supportsPair(from, to, LANGUAGE_MAPS.ai);
  }

  async completePrompt(
    request: AssistantRequest,
    signal: AbortSignal,
  ): Promise<string> {
    return this.runAssistant(request, signal);
  }

  private endpointUrl(method: string, query: string): string {
    const normalizedBase = this.baseUrl
      .replace(/\/+$/, "")
      .replace(/\/models$/i, "");
    return `${normalizedBase}/models/${encodeURIComponent(this.model)}:${method}${query}`;
  }

  private async runAssistant(
    request: AssistantRequest,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<string> {
    const useStream = Boolean(options?.onPartial || this.stream);
    const method = useStream ? "streamGenerateContent" : "generateContent";
    const params = new URLSearchParams();
    if (useStream) params.set("alt", "sse");
    if (this.apiKey) params.set("key", this.apiKey);
    const query = params.size ? `?${params}` : "";
    const url = this.endpointUrl(method, query);
    const resolvedThinking = resolveGeminiThinking(
      this.model,
      this.reasoningEffort,
    );
    const buildBody = (includeThinking: boolean): string => {
      const thinking = includeThinking ? resolvedThinking : undefined;
      const maxOutputTokens =
        thinking && thinking.reserveTokens > 0
          ? Math.max(this.maxTokens, thinking.reserveTokens + 2_048)
          : this.maxTokens;
      return JSON.stringify({
        system_instruction: {
          parts: [{ text: assistantInstruction(request) }],
        },
        contents: assistantConversation(request).map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [{ text: message.content }],
        })),
        generationConfig: {
          temperature: this.temperature ?? 0,
          maxOutputTokens,
          ...(thinking !== undefined
            ? { thinkingConfig: thinking.thinkingConfig }
            : {}),
        },
      });
    };

    let response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: buildBody(true),
      },
      signal,
      this.timeoutMs,
      this.id,
    );
    if (response.status === 400 && resolvedThinking !== undefined) {
      response = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: buildBody(false),
        },
        signal,
        this.timeoutMs,
        this.id,
      );
    }
    if (!response.ok) throw await responseError(response, this.id);

    const content = useStream
      ? await readSse(
          response,
          this.id,
          (event) => {
            try {
              return responseText(JSON.parse(event) as GeminiResponse);
            } catch (error) {
              throw new TranslateError(
                "parse",
                "Gemini stream returned invalid JSON.",
                { serviceId: this.id, retryable: false, cause: error },
              );
            }
          },
          options,
        )
      : responseText(
          (await parseJsonResponse(response, this.id)) as GeminiResponse,
        );
    if (!content) {
      throw new TranslateError(
        "parse",
        "Gemini response is missing text content.",
        { serviceId: this.id, retryable: false },
      );
    }
    if (matchesRefusal(content, this.refusalPatterns)) {
      throw new TranslateError(
        "refused",
        "Assistant response matched a refusal pattern.",
        { serviceId: this.id, retryable: false },
      );
    }
    return content;
  }

  async translate(
    request: TranslateRequest,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<ServiceTranslateResult> {
    if (!request.texts.length) return { texts: [] };
    const batch = buildYamlBatch(request.texts);
    const templates = DEFAULT_PROMPTS[requestPromptVariant(request)];
    const method = this.stream ? "streamGenerateContent" : "generateContent";
    const params = new URLSearchParams();
    if (this.stream) params.set("alt", "sse");
    if (this.apiKey) params.set("key", this.apiKey);
    const query = params.size ? `?${params}` : "";
    const url = this.endpointUrl(method, query);
    const resolvedThinking = resolveGeminiThinking(
      this.model,
      this.reasoningEffort,
    );
    const buildTranslateBody = (includeThinking: boolean): string => {
      const thinking = includeThinking ? resolvedThinking : undefined;
      const maxOutputTokens =
        thinking && thinking.reserveTokens > 0
          ? Math.max(this.maxTokens, thinking.reserveTokens + 2_048)
          : this.maxTokens;
      return JSON.stringify({
        system_instruction: {
          parts: [
            {
              text: renderPromptTemplate(
                this.promptSystem ?? templates.system,
                request,
                batch,
              ),
            },
          ],
        },
        contents: [
          {
            role: "user",
            parts: [
              {
                text: renderPromptTemplate(
                  this.promptUser ?? templates.user,
                  request,
                  batch,
                ),
              },
            ],
          },
        ],
        generationConfig: {
          temperature: this.temperature ?? 0,
          maxOutputTokens,
          ...(thinking !== undefined
            ? { thinkingConfig: thinking.thinkingConfig }
            : {}),
        },
      });
    };

    let response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: buildTranslateBody(true),
      },
      signal,
      this.timeoutMs,
      this.id,
    );
    if (response.status === 400 && resolvedThinking !== undefined) {
      response = await fetchWithTimeout(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: buildTranslateBody(false),
        },
        signal,
        this.timeoutMs,
        this.id,
      );
    }
    if (!response.ok) throw await responseError(response, this.id);

    let data: GeminiResponse = {};
    const content = this.stream
      ? await readSse(
          response,
          this.id,
          (event) => {
            try {
              return responseText(JSON.parse(event) as GeminiResponse);
            } catch (error) {
              throw new TranslateError(
                "parse",
                "Gemini stream returned invalid JSON.",
                {
                  serviceId: this.id,
                  retryable: false,
                  cause: error,
                },
              );
            }
          },
          options,
        )
      : responseText(
          (data = (await parseJsonResponse(
            response,
            this.id,
          )) as GeminiResponse),
        );
    if (!content) {
      throw new TranslateError(
        "parse",
        "Gemini response is missing text content.",
        {
          serviceId: this.id,
          retryable: false,
        },
      );
    }
    if (matchesRefusal(content, this.refusalPatterns)) {
      throw new TranslateError(
        "refused",
        "Translation response matched a refusal pattern.",
        {
          serviceId: this.id,
          retryable: false,
        },
      );
    }

    const byId = parseYamlBatch(content);
    const texts: string[] = [];
    const errors: Array<TranslateError | undefined> = [];
    for (let index = 0; index < request.texts.length; index += 1) {
      const text = byId.get(index + 1);
      texts.push(text ?? "");
      errors.push(
        text === undefined
          ? new TranslateError(
              "parse",
              `Translation response is missing id ${index + 1}.`,
              {
                serviceId: this.id,
                retryable: false,
              },
            )
          : undefined,
      );
    }
    return {
      texts,
      ...(errors.some(Boolean) ? { errors } : {}),
      ...(data.usageMetadata
        ? {
            usage: {
              inputTokens: data.usageMetadata.promptTokenCount,
              outputTokens: data.usageMetadata.candidatesTokenCount,
            },
          }
        : {}),
    };
  }
}
