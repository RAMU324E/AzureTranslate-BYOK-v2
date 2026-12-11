import { describe, expect, it } from "vitest";

import {
  TranslationCache,
  type TranslationCacheKey,
} from "../../src/background/cache";

const firstKey: TranslationCacheKey = {
  serviceId: "service-a",
  from: "en",
  to: "zh-CN",
  text: "hello",
};

describe("TranslationCache", () => {
  it("round-trips single and bulk values in the memory fallback", async () => {
    const cache = new TranslationCache({ indexedDB: null });
    await cache.set(firstKey, { text: "你好", ts: 100 });
    expect(await cache.get(firstKey)).toEqual({ text: "你好", ts: 100 });

    const secondKey = { ...firstKey, text: "world" };
    await cache.setMany([{ key: secondKey, value: { text: "世界", ts: 200 } }]);
    expect(await cache.getMany([firstKey, secondKey])).toEqual([
      { text: "你好", ts: 100 },
      { text: "世界", ts: 200 },
    ]);
  });

  it("purges expired values and clears retained values", async () => {
    const cache = new TranslationCache({ indexedDB: null });
    const oldKey = { ...firstKey, text: "old" };
    const freshKey = { ...firstKey, text: "fresh" };
    await cache.set(oldKey, {
      text: "old translation",
      ts: Date.now() - 2 * 86_400_000,
    });
    await cache.set(freshKey, { text: "fresh translation", ts: Date.now() });

    await cache.purge(1);
    expect(await cache.get(oldKey)).toBeUndefined();
    expect(await cache.get(freshKey)).toBeDefined();
    await cache.clear();
    expect(await cache.get(freshKey)).toBeUndefined();
  });

  it("enforces maxAgeDays expiry on get/getMany and supports clearRecent", async () => {
    const cache = new TranslationCache({ indexedDB: null });
    const now = Date.now();
    const expiredKey = { ...firstKey, text: "expired" };
    const oldValidKey = { ...firstKey, text: "old-valid" };
    const recentKey = { ...firstKey, text: "recent" };

    await cache.set(expiredKey, {
      text: "过期",
      ts: now - 10 * 86_400_000,
    });
    await cache.set(oldValidKey, {
      text: "两小时前",
      ts: now - 2 * 3_600_000,
    });
    await cache.set(recentKey, {
      text: "五分钟前",
      ts: now - 5 * 60_000,
    });

    expect(await cache.get(expiredKey, 7)).toBeUndefined();
    expect(await cache.get(oldValidKey, 7)).toMatchObject({ text: "两小时前" });
    expect(
      await cache.getMany([expiredKey, oldValidKey, recentKey], 7),
    ).toEqual([
      undefined,
      expect.objectContaining({ text: "两小时前" }),
      expect.objectContaining({ text: "五分钟前" }),
    ]);

    const removed = await cache.clearRecent(30 * 60_000);
    expect(removed).toBe(1);
    expect(await cache.get(recentKey)).toBeUndefined();
    expect(await cache.get(oldValidKey)).toMatchObject({ text: "两小时前" });
  });
});
