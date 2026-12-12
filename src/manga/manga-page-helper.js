/**
 * ============================================================================
 * BYOK Translate — 漫画页面智能发现、自定义站点规则、右键定位与加载层助手
 * 文件路径: src-clean/byok/manga-page-helper.js
 * 运行环境: Content Script (document_start, 注入在 content_main.js 之前)
 * ============================================================================
 *
 * 【核心职责】
 * 1. 智能章节图片发现（discoverMangaImagesSmart / isAutoDetectedMangaPage），免配置识别未知漫画站；
 * 2. 自定义漫画站点规则匹配（支持 * 通配符、路径匹配及 ! / - 排除规则）；
 * 3. 捕获阶段右键图片追踪与健壮目标定位（支持相对路径、data-src、srcset 与已译 .imt-img 还原）；
 * 4. 视口实时跟随的 fixed 加载层（彻底避免长条漫、overflow:hidden 或嵌套滚动容器吞掉加载转圈）；
 * 5. 屏蔽第三方推广横幅干扰。
 */
(function (global) {
  "use strict";

  // 扩展热重载后旧标签页内遗留回调触发的 Extension context invalidated 静默止血，避免刷屏扩展错误页
  if (typeof global.addEventListener === "function") {
    const isCtxInvalid = (val) => {
      const msg = typeof val === "string" ? val : val?.message || String(val || "");
      return /Extension context invalidated/i.test(msg);
    };
    global.addEventListener(
      "error",
      (ev) => {
        if (isCtxInvalid(ev?.message) || isCtxInvalid(ev?.error)) {
          ev.preventDefault();
          ev.stopImmediatePropagation?.();
        }
      },
      true
    );
    global.addEventListener(
      "unhandledrejection",
      (ev) => {
        if (isCtxInvalid(ev?.reason)) {
          ev.preventDefault();
          ev.stopImmediatePropagation?.();
        }
      },
      true
    );
  }

  const BAD_CONTAINER_RE =
    /(?:^|[-_\s])(ad|ads|advert|banner|sponsor|promo|popup|modal|recommend|related|comment|avatar|logo|sidebar|footer|header|nav|navbar|menu|thumb|thumbnail|widget)(?:$|[-_\s\d])/i;
  const LAYOUT_WRAPPER_TOKEN_RE =
    /^(?:(?:has|with|no|page|main|site|app|layout)[-_](?:sidebar|header|footer|nav|menu)|(?:sidebar|header|footer|nav|menu)[-_](?:container|layout|wrapper|grid|page|shell|frame))$/i;
  const BAD_IMG_URL_RE =
    /(\.gif(?:$|\?)|\.svg(?:$|\?)|data:image\/svg|sprite\.(?:png|jpg)|loading\.(?:gif|png|svg)|\/100x100\/|user-profile|avatar|favicon|\/ads?\/|banner)/i;
  const PLACEHOLDER_SRC_RE =
    /^(?:data:image\/(?:gif|svg\+xml)|about:blank)|(?:^|[/_-])(sprite|loading|placeholder|blank|spacer)\.(?:gif|png|jpg|jpeg|webp|svg)(?:$|\?)/i;

  const smartTargets = new WeakSet();
  let autoMangaCache = { url: "", ts: 0, val: false };

  let lastContextImg = null;
  let lastContextTs = 0;
  let lastContextX = -1;
  let lastContextY = -1;

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener(
      "contextmenu",
      (e) => {
        try {
          if (typeof e.clientX === "number" && typeof e.clientY === "number") {
            lastContextX = e.clientX;
            lastContextY = e.clientY;
          }
          const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
          let hit = path.find((el) => el instanceof HTMLImageElement);
          if (!hit) {
            const sr = getComicLoomsShadowRoot();
            if (sr && typeof sr.elementsFromPoint === "function") {
              hit = sr
                .elementsFromPoint(e.clientX, e.clientY)
                .find((el) => el instanceof HTMLImageElement);
            }
          }
          if (!hit && typeof document.elementsFromPoint === "function") {
            hit = document
              .elementsFromPoint(e.clientX, e.clientY)
              .find((el) => el instanceof HTMLImageElement);
          }
          if (!hit && e.target && typeof e.target.closest === "function") {
            const box = e.target.closest("picture, figure");
            if (box) {
              const visOverlay = Array.from(box.querySelectorAll("img.imt-img")).find(
                (im) => im.style?.display !== "none"
              );
              hit = visOverlay || box.querySelector("img:not(.imt-img)") || null;
            }
          }
          if (hit) {
            lastContextImg = hit;
            lastContextTs = Date.now();
          }
        } catch (_) {}
      },
      true
    );
  }

  function isPlaceholderImageSrc(src) {
    const s = String(src || "").trim();
    return !s || s === "/" || s === "#" || PLACEHOLDER_SRC_RE.test(s);
  }

  function getComicLoomsShadowRoot() {
    try {
      const host = document.getElementById("ehvp-base");
      return host?.shadowRoot || null;
    } catch (_) {
      return null;
    }
  }

  function isComicLoomsOpen() {
    try {
      const sr = getComicLoomsShadowRoot();
      if (!sr) return false;
      const root = sr.querySelector(".ehvp-root");
      if (!root || root.classList.contains("ehvp-root-collapse")) return false;
      if (typeof global.getComputedStyle === "function") {
        if (global.getComputedStyle(root).display === "none") return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function isComicLoomsBigViewerOpen() {
    try {
      if (!isComicLoomsOpen()) return false;
      const sr = getComicLoomsShadowRoot();
      if (!sr) return false;
      const frame = sr.querySelector("#big-img-frame");
      if (!frame || frame.classList.contains("big-img-frame-collapse")) return false;
      if (typeof global.getComputedStyle === "function") {
        if (global.getComputedStyle(frame).display === "none") return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function getComicLoomsBigImages() {
    if (!isComicLoomsBigViewerOpen()) return [];
    try {
      const sr = getComicLoomsShadowRoot();
      if (!sr) return [];
      const container = sr.querySelector("#big-img-frame .bifm-container") || sr.querySelector("#big-img-frame");
      if (!container) return [];
      const imgs = Array.from(container.querySelectorAll("img:not(.imt-img)"));
      return imgs.filter((img) => {
        if (!(img instanceof HTMLImageElement) || !img.isConnected) return false;
        const src = img.currentSrc || img.src || "";
        if (!src || isPlaceholderImageSrc(src)) return false;
        // Comic Looms temporarily mounts low-res data:image/ preview thumbnails (e.g. 200x280) before swapping to full-res blob: URLs;
        // also reject undecoded data:image/ previews while naturalWidth/naturalHeight === 0
        if (
          src.startsWith("data:image/") &&
          img.dataset?.byokTranslated !== "1" &&
          (img.naturalWidth === 0 ||
            img.naturalHeight === 0 ||
            img.naturalWidth < 360 ||
            img.naturalHeight < 360)
        ) {
          return false;
        }
        return true;
      });
    } catch (_) {
      return [];
    }
  }

  function isSmartTarget(el) {
    return !!(el && smartTargets.has(el));
  }

  function isBadMangaAncestor(el) {
    let cur = el?.parentElement;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 5) {
      const tag = cur.tagName;
      if (tag === "HEADER" || tag === "FOOTER" || tag === "NAV" || tag === "ASIDE") return true;
      if (tag === "MAIN" || cur.getAttribute?.("role") === "main") break;
      const rawIdCls = `${cur.id || ""} ${typeof cur.className === "string" ? cur.className : ""}`.trim();
      if (rawIdCls) {
        const filteredIdCls = rawIdCls
          .split(/\s+/)
          .filter((tok) => !LAYOUT_WRAPPER_TOKEN_RE.test(tok))
          .join(" ");
        if (filteredIdCls && BAD_CONTAINER_RE.test(filteredIdCls)) return true;
      }
      cur = cur.parentElement;
      depth++;
    }
    return false;
  }

  // 拦截书架/图库多列封面网格：同一水平行（top 差 <= 60px）在单屏宽度内并排 >= 3 张封面尺寸缩略图时为封面墙；
  // 排除横向滑页/轮播漫画阅读器（每页宽度接近半屏/全屏且相邻页跨出视口，如 Guya/Cubari、Swiper 横向翻页）
  function _hasThreeColRow(points) {
    if (!points || points.length < 3) return false;
    const vw = (typeof global.innerWidth === "number" && global.innerWidth > 0) ? global.innerWidth : 1280;
    const maxCoverColWidth = Math.min(520, Math.max(150, vw * 0.45));
    const maxThreeColSpan = vw * 1.05;
    const rows = [];
    for (const item of points) {
      if (typeof item.width === "number" && item.width > maxCoverColWidth) continue;
      let placed = false;
      for (const row of rows) {
        if (Math.abs(item.top - row.refTop) <= 60) {
          row.items.push(item);
          placed = true;
          break;
        }
      }
      if (!placed) rows.push({ refTop: item.top, items: [item] });
    }
    return rows.some((row) => {
      if (row.items.length < 3) return false;
      const distinctCols = [];
      for (const it of row.items) {
        if (!distinctCols.some((x) => Math.abs(x - it.left) <= 40)) {
          distinctCols.push(it.left);
        }
      }
      if (distinctCols.length < 3) return false;
      distinctCols.sort((a, b) => a - b);
      for (let i = 0; i + 2 < distinctCols.length; i++) {
        if (distinctCols[i + 2] - distinctCols[i] <= maxThreeColSpan) {
          return true;
        }
      }
      return false;
    });
  }

  function isMultiColCoverGrid(input) {
    if (!input) return false;
    try {
      if (Array.isArray(input)) {
        const points = [];
        for (const item of input) {
          if (!item) continue;
          if (typeof item.getBoundingClientRect === "function") {
            const r = item.getBoundingClientRect();
            if (r.width < 20 || r.height < 20) continue;
            points.push({ top: r.top, left: r.left, width: r.width });
          } else if (typeof item.top === "number" && typeof item.left === "number") {
            const itemW =
              typeof item.width === "number"
                ? item.width
                : typeof item.w === "number"
                  ? item.w
                  : undefined;
            points.push({
              top: item.top,
              left: item.left,
              width: itemW,
            });
          }
        }
        return _hasThreeColRow(points);
      }

      if (typeof input.getBoundingClientRect === "function") {
        const r = input.getBoundingClientRect();
        if (r.width < 20 || r.height < 20) return false;
        const vw = (typeof global.innerWidth === "number" && global.innerWidth > 0) ? global.innerWidth : 1280;
        const maxCoverColWidth = Math.min(520, Math.max(150, vw * 0.45));
        if (r.width > maxCoverColWidth) return false;
        const allImgs = Array.from(document.querySelectorAll("img:not(.imt-img)"));
        const sameRowPts = [{ top: r.top, left: r.left, width: r.width }];
        for (const other of allImgs) {
          if (other === input) continue;
          const or = other.getBoundingClientRect();
          if (or.width < 60 || or.height < 60 || or.width > maxCoverColWidth) continue;
          if (Math.abs(or.top - r.top) <= 60) {
            sameRowPts.push({ top: or.top, left: or.left, width: or.width });
          }
        }
        if (_hasThreeColRow(sameRowPts)) return true;
        // Check incomplete trailing row inside a multi-col cover grid container
        let container = input.parentElement;
        if (container && container.tagName === "A") container = container.parentElement;
        if (container && container.parentElement) container = container.parentElement;
        if (
          container &&
          container !== document.body &&
          container !== document.documentElement &&
          container.tagName !== "MAIN"
        ) {
          const siblingImgs = Array.from(container.querySelectorAll("img:not(.imt-img)"));
          if (siblingImgs.length >= 3 && siblingImgs.length <= 200) {
            const pts = [];
            for (const im of siblingImgs) {
              const ir = im.getBoundingClientRect();
              if (ir.width < 60 || ir.height < 60) continue;
              pts.push({ top: ir.top, left: ir.left, width: ir.width });
            }
            if (_hasThreeColRow(pts)) return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function discoverMangaImagesSmart(imgRule, opts = {}, invalidRegexFn = null) {
    try {
      const imgs = Array.from(document.querySelectorAll("img:not(.imt-img)"));
      if (!imgs.length) return [];
      const vw =
        typeof global.innerWidth === "number" && global.innerWidth > 0
          ? global.innerWidth
          : 1280;
      const minW = vw < 520 ? Math.min(260, Math.round(vw * 0.65)) : 300;
      const minH = vw < 520 ? 180 : 220;
      const cands = [];
      for (const img of imgs) {
        if (isBadMangaAncestor(img)) continue;
        const invalidFn =
          typeof invalidRegexFn === "function"
            ? imgRule?.inValidSrcRegex
              ? (url) => invalidRegexFn(imgRule.inValidSrcRegex, url)
              : (url) => invalidRegexFn(url)
            : null;
        const lazyInfo = getLazyImageSrc(img, invalidFn);
        const lazySrc = lazyInfo.fromLazyAttr ? lazyInfo.src : "";
        const src = img.currentSrc || img.src || "";
        const checkUrl = lazyInfo.src || src;
        if (!checkUrl || BAD_IMG_URL_RE.test(checkUrl)) continue;
        if (invalidFn && invalidFn(checkUrl)) {
          continue;
        }
        const alt = img.getAttribute("alt") || "";
        if (/(?:광고|广告|banner|sponsor|logo)/i.test(alt)) continue;
        const r = img.getBoundingClientRect();
        const nw = img.naturalWidth || 0;
        const nh = img.naturalHeight || 0;
        let w = r.width || nw;
        let h = r.height || nh;
        if (w < minW || h < minH) {
          if (
            !(nw >= 420 && nh >= 320) &&
            !(lazySrc && r.width >= minW) &&
            !(!img.complete && /^(?:https?|blob):/i.test(src) && r.width >= minW)
          ) {
            continue;
          }
          w = Math.max(w, nw);
          h = Math.max(h, nh);
        }
        if (h > 0 && w / h > 2.8 && h < 260) continue;
        let container = img.parentElement;
        for (let depth = 0; depth < 3 && container && container.parentElement; depth++) {
          const tag = container.tagName;
          if (tag === "BODY" || tag === "HTML" || tag === "MAIN") break;
          const isSingleWrapper =
            tag === "A" ||
            tag === "PICTURE" ||
            tag === "FIGURE" ||
            container.querySelectorAll("img:not(.imt-img)").length === 1;
          if (!isSingleWrapper) break;
          container = container.parentElement;
        }
        cands.push({ img, w, h, width: r.width || w, top: r.top, left: r.left, container: container || document.body });
      }
      if (!cands.length) return [];

      const groups = new Map();
      for (const c of cands) {
        let arr = groups.get(c.container);
        if (!arr) {
          arr = [];
          groups.set(c.container, arr);
        }
        arr.push(c);
      }
      let bestGroup = null;
      for (const arr of groups.values()) {
        if (!bestGroup || arr.length > bestGroup.length) bestGroup = arr;
      }
      if (isMultiColCoverGrid(cands) || (bestGroup && isMultiColCoverGrid(bestGroup))) {
        return [];
      }
      if (opts.strictChapter) {
        if (!bestGroup || bestGroup.length < 4) return [];
        const strictMinW = vw < 520 ? Math.min(280, Math.round(vw * 0.7)) : 360;
        const widths = bestGroup.map((c) => c.w).filter((w) => w >= strictMinW);
        if (widths.length < 4) return [];
        const sortedW = [...widths].sort((a, b) => a - b);
        const p20 = sortedW[Math.floor((sortedW.length - 1) * 0.2)];
        const medianW = sortedW[Math.floor(sortedW.length / 2)];
        const p80 = sortedW[Math.floor((sortedW.length - 1) * 0.8)];
        // Core page widths must stay consistent (<= 1.55x), while permitting occasional 2x double-page spreads
        if (p80 / Math.max(1, p20) > 1.55) return [];
        const spreadCount = sortedW.filter((w) => w > medianW * 1.55).length;
        const extremeOutlier = sortedW.some(
          (w) => w > medianW * 2.4 || w < medianW / 1.55
        );
        if (extremeOutlier || spreadCount > Math.max(1, Math.floor(sortedW.length * 0.25))) {
          return [];
        }
        const out = bestGroup.map((c) => c.img);
        out.forEach((img) => smartTargets.add(img));
        return out;
      }
      const out =
        bestGroup && bestGroup.length >= 3
          ? bestGroup.map((c) => c.img)
          : cands.map((c) => c.img);
      out.forEach((img) => smartTargets.add(img));
      return out;
    } catch (_) {
      return [];
    }
  }

  function isAutoDetectedMangaPage(imgRule, invalidRegexFn = null) {
    if (getComicLoomsShadowRoot()) return true;
    const href = global.location?.href || "";
    const now = Date.now();
    if (autoMangaCache.url === href && now - autoMangaCache.ts < 2000) {
      return autoMangaCache.val;
    }
    const val = discoverMangaImagesSmart(imgRule, { strictChapter: true }, invalidRegexFn).length >= 4;
    autoMangaCache = { url: href, ts: now, val };
    return val;
  }

  function matchCustomSitePattern(rawPat, host, hostPath) {
    const pat = String(rawPat || "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, "");
    if (!pat) return false;
    const hasSlash = pat.includes("/");
    const target = (hasSlash ? hostPath : host).toLowerCase();
    const norm = pat.toLowerCase();
    if (norm.includes("*")) {
      const re = new RegExp(
        "^" +
          norm.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") +
          (hasSlash ? "(?:[/?#].*)?$" : "$"),
        "i"
      );
      return re.test(target);
    }
    if (hasSlash) {
      return target === norm || target.startsWith(norm + "/");
    }
    const lh = host.toLowerCase();
    return lh === norm || lh.endsWith("." + norm);
  }

  function getCustomMangaSiteDecision(imgRule, ctxConfig, fallbackCfg) {
    try {
      const raw =
        imgRule?.mangaCustomSites ||
        ctxConfig?.rawUserConfig?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        ctxConfig?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        fallbackCfg?.rawUserConfig?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        fallbackCfg?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        "";
      if (!raw || typeof raw !== "string") return null;
      const host = global.location?.hostname || "";
      const hostPath = host + (global.location?.pathname || "");
      if (!host) return null;
      let matchedInclude = false;
      for (const line of raw.split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.startsWith("#")) continue;
        if (s.startsWith("!") || s.startsWith("-")) {
          if (matchCustomSitePattern(s.slice(1), host, hostPath)) return "exclude";
        } else if (matchCustomSitePattern(s, host, hostPath)) {
          matchedInclude = true;
        }
      }
      return matchedInclude ? "include" : null;
    } catch (_) {
      return null;
    }
  }

  function isEffectiveMangaSite(imgRule, ctxConfig, fallbackCfg, invalidRegexFn = null) {
    const dec = getCustomMangaSiteDecision(imgRule, ctxConfig, fallbackCfg);
    if (dec === "exclude") return false;
    if (dec === "include") return true;
    return !!(imgRule?.type?.startsWith("manga") || isAutoDetectedMangaPage(imgRule, invalidRegexFn));
  }

  function getLastContextImage(maxAgeMs = 15000) {
    if (lastContextImg && lastContextImg.isConnected && Date.now() - lastContextTs < maxAgeMs) {
      return lastContextImg;
    }
    return null;
  }

  function isImageTranslated(el) {
    if (!el) return false;
    if (el.dataset?.byokTranslated === "1") return true;
    if (el.classList?.contains("imt-img")) {
      return el.style?.display !== "none";
    }
    if (el.hasTranslate || el.originalImageElement) return true;
    if (el.translatedImageElement && el.translatedImageElement.style?.display !== "none") return true;
    if (typeof el.hasAttribute === "function" && el.hasAttribute("bak_src")) return true;
    const parent = el.parentElement;
    if (parent) {
      const overlay = parent.querySelector(".imt-img");
      if (overlay && overlay !== el && overlay.style?.display !== "none") {
        if (overlay.originalImageElement === el || parent.querySelectorAll("img:not(.imt-img)").length === 1) {
          return true;
        }
      }
    }
    return false;
  }

  function _imgMatchesUrlExact(img, rawUrl, normUrl) {
    if (!img || !rawUrl) return false;
    const bak = img.getAttribute?.("bak_src") || "";
    const dataSrc = img.getAttribute?.("data-src") || "";
    if (
      img.src === rawUrl ||
      img.currentSrc === rawUrl ||
      img.getAttribute?.("src") === rawUrl ||
      bak === rawUrl ||
      dataSrc === rawUrl
    ) {
      return true;
    }
    if (normUrl) {
      if (img.src === normUrl || img.currentSrc === normUrl) return true;
      if (bak) {
        try {
          if (new URL(bak, global.location.href).href === normUrl) return true;
        } catch (_) {}
      }
    }
    return false;
  }

  function _imgMatchesUrlLoose(img, urlObj) {
    if (!img || !urlObj) return false;
    const candRaw = img.getAttribute?.("bak_src") || img.currentSrc || img.src || "";
    if (!candRaw) return false;
    try {
      const cand = new URL(candRaw, global.location.href);
      return cand.origin === urlObj.origin && cand.pathname === urlObj.pathname;
    } catch (_) {
      return false;
    }
  }

  function _matchesOrPairedExact(el, srcUrl, normUrl) {
    if (!el) return false;
    if (!srcUrl) return true;
    if (_imgMatchesUrlExact(el, srcUrl, normUrl)) return true;
    const paired = el.originalImageElement || el.translatedImageElement;
    if (paired && _imgMatchesUrlExact(paired, srcUrl, normUrl)) return true;
    // Chrome 对超大 data:/blob: 译图 URL 可能在 contextMenus.srcUrl 中截断
    if (/^(?:data:|blob:)/i.test(srcUrl) && isImageTranslated(el)) return true;
    return false;
  }

  function _matchesOrPairedLoose(el, urlObj) {
    if (!el || !urlObj) return false;
    if (_imgMatchesUrlLoose(el, urlObj)) return true;
    const paired = el.originalImageElement || el.translatedImageElement;
    return !!(paired && _imgMatchesUrlLoose(paired, urlObj));
  }

  function resolveContextImageTarget(srcUrl, fallbackDomImg = null) {
    let normTarget = "";
    let urlObj = null;
    try {
      if (srcUrl && !/^data:/i.test(srcUrl)) {
        urlObj = new URL(srcUrl, global.location.href);
        normTarget = urlObj.href;
      }
    } catch (_) {}

    const recent = getLastContextImage(15000);
    if (recent && _matchesOrPairedExact(recent, srcUrl, normTarget)) {
      return recent;
    }
    if (fallbackDomImg && fallbackDomImg.isConnected && _matchesOrPairedExact(fallbackDomImg, srcUrl, normTarget)) {
      return fallbackDomImg;
    }

    const shadowImgs = getComicLoomsBigImages();
    const imgs = shadowImgs.length
      ? [...shadowImgs, ...Array.from(document.querySelectorAll("img"))]
      : Array.from(document.querySelectorAll("img"));
    const isVisible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 20 && r.height > 20 && global.getComputedStyle(el).display !== "none";
    };

    if (srcUrl) {
      // Pass 1: 精确 URL 匹配（保留查询参数，兼容 /_next/image?url=... 和 /img.php?page=5）
      for (const img of imgs) {
        if (isVisible(img) && _imgMatchesUrlExact(img, srcUrl, normTarget)) return img;
      }
      for (const img of imgs) {
        if (_imgMatchesUrlExact(img, srcUrl, normTarget)) return img;
      }
      // Pass 2: 同源同路径宽松匹配（优先右键元素，其次页面可见图）
      if (urlObj) {
        if (recent && _matchesOrPairedLoose(recent, urlObj)) return recent;
        if (fallbackDomImg && fallbackDomImg.isConnected && _matchesOrPairedLoose(fallbackDomImg, urlObj)) {
          return fallbackDomImg;
        }
        for (const img of imgs) {
          if (isVisible(img) && _imgMatchesUrlLoose(img, urlObj)) return img;
        }
        for (const img of imgs) {
          if (_imgMatchesUrlLoose(img, urlObj)) return img;
        }
      }
      // Pass 3: srcset / bak_srcset 匹配
      for (const el of document.querySelectorAll("[srcset], [bak_srcset]")) {
        const ss = (el.getAttribute("srcset") || "") + " " + (el.getAttribute("bak_srcset") || "");
        if (ss.includes(srcUrl) || (normTarget && ss.includes(normTarget))) {
          if (el instanceof HTMLSourceElement) return el.parentElement?.querySelector("img") || null;
          if (el instanceof HTMLImageElement) return el;
          if (el instanceof HTMLPictureElement) return el.querySelector("img") || null;
        }
      }
      // Pass 4: 已译图片兜底（>15s 超时或超长 data:/blob: URL 截断时，按最后右键坐标或 srcUrl 前缀定位）
      const sr = getComicLoomsShadowRoot();
      const translatedImgs = [
        ...(sr ? Array.from(sr.querySelectorAll('img[data-byok-translated="1"]')) : []),
        ...Array.from(document.querySelectorAll('img[data-byok-translated="1"]')),
      ];
      if (translatedImgs.length) {
        if (lastContextX >= 0 && lastContextY >= 0) {
          for (const img of translatedImgs) {
            const r = img.getBoundingClientRect();
            if (
              r.width > 0 &&
              r.height > 0 &&
              lastContextX >= r.left &&
              lastContextX <= r.right &&
              lastContextY >= r.top &&
              lastContextY <= r.bottom
            ) {
              return img;
            }
          }
        }
        const prefixLen = Math.min(srcUrl.length, 256);
        if (prefixLen >= 16) {
          const prefix = srcUrl.slice(0, prefixLen);
          for (const img of translatedImgs) {
            const cur = img.currentSrc || img.src || "";
            if (cur && (cur.startsWith(prefix) || srcUrl.startsWith(cur.slice(0, prefixLen)))) {
              return img;
            }
          }
        }
        if (
          /^(?:data:|blob:)/i.test(srcUrl) &&
          lastContextImg &&
          lastContextImg.isConnected &&
          lastContextImg.dataset?.byokTranslated === "1"
        ) {
          return lastContextImg;
        }
      }
      return null;
    }

    if (recent) return recent;
    if (fallbackDomImg && fallbackDomImg.isConnected) return fallbackDomImg;
    if (lastContextX >= 0 && lastContextY >= 0) {
      const sr = getComicLoomsShadowRoot();
      const translatedAll = [
        ...(sr ? Array.from(sr.querySelectorAll('img[data-byok-translated="1"]')) : []),
        ...Array.from(document.querySelectorAll('img[data-byok-translated="1"]')),
      ];
      for (const img of translatedAll) {
        const r = img.getBoundingClientRect();
        if (
          r.width > 0 &&
          r.height > 0 &&
          lastContextX >= r.left &&
          lastContextX <= r.right &&
          lastContextY >= r.top &&
          lastContextY <= r.bottom
        ) {
          return img;
        }
      }
    }
    return null;
  }

  /**
   * 挂载视口实时跟随的 fixed 加载层，避免超长图/嵌套滚动容器/overflow:hidden 导致加载条不可见。
   */
  function mountFixedImageSpinner(imgEl, spinnerEl, boxW = 120, boxH = 80) {
    const root = document.documentElement || document.body;
    if (!root || !imgEl || !spinnerEl) return false;
    spinnerEl.style.setProperty("position", "fixed", "important");
    spinnerEl.style.setProperty("z-index", "2147483647", "important");
    spinnerEl.style.setProperty("pointer-events", "none", "important");
    spinnerEl.style.setProperty("display", "flex", "important");
    spinnerEl.style.setProperty("flex-direction", "column", "important");
    spinnerEl.style.setProperty("align-items", "center", "important");
    spinnerEl.style.setProperty("justify-content", "center", "important");
    spinnerEl.style.setProperty("background-color", "rgba(0, 0, 0, 0.68)", "important");
    spinnerEl.style.setProperty("color", "#ffffff", "important");
    spinnerEl.style.setProperty("border-radius", "16px", "important");
    spinnerEl.style.setProperty("padding", "10px 14px", "important");
    spinnerEl.style.setProperty("min-width", `${boxW}px`, "important");
    spinnerEl.style.setProperty("min-height", `${boxH}px`, "important");
    spinnerEl.style.setProperty("box-sizing", "border-box", "important");
    spinnerEl.style.setProperty("box-shadow", "0 6px 20px rgba(0,0,0,0.32)", "important");
    spinnerEl.style.transform = "none";

    let rafId = 0;
    let cleaned = false;
    let resizeObs = null;
    let isShown = false;
    let cachedSw = boxW;
    let cachedSh = boxH;
    let hasMeasured = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        global.removeEventListener("scroll", onScrollOrResize, { capture: true });
        global.removeEventListener("resize", onScrollOrResize);
        imgEl.removeEventListener?.("load", onScrollOrResize);
        if (resizeObs) {
          resizeObs.disconnect();
          resizeObs = null;
        }
        if (rafId) global.cancelAnimationFrame(rafId);
        rafId = 0;
      } catch (_) {}
    };

    const updatePos = () => {
      if (!spinnerEl.isConnected) {
        cleanup();
        return;
      }
      if (!imgEl.isConnected) {
        if (isShown) {
          spinnerEl.style.setProperty("display", "none", "important");
          isShown = false;
        }
        return;
      }
      const g = imgEl.getBoundingClientRect();
      const vw = global.innerWidth || 1280;
      const vh = global.innerHeight || 800;
      const visOverlapH = Math.min(g.bottom, vh) - Math.max(g.top, 0);
      const visOverlapW = Math.min(g.right, vw) - Math.max(g.left, 0);
      if (g.width < 80 || g.height < 80 || visOverlapH < 80 || visOverlapW < 60) {
        if (isShown) {
          spinnerEl.style.setProperty("display", "none", "important");
          isShown = false;
        } else {
          spinnerEl.style.setProperty("display", "none", "important");
        }
        return;
      }
      // Measure once BEFORE style writes when already laid out, avoiding synchronous layout thrashing after display:flex
      if (isShown && !hasMeasured) {
        const mw = spinnerEl.offsetWidth;
        const mh = spinnerEl.offsetHeight;
        if (mw > 0) cachedSw = mw;
        if (mh > 0) cachedSh = mh;
        hasMeasured = true;
      }
      if (!isShown) {
        spinnerEl.style.setProperty("display", "flex", "important");
        spinnerEl.style.opacity = "1";
        isShown = true;
      }
      const visLeft = Math.max(g.left, 12);
      const visRight = Math.min(g.right, vw - 12);
      const visTop = Math.max(g.top, 16);
      const visBot = Math.min(g.bottom, vh - 16);
      const cx = visRight > visLeft + 40 ? (visLeft + visRight) / 2 : g.left + g.width / 2;
      const cy = visBot > visTop + 40 ? (visTop + visBot) / 2 : g.top + g.height / 2;
      const sw = cachedSw;
      const sh = cachedSh;
      const left = Math.max(8, Math.min(vw - sw - 8, Math.round(cx - sw / 2)));
      const top = Math.max(8, Math.min(vh - sh - 8, Math.round(cy - sh / 2)));
      spinnerEl.style.setProperty("left", `${left}px`, "important");
      spinnerEl.style.setProperty("top", `${top}px`, "important");
    };

    function onScrollOrResize() {
      if (!spinnerEl.isConnected) {
        cleanup();
        return;
      }
      if (rafId) return;
      rafId = global.requestAnimationFrame(() => {
        rafId = 0;
        updatePos();
      });
    }

    root.appendChild(spinnerEl);
    updatePos();

    global.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
    global.addEventListener("resize", onScrollOrResize, { passive: true });
    try {
      imgEl.addEventListener?.("load", onScrollOrResize, { passive: true });
      if (typeof global.ResizeObserver === "function") {
        resizeObs = new global.ResizeObserver(onScrollOrResize);
        resizeObs.observe(imgEl);
      }
    } catch (_) {}

    const origRemove = spinnerEl.remove.bind(spinnerEl);
    spinnerEl.remove = function () {
      cleanup();
      return origRemove();
    };
    return true;
  }

  const LAZY_SRC_ATTRS = [
    "data-original",
    "data-src",
    "data-lazy-src",
    "data-echo",
    "data-url",
    "data-img",
    "data-image",
    "data-actualsrc",
    "data-cfsrc",
  ];

  function getLazyImageSrc(imgEl, invalidRegexFn = null) {
    if (!imgEl || typeof imgEl.getAttribute !== "function") {
      return { src: "", fromLazyAttr: false, attrName: null, rawAttrVal: "" };
    }
    const pageHref = global.location?.href || "";
    const isValid = (url) => {
      if (!url || url === pageHref || isPlaceholderImageSrc(url)) return false;
      if (/^data:image\//i.test(url) && url.length < 512) return false;
      if (invalidRegexFn && invalidRegexFn(url)) return false;
      return true;
    };
    const rawSrcAttr = (imgEl.getAttribute("src") || "").trim();
    const cur = imgEl.currentSrc || imgEl.src || "";
    const tinyLoadedPlaceholder =
      !!imgEl.complete &&
      imgEl.naturalWidth > 0 &&
      (imgEl.naturalWidth < 120 || imgEl.naturalHeight < 120);
    if (rawSrcAttr && rawSrcAttr !== "#" && !tinyLoadedPlaceholder && isValid(cur)) {
      return { src: cur, fromLazyAttr: false, attrName: null, rawAttrVal: "" };
    }
    for (const attr of LAZY_SRC_ATTRS) {
      const raw = (imgEl.getAttribute(attr) || "").trim();
      if (!raw || raw === "#" || /^(?:data|javascript):/i.test(raw)) continue;
      let abs = raw;
      try {
        abs = new URL(raw, pageHref || "https://localhost/").href;
      } catch (_) {}
      if (isValid(abs)) {
        return { src: abs, fromLazyAttr: true, attrName: attr, rawAttrVal: raw };
      }
    }
    if (rawSrcAttr && rawSrcAttr !== "#" && isValid(cur)) {
      return { src: cur, fromLazyAttr: false, attrName: null, rawAttrVal: "" };
    }
    return { src: "", fromLazyAttr: false, attrName: null, rawAttrVal: "" };
  }

  function resolvePreloadRootMargin(rawVal) {
    const raw = rawVal === undefined || rawVal === null || rawVal === "" ? "all" : rawVal;
    const s = String(raw).trim().toLowerCase();
    if (s === "all" || s === "full" || s === "0") return "";
    const n = Number(s);
    if (Number.isFinite(n) && n >= 1 && n <= 100) {
      return `0px 0px ${Math.round(n * 100)}% 0px`;
    }
    return "";
  }

  function resolveMangaConcurrency(rawVal) {
    const n = Number(rawVal);
    if (!Number.isFinite(n) || n < 1) return 10;
    return Math.max(1, Math.min(20, Math.round(n)));
  }

  let activeMangaSlots = 0;
  let queuedMangaWaiters = [];

  function _getViewportPriorityBucket(ele) {
    if (!ele || !ele.isConnected || typeof ele.getBoundingClientRect !== "function") return 2;
    try {
      const r = ele.getBoundingClientRect();
      if (r.width < 10 && r.height < 10) return 2;
      const vh = global.innerHeight || 800;
      // 0 = 当前视口可见；1 = 视口下方 2 屏内；2 = 其他页面按原阅读顺序排队
      if (r.bottom > 0 && r.top < vh) return 0;
      if (r.top >= vh && r.top < vh * 3) return 1;
    } catch (_) {}
    return 2;
  }

  function _getSlotWeight(ele) {
    if (!ele) return 1;
    try {
      const nw = ele.naturalWidth || 0;
      const nh = ele.naturalHeight || 0;
      if (nw > 0 && nh > 0) {
        if (nh >= 3500 && nh > nw * 2.5) return 4;
        if (nh >= 2200 && nh > nw * 2.5) return 3;
        return 1;
      }
      const attrW = Number(ele.getAttribute?.("width")) || 0;
      const attrH = Number(ele.getAttribute?.("height")) || 0;
      if (attrW > 0 && attrH > 0) {
        if (attrH >= 3500 && attrH > attrW * 2.5) return 4;
        if (attrH > attrW * 2.5) return 3;
        return 1;
      }
      const rect = typeof ele.getBoundingClientRect === "function" ? ele.getBoundingClientRect() : null;
      const rw = (rect && rect.width) || ele.clientWidth || 0;
      const rh = (rect && rect.height) || ele.clientHeight || 0;
      if (rw > 0 && rh > 0) {
        if (rh > rw * 2.5 && rh >= 1200) return 4;
        if (rh > rw * 2.2 && rh >= 800) return 3;
        return 1;
      }
      const parent = ele.parentElement;
      if (parent && typeof parent.getBoundingClientRect === "function") {
        const pr = parent.getBoundingClientRect();
        if (pr.width > 0 && pr.height > 0 && pr.height > pr.width * 2.5 && pr.height >= 1000) {
          return 4;
        }
      }
      // Unloaded lazy image with unknown dimensions: use conservative weight 2 instead of bypassing throttling blindly
      if (typeof HTMLImageElement !== "undefined" && ele instanceof HTMLImageElement && (!ele.complete || nw === 0)) {
        return 2;
      }
    } catch (_) {}
    return 1;
  }

  function _drainMangaQueue() {
    if (!queuedMangaWaiters.length) return;
    if (
      !queuedMangaWaiters.some(
        (w) => activeMangaSlots === 0 || activeMangaSlots + w.weight <= (w.isPriority ? Math.max(w.limit, 24) : w.limit)
      )
    ) {
      return;
    }
    for (const w of queuedMangaWaiters) {
      w._vpBucket = w.isPriority ? -1 : _getViewportPriorityBucket(w.ele);
    }
    queuedMangaWaiters.sort((a, b) => {
      if (a.isPriority !== b.isPriority) return a.isPriority ? -1 : 1;
      if (a._vpBucket !== b._vpBucket) return a._vpBucket - b._vpBucket;
      if (a.order !== b.order) return a.order - b.order;
      return a.seq - b.seq;
    });
    while (queuedMangaWaiters.length) {
      const next = queuedMangaWaiters[0];
      const limit = next.isPriority ? Math.max(next.limit, 24) : next.limit;
      if (activeMangaSlots > 0 && activeMangaSlots + next.weight > limit) break;
      queuedMangaWaiters.shift();
      const wt = next.weight;
      activeMangaSlots += wt;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        activeMangaSlots = Math.max(0, activeMangaSlots - wt);
        _drainMangaQueue();
      };
      next.resolve(release);
    }
  }

  let waiterSeq = 0;

  function acquireMangaSlot(order = 999999, maxConcurrency = 10, isPriority = false, ele = null) {
    const limit = resolveMangaConcurrency(maxConcurrency);
    const ord = typeof order === "number" && order >= 0 ? order : 999999;
    const weight = isPriority ? 1 : _getSlotWeight(ele);
    return new Promise((resolve) => {
      queuedMangaWaiters.push({
        order: ord,
        limit,
        weight,
        isPriority: !!isPriority,
        ele: ele || null,
        _vpBucket: 2,
        seq: ++waiterSeq,
        resolve,
      });
      _drainMangaQueue();
    });
  }

  function cancelQueuedMangaSlots() {
    if (!queuedMangaWaiters.length) return;
    const kept = [];
    for (const w of queuedMangaWaiters) {
      if (w.isPriority) {
        kept.push(w);
      } else {
        w.resolve(null);
      }
    }
    queuedMangaWaiters = kept;
  }

  global.BYOKMangaPageHelper = {
    LAZY_SRC_ATTRS,
    isPlaceholderImageSrc,
    getComicLoomsShadowRoot,
    isComicLoomsOpen,
    isComicLoomsBigViewerOpen,
    getComicLoomsBigImages,
    isSmartTarget,
    isBadMangaAncestor,
    isMultiColCoverGrid,
    discoverMangaImagesSmart,
    isAutoDetectedMangaPage,
    matchCustomSitePattern,
    getCustomMangaSiteDecision,
    isEffectiveMangaSite,
    getLastContextImage,
    isImageTranslated,
    resolveContextImageTarget,
    mountFixedImageSpinner,
    getLazyImageSrc,
    resolvePreloadRootMargin,
    resolveMangaConcurrency,
    acquireMangaSlot,
    cancelQueuedMangaSlots,
  };
})(globalThis);
