import type { Rule } from "../../shared/types";

const BLOCK_DISPLAYS = new Set([
  "block",
  "flex",
  "grid",
  "list-item",
  "table-cell",
]);

const EMPTY_TAG_SET: ReadonlySet<string> = new Set();
const blockTagSetCache = new WeakMap<readonly string[], ReadonlySet<string>>();

function getBlockTagSet(
  tags: readonly string[] | undefined,
): ReadonlySet<string> {
  if (!tags?.length) return EMPTY_TAG_SET;
  let cached = blockTagSetCache.get(tags);
  if (!cached) {
    cached = new Set(tags.map((tag) => tag.toUpperCase()));
    blockTagSetCache.set(tags, cached);
  }
  return cached;
}

function matchesAny(element: Element, selectors: readonly string[]): boolean {
  return selectors.some((selector) => {
    try {
      return element.matches(selector);
    } catch {
      return false;
    }
  });
}

/** Decide whether an element is a block boundary under a merged rule. */
export function isBlockElement(element: Element, rule: Rule): boolean {
  if (matchesAny(element, rule.extraInlineSelectors ?? [])) return false;
  if (matchesAny(element, rule.extraBlockSelectors ?? [])) return true;

  if (getBlockTagSet(rule.allBlockTags).has(element.tagName.toUpperCase())) {
    return true;
  }

  try {
    const display = element.ownerDocument.defaultView
      ?.getComputedStyle(element)
      .display.toLowerCase();
    return display ? BLOCK_DISPLAYS.has(display) : false;
  } catch {
    return false;
  }
}
