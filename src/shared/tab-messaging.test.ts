import { afterEach, describe, expect, it, vi } from "vitest";

const { sendMessageMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn(),
}));

vi.mock("webextension-polyfill", () => ({
  default: {
    tabs: {
      sendMessage: sendMessageMock,
    },
  },
}));

import { sendTabMessageWithRecover } from "./tab-messaging";

describe("sendTabMessageWithRecover", () => {
  const origChrome = (globalThis as Record<string, unknown>).chrome;

  afterEach(() => {
    sendMessageMock.mockReset();
    (globalThis as Record<string, unknown>).chrome = origChrome;
  });

  it("injects the manifest content script and retries when the tab is disconnected", async () => {
    sendMessageMock
      .mockRejectedValueOnce(
        new Error("Could not establish connection. Receiving end does not exist."),
      )
      .mockResolvedValueOnce({ title: "X", url: "https://x.com", translated: false })
      .mockResolvedValueOnce({ ok: true });

    const executeScript = vi.fn().mockResolvedValue([]);
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        getManifest: () => ({
          content_scripts: [{ js: ["assets/index.ts-loader.js"] }],
        }),
      },
      scripting: { executeScript },
    };

    const res = await sendTabMessageWithRecover(
      42,
      { type: "pageControllerCommand", command: "toggleTranslatePage" },
      { frameId: 0 },
    );

    expect(res).toEqual({ ok: true });
    expect(executeScript).toHaveBeenCalledWith({
      target: { tabId: 42, frameIds: [0] },
      files: ["assets/index.ts-loader.js"],
    });
    expect(sendMessageMock).toHaveBeenCalledTimes(3);
  });

  it("rethrows non-connection errors without injecting", async () => {
    sendMessageMock.mockRejectedValueOnce(new Error("Tab was closed"));
    const executeScript = vi.fn();
    (globalThis as Record<string, unknown>).chrome = {
      runtime: {
        getManifest: () => ({
          content_scripts: [{ js: ["assets/index.ts-loader.js"] }],
        }),
      },
      scripting: { executeScript },
    };

    await expect(
      sendTabMessageWithRecover(42, { type: "toggleTranslate" }),
    ).rejects.toThrow("Tab was closed");
    expect(executeScript).not.toHaveBeenCalled();
  });
});
