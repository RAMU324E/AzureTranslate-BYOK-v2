import type {
  SubtitleCapture,
  SubtitleCapturePattern,
  SubtitleCue,
  SubtitleNetworkFormat,
} from "../../../shared/subtitle-types";
import { parseCapturedSubtitle } from "./parsers";
import { buildPortedSubtitleAdapters } from "./ported-adapters";

export interface SubtitleCueTrack {
  adapterId: string;
  cues: SubtitleCue[];
  media?: HTMLMediaElement;
  experimental?: boolean;
}

export interface SubtitleCueSource {
  subscribe(listener: (track: SubtitleCueTrack) => void): () => void;
}

export interface SubtitleAdapterContext {
  document: Document;
  captures: SubtitleCaptureHub;
}

export interface SubtitleMountConfig {
  videoSelector?: string;
  containerSelector?: string;
  controlBarSelector?: string;
  insertBeforeSelector?: string;
  asrCompatible?: boolean;
}

export interface SubtitleAdapter {
  id: string;
  experimental?: boolean;
  mountConfig?: SubtitleMountConfig;
  capturePatterns: SubtitleCapturePattern[];
  matches(url: URL): boolean;
  hook(context: SubtitleAdapterContext): SubtitleCueSource;
}

type CaptureListener = (capture: SubtitleCapture) => void;

/** Fan captured responses out to the adapter that requested each URL pattern. */
export class SubtitleCaptureHub {
  private readonly listeners = new Map<string, Set<CaptureListener>>();

  subscribe(adapterId: string, listener: CaptureListener): () => void {
    const listeners = this.listeners.get(adapterId) ?? new Set();
    listeners.add(listener);
    this.listeners.set(adapterId, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(adapterId);
    };
  }

  emit(capture: SubtitleCapture): void {
    for (const listener of this.listeners.get(capture.adapterId) ?? []) {
      listener(capture);
    }
  }
}

function hostMatches(
  url: URL,
  hosts: readonly string[],
  hostPattern?: RegExp,
): boolean {
  if (hostPattern && hostPattern.test(url.hostname)) return true;
  return hosts.some(
    (host) => url.hostname === host || url.hostname.endsWith(`.${host}`),
  );
}

function largestMedia(
  document: Document,
  videoSelector?: string,
): HTMLMediaElement | undefined {
  if (videoSelector) {
    try {
      const preferred = Array.from(
        document.querySelectorAll<HTMLMediaElement>(videoSelector),
      ).filter(
        (el) => el.nodeName === "VIDEO" || el.nodeName === "AUDIO",
      );
      if (preferred.length) {
        preferred.sort((a, b) => {
          const aRect = a.getBoundingClientRect();
          const bRect = b.getBoundingClientRect();
          return bRect.width * bRect.height - aRect.width * aRect.height;
        });
        return preferred[0];
      }
    } catch {
      // Fall back to generic video/audio query.
    }
  }
  const video = Array.from(document.querySelectorAll("video")).sort((a, b) => {
    const aRect = a.getBoundingClientRect();
    const bRect = b.getBoundingClientRect();
    return bRect.width * bRect.height - aRect.width * aRect.height;
  })[0];
  return video ?? document.querySelector("audio") ?? undefined;
}

interface NetworkAdapterOptions {
  path?: RegExp;
  hostPattern?: RegExp;
  experimental?: boolean;
  mountConfig?: SubtitleMountConfig;
}

function networkAdapter(
  id: string,
  hosts: readonly string[],
  urlPattern: string,
  format: SubtitleNetworkFormat,
  options: NetworkAdapterOptions = {},
): SubtitleAdapter {
  const mountConfig = options.mountConfig
    ? { asrCompatible: true, ...options.mountConfig }
    : undefined;
  return {
    id,
    experimental: options.experimental,
    mountConfig,
    capturePatterns: [{ adapterId: id, urlPattern, format }],
    matches: (url) =>
      hostMatches(url, hosts, options.hostPattern) &&
      (!options.path || options.path.test(url.pathname)),
    hook: ({ document, captures }) => ({
      subscribe: (listener) =>
        captures.subscribe(id, (capture) => {
          const cues = parseCapturedSubtitle(capture.format, capture.body);
          if (cues.length) {
            listener({
              adapterId: id,
              cues,
              media: largestMedia(document, mountConfig?.videoSelector),
              experimental: options.experimental,
            });
          }
        }),
    }),
  };
}

/** Convert browser TextTrack cues to the engine's serializable cue shape. */
export function textTrackCues(track: Pick<TextTrack, "cues">): SubtitleCue[] {
  const cues = track.cues;
  if (!cues) return [];
  const output: SubtitleCue[] = [];
  for (let index = 0; index < cues.length; index += 1) {
    const cue = cues[index];
    if (!cue || !("text" in cue) || typeof cue.text !== "string") continue;
    if (cue.endTime <= cue.startTime || !cue.text.trim()) continue;
    output.push({
      id: cue.id || String(index + 1),
      start: cue.startTime,
      end: cue.endTime,
      text: cue.text.trim(),
    });
  }
  return output;
}

function trackSource(document: Document): SubtitleCueSource {
  return {
    subscribe(listener) {
      const modes = new Map<TextTrack, TextTrackMode>();
      const hashes = new WeakMap<HTMLTrackElement, string>();
      const listened = new WeakSet<HTMLTrackElement>();

      const scan = (): void => {
        for (const element of document.querySelectorAll(
          "video track, audio track",
        )) {
          const trackElement = element as HTMLTrackElement;
          const kind = trackElement.kind.toLowerCase();
          if (kind !== "subtitles" && kind !== "captions") continue;
          let track: TextTrack;
          try {
            track = trackElement.track;
          } catch {
            continue;
          }
          if (!modes.has(track)) modes.set(track, track.mode);
          try {
            track.mode = "hidden";
          } catch {
            // A managed player may expose a read-only mode.
          }
          if (!listened.has(trackElement)) {
            listened.add(trackElement);
            trackElement.addEventListener("load", scan);
          }
          const cues = textTrackCues(track);
          const hash = cues
            .map((cue) => `${cue.start}|${cue.end}|${cue.text}`)
            .join("\u0000");
          if (!cues.length || hashes.get(trackElement) === hash) continue;
          hashes.set(trackElement, hash);
          listener({
            adapterId: "generic-track",
            cues,
            media:
              (trackElement.closest(
                "video, audio",
              ) as HTMLMediaElement | null) ?? undefined,
          });
        }
      };

      const observer = new MutationObserver(scan);
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["src", "kind", "default"],
      });
      const interval = window.setInterval(scan, 1_000);
      scan();
      return () => {
        observer.disconnect();
        window.clearInterval(interval);
        for (const [track, mode] of modes) {
          try {
            track.mode = mode;
          } catch {
            // A detached native track may reject writes.
          }
        }
      };
    },
  };
}

const VTT_PATTERN = "(?:\\.vtt(?:$|[?#])|subtitle|caption|texttrack)";
const VTT_SRT_PATTERN =
  "(?:\\.(?:vtt|srt|webvtt)(?:$|[?#])|subtitle|caption|texttrack)";
const TTML_PATTERN =
  "(?:\\.ttml(?:$|[?#])|\\.dfxp(?:$|[?#])|timedtext|subtitle)";

export const SUBTITLE_ADAPTERS: readonly SubtitleAdapter[] = [
  networkAdapter(
    "youtube",
    ["youtube.com", "youtubekids.com"],
    "(?:youtube\\.com|youtubekids\\.com)/api/timedtext",
    "auto",
    {
      mountConfig: {
        videoSelector: "video.html5-main-video, video",
        containerSelector: "#movie_player, .html5-video-player",
        controlBarSelector: ".ytp-right-controls",
      },
    },
  ),
  networkAdapter(
    "netflix",
    ["netflix.com"],
    "(?:[?&]o=|timedtext|\\.dfxp(?:$|[?#])|\\.ttml(?:$|[?#]))",
    "ttml",
  ),
  networkAdapter(
    "primevideo",
    [
      "primevideo.com",
      "amazon.com",
      "amazon.co.uk",
      "amazon.de",
      "amazon.co.jp",
    ],
    TTML_PATTERN,
    "ttml",
  ),
  networkAdapter("disneyplus", ["disneyplus.com"], VTT_PATTERN, "auto", {
    experimental: true,
  }),
  networkAdapter(
    "hbomax",
    ["max.com", "hbomax.com", "hbogoasia.com", "hbogoasia.tw"],
    VTT_PATTERN,
    "auto",
    { experimental: true },
  ),
  networkAdapter("hulu", ["hulu.com"], VTT_PATTERN, "auto", {
    experimental: true,
  }),
  networkAdapter("coursera", ["coursera.org"], VTT_PATTERN, "auto"),
  networkAdapter("udemy", ["udemy.com"], VTT_PATTERN, "auto"),
  networkAdapter("edx", ["edx.org"], VTT_PATTERN, "auto"),
  networkAdapter("khanacademy", ["khanacademy.org"], VTT_PATTERN, "auto"),
  networkAdapter("ted", ["ted.com"], VTT_PATTERN, "auto"),
  networkAdapter("vimeo", ["vimeo.com"], VTT_PATTERN, "auto"),
  networkAdapter("linkedin-learning", ["linkedin.com"], VTT_PATTERN, "auto", {
    path: /^\/learning(?:\/|$)/,
  }),
  networkAdapter(
    "bilibili",
    ["bilibili.com", "bilivideo.com", "hdslb.com"],
    "(?:api\\.bilibili\\.com/x/player/|(?:hdslb|bilivideo)\\.com/.+\\.json|subtitle_url)",
    "bilibili-json",
    {
      mountConfig: {
        videoSelector: ".bpx-player-video-wrap video, video",
        containerSelector: ".bpx-player-video-area, #bilibili-player",
        controlBarSelector: ".bpx-player-control-bottom-right",
      },
    },
  ),
  networkAdapter("twitter", ["twitter.com", "x.com"], VTT_PATTERN, "auto"),
  networkAdapter("facebook", ["facebook.com", "fb.watch"], VTT_PATTERN, "auto"),
  networkAdapter("dailymotion", ["dailymotion.com"], VTT_PATTERN, "auto"),
  // Curated v1 video & anime/streaming adapters (native subtitles + BYOK ASR mount metadata)
  networkAdapter("hanime1", ["hanime1.me", "hanime1.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".plyr__video-wrapper video, video#player, video",
      containerSelector: ".plyr--video",
      controlBarSelector: ".plyr__controls",
      insertBeforeSelector: '[data-plyr="fullscreen"]',
    },
  }),
  networkAdapter("iwara", ["iwara.tv"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter("nicovideo", ["nicovideo.jp"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: "[class*='PlayerContainer'], .MainVideoPlayer",
      controlBarSelector: ".ControllerContainer-right",
    },
  }),
  networkAdapter("bahamut-ani", ["ani.gamer.com.tw"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter(
    "pornhub",
    ["pornhub.com", "pornhubpremium.com"],
    VTT_SRT_PATTERN,
    "auto",
    {
      mountConfig: {
        videoSelector: "video",
        containerSelector: "#player",
        controlBarSelector: ".mhp1138_controlBar",
      },
    },
  ),
  networkAdapter(
    "xvideos",
    ["xvideos.com", "xvideos2.com", "xvideos3.com", "xnxx.com"],
    VTT_SRT_PATTERN,
    "auto",
    {
      mountConfig: {
        videoSelector: "#html5video video, video",
        containerSelector: "#html5video",
        controlBarSelector: "#html5video .buttons-bar",
      },
    },
  ),
  networkAdapter("spankbang", ["spankbang.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter("jable", ["jable.tv", "fs1.app"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".plyr__video-wrapper video, video",
      containerSelector: ".plyr--video",
      controlBarSelector: ".plyr__controls",
      insertBeforeSelector: '[data-plyr="fullscreen"]',
    },
  }),
  networkAdapter(
    "missav",
    ["missav.com", "missav.ws", "missav.ai", "missav.live", "missav123.com"],
    VTT_SRT_PATTERN,
    "auto",
    {
      hostPattern: /(?:^|\.)missav[0-9]*\.[a-z]{2,}$/i,
      mountConfig: {
        videoSelector: ".plyr__video-wrapper video, video",
        containerSelector: ".plyr--video",
        controlBarSelector: ".plyr__controls",
        insertBeforeSelector: '[data-plyr="captions"], [data-plyr="fullscreen"]',
      },
    },
  ),
  networkAdapter("twitch", ["twitch.tv"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".video-player__container",
      controlBarSelector: ".player-controls__right-control-group",
    },
  }),
  networkAdapter("kick", ["kick.com"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".video-js, [data-vjs-player]",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter("odysee", ["odysee.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".video-js video, video",
      containerSelector: ".video-js",
      controlBarSelector: ".vjs-control-bar",
      insertBeforeSelector: ".vjs-fullscreen-control",
    },
  }),
  networkAdapter(
    "hianime",
    [
      "hianime.to",
      "hianimez.to",
      "aniwatchtv.to",
      "kaido.to",
      "9animetv.to",
      "megacloud.tv",
      "megacloud.blog",
      "rabbitstream.net",
      "vidplay.online",
    ],
    VTT_SRT_PATTERN,
    "auto",
    {
      mountConfig: {
        videoSelector: ".jw-wrapper video, video",
        containerSelector: ".jw-wrapper",
        controlBarSelector: ".jw-button-container",
        insertBeforeSelector: ".jw-icon-cc, .jw-icon-fullscreen",
      },
    },
  ),
  networkAdapter("rule34video", ["rule34video.com"], VTT_SRT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".fp-player, .flowplayer",
      controlBarSelector: ".fp-controls",
    },
  }),
  networkAdapter(
    "reddit",
    ["reddit.com"],
    "(?:\\.vtt(?:$|[?#])|v\\.redd\\.it/.+\\.vtt|subtitle|caption)",
    "auto",
    {
      mountConfig: {
        videoSelector: "shreddit-player-2 video, video",
        containerSelector: "shreddit-player-2, .media-element",
        controlBarSelector: ".disappearing-controls",
      },
    },
  ),
  networkAdapter(
    "crunchyroll",
    ["crunchyroll.com"],
    "(?:\\.vtt(?:$|[?#])|\\.ass(?:$|[?#])|subtitle|timedtext)",
    "auto",
    {
      mountConfig: {
        videoSelector: "#vilos video, video",
        containerSelector: "#vilos",
        controlBarSelector: "[data-testid='vilos-controls'], #vilos",
      },
    },
  ),
  networkAdapter(
    "tver",
    ["tver.jp"],
    "(?:track.*(?:[0-9a-z]{12}\\.vtt|[0-9a-z-]{36}\\?ts=)|\\.vtt(?:$|[?#]))",
    "auto",
    {
      mountConfig: {
        videoSelector: "video",
        containerSelector: "[class^='PlayerLayout_container']",
        controlBarSelector: "[class^='VodController_buttons']",
        insertBeforeSelector: "[class*='VodController_subtitle']",
      },
    },
  ),
  networkAdapter(
    "hstream",
    ["hstream.moe"],
    "(?:/texttrack/.*\\.(?:vtt|webvtt)|\\.vtt(?:$|[?#]))",
    "auto",
    {
      mountConfig: {
        videoSelector: "video-js video, video",
        containerSelector: "video-js[id^='vjs_video'], .video-container",
        controlBarSelector: ".vjs-control-bar",
        insertBeforeSelector: ".vjs-playback-rate",
      },
    },
  ),
  networkAdapter("rumble", ["rumble.com"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: "video",
      containerSelector: ".video-player",
      controlBarSelector:
        ".videoPlayer-Rumble-cls > div > div:nth-child(5) > div:nth-child(3)",
      insertBeforeSelector: "[title='Playback settings']",
    },
  }),
  networkAdapter("vk", ["vk.com", "vkvideo.ru"], VTT_PATTERN, "auto", {
    mountConfig: {
      videoSelector: ".videoplayer_media_provider video, video",
      containerSelector: "#video_player, .videoplayer_media_provider",
      controlBarSelector: ".videoplayer_controls",
      insertBeforeSelector: ".videoplayer_btn_subtitles",
    },
  }),
  ...buildPortedSubtitleAdapters(networkAdapter),
  {
    id: "generic-track",
    capturePatterns: [],
    matches: () => true,
    hook: ({ document }) => trackSource(document),
  },
];

export function matchingSubtitleAdapters(
  value: string | URL,
): SubtitleAdapter[] {
  let url: URL;
  try {
    url = value instanceof URL ? value : new URL(value);
  } catch {
    return [];
  }
  return SUBTITLE_ADAPTERS.filter((adapter) => adapter.matches(url));
}

export function getCuratedVideoSiteMount(
  value: string | URL,
): SubtitleMountConfig | undefined {
  const normalized =
    typeof value === "string" && value.trim() && !value.includes("://")
      ? `https://${value.trim()}/`
      : value;
  const matched = matchingSubtitleAdapters(normalized).find(
    (adapter) => adapter.id !== "generic-track" && adapter.mountConfig,
  );
  return matched?.mountConfig;
}
