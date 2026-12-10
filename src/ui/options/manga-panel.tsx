import { useEffect, useState } from "preact/hooks";
import browser from "webextension-polyfill";

import type { KConfig } from "../../shared/k-types";
import type { MangaConfig } from "../../shared/types";
import { Button, Card, Field, Select, Toggle } from "../shared/components";
import { serviceName } from "../shared/i18n";
import type { KConfigUpdater } from "../shared/k-config";

interface MangaPanelProps {
  config: KConfig;
  onPatch: KConfigUpdater;
}

const FONT_PRESET_OPTIONS = [
  { value: "default", label: "思源黑体 / Noto Sans（推荐）" },
  { value: "rounded", label: "圆体（轻松日常漫）" },
  { value: "serif", label: "宋体 / 楷体（旁白古风）" },
  { value: "yahei", label: "微软雅黑 / 苹方" },
  { value: "custom", label: "自定义系统字体" },
];

const PRELOAD_SCOPE_OPTIONS = [
  { value: "all", label: "整章全量并发预加载（推荐）" },
  { value: "20", label: "前后 20 屏预加载" },
  { value: "10", label: "前后 10 屏预加载" },
  { value: "6", label: "前后 6 屏（轻量）" },
];

const AI_VISION_KINDS = new Set([
  "openai-compatible",
  "deepseek",
  "claude",
  "gemini",
  "openrouter",
  "groq",
  "ollama",
  "qwen",
  "kimi",
  "zhipu",
  "siliconcloud",
  "grok",
  "mistral",
  "doubao",
]);

export function MangaPanel({
  config,
  onPatch,
}: MangaPanelProps): preact.JSX.Element {
  const manga = config.manga;
  const [cacheStatus, setCacheStatus] = useState<string>("");
  const [logText, setLogText] = useState<string>("");
  const [fileSinkEnabled, setFileSinkEnabled] = useState<boolean>(false);
  const [fileSinkStatus, setFileSinkStatus] = useState<string>("");
  const [copyStatus, setCopyStatus] = useState<string>("");

  const updateManga = (patch: Partial<MangaConfig>): void => {
    void onPatch((current) => ({
      manga: { ...current.manga, ...patch },
    })).catch(console.error);
  };

  const loadDebugLogs = async (): Promise<void> => {
    try {
      const res = (await browser.runtime.sendMessage({
        type: "byok_debug_get",
      })) as
        | { ok?: boolean; text?: string; fileSinkEnabled?: boolean }
        | undefined;
      if (res?.ok) {
        setLogText(res.text || "");
        setFileSinkEnabled(Boolean(res.fileSinkEnabled));
      }
    } catch {
      // ignore in tests
    }
  };

  useEffect(() => {
    void loadDebugLogs();
  }, []);

  const visionServiceOptions = [
    { value: "", label: "自动跟随当前/首个已配 Key 的 AI 服务" },
    ...Object.entries(config.services)
      .filter(([id, svc]) => AI_VISION_KINDS.has(svc.kind || id))
      .map(([id]) => ({
        value: id,
        label: serviceName(id),
      })),
  ];

  const purgeCache = async (maxAgeMs: number): Promise<void> => {
    setCacheStatus("正在清理…");
    try {
      const res = (await browser.runtime.sendMessage({
        type: "byok_purge_manga_cache",
        maxAgeMs,
      })) as { ok?: boolean; removed?: number; error?: string } | undefined;
      if (res?.ok) {
        const label = maxAgeMs > 0 ? "最近 30 分钟" : "全部";
        setCacheStatus(`已清除 ${label}漫画缓存（共 ${res.removed ?? 0} 页）`);
      } else {
        setCacheStatus(res?.error || "清除失败");
      }
    } catch {
      setCacheStatus("清除失败");
    }
  };

  const toggleFileSink = async (enabled: boolean): Promise<void> => {
    setFileSinkStatus("正在检测 Native Host…");
    try {
      const res = (await browser.runtime.sendMessage({
        type: "byok_debug_file_toggle",
        enabled,
      })) as
        | {
            ok?: boolean;
            fileSinkEnabled?: boolean;
            logPath?: string;
            error?: string;
          }
        | undefined;
      setFileSinkEnabled(Boolean(res?.fileSinkEnabled));
      updateManga({ debugFileLog: Boolean(res?.fileSinkEnabled) });
      if (!enabled) {
        setFileSinkStatus("已关闭本地日志落盘");
      } else if (res?.ok) {
        setFileSinkStatus(`已开启，写入：${res.logPath || "debug.log"}`);
      } else {
        setFileSinkStatus(
          `未检测到 Native Host（请先运行 native-asr 安装脚本）：${res?.error || ""}`,
        );
      }
    } catch {
      setFileSinkEnabled(false);
      setFileSinkStatus("切换失败");
    }
  };

  return (
    <div class="options-stack">
      <Card title="核心设置与多模态模型">
        <div class="form-stack">
          <Toggle
            checked={manga.enabled}
            label="启用漫画 / 图片视觉翻译（RT-DETR v4-s INT8 本地检测 + BYOK 视觉精翻）"
            onChange={(enabled) => updateManga({ enabled })}
          />
          <div class="form-grid two-columns">
            <Field
              label="视觉翻译 AI 服务（支持 OpenAI / Claude / Gemini）"
              htmlFor="manga-vision-service"
            >
              <Select
                id="manga-vision-service"
                value={manga.visionService}
                options={visionServiceOptions}
                onChange={(visionService) => updateManga({ visionService })}
              />
            </Field>
            <Field label="气泡排版方向" htmlFor="manga-direction">
              <Select
                id="manga-direction"
                value={manga.direction}
                options={[
                  { value: "vertical", label: "智能竖排优先（日漫推荐）" },
                  { value: "horizontal", label: "强制横排（韩漫 / 美漫）" },
                ]}
                onChange={(direction) =>
                  updateManga({
                    direction: direction as "vertical" | "horizontal",
                  })
                }
              />
            </Field>
          </div>
        </div>
      </Card>

      <Card title="字体排版与并发预加载">
        <div class="form-grid two-columns">
          <Field label="漫画渲染字体" htmlFor="manga-font-family">
            <Select
              id="manga-font-family"
              value={manga.fontFamily}
              options={FONT_PRESET_OPTIONS}
              onChange={(fontFamily) =>
                updateManga({
                  fontFamily: fontFamily as MangaConfig["fontFamily"],
                })
              }
            />
          </Field>
          <Field
            label={`字号缩放比例（${Math.round(manga.fontScale * 100)}%）`}
            htmlFor="manga-font-scale"
          >
            <input
              id="manga-font-scale"
              type="range"
              min="0.75"
              max="1.35"
              step="0.05"
              value={manga.fontScale}
              onInput={(e) =>
                updateManga({ fontScale: Number(e.currentTarget.value) || 1 })
              }
            />
          </Field>
          {manga.fontFamily === "custom" && (
            <Field label="自定义字体名称" htmlFor="manga-custom-font">
              <input
                id="manga-custom-font"
                type="text"
                placeholder="如：LXGW WenKai, Source Han Sans SC"
                value={manga.customFont}
                onInput={(e) =>
                  updateManga({ customFont: e.currentTarget.value })
                }
              />
            </Field>
          )}
          <Field label="章节预加载范围" htmlFor="manga-preload-scope">
            <Select
              id="manga-preload-scope"
              value={manga.preloadScreens}
              options={PRELOAD_SCOPE_OPTIONS}
              onChange={(preloadScreens) => updateManga({ preloadScreens })}
            />
          </Field>
          <Field
            label="最大并发翻译图片数（长条漫自动降权至 4 路防拥堵）"
            htmlFor="manga-concurrency"
          >
            <input
              id="manga-concurrency"
              type="number"
              min="1"
              max="20"
              value={manga.concurrency}
              onInput={(e) => {
                const n = Number(e.currentTarget.value);
                if (Number.isFinite(n) && n >= 1 && n <= 20) {
                  updateManga({ concurrency: Math.round(n) });
                }
              }}
            />
          </Field>
        </div>
      </Card>

      <Card title="术语表与自定义漫画域名">
        <div class="form-stack">
          <Field
            label="漫画专属术语表 / 角色译名（每行一条：原文=译文，# 开头为注释）"
            htmlFor="manga-glossary"
          >
            <textarea
              id="manga-glossary"
              placeholder={"メイ=梅\n先輩=前辈"}
              value={manga.glossary}
              onInput={(e) => updateManga({ glossary: e.currentTarget.value })}
            />
          </Field>
          <Field
            label="自定义漫画站点白名单 / 排除（每行一个域名，支持 * 通配符，前缀 - 表示不显示蓝色 M 按钮）"
            htmlFor="manga-custom-sites"
          >
            <textarea
              id="manga-custom-sites"
              placeholder={"manga.example.com\n*.my-manga-site.com\n-news.example.com"}
              value={manga.customSites}
              onInput={(e) =>
                updateManga({ customSites: e.currentTarget.value })
              }
            />
          </Field>
        </div>
      </Card>

      <Card title="漫画视觉缓存管理">
        <div class="form-stack">
          <p class="ui-status">
            译文结果默认持久化缓存在本地 IndexedDB（最多 200 页）。若某页翻错或更换了模型，可快速清除最近 30 分钟缓存后重翻。
          </p>
          <div class="byok-inline-actions">
            <Button onClick={() => void purgeCache(30 * 60 * 1000)}>
              清除最近 30 分钟缓存
            </Button>
            <Button variant="danger" onClick={() => void purgeCache(0)}>
              清除全部漫画缓存
            </Button>
          </div>
          {cacheStatus && <p class="ui-status ui-status-success">{cacheStatus}</p>}
        </div>
      </Card>

      <Card title="BYOK 调试日志中心（已自动脱敏）">
        <div class="form-stack">
          <p class="ui-status">
            自动记录 VLM 耗时、超时重试、防盗链 DNR 自愈与页面状态；所有 API Key、Token 与密钥字段均自动打码。
          </p>
          <div class="byok-inline-actions">
            <Button onClick={() => void loadDebugLogs()}>刷新日志</Button>
            <Button
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(logText || "(暂无日志)")
                  .then(() => setCopyStatus("已复制"))
                  .catch(() => setCopyStatus("复制失败"));
              }}
            >
              复制日志
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                void browser.runtime
                  .sendMessage({ type: "byok_debug_clear" })
                  .then(() => {
                    setLogText("");
                    setCopyStatus("已清空");
                  })
                  .catch(() => undefined);
              }}
            >
              清空日志
            </Button>
            {copyStatus && <span class="ui-status">{copyStatus}</span>}
          </div>
          <pre class="byok-log-box">{logText || "暂无调试日志"}</pre>
          <Toggle
            checked={fileSinkEnabled}
            label="同步写入本地 debug.log 文件（需已安装 native-asr 本地主机，自动 2MB 轮转）"
            onChange={(checked) => void toggleFileSink(checked)}
          />
          {fileSinkStatus && <p class="ui-status">{fileSinkStatus}</p>}
        </div>
      </Card>
    </div>
  );
}
