import browser from "webextension-polyfill";

import { isBlockedSiteUrl } from "../../shared/blocked-sites";
import type {
  ControllerCommandMessage,
  PageCommandId,
  PageTranslationState,
  PageTranslationStateMessage,
} from "../../shared/j-types";
import { detectLang, normalizeLang } from "../../shared/lang";
import {
  connectTranslatePort,
  sendToBackground,
  type ContentTranslatePort,
  type Msg,
  type TranslatePortMessage,
  type TranslateResultMessage,
} from "../../shared/messages";
import { resolvePromptPreset } from "../../shared/prompt-presets";
import type { Config, Rule } from "../../shared/types";
import type { FeatureContext } from "../features/context";
import { init as initFloatBall } from "../features/float-ball";
import { init as initHoverTranslation } from "../features/hover-translate";
import { init as initInputTranslation } from "../features/input-translate";
import { init as initSelectionTranslation } from "../features/selection-translate";
import { init as initAiWriting } from "../features/ai-writing";
import { init as initArxivHelper } from "../features/arxiv-helper";
import { init as initSearchEnhancement } from "../features/search-enhancement";
import { initManga } from "../features/manga";
import { initSubtitles } from "../features/subtitle";
import { onUrlChange } from "../observe/url-change";
import { isPageCommandId, runPageCommand } from "./commands";
import { createFrameSync, frameHasEnoughText } from "./frame-sync";
import { controllerT } from "./i18n";
import { mergePageStates } from "./page-state";
import { glossaryForDomain } from "./patterns";
import { TranslationController } from "./translation-controller";

export { TranslationController } from "./translation-controller";
export * from "./commands";

export interface ImtPhase3DebugState {
  readonly version: "phase3";
  ready: boolean;
  active: boolean;
  config?: Config;
  error?: unknown;
}

declare global {
  interface Window {
    __imt: ImtPhase3DebugState;
  }
}

let activeSelectionDismiss: (() => void) | undefined;

function resolveIsDarkTheme(config: Config): boolean {
  if (config.uiTheme === "dark") return true;
  if (config.uiTheme === "light") return false;
  return Boolean(
    window.matchMedia?.("(prefers-color-scheme: dark)")?.matches,
  );
}

function showSelectionTranslation(
  controller: TranslationController,
  text: string,
): void {
  const handled = !document.dispatchEvent(
    new CustomEvent("imt:translate-selection", {
      cancelable: true,
      detail: { text },
    }),
  );
  if (handled) return;

  activeSelectionDismiss?.();
  document.querySelector('[data-imt="context-menu"]')?.remove();

  const isDark = resolveIsDarkTheme(controller.config);
  const bg = isDark ? "#1f1b18" : "#faf6f0";
  const fg = isDark ? "#f3ede6" : "#241e1a";
  const border = isDark ? "rgba(212, 132, 106, 0.36)" : "rgba(181, 73, 53, 0.28)";
  const accent = isDark ? "#d4846a" : "#b54935";
  const muted = isDark ? "#b8aa9e" : "#78695e";
  const shadow = isDark
    ? "0 12px 32px rgba(0, 0, 0, 0.48)"
    : "0 10px 28px rgba(42, 26, 18, 0.16)";

  const host = document.createElement("aside");
  host.dataset.imt = "context-menu";
  host.style.cssText = [
    "position:fixed",
    "right:20px",
    "bottom:20px",
    "z-index:2147483647",
    "max-width:380px",
    "min-width:220px",
    "padding:12px 14px",
    `border:1px solid ${border}`,
    "border-radius:12px",
    `background:${bg}`,
    `color:${fg}`,
    `box-shadow:${shadow}`,
    "font:14px/1.55 system-ui,'PingFang SC',sans-serif",
    "box-sizing:border-box",
  ].join(";");

  const header = document.createElement("div");
  header.style.cssText = [
    "display:flex",
    "align-items:center",
    "justify-content:space-between",
    "gap:12px",
    "margin-bottom:6px",
    "padding-bottom:6px",
    `border-bottom:1px solid ${border}`,
  ].join(";");

  const title = document.createElement("span");
  title.textContent = "译 BYOK";
  title.style.cssText = `font-size:12px;font-weight:600;letter-spacing:0.02em;color:${accent};`;

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.textContent = "×";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.style.cssText = [
    "border:none",
    "background:transparent",
    `color:${muted}`,
    "font:600 18px/1 system-ui,sans-serif",
    "cursor:pointer",
    "padding:0 2px",
    "line-height:1",
  ].join(";");

  const body = document.createElement("div");
  body.dataset.imt = "context-menu-body";
  body.style.cssText = "white-space:pre-wrap;word-break:break-word;";
  body.textContent = controllerT("selectionTranslating");

  header.append(title, closeBtn);
  host.append(header, body);
  document.documentElement.append(host);

  let dismissed = false;
  let outsideAttached = false;
  let outsideTimer: ReturnType<typeof setTimeout> | undefined;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      dismiss();
    }
  };
  const onPointerDown = (event: Event): void => {
    const target = event.target;
    if (target instanceof Node && !host.contains(target)) {
      dismiss();
    }
  };
  const dismiss = (): void => {
    if (dismissed) return;
    dismissed = true;
    if (outsideTimer !== undefined) {
      clearTimeout(outsideTimer);
      outsideTimer = undefined;
    }
    document.removeEventListener("keydown", onKeyDown, true);
    if (outsideAttached) {
      document.removeEventListener("pointerdown", onPointerDown, true);
      outsideAttached = false;
    }
    host.remove();
    if (activeSelectionDismiss === dismiss) {
      activeSelectionDismiss = undefined;
    }
  };

  activeSelectionDismiss = dismiss;
  closeBtn.addEventListener("click", (event) => {
    event.stopPropagation();
    dismiss();
  });
  document.addEventListener("keydown", onKeyDown, true);
  outsideTimer = setTimeout(() => {
    outsideTimer = undefined;
    if (dismissed) return;
    outsideAttached = true;
    document.addEventListener("pointerdown", onPointerDown, true);
  }, 0);

  void controller
    .translateText(
      text,
      controller.config.sourceLanguage,
      controller.config.targetLanguage,
    )
    .then((translation) => {
      if (host.isConnected) body.textContent = translation;
    })
    .catch(() => {
      if (host.isConnected) body.textContent = controllerT("translationFailed");
    });
}

interface LiteTranslator {
  translateText(text: string, from: string, to: string): Promise<string>;
  dispose(): void;
}

/**
 * Lightweight background-backed text translator for video-only / image-only
 * iframes where full webpage prose extraction is intentionally skipped.
 */
function createLiteTranslator(config: Config, rule: Rule): LiteTranslator {
  let port: ContentTranslatePort | undefined;
  let disposed = false;
  let sequence = 0;
  const waiters = new Map<
    string,
    {
      requestId: string;
      resolve(text: string): void;
      reject(error: Error): void;
    }
  >();

  const ensurePort = (): ContentTranslatePort | undefined => {
    if (disposed) return undefined;
    if (port) return port;
    try {
      const next = connectTranslatePort();
      port = next;
      next.onMessage((message: TranslateResultMessage) => {
        for (const result of message.results) {
          const waiter = waiters.get(result.id);
          if (!waiter) continue;
          waiters.delete(result.id);
          if (result.error) waiter.reject(new Error(result.error.message));
          else waiter.resolve(result.text ?? "");
        }
        if (message.done) {
          for (const [id, waiter] of waiters) {
            if (waiter.requestId !== message.requestId) continue;
            waiters.delete(id);
            waiter.reject(new Error("Translation ended without a result."));
          }
        }
      });
      next.onDisconnect(() => {
        if (port === next) port = undefined;
        for (const [id, waiter] of waiters) {
          waiters.delete(id);
          waiter.reject(new Error("Translation port disconnected."));
        }
      });
      return next;
    } catch {
      port = undefined;
      return undefined;
    }
  };

  return {
    translateText(text, from, to) {
      if (disposed) {
        return Promise.reject(new Error("Translator disposed."));
      }
      const activePort = ensurePort();
      if (!activePort) {
        return Promise.reject(new Error("Translation port unavailable."));
      }
      const id = `lite-${Date.now().toString(36)}-${++sequence}`;
      const requestId = `lite-req-${Date.now().toString(36)}-${sequence}`;
      const message: TranslatePortMessage = {
        type: "translate",
        requestId,
        paragraphs: [{ id, text, priority: "interactive" }],
        from: normalizeLang(from),
        to: normalizeLang(to),
        service: rule.service ?? config.service,
        glossary: glossaryForDomain(
          [...config.glossaries, ...(rule.glossaries ?? [])],
          window.location.hostname,
        ).map(({ k, v }) => ({ k, v })),
        promptPreset: resolvePromptPreset(
          config.promptPreset,
          window.location.hostname,
        ),
        priority: "interactive",
      };
      return new Promise<string>((resolve, reject) => {
        waiters.set(id, { requestId, resolve, reject });
        try {
          activePort.postMessage(message);
        } catch (error) {
          waiters.delete(id);
          port = undefined;
          reject(
            error instanceof Error
              ? error
              : new Error("Failed to post translation request."),
          );
        }
      });
    },
    dispose() {
      disposed = true;
      for (const [id, waiter] of waiters) {
        waiters.delete(id);
        waiter.reject(new Error("Translator disposed."));
      }
      try {
        port?.disconnect();
      } catch {
        // Ignore invalidated extension context.
      }
      port = undefined;
    },
  };
}

const MAX_URL_CHANGE_DELAY_MS = 3000;

/** Register the phase-3 page controller. The content entry calls this once. */
export async function init(): Promise<() => void> {
  if (isBlockedSiteUrl(window.location.href)) {
    return () => undefined;
  }

  const debugState: ImtPhase3DebugState = {
    version: "phase3",
    ready: false,
    active: false,
  };
  (window as unknown as { __imt: ImtPhase3DebugState }).__imt = debugState;

  let controller: TranslationController | undefined;
  let featureDisposers: Array<() => void> = [];
  let refreshQueue = Promise.resolve();
  let urlChangeTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const clearUrlChangeTimer = (): void => {
    if (urlChangeTimer !== undefined) {
      clearTimeout(urlChangeTimer);
      urlChangeTimer = undefined;
    }
  };
  let ownState: PageTranslationState = {
    status: "idle",
    total: 0,
    pending: 0,
    translated: 0,
    errors: 0,
  };
  const frameStates = new Map<string, PageTranslationState>();

  const disposeFeatures = (): void => {
    for (const dispose of featureDisposers) {
      try {
        dispose();
      } catch {
        // Isolate feature teardown errors.
      }
    }
    featureDisposers = [];
  };

  const sendState = (): void => {
    if (!frameSync.isTop) {
      frameSync.report(ownState);
      return;
    }
    const message: PageTranslationStateMessage = {
      type: "pageTranslationState",
      state: mergePageStates(ownState, frameStates.values()),
    };
    try {
      void browser.runtime.sendMessage(message).catch(() => undefined);
    } catch {
      // Extension context invalidated.
    }
  };
  const runCommand = (command: PageCommandId): void => {
    if (!controller) return;
    runPageCommand(command, controller);
    debugState.active = controller.isTranslated();
  };
  const frameSync = createFrameSync(window, runCommand, (frameId, state) => {
    frameStates.set(frameId, state);
    sendState();
  });

  const mountFeatures = (current: TranslationController): void => {
    disposeFeatures();
    const context: FeatureContext = {
      get config() {
        return current.config;
      },
      get rule() {
        return current.rule;
      },
      translateText: (text, from, to) => current.translateText(text, from, to),
      translateParagraph: (container) => current.translateParagraph(container),
      toggleTranslate: () => current.toggleTranslate(),
      isTranslated: () => current.isTranslated(),
    };
    featureDisposers = [
      initFloatBall(context),
      initHoverTranslation(context),
      initSelectionTranslation(context),
      initInputTranslation(context),
      initAiWriting(context),
      initArxivHelper(context),
      initSearchEnhancement(context),
      initManga(context),
      initSubtitles(context),
    ];
  };

  const mountLiteMediaFeatures = (config: Config, rule: Rule): void => {
    disposeFeatures();
    const liteTranslator = createLiteTranslator(config, rule);
    const liteContext: FeatureContext = {
      config,
      rule,
      translateText: (text, from, to) =>
        liteTranslator.translateText(text, from, to),
      translateParagraph: async () => undefined,
      toggleTranslate: () => undefined,
      isTranslated: () => false,
    };
    featureDisposers = [
      () => liteTranslator.dispose(),
      initManga(liteContext),
      initSubtitles(liteContext),
    ];
  };

  const refresh = async (incomingConfig?: Config): Promise<void> => {
    if (disposed) return;
    if (isBlockedSiteUrl(window.location.href)) {
      controller?.destroy();
      controller = undefined;
      disposeFeatures();
      ownState = {
        status: "idle",
        total: 0,
        pending: 0,
        translated: 0,
        errors: 0,
      };
      sendState();
      debugState.ready = true;
      debugState.active = false;
      return;
    }
    const [config, rule] = await Promise.all([
      incomingConfig ?? sendToBackground({ type: "getConfig" }),
      sendToBackground({ type: "getRule", url: window.location.href }),
    ]);
    if (disposed) return;
    const minimum =
      (rule as { mainFrameMinTextCount?: number }).mainFrameMinTextCount ??
      (config as { mainFrameMinTextCount?: number }).mainFrameMinTextCount ??
      50;
    if (!frameSync.isTop && !frameHasEnoughText(document, minimum)) {
      controller?.destroy();
      controller = undefined;
      mountLiteMediaFeatures(config, rule);
      ownState = {
        status: "idle",
        total: 0,
        pending: 0,
        translated: 0,
        errors: 0,
      };
      sendState();
      debugState.ready = true;
      debugState.active = false;
      debugState.config = config;
      return;
    }
    if (!controller) {
      controller = new TranslationController(config, rule, {
        reportState(state) {
          ownState = state;
          debugState.active = state.status !== "idle";
          sendState();
        },
      });
    } else {
      controller.update(config, rule);
    }
    mountFeatures(controller);
    if (!controller.isTranslated() && controller.shouldAutoTranslate())
      controller.start();
    debugState.ready = true;
    debugState.error = undefined;
    debugState.config = config;
    debugState.active = controller.isTranslated();
  };

  const enqueueRefresh = (incomingConfig?: Config): void => {
    refreshQueue = refreshQueue
      .catch(() => undefined)
      .then(() => refresh(incomingConfig))
      .catch(() => undefined);
  };

  let initialRefreshDone = false;
  let initialRefreshPromise: Promise<void> = Promise.resolve();
  const runWhenReady = (fn: () => void): void => {
    if (initialRefreshDone) {
      fn();
    } else {
      void initialRefreshPromise.then(fn);
    }
  };

  const runtimeListener = (message: unknown): unknown => {
    if (
      typeof message !== "object" ||
      message === null ||
      !("type" in message)
    ) {
      return undefined;
    }
    const type = (message as { type: unknown }).type;
    if (type === "pageControllerCommand") {
      const command = (message as ControllerCommandMessage).command;
      if (frameSync.isTop && isPageCommandId(command)) {
        runWhenReady(() => {
          runCommand(command);
          frameSync.broadcast(command);
        });
      }
      return undefined;
    }

    const incoming = message as Msg;
    if (incoming.type === "getPageState") {
      return initialRefreshPromise.then(() => ({
        title: document.title,
        url: location.href,
        translated: controller?.isTranslated() ?? false,
        detectedLanguage: detectLang(
          document.body?.innerText.slice(0, 2_000) ?? "",
        ),
      }));
    }
    if (incoming.type === "getSelectionText") {
      const active = document.activeElement;
      const text =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement
          ? active.value.slice(
              active.selectionStart ?? 0,
              active.selectionEnd ?? 0,
            )
          : (window.getSelection()?.toString() ?? "");
      return Promise.resolve({ text: text.trim() });
    }
    if (incoming.type === "toggleTranslate" && frameSync.isTop) {
      const command =
        incoming.scope === "whole"
          ? "toggleTranslateTheWholePage"
          : incoming.scope === "main"
            ? "toggleTranslateTheMainPage"
            : "toggleTranslatePage";
      runWhenReady(() => {
        runCommand(command);
        frameSync.broadcast(command);
      });
    } else if (incoming.type === "translateInput" && frameSync.isTop) {
      runWhenReady(() => {
        controller?.translateActiveInput();
      });
    } else if (incoming.type === "translateSelection" && frameSync.isTop) {
      runWhenReady(() => {
        if (controller) showSelectionTranslation(controller, incoming.text);
      });
    } else if (incoming.type === "configChanged") {
      enqueueRefresh(incoming.config);
    }
    return undefined;
  };
  browser.runtime.onMessage.addListener(runtimeListener);
  const stopUrl = onUrlChange(() => {
    clearUrlChangeTimer();
    const rawDelay = controller?.rule.urlChangeDelay ?? 0;
    const delay = Math.min(MAX_URL_CHANGE_DELAY_MS, Math.max(0, rawDelay));
    if (delay > 0) {
      urlChangeTimer = setTimeout(() => {
        urlChangeTimer = undefined;
        if (disposed) return;
        enqueueRefresh();
      }, delay);
    } else {
      enqueueRefresh();
    }
  });

  initialRefreshPromise = (async () => {
    try {
      await refresh();
    } catch (error) {
      debugState.error = error;
      console.error("[imt] Content initialization failed", error);
    } finally {
      initialRefreshDone = true;
    }
  })();
  await initialRefreshPromise;

  return () => {
    disposed = true;
    clearUrlChangeTimer();
    browser.runtime.onMessage.removeListener(runtimeListener);
    stopUrl();
    frameSync.dispose();
    activeSelectionDismiss?.();
    controller?.destroy();
    disposeFeatures();
  };
}

/** Alias for hosts that use register naming. */
export const register = init;
