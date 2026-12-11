import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { normalizeAsrCacheKey } from "../../src/background/asr-service";

describe("normalizeAsrCacheKey", () => {
  it("keeps ?sn=, ?viewkey=, and #/ SPA routes distinct while stripping tracking and timestamp params", () => {
    const sn1 = normalizeAsrCacheKey(
      "https://ani.gamer.com.tw/animeVideo.php?sn=12345&t=30&utm_source=x",
      "whisper-large-v3-turbo",
      "ja",
    );
    const sn2 = normalizeAsrCacheKey(
      "https://ani.gamer.com.tw/animeVideo.php?sn=67890",
      "whisper-large-v3-turbo",
      "ja",
    );
    const sn1Clean = normalizeAsrCacheKey(
      "https://ani.gamer.com.tw/animeVideo.php?sn=12345",
      "whisper-large-v3-turbo",
      "ja",
    );
    expect(sn1).toBe(sn1Clean);
    expect(sn1).not.toBe(sn2);
    expect(sn1).toContain("sn=12345");

    const vk1 = normalizeAsrCacheKey(
      "https://www.pornhub.com/view_video.php?viewkey=abc&utm_medium=social&t=12",
      "whisper-large-v3-turbo",
      "auto",
    );
    const vk2 = normalizeAsrCacheKey(
      "https://www.pornhub.com/view_video.php?viewkey=def",
      "whisper-large-v3-turbo",
      "auto",
    );
    expect(vk1).not.toBe(vk2);
    expect(vk1).toContain("viewkey=abc");

    const spa1 = normalizeAsrCacheKey(
      "https://example.com/#/watch/1",
      "whisper-large-v3-turbo",
      "ja",
    );
    const spa2 = normalizeAsrCacheKey(
      "https://example.com/#/watch/2",
      "whisper-large-v3-turbo",
      "ja",
    );
    expect(spa1).not.toBe(spa2);
    expect(spa1).toContain("#/watch/1");

    const hashAnchor = normalizeAsrCacheKey(
      "https://www.youtube.com/watch?v=abc123&t=30&utm_source=x&fbclid=zzz&si=foo#comments",
      "whisper-large-v3-turbo",
      "ja",
    );
    const cleanYt = normalizeAsrCacheKey(
      "https://www.youtube.com/watch?v=abc123",
      "whisper-large-v3-turbo",
      "ja",
    );
    expect(hashAnchor).toBe(cleanYt);
  });
});
