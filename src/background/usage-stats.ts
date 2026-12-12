import browser from "webextension-polyfill";

import type {
  DailyUsageStats,
  UsageBucket,
  UsageScene,
  UsageStatsMap,
} from "../shared/j-types";

export type {
  DailyUsageStats,
  UsageBucket,
  UsageScene,
  UsageStatsMap,
} from "../shared/j-types";

export const USAGE_STATS_STORAGE_KEY = "byokUsageStatsV1";
export const USAGE_RETENTION_DAYS = 30;
export const USAGE_FLUSH_DELAY_MS = 800;

export const USAGE_SCENES: readonly UsageScene[] = [
  "web",
  "manga",
  "subtitle",
  "pdf",
  "epub",
  "assistant",
] as const;

const VALID_SCENES = new Set<string>(USAGE_SCENES);
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const FORBIDDEN_RECORD_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const hasOwn = Object.prototype.hasOwnProperty;

function isSafeRecordKey(key: string): boolean {
  return (
    Boolean(key) &&
    !FORBIDDEN_RECORD_KEYS.has(key) &&
    !(key in Object.prototype)
  );
}

export interface RecordUsageInput {
  serviceId: string;
  scene?: UsageScene;
  inputTokens?: number;
  cachedTokens?: number;
  outputTokens?: number;
  requests?: number;
  date?: Date;
}

export interface RecordLocalCacheHitInput {
  serviceId: string;
  scene?: UsageScene;
  count?: number;
  date?: Date;
}

export interface UsageRangeSummary {
  days: number;
  total: UsageBucket;
  totalTokens: number;
  /** Prompt cache hit rate clamped to [0, 1]. */
  promptCacheHitRate: number;
  /** Prompt cache hit percentage clamped to [0, 100] with one decimal place. */
  promptCacheHitPercent: number;
  byService: Record<string, UsageBucket>;
  byScene: Partial<Record<UsageScene, UsageBucket>>;
  daily: Array<{ date: string; total: UsageBucket }>;
}

type StorageLocalLike = {
  get?: (keys?: string | string[]) => Promise<Record<string, unknown>>;
  set?: (items: Record<string, unknown>) => Promise<void>;
  remove?: (keys: string | string[]) => Promise<void>;
};

function getStorageLocal(): StorageLocalLike | undefined {
  return (browser as unknown as { storage?: { local?: StorageLocalLike } })
    ?.storage?.local;
}

function nonNegInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value);
}

export function createEmptyBucket(): UsageBucket {
  return {
    requests: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    localCacheHits: 0,
  };
}

function sanitizeBucket(raw: unknown): UsageBucket {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return createEmptyBucket();
  }
  const obj = raw as Partial<UsageBucket>;
  const inputTokens = nonNegInt(obj.inputTokens);
  const rawCached = nonNegInt(obj.cachedTokens);
  const cachedTokens = inputTokens > 0 ? Math.min(rawCached, inputTokens) : 0;
  return {
    requests: nonNegInt(obj.requests),
    inputTokens,
    cachedTokens,
    outputTokens: nonNegInt(obj.outputTokens),
    localCacheHits: nonNegInt(obj.localCacheHits),
  };
}

function addIntoBucket(target: UsageBucket, delta: UsageBucket): void {
  target.requests += delta.requests;
  target.inputTokens += delta.inputTokens;
  target.cachedTokens += delta.cachedTokens;
  if (target.cachedTokens > target.inputTokens) {
    target.cachedTokens = target.inputTokens;
  }
  target.outputTokens += delta.outputTokens;
  target.localCacheHits += delta.localCacheHits;
}

function cloneBucket(bucket: UsageBucket): UsageBucket {
  return {
    requests: bucket.requests,
    inputTokens: bucket.inputTokens,
    cachedTokens: bucket.cachedTokens,
    outputTokens: bucket.outputTokens,
    localCacheHits: bucket.localCacheHits,
  };
}

function createEmptyDay(): DailyUsageStats {
  return {
    total: createEmptyBucket(),
    byService: {},
    byScene: {},
  };
}

function cloneDay(day: DailyUsageStats): DailyUsageStats {
  const byService: Record<string, UsageBucket> = {};
  for (const [serviceId, bucket] of Object.entries(day.byService)) {
    if (!isSafeRecordKey(serviceId)) continue;
    byService[serviceId] = cloneBucket(bucket);
  }
  const byScene: Partial<Record<UsageScene, UsageBucket>> = {};
  for (const [scene, bucket] of Object.entries(day.byScene)) {
    if (bucket && VALID_SCENES.has(scene)) {
      byScene[scene as UsageScene] = cloneBucket(bucket);
    }
  }
  return {
    total: cloneBucket(day.total),
    byService,
    byScene,
  };
}

function cloneStatsMap(stats: UsageStatsMap): UsageStatsMap {
  const copy: UsageStatsMap = {};
  for (const [dateKey, day] of Object.entries(stats)) {
    copy[dateKey] = cloneDay(day);
  }
  return copy;
}

function sanitizeStatsMap(raw: unknown): UsageStatsMap {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return {};
  }
  const result: UsageStatsMap = {};
  for (const [dateKey, rawDay] of Object.entries(
    raw as Record<string, unknown>,
  )) {
    if (
      !DATE_KEY_RE.test(dateKey) ||
      typeof rawDay !== "object" ||
      !rawDay ||
      Array.isArray(rawDay)
    ) {
      continue;
    }
    const dayObj = rawDay as Partial<DailyUsageStats>;
    const byService: Record<string, UsageBucket> = {};
    if (
      dayObj.byService &&
      typeof dayObj.byService === "object" &&
      !Array.isArray(dayObj.byService)
    ) {
      for (const [serviceId, bucket] of Object.entries(dayObj.byService)) {
        if (!isSafeRecordKey(serviceId)) continue;
        byService[serviceId] = sanitizeBucket(bucket);
      }
    }
    const byScene: Partial<Record<UsageScene, UsageBucket>> = {};
    if (
      dayObj.byScene &&
      typeof dayObj.byScene === "object" &&
      !Array.isArray(dayObj.byScene)
    ) {
      for (const [scene, bucket] of Object.entries(dayObj.byScene)) {
        if (!VALID_SCENES.has(scene)) continue;
        byScene[scene as UsageScene] = sanitizeBucket(bucket);
      }
    }
    result[dateKey] = {
      total: sanitizeBucket(dayObj.total),
      byService,
      byScene,
    };
  }
  return result;
}

/** Format a local calendar date as YYYY-MM-DD. */
export function localDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function shiftLocalDays(base: Date, deltaDays: number): Date {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + deltaDays,
  );
}

function pruneOldDaysInPlace(
  stats: UsageStatsMap,
  now: Date = new Date(),
): boolean {
  const cutoff = localDateKey(shiftLocalDays(now, -(USAGE_RETENTION_DAYS - 1)));
  let pruned = false;
  for (const dateKey of Object.keys(stats)) {
    if (!DATE_KEY_RE.test(dateKey) || dateKey < cutoff) {
      delete stats[dateKey];
      pruned = true;
    }
  }
  return pruned;
}

/** Compute Prompt Cache hit rate clamped to [0, 1]. */
export function computePromptCacheHitRate(
  cachedTokens: number,
  inputTokens: number,
): number {
  const input = nonNegInt(inputTokens);
  if (input <= 0) return 0;
  const cached = nonNegInt(cachedTokens);
  return Math.min(1, Math.max(0, cached / Math.max(1, input)));
}

let cache: UsageStatsMap | null = null;
let loadPromise: Promise<UsageStatsMap> | null = null;
let pendingOps: Array<(map: UsageStatsMap) => void> = [];
let dirty = false;
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let clearGeneration = 0;
let writeChain: Promise<void> = Promise.resolve();

function applyMutation(op: (map: UsageStatsMap) => void): void {
  if (cache !== null) {
    op(cache);
    dirty = true;
  } else {
    pendingOps.push(op);
    void ensureLoaded();
  }
  scheduleFlush();
}

function scheduleFlush(): void {
  if (flushTimer !== undefined) return;
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    void flushUsageStats();
  }, USAGE_FLUSH_DELAY_MS);
}

function ensureLoaded(): Promise<UsageStatsMap> {
  if (cache !== null) return Promise.resolve(cache);
  if (loadPromise) return loadPromise;

  const gen = clearGeneration;
  const storage = getStorageLocal();
  const load = (async (): Promise<UsageStatsMap> => {
    let loaded: UsageStatsMap = {};
    if (storage?.get) {
      try {
        const stored = await storage.get(USAGE_STATS_STORAGE_KEY);
        loaded = sanitizeStatsMap(stored?.[USAGE_STATS_STORAGE_KEY]);
      } catch {
        loaded = {};
      }
    }
    if (gen !== clearGeneration) {
      return cache ?? {};
    }
    const ops = pendingOps;
    pendingOps = [];
    for (const op of ops) {
      op(loaded);
      dirty = true;
    }
    if (pruneOldDaysInPlace(loaded)) {
      dirty = true;
    }
    cache = loaded;
    loadPromise = null;
    return cache;
  })();

  loadPromise = load;
  return load;
}

function normalizeServiceId(serviceId: string): string {
  const trimmed = serviceId.trim();
  return isSafeRecordKey(trimmed) ? trimmed : "unknown";
}

function normalizeScene(scene?: UsageScene): UsageScene {
  return scene && VALID_SCENES.has(scene) ? scene : "web";
}

function ensureDay(map: UsageStatsMap, dateKey: string): DailyUsageStats {
  let day = hasOwn.call(map, dateKey) ? map[dateKey] : undefined;
  if (!day) {
    day = createEmptyDay();
    map[dateKey] = day;
  }
  return day;
}

/** Record an AI/translation request and its token usage (coalesced write). */
export function recordUsage(input: RecordUsageInput): void {
  const serviceId = normalizeServiceId(input.serviceId);
  const scene = normalizeScene(input.scene);
  const requests =
    input.requests === undefined ? 1 : nonNegInt(input.requests);
  const rawInput = nonNegInt(input.inputTokens);
  const rawCached = nonNegInt(input.cachedTokens);
  const inputTokens = Math.max(rawInput, rawCached);
  const cachedTokens = Math.min(rawCached, inputTokens);
  const outputTokens = nonNegInt(input.outputTokens);

  if (
    requests === 0 &&
    inputTokens === 0 &&
    cachedTokens === 0 &&
    outputTokens === 0
  ) {
    return;
  }

  const dateKey = localDateKey(input.date ?? new Date());
  const delta: UsageBucket = {
    requests,
    inputTokens,
    cachedTokens,
    outputTokens,
    localCacheHits: 0,
  };

  applyMutation((map) => {
    const day = ensureDay(map, dateKey);
    addIntoBucket(day.total, delta);
    if (!hasOwn.call(day.byService, serviceId)) {
      day.byService[serviceId] = createEmptyBucket();
    }
    addIntoBucket(day.byService[serviceId]!, delta);
    if (!hasOwn.call(day.byScene, scene)) {
      day.byScene[scene] = createEmptyBucket();
    }
    addIntoBucket(day.byScene[scene]!, delta);
  });
}

/** Record local translation cache hits (coalesced write). */
export function recordLocalCacheHit(input: RecordLocalCacheHitInput): void {
  const count = input.count === undefined ? 1 : nonNegInt(input.count);
  if (count <= 0) return;

  const serviceId = normalizeServiceId(input.serviceId);
  const scene = normalizeScene(input.scene);
  const dateKey = localDateKey(input.date ?? new Date());
  const delta: UsageBucket = {
    requests: 0,
    inputTokens: 0,
    cachedTokens: 0,
    outputTokens: 0,
    localCacheHits: count,
  };

  applyMutation((map) => {
    const day = ensureDay(map, dateKey);
    addIntoBucket(day.total, delta);
    if (!hasOwn.call(day.byService, serviceId)) {
      day.byService[serviceId] = createEmptyBucket();
    }
    addIntoBucket(day.byService[serviceId]!, delta);
    if (!hasOwn.call(day.byScene, scene)) {
      day.byScene[scene] = createEmptyBucket();
    }
    addIntoBucket(day.byScene[scene]!, delta);
  });
}

/** Flush any coalesced usage mutations to browser.storage.local immediately. */
export function flushUsageStats(): Promise<void> {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  const gen = clearGeneration;
  const next = writeChain.then(async () => {
    if (gen !== clearGeneration) return;
    if (!dirty && pendingOps.length === 0) return;
    const map = await ensureLoaded();
    if (gen !== clearGeneration || !dirty) return;
    pruneOldDaysInPlace(map);
    const snapshot = cloneStatsMap(map);
    dirty = false;
    const storage = getStorageLocal();
    if (!storage?.set) return;
    try {
      await storage.set({ [USAGE_STATS_STORAGE_KEY]: snapshot });
    } catch {
      if (gen === clearGeneration) dirty = true;
    }
  });
  writeChain = next.catch(() => undefined);
  return next;
}

/** Read the rolling 30-day usage map (including unflushed in-memory updates). */
export async function getUsageStats(): Promise<UsageStatsMap> {
  const map = await ensureLoaded();
  if (pruneOldDaysInPlace(map)) {
    dirty = true;
    scheduleFlush();
  }
  return cloneStatsMap(map);
}

/** Clear all persisted and in-memory usage statistics. */
export function clearUsageStats(): Promise<void> {
  clearGeneration += 1;
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  pendingOps = [];
  cache = {};
  dirty = false;
  loadPromise = null;

  const gen = clearGeneration;
  const next = writeChain.then(async () => {
    if (gen !== clearGeneration) return;
    const storage = getStorageLocal();
    if (!storage) return;
    try {
      if (typeof storage.remove === "function") {
        await storage.remove(USAGE_STATS_STORAGE_KEY);
      } else if (typeof storage.set === "function") {
        await storage.set({ [USAGE_STATS_STORAGE_KEY]: {} });
      }
    } catch {
      // Ignore storage errors in restricted environments.
    }
  });
  writeChain = next.catch(() => undefined);
  return next;
}

/** Summarize rolling usage stats over the most recent `days` local calendar days. */
export function summarizeUsageRange(
  stats: UsageStatsMap,
  days: number,
  now: Date = new Date(),
): UsageRangeSummary {
  const clampedDays = Math.max(
    1,
    Math.min(USAGE_RETENTION_DAYS, Math.floor(Number.isFinite(days) ? days : 1)),
  );
  const total = createEmptyBucket();
  const byService: Record<string, UsageBucket> = {};
  const byScene: Partial<Record<UsageScene, UsageBucket>> = {};
  const daily: Array<{ date: string; total: UsageBucket }> = [];

  for (let offset = clampedDays - 1; offset >= 0; offset -= 1) {
    const dateKey = localDateKey(shiftLocalDays(now, -offset));
    const entry = hasOwn.call(stats, dateKey) ? stats[dateKey] : undefined;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      daily.push({ date: dateKey, total: createEmptyBucket() });
      continue;
    }
    const dayTotal = sanitizeBucket(entry.total);
    addIntoBucket(total, dayTotal);
    daily.push({ date: dateKey, total: dayTotal });

    if (
      entry.byService &&
      typeof entry.byService === "object" &&
      !Array.isArray(entry.byService)
    ) {
      for (const [serviceId, bucket] of Object.entries(entry.byService)) {
        if (!isSafeRecordKey(serviceId)) continue;
        if (!hasOwn.call(byService, serviceId)) {
          byService[serviceId] = createEmptyBucket();
        }
        addIntoBucket(byService[serviceId]!, sanitizeBucket(bucket));
      }
    }
    if (
      entry.byScene &&
      typeof entry.byScene === "object" &&
      !Array.isArray(entry.byScene)
    ) {
      for (const [scene, bucket] of Object.entries(entry.byScene)) {
        if (!bucket || !VALID_SCENES.has(scene)) continue;
        const typedScene = scene as UsageScene;
        if (!hasOwn.call(byScene, typedScene)) {
          byScene[typedScene] = createEmptyBucket();
        }
        addIntoBucket(byScene[typedScene]!, sanitizeBucket(bucket));
      }
    }
  }

  const promptCacheHitRate = computePromptCacheHitRate(
    total.cachedTokens,
    total.inputTokens,
  );
  const promptCacheHitPercent = Math.round(promptCacheHitRate * 1000) / 10;

  return {
    days: clampedDays,
    total,
    totalTokens: total.inputTokens + total.outputTokens,
    promptCacheHitRate,
    promptCacheHitPercent,
    byService,
    byScene,
    daily,
  };
}

/** Reset in-memory state without touching storage (for unit tests simulating SW restart). */
export function _resetUsageStatsMemoryForTests(): void {
  clearGeneration += 1;
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  cache = null;
  loadPromise = null;
  pendingOps = [];
  dirty = false;
  writeChain = Promise.resolve();
}
