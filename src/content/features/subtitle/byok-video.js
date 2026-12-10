/**
 * ============================================================================
 * AzureTranslate BYOK — 通用 HTML5 视频字幕、媒体嗅探、ASR 缓存与工具模块
 * 文件路径: src-clean/byok/byok-video.js
 * 运行环境: content_scripts (隔离世界，先于 content_main.js 加载)
 * ============================================================================
 *
 * 【核心职责】
 * 1. 通用 HTML5 <video> 字幕兜底：自动识别真实可播放视频并挂载控制栏/悬浮按钮；
 * 2. 媒体直链嗅探（extractVideoMediaInfo）：提取直链 MP4 / HLS .m3u8 及请求头；
 * 3. ASR 时间轴持久化缓存（IndexedDB，LRU 最多 100 条，总占用约 3~5MB）；
 * 4. 实时字幕时间轴微调（Alt+[ / Alt+] ±0.5s，Alt+\ 重置）与一键导出双语 SRT（Alt+Shift+D）。
 */

(function (global) {
  "use strict";

  const EMBEDDED_BAR_CSS = [
    ".imt-quick-subtitle-button { margin: 0 5px !important; }",
    ".logo, .logo svg { height: 18px !important; width: 18px !important; }",
    ".imt-quick-subtitle-pop-content { bottom: 38px !important; right: 0 !important; }",
  ].join(" ");

  const FLOATING_VIDEO_CSS = [
    ":host { position: absolute !important; top: 10px !important; right: 12px !important; z-index: 2147483640 !important; opacity: 0.45; transition: opacity 0.2s ease; pointer-events: auto !important; }",
    ":host(:hover), :host(:focus-within) { opacity: 1 !important; }",
    ".imt-quick-subtitle-button { background: rgba(18, 18, 22, 0.78) !important; border-radius: 18px !important; padding: 4px 8px !important; backdrop-filter: blur(6px); }",
    ".logo, .logo svg { height: 18px !important; width: 18px !important; }",
    ".imt-quick-subtitle-pop-content { top: 36px !important; bottom: auto !important; right: 0 !important; }",
  ].join(" ");

  const FLOATING_HOST_GLOBAL_CSS = [
    ".immersive-translate-quick-button-container { position: static; }",
  ].join("\n");

  const CAPTION_CSS = [
    ".imt-caption-window { width: 90%; bottom: 8%; }",
    ".imt-caption-container { z-index: 2147483640; }",
  ];

  // ===================== 1. 通用 HTML5 视频规则 =====================

  function buildGenericSubtitleRule() {
    return {
      type: "text_track_dynamic",
      isInject: false,
      showQuickButton: true,
      videoSelector: "video",
      videoPlayerSelector: "video",
      aiSubtitle: {
        enable: true,
      },
      attachRule: {
        appendSelector: "video<-parent",
        isDelay: true,
        injectedCSS: CAPTION_CSS.slice(),
      },
      quickButtonRule: {
        appendSelector: "video<-parent",
        retryCheckMs: 12000,
        injectCSS: FLOATING_VIDEO_CSS,
        injectedGlobalCSS: FLOATING_HOST_GLOBAL_CSS,
      },
      quickButtonRules: [
        {
          appendSelector: ".plyr__controls",
          insertBeforeSelector: '[data-plyr="fullscreen"]',
          retryCheckMs: 8000,
          injectCSS: EMBEDDED_BAR_CSS,
        },
        {
          appendSelector: ".vjs-control-bar",
          insertBeforeSelector: ".vjs-fullscreen-control",
          retryCheckMs: 8000,
          injectCSS: EMBEDDED_BAR_CSS,
        },
        {
          appendSelector: ".dplayer-icons-right",
          retryCheckMs: 8000,
          injectCSS: EMBEDDED_BAR_CSS,
        },
        {
          appendSelector: ".art-controls-right",
          retryCheckMs: 8000,
          injectCSS: EMBEDDED_BAR_CSS,
        },
        {
          appendSelector: ".jw-button-container",
          insertBeforeSelector: ".jw-icon-fullscreen",
          retryCheckMs: 8000,
          injectCSS: EMBEDDED_BAR_CSS,
        },
        {
          appendSelector: ".xgplayer-controls .xg-right-grid",
          retryCheckMs: 8000,
          injectCSS: EMBEDDED_BAR_CSS,
        },
        {
          appendSelector: ".shaka-controls-button-panel",
          retryCheckMs: 8000,
          injectCSS: EMBEDDED_BAR_CSS,
        },
        {
          appendSelector: "video<-parent",
          retryCheckMs: 12000,
          injectCSS: FLOATING_VIDEO_CSS,
          injectedGlobalCSS: FLOATING_HOST_GLOBAL_CSS,
        },
      ],
    };
  }

  function isPlayableVideoElement(video) {
    if (!video || video.nodeName !== "VIDEO" || !video.isConnected) return false;
    try {
      const style = global.getComputedStyle(video);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const rect = video.getBoundingClientRect();
      const bigEnough = rect.width >= 200 && rect.height >= 120;
      const hasDuration = Number.isFinite(video.duration) && video.duration >= 10;
      const hasSrc = Boolean(
        video.currentSrc ||
          video.getAttribute("src") ||
          video.querySelector("source[src]")
      );
      if (bigEnough && (hasSrc || hasDuration || video.controls || video.readyState > 0)) {
        return true;
      }
      if (video.controls && rect.width >= 160 && rect.height >= 90) {
        return true;
      }
      return false;
    } catch (_) {
      return false;
    }
  }

  function findBestVideo(doc, videoSelector) {
    const root = doc || global.document;
    if (!root) return null;
    const candidates = [];
    if (videoSelector) {
      try {
        root.querySelectorAll(videoSelector).forEach((el) => {
          if (el && el.nodeName === "VIDEO") candidates.push(el);
        });
      } catch (_) {}
    }
    root.querySelectorAll("video").forEach((el) => {
      if (!candidates.includes(el)) candidates.push(el);
    });
    if (!candidates.length) return null;

    let best = null;
    let bestScore = -1;
    for (const v of candidates) {
      let score = 0;
      try {
        const r = v.getBoundingClientRect();
        const area = Math.max(0, r.width) * Math.max(0, r.height);
        if (area > 0) score += Math.min(area / 1000, 5000);
        if (!v.paused && !v.ended) score += 10000;
        if (v.currentSrc || v.src || v.querySelector("source[src]")) score += 2000;
        if (Number.isFinite(v.duration) && v.duration >= 10) score += 1000;
      } catch (_) {}
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function hasPlayableVideo(doc) {
    const root = doc || global.document;
    if (!root) return false;
    const videos = root.querySelectorAll("video");
    for (const v of videos) {
      if (isPlayableVideoElement(v)) return true;
    }
    return false;
  }

  function ensureAttachContainer(video) {
    if (!video || !video.parentElement) return null;
    const container =
      video.closest(".plyr--video, .plyr, .video-js, .dplayer, .artplayer-app, .jw-wrapper, .xgplayer") ||
      video.parentElement;
    if (container && container instanceof HTMLElement) {
      try {
        const pos = global.getComputedStyle(container).position;
        if (pos === "static") {
          container.style.position = "relative";
        }
      } catch (_) {}
    }
    return container;
  }

  function observeGenericVideo(onDetected) {
    if (typeof onDetected !== "function") return () => {};
    let triggered = false;
    let timer = null;

    const tryTrigger = () => {
      if (triggered) return;
      if (!hasPlayableVideo(global.document)) return;
      triggered = true;
      cleanup();
      const video = findBestVideo(global.document);
      if (video) ensureAttachContainer(video);
      try {
        onDetected(buildGenericSubtitleRule());
      } catch (_) {}
    };

    const scheduleCheck = () => {
      if (triggered || timer) return;
      timer = setTimeout(() => {
        timer = null;
        tryTrigger();
      }, 300);
    };

    const onMediaEvent = () => scheduleCheck();

    let observer = null;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (observer) {
        try {
          observer.disconnect();
        } catch (_) {}
        observer = null;
      }
      try {
        global.document?.removeEventListener("loadedmetadata", onMediaEvent, true);
        global.document?.removeEventListener("play", onMediaEvent, true);
      } catch (_) {}
    };

    tryTrigger();
    if (!triggered && global.document) {
      global.document.addEventListener("loadedmetadata", onMediaEvent, true);
      global.document.addEventListener("play", onMediaEvent, true);
      const target = global.document.documentElement || global.document;
      if (typeof MutationObserver !== "undefined" && target) {
        observer = new MutationObserver(scheduleCheck);
        observer.observe(target, { subtree: true, childList: true });
      }
    }
    return cleanup;
  }

  // ===================== 2. 媒体直链嗅探 =====================

  function isHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim());
  }

  function scorePerformanceMediaUrl(url) {
    if (!isHttpUrl(url)) return -1;
    const lower = url.toLowerCase();
    if (/\.(jpg|jpeg|png|webp|gif|svg|vtt|srt|ass|css|js|json|woff2?)(\?|$)/i.test(lower)) {
      return -1;
    }
    if (/\.m3u8(\?|$)/i.test(lower)) {
      if (/master|index|playlist/i.test(lower)) return 100;
      return 90;
    }
    if (/\.mpd(\?|$)/i.test(lower)) return 85;
    if (/\.mp4(\?|$)/i.test(lower)) return 80;
    if (/\.webm(\?|$)/i.test(lower)) return 75;
    if (/\.m4a(\?|$)|\.aac(\?|$)|\.mp3(\?|$)/i.test(lower)) return 70;
    if (/\/manifest(\?|$)|mime=video|mime=audio/i.test(lower)) return 60;
    return -1;
  }

  function sniffPerformanceMediaUrl() {
    try {
      const entries = global.performance?.getEntriesByType?.("resource") || [];
      let bestUrl = "";
      let bestScore = -1;
      for (let i = entries.length - 1; i >= 0; i--) {
        const name = entries[i]?.name;
        const sc = scorePerformanceMediaUrl(name);
        if (sc > bestScore) {
          bestScore = sc;
          bestUrl = name;
        }
      }
      return bestUrl;
    } catch (_) {
      return "";
    }
  }

  function extractVideoMediaInfo(pageUrl, videoSelector) {
    const passedVideo =
      pageUrl && typeof pageUrl === "object" && pageUrl.nodeName === "VIDEO"
        ? pageUrl
        : null;
    const url = String(
      (passedVideo ? global.location?.href : pageUrl) || global.location?.href || ""
    ).trim();
    const referer = String(global.location?.href || url).trim();
    const userAgent = String(global.navigator?.userAgent || "").trim();
    let mediaUrl = "";

    try {
      const video = passedVideo || findBestVideo(global.document, videoSelector);
      if (video) {
        if (isHttpUrl(video.currentSrc)) {
          mediaUrl = video.currentSrc.trim();
        } else if (isHttpUrl(video.src)) {
          mediaUrl = video.src.trim();
        } else {
          const sources = Array.from(video.querySelectorAll("source[src]"));
          for (const s of sources) {
            const candidate = s.src || s.getAttribute("src") || "";
            if (isHttpUrl(candidate)) {
              mediaUrl = candidate.trim();
              break;
            }
          }
        }
      }
      if (!mediaUrl) {
        mediaUrl = sniffPerformanceMediaUrl();
      }
    } catch (_) {}

    return {
      url,
      mediaUrl,
      referer,
      userAgent,
    };
  }

  // ===================== 3. URL 归一化工具 =====================

  const VOLATILE_PARAMS = new Set([
    "t",
    "time",
    "start",
    "si",
    "feature",
    "pp",
    "utm_source",
    "utm_medium",
    "utm_campaign",
    "spm_id_from",
  ]);

  function normalizeAsrCacheKey(rawUrl) {
    try {
      const u = new URL(String(rawUrl || global.location?.href || ""));
      // 保留 SPA hash 路由（#/ 或 #!），仅移除锚点与时间戳 hash
      if (u.hash && !/^#[/!]/.test(u.hash)) {
        u.hash = "";
      }
      for (const k of Array.from(u.searchParams.keys())) {
        if (VOLATILE_PARAMS.has(k.toLowerCase())) u.searchParams.delete(k);
      }
      u.searchParams.sort();
      return u.toString();
    } catch (_) {
      return String(rawUrl || "").split("#")[0];
    }
  }

  // ===================== 4. 时间轴偏移 (±0.5s) 与双语 SRT 导出 =====================

  let subtitleOffsetSec = 0;
  let lastSessionPageKey = "";
  const activeSessions = [];
  let toastEl = null;
  let toastTimer = null;
  let hotkeyBound = false;

  function getActiveSession() {
    return activeSessions.length ? activeSessions[activeSessions.length - 1] : null;
  }

  function showMiniToast(msg) {
    try {
      const doc = global.document;
      if (!doc || !doc.body) return;
      if (!toastEl || !toastEl.isConnected) {
        toastEl = doc.createElement("div");
        toastEl.className = "notranslate";
        toastEl.style.cssText = [
          "position:fixed",
          "top:18px",
          "left:50%",
          "transform:translateX(-50%)",
          "z-index:2147483647",
          "background:rgba(15,15,20,0.86)",
          "color:#fff",
          "padding:7px 14px",
          "border-radius:8px",
          "font-size:13px",
          "font-family:system-ui,-apple-system,sans-serif",
          "pointer-events:none",
          "box-shadow:0 4px 16px rgba(0,0,0,0.35)",
          "transition:opacity 0.2s ease",
        ].join(";");
        doc.body.appendChild(toastEl);
      }
      toastEl.textContent = msg;
      toastEl.style.opacity = "1";
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        if (toastEl) toastEl.style.opacity = "0";
      }, 1800);
    } catch (_) {}
  }

  function parseTimestampSec(val) {
    if (typeof val === "number") return Number.isFinite(val) ? val : NaN;
    if (val == null) return NaN;
    const s = String(val).trim();
    if (!s) return NaN;
    const num = Number(s);
    if (Number.isFinite(num)) return num;
    const parts = s.replace(",", ".").split(":");
    if (parts.length === 2 || parts.length === 3) {
      const nums = parts.map((p) => Number(p));
      if (nums.every((n) => Number.isFinite(n))) {
        return parts.length === 3
          ? nums[0] * 3600 + nums[1] * 60 + nums[2]
          : nums[0] * 60 + nums[1];
      }
    }
    return NaN;
  }

  function formatSrtTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const msTotal = Math.round(s * 1000);
    const hrs = Math.floor(msTotal / 3600000);
    const mins = Math.floor((msTotal % 3600000) / 60000);
    const secs = Math.floor((msTotal % 60000) / 1000);
    const ms = msTotal % 1000;
    return (
      String(hrs).padStart(2, "0") +
      ":" +
      String(mins).padStart(2, "0") +
      ":" +
      String(secs).padStart(2, "0") +
      "," +
      String(ms).padStart(3, "0")
    );
  }

  function sanitizeSrtText(str) {
    return String(str || "")
      .replace(/\r\n?/g, "\n")
      .replace(/\n{2,}/g, "\n")
      .trim();
  }

  function buildBilingualSrtContent(items, offsetSec = 0) {
    if (!Array.isArray(items) || !items.length) return "";
    const off = Number.isFinite(Number(offsetSec)) ? Number(offsetSec) : 0;
    const blocks = [];
    let idx = 1;
    for (const item of items) {
      const orig = sanitizeSrtText(item?.text);
      const trans = sanitizeSrtText(item?.translation);
      if (!orig && !trans) continue;
      const parsedStart = parseTimestampSec(item?.start);
      const rawStart = Number.isFinite(parsedStart) ? parsedStart : 0;
      const parsedEnd = parseTimestampSec(item?.end);
      const rawEnd = Number.isFinite(parsedEnd) && parsedEnd > rawStart ? parsedEnd : rawStart + 2;
      const start = Math.max(0, rawStart + off);
      const end = Math.max(start + 0.1, rawEnd + off);
      const body = trans && trans !== orig ? `${orig}\n${trans}` : orig || trans;
      blocks.push(`${idx++}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${body}`);
    }
    return blocks.length ? blocks.join("\n\n") + "\n" : "";
  }

  function exportBilingualSrt(items, titleHint) {
    const srt = buildBilingualSrtContent(items, subtitleOffsetSec);
    if (!srt) {
      showMiniToast("暂无可导出的字幕内容");
      return false;
    }
    const cueCount = srt.trim().split(/\n\n+/).length;
    try {
      const safeName =
        String(titleHint || global.document?.title || "subtitles")
          .replace(/[\x00-\x1f\\/:*?"<>|]+/g, "_")
          .replace(/[. ]+$/g, "")
          .trim()
          .slice(0, 80) || "subtitles";
      const blob = new Blob(["\uFEFF" + srt], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = global.document.createElement("a");
      a.href = url;
      a.download = `${safeName}.bilingual.srt`;
      global.document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      showMiniToast(`已导出双语字幕 (${cueCount} 条)`);
      return true;
    } catch (_) {
      return false;
    }
  }

  function getSubtitleOffset() {
    return subtitleOffsetSec;
  }

  function adjustSubtitleOffset(deltaSec) {
    subtitleOffsetSec = Math.round((subtitleOffsetSec + deltaSec) * 10) / 10;
    const sign = subtitleOffsetSec > 0 ? "+" : "";
    showMiniToast(`字幕时间轴偏移：${sign}${subtitleOffsetSec.toFixed(1)}s`);
    const sess = getActiveSession();
    try { sess?.onOffsetChange?.(subtitleOffsetSec); } catch (_) {}
    return subtitleOffsetSec;
  }

  function resetSubtitleOffset() {
    subtitleOffsetSec = 0;
    showMiniToast("字幕时间轴偏移已重置 (0.0s)");
    const sess = getActiveSession();
    try { sess?.onOffsetChange?.(0); } catch (_) {}
    return 0;
  }

  function bindSubtitleHotkeys() {
    if (hotkeyBound || !global.document) return;
    hotkeyBound = true;
    global.document.addEventListener(
      "keydown",
      (e) => {
        const sess = getActiveSession();
        if (!sess || !e.altKey || e.ctrlKey || e.metaKey) return;
        const target =
          (typeof e.composedPath === "function" && e.composedPath()[0]) || e.target;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
        ) {
          return;
        }
        if (e.code === "BracketLeft" && !e.shiftKey) {
          e.preventDefault();
          adjustSubtitleOffset(-0.5);
        } else if (e.code === "BracketRight" && !e.shiftKey) {
          e.preventDefault();
          adjustSubtitleOffset(0.5);
        } else if (e.code === "Backslash" && !e.shiftKey) {
          e.preventDefault();
          resetSubtitleOffset();
        } else if (e.code === "KeyD" && e.shiftKey) {
          e.preventDefault();
          const items = sess.getItems?.() || [];
          exportBilingualSrt(items, sess.getTitle?.());
        }
      },
      true
    );
  }

  function registerSubtitleSession(session) {
    if (!session) return () => {};
    const pageKey = normalizeAsrCacheKey(session.pageUrl || global.location?.href || "");
    if (pageKey && lastSessionPageKey && pageKey !== lastSessionPageKey) {
      subtitleOffsetSec = 0;
    }
    if (pageKey) lastSessionPageKey = pageKey;
    activeSessions.push(session);
    bindSubtitleHotkeys();
    return () => {
      const idx = activeSessions.lastIndexOf(session);
      if (idx >= 0) activeSessions.splice(idx, 1);
    };
  }

  global.BYOKVideo = {
    buildGenericSubtitleRule,
    isPlayableVideoElement,
    findBestVideo,
    hasPlayableVideo,
    ensureAttachContainer,
    observeGenericVideo,
    extractVideoMediaInfo,
    normalizeAsrCacheKey,
    parseTimestampSec,
    getSubtitleOffset,
    adjustSubtitleOffset,
    resetSubtitleOffset,
    buildBilingualSrtContent,
    exportBilingualSrt,
    registerSubtitleSession,
  };
})(globalThis);
