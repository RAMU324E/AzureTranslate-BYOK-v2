import { describe, expect, it, vi } from "vitest";

import {
  batchCueSentences,
  MAX_CONCURRENT_TRANSLATIONS,
  MAX_UNPUNCTUATED_CUES,
  SubtitleEngine,
} from "../../src/content/features/subtitle/engine";
import type { FeatureContext } from "../../src/content/features/context";

function context(translateText = vi.fn(async (text: string) => `译:${text}`)) {
  return {
    config: { sourceLanguage: "en", targetLanguage: "zh-CN" },
    translateText,
  } as unknown as Pick<FeatureContext, "config" | "translateText">;
}

describe("SubtitleEngine", () => {
  it("joins cues at sentence boundaries, caps unpunctuated auto-CC merging, and joins CJK without spaces", () => {
    const sentences = batchCueSentences([
      { start: 0, end: 1, text: "Hello" },
      { start: 1, end: 2, text: "world." },
      { start: 2, end: 3, text: "Next!" },
    ]);
    expect(sentences.map((cue) => cue.text)).toEqual(["Hello world.", "Next!"]);

    const many = batchCueSentences(
      Array.from({ length: 51 }, (_, index) => ({
        start: index,
        end: index + 0.5,
        text: "word",
      })),
    );
    expect(many).toHaveLength(Math.ceil(51 / MAX_UNPUNCTUATED_CUES));
    expect(many[0].text.split(" ")).toHaveLength(MAX_UNPUNCTUATED_CUES);

    const longDuration = batchCueSentences([
      { start: 0, end: 6, text: "first part" },
      { start: 6, end: 12, text: "second part" },
    ]);
    expect(longDuration).toHaveLength(2);

    const cjk = batchCueSentences([
      { start: 0, end: 1, text: "今日は" },
      { start: 1, end: 2, text: "いい天気。" },
    ]);
    expect(cjk.map((cue) => cue.text)).toEqual(["今日はいい天気。"]);

    expect(
      batchCueSentences([{ start: 0, end: 1, text: "a".repeat(4001) }]),
    ).toHaveLength(2);
  });

  it("caps translation concurrency and cancels remaining batches on dispose()", async () => {
    let inFlight = 0;
    let peakInFlight = 0;
    const resolvers: Array<() => void> = [];
    const translateText = vi.fn(
      (text: string) =>
        new Promise<string>((resolve) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          resolvers.push(() => {
            inFlight -= 1;
            resolve(`译:${text}`);
          });
        }),
    );

    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: true,
    });
    const loadPromise = engine.load(
      Array.from({ length: 12 }, (_, index) => ({
        start: index,
        end: index + 1,
        text: `Line ${index}.`,
      })),
    );

    await Promise.resolve();
    expect(peakInFlight).toBeLessThanOrEqual(MAX_CONCURRENT_TRANSLATIONS);
    expect(translateText.mock.calls.length).toBeLessThanOrEqual(
      MAX_CONCURRENT_TRANSLATIONS,
    );

    engine.dispose();
    while (resolvers.length) resolvers.shift()!();
    await loadPromise;
    expect(translateText.mock.calls.length).toBeLessThanOrEqual(
      MAX_CONCURRENT_TRANSLATIONS,
    );
    expect(engine.bilingualCues).toEqual([]);
  });

  it("pre-translates the whole track and reuses in-flight cache entries", async () => {
    const translateText = vi.fn(async (text: string) => `译:${text}`);
    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: true,
    });
    await engine.load([
      { start: 0, end: 1, text: "Repeat." },
      { start: 2, end: 3, text: "Repeat." },
    ]);
    expect(engine.bilingualCues.map((cue) => cue.translation)).toEqual([
      "译:Repeat.",
      "译:Repeat.",
    ]);
    expect(translateText).toHaveBeenCalledTimes(1);
  });

  it("translates only the rolling window until pre-translation is enabled", async () => {
    const translateText = vi.fn(async (text: string) => `译:${text}`);
    const engine = new SubtitleEngine(context(translateText), {
      preTranslation: false,
      rollingWindowSeconds: 10,
    });
    await engine.load([
      { start: 0, end: 2, text: "Now." },
      { start: 8, end: 10, text: "Soon." },
      { start: 30, end: 32, text: "Later." },
    ]);
    expect(translateText).not.toHaveBeenCalled();
    await engine.updateCurrentTime(1);
    expect(engine.bilingualCues.map((cue) => cue.translation)).toEqual([
      "译:Now.",
      "译:Soon.",
      undefined,
    ]);
    await engine.setPreTranslation(true);
    expect(engine.bilingualCues[2].translation).toBe("译:Later.");
    expect(engine.activeCue(31)?.text).toBe("Later.");
  });
});
