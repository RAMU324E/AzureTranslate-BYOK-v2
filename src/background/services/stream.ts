import { TranslateError, type TranslationStreamOptions } from "./base";

export interface ReadSseOptions extends TranslationStreamOptions {
  signal?: AbortSignal;
  idleTimeoutMs?: number;
}

export async function readSse(
  response: Response,
  serviceId: string,
  onData: (data: string, eventType?: string) => string | undefined,
  options?: ReadSseOptions,
): Promise<string> {
  if (!response.body) {
    throw new TranslateError("parse", "Streaming response has no body.", {
      serviceId,
      retryable: false,
    });
  }

  const signal = options?.signal;
  const idleTimeoutMs = options?.idleTimeoutMs;

  if (signal?.aborted) {
    void response.body.cancel(signal.reason).catch(() => undefined);
    throw new TranslateError("aborted", "Translation was cancelled.", {
      serviceId,
      retryable: false,
    });
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result = "";
  let abortedBySignal = false;

  const onAbort = (): void => {
    abortedBySignal = true;
    void reader.cancel(signal?.reason).catch(() => undefined);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  const readChunk = async (): Promise<
    ReadableStreamReadResult<Uint8Array>
  > => {
    if (
      !idleTimeoutMs ||
      !Number.isFinite(idleTimeoutMs) ||
      idleTimeoutMs <= 0
    ) {
      return reader.read();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        reject(
          new TranslateError("timeout", "Translation stream timed out.", {
            serviceId,
          }),
        );
        void reader.cancel("stream_idle_timeout").catch(() => undefined);
      }, idleTimeoutMs);
    });
    try {
      const chunk = await Promise.race([reader.read(), timeoutPromise]);
      if (timedOut) {
        throw new TranslateError("timeout", "Translation stream timed out.", {
          serviceId,
        });
      }
      return chunk;
    } catch (error) {
      if (timedOut) {
        throw new TranslateError("timeout", "Translation stream timed out.", {
          serviceId,
          cause: error,
        });
      }
      throw error;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  const consume = async (event: string): Promise<void> => {
    const eventType = event
      .split(/\r?\n/)
      .find((line) => line.startsWith("event:"))
      ?.slice(6)
      .trim();
    const data = event
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data || data === "[DONE]") return;
    const delta = onData(data, eventType || undefined);
    if (delta === undefined) return;
    result += delta;
    await options?.onPartial?.(result);
  };

  try {
    while (true) {
      const { done, value } = await readChunk();
      if (abortedBySignal || signal?.aborted) {
        throw new TranslateError("aborted", "Translation was cancelled.", {
          serviceId,
          retryable: false,
        });
      }
      buffer += decoder.decode(value, { stream: !done });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() ?? "";
      for (const event of events) await consume(event);
      if (done) break;
    }
    if (buffer.trim()) await consume(buffer);
    return result;
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof TranslateError) throw error;
    if (abortedBySignal || signal?.aborted) {
      throw new TranslateError("aborted", "Translation was cancelled.", {
        serviceId,
        retryable: false,
        cause: error,
      });
    }
    throw new TranslateError("network", "Translation stream failed.", {
      serviceId,
      cause: error,
    });
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Ignore if lock was already released.
    }
  }
}
