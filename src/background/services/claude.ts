import type {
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
import { assistantConversation, assistantInstruction } from "./assistant";

export interface ClaudeServiceOptions {
  id?: string;
  name?: string;
  apiKey?: string;
  baseUrl?: string;
  apiPath?: string;
  model?: string;
  prompt?: string;
  promptSystem?: string;
  promptUser?: string;
  temperature?: number;
  maxTokens?: number;
  headers?: Record<string, string>;
  ignoreResRegexs?: string[];
  timeoutMs?: number;
  stream?: boolean;
  reasoningEffort?: ReasoningEffort;
  maxBatchSize?: number;
  maxBatchChars?: number;
  rateLimit?: Partial<RateLimit>;
}

interface ClaudeResponse {
  content?: Array<{ type?: string; text?: unknown }>;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
  };
}

export function resolveClaudeThinkingBudget(
  effort?: ReasoningEffort,
): number | undefined {
  if (!effort || effort === "default" || effort === "none") return undefined;
  switch (effort) {
    case "minimal":
    case "low":
      return 1_024;
    case "medium":
      return 2_048;
    case "high":
      return 4_096;
    case "max":
      return 8_192;
  }
}

function claudeMaxTokensCap(model: string): number | undefined {
  if (/claude-3[-.]5/i.test(model)) return 8_192;
  if (/claude-3-(?:opus|sonnet|haiku)/i.test(model)) return 4_096;
  return undefined;
}

function shouldRetryClaude400(bodyText: string): boolean {
  if (!bodyText.trim()) return true;
  if (
    /prompt is too long|credit balance|authentication|invalid_api_key|model.*not found/i.test(
      bodyText,
    )
  ) {
    return false;
  }
  return /cache_control|thinking|budget|max_tokens|unsupported|not supported|invalid|unknown|extra_forbidden|unexpected/i.test(
    bodyText,
  );
}

function parseClaudeSseChunk(
  event: string,
  serviceId: string,
): string | undefined {
  try {
    const chunk = JSON.parse(event) as {
      type?: string;
      delta?: { type?: string; text?: unknown };
      error?: { type?: string; message?: string };
    };
    if (chunk.type === "error") {
      const errType = chunk.error?.type ?? "";
      const errMsg =
        chunk.error?.message || "Claude stream returned an error.";
      const kind =
        errType === "authentication_error" || errType === "permission_error"
          ? "auth"
          : errType === "rate_limit_error" || errType === "overloaded_error"
            ? "rate_limit"
            : "network";
      const retryable =
        errType === "rate_limit_error" ||
        errType === "overloaded_error" ||
        errType === "api_error";
      throw new TranslateError(kind, errMsg, { serviceId, retryable });
    }
    return chunk.type === "content_block_delta" &&
      chunk.delta?.type === "text_delta" &&
      typeof chunk.delta.text === "string"
      ? chunk.delta.text
      : undefined;
  } catch (error) {
    if (error instanceof TranslateError) throw error;
    throw new TranslateError("parse", "Claude stream returned invalid JSON.", {
      serviceId,
      retryable: false,
      cause: error,
    });
  }
}

/** Anthropic Claude Messages API adapter. */
export class ClaudeService extends BaseService {
  private readonly apiKey?: string;
  private readonly baseUrl: string;
  private readonly apiPath: string;
  private readonly model: string;
  private readonly promptSystem?: string;
  private readonly promptUser?: string;
  private readonly temperature?: number;
  private readonly maxTokens: number;
  private readonly headers: Record<string, string>;
  private readonly refusalPatterns: RegExp[];
  private readonly timeoutMs: number;
  private readonly stream: boolean;
  private readonly reasoningEffort?: ReasoningEffort;
  readonly onPartial?: (
    request: AssistantRequest,
    emitCumulativeText: (text: string) => void,
    signal: AbortSignal,
  ) => Promise<string>;

  constructor(options: ClaudeServiceOptions = {}) {
    super({
      id: options.id ?? "claude",
      name: options.name ?? "Claude",
      maxBatchSize: options.maxBatchSize ?? 20,
      maxBatchChars: options.maxBatchChars ?? 12_000,
      rateLimit: {
        rps: options.rateLimit?.rps ?? 2,
        concurrency: options.rateLimit?.concurrency ?? 2,
      },
      placeholder: { open: "{", close: "}" },
    });
    this.apiKey = options.apiKey;
    this.baseUrl = options.baseUrl ?? "https://api.anthropic.com/v1";
    this.apiPath = options.apiPath ?? "/messages";
    this.model = options.model ?? "claude-sonnet-4-6";
    this.promptSystem = options.promptSystem ?? options.prompt;
    this.promptUser = options.promptUser;
    this.temperature = options.temperature;
    this.maxTokens = options.maxTokens ?? 4096;
    this.headers = options.headers ?? {};
    this.refusalPatterns = buildRefusalPatterns(options.ignoreResRegexs);
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.stream = options.stream ?? false;
    this.reasoningEffort = options.reasoningEffort;
    this.onPartial = (request, emitCumulativeText, signal) =>
      this.runAssistant(request, signal, { onPartial: emitCumulativeText });
  }

  private endpointUrl(): string {
    const base = this.baseUrl.replace(/\/+$/, "");
    const path = this.apiPath.replace(/^\/+/, "");
    return path && base.endsWith(`/${path}`) ? base : `${base}/${path}`;
  }

  private buildHeaders(): Record<string, string> {
    return {
      "Content-Type": "application/json",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
      ...(this.apiKey ? { "x-api-key": this.apiKey } : {}),
      ...this.headers,
    };
  }

  private buildMessagesBody(params: {
    systemText: string;
    messages: Array<{ role: "user" | "assistant"; content: string }>;
    useStream: boolean;
    useCacheControl: boolean;
    includeThinking: boolean;
  }): Record<string, unknown> {
    const cap = claudeMaxTokensCap(this.model);
    let budget = params.includeThinking
      ? resolveClaudeThinkingBudget(this.reasoningEffort)
      : undefined;
    let maxTokens =
      budget !== undefined
        ? Math.max(this.maxTokens, budget + 2_048)
        : this.maxTokens;
    if (cap !== undefined) {
      maxTokens = Math.min(maxTokens, cap);
      if (budget !== undefined) {
        if (cap <= 2_048) {
          budget = undefined;
        } else if (budget >= maxTokens) {
          budget = Math.max(1_024, maxTokens - 1_024);
        }
      }
    }
    const system =
      params.useCacheControl && params.systemText.length > 0
        ? [
            {
              type: "text",
              text: params.systemText,
              cache_control: { type: "ephemeral" },
            },
          ]
        : params.systemText;

    return {
      model: this.model,
      max_tokens: maxTokens,
      system,
      messages: params.messages,
      ...(params.useStream ? { stream: true } : {}),
      ...(budget !== undefined
        ? { thinking: { type: "enabled", budget_tokens: budget } }
        : {}),
      ...(this.temperature !== undefined && budget === undefined
        ? { temperature: this.temperature }
        : {}),
    };
  }

  private async postMessagesWithFallback(
    params: {
      systemText: string;
      messages: Array<{ role: "user" | "assistant"; content: string }>;
      useStream: boolean;
    },
    signal: AbortSignal,
  ): Promise<Response> {
    const url = this.endpointUrl();
    const headers = this.buildHeaders();
    const hasCacheOrThinking =
      params.systemText.length > 0 ||
      resolveClaudeThinkingBudget(this.reasoningEffort) !== undefined;

    let response = await fetchWithTimeout(
      url,
      {
        method: "POST",
        headers,
        body: JSON.stringify(
          this.buildMessagesBody({
            ...params,
            useCacheControl: true,
            includeThinking: true,
          }),
        ),
      },
      signal,
      this.timeoutMs,
      this.id,
    );

    if (!response.ok && response.status === 400 && hasCacheOrThinking) {
      const errBody = await response.clone().text().catch(() => "");
      if (shouldRetryClaude400(errBody)) {
        response = await fetchWithTimeout(
          url,
          {
            method: "POST",
            headers,
            body: JSON.stringify(
              this.buildMessagesBody({
                ...params,
                useCacheControl: false,
                includeThinking: false,
              }),
            ),
          },
          signal,
          this.timeoutMs,
          this.id,
        );
      }
    }

    if (!response.ok) throw await responseError(response, this.id);
    return response;
  }

  async completePrompt(
    request: AssistantRequest,
    signal: AbortSignal,
  ): Promise<string> {
    return this.runAssistant(request, signal);
  }

  private async runAssistant(
    request: AssistantRequest,
    signal: AbortSignal,
    options?: TranslationStreamOptions,
  ): Promise<string> {
    const useStream = Boolean(options?.onPartial || this.stream);
    const response = await this.postMessagesWithFallback(
      {
        systemText: assistantInstruction(request),
        messages: assistantConversation(request),
        useStream,
      },
      signal,
    );

    const content = useStream
      ? await readSse(
          response,
          this.id,
          (event) => parseClaudeSseChunk(event, this.id),
          { ...options, signal, idleTimeoutMs: this.timeoutMs },
        )
      : ((await parseJsonResponse(response, this.id)) as ClaudeResponse).content
          ?.filter(
            (block) => block.type === "text" && typeof block.text === "string",
          )
          .map((block) => block.text as string)
          .join("\n");
    if (!content) {
      throw new TranslateError(
        "parse",
        "Claude response is missing text content.",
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
    const systemText = renderPromptTemplate(
      this.promptSystem ?? templates.system,
      request,
      batch,
    );
    const userText = renderPromptTemplate(
      this.promptUser ?? templates.user,
      request,
      batch,
    );
    const response = await this.postMessagesWithFallback(
      {
        systemText,
        messages: [{ role: "user", content: userText }],
        useStream: this.stream,
      },
      signal,
    );

    let data: ClaudeResponse = {};
    let content: string | undefined;
    if (this.stream) {
      content = await readSse(
        response,
        this.id,
        (event) => parseClaudeSseChunk(event, this.id),
        { ...options, signal, idleTimeoutMs: this.timeoutMs },
      );
    } else {
      data = (await parseJsonResponse(response, this.id)) as ClaudeResponse;
      content = data.content
        ?.filter(
          (block) => block.type === "text" && typeof block.text === "string",
        )
        .map((block) => block.text as string)
        .join("\n");
    }
    if (!content) {
      throw new TranslateError(
        "parse",
        "Claude response is missing text content.",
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
        { serviceId: this.id, retryable: false },
      );
    }

    const byId = parseYamlBatch(content);
    const texts: string[] = [];
    const errors: Array<TranslateError | undefined> = [];
    for (let index = 0; index < request.texts.length; index += 1) {
      const text = byId.get(index + 1);
      if (text === undefined) {
        texts.push("");
        errors.push(
          new TranslateError(
            "parse",
            `Translation response is missing id ${index + 1}.`,
            { serviceId: this.id, retryable: false },
          ),
        );
      } else {
        texts.push(text);
        errors.push(undefined);
      }
    }

    const hasInputTokens =
      data.usage?.input_tokens !== undefined ||
      data.usage?.cache_creation_input_tokens !== undefined ||
      data.usage?.cache_read_input_tokens !== undefined;

    return {
      texts,
      ...(errors.some(Boolean) ? { errors } : {}),
      ...(data.usage
        ? {
            usage: {
              inputTokens: hasInputTokens
                ? (data.usage.input_tokens ?? 0) +
                  (data.usage.cache_creation_input_tokens ?? 0) +
                  (data.usage.cache_read_input_tokens ?? 0)
                : undefined,
              outputTokens: data.usage.output_tokens,
            },
          }
        : {}),
    };
  }
}
