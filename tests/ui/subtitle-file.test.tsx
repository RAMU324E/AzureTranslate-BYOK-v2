import { cleanup, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => {
  const storageListeners = new Set<
    (changes: Record<string, { newValue?: unknown; oldValue?: unknown }>, areaName: string) => void
  >();
  return {
    storageListeners,
    runtime: {
      connect: vi.fn(),
    },
    storage: {
      local: {
        get: vi.fn(),
        set: vi.fn(),
      },
      onChanged: {
        addListener: vi.fn(
          (
            listener: (
              changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
              areaName: string,
            ) => void,
          ) => storageListeners.add(listener),
        ),
        removeListener: vi.fn(
          (
            listener: (
              changes: Record<string, { newValue?: unknown; oldValue?: unknown }>,
              areaName: string,
            ) => void,
          ) => storageListeners.delete(listener),
        ),
      },
    },
  };
});

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { DEFAULT_CONFIG } from "../../src/shared/config";
import type { Config } from "../../src/shared/types";
import { SubtitleFilePage } from "../../src/subtitle-file/index";

let stored: Config;

beforeEach(() => {
  stored = structuredClone(DEFAULT_CONFIG);
  browserMock.storageListeners.clear();
  browserMock.storage.local.get.mockReset().mockImplementation(async () => ({
    config: stored,
  }));
  browserMock.storage.onChanged.addListener.mockClear();
  browserMock.storage.onChanged.removeListener.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SubtitleFilePage i18n", () => {
  it("renders Chinese by default and switches live when config uiLanguage changes to en", async () => {
    render(<SubtitleFilePage />);

    await screen.findByRole("heading", { name: "翻译本地字幕文件" });
    expect(document.title).toBe("翻译本地字幕文件");
    expect(document.documentElement.lang).toBe("zh-CN");
    expect(screen.getByText("请先选择字幕文件。")).toBeTruthy();

    const fileInput = screen.getByLabelText("选择字幕文件") as HTMLInputElement;
    expect(fileInput.id).toBe("subtitle-file-input");
    expect(fileInput.name).toBe("subtitleFile");

    const nextConfig = { ...structuredClone(stored), uiLanguage: "en" as const };
    for (const listener of browserMock.storageListeners) {
      listener({ config: { oldValue: stored, newValue: nextConfig } }, "local");
    }

    await screen.findByRole("heading", { name: "Translate a local subtitle file" });
    expect(document.title).toBe("Translate a local subtitle file");
    expect(document.documentElement.lang).toBe("en");
    expect(
      screen.getByRole("button", { name: "Translate all subtitles" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Download bilingual subtitles" }),
    ).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Download translation only" }),
    ).toBeTruthy();
    expect(screen.getByText("Choose a subtitle file first.")).toBeTruthy();
  });

  it("renders English immediately when stored uiLanguage is en", async () => {
    stored.uiLanguage = "en";
    render(<SubtitleFilePage />);

    await screen.findByRole("heading", { name: "Translate a local subtitle file" });
    expect(document.title).toBe("Translate a local subtitle file");
    expect(document.documentElement.lang).toBe("en");
  });
});
