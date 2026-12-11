import browser from "webextension-polyfill";

function isDisconnectedTabError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes("Receiving end does not exist") ||
    msg.includes("Could not establish connection") ||
    msg.includes("message port closed")
  );
}

function getContentScriptFiles(): string[] {
  try {
    const runtime = (
      globalThis as unknown as {
        chrome?: {
          runtime?: {
            getManifest?: () => { content_scripts?: Array<{ js?: string[] }> };
          };
        };
      }
    ).chrome?.runtime;
    const manifest = runtime?.getManifest?.();
    const files = manifest?.content_scripts?.[0]?.js;
    return Array.isArray(files) ? files.filter((f) => typeof f === "string" && f.length > 0) : [];
  } catch {
    return [];
  }
}

async function rawSend<T>(
  tabId: number,
  message: unknown,
  options?: { frameId?: number },
): Promise<T> {
  return (
    options
      ? await browser.tabs.sendMessage(tabId, message, options)
      : await browser.tabs.sendMessage(tabId, message)
  ) as T;
}

/**
 * Send an explicit user-triggered message to a tab, automatically injecting the
 * extension content script and retrying once ready if the tab predates an
 * extension install/reload ("Receiving end does not exist").
 */
export async function sendTabMessageWithRecover<T = unknown>(
  tabId: number,
  message: unknown,
  options?: { frameId?: number },
): Promise<T> {
  try {
    return await rawSend<T>(tabId, message, options);
  } catch (error) {
    if (!isDisconnectedTabError(error)) throw error;

    const files = getContentScriptFiles();
    const scripting = (
      globalThis as unknown as {
        chrome?: {
          scripting?: {
            executeScript?: (injection: {
              target: { tabId: number; frameIds?: number[] };
              files: string[];
            }) => Promise<unknown>;
          };
        };
      }
    ).chrome?.scripting;

    if (!files.length || typeof scripting?.executeScript !== "function") {
      throw error;
    }

    const frameId = options?.frameId;
    await scripting.executeScript({
      target: frameId !== undefined ? { tabId, frameIds: [frameId] } : { tabId },
      files,
    });

    // Wait for the freshly injected content script to attach onMessage and finish initial refresh.
    const probeOptions = frameId !== undefined ? { frameId } : { frameId: 0 };
    for (let attempt = 0; attempt < 10; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 60 + attempt * 40));
      try {
        await rawSend(tabId, { type: "getPageState" }, probeOptions);
        break;
      } catch (probeErr) {
        if (!isDisconnectedTabError(probeErr) || attempt === 9) {
          throw probeErr;
        }
      }
    }

    return await rawSend<T>(tabId, message, options);
  }
}
