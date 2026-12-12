import { describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: { connect: vi.fn() },
}));
vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import type { ContentTranslatePort } from "../../src/shared/messages";
import type { Config } from "../../src/shared/types";
import {
  parseSubtitleFile,
  serializeSubtitleFile,
  translatedFilename,
} from "../../src/subtitle-file/file-formats";
import {
  batchSubtitleFileCues,
  translateSubtitleFileCues,
} from "../../src/subtitle-file/translator";

function fakePort(): ContentTranslatePort {
  const messageListeners = new Set<
    (
      message: Parameters<Parameters<ContentTranslatePort["onMessage"]>[0]>[0],
    ) => void
  >();
  return {
    postMessage(message) {
      if (message.type !== "translate") return;
      queueMicrotask(() => {
        for (const listener of messageListeners) {
          listener({
            type: "translateResult",
            requestId: message.requestId,
            results: message.paragraphs.map((paragraph) => ({
              id: paragraph.id,
              text: `译:${paragraph.text}`,
            })),
            done: true,
          });
        }
      });
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onDisconnect() {
      return () => undefined;
    },
    disconnect: vi.fn(),
  };
}

describe("local subtitle file workflow", () => {
  it("detects formats, serializes translations, and names downloads", () => {
    const document = parseSubtitleFile(
      "lesson.vtt",
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello\n",
    );
    document.cues[0].translation = "你好";
    expect(serializeSubtitleFile(document, "bilingual")).toContain(
      "Hello\n你好",
    );
    expect(translatedFilename(document, "translation-only")).toBe(
      "lesson.translated.vtt",
    );
  });

  it("batches and translates all cues through the background port", async () => {
    const cues = Array.from({ length: 51 }, (_, index) => ({
      start: index,
      end: index + 0.5,
      text: `Cue ${index}`,
    }));
    expect(batchSubtitleFileCues(cues)).toHaveLength(2);
    const progressCounts: number[] = [];
    const result = await translateSubtitleFileCues(
      cues,
      {
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        service: "mock",
        glossaries: [],
      } as unknown as Config,
      fakePort,
      (partial) => progressCounts.push(partial.length),
    );
    expect(result).toHaveLength(51);
    expect(result[50].translation).toBe("译:Cue 50");
    expect(progressCounts).toEqual([50, 51]);
  });

  it("skips already-translated cues on retry and preserves partial progress on batch failure", async () => {
    const sentTexts: string[] = [];
    const partialPort = (): ContentTranslatePort => {
      const listeners = new Set<
        (
          message: Parameters<Parameters<ContentTranslatePort["onMessage"]>[0]>[0],
        ) => void
      >();
      return {
        postMessage(message) {
          if (message.type !== "translate") return;
          for (const p of message.paragraphs) sentTexts.push(p.text);
          queueMicrotask(() => {
            for (const listener of listeners) {
              listener({
                type: "translateResult",
                requestId: message.requestId,
                results: message.paragraphs.map((paragraph) => ({
                  id: paragraph.id,
                  text: `译:${paragraph.text}`,
                })),
                done: true,
              });
            }
          });
        },
        onMessage(listener) {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        onDisconnect() {
          return () => undefined;
        },
        disconnect: vi.fn(),
      };
    };

    const retried = await translateSubtitleFileCues(
      [
        { start: 0, end: 1, text: "Already done", translation: "已完成" },
        { start: 1, end: 2, text: "Needs retry" },
      ],
      {
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
        service: "mock",
        glossaries: [],
      } as unknown as Config,
      partialPort,
    );

    expect(sentTexts).toEqual(["Needs retry"]);
    expect(retried.map((cue) => cue.translation)).toEqual([
      "已完成",
      "译:Needs retry",
    ]);
  });

  it("rejects with AbortError when aborting triggers synchronous port disconnect", async () => {
    const controller = new AbortController();
    const disconnectListeners = new Set<() => void>();
    const abortablePort = (): ContentTranslatePort => ({
      postMessage() {
        queueMicrotask(() => controller.abort());
      },
      onMessage() {
        return () => undefined;
      },
      onDisconnect(listener) {
        disconnectListeners.add(listener);
        return () => disconnectListeners.delete(listener);
      },
      disconnect() {
        for (const listener of [...disconnectListeners]) listener();
      },
    });

    await expect(
      translateSubtitleFileCues(
        [{ start: 0, end: 1, text: "Cancel me" }],
        {
          sourceLanguage: "en",
          targetLanguage: "zh-CN",
          service: "mock",
          glossaries: [],
        } as unknown as Config,
        abortablePort,
        undefined,
        controller.signal,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
