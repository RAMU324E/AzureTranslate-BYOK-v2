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
    sendMessage: vi.fn(),
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { localDateKey, type UsageStatsMap } from "../../background/usage-stats";
import { setUiLocaleOverride } from "../shared/i18n";
import { UsagePanel } from "./usage-panel";

function daysAgoKey(daysAgo: number): string {
  const now = new Date();
  return localDateKey(
    new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo),
  );
}

function sampleStats(): UsageStatsMap {
  return {
    [daysAgoKey(0)]: {
      total: {
        requests: 3,
        inputTokens: 1000,
        cachedTokens: 600,
        outputTokens: 200,
        localCacheHits: 5,
      },
      byService: {
        claude: {
          requests: 3,
          inputTokens: 1000,
          cachedTokens: 600,
          outputTokens: 200,
          localCacheHits: 5,
        },
      },
      byScene: {
        web: {
          requests: 2,
          inputTokens: 700,
          cachedTokens: 450,
          outputTokens: 140,
          localCacheHits: 5,
        },
        manga: {
          requests: 1,
          inputTokens: 300,
          cachedTokens: 150,
          outputTokens: 60,
          localCacheHits: 0,
        },
      },
    },
    [daysAgoKey(4)]: {
      total: {
        requests: 2,
        inputTokens: 500,
        cachedTokens: 250,
        outputTokens: 100,
        localCacheHits: 3,
      },
      byService: {
        gemini: {
          requests: 2,
          inputTokens: 500,
          cachedTokens: 250,
          outputTokens: 100,
          localCacheHits: 3,
        },
      },
      byScene: {
        pdf: {
          requests: 2,
          inputTokens: 500,
          cachedTokens: 250,
          outputTokens: 100,
          localCacheHits: 3,
        },
      },
    },
    [daysAgoKey(15)]: {
      total: {
        requests: 4,
        inputTokens: 2000,
        cachedTokens: 1000,
        outputTokens: 400,
        localCacheHits: 10,
      },
      byService: {
        "openai-compatible": {
          requests: 4,
          inputTokens: 2000,
          cachedTokens: 1000,
          outputTokens: 400,
          localCacheHits: 10,
        },
      },
      byScene: {
        assistant: {
          requests: 4,
          inputTokens: 2000,
          cachedTokens: 1000,
          outputTokens: 400,
          localCacheHits: 10,
        },
      },
    },
  };
}

beforeEach(() => {
  setUiLocaleOverride("zh-CN");
  browserMock.runtime.sendMessage.mockReset();
});

afterEach(() => {
  cleanup();
  setUiLocaleOverride("auto");
  vi.restoreAllMocks();
});

describe("UsagePanel", () => {
  it("loads stats, renders KPIs and service/scene breakdowns, and switches Today / 7d / 30d ranges", async () => {
    browserMock.runtime.sendMessage.mockResolvedValue(sampleStats());

    render(<UsagePanel />);

    // Default 7 Days: today (1200) + 4 days ago (600) = 1,800 total tokens
    await screen.findByText("1,800");
    expect(screen.getByText("5 次 API 请求")).toBeTruthy();
    expect(screen.getByText("56.7%")).toBeTruthy();
    expect(screen.getByText("Claude (Anthropic)")).toBeTruthy();
    expect(screen.getByText("Gemini (Google)")).toBeTruthy();
    expect(screen.getByText("网页翻译")).toBeTruthy();
    expect(screen.getByText("漫画翻译")).toBeTruthy();
    expect(screen.getByText("PDF 翻译")).toBeTruthy();

    // Switch to Today: 1,200 total tokens, 60.0% hit rate
    fireEvent.click(screen.getByRole("button", { name: "今日" }));
    expect(screen.getByText("1,200")).toBeTruthy();
    expect(screen.getByText("3 次 API 请求")).toBeTruthy();
    expect(screen.getAllByText("60.0%").length).toBeGreaterThan(0);

    // Switch to 30 Days: 1,200 + 600 + 2,400 = 4,200 total tokens
    fireEvent.click(screen.getByRole("button", { name: "近 30 天" }));
    expect(screen.getByText("4,200")).toBeTruthy();
    expect(screen.getByText("9 次 API 请求")).toBeTruthy();
    expect(screen.getByText("侧边栏 / AI 助手")).toBeTruthy();
  });

  it("refreshes stats and resets via inline 2-step confirmation without window.confirm", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    browserMock.runtime.sendMessage
      .mockResolvedValueOnce(sampleStats())
      .mockResolvedValueOnce(sampleStats())
      .mockResolvedValueOnce({ cleared: true });

    render(<UsagePanel />);
    await screen.findByText("1,800");

    // Refresh
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    await waitFor(() =>
      expect(browserMock.runtime.sendMessage).toHaveBeenCalledTimes(2),
    );
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "getUsageStats",
    });

    // Step 1 of reset: click Reset -> shows inline Confirm & Cancel, does NOT call clearUsageStats or window.confirm
    fireEvent.click(screen.getByRole("button", { name: "重置统计" }));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "确认清空" })).toBeTruthy();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledTimes(2);

    // Cancel aborts reset
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("button", { name: "确认清空" })).toBeNull();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledTimes(2);

    // Confirm clears stats
    fireEvent.click(screen.getByRole("button", { name: "重置统计" }));
    fireEvent.click(screen.getByRole("button", { name: "确认清空" }));
    await waitFor(() =>
      expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
        type: "clearUsageStats",
      }),
    );
    expect(confirmSpy).not.toHaveBeenCalled();
    await screen.findByText("已清空全部用量统计");
    expect(
      screen.getByText("当前时间范围内暂无 Token 用量记录"),
    ).toBeTruthy();
  });

  it("renders localized English UI strings when locale is en", async () => {
    setUiLocaleOverride("en");
    browserMock.runtime.sendMessage.mockResolvedValue({});

    render(<UsagePanel />);
    await screen.findByText("No token usage recorded for this range yet.");
    expect(
      screen.getByRole("heading", { name: "BYOK Token Usage & Prompt Cache" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Today" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "7 Days" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "30 Days" })).toBeTruthy();
  });

  it("ignores stale loadStats resolving after clearUsageStats and disables Confirm Reset while resetting", async () => {
    let resolveSlowRefresh!: (value: UsageStatsMap) => void;
    let resolveClear!: (value: { cleared: boolean }) => void;

    browserMock.runtime.sendMessage
      .mockResolvedValueOnce(sampleStats())
      .mockImplementationOnce(
        () =>
          new Promise<UsageStatsMap>((resolve) => {
            resolveSlowRefresh = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<{ cleared: boolean }>((resolve) => {
            resolveClear = resolve;
          }),
      );

    render(<UsagePanel />);
    await screen.findByText("1,800");

    // Open inline confirm first, then start a slow refresh, then confirm reset before refresh finishes.
    fireEvent.click(screen.getByRole("button", { name: "重置统计" }));
    fireEvent.click(screen.getByRole("button", { name: "刷新" }));
    const confirmBtn = screen.getByRole("button", {
      name: "确认清空",
    }) as HTMLButtonElement;
    fireEvent.click(confirmBtn);
    expect(confirmBtn.disabled).toBe(true);

    // Finish clear first, then resolve the older slow refresh afterwards.
    resolveClear({ cleared: true });
    await screen.findByText("已清空全部用量统计");

    resolveSlowRefresh(sampleStats());
    // Wait a tick and verify stale stats did NOT overwrite the cleared state.
    await new Promise((r) => setTimeout(r, 20));
    expect(
      screen.getByText("当前时间范围内暂无 Token 用量记录"),
    ).toBeTruthy();
    expect(screen.queryByText("1,800")).toBeNull();
  });
});
