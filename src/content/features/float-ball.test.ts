import { afterEach, describe, expect, it, vi } from "vitest";

const browserMock = vi.hoisted(() => ({
  storage: {
    local: {
      get: vi.fn().mockResolvedValue({}),
      set: vi.fn().mockResolvedValue(undefined),
    },
  },
  runtime: {
    openOptionsPage: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("webextension-polyfill", () => ({ default: browserMock }));

import { setUiLocaleOverride } from "../../ui/shared/i18n";
import type { FeatureContext } from "./context";
import {
  FLOAT_BALL_EXPORT_MANGA_EVENT,
  FLOAT_BALL_MANGA_EXPORT_STATE_EVENT,
  FLOAT_BALL_POSITION_KEY,
  FLOAT_BALL_TRANSLATE_MANGA_EVENT,
  FLOAT_DOCK_READY_EVENT,
  MENU_CLOSE_DELAY_MS,
  type EdgeDockBridge,
  init,
  resetHiddenDockPages,
} from "./float-ball";

function createContext(
  overrides: Partial<FeatureContext["config"]> = {},
  initialTranslated = false,
): { ctx: FeatureContext; setTranslated: (v: boolean) => void } {
  let translated = initialTranslated;
  const ctx: FeatureContext = {
    config: {
      floatBall: { enabled: true, position: "right" },
      translationMode: "dual",
      uiTheme: "system",
      alwaysTranslateSites: [],
      neverTranslateSites: [],
      ...overrides,
    } as unknown as FeatureContext["config"],
    rule: { matches: ["<all_urls>"] },
    translateText: vi.fn(),
    translateParagraph: vi.fn(),
    toggleTranslate: vi.fn(() => {
      translated = !translated;
    }),
    isTranslated: vi.fn(() => translated),
  };
  return {
    ctx,
    setTranslated: (v) => {
      translated = v;
    },
  };
}

afterEach(() => {
  setUiLocaleOverride("auto");
  vi.useRealTimers();
  resetHiddenDockPages();
  delete (window as Window & { __byokMangaExportCount?: number })
    .__byokMangaExportCount;
  document.body.replaceChildren();
  document.documentElement
    .querySelectorAll("[data-imt], [data-byok]")
    .forEach((element) => element.remove());
  vi.clearAllMocks();
});

describe("upgraded floating ball", () => {
  it("opens quick menu on hover and keeps it open during the ~220ms mouseleave grace window", () => {
    vi.useFakeTimers();
    const { ctx } = createContext({ uiTheme: "dark" });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    expect(host.dataset.theme).toBe("dark");
    const wrap = host.shadowRoot!.querySelector<HTMLElement>(".wrap")!;
    const menu = host.shadowRoot!.querySelector<HTMLElement>(".menu")!;

    expect(menu.hidden).toBe(true);
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    expect(menu.hidden).toBe(false);

    wrap.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(MENU_CLOSE_DELAY_MS - 40);
    expect(menu.hidden).toBe(false);

    // Re-entering cancels the close timer
    wrap.dispatchEvent(new MouseEvent("mouseenter"));
    vi.advanceTimersByTime(MENU_CLOSE_DELAY_MS + 50);
    expect(menu.hidden).toBe(false);

    // Leaving for the full grace window closes the menu
    wrap.dispatchEvent(new MouseEvent("mouseleave"));
    vi.advanceTimersByTime(MENU_CLOSE_DELAY_MS);
    expect(menu.hidden).toBe(true);

    dispose();
  });

  it("toggles dual <-> translation-only mode with dynamic menu label", () => {
    const { ctx } = createContext({ translationMode: "dual" });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const toggleModeBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="toggle-mode"]',
    )!;

    expect(toggleModeBtn.textContent).toBe("切换为仅译文");
    toggleModeBtn.click();

    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "setConfig",
      patch: { translationMode: "translation" },
    });
    expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);
    expect(toggleModeBtn.textContent).toBe("切换为双语对照");

    toggleModeBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenCalledWith({
      type: "setConfig",
      patch: { translationMode: "dual" },
    });
    expect(toggleModeBtn.textContent).toBe("切换为仅译文");

    dispose();
  });

  it("dispatches manga translate event and falls back to clicking mounted manga button", () => {
    const { ctx } = createContext();
    const dispose = init(ctx);

    const mangaHost = document.createElement("div");
    mangaHost.dataset.byok = "manga-button";
    const mangaShadow = mangaHost.attachShadow({ mode: "open" });
    const mangaBtn = document.createElement("button");
    mangaBtn.className = "m-btn";
    const onMangaBtnClick = vi.fn();
    mangaBtn.addEventListener("click", onMangaBtnClick);
    mangaShadow.append(mangaBtn);
    document.documentElement.append(mangaHost);

    const onWindowEvent = vi.fn();
    window.addEventListener(FLOAT_BALL_TRANSLATE_MANGA_EVENT, onWindowEvent);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="translate-manga"]')!
      .click();

    expect(onWindowEvent).toHaveBeenCalledTimes(1);
    expect(onMangaBtnClick).toHaveBeenCalledTimes(1);

    window.removeEventListener(FLOAT_BALL_TRANSLATE_MANGA_EVENT, onWindowEvent);
    dispose();
  });

  it("toggles always-site and never-site mutually exclusively and supports hide-page & settings", () => {
    const hostname = window.location.hostname;
    const { ctx } = createContext({}, true);
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const alwaysBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="always-site"]',
    )!;
    const neverBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="never-site"]',
    )!;
    const hideBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="hide-page"]',
    )!;
    const settingsBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="settings"]',
    )!;

    alwaysBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: {
        alwaysTranslateSites: [hostname],
        neverTranslateSites: [],
      },
    });
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("true");

    // Switching to never-site removes hostname from alwaysTranslateSites and turns off translation
    neverBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: {
        alwaysTranslateSites: [],
        neverTranslateSites: [hostname],
      },
    });
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("false");
    expect(neverBtn.getAttribute("aria-checked")).toBe("true");
    expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);

    // Toggling never-site again removes it
    neverBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "setConfig",
      patch: {
        alwaysTranslateSites: [],
        neverTranslateSites: [],
      },
    });
    expect(neverBtn.getAttribute("aria-checked")).toBe("false");

    settingsBtn.click();
    expect(browserMock.runtime.sendMessage).toHaveBeenLastCalledWith({
      type: "openOptions",
    });

    hideBtn.click();
    expect(host.hidden).toBe(true);
    expect(host.style.display).toBe("none");

    dispose();
  });

  it("still exports FLOAT_BALL_POSITION_KEY and toggles translation on click", () => {
    expect(FLOAT_BALL_POSITION_KEY).toBe("floatBallPos");
    const { ctx } = createContext();
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const ball = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
    ball.click();

    expect(ctx.toggleTranslate).toHaveBeenCalledTimes(1);
    expect(ball.getAttribute("aria-pressed")).toBe("true");
    expect(ball.querySelector("svg")).not.toBeNull();
    dispose();
  });

  it("mounts and unmounts the unified manga slot inside the same frosted edge-dock capsule", () => {
    const onReady = vi.fn();
    window.addEventListener(FLOAT_DOCK_READY_EVENT, onReady);

    const { ctx } = createContext({ uiTheme: "light" });
    const dispose = init(ctx);

    const dock = (window as Window & { __byokEdgeDock?: EdgeDockBridge })
      .__byokEdgeDock;
    expect(dock).toBeDefined();
    expect(onReady).toHaveBeenCalledTimes(1);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const divider = host.shadowRoot!.querySelector<HTMLElement>(".slot-divider")!;
    const mangaSlot = host.shadowRoot!.querySelector<HTMLElement>(".manga-slot")!;
    const badge = host.shadowRoot!.querySelector<HTMLElement>(".m-badge")!;
    expect(divider.hidden).toBe(true);
    expect(mangaSlot.hidden).toBe(true);

    const onMangaClick = vi.fn();
    const handle = dock!.mountMangaSlot({
      onClick: onMangaClick,
      initialState: { active: false, busy: false },
    });

    expect(divider.hidden).toBe(false);
    expect(mangaSlot.hidden).toBe(false);
    const label = handle.button.querySelector<HTMLElement>(".m-label");
    expect(label).not.toBeNull();
    expect(label!.textContent).toBe("M");
    expect(handle.button.querySelector("svg")).toBeNull();

    handle.setState({ active: true, busy: true, badge: "3/14" });
    expect(handle.button.getAttribute("aria-pressed")).toBe("true");
    expect(handle.button.dataset.busy).toBe("1");
    expect(badge.hidden).toBe(false);
    expect(badge.textContent).toBe("3/14");

    handle.button.click();
    expect(onMangaClick).toHaveBeenCalledTimes(1);

    handle.unmount();
    expect(divider.hidden).toBe(true);
    expect(mangaSlot.hidden).toBe(true);
    expect(badge.hidden).toBe(true);

    window.removeEventListener(FLOAT_DOCK_READY_EVENT, onReady);
    dispose();
    expect(
      (window as Window & { __byokEdgeDock?: EdgeDockBridge }).__byokEdgeDock,
    ).toBeUndefined();
  });

  it("does not mount inside an iframe (window !== window.top)", () => {
    const origTop = Object.getOwnPropertyDescriptor(window, "top");
    Object.defineProperty(window, "top", {
      value: {} as Window,
      configurable: true,
    });
    try {
      const { ctx } = createContext();
      const dispose = init(ctx);
      expect(document.querySelector('[data-imt="float-ball"]')).toBeNull();
      dispose();
    } finally {
      if (origTop) {
        Object.defineProperty(window, "top", origTop);
      } else {
        Object.defineProperty(window, "top", {
          value: window,
          configurable: true,
        });
      }
    }
  });

  it("syncs active state on imt:page-state-changed and persists hide-page across re-init", () => {
    const { ctx, setTranslated } = createContext({}, false);
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const ball = host.shadowRoot!.querySelector<HTMLButtonElement>(".ball")!;
    expect(ball.getAttribute("aria-pressed")).toBe("false");

    setTranslated(true);
    window.dispatchEvent(new CustomEvent("imt:page-state-changed"));
    expect(ball.getAttribute("aria-pressed")).toBe("true");

    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="hide-page"]')!
      .click();
    dispose();

    // SPA re-mount on the same page should stay hidden
    const disposeAgain = init(ctx);
    expect(document.querySelector('[data-imt="float-ball"]')).toBeNull();
    disposeAgain();
  });

  it("shows a bottom toast when translate-manga is clicked while manga is disabled", () => {
    const { ctx } = createContext({
      manga: { enabled: false } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="translate-manga"]')!
      .click();

    const toast = document.querySelector<HTMLElement>('[data-byok="dock-toast"]');
    expect(toast).not.toBeNull();
    expect(toast!.textContent).toBe(
      "漫画翻译未启用，请在设置 → 漫画 / 图片中开启",
    );
    dispose();
  });

  it("renders English menu and toast labels when uiLanguage is en", () => {
    const { ctx } = createContext({
      uiLanguage: "en",
      manga: { enabled: false } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const toggleModeBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="toggle-mode"]',
    )!;
    const settingsBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="settings"]',
    )!;
    expect(toggleModeBtn.textContent).toBe("Switch to translation only");
    expect(settingsBtn.textContent).toBe("Open settings");

    host.shadowRoot!
      .querySelector<HTMLButtonElement>('[data-action="translate-manga"]')!
      .click();
    const toast = document.querySelector<HTMLElement>('[data-byok="dock-toast"]');
    expect(toast!.textContent).toBe(
      "Manga translation is disabled. Enable it in Settings → Manga / Image.",
    );
    dispose();
  });

  it("refreshes mode, site checkboxes, and theme in place without recreating the dock host", () => {
    const hostname = window.location.hostname;
    const { ctx } = createContext({
      translationMode: "dual",
      uiTheme: "light",
      alwaysTranslateSites: [],
      neverTranslateSites: [],
    });
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const toggleModeBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="toggle-mode"]',
    )!;
    const alwaysBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="always-site"]',
    )!;
    expect(host.dataset.theme).toBe("light");
    expect(toggleModeBtn.textContent).toBe("切换为仅译文");
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("false");

    // Simulate a live FeatureContext config update from another tab
    ctx.config = {
      ...ctx.config,
      translationMode: "translation",
      uiTheme: "dark",
      alwaysTranslateSites: [hostname],
    };
    dispose.refresh?.();

    const hostAfter = document.querySelector<HTMLElement>(
      '[data-imt="float-ball"]',
    )!;
    expect(hostAfter).toBe(host);
    expect(hostAfter.dataset.theme).toBe("dark");
    expect(toggleModeBtn.textContent).toBe("切换为双语对照");
    expect(alwaysBtn.getAttribute("aria-checked")).toBe("true");

    dispose();
  });

  it("shows export PDF/ZIP buttons dynamically when translated manga count > 0 and dispatches export events", () => {
    const { ctx } = createContext();
    const dispose = init(ctx);

    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const pdfBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="export-manga-pdf"]',
    )!;
    const zipBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="export-manga-zip"]',
    )!;

    // Hidden on normal pages when no manga images are translated
    expect(pdfBtn.hidden).toBe(true);
    expect(zipBtn.hidden).toBe(true);

    // Appears with live page count when manga engine reports translated pages
    window.dispatchEvent(
      new CustomEvent(FLOAT_BALL_MANGA_EXPORT_STATE_EVENT, {
        detail: { count: 7 },
      }),
    );
    expect(pdfBtn.hidden).toBe(false);
    expect(zipBtn.hidden).toBe(false);
    expect(pdfBtn.textContent).toBe("导出译图 PDF (7)");
    expect(zipBtn.textContent).toBe("导出译图 ZIP (7)");

    const receivedFormats: string[] = [];
    const onExport = (e: Event) => {
      e.preventDefault();
      receivedFormats.push(
        (e as CustomEvent<{ format: string }>).detail.format,
      );
    };
    window.addEventListener(FLOAT_BALL_EXPORT_MANGA_EVENT, onExport);

    pdfBtn.click();
    zipBtn.click();
    expect(receivedFormats).toEqual(["pdf", "zip"]);

    // Hides again once count returns to 0
    window.dispatchEvent(
      new CustomEvent(FLOAT_BALL_MANGA_EXPORT_STATE_EVENT, {
        detail: { count: 0 },
      }),
    );
    expect(pdfBtn.hidden).toBe(true);
    expect(zipBtn.hidden).toBe(true);

    window.removeEventListener(FLOAT_BALL_EXPORT_MANGA_EVENT, onExport);
    dispose();
  });

  it("reads pre-existing window.__byokMangaExportCount on mount and hides export items when manga is disabled", () => {
    (window as Window & { __byokMangaExportCount?: number })
      .__byokMangaExportCount = 4;
    const { ctx } = createContext({
      manga: { enabled: true } as FeatureContext["config"]["manga"],
    });
    const dispose = init(ctx);
    const host = document.querySelector<HTMLElement>('[data-imt="float-ball"]')!;
    const pdfBtn = host.shadowRoot!.querySelector<HTMLButtonElement>(
      '[data-action="export-manga-pdf"]',
    )!;
    expect(pdfBtn.hidden).toBe(false);
    expect(pdfBtn.textContent).toBe("导出译图 PDF (4)");

    // Disabling manga hides export items on refresh
    ctx.config = {
      ...ctx.config,
      manga: { enabled: false } as FeatureContext["config"]["manga"],
    };
    dispose.refresh?.();
    expect(pdfBtn.hidden).toBe(true);
    dispose();
  });
});
