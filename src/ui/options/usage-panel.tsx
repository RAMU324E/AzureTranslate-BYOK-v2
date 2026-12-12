import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";

import {
  computePromptCacheHitRate,
  summarizeUsageRange,
  type UsageBucket,
  type UsageScene,
  type UsageStatsMap,
} from "../../background/usage-stats";
import { sendToBackground } from "../../shared/messages";
import { Button } from "../shared/components";
import { currentUiLocale, serviceName, type UiLocale } from "../shared/i18n";

type RangeDays = 1 | 7 | 30;

export interface UsagePanelProps {
  /** Optional map of custom service ids to user-configured display names. */
  serviceNames?: Record<string, string>;
}

interface UsagePanelCopy {
  title: string;
  subtitle: string;
  rangeToday: string;
  range7d: string;
  range30d: string;
  refresh: string;
  reset: string;
  confirmReset: string;
  cancel: string;
  loading: string;
  loadFailed: string;
  resetDone: string;
  resetFailed: string;
  empty: string;
  kpiTotalTokens: string;
  kpiRequests: (count: string) => string;
  kpiBreakdown: string;
  kpiInput: string;
  kpiCached: string;
  kpiOutput: string;
  kpiCacheHitRate: string;
  kpiCacheHitHint: string;
  kpiLocalCacheHits: string;
  kpiLocalCacheHint: string;
  byServiceTitle: string;
  bySceneTitle: string;
  colService: string;
  colScene: string;
  colRequests: string;
  colInput: string;
  colCached: string;
  colHitRate: string;
  colOutput: string;
  colLocalHits: string;
  scenes: Record<UsageScene, string>;
}

const COPY: Record<UiLocale, UsagePanelCopy> = {
  "zh-CN": {
    title: "BYOK Token 用量与缓存命中率",
    subtitle: "统计近 30 天本地记录的 AI 请求 Token 消耗、Prompt Cache 与本地缓存命中",
    rangeToday: "今日",
    range7d: "近 7 天",
    range30d: "近 30 天",
    refresh: "刷新",
    reset: "重置统计",
    confirmReset: "确认清空",
    cancel: "取消",
    loading: "正在加载用量统计…",
    loadFailed: "读取用量统计失败",
    resetDone: "已清空全部用量统计",
    resetFailed: "清空用量统计失败",
    empty: "当前时间范围内暂无 Token 用量记录",
    kpiTotalTokens: "总 Token",
    kpiRequests: (count) => `${count} 次 API 请求`,
    kpiBreakdown: "输入 / 缓存 / 输出",
    kpiInput: "输入",
    kpiCached: "缓存命中",
    kpiOutput: "输出",
    kpiCacheHitRate: "Prompt 缓存命中率",
    kpiCacheHitHint: "缓存 Token / 总输入 Token",
    kpiLocalCacheHits: "本地缓存命中",
    kpiLocalCacheHint: "免请求直出段落数",
    byServiceTitle: "按翻译服务",
    bySceneTitle: "按使用场景",
    colService: "服务",
    colScene: "场景",
    colRequests: "请求数",
    colInput: "输入",
    colCached: "缓存",
    colHitRate: "命中率",
    colOutput: "输出",
    colLocalHits: "本地命中",
    scenes: {
      web: "网页翻译",
      manga: "漫画翻译",
      subtitle: "视频/字幕",
      pdf: "PDF 翻译",
      epub: "EPUB 电子书",
      assistant: "侧边栏 / AI 助手",
    },
  },
  "zh-TW": {
    title: "BYOK Token 用量與快取命中率",
    subtitle: "統計近 30 天本機記錄的 AI 請求 Token 消耗、Prompt Cache 與本機快取命中",
    rangeToday: "今日",
    range7d: "近 7 天",
    range30d: "近 30 天",
    refresh: "重新整理",
    reset: "重設統計",
    confirmReset: "確認清除",
    cancel: "取消",
    loading: "正在載入用量統計…",
    loadFailed: "讀取用量統計失敗",
    resetDone: "已清除全部用量統計",
    resetFailed: "清除用量統計失敗",
    empty: "目前時間範圍內尚無 Token 用量記錄",
    kpiTotalTokens: "總 Token",
    kpiRequests: (count) => `${count} 次 API 請求`,
    kpiBreakdown: "輸入 / 快取 / 輸出",
    kpiInput: "輸入",
    kpiCached: "快取命中",
    kpiOutput: "輸出",
    kpiCacheHitRate: "Prompt 快取命中率",
    kpiCacheHitHint: "快取 Token / 總輸入 Token",
    kpiLocalCacheHits: "本機快取命中",
    kpiLocalCacheHint: "免請求直出段落數",
    byServiceTitle: "依翻譯服務",
    bySceneTitle: "依使用場景",
    colService: "服務",
    colScene: "場景",
    colRequests: "請求數",
    colInput: "輸入",
    colCached: "快取",
    colHitRate: "命中率",
    colOutput: "輸出",
    colLocalHits: "本機命中",
    scenes: {
      web: "網頁翻譯",
      manga: "漫畫翻譯",
      subtitle: "影片/字幕",
      pdf: "PDF 翻譯",
      epub: "EPUB 電子書",
      assistant: "側邊欄 / AI 助手",
    },
  },
  ja: {
    title: "BYOK トークン使用量・キャッシュ命中率",
    subtitle: "直近 30 日間の AI トークン消費、Prompt Cache、ローカルキャッシュ命中を集計します",
    rangeToday: "今日",
    range7d: "7 日間",
    range30d: "30 日間",
    refresh: "更新",
    reset: "リセット",
    confirmReset: "消去を確定",
    cancel: "キャンセル",
    loading: "使用量を読み込み中…",
    loadFailed: "使用量の読み込みに失敗しました",
    resetDone: "すべての使用量統計を消去しました",
    resetFailed: "使用量統計の消去に失敗しました",
    empty: "この期間の使用量データはまだありません",
    kpiTotalTokens: "合計トークン",
    kpiRequests: (count) => `${count} 回の API リクエスト`,
    kpiBreakdown: "入力 / キャッシュ / 出力",
    kpiInput: "入力",
    kpiCached: "キャッシュ",
    kpiOutput: "出力",
    kpiCacheHitRate: "Prompt キャッシュ率",
    kpiCacheHitHint: "キャッシュ / 総入力トークン",
    kpiLocalCacheHits: "ローカルキャッシュ",
    kpiLocalCacheHint: "API 不要で返却した段落数",
    byServiceTitle: "サービス別",
    bySceneTitle: "シーン別",
    colService: "サービス",
    colScene: "シーン",
    colRequests: "回数",
    colInput: "入力",
    colCached: "キャッシュ",
    colHitRate: "命中率",
    colOutput: "出力",
    colLocalHits: "ローカル",
    scenes: {
      web: "Web 翻訳",
      manga: "マンガ翻訳",
      subtitle: "字幕翻訳",
      pdf: "PDF 翻訳",
      epub: "EPUB 翻訳",
      assistant: "サイドパネル / AI",
    },
  },
  en: {
    title: "BYOK Token Usage & Prompt Cache",
    subtitle: "Rolling 30-day token accounting, prompt cache hit rate, and local translation cache hits",
    rangeToday: "Today",
    range7d: "7 Days",
    range30d: "30 Days",
    refresh: "Refresh",
    reset: "Reset",
    confirmReset: "Confirm Reset",
    cancel: "Cancel",
    loading: "Loading usage statistics…",
    loadFailed: "Failed to load usage statistics",
    resetDone: "Usage statistics cleared",
    resetFailed: "Failed to clear usage statistics",
    empty: "No token usage recorded for this range yet.",
    kpiTotalTokens: "Total Tokens",
    kpiRequests: (count) => `${count} API requests`,
    kpiBreakdown: "Input / Cached / Output",
    kpiInput: "Input",
    kpiCached: "Cached",
    kpiOutput: "Output",
    kpiCacheHitRate: "Prompt Cache Hit Rate",
    kpiCacheHitHint: "Cached / Total Input Tokens",
    kpiLocalCacheHits: "Local Cache Hits",
    kpiLocalCacheHint: "Paragraphs served without API call",
    byServiceTitle: "By Service",
    bySceneTitle: "By Scene",
    colService: "Service",
    colScene: "Scene",
    colRequests: "Requests",
    colInput: "Input",
    colCached: "Cached",
    colHitRate: "Hit Rate",
    colOutput: "Output",
    colLocalHits: "Local Hits",
    scenes: {
      web: "Web Page",
      manga: "Manga",
      subtitle: "Subtitle",
      pdf: "PDF",
      epub: "EPUB",
      assistant: "Assistant",
    },
  },
};

function fmtNum(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("en-US");
}

function fmtPercent(cachedTokens: number, inputTokens: number): string {
  if (inputTokens <= 0) return "0.0%";
  const pct = computePromptCacheHitRate(cachedTokens, inputTokens) * 100;
  return `${pct.toFixed(1)}%`;
}

function bucketScore(bucket: UsageBucket): number {
  return (
    (bucket.inputTokens + bucket.outputTokens) * 1000 +
    bucket.requests * 10 +
    bucket.localCacheHits
  );
}

const kpiGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
  gap: "10px",
  marginBottom: "16px",
} as const;

const kpiTileStyle = {
  padding: "11px 12px",
  borderRadius: "var(--ui-radius)",
  border: "1px solid var(--ui-border)",
  background: "var(--ui-surface)",
  display: "flex",
  flexDirection: "column",
  gap: "4px",
  minWidth: 0,
} as const;

const kpiLabelStyle = {
  fontSize: "11.5px",
  color: "var(--ui-muted)",
  fontWeight: 500,
} as const;

const kpiValueStyle = {
  fontSize: "18px",
  fontWeight: 650,
  color: "var(--ui-text)",
  fontVariantNumeric: "tabular-nums",
  lineHeight: 1.25,
} as const;

const kpiSubStyle = {
  fontSize: "11.5px",
  color: "var(--ui-text-secondary)",
  fontVariantNumeric: "tabular-nums",
} as const;

const tableWrapStyle = {
  width: "100%",
  overflowX: "auto",
  border: "1px solid var(--ui-border)",
  borderRadius: "var(--ui-radius)",
  background: "var(--ui-surface)",
} as const;

const tableStyle = {
  width: "100%",
  borderCollapse: "collapse",
  fontSize: "12.5px",
  fontVariantNumeric: "tabular-nums",
} as const;

const thStyle = {
  textAlign: "right",
  padding: "7px 10px",
  fontSize: "11.5px",
  fontWeight: 600,
  color: "var(--ui-muted)",
  borderBottom: "1px solid var(--ui-border)",
  background: "var(--ui-surface-subtle)",
  whiteSpace: "nowrap",
} as const;

const thLeftStyle = {
  ...thStyle,
  textAlign: "left",
} as const;

const tdStyle = {
  textAlign: "right",
  padding: "7px 10px",
  borderBottom: "1px solid var(--ui-border)",
  color: "var(--ui-text-secondary)",
  whiteSpace: "nowrap",
} as const;

const tdLeftStyle = {
  ...tdStyle,
  textAlign: "left",
  color: "var(--ui-text)",
  fontWeight: 500,
} as const;

interface BreakdownTableProps {
  title: string;
  nameHeader: string;
  rows: Array<{ key: string; label: string; bucket: UsageBucket }>;
  copy: UsagePanelCopy;
}

function BreakdownTable({
  title,
  nameHeader,
  rows,
  copy,
}: BreakdownTableProps): JSX.Element | null {
  if (!rows.length) return null;
  return (
    <div style={{ marginTop: "14px" }}>
      <h3
        style={{
          margin: "0 0 8px",
          fontSize: "12.5px",
          fontWeight: 600,
          color: "var(--ui-text-secondary)",
        }}
      >
        {title}
      </h3>
      <div style={tableWrapStyle}>
        <table style={tableStyle}>
          <thead>
            <tr>
              <th style={thLeftStyle}>{nameHeader}</th>
              <th style={thStyle}>{copy.colRequests}</th>
              <th style={thStyle}>{copy.colInput}</th>
              <th style={thStyle}>{copy.colCached}</th>
              <th style={thStyle}>{copy.colHitRate}</th>
              <th style={thStyle}>{copy.colOutput}</th>
              <th style={thStyle}>{copy.colLocalHits}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ key, label, bucket }, index) => {
              const isLast = index === rows.length - 1;
              const cellStyle = isLast
                ? { ...tdStyle, borderBottom: "none" }
                : tdStyle;
              const firstCellStyle = isLast
                ? { ...tdLeftStyle, borderBottom: "none" }
                : tdLeftStyle;
              return (
                <tr key={key}>
                  <td style={firstCellStyle}>{label}</td>
                  <td style={cellStyle}>{fmtNum(bucket.requests)}</td>
                  <td style={cellStyle}>{fmtNum(bucket.inputTokens)}</td>
                  <td style={cellStyle}>{fmtNum(bucket.cachedTokens)}</td>
                  <td
                    style={{
                      ...cellStyle,
                      color:
                        bucket.cachedTokens > 0
                          ? "var(--ui-accent)"
                          : "var(--ui-muted)",
                      fontWeight: bucket.cachedTokens > 0 ? 600 : 400,
                    }}
                  >
                    {fmtPercent(bucket.cachedTokens, bucket.inputTokens)}
                  </td>
                  <td style={cellStyle}>{fmtNum(bucket.outputTokens)}</td>
                  <td style={cellStyle}>{fmtNum(bucket.localCacheHits)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Self-contained BYOK token usage and Prompt Cache dashboard card for Options DataPanel. */
export function UsagePanel({
  serviceNames,
}: UsagePanelProps = {}): JSX.Element {
  const locale = currentUiLocale();
  const copy = COPY[locale] ?? COPY.en;

  const [stats, setStats] = useState<UsageStatsMap>({});
  const [days, setDays] = useState<RangeDays>(7);
  const [loading, setLoading] = useState(true);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [status, setStatus] = useState<{
    kind: "info" | "success" | "error";
    text: string;
  }>();

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadStats = useCallback(async () => {
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const data = await sendToBackground({ type: "getUsageStats" });
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setStats(data && typeof data === "object" ? data : {});
      setStatus((prev) => (prev?.kind === "error" ? undefined : prev));
    } catch {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setStatus({ kind: "error", text: copy.loadFailed });
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [copy.loadFailed]);

  useEffect(() => {
    void loadStats();
  }, [loadStats]);

  const handleConfirmReset = async (): Promise<void> => {
    if (resetting) return;
    const seq = ++requestSeqRef.current;
    setResetting(true);
    setLoading(false);
    try {
      await sendToBackground({ type: "clearUsageStats" });
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setStats({});
      setConfirmingReset(false);
      setStatus({ kind: "success", text: copy.resetDone });
    } catch {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setConfirmingReset(false);
      setStatus({ kind: "error", text: copy.resetFailed });
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        setResetting(false);
      }
    }
  };

  const summary = useMemo(
    () => summarizeUsageRange(stats, days),
    [stats, days],
  );

  const serviceRows = useMemo(
    () =>
      Object.entries(summary.byService)
        .filter(([, bucket]) => bucketScore(bucket) > 0)
        .sort(([, a], [, b]) => bucketScore(b) - bucketScore(a))
        .map(([id, bucket]) => ({
          key: id,
          label: serviceNames?.[id] || serviceName(id, locale),
          bucket,
        })),
    [summary.byService, serviceNames, locale],
  );

  const sceneRows = useMemo(
    () =>
      (Object.entries(summary.byScene) as Array<[UsageScene, UsageBucket]>)
        .filter(([, bucket]) => bucket && bucketScore(bucket) > 0)
        .sort(([, a], [, b]) => bucketScore(b) - bucketScore(a))
        .map(([scene, bucket]) => ({
          key: scene,
          label: copy.scenes[scene] ?? scene,
          bucket,
        })),
    [summary.byScene, copy.scenes],
  );

  const hasData =
    summary.total.requests > 0 ||
    summary.totalTokens > 0 ||
    summary.total.localCacheHits > 0;

  return (
    <section
      class="ui-card setting-card byok-usage-card"
      data-testid="byok-usage-panel"
    >
      <header class="ui-card-header">
        <div>
          <h2>{copy.title}</h2>
          <p class="ui-card-subtitle">{copy.subtitle}</p>
        </div>
        <div class="inline-actions">
          <div class="segmented" role="group" aria-label={copy.title}>
            {(
              [
                [1, copy.rangeToday],
                [7, copy.range7d],
                [30, copy.range30d],
              ] as const
            ).map(([range, label]) => (
              <button
                key={range}
                type="button"
                aria-pressed={days === range}
                onClick={() => setDays(range)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div style={kpiGridStyle}>
        <div
          style={{
            ...kpiTileStyle,
            borderColor: "var(--ui-accent)",
            background: "var(--ui-accent-soft)",
          }}
        >
          <span style={kpiLabelStyle}>{copy.kpiTotalTokens}</span>
          <span style={{ ...kpiValueStyle, color: "var(--ui-accent)" }}>
            {fmtNum(summary.totalTokens)}
          </span>
          <span style={kpiSubStyle}>
            {copy.kpiRequests(fmtNum(summary.total.requests))}
          </span>
        </div>

        <div style={kpiTileStyle}>
          <span style={kpiLabelStyle}>{copy.kpiBreakdown}</span>
          <span
            style={{
              ...kpiSubStyle,
              display: "flex",
              flexDirection: "column",
              gap: "2px",
              marginTop: "2px",
            }}
          >
            <span>
              {copy.kpiInput}: <strong>{fmtNum(summary.total.inputTokens)}</strong>
            </span>
            <span>
              {copy.kpiCached}:{" "}
              <strong style={{ color: "var(--ui-accent)" }}>
                {fmtNum(summary.total.cachedTokens)}
              </strong>
            </span>
            <span>
              {copy.kpiOutput}:{" "}
              <strong>{fmtNum(summary.total.outputTokens)}</strong>
            </span>
          </span>
        </div>

        <div style={kpiTileStyle}>
          <span style={kpiLabelStyle}>{copy.kpiCacheHitRate}</span>
          <span style={{ ...kpiValueStyle, color: "var(--ui-accent)" }}>
            {fmtPercent(summary.total.cachedTokens, summary.total.inputTokens)}
          </span>
          <div
            aria-hidden="true"
            style={{
              height: "4px",
              borderRadius: "999px",
              background: "var(--ui-surface-subtle)",
              overflow: "hidden",
              marginTop: "2px",
            }}
          >
            <div
              style={{
                width: `${Math.min(100, Math.max(0, summary.promptCacheHitPercent))}%`,
                height: "100%",
                background: "var(--ui-accent)",
                borderRadius: "999px",
                transition: "width 180ms ease",
              }}
            />
          </div>
          <span style={kpiSubStyle}>{copy.kpiCacheHitHint}</span>
        </div>

        <div style={kpiTileStyle}>
          <span style={kpiLabelStyle}>{copy.kpiLocalCacheHits}</span>
          <span style={kpiValueStyle}>
            {fmtNum(summary.total.localCacheHits)}
          </span>
          <span style={kpiSubStyle}>{copy.kpiLocalCacheHint}</span>
        </div>
      </div>

      {loading && !hasData ? (
        <p class="ui-status">{copy.loading}</p>
      ) : !hasData ? (
        <p class="ui-status">{copy.empty}</p>
      ) : (
        <>
          <BreakdownTable
            title={copy.byServiceTitle}
            nameHeader={copy.colService}
            rows={serviceRows}
            copy={copy}
          />
          <BreakdownTable
            title={copy.bySceneTitle}
            nameHeader={copy.colScene}
            rows={sceneRows}
            copy={copy}
          />
        </>
      )}

      <div
        class="inline-actions"
        style={{
          marginTop: "14px",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div>
          {status && (
            <p
              class={
                status.kind === "error"
                  ? "ui-status ui-status-error"
                  : status.kind === "success"
                    ? "ui-status ui-status-success"
                    : "ui-status"
              }
            >
              {status.text}
            </p>
          )}
        </div>

        <div class="inline-actions">
          <Button
            variant="secondary"
            disabled={loading || resetting}
            onClick={() => void loadStats()}
          >
            {copy.refresh}
          </Button>
          {confirmingReset ? (
            <>
              <Button
                variant="danger"
                disabled={resetting}
                onClick={() => void handleConfirmReset()}
              >
                {copy.confirmReset}
              </Button>
              <Button
                variant="quiet"
                disabled={resetting}
                onClick={() => setConfirmingReset(false)}
              >
                {copy.cancel}
              </Button>
            </>
          ) : (
            <Button
              variant="danger"
              disabled={loading || resetting}
              onClick={() => setConfirmingReset(true)}
            >
              {copy.reset}
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}
