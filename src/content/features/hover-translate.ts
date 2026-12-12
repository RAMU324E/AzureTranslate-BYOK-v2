import type { FeatureContext } from "./context";

const HOVER_DEBOUNCE_MS = 200;

function holdKeyMatches(
  holdKey: FeatureContext["config"]["hover"]["holdKey"],
  event: KeyboardEvent | MouseEvent,
): boolean {
  if (holdKey === "Alt") return event.altKey;
  if (holdKey === "Ctrl") return event.ctrlKey;
  return event.shiftKey;
}

function findBlock(
  target: Element,
  blockTags: ReadonlySet<string>,
): Element | null {
  let current: Element | null = target;
  while (current) {
    if (blockTags.has(current.tagName.toUpperCase())) return current;
    current = current.parentElement;
  }
  return null;
}

/** Install modifier-key hover translation. */
export function init(ctx: FeatureContext): () => void {
  if (!ctx.config.hover.enabled) return () => undefined;

  const blockTags = new Set(
    (ctx.rule.allBlockTags ?? []).map((tag) => tag.toUpperCase()),
  );
  let translated = new WeakSet<Element>();
  let inFlight = new WeakSet<Element>();
  let generation = 0;
  let held = false;
  let pending: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const clearPending = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = null;
  };

  const onPageStateChanged = (event: Event): void => {
    const detail =
      event instanceof CustomEvent
        ? (event.detail as { active?: unknown } | undefined)
        : undefined;
    const restoredToOriginal =
      detail && typeof detail.active === "boolean"
        ? detail.active === false
        : !ctx.isTranslated();
    if (restoredToOriginal) {
      generation += 1;
      translated = new WeakSet<Element>();
      inFlight = new WeakSet<Element>();
      clearPending();
    }
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (
      (ctx.config.hover.holdKey === "Ctrl" && event.key === "Control") ||
      event.key === ctx.config.hover.holdKey
    ) {
      held = true;
    }
  };

  const onKeyUp = (event: KeyboardEvent): void => {
    if (
      (ctx.config.hover.holdKey === "Ctrl" && event.key === "Control") ||
      event.key === ctx.config.hover.holdKey
    ) {
      held = false;
      clearPending();
    }
  };

  const onBlur = (): void => {
    held = false;
    clearPending();
  };

  const onMouseMove = (event: MouseEvent): void => {
    if (!held && !holdKeyMatches(ctx.config.hover.holdKey, event)) {
      clearPending();
      return;
    }

    const pointed =
      document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target;
    if (!(pointed instanceof Element) || pointed.closest("[data-imt]")) {
      clearPending();
      return;
    }

    const container = findBlock(pointed, blockTags);
    if (
      !container ||
      container.closest("[data-imt]") ||
      translated.has(container) ||
      inFlight.has(container)
    ) {
      clearPending();
      return;
    }
    if (pending === container) return;

    clearPending();
    pending = container;
    timer = setTimeout(() => {
      timer = undefined;
      const selected = pending;
      pending = null;
      if (
        !selected ||
        selected.closest("[data-imt]") ||
        translated.has(selected) ||
        inFlight.has(selected)
      ) {
        return;
      }
      const currentGen = generation;
      inFlight.add(selected);
      void ctx
        .translateParagraph(selected)
        .then(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
          translated.add(selected);
        })
        .catch(() => {
          if (currentGen !== generation) return;
          inFlight.delete(selected);
        });
    }, HOVER_DEBOUNCE_MS);
  };

  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("keyup", onKeyUp, true);
  document.addEventListener("mousemove", onMouseMove, true);
  window.addEventListener("blur", onBlur);
  window.addEventListener("imt:page-state-changed", onPageStateChanged);

  return () => {
    generation += 1;
    clearPending();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("keyup", onKeyUp, true);
    document.removeEventListener("mousemove", onMouseMove, true);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("imt:page-state-changed", onPageStateChanged);
  };
}
