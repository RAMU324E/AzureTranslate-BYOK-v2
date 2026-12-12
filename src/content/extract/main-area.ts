const EXCLUDED_ANCESTORS = "nav, aside, footer, [role='navigation'], [aria-hidden='true']";
const CANDIDATE_SELECTOR = "article, main, [role='main'], section, div";
const EXPLICIT_SELECTOR = "article, main, [role='main']";
const PROSE_PARAGRAPH_TAGS = new Set(["P", "LI", "BLOCKQUOTE", "H1", "H2", "H3"]);

function normalizedText(element: Element): string {
  return (element.textContent ?? "").replace(/\s+/g, " ").trim();
}

function isQuickHidden(element: Element): boolean {
  if (element.hasAttribute("hidden")) return true;
  const inlineStyle = (element as HTMLElement).style;
  return (
    inlineStyle?.display === "none" ||
    inlineStyle?.visibility === "hidden" ||
    inlineStyle?.visibility === "collapse" ||
    inlineStyle?.opacity === "0" ||
    inlineStyle?.contentVisibility === "hidden"
  );
}

/**
 * Score prose volume while penalizing link-heavy and deeply nested chrome.
 * Walks text and element nodes directly without cloning the subtree.
 */
export function mainContentScore(element: Element): number {
  if (element.matches(EXCLUDED_ANCESTORS) || element.closest(EXCLUDED_ANCESTORS)) {
    return 0;
  }
  if (!isElementVisible(element)) {
    return 0;
  }

  let textLength = 0;
  let lastWasSpace = true;
  let linkTextLen = 0;
  let linkLastWasSpace = true;
  let descendants = 0;
  let paragraphs = 0;

  const appendNormalized = (value: string, inLink: boolean): void => {
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      const isWs =
        code === 32 ||
        code === 9 ||
        code === 10 ||
        code === 13 ||
        code === 12 ||
        code === 160;
      if (isWs) {
        if (!lastWasSpace) {
          textLength += 1;
          lastWasSpace = true;
        }
        if (inLink && !linkLastWasSpace) {
          linkTextLen += 1;
          linkLastWasSpace = true;
        }
      } else {
        textLength += 1;
        lastWasSpace = false;
        if (inLink) {
          linkTextLen += 1;
          linkLastWasSpace = false;
        }
      }
    }
  };

  const walk = (node: Node, inLink: boolean): void => {
    for (let child = node.firstChild; child; child = child.nextSibling) {
      if (child.nodeType === 3) {
        const value = child.nodeValue;
        if (value) appendNormalized(value, inLink);
        continue;
      }
      if (child.nodeType !== 1) continue;

      const el = child as Element;
      if (el.matches(EXCLUDED_ANCESTORS) || isQuickHidden(el)) {
        continue;
      }

      descendants += 1;
      const tag = el.tagName.toUpperCase();
      if (PROSE_PARAGRAPH_TAGS.has(tag)) {
        paragraphs += 1;
      }

      const isLink = tag === "A";
      const startLinkLen = linkTextLen;
      if (isLink && !inLink) {
        linkLastWasSpace = true;
      }
      walk(el, inLink || isLink);
      if (isLink && !inLink && linkLastWasSpace && linkTextLen > startLinkLen) {
        // Trim trailing space counted inside this <a>.
        linkTextLen -= 1;
      }
    }
  };

  walk(element, element.tagName.toUpperCase() === "A");
  if (lastWasSpace && textLength > 0) {
    textLength -= 1;
  }

  if (textLength < 40) return 0;
  const linkRatio = Math.min(1, linkTextLen / textLength);
  const semanticBonus = element.matches(EXPLICIT_SELECTOR) ? 1.8 : 1;
  return (
    (textLength *
      Math.max(0.08, 1 - linkRatio) *
      semanticBonus *
      (1 + Math.log2(paragraphs + 1))) /
    Math.sqrt(descendants + 1)
  );
}

function isElementVisible(element: Element): boolean {
  let current: Element | null = element;
  while (current) {
    if (current.hasAttribute("hidden")) return false;
    const inlineStyle = (current as HTMLElement).style;
    if (
      inlineStyle?.display === "none" ||
      inlineStyle?.visibility === "hidden" ||
      inlineStyle?.visibility === "collapse" ||
      inlineStyle?.opacity === "0" ||
      inlineStyle?.contentVisibility === "hidden"
    ) {
      return false;
    }
    try {
      const style =
        current.ownerDocument.defaultView?.getComputedStyle(current);
      if (
        style?.display === "none" ||
        style?.visibility === "hidden" ||
        style?.visibility === "collapse" ||
        style?.opacity === "0" ||
        style?.contentVisibility === "hidden"
      ) {
        return false;
      }
    } catch {
      // Detached jsdom nodes may not have a usable Window.
    }
    current = current.parentElement;
  }
  return true;
}

const ZERO_CLIP_RE =
  /^rect\(\s*0(?:px)?\s*,?\s*0(?:px)?\s*,?\s*0(?:px)?\s*,?\s*0(?:px)?\s*\)$/i;

function isVisuallyHidden(element: Element): boolean {
  let current: Element | null = element;
  while (current) {
    if (
      current.classList.contains("sr-only") ||
      current.classList.contains("visually-hidden") ||
      current.classList.contains("visuallyhidden")
    ) {
      return true;
    }
    const inlineStyle = (current as HTMLElement).style;
    if (inlineStyle?.clip && ZERO_CLIP_RE.test(inlineStyle.clip.trim())) {
      return true;
    }
    try {
      const style =
        current.ownerDocument.defaultView?.getComputedStyle(current);
      if (style?.clip && ZERO_CLIP_RE.test(style.clip.trim())) {
        return true;
      }
    } catch {
      // Detached jsdom nodes may not have a usable Window.
    }
    if (typeof current.getBoundingClientRect === "function") {
      const rect = current.getBoundingClientRect();
      if (
        (rect.width > 0 || rect.height > 0) &&
        rect.width <= 1 &&
        rect.height <= 1
      ) {
        return true;
      }
    }
    current = current.parentElement;
  }
  return false;
}

function isInsideSiteHeader(element: Element): boolean {
  const header = element.closest("header");
  if (!header) return false;
  if (header.getAttribute("role")?.toLowerCase() === "banner") return true;
  if (header.querySelector("nav, [role='navigation']")) return true;
  if (element.closest("a") || element.querySelector("a")) return true;
  return false;
}

function matchesOrInsideExcluded(
  element: Element,
  excludeSelectors: readonly string[],
): boolean {
  if (!excludeSelectors.length) return false;
  for (const selector of excludeSelectors) {
    try {
      if (element.matches(selector) || element.closest(selector)) {
        return true;
      }
    } catch {
      // Ignore invalid selectors.
    }
  }
  return false;
}

/**
 * Find a visible document `<h1>` located outside and before `mainContent`
 * (e.g. a hero/entry headline sitting above `<article>`), ignoring headings
 * inside navigation/chrome or excluded selectors.
 */
export function findMainHeadline(
  root: Document | Element,
  mainContent: Element,
  excludeSelectors: readonly string[] = [],
): Element | null {
  const scope = root instanceof Document ? root.body : root;
  if (!scope || mainContent === scope) return null;

  // If the main container already holds a visible <h1>, leave outside mastheads alone.
  for (const inside of mainContent.querySelectorAll("h1")) {
    if (
      normalizedText(inside).length > 0 &&
      isElementVisible(inside) &&
      !isVisuallyHidden(inside)
    ) {
      return null;
    }
  }

  let best: Element | null = null;
  for (const heading of scope.querySelectorAll("h1")) {
    if (mainContent.contains(heading) || heading.contains(mainContent)) {
      continue;
    }
    const relation = heading.compareDocumentPosition(mainContent);
    if ((relation & Node.DOCUMENT_POSITION_FOLLOWING) === 0) continue;
    if (heading.matches(EXCLUDED_ANCESTORS) || heading.closest(EXCLUDED_ANCESTORS)) {
      continue;
    }
    if (isInsideSiteHeader(heading)) continue;
    if (matchesOrInsideExcluded(heading, excludeSelectors)) continue;
    if (!isElementVisible(heading) || isVisuallyHidden(heading)) continue;
    if (normalizedText(heading).length === 0) continue;
    best = heading;
  }

  return best;
}

/** Find the most likely page-prose container. */
export function findMainContent(root: Document | Element): Element | null {
  const scope = root instanceof Document ? root.body : root;
  if (!scope) return null;

  const candidates = [
    ...(scope.matches(CANDIDATE_SELECTOR) ? [scope] : []),
    ...scope.querySelectorAll(CANDIDATE_SELECTOR),
  ];
  let best: Element | null = null;
  let bestScore = 0;
  for (const candidate of candidates) {
    const score = mainContentScore(candidate);
    if (score > bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}
