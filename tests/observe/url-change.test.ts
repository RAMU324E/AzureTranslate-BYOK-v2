import { afterEach, describe, expect, it, vi } from "vitest";

import { onUrlChange } from "../../src/content/observe/url-change";

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState({}, "", "/");
});

describe("onUrlChange", () => {
  it("fires after pushState and restores history when disconnected", async () => {
    vi.useFakeTimers();
    window.history.replaceState({}, "", "/start");
    const originalPushState = window.history.pushState;
    const callback = vi.fn();
    const stop = onUrlChange(callback);

    window.history.pushState({}, "", "/next?view=1");
    await vi.advanceTimersByTimeAsync(499);
    expect(callback).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(callback).toHaveBeenCalledWith("http://localhost:3000/next?view=1");

    stop();
    expect(window.history.pushState).toBe(originalPushState);
  });

  it("debounces replaceState and hash changes", async () => {
    vi.useFakeTimers();
    window.history.replaceState({}, "", "/start");
    const callback = vi.fn();
    const stop = onUrlChange(callback, 100);

    window.history.replaceState({}, "", "/replaced");
    window.location.hash = "section";
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    await vi.advanceTimersByTimeAsync(100);

    expect(callback).toHaveBeenCalledOnce();
    expect(callback).toHaveBeenCalledWith(
      "http://localhost:3000/replaced#section",
    );
    stop();
  });

  it("detects background imt:spa-url-changed messages and window.navigation events", async () => {
    vi.useFakeTimers();
    window.history.replaceState({}, "", "/spa-start");

    const runtimeListeners = new Set<(message: unknown) => void>();
    vi.stubGlobal("chrome", {
      runtime: {
        onMessage: {
          addListener: vi.fn((fn: (message: unknown) => void) =>
            runtimeListeners.add(fn),
          ),
          removeListener: vi.fn((fn: (message: unknown) => void) =>
            runtimeListeners.delete(fn),
          ),
        },
      },
    });
    const navTarget = new EventTarget();
    Object.defineProperty(window, "navigation", {
      configurable: true,
      value: navTarget,
    });

    try {
      const callback = vi.fn();
      const stop = onUrlChange(callback, 50);

      for (const listener of runtimeListeners) {
        listener({
          type: "imt:spa-url-changed",
          url: "http://localhost:3000/spa-next",
        });
      }
      await vi.advanceTimersByTimeAsync(50);
      expect(callback).toHaveBeenCalledWith("http://localhost:3000/spa-next");

      window.history.replaceState({}, "", "/nav-api-page");
      navTarget.dispatchEvent(new Event("navigatesuccess"));
      await vi.advanceTimersByTimeAsync(50);
      expect(callback).toHaveBeenCalledWith(
        "http://localhost:3000/nav-api-page",
      );

      stop();
      expect(runtimeListeners.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      Reflect.deleteProperty(window, "navigation");
    }
  });
});
