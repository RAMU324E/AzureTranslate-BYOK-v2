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
  "openai-responses",
  "claude",
  "gemini",
]);

const LEGACY_PRESET_CLONES = new Set([
  "deepseek",
  "openrouter",
  "groq",
  "ollama",
  "custom-http",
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
    { value: "", label: "自动跟随当前 / 首个已配 Key 的 AI 服务" },
    ...Object.entries(config.services)
      .filter(([id, svc]) => {
        if (!AI_VISION_KINDS.has(svc.kind || id)) return false;
        if (
          LEGACY_PRESET_CLONES.has(id) &&
          !svc.enabled &&
          !svc.apiKey?.trim() &&
          !svc.baseUrl?.trim() &&
          config.manga.visionService !== id
        ) {
          return false;
        }
        return true;
      })
      .map(([id, svc]) => ({
        value: id,
        label: (svc as { name?: string }).name || serviceName(id),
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
        setCacheStatus(`已清除${label}漫画缓存（共 ${res.removed ?? 0} 页）`);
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
      <Card
        title="核心视觉引擎"
        subtitle="本地 RT-DETR v4-s INT8 气泡检测 + BYOK 多模态大模型精翻"
      >
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>启用漫画 / 图片视觉翻译</span>
              <small>在漫画站自动展示右侧贴边栏 M 按钮，也支持任意网页图片右键翻译</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={manga.enabled}
                label="启用漫画翻译"
                onChange={(enabled) => updateManga({ enabled })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-vision-service">视觉翻译服务</label>
              <small>支持 OpenAI 兼容、Claude、Gemini 多模态模型</small>
            </div>
            <div class="setting-row-control-wide">
              <Select
                id="manga-vision-service"
                value={manga.visionService}
                options={visionServiceOptions}
                onChange={(visionService) => updateManga({ visionService })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-direction">气泡排版方向</label>
              <small>默认自动保持原图横排/竖排方向，避免日漫与短信框错乱</small>
            </div>
            <div class="setting-row-control">
              <Select
                id="manga-direction"
                value={manga.direction}
                options={[
                  { value: "vertical", label: "智能竖排优先（日漫推荐）" },
                  { value: "horizontal", label: "强制横排（韩漫 / 美漫）" },
                  { value: "auto", label: "完全跟随原图方向" },
                ]}
                onChange={(direction) =>
                  updateManga({
                    direction: direction as MangaConfig["direction"],
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-preload-scope">章节预加载范围</label>
              <small>点击右侧贴边栏 M 按钮后提前并发翻译的章节范围</small>
            </div>
            <div class="setting-row-control">
              <Select
                id="manga-preload-scope"
                value={manga.preloadScreens}
                options={PRELOAD_SCOPE_OPTIONS}
                onChange={(preloadScreens) => updateManga({ preloadScreens })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-concurrency">最大并发图片数</label>
              <small>1–20，超长韩漫条漫会自动按权重限流防拥堵</small>
            </div>
            <div class="setting-row-control">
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
            </div>
          </div>
        </div>
      </Card>

      <Card title="字体与渲染样式">
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-font-family">漫画渲染字体</label>
            </div>
            <div class="setting-row-control-wide">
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
            </div>
          </div>
          {manga.fontFamily === "custom" && (
            <div class="setting-row">
              <div class="setting-row-label">
                <label for="manga-custom-font">自定义字体名称</label>
              </div>
              <div class="setting-row-control-wide">
                <input
                  id="manga-custom-font"
                  type="text"
                  placeholder="如：LXGW WenKai, Source Han Sans SC"
                  value={manga.customFont}
                  onInput={(e) =>
                    updateManga({ customFont: e.currentTarget.value })
                  }
                />
              </div>
            </div>
          )}
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="manga-font-scale">
                字号缩放比例（{Math.round(manga.fontScale * 100)}%）
              </label>
              <small>在自适应气泡字号基础上整体放大或缩小</small>
            </div>
            <div class="setting-row-control">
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
            </div>
          </div>
        </div>
      </Card>

      <Card
        title="站点白名单与漫画术语"
        subtitle="已内置 410+ 常见漫画站及 146 组站点专用选择器，以下可额外补充个人或自建站点"
      >
        <div class="form-stack">
          <Field
            label="自定义漫画站点白名单 / 排除（每行一个域名，支持 * 通配符，前缀 - 表示隐藏右侧贴边栏 M 按钮）"
            htmlFor="manga-custom-sites"
          >
            <textarea
              id="manga-custom-sites"
              placeholder={"comic.echooee.cc\n*.my-manga-site.com\n-news.example.com"}
              value={manga.customSites}
              onInput={(e) =>
                updateManga({ customSites: e.currentTarget.value })
              }
            />
          </Field>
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
        </div>
      </Card>

      <Card title="缓存与调试日志">
        <div class="form-stack">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>本地视觉翻译缓存</span>
              <small>持久化缓存在本地 IndexedDB（最多 200 页），翻错或换模型后可清除重翻</small>
            </div>
            <div class="byok-inline-actions">
              <Button onClick={() => void purgeCache(30 * 60 * 1000)}>
                清除近 30 分钟
              </Button>
              <Button variant="danger" onClick={() => void purgeCache(0)}>
                清空全部
              </Button>
            </div>
          </div>
          {cacheStatus && (
            <p class="ui-status ui-status-success">{cacheStatus}</p>
          )}

          <details class="ui-disclosure">
            <summary>BYOK 调试日志中心（已自动脱敏）</summary>
            <div class="ui-disclosure-body">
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
                label="同步写入本地 debug.log 文件（需已安装 native-asr 主机，自动 2MB 轮转）"
                onChange={(checked) => void toggleFileSink(checked)}
              />
              {fileSinkStatus && <p class="ui-status">{fileSinkStatus}</p>}
            </div>
          </details>
        </div>
      </Card>
    </div>
  );
}
