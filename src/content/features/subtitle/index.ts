import browser from "webextension-polyfill";

import {
  DEFAULT_SUBTITLE_CONFIG,
  type BilingualSubtitleCue,
  type SubtitleConfig,
  type SubtitleCue,
} from "../../../shared/subtitle-types";
import type { FeatureContext } from "../context";
import { setUiLocaleOverride, t } from "../../../ui/shared/i18n";
import {
  matchingSubtitleAdapters,
  SubtitleCaptureHub,
  type SubtitleCueTrack,
} from "./adapters";
import {
  disposeEarlySubtitleCapture,
  installCaptureBridge,
  requestYouTubeCaptionProbe,
} from "./capture-bridge";
import { initVideoAsrOverlay, showSubtitleNotice } from "./asr-overlay";
import { SubtitleEngine } from "./engine";
import { subtitleText } from "./i18n";
import { initLiveDomSubtitles } from "./live-dom";
import { serializeSrt } from "./parsers";
import { SubtitleRenderer } from "./renderer";

export const TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE =
  "toggleVideoSubtitlePreTranslation";
export const YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS = 2_500;

const DOMESTIC_CHINESE_VIDEO_SITES = [
  "bilibili.com",
  "b23.tv",
  "acfun.cn",
  "iqiyi.com",
  "youku.com",
  "v.qq.com",
  "qq.com",
  "mgtv.com",
  "douyin.com",
  "ixigua.com",
  "kuaishou.com",
  "douyu.com",
  "huya.com",
  "weibo.com",
  "xiaohongshu.com",
  "zhihu.com",
  "baidu.com",
  "cctv.com",
  "sohu.com",
  "163.com",
  "le.com",
  "pptv.com",
  "1905.com",
  "miguvideo.com",
  "haokan.baidu.com",
] as const;

/** Return true when `hostname` matches any domain entry in `sites` (exact or subdomain). */
export function matchesSubtitleSiteList(
  hostname: string,
  sites?: readonly string[],
): boolean {
  const host = hostname.trim().toLocaleLowerCase();
  if (!host || !sites?.length) return false;
  return sites.some((site) => {
    const normalized = site.trim().replace(/^\*\./, "").toLocaleLowerCase();
    if (!normalized) return false;
    return host === normalized || host.endsWith(`.${normalized}`);
  });
}

/** Return true when `hostname` belongs to a domestic Chinese video/social site or `.cn` domain. */
export function isDomesticChineseVideoSite(hostname: string): boolean {
  const host = hostname.trim().toLocaleLowerCase();
  if (!host) return false;
  if (host.endsWith(".cn")) return true;
  return DOMESTIC_CHINESE_VIDEO_SITES.some(
    (site) => host === site || host.endsWith(`.${site}`),
  );
}

/** Return true when the configured target language is Simplified or Traditional Chinese. */
export function isChineseTargetLanguage(lang?: string): boolean {
  const normalized = (lang ?? "").trim().toLowerCase();
  return (
    normalized === "zh" ||
    normalized === "zh-cn" ||
    normalized === "zh-tw" ||
    normalized === "zh-hans" ||
    normalized === "zh-hant" ||
    normalized.startsWith("zh-")
  );
}

function extractYouTubeVideoId(href: string): string | undefined {
  try {
    const parsed = new URL(href);
    const watchId = parsed.searchParams.get("v");
    if (watchId) return watchId;
    const match = /^\/(?:shorts|live|embed)\/([^/?#]+)/.exec(parsed.pathname);
    return match?.[1];
  } catch {
    return undefined;
  }
}

export interface SubtitleSession {
  engine: SubtitleEngine;
  renderer: SubtitleRenderer;
  fingerprint: string;
  adapterId: string;
  baseCues: readonly BilingualSubtitleCue[];
  latestCues: readonly BilingualSubtitleCue[];
  offsetSec: number;
  visible: boolean;
  setTimeOffset(offsetSec: number): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

function resolveConfig(ctx: FeatureContext): SubtitleConfig {
  const raw = ctx.config.subtitle as FeatureContext["config"]["subtitle"] &
    Partial<SubtitleConfig>;
  return { ...DEFAULT_SUBTITLE_CONFIG, ...raw };
}

function cueFingerprint(cues: readonly SubtitleCue[]): string {
  return cues
    .map((cue) => `${cue.start}|${cue.end}|${cue.text}`)
    .join("\u0000");
}

function shiftBilingualCues(
  cues: readonly BilingualSubtitleCue[],
  offsetSec: number,
): BilingualSubtitleCue[] {
  if (!offsetSec) return cues.map((cue) => ({ ...cue }));
  return cues.map((cue) => {
    const start = Math.max(0, cue.start + offsetSec);
    const end = Math.max(start + 0.1, cue.end + offsetSec);
    return { ...cue, start, end };
  });
}

function isEditableEventTarget(event: KeyboardEvent): boolean {
  const candidates: unknown[] = [event.target];
  if (typeof event.composedPath === "function") {
    const first = event.composedPath()[0];
    if (first && first !== event.target) candidates.unshift(first);
  }
  return candidates.some((node) => {
    if (!(node instanceof Element)) return false;
    const tag = node.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (node instanceof HTMLElement && node.isContentEditable) return true;
    const attr = node.getAttribute("contenteditable");
    return attr !== null && attr.toLowerCase() !== "false";
  });
}

/** Build a UTF-8 BOM-prefixed bilingual SRT string from live subtitle cues. */
export function buildBilingualSrtWithBom(
  cues: readonly BilingualSubtitleCue[],
): string {
  if (!cues.length) return "";
  return `\uFEFF${serializeSrt(cues, "bilingual")}`;
}

function persistConfig(config: SubtitleConfig): void {
  try {
    void browser.runtime
      .sendMessage({ type: "setConfig", patch: { subtitle: config } })
      .catch(() => undefined);
  } catch {
    // Ignore invalidated extension context.
  }
}

/** Initialize network and TextTrack subtitle adapters for the current page. */
export function initSubtitles(ctx: FeatureContext): () => void {
  setUiLocaleOverride(ctx.config.uiLanguage);
  let config = resolveConfig(ctx);
  const hostname = window.location.hostname;
  const isYouTube = /(^|\.)youtube\.com$|(^|\.)youtubekids\.com$/.test(
    hostname,
  );
  const isNeverSite = matchesSubtitleSiteList(
    hostname,
    ctx.config.neverTranslateSites,
  );
  if (!config.enabled || isNeverSite || (isYouTube && !config.youtube)) {
    disposeEarlySubtitleCapture();
    return () => undefined;
  }

  const adapters = matchingSubtitleAdapters(window.location.href);
  const captureHub = new SubtitleCaptureHub();
  const sessions = new Map<HTMLMediaElement, SubtitleSession>();
  const unsubscribers: Array<() => void> = [];
  let activeMedia: HTMLMediaElement | null = null;

  const getActiveSession = (): SubtitleSession | undefined => {
    if (activeMedia && sessions.has(activeMedia)) {
      return sessions.get(activeMedia);
    }
    for (const [media, session] of sessions) {
      if (!media.paused && !media.ended) return session;
    }
    let last: SubtitleSession | undefined;
    for (const session of sessions.values()) last = session;
    return last;
  };

  let disposed = false;
  let pendingTrack: SubtitleCueTrack | null = null;
  let pendingMediaObserver: MutationObserver | null = null;
  let detachObserver: MutationObserver | null = null;
  let youtubeFallbackTimer: ReturnType<typeof setTimeout> | undefined;
  let currentYouTubeVideoId = isYouTube
    ? extractYouTubeVideoId(window.location.href)
    : undefined;
  let capturedForCurrentVideo = false;
  const probedYouTubeKeys = new Set<string>();

  const clearPendingMediaObserver = (): void => {
    pendingMediaObserver?.disconnect();
    pendingMediaObserver = null;
  };

  const clearDetachObserver = (): void => {
    detachObserver?.disconnect();
    detachObserver = null;
  };

  const pruneDetachedSessions = (): void => {
    if (disposed) return;
    for (const [media, session] of sessions) {
      if (!media.isConnected) {
        session.dispose();
        sessions.delete(media);
        if (activeMedia === media) activeMedia = null;
      }
    }
    if (sessions.size === 0) {
      clearDetachObserver();
    }
  };

  const ensureDetachObserver = (): void => {
    if (
      disposed ||
      detachObserver ||
      sessions.size === 0 ||
      !document.documentElement
    ) {
      return;
    }
    detachObserver = new MutationObserver((records) => {
      if (disposed || sessions.size === 0) {
        clearDetachObserver();
        return;
      }
      if (records.some((record) => record.removedNodes.length > 0)) {
        pruneDetachedSessions();
      }
    });
    detachObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });
  };

  const clearYouTubeFallbackTimer = (): void => {
    if (youtubeFallbackTimer !== undefined) {
      clearTimeout(youtubeFallbackTimer);
      youtubeFallbackTimer = undefined;
    }
  };

  const acceptTrack = (track: SubtitleCueTrack): void => {
    if (disposed || !track.cues.length) return;
    pruneDetachedSessions();
    capturedForCurrentVideo = true;
    clearYouTubeFallbackTimer();
    const media =
      track.media ??
      document.querySelector<HTMLMediaElement>("video, audio") ??
      undefined;
    if (!media) {
      pendingTrack = track;
      if (!pendingMediaObserver && document.documentElement) {
        pendingMediaObserver = new MutationObserver(() => {
          if (disposed || !pendingTrack) {
            clearPendingMediaObserver();
            return;
          }
          const found = document.querySelector<HTMLMediaElement>("video, audio");
          if (!found) return;
          const nextTrack = pendingTrack;
          pendingTrack = null;
          clearPendingMediaObserver();
          acceptTrack({ ...nextTrack, media: found });
        });
        pendingMediaObserver.observe(document.documentElement, {
          childList: true,
          subtree: true,
        });
      }
      return;
    }
    pendingTrack = null;
    clearPendingMediaObserver();
    activeMedia = media;
    const fingerprint = cueFingerprint(track.cues);
    const existing = sessions.get(media);
    if (existing?.fingerprint === fingerprint) {
      if (!existing.visible) existing.setVisible(true);
      return;
    }
    existing?.dispose();

    const engine = new SubtitleEngine(ctx, {
      preTranslation: config.preTranslation,
    });
    const renderer = new SubtitleRenderer(media, config, {
      experimental: track.experimental,
      experimentalLabel: subtitleText("experimental"),
      onStyleChange: (style) => {
        config = style;
        for (const session of sessions.values()) {
          if (session.renderer !== renderer)
            session.renderer.updateStyle(style);
        }
        persistConfig(config);
      },
    });
    const updateRollingWindow = (): void => {
      void engine
        .updateCurrentTime(Math.max(0, media.currentTime - session.offsetSec))
        .catch(() => undefined);
    };
    const syncRenderer = (): void => {
      session.latestCues = shiftBilingualCues(
        session.baseCues,
        session.offsetSec,
      );
      renderer.host.style.display = session.visible ? "" : "none";
      renderer.setCues(session.visible ? session.latestCues : []);
    };
    const session: SubtitleSession = {
      engine,
      renderer,
      fingerprint,
      adapterId: track.adapterId,
      baseCues: track.cues,
      latestCues: track.cues,
      offsetSec: 0,
      visible: true,
      setTimeOffset: (nextOffsetSec: number) => {
        session.offsetSec = Math.round(nextOffsetSec * 10) / 10;
        syncRenderer();
        updateRollingWindow();
      },
      setVisible: (visible: boolean) => {
        session.visible = visible;
        syncRenderer();
      },
      dispose: () => {
        unsubscribe();
        media.removeEventListener("timeupdate", updateRollingWindow);
        media.removeEventListener("seeking", updateRollingWindow);
        engine.dispose();
        renderer.dispose();
      },
    };
    const unsubscribe = engine.subscribe((cues) => {
      session.baseCues = cues;
      syncRenderer();
    });
    media.addEventListener("timeupdate", updateRollingWindow);
    media.addEventListener("seeking", updateRollingWindow);
    sessions.set(media, session);
    ensureDetachObserver();
    void engine
      .load(track.cues)
      .then(updateRollingWindow)
      .catch(() => undefined);
  };

  for (const adapter of adapters) {
    const source = adapter.hook({ document, captures: captureHub });
    unsubscribers.push(source.subscribe(acceptTrack));
  }
  const capturePatterns = adapters.flatMap(
    (adapter) => adapter.capturePatterns,
  );
  const disposeBridge = installCaptureBridge(capturePatterns, (capture) =>
    captureHub.emit(capture),
  );
  const isAlwaysSite = matchesSubtitleSiteList(
    hostname,
    ctx.config.alwaysTranslateSites,
  );
  const suppressDomesticAsr =
    isDomesticChineseVideoSite(hostname) &&
    isChineseTargetLanguage(ctx.config.targetLanguage) &&
    !isAlwaysSite;
  const disposeAsr = initVideoAsrOverlay({
    enabled: config.asrEnabled !== false && !suppressDomesticAsr,
    onTrackReady: (media, cues) =>
      acceptTrack({
        adapterId: "byok-asr",
        media,
        cues,
        experimental: false,
      }),
    onToggleVisibility: (media, visible) => {
      const session = sessions.get(media);
      if (!session) return false;
      activeMedia = media;
      session.setVisible(visible);
      return true;
    },
    getCurrentCues: (media) => sessions.get(media)?.latestCues ?? [],
  });

  const disposeLiveDom = initLiveDomSubtitles(ctx);

  const scheduleYouTubeCcFallback = (allowMissingButtonRetry = true): void => {
    if (!isYouTube || disposed) return;
    clearYouTubeFallbackTimer();
    youtubeFallbackTimer = setTimeout(() => {
      youtubeFallbackTimer = undefined;
      if (disposed || capturedForCurrentVideo || sessions.size > 0) return;
      const ccButton = document.querySelector<HTMLElement>(
        ".ytp-subtitles-button",
      );
      if (!ccButton) {
        if (allowMissingButtonRetry) {
          scheduleYouTubeCcFallback(false);
        }
        return;
      }
      if (ccButton.getAttribute("aria-pressed") !== "true") return;
      const probeKey = currentYouTubeVideoId ?? window.location.href;
      if (probedYouTubeKeys.has(probeKey)) return;
      probedYouTubeKeys.add(probeKey);
      requestYouTubeCaptionProbe(currentYouTubeVideoId);
    }, YOUTUBE_INITIAL_CC_FALLBACK_DELAY_MS);
  };

  const onYouTubeNavigate = (): void => {
    if (!isYouTube || disposed) return;
    const nextVideoId = extractYouTubeVideoId(window.location.href);
    if (nextVideoId === currentYouTubeVideoId) return;
    currentYouTubeVideoId = nextVideoId;
    capturedForCurrentVideo = false;
    pendingTrack = null;
    clearPendingMediaObserver();
    for (const session of sessions.values()) session.dispose();
    sessions.clear();
    scheduleYouTubeCcFallback(true);
  };

  const onSpaNavigate = (): void => {
    pruneDetachedSessions();
    if (isYouTube) onYouTubeNavigate();
  };

  window.addEventListener("popstate", onSpaNavigate);
  window.addEventListener("hashchange", onSpaNavigate);
  if (isYouTube) {
    window.addEventListener("yt-navigate-finish", onYouTubeNavigate);
    scheduleYouTubeCcFallback(true);
  }

  // Keyboard shortcuts for BOTH native captured subtitles and ASR tracks:
  // Alt+[ (-0.5s), Alt+] (+0.5s), Alt+\ (reset 0s), Alt+Shift+D (export bilingual SRT with UTF-8 BOM)
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    if (isEditableEventTarget(e)) return;

    const session = getActiveSession();
    if (!session || !session.latestCues.length) return;

    if (e.shiftKey && e.code === "KeyD") {
      e.preventDefault();
      const content = buildBilingualSrtWithBom(session.latestCues);
      if (!content) return;
      const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(document.title || "subtitles").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60)}.srt`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showSubtitleNotice(
        t("subtitle.exportedSrt", { count: String(session.latestCues.length) }),
      );
      return;
    }

    if (e.shiftKey) return;
    if (
      e.code === "BracketLeft" ||
      e.code === "BracketRight" ||
      e.code === "Backslash"
    ) {
      e.preventDefault();
      const nextOffset =
        e.code === "BracketLeft"
          ? session.offsetSec - 0.5
          : e.code === "BracketRight"
            ? session.offsetSec + 0.5
            : 0;
      session.setTimeOffset(nextOffset);
      showSubtitleNotice(
        session.offsetSec === 0
          ? t("subtitle.offsetReset")
          : t("subtitle.offsetChanged", {
              offset: `${session.offsetSec > 0 ? "+" : ""}${session.offsetSec.toFixed(1)}`,
            }),
      );
    }
  };
  document.addEventListener("keydown", onKeyDown, true);

  const onMessage = (message: unknown): undefined => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message) ||
      message.type !== TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE
    ) {
      return undefined;
    }
    config = { ...config, preTranslation: !config.preTranslation };
    persistConfig(config);
    for (const session of sessions.values()) {
      void session.engine
        .setPreTranslation(config.preTranslation)
        .catch(() => undefined);
    }
    return undefined;
  };
  const onControllerToggle = (): void => {
    config = { ...config, preTranslation: !config.preTranslation };
    persistConfig(config);
    for (const session of sessions.values()) {
      void session.engine
        .setPreTranslation(config.preTranslation)
        .catch(() => undefined);
    }
  };
  browser.runtime.onMessage.addListener(onMessage);
  document.addEventListener(
    "imt:video-subtitle-pretranslation",
    onControllerToggle,
  );

  return () => {
    disposed = true;
    clearYouTubeFallbackTimer();
    clearPendingMediaObserver();
    clearDetachObserver();
    pendingTrack = null;
    window.removeEventListener("popstate", onSpaNavigate);
    window.removeEventListener("hashchange", onSpaNavigate);
    if (isYouTube) {
      window.removeEventListener("yt-navigate-finish", onYouTubeNavigate);
    }
    document.removeEventListener("keydown", onKeyDown, true);
    browser.runtime.onMessage.removeListener(onMessage);
    document.removeEventListener(
      "imt:video-subtitle-pretranslation",
      onControllerToggle,
    );
    disposeLiveDom();
    disposeAsr();
    disposeBridge();
    for (const unsubscribe of unsubscribers) unsubscribe();
    for (const session of sessions.values()) session.dispose();
    sessions.clear();
  };
}

export const init = initSubtitles;
