import browser from "webextension-polyfill";

import { sendToBackground } from "../../shared/messages";
import type { TranslationMode } from "../../shared/types";
import type { FeatureContext } from "./context";

export const FLOAT_BALL_POSITION_KEY = "floatBallPos";
export const FLOAT_BALL_TRANSLATE_MANGA_EVENT = "byok:translate-manga";
export const MENU_CLOSE_DELAY_MS = 220;

interface FloatBallPosition {
  x: number;
  y: number;
}

function isPosition(value: unknown): value is FloatBallPosition {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<FloatBallPosition>;
  return Number.isFinite(candidate.x) && Number.isFinite(candidate.y);
}

function clampPosition(position: FloatBallPosition): FloatBallPosition {
  return {
    x: Math.max(0, Math.min(window.innerWidth - 38, position.x)),
    y: Math.max(0, Math.min(window.innerHeight - 38, position.y)),
  };
}

/** Mount the draggable page translation control and quick-action menu. */
export function init(ctx: FeatureContext): () => void {
  if (!ctx.config.floatBall.enabled) return () => undefined;

  const host = document.createElement("div");
  host.dataset.imt = "float-ball";
  host.dataset.side = ctx.config.floatBall.position;
  host.dataset.theme = ctx.config.uiTheme ?? "system";
  host.style.cssText = [
    "position:fixed",
    "top:50%",
    ctx.config.floatBall.position === "left" ? "left:12px" : "right:12px",
    "transform:translateY(-50%)",
    "z-index:2147483647",
  ].join(";");

  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host {
        color-scheme: light dark;
        font-family: system-ui, -apple-system, "PingFang SC", "Segoe UI", sans-serif;
        --fb-surface: #ffffff;
        --fb-border: #dbe3ee;
        --fb-text: #1e293b;
        --fb-muted: #64748b;
        --fb-hover: #f1f5f9;
        --fb-active-bg: #eff6ff;
        --fb-active-text: #1d4ed8;
        --fb-divider: #e2e8f0;
        --fb-shadow: 0 10px 28px rgb(15 23 42 / 14%), 0 2px 6px rgb(15 23 42 / 8%);
      }
      :host([data-theme="dark"]) {
        --fb-surface: #161b26;
        --fb-border: #2a3345;
        --fb-text: #e2e8f0;
        --fb-muted: #94a3b8;
        --fb-hover: #222b3c;
        --fb-active-bg: #1e2e4d;
        --fb-active-text: #93c5fd;
        --fb-divider: #263042;
        --fb-shadow: 0 12px 30px rgb(0 0 0 / 48%), 0 2px 8px rgb(0 0 0 / 32%);
      }
      @media (prefers-color-scheme: dark) {
        :host(:not([data-theme="light"])) {
          --fb-surface: #161b26;
          --fb-border: #2a3345;
          --fb-text: #e2e8f0;
          --fb-muted: #94a3b8;
          --fb-hover: #222b3c;
          --fb-active-bg: #1e2e4d;
          --fb-active-text: #93c5fd;
          --fb-divider: #263042;
          --fb-shadow: 0 12px 30px rgb(0 0 0 / 48%), 0 2px 8px rgb(0 0 0 / 32%);
        }
      }
      button { font: inherit; }
      .wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .ball {
        position: relative;
        width: 38px;
        height: 38px;
        border: 1px solid rgb(255 255 255 / 26%);
        border-radius: 50%;
        color: #f8fbff;
        background: #2f6fe4;
        box-shadow: 0 4px 14px rgb(24 56 122 / 26%);
        cursor: grab;
        display: grid;
        place-items: center;
        font-size: 15px;
        font-weight: 700;
        line-height: 1;
        padding: 0;
        user-select: none;
        transition: transform 140ms ease, box-shadow 140ms ease, background-color 140ms ease;
      }
      .ball:hover,
      .ball:focus-visible {
        background: #2563eb;
        transform: scale(1.05);
        box-shadow: 0 6px 18px rgb(24 56 122 / 34%);
        outline: none;
      }
      .ball:active {
        cursor: grabbing;
        transform: scale(0.96);
      }
      .ball[aria-pressed="true"] {
        background: #1d4ed8;
        box-shadow: 0 0 0 2.5px rgb(96 165 250 / 48%), 0 4px 14px rgb(24 56 122 / 36%);
      }
      .ball[data-busy="true"]::after {
        content: "";
        position: absolute;
        inset: -3px;
        border-radius: 50%;
        border: 2px solid rgb(96 165 250 / 70%);
        border-top-color: transparent;
        animation: fbSpin 0.8s linear infinite;
        pointer-events: none;
      }
      .status-dot {
        position: absolute;
        top: 1px;
        right: 1px;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #22c55e;
        border: 1.5px solid #f8fbff;
        display: none;
        pointer-events: none;
      }
      .ball[aria-pressed="true"] + .status-dot {
        display: block;
      }
      .menu {
        position: absolute;
        right: 46px;
        top: 50%;
        transform: translateY(-50%);
        min-width: 168px;
        padding: 5px;
        border: 1px solid var(--fb-border);
        border-radius: 10px;
        background: var(--fb-surface);
        box-shadow: var(--fb-shadow);
      }
      :host([data-side="left"]) .menu {
        left: 46px;
        right: auto;
      }
      .menu[hidden] {
        display: none;
      }
      .menu button {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        width: 100%;
        border: 0;
        border-radius: 6px;
        padding: 7px 10px;
        color: var(--fb-text);
        background: transparent;
        text-align: left;
        font-size: 12.5px;
        line-height: 1.35;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 110ms ease, color 110ms ease;
      }
      .menu button:hover,
      .menu button:focus-visible {
        background: var(--fb-hover);
        outline: none;
      }
      .menu button[aria-checked="true"] {
        background: var(--fb-active-bg);
        color: var(--fb-active-text);
        font-weight: 600;
      }
      .menu .divider {
        height: 1px;
        margin: 4px 6px;
        background: var(--fb-divider);
      }
      @keyframes fbSpin {
        to { transform: rotate(360deg); }
      }
      @media print { :host { display: none !important; } }
    </style>
    <div class="wrap">
      <button class="ball" type="button" title="翻译 / 还原网页 (AzureTranslate)" aria-label="Toggle translation" aria-haspopup="menu" aria-expanded="false">译</button>
      <span class="status-dot" aria-hidden="true"></span>
      <div class="menu" role="menu" hidden>
        <button type="button" role="menuitem" data-action="toggle-mode">切换为仅译文</button>
        <button type="button" role="menuitem" data-action="translate-manga">翻译漫画</button>
        <div class="divider" role="separator"></div>
        <button type="button" role="menuitemcheckbox" aria-checked="false" data-action="always-site">始终翻译此站</button>
        <button type="button" role="menuitemcheckbox" aria-checked="false" data-action="never-site">从不翻译此站</button>
        <div class="divider" role="separator"></div>
        <button type="button" role="menuitem" data-action="hide-page">在当前页隐藏悬浮球</button>
        <button type="button" role="menuitem" data-action="settings">打开设置</button>
      </div>
    </div>
  `;

  const wrap = shadow.querySelector<HTMLElement>(".wrap")!;
  const button = shadow.querySelector<HTMLButtonElement>(".ball")!;
  const menu = shadow.querySelector<HTMLElement>(".menu")!;
  const toggleModeBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="toggle-mode"]',
  )!;
  const alwaysSiteBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="always-site"]',
  )!;
  const neverSiteBtn = menu.querySelector<HTMLButtonElement>(
    '[data-action="never-site"]',
  )!;

  let currentMode: TranslationMode = ctx.config.translationMode ?? "dual";
  let alwaysSites = [...(ctx.config.alwaysTranslateSites ?? [])];
  let neverSites = [...(ctx.config.neverTranslateSites ?? [])];

  const syncMenuLabels = (): void => {
    const hostname = window.location.hostname;
    const isAlways = Boolean(hostname) && alwaysSites.includes(hostname);
    const isNever = Boolean(hostname) && neverSites.includes(hostname);

    toggleModeBtn.textContent =
      currentMode === "translation" ? "切换为双语对照" : "切换为仅译文";
    alwaysSiteBtn.textContent = isAlways ? "取消始终翻译此站" : "始终翻译此站";
    alwaysSiteBtn.setAttribute("aria-checked", String(isAlways));
    neverSiteBtn.textContent = isNever ? "取消从不翻译此站" : "从不翻译此站";
    neverSiteBtn.setAttribute("aria-checked", String(isNever));
  };

  const syncBallState = (busy = false): void => {
    const translated = ctx.isTranslated();
    button.setAttribute("aria-pressed", String(translated));
    button.dataset.busy = busy ? "true" : "false";
  };

  syncMenuLabels();
  syncBallState(false);
  document.documentElement.append(host);

  let disposed = false;
  let positionTouched = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let busyTimer: ReturnType<typeof setTimeout> | undefined;
  let drag:
    | {
        pointerId: number;
        startX: number;
        startY: number;
        left: number;
        top: number;
        moved: boolean;
      }
    | undefined;
  let suppressClick = false;

  const cancelCloseTimer = (): void => {
    if (closeTimer !== undefined) {
      clearTimeout(closeTimer);
      closeTimer = undefined;
    }
  };

  const openMenu = (): void => {
    cancelCloseTimer();
    if (drag?.moved) return;
    syncMenuLabels();
    menu.hidden = false;
    button.setAttribute("aria-expanded", "true");
  };

  const closeMenu = (): void => {
    cancelCloseTimer();
    menu.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };

  const scheduleCloseMenu = (): void => {
    cancelCloseTimer();
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      if (!disposed) closeMenu();
    }, MENU_CLOSE_DELAY_MS);
  };

  const pulseBusy = (): void => {
    if (busyTimer !== undefined) clearTimeout(busyTimer);
    syncBallState(true);
    busyTimer = setTimeout(() => {
      busyTimer = undefined;
      if (!disposed) syncBallState(false);
    }, 320);
  };

  const setPosition = (position: FloatBallPosition): void => {
    const clamped = clampPosition(position);
    host.style.left = `${clamped.x}px`;
    host.style.top = `${clamped.y}px`;
    host.style.right = "auto";
    host.style.transform = "none";
    host.dataset.side = clamped.x < window.innerWidth / 2 ? "left" : "right";
  };

  void browser.storage.local
    .get(FLOAT_BALL_POSITION_KEY)
    .then((stored) => {
      const position = stored[FLOAT_BALL_POSITION_KEY];
      if (!disposed && !positionTouched && isPosition(position)) {
        setPosition(position);
      }
    })
    .catch(() => undefined);

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    positionTouched = true;
    const rect = button.getBoundingClientRect();
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    };
    button.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) >= 4) {
      drag.moved = true;
      closeMenu();
    }
    if (drag.moved) setPosition({ x: drag.left + dx, y: drag.top + dy });
  };

  const onPointerUp = (event: PointerEvent): void => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const completedDrag = drag;
    drag = undefined;
    button.releasePointerCapture?.(event.pointerId);
    if (!completedDrag.moved) return;

    suppressClick = true;
    const left = completedDrag.left + event.clientX - completedDrag.startX;
    const top = completedDrag.top + event.clientY - completedDrag.startY;
    const position = clampPosition({ x: left, y: top });
    setPosition(position);
    void browser.storage.local
      .set({ [FLOAT_BALL_POSITION_KEY]: position })
      .catch(() => undefined);
  };

  const onClick = (): void => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    closeMenu();
    ctx.toggleTranslate();
    pulseBusy();
  };

  const onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    if (menu.hidden) openMenu();
    else closeMenu();
  };

  const onMouseEnter = (): void => {
    openMenu();
  };

  const onMouseLeave = (): void => {
    scheduleCloseMenu();
  };

  const onFocusIn = (): void => {
    cancelCloseTimer();
  };

  const onFocusOut = (event: FocusEvent): void => {
    const related = event.relatedTarget;
    if (related instanceof Node && shadow.contains(related)) return;
    scheduleCloseMenu();
  };

  const triggerMangaTranslate = (): void => {
    const mangaEvent = new CustomEvent(FLOAT_BALL_TRANSLATE_MANGA_EVENT, {
      cancelable: true,
    });
    const notHandled = window.dispatchEvent(mangaEvent);
    if (notHandled) {
      const mangaBtn = document
        .querySelector<HTMLElement>('[data-byok="manga-button"]')
        ?.shadowRoot?.querySelector<HTMLButtonElement>(".m-btn");
      mangaBtn?.click();
    }
  };

  const onMenuClick = (event: Event): void => {
    const target = event.target;
    if (!(target instanceof HTMLButtonElement)) return;
    const action = target.dataset.action;
    closeMenu();

    if (action === "settings") {
      void sendToBackground({ type: "openOptions" }).catch(() => undefined);
      return;
    }

    if (action === "toggle-mode") {
      currentMode = currentMode === "translation" ? "dual" : "translation";
      syncMenuLabels();
      void sendToBackground({
        type: "setConfig",
        patch: { translationMode: currentMode },
      }).catch(() => undefined);
      if (!ctx.isTranslated()) ctx.toggleTranslate();
      syncBallState(false);
      return;
    }

    if (action === "translate-manga") {
      triggerMangaTranslate();
      return;
    }

    if (action === "always-site") {
      const hostname = window.location.hostname;
      if (!hostname) return;
      const wasAlways = alwaysSites.includes(hostname);
      alwaysSites = wasAlways
        ? alwaysSites.filter((site) => site !== hostname)
        : Array.from(new Set([...alwaysSites, hostname]));
      if (!wasAlways) {
        neverSites = neverSites.filter((site) => site !== hostname);
      }
      syncMenuLabels();
      void sendToBackground({
        type: "setConfig",
        patch: {
          alwaysTranslateSites: alwaysSites,
          neverTranslateSites: neverSites,
        },
      }).catch(() => undefined);
      if (!wasAlways && !ctx.isTranslated()) ctx.toggleTranslate();
      syncBallState(false);
      return;
    }

    if (action === "never-site") {
      const hostname = window.location.hostname;
      if (!hostname) return;
      const wasNever = neverSites.includes(hostname);
      neverSites = wasNever
        ? neverSites.filter((site) => site !== hostname)
        : Array.from(new Set([...neverSites, hostname]));
      if (!wasNever) {
        alwaysSites = alwaysSites.filter((site) => site !== hostname);
      }
      syncMenuLabels();
      void sendToBackground({
        type: "setConfig",
        patch: {
          alwaysTranslateSites: alwaysSites,
          neverTranslateSites: neverSites,
        },
      }).catch(() => undefined);
      if (!wasNever && ctx.isTranslated()) ctx.toggleTranslate();
      syncBallState(false);
      return;
    }

    if (action === "hide-page") {
      host.hidden = true;
      host.style.display = "none";
    }
  };

  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!event.composedPath().includes(host)) closeMenu();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") closeMenu();
  };

  const onPointerCancel = (): void => {
    drag = undefined;
  };

  button.addEventListener("pointerdown", onPointerDown);
  button.addEventListener("click", onClick);
  button.addEventListener("contextmenu", onContextMenu);
  wrap.addEventListener("mouseenter", onMouseEnter);
  wrap.addEventListener("mouseleave", onMouseLeave);
  wrap.addEventListener("focusin", onFocusIn);
  wrap.addEventListener("focusout", onFocusOut);
  menu.addEventListener("click", onMenuClick);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerCancel);
  document.addEventListener("pointerdown", onDocumentPointerDown);
  document.addEventListener("keydown", onKeyDown);

  return () => {
    disposed = true;
    cancelCloseTimer();
    if (busyTimer !== undefined) clearTimeout(busyTimer);
    button.removeEventListener("pointerdown", onPointerDown);
    button.removeEventListener("click", onClick);
    button.removeEventListener("contextmenu", onContextMenu);
    wrap.removeEventListener("mouseenter", onMouseEnter);
    wrap.removeEventListener("mouseleave", onMouseLeave);
    wrap.removeEventListener("focusin", onFocusIn);
    wrap.removeEventListener("focusout", onFocusOut);
    menu.removeEventListener("click", onMenuClick);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("pointercancel", onPointerCancel);
    document.removeEventListener("pointerdown", onDocumentPointerDown);
    document.removeEventListener("keydown", onKeyDown);
    host.remove();
  };
}
