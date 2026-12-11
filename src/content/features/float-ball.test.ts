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

import type { FeatureContext } from "./context";
import {
  FLOAT_BALL_POSITION_KEY,
  FLOAT_BALL_TRANSLATE_MANGA_EVENT,
  MENU_CLOSE_DELAY_MS,
  init,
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
  vi.useRealTimers();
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
    dispose();
  });
});
