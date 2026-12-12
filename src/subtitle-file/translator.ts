import {
  connectTranslatePort,
  type ContentTranslatePort,
} from "../shared/messages";
import { resolvePromptPreset } from "../shared/prompt-presets";
import type { Config } from "../shared/types";
import type {
  BilingualSubtitleCue,
  SubtitleCue,
} from "../shared/subtitle-types";

const MAX_BATCH_CUES = 50;
const MAX_BATCH_CHARS = 4_000;
let sequence = 0;

export function batchSubtitleFileCues(
  cues: readonly SubtitleCue[],
): SubtitleCue[][] {
  const batches: SubtitleCue[][] = [];
  let batch: SubtitleCue[] = [];
  let chars = 0;
  for (const cue of cues) {
    if (
      batch.length &&
      (batch.length >= MAX_BATCH_CUES ||
        chars + cue.text.length > MAX_BATCH_CHARS)
    ) {
      batches.push(batch);
      batch = [];
      chars = 0;
    }
    batch.push(cue);
    chars += cue.text.length;
  }
  if (batch.length) batches.push(batch);
  return batches;
}

function translateBatch(
  port: ContentTranslatePort,
  cues: readonly SubtitleCue[],
  config: Config,
  signal?: AbortSignal,
): Promise<string[]> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Translation aborted.", "AbortError"));
  }
  const requestId = `subtitle-file-${Date.now().toString(36)}-${++sequence}`;
  return new Promise((resolve, reject) => {
    const results = new Map<string, string>();
    let settled = false;
    const cleanup = (): void => {
      stopMessage();
      stopDisconnect();
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = (): void => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException("Translation aborted.", "AbortError"));
    };
    const stopMessage = port.onMessage((message) => {
      if (settled || message.requestId !== requestId) return;
      for (const result of message.results) {
        if (result.error) {
          settled = true;
          cleanup();
          reject(new Error(result.error.message));
          return;
        }
        results.set(result.id, result.text ?? "");
      }
      if (!message.done) return;
      settled = true;
      cleanup();
      const translations = cues.map((_, index) =>
        results.get(`${requestId}-${index}`),
      );
      if (translations.some((translation) => translation === undefined)) {
        reject(new Error("Translation ended without every subtitle cue."));
        return;
      }
      resolve(translations as string[]);
    });
    const stopDisconnect = port.onDisconnect(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        signal?.aborted
          ? new DOMException("Translation aborted.", "AbortError")
          : new Error("Translation connection closed."),
      );
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    port.postMessage({
      type: "translate",
      requestId,
      paragraphs: cues.map((cue, index) => ({
        id: `${requestId}-${index}`,
        text: cue.text,
        priority: "interactive",
      })),
      from: config.sourceLanguage,
      to: config.targetLanguage,
      service: config.service,
      glossary: config.glossaries,
      promptPreset: resolvePromptPreset(config.promptPreset),
      priority: "interactive",
      context: { title: "Local subtitle file" },
    });
  });
}

/** Translate every untranslated cue through the existing background translation port. */
export async function translateSubtitleFileCues(
  cues: readonly BilingualSubtitleCue[],
  config: Config,
  openPort: () => ContentTranslatePort = connectTranslatePort,
  onProgress?: (partial: BilingualSubtitleCue[]) => void,
  signal?: AbortSignal,
): Promise<BilingualSubtitleCue[]> {
  const output: BilingualSubtitleCue[] = cues.map((cue) => ({ ...cue }));
  const pendingEntries: Array<{ index: number; cue: BilingualSubtitleCue }> = [];
  for (let index = 0; index < output.length; index += 1) {
    const cue = output[index]!;
    if (!cue.translation?.trim()) {
      pendingEntries.push({ index, cue });
    }
  }
  if (!pendingEntries.length) return output;

  const batches: Array<Array<{ index: number; cue: BilingualSubtitleCue }>> = [];
  let currentBatch: Array<{ index: number; cue: BilingualSubtitleCue }> = [];
  let chars = 0;
  for (const entry of pendingEntries) {
    if (
      currentBatch.length &&
      (currentBatch.length >= MAX_BATCH_CUES ||
        chars + entry.cue.text.length > MAX_BATCH_CHARS)
    ) {
      batches.push(currentBatch);
      currentBatch = [];
      chars = 0;
    }
    currentBatch.push(entry);
    chars += entry.cue.text.length;
  }
  if (currentBatch.length) batches.push(currentBatch);

  const port = openPort();
  const onAbort = (): void => {
    try {
      port.disconnect();
    } catch {
      // Ignore already-closed port.
    }
  };
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    for (const batch of batches) {
      if (signal?.aborted) {
        throw new DOMException("Translation aborted.", "AbortError");
      }
      const translations = await translateBatch(
        port,
        batch.map((entry) => entry.cue),
        config,
        signal,
      );
      if (signal?.aborted) {
        throw new DOMException("Translation aborted.", "AbortError");
      }
      let maxCompletedIndex = 0;
      for (let i = 0; i < batch.length; i += 1) {
        const entry = batch[i]!;
        output[entry.index] = { ...entry.cue, translation: translations[i] };
        if (entry.index > maxCompletedIndex) maxCompletedIndex = entry.index;
      }
      onProgress?.(output.slice(0, maxCompletedIndex + 1));
    }
    return output;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      port.disconnect();
    } catch {
      // Ignore already-closed port.
    }
  }
}
