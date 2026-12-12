/**
 * Minimal HTML5 video detection & media URL extraction helpers for ASR overlay.
 */

(function (global) {
  "use strict";

  const CURATED_VIDEO_SITES = [
    { id: "hanime1", hosts: ["hanime1.me", "hanime1.com"], videoSelector: ".plyr__video-wrapper video, video#player, video", containerSelector: ".plyr--video", controlBarSelector: ".plyr__controls", insertBeforeSelector: '[data-plyr="fullscreen"]' },
    { id: "iwara", hosts: ["iwara.tv"], videoSelector: ".video-js video, video", containerSelector: ".video-js", controlBarSelector: ".vjs-control-bar", insertBeforeSelector: ".vjs-fullscreen-control" },
    { id: "nicovideo", hosts: ["nicovideo.jp"], videoSelector: "video", containerSelector: "[class*='PlayerContainer'], .MainVideoPlayer", controlBarSelector: ".ControllerContainer-right" },
    { id: "bahamut-ani", hosts: ["ani.gamer.com.tw"], videoSelector: ".video-js video, video", containerSelector: ".video-js", controlBarSelector: ".vjs-control-bar", insertBeforeSelector: ".vjs-fullscreen-control" },
    { id: "pornhub", hosts: ["pornhub.com", "pornhubpremium.com"], videoSelector: "video", containerSelector: "#player", controlBarSelector: ".mhp1138_controlBar" },
    { id: "xvideos", hosts: ["xvideos.com", "xvideos2.com", "xvideos3.com", "xnxx.com"], videoSelector: "#html5video video, video", containerSelector: "#html5video", controlBarSelector: "#html5video .buttons-bar" },
    { id: "spankbang", hosts: ["spankbang.com"], videoSelector: ".video-js video, video", containerSelector: ".video-js", controlBarSelector: ".vjs-control-bar", insertBeforeSelector: ".vjs-fullscreen-control" },
    { id: "jable", hosts: ["jable.tv", "fs1.app"], videoSelector: ".plyr__video-wrapper video, video", containerSelector: ".plyr--video", controlBarSelector: ".plyr__controls", insertBeforeSelector: '[data-plyr="fullscreen"]' },
    { id: "missav", hosts: ["missav.com", "missav.ws", "missav.ai", "missav.live", "missav123.com"], hostPattern: /(?:^|\.)missav[0-9]*\.[a-z]{2,}$/i, videoSelector: ".plyr__video-wrapper video, video", containerSelector: ".plyr--video", controlBarSelector: ".plyr__controls", insertBeforeSelector: '[data-plyr="captions"], [data-plyr="fullscreen"]' },
    { id: "twitch", hosts: ["twitch.tv"], videoSelector: "video", containerSelector: ".video-player__container", controlBarSelector: ".player-controls__right-control-group" },
    { id: "kick", hosts: ["kick.com"], videoSelector: "video", containerSelector: ".video-js, [data-vjs-player]", controlBarSelector: ".vjs-control-bar", insertBeforeSelector: ".vjs-fullscreen-control" },
    { id: "odysee", hosts: ["odysee.com"], videoSelector: ".video-js video, video", containerSelector: ".video-js", controlBarSelector: ".vjs-control-bar", insertBeforeSelector: ".vjs-fullscreen-control" },
    { id: "hianime", hosts: ["hianime.to", "hianimez.to", "aniwatchtv.to", "kaido.to", "9animetv.to", "megacloud.tv", "megacloud.blog", "rabbitstream.net", "vidplay.online"], videoSelector: ".jw-wrapper video, video", containerSelector: ".jw-wrapper", controlBarSelector: ".jw-button-container", insertBeforeSelector: ".jw-icon-cc, .jw-icon-fullscreen" },
    { id: "rule34video", hosts: ["rule34video.com"], videoSelector: "video", containerSelector: ".fp-player, .flowplayer", controlBarSelector: ".fp-controls" },
    { id: "reddit", hosts: ["reddit.com"], videoSelector: "shreddit-player-2 video, video", containerSelector: "shreddit-player-2, .media-element", controlBarSelector: ".disappearing-controls" },
    { id: "crunchyroll", hosts: ["crunchyroll.com"], videoSelector: "#vilos video, video", containerSelector: "#vilos", controlBarSelector: "[data-testid='vilos-controls'], #vilos" },
    { id: "tver", hosts: ["tver.jp"], videoSelector: "video", containerSelector: "[class^='PlayerLayout_container']", controlBarSelector: "[class^='VodController_buttons']", insertBeforeSelector: "[class*='VodController_subtitle']" },
    { id: "hstream", hosts: ["hstream.moe"], videoSelector: "video-js video, video", containerSelector: "video-js[id^='vjs_video'], .video-container", controlBarSelector: ".vjs-control-bar", insertBeforeSelector: ".vjs-playback-rate" },
    { id: "rumble", hosts: ["rumble.com"], videoSelector: "video", containerSelector: ".video-player", controlBarSelector: ".videoPlayer-Rumble-cls > div > div:nth-child(5) > div:nth-child(3)", insertBeforeSelector: "[title='Playback settings']" },
    { id: "vk", hosts: ["vk.com", "vkvideo.ru"], videoSelector: ".videoplayer_media_provider video, video", containerSelector: "#video_player, .videoplayer_media_provider", controlBarSelector: ".videoplayer_controls", insertBeforeSelector: ".videoplayer_btn_subtitles" },
  ];

  function matchCuratedVideoSite(rawHost) {
    const host = String(rawHost || global.location?.hostname || "")
      .trim()
      .toLowerCase();
    if (!host) return null;
    for (const site of CURATED_VIDEO_SITES) {
      if (site.hostPattern && site.hostPattern.test(host)) return site;
      if (site.hosts.some((h) => host === h || host.endsWith("." + h))) {
        return site;
      }
    }
    return null;
  }

  function buildGenericSubtitleRule(hostname) {
    const curated = matchCuratedVideoSite(hostname);
    return {
      siteId: curated?.id || "generic",
      videoSelector: curated?.videoSelector || "video",
      attachRule: {
        appendSelector: curated?.containerSelector || "video<-parent",
      },
      quickButtonRule: {
        appendSelector: curated?.controlBarSelector || "video<-parent",
        ...(curated?.insertBeforeSelector
          ? { insertBeforeSelector: curated.insertBeforeSelector }
          : {}),
      },
    };
  }

  function isPlayableVideoElement(video) {
    if (!video || video.nodeName !== "VIDEO" || !video.isConnected) return false;
    if (video.loop && video.muted && !video.controls) return false;
    try {
      const style = global.getComputedStyle(video);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        style.opacity === "0"
      ) {
        return false;
      }
      const rect = video.getBoundingClientRect();
      const bigEnough = rect.width >= 200 && rect.height >= 120;
      const hasDuration = Number.isFinite(video.duration) && video.duration >= 10;
      const hasSrc = Boolean(
        video.currentSrc ||
          video.getAttribute("src") ||
          video.querySelector("source[src]"),
      );
      if (
        bigEnough &&
        (hasSrc || hasDuration || video.controls || video.readyState > 0)
      ) {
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

  function isHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url.trim());
  }

  function scorePerformanceMediaUrl(url) {
    if (!isHttpUrl(url)) return -1;
    const lower = url.toLowerCase();
    if (
      /\.(jpg|jpeg|png|webp|gif|svg|vtt|srt|ass|css|js|json|woff2?)(\?|$)/i.test(
        lower,
      )
    ) {
      return -1;
    }
    if (/\.m3u8(\?|$)/i.test(lower)) {
      return /master|index|playlist/i.test(lower) ? 100 : 90;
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

  function extractVideoMediaInfo(pageUrl, videoSelector) {
    const passedVideo =
      pageUrl && typeof pageUrl === "object" && pageUrl.nodeName === "VIDEO"
        ? pageUrl
        : null;
    const url = String(
      (passedVideo ? global.location?.href : pageUrl) ||
        global.location?.href ||
        "",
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

  global.BYOKVideo = {
    CURATED_VIDEO_SITES,
    matchCuratedVideoSite,
    buildGenericSubtitleRule,
    isPlayableVideoElement,
    extractVideoMediaInfo,
  };
})(globalThis);
