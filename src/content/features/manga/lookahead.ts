import {
  isInvalidMangaImageSrc,
  type MangaSiteSelectorRule,
} from "../../../shared/manga-sites";

const LAZY_ATTRS = [
  "data-original",
  "data-src",
  "data-lazy-src",
  "data-echo",
  "data-url",
  "data-img",
  "data-image",
  "data-actualsrc",
  "data-cfsrc",
] as const;

const PLACEHOLDER_RE =
  /^(?:data:image\/(?:gif|svg\+xml)|about:blank)|(?:^|[/_-])(sprite|loading|placeholder|blank|spacer)\.(?:gif|png|jpg|jpeg|webp|svg)(?:$|\?)/i;

const BAD_IMG_URL_RE =
  /(\.gif(?:$|\?)|\.svg(?:$|\?)|data:image\/svg|sprite\.(?:png|jpg)|loading\.(?:gif|png|svg)|\/100x100\/|user-profile|avatar|favicon|\/ads?\/|banner)/i;

const NEXT_LINK_SELECTORS = [
  'link[rel="next"][href]',
  'a[rel="next"][href]',
  "a#next[href]",
  "a.next[href]",
  "a.next-page[href]",
  'a[aria-label*="Next" i][href]',
  'a[title*="Next" i][href]',
] as const;

const NON_SINGLE_PAGE_NEXT_RE =
  /\b(?:chapter|episode|volume|series|post|article)\b|下一[话話章集篇]/i;

const GENERIC_MAIN_IMG_SELECTORS = [
  "img#img",
  "img#image",
  "#image-container img",
  ".image-container img",
  "main img",
  "article img",
  "#content img",
] as const;

function stripHash(url: URL): string {
  return `${url.origin}${url.pathname}${url.search}`;
}

function resolveSameOriginNext(rawHref: string | null, base: URL): URL | null {
  const trimmed = String(rawHref || "").trim();
  if (!trimmed || trimmed.startsWith("#") || /^javascript:/i.test(trimmed)) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, base.href);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    if (resolved.origin !== base.origin) return null;
    if (stripHash(resolved) === stripHash(base)) return null;
    if (resolved.pathname === "/" && !resolved.search) return null;
    return resolved;
  } catch {
    return null;
  }
}

/**
 * Find the next-page URL on a single-page manga/image reader (e.g. E-Hentai,
 * ExHentai, nhentai, Danbooru pools, or generic rel="next" single-page viewers).
 */
export function findNextPageUrl(doc: Document, currentUrl: string): string | null {
  let base: URL;
  try {
    base = new URL(currentUrl);
  } catch {
    return null;
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") return null;

  const host = base.hostname.toLowerCase();

  // E-Hentai / ExHentai single-page viewer: /s/<hash>/<gid>-<page>
  if (/(?:^|\.)(?:e-hentai|exhentai)\.org$/i.test(host)) {
    const curMatch = base.pathname.match(/\/s\/[0-9a-f]+\/(\d+)-(\d+)/i);
    if (!curMatch) return null;
    const nextEl = doc.querySelector<HTMLAnchorElement>("a#next[href]");
    const next = resolveSameOriginNext(nextEl?.getAttribute("href") ?? null, base);
    if (!next) return null;
    const nextMatch = next.pathname.match(/\/s\/[0-9a-f]+\/(\d+)-(\d+)/i);
    if (!nextMatch) return null;
    // Must stay in the same gallery and strictly advance page number (prevents last-page ?nl= self-loop)
    if (nextMatch[1] !== curMatch[1] || Number(nextMatch[2]) <= Number(curMatch[2])) {
      return null;
    }
    return next.href;
  }

  // nhentai single-page viewer: /g/<id>/<page>/
  if (/(?:^|\.)nhentai\.(?:net|to|xxx|com)$/i.test(host)) {
    const curMatch = base.pathname.match(/\/g\/(\d+)\/(\d+)\/?$/i);
    if (!curMatch) return null;
    const nextEl = doc.querySelector<HTMLAnchorElement>(
      "a.next[href], #image-container a[href]",
    );
    const next = resolveSameOriginNext(nextEl?.getAttribute("href") ?? null, base);
    if (!next) return null;
    const nextMatch = next.pathname.match(/\/g\/(\d+)\/(\d+)\/?$/i);
    if (!nextMatch) return null;
    if (nextMatch[1] !== curMatch[1] || Number(nextMatch[2]) <= Number(curMatch[2])) {
      return null;
    }
    return next.href;
  }

  // Booru post pages: only follow pool/sequence next links to another post
  if (
    /(?:^|\.)(?:danbooru\.donmai\.us|gelbooru\.com|safebooru\.org|yande\.re|konachan\.com)$/i.test(
      host,
    )
  ) {
    const nextEl = doc.querySelector<HTMLAnchorElement>(
      'a.next[href*="/posts/"], a.next[href*="s=view"]',
    );
    const next = resolveSameOriginNext(nextEl?.getAttribute("href") ?? null, base);
    return next ? next.href : null;
  }

  // Generic single-page readers with explicit next link
  for (const selector of NEXT_LINK_SELECTORS) {
    const els = doc.querySelectorAll<HTMLElement>(selector);
    for (const el of els) {
      const hintText = `${el.textContent || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`;
      if (NON_SINGLE_PAGE_NEXT_RE.test(hintText)) continue;
      const next = resolveSameOriginNext(el.getAttribute("href"), base);
      if (next) return next.href;
    }
  }

  return null;
}

function resolveImgUrl(
  img: Element,
  baseUrl: string,
  siteRules: readonly MangaSiteSelectorRule[],
): string | null {
  const attrW = Number(img.getAttribute("width"));
  const attrH = Number(img.getAttribute("height"));
  if (
    (Number.isFinite(attrW) && attrW > 0 && attrW < 120) ||
    (Number.isFinite(attrH) && attrH > 0 && attrH < 120)
  ) {
    return null;
  }
  let raw = "";
  for (const attr of LAZY_ATTRS) {
    const val = img.getAttribute(attr)?.trim();
    if (val && !PLACEHOLDER_RE.test(val) && !BAD_IMG_URL_RE.test(val)) {
      raw = val;
      break;
    }
  }
  if (!raw) {
    raw = img.getAttribute("src")?.trim() ?? "";
  }
  if (!raw || PLACEHOLDER_RE.test(raw) || BAD_IMG_URL_RE.test(raw)) {
    return null;
  }
  let resolved: string;
  try {
    const u = new URL(raw, baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    resolved = u.href;
  } catch {
    return null;
  }
  if (siteRules.length > 0 && isInvalidMangaImageSrc(resolved, siteRules)) {
    return null;
  }
  return resolved;
}

function isInsideExcludedRegion(el: Element): boolean {
  let cur = el.parentElement;
  let depth = 0;
  while (cur && depth < 5) {
    const tag = cur.tagName;
    if (tag === "HEADER" || tag === "FOOTER" || tag === "NAV" || tag === "ASIDE") {
      return true;
    }
    if (tag === "MAIN" || cur.getAttribute("role") === "main") break;
    cur = cur.parentElement;
    depth++;
  }
  return false;
}

/**
 * Parse a fetched single-page reader HTML document to extract the primary manga
 * image URL and the following page URL (for rolling lookahead pre-translation).
 */
export function extractPrimaryImageFromHtml(
  html: string,
  pageUrl: string,
  siteRules: readonly MangaSiteSelectorRule[] = [],
): { imageUrl: string | null; nextUrl: string | null } {
  if (!html || !pageUrl) return { imageUrl: null, nextUrl: null };
  const doc = new DOMParser().parseFromString(html, "text/html");
  const nextUrl = findNextPageUrl(doc, pageUrl);

  for (const rule of siteRules) {
    for (const selector of rule.imageSelectors) {
      let nodes: NodeListOf<Element>;
      try {
        nodes = doc.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        if (node.tagName !== "IMG") continue;
        if (isInsideExcludedRegion(node)) continue;
        const url = resolveImgUrl(node, pageUrl, siteRules);
        if (url) return { imageUrl: url, nextUrl };
      }
    }
  }

  for (const selector of GENERIC_MAIN_IMG_SELECTORS) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = doc.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const node of nodes) {
      if (node.tagName !== "IMG") continue;
      if (isInsideExcludedRegion(node)) continue;
      const url = resolveImgUrl(node, pageUrl, siteRules);
      if (url) return { imageUrl: url, nextUrl };
    }
  }

  return { imageUrl: null, nextUrl };
}
