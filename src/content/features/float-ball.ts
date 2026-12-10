import browser from "webextension-polyfill";

import { sendToBackground } from "../../shared/messages";
import type { FeatureContext } from "./context";

export const FLOAT_BALL_POSITION_KEY = "floatBallPos";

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
    x: Math.max(0, Math.min(window.innerWidth - 36, position.x)),
    y: Math.max(0, Math.min(window.innerHeight - 36, position.y)),
  };
}

/** Mount the draggable page translation control. */
export function init(ctx: FeatureContext): () => void {
  if (!ctx.config.floatBall.enabled) return () => undefined;

  const host = document.createElement("div");
  host.dataset.imt = "float-ball";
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
      :host { color-scheme: light dark; font-family: system-ui, "PingFang SC", sans-serif; }
      button { font: inherit; }
      .ball {
        width: 38px;
        height: 38px;
        border: 1px solid rgb(255 255 255 / 22%);
        border-radius: 50%;
        color: #f8fbff;
        background: linear-gradient(135deg, #3f78e8 0%, #2756b8 100%);
        box-shadow: 0 4px 14px rgb(24 52 112 / 28%);
        cursor: grab;
        display: grid;
        place-items: center;
        font-size: 16px;
        font-weight: 700;
        line-height: 1;
        padding: 0;
        user-select: none;
        transition: transform 140ms ease, box-shadow 140ms ease, background 140ms ease;
      }
      .ball:hover {
        transform: scale(1.05);
        box-shadow: 0 6px 18px rgb(24 52 112 / 34%);
      }
      .ball:active { cursor: grabbing; transform: scale(0.97); }
      .ball[aria-pressed="true"] {
        background: linear-gradient(135deg, #2554b8 0%, #1c3f8f 100%);
        box-shadow: 0 0 0 2.5px rgb(104 153 236 / 45%), 0 4px 14px rgb(24 52 112 / 35%);
      }
      .menu {
        position: absolute;
        right: 44px;
        top: 0;
        min-width: 148px;
        padding: 5px;
        border: 1px solid #d5dfec;
        border-radius: 10px;
        background: #fafbfd;
        box-shadow: 0 8px 24px rgb(16 28 56 / 16%);
      }
      :host([data-side="left"]) .menu { left: 44px; right: auto; }
      .menu[hidden] { display: none; }
      .menu button {
        display: block;
        width: 100%;
        border: 0;
        border-radius: 6px;
        padding: 7px 10px;
        color: #1e293b;
        background: transparent;
        text-align: left;
        font-size: 12.5px;
        cursor: pointer;
        white-space: nowrap;
      }
      .menu button:hover { background: #e9eff7; }
      @media (prefers-color-scheme: dark) {
        .menu {
          border-color: #2b364a;
          background: #19202d;
          box-shadow: 0 8px 24px rgb(0 0 0 / 42%);
        }
        .menu button { color: #dbe3ef; }
        .menu button:hover { background: #222c3e; }
      }
      @media print { :host { display: none !important; } }
    </style>
    <button class="ball" type="button" title="Toggle translation" aria-label="Toggle translation"></button>
    <div class="menu" role="menu" hidden>
      <button type="button" role="menuitem" data-action="settings">设置</button>
      <button type="button" role="menuitem" data-action="translation-only">仅译文</button>
      <button type="button" role="menuitem" data-action="never-site">从不翻译此站</button>
    </div>
  `;

  const button = shadow.querySelector<HTMLButtonElement>(".ball")!;
  const menu = shadow.querySelector<HTMLElement>(".menu")!;
  button.textContent = "译";
  button.setAttribute("aria-pressed", String(ctx.isTranslated()));
  host.dataset.side = ctx.config.floatBall.position;
  document.documentElement.append(host);

  let disposed = false;
  let positionTouched = false;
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

  const closeMenu = (): void => {
    menu.hidden = true;
  };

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
    if (Math.abs(dx) + Math.abs(dy) >= 4) drag.moved = true;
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
    button.setAttribute("aria-pressed", String(ctx.isTranslated()));
  };

  const onContextMenu = (event: MouseEvent): void => {
    event.preventDefault();
    menu.hidden = !menu.hidden;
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

    if (action === "translation-only") {
      void sendToBackground({
        type: "setConfig",
        patch: { translationMode: "translation" },
      }).catch(() => undefined);
      if (!ctx.isTranslated()) ctx.toggleTranslate();
      button.setAttribute("aria-pressed", "true");
      return;
    }

    if (action === "never-site") {
      const hostname = window.location.hostname;
      const neverTranslateSites = Array.from(
        new Set([...ctx.config.neverTranslateSites, hostname]),
      );
      void sendToBackground({
        type: "setConfig",
        patch: { neverTranslateSites },
      }).catch(() => undefined);
      if (ctx.isTranslated()) ctx.toggleTranslate();
      button.setAttribute("aria-pressed", "false");
    }
  };

  const onDocumentPointerDown = (event: PointerEvent): void => {
    if (!event.composedPath().includes(host)) closeMenu();
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") closeMenu();
  };

  button.addEventListener("pointerdown", onPointerDown);
  button.addEventListener("click", onClick);
  button.addEventListener("contextmenu", onContextMenu);
  menu.addEventListener("click", onMenuClick);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointerdown", onDocumentPointerDown);
  document.addEventListener("keydown", onKeyDown);

  return () => {
    disposed = true;
    button.removeEventListener("pointerdown", onPointerDown);
    button.removeEventListener("click", onClick);
    button.removeEventListener("contextmenu", onContextMenu);
    menu.removeEventListener("click", onMenuClick);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointerdown", onDocumentPointerDown);
    document.removeEventListener("keydown", onKeyDown);
    host.remove();
  };
}
