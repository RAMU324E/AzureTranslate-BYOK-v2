import type { PlaceholderStyle } from "../../shared/types";

/** Result of encoding inline nodes into service-safe placeholders. */
export interface EncodedPlaceholders {
  text: string;
  placeholders: Map<string, Element>;
}

const VOID_TAGS = new Set([
  "AREA",
  "BASE",
  "BR",
  "COL",
  "EMBED",
  "HR",
  "IMG",
  "INPUT",
  "LINK",
  "META",
  "PARAM",
  "SOURCE",
  "TRACK",
  "WBR",
]);

const DEFAULT_STAY_ORIGINAL_TAGS = new Set([
  "CODE",
  "IMG",
  "KBD",
  "MATH",
  "MFRAC",
  "MI",
  "MN",
  "MO",
  "MROW",
  "MSQRT",
  "MSUP",
  "SAMP",
  "SEMANTICS",
  "SUB",
  "SUP",
  "TT",
]);

type ElementPredicate = (element: Element) => boolean;
const encodedStandaloneElements = new WeakSet<Element>();

function assertStyle(style: PlaceholderStyle): void {
  if (!style.open || !style.close) {
    throw new TypeError("Placeholder delimiters must not be empty");
  }
}

function placeholderToken(id: string, style: PlaceholderStyle): string {
  return `${style.open}${id}${style.close}`;
}

function isDefaultStandalone(element: Element): boolean {
  const tag = element.tagName.toUpperCase();
  return VOID_TAGS.has(tag) || DEFAULT_STAY_ORIGINAL_TAGS.has(tag);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function escapeLiteralTokens(value: string, style: PlaceholderStyle): string {
  const matcher = new RegExp(
    `${escapeRegExp(style.open)}(\\\\*)(\\/?\\d+)${escapeRegExp(style.close)}`,
    "g",
  );
  return value.replace(
    matcher,
    (_full, slashes: string, inner: string) =>
      `${style.open}${slashes}\\${inner}${style.close}`,
  );
}

function unescapeLiteralTokens(value: string, style: PlaceholderStyle): string {
  const matcher = new RegExp(
    `${escapeRegExp(style.open)}(\\\\+)(\\/?\\d+)${escapeRegExp(style.close)}`,
    "g",
  );
  return value.replace(
    matcher,
    (_full, slashes: string, inner: string) =>
      `${style.open}${slashes.slice(1)}${inner}${style.close}`,
  );
}

function stripDuplicateIds(element: Element): void {
  element.removeAttribute("id");
  for (const descendant of element.querySelectorAll("[id]")) {
    descendant.removeAttribute("id");
  }
}

/** Encode rich inline nodes for translation. */
export function encode(
  nodes: readonly Node[],
  style: PlaceholderStyle,
  isStayOriginal: ElementPredicate = isDefaultStandalone,
  shouldSkip: ElementPredicate = () => false,
): EncodedPlaceholders {
  assertStyle(style);

  const placeholders = new Map<string, Element>();
  let nextId = 1;
  const parts: Array<{ kind: "text" | "token"; value: string }> = [];

  const encodeNode = (node: Node): void => {
    if (node.nodeType === 3) {
      const value = node.nodeValue ?? "";
      if (value) parts.push({ kind: "text", value });
      return;
    }

    if (node.nodeType === 1) {
      const element = node as Element;
      if (shouldSkip(element)) return;

      const id = String(nextId++);
      placeholders.set(id, element);
      const opening = placeholderToken(id, style);
      if (
        VOID_TAGS.has(element.tagName.toUpperCase()) ||
        isStayOriginal(element)
      ) {
        encodedStandaloneElements.add(element);
        parts.push({ kind: "token", value: opening });
        return;
      }
      encodedStandaloneElements.delete(element);

      parts.push({ kind: "token", value: opening });
      for (const child of Array.from(element.childNodes)) {
        encodeNode(child);
      }
      parts.push({ kind: "token", value: placeholderToken(`/${id}`, style) });
      return;
    }

    if (node.nodeType === 11) {
      for (const child of Array.from(node.childNodes)) {
        encodeNode(child);
      }
    }
  };

  for (const node of nodes) {
    encodeNode(node);
  }

  // Only escape literal {digits} tokens when inline placeholders exist; plain text
  // without placeholders passes through untouched so MT engines never mangle `{\0}`.
  const shouldEscapeLiterals = placeholders.size > 0;
  const text = parts
    .map((part) =>
      shouldEscapeLiterals && part.kind === "text"
        ? escapeLiteralTokens(part.value, style)
        : part.value,
    )
    .join("");

  return {
    text,
    placeholders,
  };
}

interface DecodeFrame {
  id: string;
  element?: Element;
  parent: Node;
  ignored?: boolean;
}

function unwrapFrame(frame: DecodeFrame): void {
  if (!frame.element) return;
  while (frame.element.firstChild) {
    frame.parent.insertBefore(frame.element.firstChild, frame.element);
  }
  frame.element.remove();
}

/** Decode translated placeholder text into cloned DOM nodes. */
export function decode(
  text: string,
  placeholders: ReadonlyMap<string, Element>,
  style: PlaceholderStyle,
): DocumentFragment {
  assertStyle(style);

  const firstPlaceholder = placeholders.values().next().value as
    Element | undefined;
  const ownerDocument = firstPlaceholder?.ownerDocument ?? globalThis.document;
  if (!ownerDocument) {
    throw new Error("A document is required to decode placeholders");
  }

  const fragment = ownerDocument.createDocumentFragment();
  const frames: DecodeFrame[] = [];
  const used = new Set<string>();
  const matcher = new RegExp(
    `${escapeRegExp(style.open)}(\\/?\\d+)${escapeRegExp(style.close)}`,
    "g",
  );

  const currentParent = (): Node =>
    frames.at(-1)?.element ?? frames.at(-1)?.parent ?? fragment;
  const appendText = (value: string): void => {
    if (!value) return;
    const finalText =
      placeholders.size > 0 ? unescapeLiteralTokens(value, style) : value;
    if (finalText) {
      currentParent().appendChild(ownerDocument.createTextNode(finalText));
    }
  };
  const appendLiteral = (value: string): void => {
    if (value) {
      currentParent().appendChild(ownerDocument.createTextNode(value));
    }
  };

  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = matcher.exec(text))) {
    appendText(text.slice(cursor, match.index));
    cursor = matcher.lastIndex;

    const reference = match[1];
    if (!reference) continue;

    if (reference.startsWith("/")) {
      const id = reference.slice(1);
      if (!placeholders.has(id)) {
        appendLiteral(match[0]);
        continue;
      }
      let frameIndex = -1;
      for (let index = frames.length - 1; index >= 0; index -= 1) {
        if (frames[index]?.id === id) {
          frameIndex = index;
          break;
        }
      }

      if (frameIndex < 0) {
        console.warn(`[imt] Dropped unmatched closing placeholder ${id}`);
        continue;
      }

      while (frames.length - 1 > frameIndex) {
        const unmatched = frames.pop();
        if (!unmatched) break;
        if (!unmatched.ignored) {
          console.warn(
            `[imt] Dropped unmatched opening placeholder ${unmatched.id}`,
          );
        }
        unwrapFrame(unmatched);
      }
      frames.pop();
      continue;
    }

    const source = placeholders.get(reference);
    if (!source) {
      appendLiteral(match[0]);
      continue;
    }
    if (used.has(reference)) {
      frames.push({ id: reference, parent: currentParent(), ignored: true });
      continue;
    }

    used.add(reference);
    if (
      VOID_TAGS.has(source.tagName.toUpperCase()) ||
      encodedStandaloneElements.has(source)
    ) {
      const clone = source.cloneNode(true) as Element;
      stripDuplicateIds(clone);
      currentParent().appendChild(clone);
      continue;
    }

    const clone = source.cloneNode(false) as Element;
    clone.removeAttribute("id");
    const parent = currentParent();
    parent.appendChild(clone);
    frames.push({ id: reference, element: clone, parent });
  }
  appendText(text.slice(cursor));

  while (frames.length) {
    const unmatched = frames.pop();
    if (!unmatched) break;
    if (!unmatched.ignored && placeholders.has(unmatched.id)) {
      console.warn(
        `[imt] Dropped unmatched opening placeholder ${unmatched.id}`,
      );
    }
    unwrapFrame(unmatched);
  }

  for (const id of placeholders.keys()) {
    if (!used.has(id)) {
      console.warn(`[imt] Translation omitted placeholder ${id}`);
    }
  }

  return fragment;
}

/** Contract-compatible encoding name retained for other workstreams. */
export const encodePlaceholders = encode;

/** Contract-compatible decoding name retained for other workstreams. */
export const decodePlaceholders = decode;
