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
} from "./capture-bridge";
import { initVideoAsrOverlay, showSubtitleNotice } from "./asr-overlay";
import { SubtitleEngine } from "./engine";
import { subtitleText } from "./i18n";
import { initLiveDomSubtitles } from "./live-dom";
import { serializeSrt } from "./parsers";
import { SubtitleRenderer } from "./renderer";

export const TOGGLE_SUBTITLE_PRETRANSLATION_MESSAGE =
  "toggleVideoSubtitlePreTranslation";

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
  const isYouTube = /(^|\.)youtube\.com$|(^|\.)youtubekids\.com$/.test(
    window.location.hostname,
  );
  if (!config.enabled || (isYouTube && !config.youtube)) {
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
  const acceptTrack = (track: SubtitleCueTrack): void => {
    if (disposed) return;
    const media =
      track.media ??
      document.querySelector<HTMLMediaElement>("video, audio") ??
      undefined;
    if (!media || !track.cues.length) return;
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
  const disposeAsr = initVideoAsrOverlay({
    enabled: config.asrEnabled !== false,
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
