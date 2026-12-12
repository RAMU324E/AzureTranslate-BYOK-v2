import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  runtime: {
    openOptionsPage: vi.fn(),
    sendMessage: vi.fn(),
    getURL: vi.fn((path: string) => `chrome-extension://test/${path}`),
  },
  tabs: {
    query: vi.fn(),
    sendMessage: vi.fn(),
    create: vi.fn(),
  },
  storage: {
    local: {
      get: vi.fn(),
      set: vi.fn(),
    },
    onChanged: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  commands: {
    getAll: vi.fn(),
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { DEFAULT_CONFIG } from "../../src/shared/config";
import { Popup } from "../../src/ui/popup/index";
import type { Config } from "../../src/shared/types";

let stored: Config;

beforeEach(() => {
  stored = structuredClone(DEFAULT_CONFIG);
  browserMock.runtime.openOptionsPage.mockReset();
  browserMock.runtime.sendMessage
    .mockReset()
    .mockImplementation(async (message: { type?: string }) => {
      if (message.type === "getCacheStats") return { count: 4 };
      if (message.type === "clearCache") return { cleared: 4 };
      return undefined;
    });
  browserMock.runtime.getURL.mockClear();
  browserMock.tabs.query.mockReset();
  browserMock.tabs.sendMessage.mockReset();
  browserMock.tabs.create.mockReset().mockResolvedValue(undefined);
  browserMock.storage.local.get.mockReset();
  browserMock.storage.local.set.mockReset();
  browserMock.storage.onChanged.addListener.mockReset();
  browserMock.storage.onChanged.removeListener.mockReset();
  browserMock.commands.getAll.mockReset().mockResolvedValue([]);

  browserMock.tabs.query.mockResolvedValue([
    { id: 42, url: "https://example.com/article" },
  ]);
  browserMock.tabs.sendMessage.mockResolvedValue(undefined);
  browserMock.storage.local.get.mockImplementation(async () => ({
    config: stored,
  }));
  browserMock.storage.local.set.mockImplementation(async (value) => {
    stored = value.config;
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.spyOn(window, "close").mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Popup", () => {
  it("renders controls, sends the tab toggle, and persists selections", async () => {
    render(<Popup />);

    const toggle = await screen.findByRole("button", { name: "翻译" });
    expect(document.title).toBe("译 BYOK");
    expect(document.documentElement.lang).toBe("zh-CN");
    await screen.findByText("example.com");
    expect((screen.getByLabelText("翻译服务") as HTMLSelectElement).value).toBe(
      "google",
    );
    expect(stored.services.google).toMatchObject({
      kind: "google",
      enabled: true,
    });
    expect(stored.services.google?.apiKey).toBeUndefined();
    fireEvent.click(toggle);

    await waitFor(() =>
      expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
        type: "toggleTranslate",
        tabId: 42,
      }),
    );
    expect(screen.getByRole("button", { name: "显示原文" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("翻译服务"), {
      target: { value: "bing" },
    });
    await waitFor(() => expect(stored.service).toBe("bing"));

    fireEvent.change(screen.getByLabelText("目标语言"), {
      target: { value: "ja" },
    });
    await waitFor(() => expect(stored.targetLanguage).toBe("ja"));
  });

  it("writes mutually exclusive rules for the current hostname", async () => {
    stored.neverTranslateSites = ["example.com"];
    render(<Popup />);

    const always = await screen.findByRole("checkbox", {
      name: "总是翻译",
    });
    fireEvent.click(always);

    await waitFor(() => {
      expect(stored.alwaysTranslateSites).toEqual(["example.com"]);
      expect(stored.neverTranslateSites).toEqual([]);
    });
  });

  it("dispatches every more-menu action, closes menu after actions, and confirms cache clearing inline", async () => {
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    const moreBtn = screen.getByRole("button", { name: "更多" });

    // Inline two-step confirm without window.confirm()
    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "清除缓存" }));
    await screen.findByText("确认清除 4 条缓存吗？");
    expect(window.confirm).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    await screen.findByText("已清除 4 条缓存");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "getCacheStats",
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "clearCache",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "设置" }));
    expect(browserMock.runtime.openOptionsPage).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "快捷键" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome://extensions/shortcuts",
    });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "反馈" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "https://github.com/RAMU324E/byok-translate/issues",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "翻译本地 PDF" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/pdf/index.html",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "翻译字幕文件" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/subtitle-file/index.html",
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "打开侧边栏" }));
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "openSidePanel",
      tabId: 42,
    });

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "导出/导入配置" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/options.html#data",
    });

    // Outside click and Escape close the menu
    fireEvent.click(moreBtn);
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("does not clear the cache when inline confirmation is cancelled", async () => {
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    fireEvent.click(screen.getByRole("button", { name: "更多" }));

    fireEvent.click(screen.getByRole("menuitem", { name: "清除缓存" }));
    await screen.findByText("确认清除 4 条缓存吗？");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    expect(window.confirm).not.toHaveBeenCalled();
    expect(browserMock.runtime.sendMessage).not.toHaveBeenCalledWith({
      type: "clearCache",
    });
  });

  it("excludes legacy chatgpt OAuth from service selector", async () => {
    render(<Popup />);

    const select = (await screen.findByLabelText(
      "翻译服务",
    )) as HTMLSelectElement;
    expect(
      Array.from(select.options).map((option) => option.value),
    ).not.toContain("chatgpt");
  });

  it("syncs initial translated state from active tab getPageState", async () => {
    browserMock.tabs.sendMessage.mockImplementation(
      async (_tabId: number, message: { type?: string }) => {
        if (message.type === "getPageState") {
          return { translated: true };
        }
        return undefined;
      },
    );
    render(<Popup />);

    await screen.findByRole("button", { name: "显示原文" });
    expect(browserMock.tabs.sendMessage).toHaveBeenCalledWith(42, {
      type: "getPageState",
    });
  });

  it("handles disabled services, sidePanel.enabled=false, and unified 30m cache clear", async () => {
    stored.sidePanel = { ...stored.sidePanel, enabled: false };
    stored.services.claude = {
      kind: "claude",
      enabled: false,
      apiKey: "sk-ant-valid",
    };
    browserMock.runtime.sendMessage.mockImplementation(
      async (message: { type?: string; maxAgeMs?: number }) => {
        if (message.type === "clearCache") return { cleared: 2 };
        if (message.type === "byok_purge_manga_cache")
          return { ok: true, removed: 1 };
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    expect(screen.queryByRole("button", { name: "文本" })).toBeNull();

    const serviceSelect = screen.getByLabelText("翻译服务") as HTMLSelectElement;
    fireEvent.change(serviceSelect, {
      target: { value: "openai-compatible" },
    });
    await screen.findByText("需先在设置中填写 API Key");
    expect(stored.service).toBe("google");
    expect(serviceSelect.value).toBe("google");

    fireEvent.change(screen.getByLabelText("翻译服务"), {
      target: { value: "claude" },
    });
    await waitFor(() => {
      expect(stored.service).toBe("claude");
      expect(stored.services.claude?.enabled).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(screen.queryByRole("menuitem", { name: "打开侧边栏" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "清30分缓存" }));
    await screen.findByText(/已清近30分缓存/);
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "clearCache",
      maxAgeMs: 30 * 60 * 1000,
    });
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "byok_purge_manga_cache",
      maxAgeMs: 30 * 60 * 1000,
    });
  });

  it("renders top quick Text button to open the side panel and falls back to windowId when tabId is unavailable", async () => {
    render(<Popup />);

    const textBtn = await screen.findByRole("button", { name: "文本" });
    expect(textBtn.getAttribute("title")).toBe(
      "打开侧边栏文本快译与 AI 追问",
    );
    fireEvent.click(textBtn);

    await waitFor(() =>
      expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
        type: "openSidePanel",
        tabId: 42,
      }),
    );
    expect(window.close).toHaveBeenCalledOnce();

    cleanup();
    browserMock.tabs.query.mockResolvedValue([{}]);
    const sidePanelOpen = vi.fn().mockResolvedValue(undefined);
    const getCurrentWindow = vi.fn().mockResolvedValue({ id: 7 });
    (globalThis as Record<string, unknown>).chrome = {
      sidePanel: { open: sidePanelOpen },
      windows: { getCurrent: getCurrentWindow },
    };

    try {
      render(<Popup />);
      const fallbackBtn = await screen.findByRole("button", { name: "文本" });
      fireEvent.click(fallbackBtn);
      await waitFor(() =>
        expect(sidePanelOpen).toHaveBeenCalledWith({ windowId: 7 }),
      );
    } finally {
      delete (globalThis as Record<string, unknown>).chrome;
    }
  });

  it("renders 100% English labels when uiLanguage is en", async () => {
    stored.uiLanguage = "en";
    render(<Popup />);

    await screen.findByRole("button", { name: "Translate" });
    expect(document.title).toBe("BYOK Translate");
    expect(document.documentElement.lang).toBe("en");
    expect(screen.getByRole("button", { name: "Manga" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Text" })).toBeTruthy();
    expect(screen.getByLabelText("Style preset")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear 30m cache" })).toBeTruthy();
  });

  it("reads live shortcuts from browser.commands, guards disabled manga, and passes sourceTabId on fallback", async () => {
    stored.manga = { ...stored.manga, enabled: false };
    browserMock.commands.getAll.mockResolvedValue([
      { name: "toggleTranslatePage", description: "Toggle", shortcut: "Ctrl+Shift+Y" },
    ]);
    browserMock.runtime.sendMessage.mockImplementation(
      async (message: { type?: string }) => {
        if (message.type === "openSidePanel") return { opened: false };
        return undefined;
      },
    );

    render(<Popup />);
    await screen.findByText("快捷键：Ctrl+Shift+Y");

    fireEvent.click(screen.getByRole("button", { name: "漫画" }));
    const alert = await screen.findByRole("alert");
    expect(alert.className).toContain("ui-status-error");
    expect(browserMock.tabs.sendMessage).not.toHaveBeenCalledWith(42, {
      type: "byok_manga_toggle_chapter",
    });

    fireEvent.click(screen.getByRole("button", { name: "文本" }));
    await waitFor(() =>
      expect(browserMock.tabs.create).toHaveBeenCalledWith({
        url: "chrome-extension://test/src/ui/sidepanel/index.html?sourceTabId=42",
      }),
    );
  });

  it("closes more-menu on pick-image even when activeTab.id is unavailable", async () => {
    browserMock.tabs.query.mockResolvedValue([{}]);
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });

    fireEvent.click(screen.getByRole("button", { name: "更多" }));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "点选翻译图片" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("renders long more-menu items with popup-more-item wrapping rules and dispatches studio/epub entries", async () => {
    render(<Popup />);
    await screen.findByRole("button", { name: "翻译" });
    const moreBtn = screen.getByRole("button", { name: "更多" });

    fireEvent.click(moreBtn);
    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThanOrEqual(10);
    for (const item of items) {
      expect(item.classList.contains("popup-more-item")).toBe(true);
    }

    fireEvent.click(
      screen.getByRole("menuitem", { name: "本地漫画 / 扫描 PDF 工作台" }),
    );
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/manga-studio/index.html",
    });
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(moreBtn);
    fireEvent.click(screen.getByRole("menuitem", { name: "翻译本地 EPUB" }));
    expect(browserMock.tabs.create).toHaveBeenCalledWith({
      url: "chrome-extension://test/src/epub/index.html",
    });

    const css = readFileSync(
      resolve(__dirname, "../../src/ui/popup/popup.css"),
      "utf8",
    );
    const coarseIdx = css.indexOf("@media (pointer: coarse)");
    expect(coarseIdx).toBeGreaterThan(-1);
    const baseCss = css.slice(0, coarseIdx);
    const coarseCss = css.slice(coarseIdx);

    const baseItemBlock = baseCss.match(
      /\.popup-more-menu\s*>\s*\.popup-more-item\s*\{([^}]*)\}/,
    )?.[1];
    expect(baseItemBlock).toBeTruthy();
    expect(baseItemBlock).toMatch(/flex-shrink:\s*0\s*;/);
    expect(baseItemBlock).toMatch(/height:\s*auto\s*;/);
    expect(baseItemBlock).toMatch(/white-space:\s*normal\s*;/);
    expect(baseItemBlock).toMatch(/line-height:\s*1\.38\s*;/);

    const coarseItemBlock = coarseCss.match(
      /\.popup-more-menu\s*>\s*\.popup-more-item\s*\{([^}]*)\}/,
    )?.[1];
    expect(coarseItemBlock).toBeTruthy();
    expect(coarseItemBlock).toMatch(/min-height:\s*40px\s*;/);
    expect(coarseItemBlock).toMatch(/padding:\s*9px\s+12px\s*;/);
    expect(coarseItemBlock).toMatch(/line-height:\s*1\.4\s*;/);
  });
});
