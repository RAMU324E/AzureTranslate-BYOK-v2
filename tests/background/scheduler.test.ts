import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { TranslationCache } from "../../src/background/cache";
import {
  TranslationScheduler,
  type TranslateParagraphsRequest,
} from "../../src/background/scheduler";
import {
  TranslateError,
  type ServiceTranslateResult,
  type TranslationService,
} from "../../src/background/services/base";
import type { TranslateRequest } from "../../src/shared/types";

class FakeService implements TranslationService {
  readonly name: string;
  readonly placeholder = { open: "{", close: "}" };
  readonly calls: string[][] = [];
  active = 0;
  maximumActive = 0;
  supportsPair?: TranslationService["supportsPair"];

  constructor(
    readonly id: string,
    readonly maxBatchSize: number,
    readonly maxBatchChars: number,
    readonly rateLimit: { rps: number; concurrency: number },
    private readonly implementation: (
      request: TranslateRequest,
      signal: AbortSignal,
    ) => Promise<ServiceTranslateResult>,
  ) {
    this.name = id;
  }

  async translate(
    request: TranslateRequest,
    signal: AbortSignal,
  ): Promise<ServiceTranslateResult> {
    this.calls.push([...request.texts]);
    this.active += 1;
    this.maximumActive = Math.max(this.maximumActive, this.active);
    try {
      return await this.implementation(request, signal);
    } finally {
      this.active -= 1;
    }
  }
}

function memoryCache(): TranslationCache {
  return new TranslationCache({ indexedDB: null });
}

function request(
  overrides: Partial<TranslateParagraphsRequest> = {},
): TranslateParagraphsRequest {
  return {
    tabId: 1,
    items: [],
    from: "en",
    to: "zh-CN",
    serviceId: "primary",
    onResult: () => undefined,
    ...overrides,
  };
}

describe("TranslationScheduler", () => {
  it("batches by service limits and schedules priority items first", async () => {
    const service = new FakeService(
      "primary",
      2,
      4,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts: texts.map((text) => `t:${text}`) }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });
    const results: string[] = [];

    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "a", text: "aa" },
          { id: "b", text: "bb" },
          { id: "p", text: "p", priority: true },
          { id: "c", text: "ccc" },
        ],
        onResult: (batch) => {
          results.push(...batch.map((item) => item.id));
        },
      }),
    );

    expect(service.calls).toEqual([["p", "aa"], ["bb"], ["ccc"]]);
    expect(results).toEqual(["p", "a", "b", "c"]);
  });

  it("does not exceed the service concurrency limit", async () => {
    const service = new FakeService(
      "primary",
      1,
      100,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return { texts };
      },
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });

    await scheduler.translateParagraphs(
      request({
        items: ["a", "b", "c", "d"].map((id) => ({ id, text: id })),
      }),
    );

    expect(service.maximumActive).toBe(2);
  });

  it("returns cache hits without sending them to the service", async () => {
    const cache = memoryCache();
    await cache.set(
      { serviceId: "primary", from: "en", to: "zh-CN", text: "cached" },
      { text: "已缓存", ts: Date.now() },
    );
    const service = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({ texts: texts.map(() => "新译文") }),
    );
    const scheduler = new TranslationScheduler({ cache, services: [service] });
    const batches: Array<Array<{ id: string; text?: string }>> = [];

    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "hit", text: "cached" },
          { id: "miss", text: "new" },
        ],
        onResult: (batch) => {
          batches.push(batch);
        },
      }),
    );

    expect(service.calls).toEqual([["new"]]);
    expect(batches.flat()).toEqual([
      { id: "hit", text: "已缓存" },
      { id: "miss", text: "新译文" },
    ]);
  });

  it("does not reuse a cached translation across glossary variants", async () => {
    const service = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 2 },
      async ({ texts, glossary }) => ({
        texts: texts.map(() => glossary?.[0]?.v ?? "missing"),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });
    const output: string[] = [];

    for (const term of ["术语甲", "术语乙"]) {
      await scheduler.translateParagraphs(
        request({
          items: [{ id: term, text: "shared source" }],
          glossary: [{ k: "source", v: term }],
          onResult: (batch) => {
            output.push(batch[0]?.text ?? "");
          },
        }),
      );
    }

    expect(service.calls).toHaveLength(2);
    expect(output).toEqual(["术语甲", "术语乙"]);
  });

  it("retries a network failure once and then uses the fallback service", async () => {
    const primary = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async () => {
        throw new TranslateError("network", "offline", {
          serviceId: "primary",
        });
      },
    );
    const fallback = new FakeService(
      "fallback",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({
        texts: texts.map((text) => `fallback:${text}`),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary, fallback],
      fallbackServices: { primary: "fallback" },
    });
    const output: Array<{ id: string; text?: string }> = [];

    await scheduler.translateParagraphs(
      request({
        items: [{ id: "a", text: "source" }],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    expect(primary.calls).toHaveLength(2);
    expect(fallback.calls).toHaveLength(1);
    expect(output).toEqual([{ id: "a", text: "fallback:source" }]);
  });

  it("skips an unsupported primary service and uses its fallback", async () => {
    const primary = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts }),
    );
    primary.supportsPair = vi.fn(() => false);
    const fallback = new FakeService(
      "fallback",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({
        texts: texts.map((text) => `fallback:${text}`),
      }),
    );
    fallback.supportsPair = vi.fn(() => true);
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary, fallback],
      fallbackServices: { primary: "fallback" },
    });
    const output: Array<{ id: string; text?: string }> = [];

    await scheduler.translateParagraphs(
      request({
        items: [{ id: "a", text: "source" }],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    expect(primary.calls).toHaveLength(0);
    expect(fallback.calls).toEqual([["source"]]);
    expect(output).toEqual([{ id: "a", text: "fallback:source" }]);
  });

  it("reports a clear error when no configured service supports the pair", async () => {
    const primary = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts }),
    );
    primary.supportsPair = vi.fn(() => false);
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [primary],
    });

    await expect(
      scheduler.translateParagraphs(
        request({ items: [{ id: "a", text: "source" }] }),
      ),
    ).rejects.toMatchObject({
      code: "INVALID_CONFIG",
      message: "No configured service supports en to zh-CN.",
    });
  });

  it("cancelTab aborts active work for that tab", async () => {
    let markStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const service = new FakeService(
      "primary",
      1,
      100,
      { rps: 10_000, concurrency: 1 },
      async (_request, signal) => {
        markStarted?.();
        return await new Promise<ServiceTranslateResult>((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => reject(new TranslateError("aborted", "cancelled")),
            { once: true },
          );
        });
      },
    );
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      services: [service],
    });

    const pending = scheduler.translateParagraphs(
      request({
        tabId: 42,
        items: [{ id: "a", text: "source" }],
      }),
    );
    await started;
    scheduler.cancelTab(42);

    await expect(pending).rejects.toMatchObject({ code: "ABORTED" });
  });

  it("bypasses cache reads and writes when config.cache.enabled is false", async () => {
    const cache = memoryCache();
    await cache.set(
      { serviceId: "primary", from: "en", to: "zh-CN", text: "cached" },
      { text: "旧缓存", ts: Date.now() },
    );
    const service = new FakeService(
      "primary",
      10,
      100,
      { rps: 10_000, concurrency: 1 },
      async ({ texts }) => ({ texts: texts.map((text) => `fresh:${text}`) }),
    );
    const scheduler = new TranslationScheduler({
      cache,
      services: [service],
      configProvider: async () =>
        ({
          cache: { enabled: false, maxAgeDays: 30 },
        }) as never,
    });
    const output: Array<{ id: string; text?: string }> = [];

    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "a", text: "cached" },
          { id: "b", text: "new-item" },
        ],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    expect(service.calls).toEqual([["cached", "new-item"]]);
    expect(output).toEqual([
      { id: "a", text: "fresh:cached" },
      { id: "b", text: "fresh:new-item" },
    ]);
    expect(
      await cache.get({
        serviceId: "primary",
        from: "en",
        to: "zh-CN",
        text: "new-item",
      }),
    ).toBeUndefined();
  });

  it("hot-updates service queue concurrency when rateLimit changes in config", async () => {
    let currentConcurrency = 1;
    let active = 0;
    let peakActive = 0;
    const scheduler = new TranslationScheduler({
      cache: memoryCache(),
      configProvider: async () =>
        ({
          cache: { enabled: false, maxAgeDays: 30 },
          services: {
            mock: {
              kind: "mock",
              enabled: true,
              maxBatchSize: 1,
              rateLimit: { concurrency: currentConcurrency, rps: 10_000 },
            },
          },
        }) as never,
    });

    // Warm the queue at concurrency=1
    await scheduler.translateParagraphs(
      request({
        serviceId: "mock",
        items: [{ id: "w", text: "warm" }],
      }),
    );

    // Increase concurrency to 4 without recreating scheduler
    currentConcurrency = 4;
    const origMock = (await import("../../src/background/services/mock")).MockService.prototype.translate;
    const spy = vi
      .spyOn(
        (await import("../../src/background/services/mock")).MockService.prototype,
        "translate",
      )
      .mockImplementation(async function (this: unknown, req) {
        active += 1;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, 25));
        active -= 1;
        return origMock.call(this, req, new AbortController().signal);
      });

    try {
      await scheduler.translateParagraphs(
        request({
          serviceId: "mock",
          items: [
            { id: "1", text: "one" },
            { id: "2", text: "two" },
            { id: "3", text: "three" },
            { id: "4", text: "four" },
          ],
        }),
      );
      expect(peakActive).toBe(4);
    } finally {
      spy.mockRestore();
    }
  });

  it("retries TIMEOUT/retryable errors, skips retrying non-retryable errors, re-chunks fallback, caches under fallback id, and deduplicates batch strings", async () => {
    const cache = memoryCache();
    const timeoutService = new FakeService(
      "primary",
      10,
      1000,
      { rps: 10_000, concurrency: 2 },
      async () => {
        throw new TranslateError("timeout", "timed out", {
          serviceId: "primary",
          retryable: true,
        });
      },
    );
    const fallback = new FakeService(
      "fallback",
      1, // Smaller maxBatchSize than primary!
      1000,
      { rps: 10_000, concurrency: 2 },
      async ({ texts }) => ({
        texts: texts.map((t) => `fb:${t}`),
      }),
    );
    const scheduler = new TranslationScheduler({
      cache,
      services: [timeoutService, fallback],
      fallbackServices: { primary: "fallback" },
    });

    const output: Array<{ id: string; text?: string }> = [];
    await scheduler.translateParagraphs(
      request({
        items: [
          { id: "1", text: "dup" },
          { id: "2", text: "dup" },
          { id: "3", text: "unique" },
        ],
        onResult: (batch) => {
          output.push(...batch);
        },
      }),
    );

    // Primary deduplicated ["dup", "dup", "unique"] -> ["dup", "unique"] and retried once on TIMEOUT
    expect(timeoutService.calls).toEqual([
      ["dup", "unique"],
      ["dup", "unique"],
    ]);
    // Fallback re-chunked to maxBatchSize=1
    expect(fallback.calls.every((chunk) => chunk.length === 1)).toBe(true);
    expect(output).toEqual([
      { id: "1", text: "fb:dup" },
      { id: "2", text: "fb:dup" },
      { id: "3", text: "fb:unique" },
    ]);
    // Cached under fallback.id, NOT primary.id!
    expect(
      await cache.get({
        serviceId: "primary",
        from: "en",
        to: "zh-CN",
        text: "unique",
      }),
    ).toBeUndefined();
    expect(
      (
        await cache.get({
          serviceId: "fallback",
          from: "en",
          to: "zh-CN",
          text: "unique",
        })
      )?.text,
    ).toBe("fb:unique");

    // Non-retryable error (e.g. 400 / invalid_config) must NOT retry
    const permanentFail = new FakeService(
      "perm",
      10,
      1000,
      { rps: 10_000, concurrency: 1 },
      async () => {
        throw new TranslateError("invalid_config", "Bad request 400", {
          serviceId: "perm",
          retryable: false,
        });
      },
    );
    const scheduler2 = new TranslationScheduler({
      cache: memoryCache(),
      services: [permanentFail],
    });
    await scheduler2.translateParagraphs(
      request({
        serviceId: "perm",
        items: [{ id: "x", text: "hello" }],
      }),
    );
    expect(permanentFail.calls).toHaveLength(1);
  });

  it("evicts oldest entries in TranslationCache when maxEntries cap is exceeded", async () => {
    const cache = new TranslationCache({ indexedDB: null, maxEntries: 2 });
    const k1 = { serviceId: "s", from: "en" as const, to: "zh-CN" as const, text: "a" };
    const k2 = { serviceId: "s", from: "en" as const, to: "zh-CN" as const, text: "b" };
    const k3 = { serviceId: "s", from: "en" as const, to: "zh-CN" as const, text: "c" };

    await cache.set(k1, { text: "甲", ts: 1 });
    await cache.set(k2, { text: "乙", ts: 2 });
    // Touch k1 so k2 becomes least-recently-used
    expect((await cache.get(k1))?.text).toBe("甲");
    await cache.set(k3, { text: "丙", ts: 3 });

    expect(await cache.count()).toBe(2);
    expect((await cache.get(k1))?.text).toBe("甲");
    expect(await cache.get(k2)).toBeUndefined();
    expect((await cache.get(k3))?.text).toBe("丙");
  });

  it("creates missing ts index during IndexedDB v2 upgrade on an existing objectStore", async () => {
    const createIndex = vi.fn();
    const existingStore = {
      indexNames: { contains: vi.fn(() => false) },
      createIndex,
      count: vi.fn(() => {
        const req: { result?: number; onsuccess?: () => void } = {};
        queueMicrotask(() => {
          req.result = 0;
          req.onsuccess?.();
        });
        return req;
      }),
    };
    const fakeDb = {
      objectStoreNames: { contains: vi.fn(() => true) },
      transaction: vi.fn(() => ({
        objectStore: () => existingStore,
      })),
      onclose: null as (() => void) | null,
      onversionchange: null as (() => void) | null,
      close: vi.fn(),
    };
    const fakeFactory = {
      open: vi.fn((_name: string, version?: number) => {
        expect(version).toBe(2);
        const req: {
          result?: unknown;
          transaction?: unknown;
          onupgradeneeded?: () => void;
          onsuccess?: () => void;
        } = {};
        queueMicrotask(() => {
          req.result = fakeDb;
          req.transaction = { objectStore: () => existingStore };
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
        return req;
      }),
    };

    const cache = new TranslationCache({
      indexedDB: fakeFactory as unknown as IDBFactory,
    });
    expect(await cache.count()).toBe(0);
    expect(createIndex).toHaveBeenCalledWith("ts", "ts");
  });
});
