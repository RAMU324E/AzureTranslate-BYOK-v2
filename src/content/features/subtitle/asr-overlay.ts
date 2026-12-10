/**
 * Universal HTML5 Video Whisper ASR Overlay & Subtitle Utilities.
 * - Detects playable <video> elements on any site (YouTube, Bilibili, Hanime1, Iwara, NicoNico, Twitch, etc.)
 * - Mounts a clean translucent blue "AI 字幕" pill button on hover
 * - Invokes `byok-asr-req` background port -> Native Host -> Whisper ASR -> feeds bilingual cues into SubtitleEngine
 * - Provides Alt+[ (-0.5s), Alt+] (+0.5s), Alt+\ (reset) timing offset & Alt+Shift+D bilingual SRT export
 */

import "./byok-video.js";
import type { SubtitleCue } from "../../../shared/subtitle-types";

interface ByokVideoApi {
  isPlayableVideoElement(video: HTMLVideoElement): boolean;
  extractVideoMediaInfo(video: HTMLVideoElement): {
    mediaUrl?: string;
    referer?: string;
    userAgent?: string;
  };
}

function getByokVideo(): ByokVideoApi | undefined {
  return (globalThis as unknown as { BYOKVideo?: ByokVideoApi }).BYOKVideo;
}

function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const s = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)},${p(ms, 3)}`;
}

export interface AsrOverlayOptions {
  enabled: boolean;
  onTrackReady(media: HTMLMediaElement, cues: SubtitleCue[]): void;
  getCurrentCues?: (media: HTMLMediaElement) => readonly (SubtitleCue & { translation?: string })[];
}

export function initVideoAsrOverlay(opts: AsrOverlayOptions): () => void {
  if (!opts.enabled) return () => undefined;

  const mounted = new WeakMap<
    HTMLVideoElement,
    { host: HTMLDivElement; baseCues: SubtitleCue[]; offsetSec: number }
  >();
  let activeVideo: HTMLVideoElement | null = null;
  let disposed = false;

  const showNotice = (msg: string, isErr = false): void => {
    document.querySelector('[data-byok="asr-toast"]')?.remove();
    const el = document.createElement("div");
    el.dataset.byok = "asr-toast";
    el.textContent = msg;
    el.style.cssText = [
      "position:fixed",
      "bottom:28px",
      "left:50%",
      "transform:translateX(-50%)",
      "z-index:2147483647",
      "max-width:440px",
      "padding:9px 16px",
      "border-radius:9px",
      "font:500 13px/1.45 system-ui,'PingFang SC',sans-serif",
      "color:#f8fbff",
      isErr
        ? "background:rgba(180,55,48,0.94)"
        : "background:rgba(25,38,64,0.92)",
      "box-shadow:0 8px 24px rgba(10,20,40,0.3)",
      "pointer-events:none",
    ].join(";");
    document.documentElement.append(el);
    window.setTimeout(() => el.remove(), 3400);
  };

  const mountButtonOnVideo = (video: HTMLVideoElement): void => {
    if (disposed || mounted.has(video)) return;
    const parent = video.parentElement;
    if (!parent) return;

    const parentPos = window.getComputedStyle(parent).position;
    if (parentPos === "static") {
      parent.style.position = "relative";
    }

    const host = document.createElement("div");
    host.dataset.byok = "video-asr-btn";
    host.style.cssText = [
      "position:absolute",
      "top:12px",
      "right:12px",
      "z-index:2147483640",
      "pointer-events:auto",
    ].join(";");

    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        .asr-pill {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 5px 11px;
          border: 1px solid rgb(255 255 255 / 26%);
          border-radius: 999px;
          color: #f8fbff;
          background: linear-gradient(135deg, rgb(52 104 204 / 88%), rgb(32 70 158 / 88%));
          backdrop-filter: blur(6px);
          font: 600 12px/1.2 system-ui, "PingFang SC", sans-serif;
          cursor: pointer;
          opacity: 0.42;
          transition: opacity 160ms ease, transform 120ms ease;
          box-shadow: 0 3px 12px rgb(12 24 54 / 32%);
        }
        .asr-pill:hover, .asr-pill[data-busy="1"] { opacity: 1; }
        .asr-pill:active { transform: scale(0.96); }
        .asr-pill:disabled { cursor: wait; opacity: 0.9; }
      </style>
      <button class="asr-pill" type="button" title="调用本地 Whisper ASR 生成双语字幕 (译 BYOK)">AI 字幕</button>
    `;

    const btn = shadow.querySelector<HTMLButtonElement>(".asr-pill")!;
    const state = { host, baseCues: [] as SubtitleCue[], offsetSec: 0 };
    mounted.set(video, state);

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();
      if (btn.disabled) return;
      activeVideo = video;
      btn.disabled = true;
      btn.dataset.busy = "1";
      btn.textContent = "识别中…";

      const helper = getByokVideo();
      const mediaInfo = helper?.extractVideoMediaInfo?.(video) ?? {
        mediaUrl: video.currentSrc || video.src || "",
        referer: window.location.href,
        userAgent: navigator.userAgent,
      };

      try {
        const port = chrome.runtime.connect({ name: "byok-asr-req" });
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          btn.disabled = false;
          btn.dataset.busy = "0";
          try {
            port.disconnect();
          } catch {
            // ignore
          }
        };

        port.onMessage.addListener((raw: unknown) => {
          finish();
          const res = raw as
            | {
                ok?: boolean;
                subtitleItems?: Array<{ start: number; end: number; text: string }>;
                fromCache?: boolean;
                error?: string;
              }
            | undefined;
          if (!res?.ok || !Array.isArray(res.subtitleItems) || !res.subtitleItems.length) {
            btn.textContent = "AI 字幕";
            showNotice(res?.error || "ASR 识别失败，请确认已配置 ASR Key 与 Native Host", true);
            return;
          }
          state.baseCues = res.subtitleItems.map((it, idx) => ({
            id: `asr-${idx}`,
            start: Number(it.start) || 0,
            end: Number(it.end) || 0,
            text: String(it.text || "").trim(),
          }));
          state.offsetSec = 0;
          opts.onTrackReady(video, state.baseCues);
          btn.textContent = "AI 字幕 ✓";
          showNotice(
            `已加载 ${state.baseCues.length} 条${res.fromCache ? "缓存" : ""}语音字幕（Alt+[/] 调时间轴，Alt+Shift+D 导出 SRT）`,
          );
        });

        port.onDisconnect.addListener(() => {
          if (!settled) {
            finish();
            btn.textContent = "AI 字幕";
          }
        });

        port.postMessage({
          url: window.location.href,
          mediaUrl: mediaInfo.mediaUrl || "",
          referer: mediaInfo.referer || window.location.href,
          userAgent: mediaInfo.userAgent || navigator.userAgent,
        });
      } catch (err) {
        btn.disabled = false;
        btn.dataset.busy = "0";
        btn.textContent = "AI 字幕";
        showNotice(
          err instanceof Error ? err.message : "无法连接到后台 ASR 服务",
          true,
        );
      }
    });

    parent.append(host);
  };

  const scanVideos = (): void => {
    if (disposed) return;
    const helper = getByokVideo();
    const videos = Array.from(document.querySelectorAll("video"));
    for (const v of videos) {
      const playable = helper?.isPlayableVideoElement
        ? helper.isPlayableVideoElement(v)
        : v.getBoundingClientRect().width >= 200 &&
          v.getBoundingClientRect().height >= 120;
      if (playable) {
        mountButtonOnVideo(v);
      }
    }
  };

  const scanTimer = window.setInterval(scanVideos, 2500);
  scanVideos();

  // Keyboard shortcuts: Alt+[ (-0.5s), Alt+] (+0.5s), Alt+\ (reset), Alt+Shift+D (export bilingual SRT)
  const onKeyDown = (e: KeyboardEvent): void => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const target = activeVideo ?? document.querySelector("video");
    if (!target) return;
    const state = mounted.get(target);
    if (!state || !state.baseCues.length) return;

    if (e.shiftKey && e.code === "KeyD") {
      e.preventDefault();
      const liveCues = opts.getCurrentCues?.(target) ?? [];
      const useLive = liveCues.length > 0;
      const cues: readonly (SubtitleCue & { translation?: string })[] = useLive
        ? liveCues
        : state.baseCues;
      const extraOffset = useLive ? 0 : state.offsetSec;
      const lines = cues.map((c, idx) => {
        const startSec = Math.max(0, c.start + extraOffset);
        const endSec = Math.max(startSec + 0.2, c.end + extraOffset);
        const start = formatSrtTime(startSec);
        const end = formatSrtTime(endSec);
        const body = c.translation ? `${c.translation}\n${c.text}` : c.text;
        return `${idx + 1}\n${start} --> ${end}\n${body}`;
      });
      const blob = new Blob([lines.join("\n\n") + "\n"], {
        type: "text/plain;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(document.title || "subtitles").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 60)}.srt`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      showNotice(`已导出 ${cues.length} 条双语 SRT 字幕`);
      return;
    }

    if (e.shiftKey) return;
    if (e.code === "BracketLeft" || e.code === "BracketRight" || e.code === "Backslash") {
      e.preventDefault();
      if (e.code === "BracketLeft") state.offsetSec -= 0.5;
      else if (e.code === "BracketRight") state.offsetSec += 0.5;
      else state.offsetSec = 0;

      const shifted = state.baseCues.map((c) => ({
        ...c,
        start: Math.max(0, c.start + state.offsetSec),
        end: Math.max(0.2, c.end + state.offsetSec),
      }));
      opts.onTrackReady(target, shifted);
      showNotice(
        `字幕时间轴偏移：${state.offsetSec >= 0 ? "+" : ""}${state.offsetSec.toFixed(1)}s`,
      );
    }
  };

  document.addEventListener("keydown", onKeyDown, true);

  return () => {
    disposed = true;
    window.clearInterval(scanTimer);
    document.removeEventListener("keydown", onKeyDown, true);
    document.querySelectorAll('[data-byok="video-asr-btn"]').forEach((el) => el.remove());
  };
}
