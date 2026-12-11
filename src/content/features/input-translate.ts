import {
  DEFAULT_INPUT_LANGUAGE_ALIASES,
  withKDefaults,
} from "../../shared/k-types";
import { isSameLang, normalizeLang } from "../../shared/lang";
import type { Config, LangCode } from "../../shared/types";
import { languageName, setUiLocaleOverride, t } from "../../ui/shared/i18n";
import { detectTextLanguage } from "../extract/language";
import type { FeatureContext } from "./context";

export const INPUT_TRIGGER_WINDOW_MS = 1_500;
export const INPUT_CONFIRM_LENGTH = 200;

export interface ParsedInputTranslation {
  text: string;
  targetLanguage: string;
}

type EditableField = HTMLInputElement | HTMLTextAreaElement | HTMLElement;

interface PendingTranslation {
  field: EditableField;
  cancelled: boolean;
  restore(): void;
}

/** Strip trigger syntax and read an optional leading language code. */
export function parseTranslationInput(
  value: string,
  defaultTargetLanguage = "en",
  aliases: Readonly<
    Record<string, readonly string[]>
  > = DEFAULT_INPUT_LANGUAGE_ALIASES,
  startingTriggerKey = "/",
): ParsedInputTranslation {
  let text = value.replace(/\s{3,}$/, "");
  const doubleTrigger = startingTriggerKey.repeat(2);

  if (text.startsWith(doubleTrigger)) {
    const afterDouble = text.slice(doubleTrigger.length);
    const alias = readAliasToken(afterDouble, aliases, false);
    if (alias) {
      return {
        text: afterDouble.slice(alias.length).trim(),
        targetLanguage: alias.language,
      };
    }
    text = afterDouble.trimStart();
  } else if (doubleTrigger !== "//" && text.startsWith("//")) {
    const afterDouble = text.slice(2);
    const alias = readAliasToken(afterDouble, aliases, false);
    if (alias) {
      return {
        text: afterDouble.slice(alias.length).trim(),
        targetLanguage: alias.language,
      };
    }
    text = afterDouble.trimStart();
  }

  const language = readLanguagePrefix(text, aliases, startingTriggerKey);
  if (language) {
    return {
      text: text.slice(language.length).trim(),
      targetLanguage: language.language,
    };
  }

  return { text: text.trim(), targetLanguage: defaultTargetLanguage };
}

/** Return true when the latest three space presses fit inside the trigger window. */
export function isTripleSpaceTrigger(times: readonly number[]): boolean {
  if (times.length < 3) return false;
  const recent = times.slice(-3);
  return recent[2] - recent[0] <= INPUT_TRIGGER_WINDOW_MS;
}

export function isRepeatedKeyTrigger(
  times: readonly number[],
  repeatCount: number,
  timeoutMs: number,
): boolean {
  if (times.length < repeatCount) return false;
  const recent = times.slice(-repeatCount);
  return recent[recent.length - 1]! - recent[0]! <= timeoutMs;
}

function matchesHost(hostname: string, domain: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === domain || normalized.endsWith(`.${domain}`);
}

function extractCleanElementText(element: Element): string {
  const parts: string[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.nodeValue) parts.push(node.nodeValue);
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE) {
      const el = node as Element;
      if (el.hasAttribute("data-imt") || el.hasAttribute("data-byok")) {
        return;
      }
      for (let i = 0; i < el.childNodes.length; i += 1) {
        walk(el.childNodes[i]!);
      }
    }
  };
  for (let i = 0; i < element.childNodes.length; i += 1) {
    walk(element.childNodes[i]!);
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

function extractElementLanguage(
  element: Element | null,
  input: HTMLElement,
): LangCode | undefined {
  if (
    !element ||
    element === input ||
    input.contains(element) ||
    element.contains(input) ||
    element.hasAttribute("data-imt") ||
    element.hasAttribute("data-byok")
  ) {
    return undefined;
  }
  const text = extractCleanElementText(element);
  if (text) {
    const detected = detectTextLanguage(text);
    if (detected !== "auto") return detected;
  }
  const declared = normalizeLang(element.getAttribute("lang"));
  return declared !== "auto" ? declared : undefined;
}

function detectFromElements(
  elements: Iterable<Element>,
  input: HTMLElement,
  preferLast = false,
): LangCode | undefined {
  const list = Array.from(elements);
  if (preferLast) list.reverse();
  for (const element of list) {
    const detected = extractElementLanguage(element, input);
    if (detected) return detected;
  }
  return undefined;
}

function detectFromClosest(
  input: HTMLElement,
  ancestorSelector: string,
  targetSelector: string,
  preferLast = true,
): LangCode | undefined {
  const container = input.closest(ancestorSelector);
  if (!container) return undefined;
  return detectFromElements(
    container.querySelectorAll(targetSelector),
    input,
    preferLast,
  );
}

function detectNearestPreceding(
  input: HTMLElement,
  selector: string,
): LangCode | undefined {
  const doc = input.ownerDocument;
  const candidates = Array.from(doc.querySelectorAll(selector)).filter(
    (element) =>
      element !== input && !input.contains(element) && !element.contains(input),
  );
  const preceding: Element[] = [];
  const fallback: Element[] = [];
  for (const candidate of candidates) {
    if (
      (candidate.compareDocumentPosition(input) &
        Node.DOCUMENT_POSITION_FOLLOWING) !==
      0
    ) {
      preceding.push(candidate);
    } else {
      fallback.push(candidate);
    }
  }
  return (
    detectFromElements(preceding, input, true) ??
    detectFromElements(fallback, input, false)
  );
}

/** Detect the language of the post/comment/message being replied to near `input`. */
export function detectReplyContextLanguage(
  input: HTMLElement,
  hostname: string,
): LangCode | undefined {
  const doc = input.ownerDocument;

  if (matchesHost(hostname, "x.com") || matchesHost(hostname, "twitter.com")) {
    const detected =
      detectFromClosest(input, "[role='dialog']", "[data-testid='tweetText']") ??
      detectFromClosest(
        input,
        "[data-testid='cellInnerDiv']",
        "[data-testid='tweetText']",
      ) ??
      detectFromElements(
        doc.querySelectorAll("main [data-testid='tweetText']"),
        input,
        false,
      ) ??
      detectFromElements(
        doc.querySelectorAll("[data-testid='tweetText']"),
        input,
        false,
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "reddit.com")) {
    const detected =
      detectFromClosest(input, "shreddit-comment", "[slot='comment']") ??
      detectFromElements(
        doc.querySelectorAll(
          "shreddit-post [slot='text-body'], shreddit-post-text-body .text-neutral-content, shreddit-post h1",
        ),
        input,
        false,
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "github.com")) {
    const detected =
      detectFromClosest(
        input,
        ".js-inline-comments-container, .timeline-comment-group",
        ".js-comment-body, .comment-body, .markdown-body",
      ) ??
      detectNearestPreceding(
        input,
        ".js-comment-body, [data-testid='issue-body'], .markdown-body",
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "mail.google.com")) {
    const detected =
      detectFromClosest(input, ".adn, .gs", ".a3s") ??
      detectFromElements(doc.querySelectorAll(".a3s"), input, true);
    if (detected) return detected;
  } else if (matchesHost(hostname, "discord.com")) {
    const detected = detectFromElements(
      doc.querySelectorAll("[id^='message-content-'], [id^='message-content']"),
      input,
      true,
    );
    if (detected) return detected;
  } else if (matchesHost(hostname, "youtube.com")) {
    const detected =
      detectFromClosest(
        input,
        "#comment",
        "yt-attributed-string#content-text",
      ) ??
      detectFromElements(
        doc.querySelectorAll("#description-inline-expander"),
        input,
        false,
      );
    if (detected) return detected;
  } else if (matchesHost(hostname, "web.telegram.org")) {
    const detected = detectFromElements(
      doc.querySelectorAll(
        ".message-date-group .Message .text-content, .bubble-content .message .translatable-message",
      ),
      input,
      true,
    );
    if (detected) return detected;
  } else if (matchesHost(hostname, "web.whatsapp.com")) {
    const detected = detectFromElements(
      doc.querySelectorAll(
        "[data-testid='msg-container'] [data-testid='selectable-text'], .message-in.focusable-list-item [data-testid='selectable-text']",
      ),
      input,
      true,
    );
    if (detected) return detected;
  }

  return detectNearestPreceding(input, "blockquote, [role='article'], article p");
}

export function resolveAutoTargetLanguage(
  text: string,
  fallback: LangCode = "zh-CN",
  contextLanguage?: LangCode,
): LangCode {
  const normalizedFallback = normalizeLang(fallback);
  const safeFallback: LangCode =
    normalizedFallback === "auto" ? "zh-CN" : normalizedFallback;
  const normalizedContext = contextLanguage
    ? normalizeLang(contextLanguage)
    : "auto";
  const inputLang = detectTextLanguage(text);

  if (
    normalizedContext !== "auto" &&
    (inputLang === "auto" || !isSameLang(normalizedContext, inputLang))
  ) {
    return normalizedContext;
  }

  if (inputLang !== "auto" && isSameLang(inputLang, safeFallback)) {
    return isSameLang(safeFallback, "en") ? "zh-CN" : "en";
  }
  if (
    inputLang === "auto" &&
    /\p{Script=Han}/u.test(text) &&
    isSameLang("zh-CN", safeFallback)
  ) {
    return "en";
  }
  return safeFallback;
}

/** Resolve the effective target language for an input translation request. */
export function resolveInputTargetLanguage(
  input: HTMLElement,
  sourceText: string,
  config: Pick<Config, "input" | "targetLanguage">,
  hostname = typeof window !== "undefined" ? window.location.hostname : "",
): LangCode {
  const rawExplicit = config.input?.targetLanguage;
  const normalizedExplicit = rawExplicit ? normalizeLang(rawExplicit) : undefined;
  if (normalizedExplicit && normalizedExplicit !== "auto") {
    return normalizedExplicit;
  }

  const normalizedPageTarget = normalizeLang(config.targetLanguage);
  const pageFallbackTarget: LangCode =
    normalizedPageTarget !== "auto" ? normalizedPageTarget : "zh-CN";
  const contextLanguage = detectReplyContextLanguage(input, hostname);
  return resolveAutoTargetLanguage(
    sourceText,
    pageFallbackTarget,
    contextLanguage,
  );
}

function readAliasToken(
  rest: string,
  aliases: Readonly<Record<string, readonly string[]>>,
  allowGenericCode: boolean,
): { language: string; length: number } | undefined {
  const separator = rest.search(/\s/u);
  if (separator <= 0) return undefined;
  const token = rest.slice(0, separator).toLowerCase();
  for (const [language, values] of Object.entries(aliases)) {
    if (
      language.toLowerCase() === token ||
      values.some((value) => value.toLowerCase() === token)
    ) {
      return {
        language,
        length: separator + 1,
      };
    }
  }
  if (allowGenericCode && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(token)) {
    return {
      language: token,
      length: separator + 1,
    };
  }
  return undefined;
}

function readLanguagePrefix(
  text: string,
  aliases: Readonly<Record<string, readonly string[]>>,
  startingTriggerKey: string,
): { language: string; length: number } | undefined {
  if (!text.startsWith(startingTriggerKey)) return undefined;
  const rest = text.slice(startingTriggerKey.length);
  const match = readAliasToken(rest, aliases, true);
  if (!match) return undefined;
  return {
    language: match.language,
    length: startingTriggerKey.length + match.length,
  };
}

function findEditable(target: EventTarget | null): EditableField | null {
  if (!(target instanceof Element)) return null;
  const field = target.closest(
    "input, textarea, [contenteditable]:not([contenteditable='false'])",
  );
  if (
    field instanceof HTMLInputElement ||
    field instanceof HTMLTextAreaElement ||
    field instanceof HTMLElement
  ) {
    return field;
  }
  return null;
}

function fieldValue(field: EditableField): string {
  if (
    field instanceof HTMLInputElement ||
    field instanceof HTMLTextAreaElement
  ) {
    return field.value;
  }
  return field.textContent ?? "";
}

function disableField(field: EditableField): () => void {
  const previousBusy = field.getAttribute("aria-busy");
  field.setAttribute("aria-busy", "true");

  if (
    field instanceof HTMLInputElement ||
    field instanceof HTMLTextAreaElement
  ) {
    const wasDisabled = field.disabled;
    field.disabled = true;
    return () => {
      field.disabled = wasDisabled;
      if (previousBusy === null) field.removeAttribute("aria-busy");
      else field.setAttribute("aria-busy", previousBusy);
    };
  }

  const contentEditable = field.getAttribute("contenteditable");
  field.setAttribute("contenteditable", "false");
  return () => {
    if (contentEditable === null) field.removeAttribute("contenteditable");
    else field.setAttribute("contenteditable", contentEditable);
    if (previousBusy === null) field.removeAttribute("aria-busy");
    else field.setAttribute("aria-busy", previousBusy);
  };
}

function replaceInputValue(
  field: HTMLInputElement | HTMLTextAreaElement,
  translation: string,
): void {
  field.focus();
  field.setSelectionRange(0, field.value.length);
  let inserted: boolean;
  try {
    inserted = document.execCommand("insertText", false, translation);
  } catch {
    inserted = false;
  }
  if (!inserted) {
    field.value = translation;
    field.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertText",
        data: translation,
      }),
    );
  }
}

function replaceContentEditable(field: HTMLElement, translation: string): void {
  field.focus();
  const selection = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(field);
  selection?.removeAllRanges();
  selection?.addRange(range);
  selection?.deleteFromDocument();
  const text = document.createTextNode(translation);
  range.insertNode(text);
  range.setStartAfter(text);
  range.collapse(true);
  selection?.removeAllRanges();
  selection?.addRange(range);
  field.dispatchEvent(
    new InputEvent("input", {
      bubbles: true,
      inputType: "insertText",
      data: translation,
    }),
  );
}

/** Install inline translation triggers for editable fields. */
export function init(ctx: FeatureContext): () => void {
  const config = withKDefaults(ctx.config);
  setUiLocaleOverride(config.uiLanguage);
  if (!config.input.enabled) return () => undefined;

  const keyTimes = new WeakMap<EditableField, number[]>();
  const selectedTargets = new WeakMap<
    EditableField,
    LangCode | "auto-target"
  >();
  let pending: PendingTranslation | null = null;
  let disposed = false;
  let targetBar: HTMLElement | null = null;
  let focusOutTimer: ReturnType<typeof setTimeout> | undefined;

  const hideTargetBar = (): void => {
    targetBar?.remove();
    targetBar = null;
  };

  const showTargetBar = (field: EditableField): void => {
    if (!config.input.showTargetBar) return;
    hideTargetBar();
    const host = document.createElement("div");
    host.dataset.imt = "input-target";
    const rect = field.getBoundingClientRect();
    host.style.cssText = [
      "position:fixed",
      `left:${Math.max(8, rect.left)}px`,
      `top:${Math.max(8, rect.top - 42)}px`,
      "z-index:2147483647",
    ].join(";");
    const shadow = host.attachShadow({ mode: "open" });
    const select = document.createElement("select");
    select.setAttribute("aria-label", t("popup.targetLanguage"));
    const automatic = document.createElement("option");
    automatic.value = "auto-target";
    automatic.textContent = t("common.auto");
    select.append(automatic);
    for (const language of ["en", "zh-CN", "zh-TW", "ja", "ko"] as const) {
      const option = document.createElement("option");
      option.value = language;
      option.textContent = languageName(language);
      select.append(option);
    }
    const explicitInputTarget =
      config.input.targetLanguage && config.input.targetLanguage !== "auto"
        ? normalizeLang(config.input.targetLanguage)
        : undefined;
    select.value =
      selectedTargets.get(field) ??
      (explicitInputTarget && explicitInputTarget !== "auto"
        ? explicitInputTarget
        : "auto-target");
    select.addEventListener("change", () => {
      selectedTargets.set(field, select.value as LangCode | "auto-target");
    });
    const style = document.createElement("style");
    style.textContent = `:host{font:13px system-ui}select{min-width:150px;padding:7px 28px 7px 9px;border:1px solid #cbd5e1;border-radius:8px;color:#111827;background:#fff;box-shadow:0 4px 14px rgb(0 0 0 / 18%)}`;
    shadow.append(style, select);
    document.documentElement.append(host);
    targetBar = host;
  };

  const cancelPending = (): void => {
    if (!pending) return;
    pending.cancelled = true;
    pending.restore();
    pending = null;
    hideTargetBar();
  };

  const translate = (field: EditableField, rawValue: string): void => {
    if (pending) return;
    const chosenTarget = selectedTargets.get(field);
    const cleanedForDetection = rawValue
      .replace(/\s{3,}$/, "")
      .replace(/^\/\//, "")
      .trim();
    const effectiveConfig: Pick<Config, "input" | "targetLanguage"> =
      chosenTarget === "auto-target" || chosenTarget === "auto"
        ? {
            targetLanguage: config.targetLanguage,
            input: {
              ...config.input,
              targetLanguage: "auto",
              autoTargetLanguage: true,
            },
          }
        : chosenTarget
          ? {
              targetLanguage: config.targetLanguage,
              input: {
                ...config.input,
                targetLanguage: chosenTarget,
                autoTargetLanguage: false,
              },
            }
          : config;
    const fallbackTarget = resolveInputTargetLanguage(
      field,
      cleanedForDetection,
      effectiveConfig,
      window.location.hostname,
    );
    const parsed = parseTranslationInput(
      rawValue,
      fallbackTarget,
      config.input.languageAliases,
      config.input.startingTriggerKey,
    );
    if (!parsed.text) return;
    if (
      parsed.text.length > INPUT_CONFIRM_LENGTH &&
      !window.confirm(t("input.confirmLong", { count: parsed.text.length }))
    ) {
      return;
    }

    const operation: PendingTranslation = {
      field,
      cancelled: false,
      restore: disableField(field),
    };
    pending = operation;

    void ctx
      .translateText(parsed.text, config.sourceLanguage, parsed.targetLanguage)
      .then((translation) => {
        if (disposed || operation.cancelled) return;
        operation.restore();
        pending = null;
        hideTargetBar();
        if (
          field instanceof HTMLInputElement ||
          field instanceof HTMLTextAreaElement
        ) {
          replaceInputValue(field, translation);
        } else {
          replaceContentEditable(field, translation);
        }
      })
      .catch(() => {
        if (!operation.cancelled) operation.restore();
        if (pending === operation) pending = null;
      });
  };

  const triggerSetting = config.input.trigger;
  const triggerMode = config.input.triggerMode as string;
  const allowStarting =
    triggerSetting !== "space3" && triggerMode !== "trailing";
  const allowTrailing =
    triggerSetting === "space3" ||
    (triggerMode !== "prefix" && triggerMode !== "starting");
  const startingPrefix =
    triggerSetting === "//" && config.input.startingTriggerKey === "/"
      ? "//"
      : config.input.startingTriggerKey;

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && pending) {
      event.preventDefault();
      cancelPending();
      return;
    }
    if (event.isComposing || pending) return;

    const field = findEditable(event.target);
    if (!field) return;
    const value = fieldValue(field);

    if (
      event.key === "Enter" &&
      allowStarting &&
      value.startsWith(startingPrefix)
    ) {
      event.preventDefault();
      keyTimes.delete(field);
      translate(field, value);
      return;
    }

    const trailingKey = normalizedTriggerKey(config.input.trailingTriggerKey);
    if (event.key !== trailingKey) {
      keyTimes.delete(field);
      if (!allowStarting || !value.startsWith(startingPrefix)) {
        hideTargetBar();
      }
      return;
    }

    if (!allowTrailing || !value.trim()) return;

    const now = Date.now();
    const times = (keyTimes.get(field) ?? []).filter(
      (time) => now - time <= config.input.trailingTriggerTimeoutMs,
    );
    times.push(now);
    keyTimes.set(field, times);

    // Only surface the optional target-language bar once the user is clearly chaining
    // repeated trigger presses (e.g. 2nd rapid space before 3rd), never on a single space.
    if (
      config.input.trailingTriggerCount >= 3 &&
      times.length === config.input.trailingTriggerCount - 1 &&
      value.endsWith(trailingKey)
    ) {
      showTargetBar(field);
    }

    if (
      value.endsWith(
        trailingKey.repeat(config.input.trailingTriggerCount - 1),
      ) &&
      isRepeatedKeyTrigger(
        times,
        config.input.trailingTriggerCount,
        config.input.trailingTriggerTimeoutMs,
      )
    ) {
      event.preventDefault();
      keyTimes.delete(field);
      translate(
        field,
        value.slice(
          0,
          -trailingKey.length * (config.input.trailingTriggerCount - 1),
        ),
      );
    }
  };

  const onInput = (event: Event): void => {
    const field = findEditable(event.target);
    if (!field) return;
    if (allowStarting && fieldValue(field).startsWith(startingPrefix)) {
      showTargetBar(field);
    } else if (targetBar) {
      hideTargetBar();
    }
  };

  const onFocusOut = (event: FocusEvent): void => {
    const field = findEditable(event.target);
    if (!field) return;
    if (focusOutTimer !== undefined) clearTimeout(focusOutTimer);
    focusOutTimer = setTimeout(() => {
      focusOutTimer = undefined;
      if (!targetBar?.matches(":hover")) hideTargetBar();
    }, 0);
  };

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("input", onInput, true);
  document.addEventListener("focusout", onFocusOut, true);

  return () => {
    disposed = true;
    if (focusOutTimer !== undefined) {
      clearTimeout(focusOutTimer);
      focusOutTimer = undefined;
    }
    cancelPending();
    hideTargetBar();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("input", onInput, true);
    document.removeEventListener("focusout", onFocusOut, true);
  };
}

function normalizedTriggerKey(value: string): string {
  if (value === "space") return " ";
  if (value === "tab") return "Tab";
  return value || " ";
}
