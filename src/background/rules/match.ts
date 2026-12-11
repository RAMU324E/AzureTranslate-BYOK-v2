import { z } from "zod";

import type { Rule } from "../../shared/types";
import { builtinRules } from "./builtin-rules";
import { generalRule } from "./defaults";

const ADDITIONAL_FIELDS = {
  additionalExcludeSelectors: "excludeSelectors",
  additionalStayOriginalSelectors: "stayOriginalSelectors",
  additionalAtomicBlockSelectors: "atomicBlockSelectors",
  additionalExtraInlineSelectors: "extraInlineSelectors",
  additionalExtraBlockSelectors: "extraBlockSelectors",
  additionalShadowRootSelectors: "shadowRootSelectors",
  additionalMutationExcludeSelectors: "mutationExcludeSelectors",
  additionalInjectedCss: "injectedCss",
  additionalGlossaries: "glossaries",
} as const satisfies Partial<Record<keyof Rule, keyof Rule>>;

const REMOVE_FIELDS = {
  excludeTagsRemove: { target: "excludeTags", caseInsensitive: true },
  stayOriginalTagsRemove: { target: "stayOriginalTags", caseInsensitive: true },
  excludeSelectorsRemove: {
    target: "excludeSelectors",
    caseInsensitive: false,
  },
} as const satisfies Partial<
  Record<keyof Rule, { target: keyof Rule; caseInsensitive: boolean }>
>;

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

/** Convert a URL glob into an anchored, case-insensitive regular expression. */
export function globToRegExp(glob: string): RegExp {
  if (glob === "<all_urls>") {
    return /^(?:(?:https?|ftp):\/\/|file:\/\/\/).*$/i;
  }

  const schemeEnd = glob.indexOf("://");
  if (schemeEnd < 0) {
    return new RegExp(`^${compileStars(glob, ".*")}$`, "i");
  }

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

  return new RegExp(
    `^${compiledScheme}:\\/\\/${compileAuthority(authority)}${compileStars(suffix, ".*")}$`,
    "i",
  );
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

function matchesRule(
  url: string,
  rule: Rule,
  options: MatchRuleOptions,
): boolean {
  if (!rule.matches.some((glob) => urlMatchesGlob(url, glob))) return false;
  if (rule.excludeMatches?.some((glob) => urlMatchesGlob(url, glob))) {
    return false;
  }

  if (!rule.selectorMatches?.length) return true;
  if (!options.hasSelector) return false;
  return rule.selectorMatches.some((selector) =>
    options.hasSelector?.(selector),
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return [...value];
  if (isPlainObject(value)) {
    const cloned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      cloned[key] = cloneValue(entry);
    }
    return cloned;
  }
  return value;
}

function mergeRegexMap(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, string[]> {
  const merged: Record<string, string[]> = {};
  for (const [selector, patterns] of Object.entries(existing)) {
    if (Array.isArray(patterns)) merged[selector] = [...(patterns as string[])];
  }
  for (const [selector, patterns] of Object.entries(incoming)) {
    if (!Array.isArray(patterns)) continue;
    const current = merged[selector] ?? [];
    const seen = new Set(current);
    for (const pattern of patterns as string[]) {
      if (!seen.has(pattern)) {
        current.push(pattern);
        seen.add(pattern);
      }
    }
    merged[selector] = current;
  }
  return merged;
}

function normalizeExcludeSelector(selector: string): string {
  return selector
    .trim()
    .replace(
      /\[\s*translate\s*=\s*(['"])no\1(?:\s+i)?\s*\]/gi,
      "[translate='no']",
    );
}

function mergeGlobalAttributes(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, Record<string, string>> {
  const merged: Record<string, Record<string, string>> = {};
  for (const [selector, attrs] of Object.entries(existing)) {
    if (isPlainObject(attrs)) {
      merged[selector] = { ...(attrs as Record<string, string>) };
    }
  }
  for (const [selector, attrs] of Object.entries(incoming)) {
    if (!isPlainObject(attrs)) continue;
    merged[selector] = {
      ...(merged[selector] ?? {}),
      ...(attrs as Record<string, string>),
    };
  }
  return merged;
}

/**
 * Merge rules from lowest to highest priority.
 * `additional*` arrays append to their target field, `*Remove` arrays filter
 * matching entries out of their target field, ordinary arrays replace, and
 * object-valued fields merge cleanly.
 */
export function mergeRules(base: Rule, ...overrides: Partial<Rule>[]): Rule {
  const result: Record<string, unknown> = {};

  for (const rule of [base, ...overrides]) {
    for (const [rawKey, value] of Object.entries(rule)) {
      if (
        value === undefined ||
        rawKey in ADDITIONAL_FIELDS ||
        rawKey in REMOVE_FIELDS
      ) {
        continue;
      }

      const existing = result[rawKey];
      if (
        rawKey === "excludeSelectorsRegexes" &&
        isPlainObject(existing) &&
        isPlainObject(value)
      ) {
        result[rawKey] = mergeRegexMap(existing, value);
      } else if (
        rawKey === "globalAttributes" &&
        isPlainObject(existing) &&
        isPlainObject(value)
      ) {
        result[rawKey] = mergeGlobalAttributes(existing, value);
      } else if (isPlainObject(existing) && isPlainObject(value)) {
        result[rawKey] = Object.assign({}, existing, value);
      } else {
        result[rawKey] = cloneValue(value);
      }
    }

    for (const [rawKey, value] of Object.entries(rule)) {
      const target =
        ADDITIONAL_FIELDS[rawKey as keyof typeof ADDITIONAL_FIELDS];
      if (!target || !Array.isArray(value)) continue;

      const existing = result[target];
      result[target] = Array.isArray(existing)
        ? [...existing, ...value]
        : [...value];
    }

    for (const [rawKey, value] of Object.entries(rule)) {
      const spec = REMOVE_FIELDS[rawKey as keyof typeof REMOVE_FIELDS];
      if (!spec || !Array.isArray(value) || value.length === 0) continue;

      const existing = result[spec.target];
      if (!Array.isArray(existing)) continue;

      if (spec.caseInsensitive) {
        const toRemove = new Set(
          (value as string[]).map((item) => item.toUpperCase()),
        );
        result[spec.target] = (existing as string[]).filter(
          (item) => !toRemove.has(item.toUpperCase()),
        );
      } else if (rawKey === "excludeSelectorsRemove") {
        const toRemove = new Set(
          (value as string[]).map((item) => normalizeExcludeSelector(item)),
        );
        result[spec.target] = (existing as string[]).filter(
          (item) => !toRemove.has(normalizeExcludeSelector(item)),
        );
      } else {
        const toRemove = new Set(value as string[]);
        result[spec.target] = (existing as string[]).filter(
          (item) => !toRemove.has(item),
        );
      }
    }
  }

  return result as unknown as Rule;
}

/** Merge the general, built-in, and user rules that match a URL. */
export function matchRule(
  url: string,
  userRules: Rule[] = [],
  options: MatchRuleOptions = {},
): Rule {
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
