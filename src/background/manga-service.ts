/**
 * Background orchestrator for BYOK Manga Visual Translation:
 * - Single-instance MV3 Offscreen Document lifecycle guard
 * - Big-3 Vision API endpoint resolver (OpenAI Compatible / Claude / Gemini)
 * - Anti-hotlink image fetcher with dynamic 403/401 session DNR Referer self-healing (IDs 9501..9530)
 * - 30-min / full manga cache purge (IndexedDB + chapterMemories + open-tab broadcast)
 * - Sanitized BYOK Debug Log Center + optional Native Host file sink
 * - Right-click context menu ("翻译图片 / 还原图片")
 */

import browser from "webextension-polyfill";

import { loadConfig } from "../shared/config";
import type { Config, ServiceConfig } from "../shared/types";
import {
  appendByokLog,
  clearByokLogs,
  getByokLogs,
  probeByokFileSink,
  setByokFileSink,
} from "../shared/byok-debug";
import { getPreset } from "./services/presets";

const OFFSCREEN_PATH = "src/offscreen/offscreen.html";
const MANGA_CONTEXT_MENU_ID = "byok-translate-image";
const DYNAMIC_DNR_MIN = 9501;
const DYNAMIC_DNR_MAX = 9530;
let nextDynamicDnrId = DYNAMIC_DNR_MIN;
const dynamicDnrHostMap = new Map<string, number>();

let offscreenCreating: Promise<void> | null = null;

export async function ensureOffscreenDocument(): Promise<void> {
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_PATH);
  const runtimeAny = chrome.runtime as unknown as {
    getContexts?: (filter: {
      contextTypes?: string[];
      documentUrls?: string[];
    }) => Promise<unknown[]>;
  };

  if (typeof runtimeAny.getContexts === "function") {
    const existing = await runtimeAny.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [offscreenUrl],
    });
    if (existing.length > 0) return;
  }

  if (offscreenCreating) {
    await offscreenCreating;
    return;
  }

  offscreenCreating = (async () => {
    try {
      await chrome.offscreen.createDocument({
        url: OFFSCREEN_PATH,
        reasons: ["DOM_PARSER" as chrome.offscreen.Reason, "BLOBS" as chrome.offscreen.Reason],
        justification:
          "Run local RT-DETR manga text detection, Canvas rendering, and IndexedDB caching.",
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.toLowerCase().includes("only a single offscreen")) {
        throw err;
      }
    }
  })().finally(() => {
    offscreenCreating = null;
  });

  await offscreenCreating;
}

export interface ResolvedVisionConfig {
  providerKind: "openai-compatible" | "openai-responses" | "claude" | "gemini";
  apiUrl: string;
  key: string;
  model: string;
  targetLang: string;
  reasoningEffort: string;
  mangaGlossary: string;
}

function joinOpenAiEndpoint(baseUrl: string, apiPath?: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (/\/chat\/completions$/i.test(base)) return base;
  const path = (apiPath || "/chat/completions").trim();
  const norm = path.startsWith("/") ? path : `/${path}`;
  if (base.endsWith(norm)) return base;
  return `${base}${norm}`;
}

function joinOpenAiResponsesEndpoint(baseUrl: string, apiPath?: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  if (/\/responses$/i.test(base)) return base;
  const path = (apiPath || "/responses").trim();
  const norm = path.startsWith("/") ? path : `/${path}`;
  if (base.endsWith(norm)) return base;
  return `${base}${norm}`;
}

function joinClaudeEndpoint(baseUrl?: string): string {
  const base = (baseUrl || "https://api.anthropic.com/v1").trim().replace(/\/+$/, "");
  if (/\/messages$/i.test(base)) return base;
  return `${base}/messages`;
}

function joinGeminiEndpoint(baseUrl: string | undefined, model: string): string {
  const base = (
    baseUrl || "https://generativelanguage.googleapis.com/v1beta/models"
  )
    .trim()
    .replace(/\/+$/, "");
  if (base.includes(":generateContent")) return base;
  const encodedModel = encodeURIComponent(model);
  if (/\/models$/i.test(base)) {
    return `${base}/${encodedModel}:generateContent`;
  }
  return `${base}/models/${encodedModel}:generateContent`;
}

function isAiVisionCandidate(id: string, svc: ServiceConfig): boolean {
  const kind = svc.kind || id;
  if (
    kind === "claude" ||
    kind === "gemini" ||
    kind === "openai-compatible" ||
    kind === "openai-responses" ||
    kind === "azure-openai"
  ) {
    return true;
  }
  return Boolean(getPreset(id) ?? getPreset(kind));
}

export function resolveVisionConfig(config: Config): ResolvedVisionConfig | null {
  const preferredOrder = [
    config.manga.visionService,
    config.service,
    "openai-compatible",
    "openai-responses",
    "gemini",
    "claude",
  ].filter(Boolean);

  let chosenId = "";
  let chosenSvc: ServiceConfig | undefined;

  for (const id of preferredOrder) {
    const svc = config.services[id];
    if (!svc || !isAiVisionCandidate(id, svc)) continue;
    const isOllama = id === "ollama" || String(svc.kind || "") === "ollama";
    const explicitlyChosen =
      id === config.manga.visionService || id === config.service;
    if (svc.apiKey?.trim() || (isOllama && (explicitlyChosen || svc.enabled))) {
      chosenId = id;
      chosenSvc = svc;
      break;
    }
  }

  if (!chosenSvc) {
    // Fallback: scan all services for any AI provider with an API key
    for (const [id, svc] of Object.entries(config.services)) {
      if (isAiVisionCandidate(id, svc) && svc.apiKey?.trim()) {
        chosenId = id;
        chosenSvc = svc;
        break;
      }
    }
  }

  if (!chosenSvc) {
    // Final fallback: enabled keyless local Ollama
    const ollamaSvc = config.services.ollama;
    if (ollamaSvc && ollamaSvc.enabled === true) {
      chosenId = "ollama";
      chosenSvc = ollamaSvc;
    }
  }

  if (!chosenSvc) return null;

  const kind = chosenSvc.kind || chosenId;
  const targetLang = config.targetLanguage || "zh-CN";
  const effort = chosenSvc.reasoningEffort || "medium";
  const mangaGlossary = config.manga.glossary || "";

  if (kind === "claude") {
    const model = chosenSvc.model?.trim() || "claude-sonnet-4-20250514";
    return {
      providerKind: "claude",
      apiUrl: joinClaudeEndpoint(chosenSvc.baseUrl),
      key: chosenSvc.apiKey?.trim() || "",
      model,
      targetLang,
      reasoningEffort: effort,
      mangaGlossary,
    };
  }

  if (kind === "gemini") {
    const model = chosenSvc.model?.trim() || "gemini-2.5-flash";
    return {
      providerKind: "gemini",
      apiUrl: joinGeminiEndpoint(chosenSvc.baseUrl, model),
      key: chosenSvc.apiKey?.trim() || "",
      model,
      targetLang,
      reasoningEffort: effort,
      mangaGlossary,
    };
  }

  if (kind === "openai-responses") {
    const baseUrl =
      chosenSvc.baseUrl?.trim() || "https://api.openai.com/v1";
    const model = chosenSvc.model?.trim() || "gpt-5-mini";
    return {
      providerKind: "openai-responses",
      apiUrl: joinOpenAiResponsesEndpoint(baseUrl, chosenSvc.apiPath),
      key: chosenSvc.apiKey?.trim() || "",
      model,
      targetLang,
      reasoningEffort: effort,
      mangaGlossary,
    };
  }

  const preset = getPreset(chosenId) ?? getPreset(kind);
  const baseUrl =
    chosenSvc.baseUrl?.trim() ||
    preset?.baseUrl ||
    "https://api.openai.com/v1";
  const model =
    chosenSvc.model?.trim() ||
    preset?.defaultModel ||
    "gpt-4o-mini";

  return {
    providerKind: "openai-compatible",
    apiUrl: joinOpenAiEndpoint(baseUrl, chosenSvc.apiPath),
    key: chosenSvc.apiKey?.trim() || "",
    model,
    targetLang,
    reasoningEffort: effort,
    mangaGlossary,
  };
}

/**
 * Dynamically install a rolling session DNR Referer rule (9501..9530) when an image CDN
 * rejects extension background fetch with 403/401 hotlink protection.
 */
async function installDynamicRefererRule(
  imageUrl: string,
  pageReferer: string,
): Promise<boolean> {
  if (!chrome.declarativeNetRequest?.updateSessionRules) return false;
  try {
    const imgHost = new URL(imageUrl).hostname;
    const refUrl = new URL(pageReferer);
    if (!imgHost || (refUrl.protocol !== "http:" && refUrl.protocol !== "https:")) {
      return false;
    }
    const cleanReferer = `${refUrl.origin}/`;
    let ruleId = dynamicDnrHostMap.get(imgHost);
    if (!ruleId) {
      ruleId = nextDynamicDnrId++;
      if (nextDynamicDnrId > DYNAMIC_DNR_MAX) nextDynamicDnrId = DYNAMIC_DNR_MIN;
      dynamicDnrHostMap.set(imgHost, ruleId);
    }
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [ruleId],
      addRules: [
        {
          id: ruleId,
          priority: 2,
          action: {
            type: chrome.declarativeNetRequest.RuleActionType.MODIFY_HEADERS,
            requestHeaders: [
              {
                header: "Referer",
                operation: chrome.declarativeNetRequest.HeaderOperation.SET,
                value: cleanReferer,
              },
            ],
          },
          condition: {
            urlFilter: `||${imgHost}/`,
            resourceTypes: [
              chrome.declarativeNetRequest.ResourceType.XMLHTTPREQUEST,
              chrome.declarativeNetRequest.ResourceType.IMAGE,
              chrome.declarativeNetRequest.ResourceType.OTHER,
            ],
          },
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const mime = blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg";
  return `data:${mime};base64,${btoa(binary)}`;
}

export async function fetchImageWithAntiHotlink(
  imageUrl: string,
  pageReferer?: string,
): Promise<string> {
  if (imageUrl.startsWith("data:image/")) return imageUrl;

  const tryFetch = async (cacheMode: RequestCache = "force-cache") => {
    const resp = await fetch(imageUrl, {
      credentials: "include",
      cache: cacheMode,
    });
    return resp;
  };

  let resp = await tryFetch("force-cache");
  if ((resp.status === 403 || resp.status === 401) && pageReferer) {
    const installed = await installDynamicRefererRule(imageUrl, pageReferer);
    if (installed) {
      void appendByokLog(
        "info",
        "manga:dnr",
        `403/401 self-heal DNR Referer installed for ${new URL(imageUrl).hostname}`,
      );
      resp = await tryFetch("reload");
    }
  }

  if (!resp.ok) {
    throw new Error(`Image fetch failed (${resp.status})`);
  }
  const blob = await resp.blob();
  if (!blob.size) throw new Error("Empty image response");
  return blobToDataUrl(blob);
}

let contextMenuRegisterChain: Promise<void> = Promise.resolve();

export function registerMangaContextMenu(): Promise<void> {
  contextMenuRegisterChain = contextMenuRegisterChain
    .catch(() => undefined)
    .then(
      () =>
        new Promise<void>((resolve) => {
          try {
            if (!chrome.contextMenus?.create) {
              resolve();
              return;
            }
            const createItem = () => {
              try {
                chrome.contextMenus.create(
                  {
                    id: MANGA_CONTEXT_MENU_ID,
                    title: "翻译图片 / 还原图片",
                    contexts: ["image"],
                  },
                  () => {
                    void chrome.runtime?.lastError;
                    resolve();
                  },
                );
              } catch {
                resolve();
              }
            };
            if (typeof chrome.contextMenus.remove === "function") {
              chrome.contextMenus.remove(MANGA_CONTEXT_MENU_ID, () => {
                void chrome.runtime?.lastError;
                createItem();
              });
            } else {
              createItem();
            }
          } catch {
            resolve();
          }
        }),
    );
  return contextMenuRegisterChain;
}

export function registerMangaBackgroundHandlers(): void {
  void registerMangaContextMenu();

  try {
    chrome.contextMenus?.onClicked?.addListener((info, tab) => {
      const clickInfo = info as {
        menuItemId: string | number;
        srcUrl?: string;
        frameId?: number;
      };
      if (clickInfo.menuItemId !== MANGA_CONTEXT_MENU_ID || !tab?.id) return;
      const payload = {
        type: "byok_context_translate_image",
        srcUrl: clickInfo.srcUrl || "",
      };
      const options =
        typeof clickInfo.frameId === "number"
          ? { frameId: clickInfo.frameId }
          : undefined;
      const chromeTabs = (
        chrome as unknown as {
          tabs?: {
            sendMessage?: (
              tabId: number,
              message: unknown,
              options?: { frameId?: number },
            ) => unknown;
          };
        }
      ).tabs;
      if (typeof chromeTabs?.sendMessage === "function") {
        try {
          const maybePromise = options
            ? chromeTabs.sendMessage(tab.id, payload, options)
            : chromeTabs.sendMessage(tab.id, payload);
          void Promise.resolve(maybePromise).catch(() => undefined);
        } catch {
          // ignore
        }
        return;
      }
      void (options
        ? browser.tabs.sendMessage(tab.id, payload, options)
        : browser.tabs.sendMessage(tab.id, payload)
      ).catch(() => undefined);
    });
  } catch {
    // ignore in tests
  }

  chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
    if (!msg || typeof msg !== "object") return false;
    const raw = msg as Record<string, unknown>;
    const type = raw.type;

    if (type === "byok_translate_manga_image") {
      void (async () => {
        try {
          const config = await loadConfig();
          if (!config.manga.enabled) {
            return { ok: false, error: "漫画/图片视觉翻译已在设置中关闭" };
          }
          const visionCfg = resolveVisionConfig(config);
          if (!visionCfg) {
            return {
              ok: false,
              error:
                "未检测到已配置 API Key 的 AI 视觉服务，请先在「翻译服务」中填写 OpenAI / DeepSeek / Claude / Gemini 密钥",
            };
          }

          let imageDataUrl = String(raw.imageDataUrl || "");
          const imageUrl = String(raw.imageUrl || "");
          const pageReferer =
            String(raw.pageUrl || "") || sender.tab?.url || "";

          if (!imageDataUrl && imageUrl) {
            imageDataUrl = await fetchImageWithAntiHotlink(
              imageUrl,
              pageReferer,
            );
          }
          if (!imageDataUrl) {
            return { ok: false, error: "缺少有效图片数据" };
          }

          await ensureOffscreenDocument();
          const res = await chrome.runtime.sendMessage({
            type: "byok_offscreen_translate_manga",
            imageDataUrl,
            visionCfg,
            renderOpts: {
              dir: config.manga.direction || "vertical",
              fontFamily: config.manga.fontFamily || "default",
              customFont: config.manga.customFont || "",
              fontScale: config.manga.fontScale ?? 1.0,
            },
            meta: {
              pageUrl: pageReferer,
              pageOrder:
                typeof raw.pageOrder === "number" ? raw.pageOrder : -1,
            },
          });
          return res ?? { ok: false, error: "Offscreen returned empty response" };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          void appendByokLog("error", "manga:bg", `translate failed: ${errMsg}`);
          return { ok: false, error: errMsg };
        }
      })().then((res) => sendResponse(res));
      return true;
    }

    if (type === "byok_purge_manga_cache") {
      const maxAgeMs =
        typeof raw.maxAgeMs === "number" && raw.maxAgeMs > 0 ? raw.maxAgeMs : 0;
      void (async () => {
        try {
          await ensureOffscreenDocument();
          const res = (await chrome.runtime.sendMessage({
            type: "byok_offscreen_purge_manga_cache",
            maxAgeMs,
          })) as { ok?: boolean; removed?: number; error?: string } | undefined;

          // Notify open tabs to drop in-page translated image caches
          const tabs = await browser.tabs.query({}).catch(() => []);
          for (const tab of tabs) {
            if (tab.id !== undefined) {
              void browser.tabs
                .sendMessage(tab.id, {
                  type: "byok_manga_cache_purged",
                  maxAgeMs,
                })
                .catch(() => undefined);
            }
          }

          void appendByokLog(
            "info",
            "manga:cache",
            `purged maxAgeMs=${maxAgeMs} removed=${res?.removed ?? 0}`,
          );
          return res ?? { ok: true, removed: 0 };
        } catch (err) {
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      })().then((res) => sendResponse(res));
      return true;
    }

    if (type === "byok_debug_log") {
      const entry = raw.entry as
        | { level?: "info" | "warn" | "error"; tag?: string; msg?: string }
        | undefined;
      if (entry?.msg) {
        void appendByokLog(
          entry.level || "info",
          entry.tag || "byok",
          entry.msg,
        );
      }
      sendResponse({ ok: true });
      return false;
    }

    if (type === "byok_debug_get") {
      void getByokLogs().then((data) => sendResponse({ ok: true, ...data }));
      return true;
    }

    if (type === "byok_debug_clear") {
      void clearByokLogs().then(() => sendResponse({ ok: true }));
      return true;
    }

    if (type === "byok_debug_file_toggle") {
      void setByokFileSink(Boolean(raw.enabled)).then((res) =>
        sendResponse(res),
      );
      return true;
    }

    if (type === "byok_debug_file_probe") {
      void probeByokFileSink().then((res) => sendResponse(res));
      return true;
    }

    return false;
  });
}
