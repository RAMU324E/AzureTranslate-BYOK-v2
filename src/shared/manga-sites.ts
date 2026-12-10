/**
 * Built-in manga/comic site patterns and custom wildcard/exclusion matcher.
 * Supports:
 * - Exact domain or subdomain match (`rawkuma.net` matches `www.rawkuma.net`)
 * - Wildcard `*` patterns (`wfwf*.com`, `newtoki*.net`, `rawkuma.*`)
 * - Exclusions prefixed with `-` or `!` (`-example.com`, `-*.ads.com`)
 */

export const BUILTIN_MANGA_DOMAINS: readonly string[] = [
  "rawkuma.*",
  "wfwf*.com",
  "wfwf*.net",
  "newtoki*.net",
  "newtoki*.com",
  "manatoki*.net",
  "manatoki*.com",
  "booktoki*.com",
  "toonkor*.com",
  "toonkor*.net",
  "blacktoon*.com",
  "jmana*.com",
  "copytoon*.com",
  "funbe*.com",
  "tkor*.com",
  "mangadex.org",
  "www.pixiv.net",
  "comic.pixiv.net",
  "www.webtoons.com",
  "m.webtoons.com",
  "*comic.naver.com",
  "nhentai.*",
  "hitomi.la",
  "hitomi.si",
  "hanime1.me",
  "*.hanime1.me",
  "hanime1.com",
  "*.hanime1.com",
  "wnacg.com",
  "www.wnacg*.cc",
  "www.wn*.ru",
  "www.wn*.shop",
  "wn*.cc",
  "18comic.*",
  "jmcomic*.*",
  "copymanga.*",
  "mangacopy.*",
  "baozimh.*",
  "manhuagui.*",
  "komiic.com",
  "jcomic.net",
  "e-hentai.org",
  "exhentai.org",
  "imhentai.xxx",
  "mangaraw*.*",
  "nicomanga.*",
  "weloma*.*",
  "klmanga.*",
  "rawlazy.io",
  "xbato.*",
  "comick.*",
  "mangakakalot.*",
  "manganato.*",
  "mangabuddy.*",
  "asuracomic.*",
  "weebcentral.com",
  "batotoo.com",
  "mangatoto.com",
  "mangago.me",
  "tapas.io",
  "dynasty-scans.com",
  "*.fanbox.cc",
  "rawdevart.*",
  "senmanga.*",
  "mangaplus.shueisha.co.jp",
  "shonenjumpplus.com",
  "tonarinoyj.jp",
  "comic-walker.com",
  "pocket.shonenmagazine.com",
];

function escapeRegex(str: string): string {
  return str.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePattern(raw: string): string {
  let s = raw.trim().toLowerCase();
  if (!s) return "";
  s = s.replace(/^https?:\/\//, "").split(/[/?#]/)[0] ?? "";
  return s.replace(/:\d+$/, "").trim();
}

export function hostMatchesPattern(hostname: string, rawPattern: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/:\d+$/, "");
  const pattern = normalizePattern(rawPattern);
  if (!host || !pattern) return false;

  if (pattern.includes("*")) {
    const regexStr = "^" + pattern.split("*").map(escapeRegex).join(".*") + "$";
    return new RegExp(regexStr, "i").test(host);
  }
  return host === pattern || host.endsWith("." + pattern);
}

export interface MangaSiteMatchResult {
  matched: boolean;
  excluded: boolean;
  source: "custom" | "builtin" | "none";
}

export function matchMangaHost(
  hostname: string,
  customSitesRaw = "",
): MangaSiteMatchResult {
  const host = hostname.trim().toLowerCase();
  if (!host) return { matched: false, excluded: false, source: "none" };

  const customIncludes: string[] = [];
  const customExcludes: string[] = [];

  for (const rawLine of String(customSitesRaw || "").split(/[\r\n,;]+/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    if (line.startsWith("-") || line.startsWith("!")) {
      const pat = line.slice(1).trim();
      if (pat) customExcludes.push(pat);
    } else {
      customIncludes.push(line);
    }
  }

  for (const pat of customExcludes) {
    if (hostMatchesPattern(host, pat)) {
      return { matched: false, excluded: true, source: "none" };
    }
  }

  for (const pat of customIncludes) {
    if (hostMatchesPattern(host, pat)) {
      return { matched: true, excluded: false, source: "custom" };
    }
  }

  for (const pat of BUILTIN_MANGA_DOMAINS) {
    if (hostMatchesPattern(host, pat)) {
      return { matched: true, excluded: false, source: "builtin" };
    }
  }

  return { matched: false, excluded: false, source: "none" };
}
