import { z } from "zod";

import type { Rule } from "../../shared/types";
import { builtinRules } from "./builtin-rules";
import { generalRule } from "./defaults";
import {
  applySelectorCandidates,
  hasSelectorCandidates,
  mergeRules,
  type RuleWithSelectorCandidates,
} from "./merge";

export {
  applySelectorCandidates,
  hasSelectorCandidates,
  mergeRules,
  type RuleWithSelectorCandidates,
};
export { isBlockedSiteUrl } from "../../shared/blocked-sites";

const SAFE_GLOBAL_ATTRIBUTES = new Set([
  "class",
  "translate",
  "style",
  "label",
  "dir",
  "lang",
]);

const safeGlobalAttributeNameSchema = z
  .string()
  .refine(
    (name) => SAFE_GLOBAL_ATTRIBUTES.has(name.toLowerCase()),
    "Unsupported globalAttributes attribute name",
  );

const stringArray = z.array(z.string());
const glossarySchema = z.object({
  k: z.string(),
  v: z.string(),
  domain: z.string().optional(),
});

// Importing the shared configuration module initializes a browser-only
// polyfill, so the editor-facing validator keeps an equivalent local schema.
const ruleValidationSchema: z.ZodType<Rule> = z.strictObject({
  id: z.string().optional(),
  matches: stringArray.min(1),
  excludeMatches: stringArray.optional(),
  selectorMatches: stringArray.optional(),
  selectors: stringArray.optional(),
  excludeSelectors: stringArray.optional(),
  additionalExcludeSelectors: stringArray.optional(),
  stayOriginalSelectors: stringArray.optional(),
  additionalStayOriginalSelectors: stringArray.optional(),
  atomicBlockSelectors: stringArray.optional(),
  additionalAtomicBlockSelectors: stringArray.optional(),
  extraInlineSelectors: stringArray.optional(),
  additionalExtraInlineSelectors: stringArray.optional(),
  extraBlockSelectors: stringArray.optional(),
  additionalExtraBlockSelectors: stringArray.optional(),
  shadowRootSelectors: stringArray.optional(),
  additionalShadowRootSelectors: stringArray.optional(),
  mutationExcludeSelectors: stringArray.optional(),
  additionalMutationExcludeSelectors: stringArray.optional(),
  injectedCss: stringArray.optional(),
  additionalInjectedCss: stringArray.optional(),
  excludeTags: stringArray.optional(),
  excludeTagsRemove: stringArray.optional(),
  stayOriginalTags: stringArray.optional(),
  stayOriginalTagsRemove: stringArray.optional(),
  excludeSelectorsRemove: stringArray.optional(),
  excludeSelectorsRegexes: z.record(z.string(), stringArray).optional(),
  globalAttributes: z
    .record(z.string(), z.record(safeGlobalAttributeNameSchema, z.string()))
    .optional(),
  urlChangeDelay: z.number().int().nonnegative().optional(),
  inlineTags: stringArray.optional(),
  allBlockTags: stringArray.optional(),
  isTranslateTitle: z.boolean().optional(),
  paragraphMinTextCount: z.number().int().nonnegative().optional(),
  blockMinTextCount: z.number().int().nonnegative().optional(),
  lineBreakMaxTextCount: z.number().int().nonnegative().optional(),
  targetWrapperTag: z.string().optional(),
  wrapperPrefix: z.string().optional(),
  wrapperSuffix: z.string().optional(),
  sameLangCheck: z.boolean().optional(),
  enableRichTranslate: z.boolean().optional(),
  glossaries: z.array(glossarySchema).optional(),
  additionalGlossaries: z.array(glossarySchema).optional(),
  translationMode: z.enum(["dual", "translation"]).optional(),
  theme: z.string().optional(),
  service: z.string().optional(),
  autoTranslate: z.boolean().optional(),
  mainFrameMinTextCount: z.number().int().nonnegative().optional(),
  likePreSelectors: stringArray.optional(),
  isTransformPreTagNewLine: z.boolean().optional(),
  advanceTransformPreTagNewLine: z.boolean().optional(),
});

export interface MatchRuleOptions {
  hasSelector?: (selector: string) => boolean;
  remoteRules?: readonly Rule[];
  /** Global display defaults, merged below every URL-scoped rule. */
  baseOverrides?: Partial<Rule>;
}

export interface RuleValidationResult {
  ok: boolean;
  errors: string[];
}

function escapeRegExp(value: string): string {
  return value.replace(/[\\^$+?.()|[\]{}]/g, "\\$&");
}

function compileStars(value: string, replacement: string): string {
  return value.split("*").map(escapeRegExp).join(replacement);
}

function compileAuthority(authority: string): string {
  const bracketEnd = authority.indexOf("]");
  const hasPort =
    bracketEnd >= 0
      ? authority.slice(bracketEnd + 1).startsWith(":")
      : authority.includes(":");

  const compiled = authority.startsWith("*.")
    ? `(?:[^./:?#]+\\.)*${compileStars(authority.slice(2), "[^/:?#]*")}`
    : compileStars(authority, "[^/:?#]*");

  return hasPort ? compiled : `${compiled}(?::\\d+)?`;
}

const MAX_GLOB_CACHE_SIZE = 2048;
const globRegExpCache = new Map<string, RegExp>();

/** Convert a URL glob into an anchored, case-insensitive regular expression. */
export function globToRegExp(glob: string): RegExp {
  const cached = globRegExpCache.get(glob);
  if (cached) return cached;

  let compiled: RegExp;
  if (glob === "<all_urls>") {
    compiled = /^(?:(?:https?|ftp):\/\/|file:\/\/\/).*$/i;
  } else {
    const schemeEnd = glob.indexOf("://");
    if (schemeEnd < 0) {
      compiled = new RegExp(`^${compileStars(glob, ".*")}$`, "i");
    } else {
      const scheme = glob.slice(0, schemeEnd);
      const remainder = glob.slice(schemeEnd + 3);
      const suffixStart = remainder.search(/[/?#]/);
      const authority =
        suffixStart < 0 ? remainder : remainder.slice(0, suffixStart);
      const suffix = suffixStart < 0 ? "" : remainder.slice(suffixStart);
      const compiledScheme =
        scheme === "*"
          ? "[a-z][a-z\\d+.-]*"
          : compileStars(scheme, "[a-z][a-z\\d+.-]*");
      const compiledSuffix =
        suffix === "" ? "\\/?" : compileStars(suffix, ".*");

      compiled = new RegExp(
        `^${compiledScheme}:\\/\\/${compileAuthority(authority)}${compiledSuffix}$`,
        "i",
      );
    }
  }

  if (globRegExpCache.size >= MAX_GLOB_CACHE_SIZE) {
    const oldestKey = globRegExpCache.keys().next().value;
    if (oldestKey !== undefined) globRegExpCache.delete(oldestKey);
  }
  globRegExpCache.set(glob, compiled);
  return compiled;
}

function urlMatchesGlob(url: string, glob: string): boolean {
  let candidate = url;
  try {
    candidate = new URL(url).href;
  } catch {
    // Invalid URLs cannot be normalized, but matching the input is harmless.
  }
  return globToRegExp(glob).test(candidate);
}

function matchesUrlOnly(url: string, rule: Rule): boolean {
  if (!rule.matches.some((glob) => urlMatchesGlob(url, glob))) return false;
  if (rule.excludeMatches?.some((glob) => urlMatchesGlob(url, glob))) {
    return false;
  }
  return true;
}

function matchesRule(
  url: string,
  rule: Rule,
  options: MatchRuleOptions,
): boolean {
  if (!matchesUrlOnly(url, rule)) return false;

  if (!rule.selectorMatches?.length) return true;
  if (!options.hasSelector) return false;
  return rule.selectorMatches.some((selector) =>
    options.hasSelector?.(selector),
  );
}

/** Merge the general, built-in, and user rules that match a URL. */
export function matchRule(
  url: string,
  userRules: Rule[] = [],
  options: MatchRuleOptions = {},
): Rule {
  if (options.hasSelector) {
    const matchingBuiltins = builtinRules.filter((rule) =>
      matchesRule(url, rule, options),
    );
    const matchingRemoteRules = (options.remoteRules ?? []).filter((rule) =>
      matchesRule(url, rule, options),
    );
    const matchingUserRules = userRules.filter((rule) =>
      matchesRule(url, rule, options),
    );

    return mergeRules(
      generalRule,
      options.baseOverrides ?? {},
      ...matchingBuiltins,
      ...matchingRemoteRules,
      ...matchingUserRules,
    );
  }

  const urlOrderedRules = [
    ...builtinRules,
    ...(options.remoteRules ?? []),
    ...userRules,
  ].filter((rule) => matchesUrlOnly(url, rule));
  const immediateMatches = urlOrderedRules.filter(
    (rule) => !rule.selectorMatches?.length,
  );
  const base = mergeRules(generalRule, options.baseOverrides ?? {});
  const merged = mergeRules(base, ...immediateMatches);

  if (immediateMatches.length < urlOrderedRules.length) {
    (merged as RuleWithSelectorCandidates).__selectorPlan = {
      base,
      orderedRules: urlOrderedRules,
    };
  }

  return merged;
}

/** Match rules in a content-script document, including selector-gated rules. */
export function matchRuleInPage(
  url: string,
  rules: Rule[],
  document: Document,
): Rule {
  return matchRule(url, rules, {
    hasSelector(selector) {
      try {
        return document.querySelector(selector) !== null;
      } catch {
        return false;
      }
    },
  });
}

/** Validate a parsed value or JSON string for the user rule editor. */
export function validateRule(json: unknown): RuleValidationResult {
  let candidate = json;
  if (typeof json === "string") {
    try {
      candidate = JSON.parse(json) as unknown;
    } catch (error) {
      return {
        ok: false,
        errors: [error instanceof Error ? error.message : "Invalid JSON"],
      };
    }
  }

  const result = ruleValidationSchema.safeParse(candidate);
  if (result.success) return { ok: true, errors: [] };

  return {
    ok: false,
    errors: result.error.issues.map((issue) => {
      const path = issue.path.length ? issue.path.join(".") : "rule";
      return `${path}: ${issue.message}`;
    }),
  };
}
