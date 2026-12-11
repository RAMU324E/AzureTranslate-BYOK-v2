import { afterEach, describe, expect, it, vi } from "vitest";

const messageListeners = new Set<(message: unknown) => unknown>();
const browserMock = vi.hoisted(() => ({
  runtime: {
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
    sendMessage: vi.fn(async () => ({})),
    onMessage: {
      addListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.add(listener),
      ),
      removeListener: vi.fn((listener: (message: unknown) => unknown) =>
        messageListeners.delete(listener),
      ),
    },
  },
}));
vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import type { FeatureContext } from "../../src/content/features/context";
import {
  buildBilingualSrtWithBom,
  initSubtitles,
  TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE,
} from "../../src/content/features/subtitle";

afterEach(() => {
  messageListeners.clear();
  browserMock.runtime.sendMessage.mockClear();
  document.body.replaceChildren();
  document
    .querySelectorAll('[data-imt="subtitle-overlay"], [data-byok="asr-toast"]')
    .forEach((el) => el.remove());
});

describe("subtitle feature initialization", () => {
  it("handles the pre-translation toggle message and persists it", () => {
    const dispose = initSubtitles({
      config: {
        subtitle: { youtube: true },
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
      translateText: vi.fn(),
    } as unknown as FeatureContext);
    for (const listener of messageListeners) {
      listener({ type: TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE });
    }
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "setConfig",
      patch: {
        subtitle: expect.objectContaining({ preTranslation: false }),
      },
    });
    dispose();
  });

  it("shifts subtitle timing offset without re-translating cached cues and guards editable inputs", async () => {
    const video = document.createElement("video");
    const trackEl = document.createElement("track");
    trackEl.kind = "subtitles";
    Object.defineProperty(trackEl, "track", {
      configurable: true,
      value: {
        mode: "showing",
        cues: {
          0: { id: "c1", startTime: 2, endTime: 4, text: "Hello world." },
          length: 1,
        },
      },
    });
    video.append(trackEl);
    document.body.append(video);

    const translateText = vi.fn(async (text: string) => `ZH:${text}`);
    const dispose = initSubtitles({
      config: {
        subtitle: { enabled: true, youtube: true, preTranslation: true, asrEnabled: false },
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
      translateText,
    } as unknown as FeatureContext);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(translateText).toHaveBeenCalledTimes(1);

    const overlay = document.querySelector<HTMLElement>(
      '[data-imt="subtitle-overlay"]',
    );
    expect(overlay).not.toBeNull();
    const root = overlay!.shadowRoot!;

    // At t = 2.5s (original 2..4s), cue is visible with cached translation
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.5 });
    video.dispatchEvent(new Event("timeupdate"));
    expect(root.querySelector(".translation")?.textContent).toBe("ZH:Hello world.");

    // Shift +0.5s via Alt+] (cue now 2.5..4.5s -> at t = 2.2s hidden, at t = 4.2s visible)
    document.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "BracketRight", bubbles: true }),
    );
    expect(translateText).toHaveBeenCalledTimes(1);

    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(true);

    Object.defineProperty(video, "currentTime", { configurable: true, value: 4.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);
    expect(root.querySelector(".translation")?.textContent).toBe("ZH:Hello world.");

    // Shortcuts fired inside an <input> must be ignored
    const input = document.createElement("input");
    document.body.append(input);
    input.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "BracketRight", bubbles: true }),
    );
    // Offset remains +0.5s (4.2s still visible; if it shifted to +1.0s, 2.7s wouldn't show)
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.6 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);

    // Reset with Alt+\ back to 0s without calling translateText again
    document.dispatchEvent(
      new KeyboardEvent("keydown", { altKey: true, code: "Backslash", bubbles: true }),
    );
    expect(translateText).toHaveBeenCalledTimes(1);
    Object.defineProperty(video, "currentTime", { configurable: true, value: 2.2 });
    video.dispatchEvent(new Event("timeupdate"));
    expect((root.querySelector(".caption") as HTMLElement).hidden).toBe(false);

    // Bilingual SRT export includes UTF-8 BOM
    const srt = buildBilingualSrtWithBom([
      { id: "c1", start: 2, end: 4, text: "Hello world.", translation: "ZH:Hello world." },
    ]);
    expect(srt.startsWith("\uFEFF1\n00:00:02,000 --> 00:00:04,000\n")).toBe(true);
    expect(srt).toContain("Hello world.\nZH:Hello world.");

    dispose();
  });
});
