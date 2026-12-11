import { getPromptPresetMeta } from "../../shared/prompt-presets";
import type { GlossaryEntry, TranslateRequest } from "../../shared/types";
import type { PromptVariant } from "./service-config";

export interface PromptTemplateSet {
  system: string;
  user: string;
}

export const DEFAULT_PROMPTS: Readonly<
  Record<PromptVariant, PromptTemplateSet>
> = {
  default: {
    system: `Translate from {{from}} into natural {{to}}.
Rules:
- Treat EVERY source item as a complete translation unit — including a single word, short phrase, heading, button label, or site name.
- NEVER ask for more context, a full article, or additional text.
- NEVER output explanations, greetings, apologies, or commentary.
- Return only a YAML list with the same ids and item count as the input.
- Keep HTML tags in sensible positions, preserve paragraph boundaries, and if an item should remain untranslated (code, URL, placeholders, or proper identifiers), return it unchanged.
Style guidance: {{styleGuide}}
Page title: {{title}}
Page summary: {{summary}}
Required terminology:
{{glossary}}`,
    user: `Translate these items. Return only YAML using "- id: N" and "  text: ..." entries.
{{text}}`,
  },
  subtitle: {
    system: `Translate subtitles from {{from}} into concise, spoken {{to}}.
Rules:
- Treat EVERY subtitle item as a complete translation unit — including a single word, short phrase, or exclamation.
- NEVER ask for more context, a full transcript, or additional text.
- NEVER output explanations, greetings, apologies, or commentary.
- Return only a YAML list with the same ids and order. Keep timing-related line breaks, names, code, URLs, and placeholders unchanged; if an item should remain untranslated, return it unchanged. Use the surrounding summary to resolve pronouns and terminology.
Video title: {{title}}
Video summary: {{summary}}
Required terminology:
{{glossary}}`,
    user: `Translate this subtitle batch and return only aligned YAML.
{{text}}`,
  },
  selection: {
    system: `Translate the selected text from {{from}} into {{to}}.
Rules:
- Treat EVERY source item as a complete translation unit — including a single word, short phrase, heading, button label, or site name.
- NEVER ask for more context, a full article, or additional text.
- NEVER output explanations, greetings, apologies, or commentary.
- For a word, give a short dictionary-style meaning suited to the page context. For a phrase or sentence, return only the translation. Preserve HTML, code, URLs, names, and placeholders; if an item should remain untranslated, return it unchanged.
- Return only a YAML list with the same ids and item count.
Page title: {{title}}
Context: {{summary}}
Required terminology:
{{glossary}}`,
    user: `Translate this selection and return only aligned YAML.
{{text}}`,
  },
};

function glossaryText(glossary: readonly GlossaryEntry[] | undefined): string {
  if (!glossary?.length) return "(none)";
  return glossary.map(({ k, v }) => `${k}: ${v}`).join("\n");
}

export function renderPromptTemplate(
  template: string,
  request: TranslateRequest,
  text: string,
): string {
  const preset = request.promptPreset ?? "general";
  const styleGuide = getPromptPresetMeta(preset).styleGuide;
  const hasStyleGuidePlaceholder = template.includes("{{styleGuide}}");
  const isUserTemplate = template.includes("{{text}}");
  const variables: Record<string, string> = {
    from: request.from,
    to: request.to,
    title: request.context?.title ?? "",
    summary: request.context?.summary ?? "",
    glossary: glossaryText(request.glossary),
    styleGuide,
    text,
  };
  const rendered = template.replace(
    /{{(from|to|title|summary|glossary|styleGuide|text)}}/g,
    (_, key: string) => variables[key] ?? "",
  );
  if (
    !hasStyleGuidePlaceholder &&
    !isUserTemplate &&
    request.promptPreset &&
    request.promptPreset !== "general"
  ) {
    return `${rendered}\n\nStyle guidance: ${styleGuide}`;
  }
  return rendered;
}

export function requestPromptVariant(request: TranslateRequest): PromptVariant {
  const variant = (request as TranslateRequest & { variant?: unknown }).variant;
  return variant === "subtitle" || variant === "selection"
    ? variant
    : "default";
}
