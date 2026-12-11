import { afterEach, describe, expect, it, vi } from "vitest";

import {
  compileCapturePatterns,
  installMainWorldInterceptor,
  matchCapturePatterns,
} from "../../src/content/features/subtitle/interceptor";

const patterns = [
  {
    adapterId: "test",
    urlPattern: "\\.vtt(?:$|[?#])",
    format: "webvtt" as const,
  },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MAIN-world subtitle interceptor", () => {
  it("ignores invalid regexes and matches declared patterns", () => {
    const compiled = compileCapturePatterns([
      ...patterns,
      { adapterId: "bad", urlPattern: "[", format: "auto" },
    ]);
    expect(compiled).toHaveLength(1);
    expect(
      matchCapturePatterns("https://cdn.test/subs.vtt?x=1", compiled),
    ).toEqual(patterns);
  });

  it("copies matching fetch bodies without replacing the response", async () => {
    const fetchMock = vi.fn(async () => new Response("WEBVTT\n\n"));
    const originalFetch = window.fetch;
    window.fetch = fetchMock;
    const postMessage = vi.spyOn(window, "postMessage");
    const dispose = installMainWorldInterceptor(window);
    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: { source: "imt-subtitle-content", type: "configure", patterns },
      }),
    );
    const response = await window.fetch("https://cdn.test/subs.vtt?x=1");
    expect(await response.text()).toBe("WEBVTT\n\n");
    await Promise.resolve();
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "imt-subtitle-main",
        type: "captured",
        capture: expect.objectContaining({
          adapterId: "test",
          body: "WEBVTT\n\n",
        }),
      }),
      "*",
    );
    dispose();
    window.fetch = originalFetch;
  });

  it("handles probe-youtube-captions in main-world by fetching ytInitialPlayerResponse captionTracks once", async () => {
    const json3Body = JSON.stringify({
      events: [{ tStartMs: 0, dDurationMs: 1500, segs: [{ utf8: "Hello YT" }] }],
    });
    const fetchMock = vi.fn(async () => new Response(json3Body, { status: 200 }));
    const originalFetch = window.fetch;
    window.fetch = fetchMock;
    const ytWin = window as unknown as {
      ytInitialPlayerResponse?: unknown;
      __imtSubtitleInterceptorDispose?: () => void;
      __imtYouTubeCaptionProbeDispose?: () => void;
    };
    ytWin.ytInitialPlayerResponse = {
      videoDetails: { videoId: "probeVid1" },
      captions: {
        playerCaptionsTracklistRenderer: {
          captionTracks: [
            {
              baseUrl: "https://www.youtube.com/api/timedtext?v=probeVid1&lang=en",
              languageCode: "en",
              vssId: ".en",
            },
          ],
        },
      },
    };
    const postMessage = vi.spyOn(window, "postMessage");

    vi.resetModules();
    await import("../../src/content/features/subtitle/main-world");

    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: {
          source: "imt-subtitle-content",
          type: "probe-youtube-captions",
          videoId: "probeVid1",
        },
      }),
    );

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://www.youtube.com/api/timedtext?v=probeVid1&lang=en&fmt=json3",
      { credentials: "same-origin" },
    );
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        source: "imt-subtitle-main",
        type: "captured",
        capture: expect.objectContaining({
          adapterId: "youtube",
          format: "auto",
          body: json3Body,
        }),
      }),
      "*",
    );

    window.dispatchEvent(
      new MessageEvent("message", {
        source: window,
        data: { source: "imt-subtitle-content", type: "dispose" },
      }),
    );
    delete ytWin.ytInitialPlayerResponse;
    window.fetch = originalFetch;
  });
});
