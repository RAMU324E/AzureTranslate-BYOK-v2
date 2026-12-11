import { ClaudeService } from "./claude";
import { CustomHttpService } from "./custom-http";
import { DeepLXService } from "./deeplx";
import { GeminiService } from "./gemini";
import { GoogleService } from "./google";
import { OpenAICompatibleService } from "./openai-compatible";
import { OpenAIResponsesService } from "./openai-responses";
import { MockService } from "./mock";
import { TranslateError, type TranslationService } from "./base";
import type { ServiceConfig } from "../../shared/types";
import { createPhase3Service, registerPhase3Services } from "./phase3";
import { createPresetService, getPreset } from "./presets";
export {
  getModels,
  serviceFields,
  type ServiceFieldDescriptor,
} from "./service-fields";
export { DEFAULT_PROMPTS } from "./prompts";
export { OPENAI_PROVIDER_PRESETS } from "./presets";

const services: TranslationService[] = [
  new OpenAICompatibleService(),
  new OpenAIResponsesService(),
  new ClaudeService(),
  new GoogleService(),
  new DeepLXService(),
  new CustomHttpService(),
  new MockService(),
];

const servicesById = new Map(services.map((service) => [service.id, service]));

/** Return a registered service by stable id. */
export function getService(id: string): TranslationService | undefined {
  return servicesById.get(id);
}

/** Return all registered translation service adapters. */
export function listServices(): readonly TranslationService[] {
  return [...services];
}

/** Add phase-3 adapters to the registry. Safe to call more than once. */
export function initTranslationServices(): void {
  registerPhase3Services((service) => {
    if (servicesById.has(service.id)) return;
    services.push(service);
    servicesById.set(service.id, service);
  });
}

/** Resolve a service adapter by id, creating a configured instance for custom profiles. */
export function getServiceAdapter(
  id: string,
  config?: ServiceConfig,
): TranslationService | undefined {
  return config ? createService(id, config) : getService(id);
}

/** Build an adapter from persisted settings while preserving its configured id and label. */
export function createService(
  id: string,
  config: ServiceConfig,
): TranslationService {
  const displayName = config.name?.trim() || undefined;
  const common = {
    id,
    name: displayName,
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
    model: config.model,
    prompt: config.prompt,
    maxBatchSize: config.maxBatchSize,
    maxBatchChars: config.maxBatchChars,
    rateLimit: config.rateLimit,
    headers: config.headers,
    timeoutMs: config.timeoutMs,
    promptSystem: config.promptSystem,
    promptUser: config.promptUser,
    stream: config.stream,
  };

  if (config.kind === "openai-compatible") {
    const preset = getPreset(id);
    if (preset) {
      return createPresetService(preset.id, {
        ...common,
        id,
        name: displayName,
        apiPath: config.apiPath,
        temperature: config.temperature,
        maxTokens: config.maxTokens,
        ignoreResRegexs: config.ignoreResRegexs,
        reasoningEffort: config.reasoningEffort,
      })!;
    }
    return new OpenAICompatibleService({
      ...common,
      apiPath: config.apiPath,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      ignoreResRegexs: config.ignoreResRegexs,
      reasoningEffort: config.reasoningEffort,
    });
  }

  if (config.kind === "openai-responses") {
    return new OpenAIResponsesService({
      ...common,
      apiPath: config.apiPath,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      ignoreResRegexs: config.ignoreResRegexs,
      reasoningEffort: config.reasoningEffort,
    });
  }

  if (config.kind === "claude") {
    return new ClaudeService({
      ...common,
      apiPath: config.apiPath,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      ignoreResRegexs: config.ignoreResRegexs,
      reasoningEffort: config.reasoningEffort,
    });
  }

  if (config.kind === "gemini") {
    return new GeminiService({
      ...common,
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      ignoreResRegexs: config.ignoreResRegexs,
      reasoningEffort: config.reasoningEffort,
    });
  }

  if (config.kind === "custom-http") {
    return new CustomHttpService({
      ...common,
      url: config.baseUrl,
      method: config.method,
      requestBodyTemplate: config.requestBodyTemplate,
      responseJsonPath: config.responseJsonPath,
    });
  }

  const phase3Service = createPhase3Service(id, config);
  if (phase3Service) return phase3Service;

  switch (config.kind) {
    case "google":
      return new GoogleService({
        id,
        maxBatchSize: config.maxBatchSize,
        maxBatchChars: config.maxBatchChars,
        rateLimit: config.rateLimit,
        timeoutMs: config.timeoutMs,
      });
    case "deeplx":
      return new DeepLXService(common);
    case "mock":
      return new MockService({
        id,
        maxBatchSize: config.maxBatchSize,
        maxBatchChars: config.maxBatchChars,
        rateLimit: config.rateLimit,
      });
    default:
      throw new TranslateError(
        "invalid_config",
        `Unknown translation service kind: ${String(config.kind)}.`,
        { serviceId: id, retryable: false },
      );
  }
}
