import browser from "webextension-polyfill";

import type { Rule } from "../../shared/types";
import { validateRule } from "./match";

export const REMOTE_RULES_ALARM = "imt:remote-rules";
export const REMOTE_RULES_STORAGE_KEY = "remoteRulesCache";
export const REMOTE_RULE_REFRESH_MINUTES = 24 * 60;

const CONFIG_STORAGE_KEY = "config";
const CACHE_VERSION = 1;
const MAX_RESPONSE_CHARS = 1_000_000;
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REMOTE_REGEX_LENGTH = 200;

/**
 * Match a repetition quantifier (`+`, `*`, `{m,}`, `{m,n}` with max >= 2, `{n}` with n >= 2)
 * starting at `index` in a regex source string, returning the index just past it or -1.
 */
function readRepetitionQuantifier(source: string, index: number): number {
  const ch = source[index];
  if (ch === "+" || ch === "*") {
    return source[index + 1] === "?" ? index + 2 : index + 1;
  }
  if (ch === "{") {
    const match = /^\{\s*(\d+)\s*(?:,\s*(\d*)\s*)?\}/.exec(source.slice(index));
    if (!match) return -1;
    const min = Number(match[1]);
    const hasComma = match[0].includes(",");
    const maxRaw = match[2];
    const repeatsMultiple = hasComma
      ? maxRaw === "" || Number(maxRaw) >= 2
      : min >= 2;
    if (!repeatsMultiple) return -1;
    const end = index + match[0].length;
    return source[end] === "?" ? end + 1 : end;
  }
  return -1;
}

/**
 * Detect nested repetition quantifiers or repeated alternations at arbitrary paren depth
 * (e.g. `(a+)+`, `((a+))+`, `((a|aa))+`, `(a{1,50})+`) as well as backreferences.
 */
function hasCatastrophicBacktrackingRisk(source: string): boolean {
  if (/\\[1-9]/.test(source)) return true;

  interface GroupState {
    hasQuantifier: boolean;
    hasAlternation: boolean;
  }

  const stack: GroupState[] = [{ hasQuantifier: false, hasAlternation: false }];
  let inCharClass = false;

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]!;
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (inCharClass) {
      if (ch === "]") inCharClass = false;
      continue;
    }
    if (ch === "[") {
      inCharClass = true;
      continue;
    }
    if (ch === "(") {
      stack.push({ hasQuantifier: false, hasAlternation: false });
      continue;
    }
    if (ch === "|") {
      const top = stack.at(-1);
      if (top) top.hasAlternation = true;
      continue;
    }
    if (ch === ")") {
      if (stack.length <= 1) continue;
      const closed = stack.pop()!;
      const parent = stack.at(-1)!;
      const quantEnd = readRepetitionQuantifier(source, i + 1);
      if (quantEnd > 0) {
        if (closed.hasQuantifier || closed.hasAlternation) {
          return true;
        }
        parent.hasQuantifier = true;
        i = quantEnd - 1;
      } else {
        if (closed.hasQuantifier) parent.hasQuantifier = true;
        if (closed.hasAlternation) parent.hasAlternation = true;
      }
      continue;
    }

    const quantEnd = readRepetitionQuantifier(source, i);
    if (quantEnd > 0) {
      const top = stack.at(-1);
      if (top) top.hasQuantifier = true;
      i = quantEnd - 1;
    }
  }

  return false;
}

function isSafeRemoteRegex(pattern: string): boolean {
  if (!pattern || pattern.length > MAX_REMOTE_REGEX_LENGTH) return false;
  try {
    const slashMatch = /^\/(.+)\/([dgimsuvy]*)$/.exec(pattern);
    const body = slashMatch ? slashMatch[1]! : pattern;
    if (hasCatastrophicBacktrackingRisk(body)) return false;
    if (slashMatch) {
      new RegExp(body, (slashMatch[2] ?? "").replace(/[gy]/g, ""));
    } else {
      new RegExp(body);
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizeRemoteRule(rule: Rule): Rule {
  const sanitized: Rule = { ...rule };
  delete sanitized.injectedCss;
  delete sanitized.additionalInjectedCss;

  if (sanitized.globalAttributes) {
    const safeAttrs: Record<string, Record<string, string>> = {};
    for (const [selector, attrs] of Object.entries(sanitized.globalAttributes)) {
      const filtered: Record<string, string> = {};
      for (const [name, value] of Object.entries(attrs)) {
        if (name.toLowerCase() === "style") continue;
        filtered[name] = value;
      }
      if (Object.keys(filtered).length > 0) {
        safeAttrs[selector] = filtered;
      }
    }
    if (Object.keys(safeAttrs).length > 0) {
      sanitized.globalAttributes = safeAttrs;
    } else {
      delete sanitized.globalAttributes;
    }
  }

  if (sanitized.excludeSelectorsRegexes) {
    const safeRegexes: Record<string, string[]> = {};
    for (const [selector, patterns] of Object.entries(
      sanitized.excludeSelectorsRegexes,
    )) {
      const kept = patterns.filter(isSafeRemoteRegex);
      if (kept.length > 0) safeRegexes[selector] = kept;
    }
    if (Object.keys(safeRegexes).length > 0) {
      sanitized.excludeSelectorsRegexes = safeRegexes;
    } else {
      delete sanitized.excludeSelectorsRegexes;
    }
  }

  return sanitized;
}

export interface RemoteRuleSubscription {
  url: string;
  enabled: boolean;
}

interface RemoteRuleCacheEntry {
  fetchedAt: number;
  rules: Rule[];
}

interface RemoteRuleCache {
  version: number;
  entries: Record<string, RemoteRuleCacheEntry>;
}

export interface RemoteRulesDependencies {
  fetch?: typeof fetch;
  now?: () => number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validRemoteUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    if (url.protocol === "https:") return true;
    if (
      url.protocol === "http:" &&
      (url.hostname === "localhost" ||
        url.hostname === "127.0.0.1" ||
        url.hostname === "[::1]")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** Read the optional frozen-schema extension without trusting stored data. */
export function parseRemoteRuleSubscriptions(
  config: unknown,
): RemoteRuleSubscription[] {
  if (!isRecord(config) || !Array.isArray(config.remoteRules)) return [];

  const seen = new Set<string>();
  return config.remoteRules.flatMap((value) => {
    if (
      !isRecord(value) ||
      !validRemoteUrl(value.url) ||
      typeof value.enabled !== "boolean" ||
      seen.has(value.url)
    ) {
      return [];
    }
    seen.add(value.url);
    return [{ url: value.url, enabled: value.enabled }];
  });
}

function parseCache(value: unknown): RemoteRuleCache {
  if (
    !isRecord(value) ||
    value.version !== CACHE_VERSION ||
    !isRecord(value.entries)
  ) {
    return { version: CACHE_VERSION, entries: {} };
  }

  const entries: Record<string, RemoteRuleCacheEntry> = {};
  for (const [url, entry] of Object.entries(value.entries)) {
    if (
      !validRemoteUrl(url) ||
      !isRecord(entry) ||
      typeof entry.fetchedAt !== "number" ||
      !Array.isArray(entry.rules)
    ) {
      continue;
    }
    const validRules = entry.rules
      .filter((rule) => validateRule(rule).ok)
      .map((rule) => sanitizeRemoteRule(rule as Rule));
    if (entry.rules.length > 0 && validRules.length === 0) {
      continue;
    }
    entries[url] = {
      fetchedAt: entry.fetchedAt,
      rules: validRules,
    };
  }
  return { version: CACHE_VERSION, entries };
}

/** Accept a plain rule array or a versioned feed object containing `rules`. */
export function parseRemoteRulePayload(value: unknown): Rule[] {
  const rules = Array.isArray(value)
    ? value
    : isRecord(value) && Array.isArray(value.rules)
      ? value.rules
      : undefined;
  if (!rules)
    throw new TypeError("Remote rule feed must contain a rules array.");

  const validRules: Rule[] = [];
  let invalidCount = 0;
  for (const rule of rules) {
    if (validateRule(rule).ok) {
      validRules.push(sanitizeRemoteRule(rule as Rule));
    } else {
      invalidCount += 1;
    }
  }
  if (rules.length > 0 && validRules.length === 0) {
    throw new TypeError("Remote rule feed contains an invalid rule.");
  }
  if (invalidCount > 0) {
    console.warn(
      `[imt] Skipped ${invalidCount} invalid rule(s) in remote rule feed.`,
    );
  }
  return validRules;
}

async function readBoundedResponseText(
  response: Response,
  maxChars: number,
  controller: AbortController,
): Promise<string> {
  const contentLengthHeader = response.headers?.get?.("content-length");
  if (contentLengthHeader) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxChars * 4) {
      controller.abort();
      throw new Error("Remote rule response exceeds 1 MB.");
    }
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let result = "";
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          result += decoder.decode(value, { stream: true });
          if (result.length > maxChars) {
            await reader.cancel().catch(() => undefined);
            controller.abort();
            throw new Error("Remote rule response exceeds 1 MB.");
          }
        }
      }
      result += decoder.decode();
      if (result.length > maxChars) {
        throw new Error("Remote rule response exceeds 1 MB.");
      }
      return result;
    } finally {
      reader.releaseLock();
    }
  }

  const text = await response.text();
  if (text.length > maxChars) {
    throw new Error("Remote rule response exceeds 1 MB.");
  }
  return text;
}

async function fetchRemoteRules(
  url: string,
  fetchImpl: typeof fetch,
): Promise<Rule[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      cache: "no-store",
      credentials: "omit",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(
        `Remote rule request failed with HTTP ${response.status}.`,
      );
    }
    const text = await readBoundedResponseText(
      response,
      MAX_RESPONSE_CHARS,
      controller,
    );
    return parseRemoteRulePayload(JSON.parse(text) as unknown);
  } finally {
    clearTimeout(timeout);
  }
}

async function loadState(): Promise<{
  subscriptions: RemoteRuleSubscription[];
  cache: RemoteRuleCache;
}> {
  const stored = await browser.storage.local.get([
    CONFIG_STORAGE_KEY,
    REMOTE_RULES_STORAGE_KEY,
  ]);
  return {
    subscriptions: parseRemoteRuleSubscriptions(stored[CONFIG_STORAGE_KEY]),
    cache: parseCache(stored[REMOTE_RULES_STORAGE_KEY]),
  };
}

/** Refresh stale enabled feeds atomically per URL and return cached rules in config order. */
async function runRefreshRemoteRules(
  force = false,
  dependencies: RemoteRulesDependencies = {},
): Promise<Rule[]> {
  const fetchImpl = dependencies.fetch ?? fetch;
  const now = dependencies.now?.() ?? Date.now();
  const { subscriptions, cache } = await loadState();
  const enabled = subscriptions.filter((subscription) => subscription.enabled);
  const configuredUrls = new Set(subscriptions.map(({ url }) => url));
  let changed = false;

  for (const cachedUrl of Object.keys(cache.entries)) {
    if (!configuredUrls.has(cachedUrl)) {
      delete cache.entries[cachedUrl];
      changed = true;
    }
  }

  await Promise.all(
    enabled.map(async ({ url }) => {
      const cached = cache.entries[url];
      const isFresh =
        cached !== undefined &&
        now - cached.fetchedAt < REMOTE_RULE_REFRESH_MINUTES * 60_000;
      if (!force && isFresh) return;

      try {
        cache.entries[url] = {
          fetchedAt: now,
          rules: await fetchRemoteRules(url, fetchImpl),
        };
        changed = true;
      } catch (error) {
        console.warn(`[imt] Could not refresh remote rules from ${url}`, error);
      }
    }),
  );

  if (changed) {
    await browser.storage.local.set({ [REMOTE_RULES_STORAGE_KEY]: cache });
  }
  return enabled.flatMap(({ url }) => cache.entries[url]?.rules ?? []);
}

let refreshInFlight: Promise<Rule[]> | undefined;

/** Coalesce concurrent rule requests into one storage read and network refresh. */
export function refreshRemoteRules(
  force = false,
  dependencies: RemoteRulesDependencies = {},
): Promise<Rule[]> {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = runRefreshRemoteRules(force, dependencies).finally(() => {
    refreshInFlight = undefined;
  });
  return refreshInFlight;
}

/** Load remote rules, refreshing only feeds older than 24 hours. */
export function getRemoteRules(
  dependencies: RemoteRulesDependencies = {},
): Promise<Rule[]> {
  return refreshRemoteRules(false, dependencies);
}

/** Register the alarm and lifecycle hooks used by the background worker. */
export function registerRemoteRules(
  dependencies: RemoteRulesDependencies = {},
): () => void {
  const refresh = (force = false): void => {
    void refreshRemoteRules(force, dependencies).catch((error: unknown) => {
      console.warn("[imt] Remote rule refresh failed", error);
    });
  };
  const onAlarm = (alarm: browser.Alarms.Alarm): void => {
    if (alarm.name === REMOTE_RULES_ALARM) refresh(true);
  };
  const onInstalled = (): void => refresh();
  const onStartup = (): void => refresh();
  const onStorageChange = (
    changes: Record<string, browser.Storage.StorageChange>,
    areaName: string,
  ): void => {
    const change = changes[CONFIG_STORAGE_KEY];
    if (areaName !== "local" || !change) return;
    const previous = parseRemoteRuleSubscriptions(change.oldValue);
    const next = parseRemoteRuleSubscriptions(change.newValue);
    if (JSON.stringify(previous) !== JSON.stringify(next)) refresh(true);
  };

  browser.alarms.onAlarm.addListener(onAlarm);
  browser.runtime.onInstalled.addListener(onInstalled);
  browser.runtime.onStartup.addListener(onStartup);
  browser.storage.onChanged.addListener(onStorageChange);

  const createDailyAlarm = (): void => {
    void browser.alarms.create(REMOTE_RULES_ALARM, {
      delayInMinutes: 1,
      periodInMinutes: REMOTE_RULE_REFRESH_MINUTES,
    });
  };
  if (typeof browser.alarms.get === "function") {
    void browser.alarms
      .get(REMOTE_RULES_ALARM)
      .then((existing) => {
        if (!existing) createDailyAlarm();
      })
      .catch(() => {
        createDailyAlarm();
      });
  } else {
    createDailyAlarm();
  }
  refresh();

  return () => {
    browser.alarms.onAlarm.removeListener(onAlarm);
    browser.runtime.onInstalled.removeListener(onInstalled);
    browser.runtime.onStartup.removeListener(onStartup);
    browser.storage.onChanged.removeListener(onStorageChange);
  };
}
