import { render } from "preact";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "preact/hooks";

import { setUiLocaleOverride } from "../ui/shared/i18n";
import { applyUiTheme, type UiTheme } from "../ui/shared/theme";
import { useConfig } from "../ui/shared/use-config";
import "../ui/shared/styles.css";

import { currentStudioLocale, studioT } from "./i18n";
import {
  extractFilesFromDataTransfer,
  loadStudioBookFromFiles,
  type StudioBook,
  type StudioInputFile,
  type StudioPageDescriptor,
} from "./loader";
import {
  cloneEditableBoxes,
  createInitialPageState,
  downloadStudioBook,
  rerenderPageWithBubbles,
  runBatchPageTranslation,
  updateBubbleInList,
  type BubbleDirection,
  type StudioExportFormat,
  type StudioPageState,
} from "./renderer-bridge";
import "./studio.css";

type SidebarFilter = "all" | "translated" | "failed";
type ViewMode = "translated" | "original";

interface BannerNotice {
  kind: "info" | "success" | "error";
  text: string;
}

export const STUDIO_MOBILE_BREAKPOINT_PX = 960;

/**
 * Archive & PDF file filter with ZERO image extensions or image MIME types so
 * Chromium Android's SelectFileDialog opens DocumentsUI directly without attaching
 * ACTION_IMAGE_CAPTURE / forcing a Camera permission prompt.
 */
export const STUDIO_ARCHIVE_ACCEPT =
  ".zip,.cbz,.pdf,application/zip,application/x-cbz,application/pdf";

/**
 * Explicit image extensions aligned with loader.ts IMAGE_EXT_MIME (no `image/*` wildcard).
 */
export const STUDIO_IMAGE_ACCEPT =
  ".png,.jpg,.jpeg,.webp,.gif,.bmp,.avif";

export interface ViewportLike {
  innerWidth?: number;
  matchMedia?: (query: string) => { matches: boolean };
}

/**
 * Keep the Bubble Inspector open by default on desktop (>= 960px) and collapsed
 * on narrow/mobile viewports (< 960px) so the manga preview canvas is visible first.
 */
export function getInitialInspectorOpen(
  win: ViewportLike | undefined = typeof window !== "undefined"
    ? window
    : undefined,
): boolean {
  if (!win) return true;
  if (typeof win.matchMedia === "function") {
    try {
      const mql = win.matchMedia(
        `(max-width: ${STUDIO_MOBILE_BREAKPOINT_PX - 1}px)`,
      );
      if (mql && mql.matches) {
        return false;
      }
    } catch {
      // Fallback to innerWidth check below
    }
  }
  if (
    typeof win.innerWidth === "number" &&
    win.innerWidth > 0 &&
    win.innerWidth < STUDIO_MOBILE_BREAKPOINT_PX
  ) {
    return false;
  }
  return true;
}

export interface SinglePageNoticeInput {
  status: "translated" | "wordless" | "error";
  bypassCache: boolean;
  translatedCount?: number;
  error?: string;
}

export function formatSinglePageTranslateNotice(
  input: SinglePageNoticeInput,
  locale: ReturnType<typeof currentStudioLocale> = currentStudioLocale(),
): BannerNotice {
  if (input.status === "error") {
    return {
      kind: "error",
      text: studioT(
        input.bypassCache
          ? "singleForceRetranslateFailed"
          : "singleTranslateFailed",
        { message: input.error || "" },
        locale,
      ),
    };
  }
  if (input.status === "wordless") {
    return {
      kind: "info",
      text: studioT("singleTranslateWordless", {}, locale),
    };
  }
  return {
    kind: "success",
    text: studioT(
      input.bypassCache
        ? "singleForceRetranslateDone"
        : "singleTranslateDone",
      { count: input.translatedCount ?? 0 },
      locale,
    ),
  };
}

interface ThumbnailItemProps {
  book: StudioBook;
  page: StudioPageDescriptor;
  state: StudioPageState;
  active: boolean;
  locale: ReturnType<typeof currentStudioLocale>;
  onSelect: (index: number) => void;
}

function PageThumbnailItem({
  book,
  page,
  state,
  active,
  locale,
  onSelect,
}: ThumbnailItemProps): preact.JSX.Element {
  const itemRef = useRef<HTMLButtonElement>(null);
  const [thumbSrc, setThumbSrc] = useState<string>("");
  const [visible, setVisible] = useState(false);
  const retriedSrcRef = useRef<string>("");
  const mountedRef = useRef(true);
  const currentKeyRef = useRef(`${book.bookId}:${page.index}`);
  currentKeyRef.current = `${book.bookId}:${page.index}`;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setThumbSrc("");
    setVisible(false);
    retriedSrcRef.current = "";
  }, [book.bookId, page.index]);

  useEffect(() => {
    const el = itemRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "140px", threshold: 0.01 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [book.bookId, page.index]);

  useEffect(() => {
    if (!visible) return;
    if (state.translatedDataUrl) {
      setThumbSrc(state.translatedDataUrl);
      return;
    }
    let alive = true;
    void book
      .loadPageThumbnail(page.index)
      .then((url) => {
        if (alive) setThumbSrc(url);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [book, page.index, state.translatedDataUrl, visible]);

  useEffect(() => {
    if (active && itemRef.current?.scrollIntoView) {
      itemRef.current.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }, [active]);

  const statusLabel = (() => {
    switch (state.status) {
      case "translating":
        return studioT("statusTranslating", {}, locale);
      case "translated":
        return studioT(
          "statusTranslated",
          { count: state.translatedCount },
          locale,
        );
      case "wordless":
        return studioT("statusWordless", {}, locale);
      case "error":
        return studioT("statusError", {}, locale);
      default:
        return studioT("statusIdle", {}, locale);
    }
  })();

  return (
    <button
      ref={itemRef}
      type="button"
      class={`studio-thumb-card${active ? " studio-thumb-card-active" : ""}`}
      onClick={() => onSelect(page.index)}
      aria-current={active ? "page" : undefined}
    >
      <div class="studio-thumb-preview">
        {thumbSrc ? (
          <img
            src={thumbSrc}
            alt={page.name}
            loading="lazy"
            decoding="async"
            onError={() => {
              // Recover automatically if a cached Blob URL was evicted & revoked by LRU
              if (
                !thumbSrc ||
                thumbSrc === state.translatedDataUrl ||
                retriedSrcRef.current === thumbSrc
              ) {
                return;
              }
              retriedSrcRef.current = thumbSrc;
              const expectedKey = `${book.bookId}:${page.index}`;
              void book
                .loadPageThumbnail(page.index)
                .then((freshUrl) => {
                  if (
                    mountedRef.current &&
                    currentKeyRef.current === expectedKey &&
                    freshUrl
                  ) {
                    setThumbSrc(freshUrl);
                  }
                })
                .catch(() => undefined);
            }}
          />
        ) : (
          <span class="studio-thumb-placeholder">#{page.index + 1}</span>
        )}
      </div>
      <div class="studio-thumb-info">
        <div class="studio-thumb-name" title={page.path}>
          <span class="studio-thumb-page-num">#{page.index + 1}</span>
          {page.name}
        </div>
        <span class={`studio-status-tag studio-status-${state.status}`}>
          {statusLabel}
        </span>
      </div>
    </button>
  );
}

export function MangaStudioApp(): preact.JSX.Element {
  const { config } = useConfig();
  const [book, setBook] = useState<StudioBook | null>(null);
  const bookRef = useRef<StudioBook | null>(null);
  const [pageStates, setPageStates] = useState<Map<number, StudioPageState>>(
    () => new Map(),
  );
  const pageStatesRef = useRef(pageStates);
  pageStatesRef.current = pageStates;

  const [activeIndex, setActiveIndex] = useState(0);
  const activeIndexRef = useRef(0);
  activeIndexRef.current = activeIndex;
  const [activeOrigDataUrl, setActiveOrigDataUrl] = useState<string | null>(
    null,
  );
  const [loadingPage, setLoadingPage] = useState(false);
  const [loadingBook, setLoadingBook] = useState(false);
  const [viewMode, setViewMode] = useState<ViewMode>("translated");
  const [altPeeking, setAltPeeking] = useState(false);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [naturalSize, setNaturalSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const [filter, setFilter] = useState<SidebarFilter>("all");
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(() =>
    getInitialInspectorOpen(),
  );
  const [highlightedBubbleId, setHighlightedBubbleId] = useState<string | null>(
    null,
  );
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<BannerNotice | null>(null);

  const [batchRunning, setBatchRunning] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{
    done: number;
    total: number;
  }>({ done: 0, total: 0 });
  const batchAbortRef = useRef<AbortController | null>(null);
  const singlePageAbortsRef = useRef<Set<AbortController>>(new Set());

  const [rerendering, setRerendering] = useState(false);
  const [exporting, setExporting] = useState(false);
  const activeLoadSeqRef = useRef(0);
  const openBookSeqRef = useRef(0);

  const abortAllTranslations = useCallback(() => {
    batchAbortRef.current?.abort();
    batchAbortRef.current = null;
    for (const ctrl of singlePageAbortsRef.current) {
      ctrl.abort();
    }
    singlePageAbortsRef.current.clear();
  }, []);

  if (config) {
    setUiLocaleOverride(config.uiLanguage);
  }
  const locale = currentStudioLocale();
  const uiTheme = (config as { uiTheme?: UiTheme } | undefined)?.uiTheme;

  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.title = studioT("title", {}, locale);
      document.documentElement.lang = locale;
    }
  }, [locale]);

  useEffect(
    () => () => {
      abortAllTranslations();
      void bookRef.current?.dispose();
    },
    [abortAllTranslations],
  );

  const updatePageState = useCallback(
    (index: number, updater: (prev: StudioPageState) => StudioPageState) => {
      setPageStates((current) => {
        const next = new Map(current);
        const prev = next.get(index) ?? createInitialPageState();
        next.set(index, updater(prev));
        return next;
      });
    },
    [],
  );

  const openBookInputs = useCallback(
    async (inputs: FileList | readonly (File | StudioInputFile)[]) => {
      const seq = ++openBookSeqRef.current;
      setLoadingBook(true);
      setNotice({ kind: "info", text: studioT("loadingBook", {}, locale) });
      abortAllTranslations();
      setBatchRunning(false);

      try {
        const nextBook = await loadStudioBookFromFiles(inputs);
        if (seq !== openBookSeqRef.current) {
          void nextBook.dispose();
          return;
        }
        const prevBook = bookRef.current;
        bookRef.current = nextBook;
        if (prevBook) {
          void prevBook.dispose();
        }
        setBook(nextBook);
        setPageStates(new Map());
        setActiveIndex(0);
        setActiveOrigDataUrl(null);
        setNaturalSize(null);
        setViewMode("translated");
        setZoom("fit");
        setFilter("all");
        setHighlightedBubbleId(null);
        setNotice(null);
      } catch (err) {
        if (seq !== openBookSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err);
        setNotice({
          kind: "error",
          text: studioT("loadFailed", { message: msg }, locale),
        });
      } finally {
        if (seq === openBookSeqRef.current) {
          setLoadingBook(false);
        }
      }
    },
    [abortAllTranslations, locale],
  );

  // Lazily load original image whenever active book or page changes
  useEffect(() => {
    setActiveOrigDataUrl(null);
    setNaturalSize(null);
    setHighlightedBubbleId(null);
    if (!book) {
      setLoadingPage(false);
      return;
    }
    const seq = ++activeLoadSeqRef.current;
    const targetBookId = book.bookId;
    setLoadingPage(true);

    void book
      .loadPageDataUrl(activeIndex)
      .then((dataUrl) => {
        if (
          seq !== activeLoadSeqRef.current ||
          bookRef.current?.bookId !== targetBookId
        ) {
          return;
        }
        setActiveOrigDataUrl(dataUrl);
        setLoadingPage(false);
      })
      .catch((err) => {
        if (
          seq !== activeLoadSeqRef.current ||
          bookRef.current?.bookId !== targetBookId
        ) {
          return;
        }
        setLoadingPage(false);
        setNotice({
          kind: "error",
          text: studioT(
            "loadFailed",
            { message: err instanceof Error ? err.message : String(err) },
            locale,
          ),
        });
      });
  }, [book, activeIndex, locale]);

  const activeState = useMemo(
    () => pageStates.get(activeIndex) ?? createInitialPageState(),
    [pageStates, activeIndex],
  );

  const summaryStats = useMemo(() => {
    const total = book?.pages.length ?? 0;
    let translated = 0;
    let wordless = 0;
    let failed = 0;
    for (const st of pageStates.values()) {
      if (st.status === "translated") translated += 1;
      else if (st.status === "wordless") wordless += 1;
      else if (st.status === "error") failed += 1;
    }
    return { total, translated, wordless, failed, done: translated + wordless };
  }, [book, pageStates]);

  const filteredPages = useMemo(() => {
    if (!book) return [];
    if (filter === "all") return book.pages;
    return book.pages.filter((page) => {
      const st = pageStates.get(page.index);
      if (filter === "translated") {
        return st?.status === "translated" || st?.status === "wordless";
      }
      if (filter === "failed") {
        return st?.status === "error";
      }
      return true;
    });
  }, [book, filter, pageStates]);

  const runTranslationIndices = useCallback(
    async (
      indices: number[],
      options: { bypassCache?: boolean; singlePage?: boolean } = {},
    ) => {
      const currentBook = bookRef.current;
      if (!currentBook || !indices.length) return;
      if (!options.singlePage && batchAbortRef.current) return;

      const targetBookId = currentBook.bookId;
      const controller = new AbortController();
      if (options.singlePage) {
        singlePageAbortsRef.current.add(controller);
      } else {
        batchAbortRef.current = controller;
        setBatchRunning(true);
        setBatchProgress({ done: 0, total: indices.length });
      }

      const configuredConcurrency = config?.manga?.concurrency ?? 3;
      const concurrency = options.singlePage
        ? 1
        : Math.max(1, Math.min(4, configuredConcurrency || 3));
      let singlePageOutcome: SinglePageNoticeInput | null = null;

      try {
        const result = await runBatchPageTranslation({
          book: currentBook,
          pageIndices: indices,
          concurrency,
          bypassCache: Boolean(options.bypassCache),
          signal: controller.signal,
          onPageStart: (idx) => {
            if (
              controller.signal.aborted ||
              bookRef.current?.bookId !== targetBookId
            ) {
              return;
            }
            updatePageState(idx, (prev) => ({
              ...prev,
              status: "translating",
              error: undefined,
            }));
          },
          onPageDone: (idx, outcome) => {
            if (
              controller.signal.aborted ||
              bookRef.current?.bookId !== targetBookId
            ) {
              return;
            }
            if (options.singlePage) {
              singlePageOutcome = {
                status: outcome.status,
                bypassCache: Boolean(options.bypassCache),
                translatedCount: outcome.translatedCount,
              };
            }
            updatePageState(idx, () => ({
              status: outcome.status,
              translatedDataUrl: outcome.dataUrl,
              translatedCount: outcome.translatedCount,
              editableBoxes: cloneEditableBoxes(outcome.editableBoxes),
              initialEditableBoxes: cloneEditableBoxes(outcome.editableBoxes),
              dirty: false,
              error: undefined,
            }));
          },
          onPageError: (idx, error) => {
            if (
              controller.signal.aborted ||
              bookRef.current?.bookId !== targetBookId
            ) {
              return;
            }
            if (options.singlePage) {
              singlePageOutcome = {
                status: "error",
                bypassCache: Boolean(options.bypassCache),
                error,
              };
            }
            updatePageState(idx, (prev) => ({
              ...prev,
              status: "error",
              error,
            }));
          },
          onProgress: (prog) => {
            if (
              controller.signal.aborted ||
              bookRef.current?.bookId !== targetBookId
            ) {
              return;
            }
            if (!options.singlePage && batchAbortRef.current === controller) {
              setBatchProgress({ done: prog.done, total: prog.total });
            }
          },
        });

        if (
          options.singlePage &&
          !controller.signal.aborted &&
          !result.cancelled &&
          bookRef.current?.bookId === targetBookId &&
          singlePageOutcome
        ) {
          setNotice(formatSinglePageTranslateNotice(singlePageOutcome, locale));
        } else if (
          !options.singlePage &&
          bookRef.current?.bookId === targetBookId &&
          batchAbortRef.current === controller
        ) {
          if (result.cancelled) {
            setNotice({
              kind: "info",
              text: studioT("cancelNotice", {}, locale),
            });
          } else if (result.failed > 0) {
            setNotice({
              kind: "error",
              text: studioT(
                "batchCompleteWithErrors",
                {
                  translated: result.translated,
                  wordless: result.wordless,
                  failed: result.failed,
                },
                locale,
              ),
            });
          } else {
            setNotice({
              kind: "success",
              text: studioT(
                "batchCompleteNotice",
                {
                  translated: result.translated,
                  wordless: result.wordless,
                },
                locale,
              ),
            });
          }
        }
      } finally {
        if (options.singlePage) {
          singlePageAbortsRef.current.delete(controller);
        } else if (batchAbortRef.current === controller) {
          batchAbortRef.current = null;
          setBatchRunning(false);
        }
      }
    },
    [config?.manga?.concurrency, locale, updatePageState],
  );

  const handleTranslateAll = useCallback(() => {
    if (!book) return;
    const pendingIndices = book.pages
      .map((p) => p.index)
      .filter((idx) => {
        const st = pageStatesRef.current.get(idx);
        return !st || st.status === "idle" || st.status === "error";
      });
    if (!pendingIndices.length) {
      setNotice({
        kind: "info",
        text: studioT("noPagesToTranslate", {}, locale),
      });
      return;
    }
    setNotice(null);
    void runTranslationIndices(pendingIndices, { bypassCache: false });
  }, [book, locale, runTranslationIndices]);

  const handleRetryFailed = useCallback(() => {
    if (!book) return;
    const failedIndices = book.pages
      .map((p) => p.index)
      .filter((idx) => pageStatesRef.current.get(idx)?.status === "error");
    if (!failedIndices.length) return;
    setNotice(null);
    void runTranslationIndices(failedIndices, { bypassCache: true });
  }, [book, runTranslationIndices]);

  const handleCancelBatch = useCallback(() => {
    const activeBatch = batchAbortRef.current;
    batchAbortRef.current = null;
    activeBatch?.abort();
    setBatchRunning(false);
    // Reset any still-translating entries back to idle or previous translated state
    setPageStates((current) => {
      const next = new Map(current);
      for (const [idx, st] of next.entries()) {
        if (st.status === "translating") {
          next.set(idx, {
            ...st,
            status: st.translatedDataUrl ? "translated" : "idle",
          });
        }
      }
      return next;
    });
    setNotice({ kind: "info", text: studioT("cancelNotice", {}, locale) });
  }, [locale]);

  const handleSinglePageTranslate = useCallback(
    (bypassCache: boolean) => {
      if (!book) return;
      setNotice(null);
      setViewMode("translated");
      void runTranslationIndices([activeIndex], {
        bypassCache,
        singlePage: true,
      });
    },
    [activeIndex, book, runTranslationIndices],
  );

  const handleBubblePatch = useCallback(
    (
      bubbleId: string,
      patch: { text?: string; direction?: BubbleDirection; fontScale?: number },
    ) => {
      updatePageState(activeIndex, (prev) => ({
        ...prev,
        editableBoxes: updateBubbleInList(prev.editableBoxes, bubbleId, patch),
        dirty: true,
      }));
    },
    [activeIndex, updatePageState],
  );

  const handleResetBubbles = useCallback(() => {
    updatePageState(activeIndex, (prev) => ({
      ...prev,
      editableBoxes: cloneEditableBoxes(prev.initialEditableBoxes),
      dirty: true,
    }));
  }, [activeIndex, updatePageState]);

  const handleLocalRerender = useCallback(async () => {
    const targetBook = bookRef.current;
    const targetIndex = activeIndex;
    if (!targetBook || rerendering) return;
    const state = pageStatesRef.current.get(targetIndex);
    if (!state || !state.editableBoxes.length) return;
    const targetBookId = targetBook.bookId;
    const boxesSnapshot = cloneEditableBoxes(state.editableBoxes);

    setRerendering(true);
    try {
      // Always fetch the exact original image for targetIndex to prevent cross-page mashups
      const origDataUrl = await targetBook.loadPageDataUrl(targetIndex);
      if (bookRef.current?.bookId !== targetBookId) return;

      const result = await rerenderPageWithBubbles(
        origDataUrl,
        boxesSnapshot,
        {
          dir: config?.manga?.direction ?? "vertical",
          fontFamily: config?.manga?.fontFamily ?? "default",
          customFont: config?.manga?.customFont ?? "",
          fontScale: config?.manga?.fontScale ?? 1.0,
        },
      );
      if (bookRef.current?.bookId !== targetBookId) return;

      updatePageState(targetIndex, (prev) => ({
        ...prev,
        status: "translated",
        translatedDataUrl: result.dataUrl,
        translatedCount: result.renderedCount,
        dirty: false,
      }));
      if (activeIndexRef.current === targetIndex) {
        setViewMode("translated");
      }
      setNotice({
        kind: "success",
        text: studioT("rerenderDone", { ms: result.elapsedMs }, locale),
      });
    } catch (err) {
      if (bookRef.current?.bookId !== targetBookId) return;
      const msg = err instanceof Error ? err.message : String(err);
      setNotice({
        kind: "error",
        text: studioT("rerenderFailed", { message: msg }, locale),
      });
    } finally {
      setRerendering(false);
    }
  }, [
    activeIndex,
    config?.manga?.customFont,
    config?.manga?.direction,
    config?.manga?.fontFamily,
    config?.manga?.fontScale,
    locale,
    rerendering,
    updatePageState,
  ]);

  const handleExport = useCallback(
    async (format: StudioExportFormat) => {
      const targetBook = bookRef.current;
      if (!targetBook || exporting) return;
      const targetBookId = targetBook.bookId;
      const initialTotal =
        format === "pdf"
          ? targetBook.pages.length * 2
          : targetBook.pages.length;
      setExporting(true);
      setNotice({
        kind: "info",
        text: studioT("exporting", { done: 0, total: initialTotal }, locale),
      });
      try {
        const result = await downloadStudioBook(
          targetBook,
          pageStatesRef.current,
          format,
          {
            onProgress: (done, total) => {
              if (bookRef.current?.bookId !== targetBookId) return;
              setNotice({
                kind: "info",
                text: studioT("exporting", { done, total }, locale),
              });
            },
          },
        );
        if (bookRef.current?.bookId !== targetBookId) return;
        setNotice({
          kind: "success",
          text: studioT(
            "exportSuccess",
            {
              filename: result.filename,
              pages: result.pageCount,
              translated: result.translatedPageCount,
            },
            locale,
          ),
        });
      } catch (err) {
        if (bookRef.current?.bookId !== targetBookId) return;
        const msg = err instanceof Error ? err.message : String(err);
        setNotice({
          kind: "error",
          text: studioT("exportFailed", { message: msg }, locale),
        });
      } finally {
        setExporting(false);
      }
    },
    [exporting, locale],
  );

  // Keyboard navigation & Alt-key original peek
  useEffect(() => {
    if (!book) return;
    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target.isContentEditable
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (e.key === "Alt" && !e.repeat) {
        setAltPeeking(true);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((idx) => Math.max(0, idx - 1));
      } else if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((idx) => Math.min(book.pages.length - 1, idx + 1));
      } else if (e.key === "o" || e.key === "O") {
        e.preventDefault();
        setViewMode((mode) =>
          mode === "translated" ? "original" : "translated",
        );
      } else if (e.key === "+" || e.key === "=") {
        e.preventDefault();
        setZoom((z) => {
          const base = z === "fit" ? 1 : z;
          return Math.min(2.5, Math.round((base + 0.25) * 100) / 100);
        });
      } else if (e.key === "-") {
        e.preventDefault();
        setZoom((z) => {
          const base = z === "fit" ? 1 : z;
          return Math.max(0.5, Math.round((base - 0.25) * 100) / 100);
        });
      } else if (e.key === "0") {
        e.preventDefault();
        setZoom("fit");
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAltPeeking(false);
    };
    const onBlur = () => setAltPeeking(false);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [book]);

  const effectiveShowOriginal =
    altPeeking || viewMode === "original" || !activeState.translatedDataUrl;
  const displaySrc = effectiveShowOriginal
    ? activeOrigDataUrl
    : (activeState.translatedDataUrl ?? activeOrigDataUrl);

  const progressRatio = useMemo(() => {
    if (batchRunning && batchProgress.total > 0) {
      return Math.min(100, (batchProgress.done / batchProgress.total) * 100);
    }
    if (summaryStats.total > 0) {
      return Math.min(100, (summaryStats.done / summaryStats.total) * 100);
    }
    return 0;
  }, [batchProgress, batchRunning, summaryStats]);

  const progressLabel = useMemo(() => {
    if (batchRunning) {
      return studioT(
        "progressRunning",
        { done: batchProgress.done, total: batchProgress.total },
        locale,
      );
    }
    if (summaryStats.failed > 0) {
      return studioT(
        "progressWithErrors",
        {
          translated: summaryStats.done,
          total: summaryStats.total,
          failed: summaryStats.failed,
        },
        locale,
      );
    }
    return studioT(
      "progressSummary",
      { translated: summaryStats.done, total: summaryStats.total },
      locale,
    );
  }, [batchProgress, batchRunning, locale, summaryStats]);

  const highlightedBubble = useMemo(
    () =>
      highlightedBubbleId
        ? activeState.editableBoxes.find((b) => b.id === highlightedBubbleId)
        : undefined,
    [activeState.editableBoxes, highlightedBubbleId],
  );

  const folderInputExtra = {
    webkitdirectory: "",
    directory: "",
  } as Record<string, string>;

  return (
    <div
      class={`studio-shell${dragging ? " studio-shell-dragging" : ""}`}
      onDragEnter={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragOver={(e) => e.preventDefault()}
      onDragLeave={(e) => {
        const related = e.relatedTarget as Node | null;
        if (
          e.currentTarget === e.target ||
          (related && !e.currentTarget.contains(related))
        ) {
          setDragging(false);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void extractFilesFromDataTransfer(e.dataTransfer).then((files) => {
          if (files.length > 0) {
            void openBookInputs(files);
          } else {
            setNotice({
              kind: "error",
              text: studioT("noSupportedFiles", {}, locale),
            });
          }
        });
      }}
    >
      {/* Top Toolbar */}
      <header class="studio-toolbar">
        <div class="studio-toolbar-left">
          <div class="studio-brand">
            <img
              src="../../icons/icon-32.png"
              alt=""
              width="22"
              height="22"
              class="studio-brand-icon"
            />
            <h1>{studioT("shortTitle", {}, locale)}</h1>
          </div>

          <label
            class="studio-file-trigger studio-file-trigger-primary"
            htmlFor="studio-open-files"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
            </svg>
            <span>{studioT("openArchive", {}, locale)}</span>
            <input
              id="studio-open-files"
              class="studio-sr-input"
              type="file"
              multiple
              accept={STUDIO_ARCHIVE_ACCEPT}
              onChange={(e) => {
                const files = e.currentTarget.files;
                if (files && files.length > 0) void openBookInputs(files);
                e.currentTarget.value = "";
              }}
            />
          </label>

          <label class="studio-file-trigger" htmlFor="studio-open-images">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="m21 15-5-5L5 21" />
            </svg>
            <span>{studioT("openImages", {}, locale)}</span>
            <input
              id="studio-open-images"
              class="studio-sr-input"
              type="file"
              multiple
              accept={STUDIO_IMAGE_ACCEPT}
              onChange={(e) => {
                const files = e.currentTarget.files;
                if (files && files.length > 0) void openBookInputs(files);
                e.currentTarget.value = "";
              }}
            />
          </label>

          <label class="studio-file-trigger" htmlFor="studio-open-folder">
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
            </svg>
            <span>{studioT("openFolder", {}, locale)}</span>
            <input
              id="studio-open-folder"
              class="studio-sr-input"
              type="file"
              multiple
              {...folderInputExtra}
              onChange={(e) => {
                const files = e.currentTarget.files;
                if (files && files.length > 0) void openBookInputs(files);
                e.currentTarget.value = "";
              }}
            />
          </label>
        </div>

        <div class="studio-toolbar-center">
          {book && (
            <div class="studio-progress-pill" role="status">
              <div class="studio-progress-row">
                <span class="studio-book-title" title={book.title}>
                  {book.title}
                </span>
                <span class="studio-progress-meta">{progressLabel}</span>
              </div>
              <div class="studio-progress-track">
                <div
                  class="studio-progress-fill"
                  style={{ width: `${progressRatio}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div class="studio-toolbar-right">
          {batchRunning ? (
            <button
              type="button"
              class="ui-button ui-button-danger"
              onClick={handleCancelBatch}
            >
              {studioT("cancelTranslate", {}, locale)}
            </button>
          ) : (
            <button
              type="button"
              class="ui-button ui-button-primary"
              disabled={!book || loadingBook}
              onClick={handleTranslateAll}
            >
              {studioT("translateAll", {}, locale)}
            </button>
          )}

          {!batchRunning && summaryStats.failed > 0 && (
            <button
              type="button"
              class="ui-button ui-button-secondary"
              onClick={handleRetryFailed}
            >
              {studioT("retryFailed", { count: summaryStats.failed }, locale)}
            </button>
          )}

          <div class="studio-export-group" role="group">
            <button
              type="button"
              disabled={!book || exporting}
              onClick={() => void handleExport("pdf")}
              title={studioT("exportPdf", {}, locale)}
            >
              PDF
            </button>
            <button
              type="button"
              disabled={!book || exporting}
              onClick={() => void handleExport("zip")}
              title={studioT("exportZip", {}, locale)}
            >
              ZIP
            </button>
            <button
              type="button"
              disabled={!book || exporting}
              onClick={() => void handleExport("cbz")}
              title={studioT("exportCbz", {}, locale)}
            >
              CBZ
            </button>
          </div>

          {book && (
            <button
              type="button"
              class="ui-button ui-button-secondary"
              aria-pressed={inspectorOpen}
              onClick={() => setInspectorOpen((open) => !open)}
              title={
                inspectorOpen
                  ? studioT("inspectorCollapse", {}, locale)
                  : studioT("inspectorExpand", {}, locale)
              }
            >
              {studioT("inspectorToggle", {}, locale)}
            </button>
          )}
        </div>
      </header>

      {/* Status Banner */}
      {notice && (
        <div
          class={`studio-banner studio-banner-${notice.kind}`}
          role={notice.kind === "error" ? "alert" : "status"}
        >
          <span>{notice.text}</span>
          <button
            type="button"
            class="studio-banner-close"
            aria-label={studioT("dismiss", {}, locale)}
            onClick={() => setNotice(null)}
          >
            ×
          </button>
        </div>
      )}

      {/* Main Content */}
      {!book ? (
        <main class="studio-empty">
          <section
            class={`studio-drop-card${dragging ? " studio-drop-card-active" : ""}`}
          >
            <div class="studio-drop-icon" aria-hidden="true">
              <svg
                width="26"
                height="26"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="m21 15-5-5L5 21" />
              </svg>
            </div>
            <h2>
              {dragging
                ? studioT("dropActive", {}, locale)
                : studioT("dropTitle", {}, locale)}
            </h2>
            <p class="studio-drop-subtitle">
              {studioT("dropSubtitle", {}, locale)}
            </p>
            <div class="studio-format-badges">
              <span class="studio-format-badge">.ZIP</span>
              <span class="studio-format-badge">.CBZ</span>
              <span class="studio-format-badge">.PDF</span>
              <span class="studio-format-badge">PNG / JPG / WebP / AVIF</span>
            </div>
            <div class="studio-drop-actions">
              <label
                class="studio-drop-cta studio-drop-cta-primary"
                htmlFor="studio-drop-files"
              >
                <span>{studioT("chooseArchive", {}, locale)}</span>
                <input
                  id="studio-drop-files"
                  class="studio-sr-input"
                  type="file"
                  multiple
                  accept={STUDIO_ARCHIVE_ACCEPT}
                  onChange={(e) => {
                    const files = e.currentTarget.files;
                    if (files && files.length > 0) void openBookInputs(files);
                    e.currentTarget.value = "";
                  }}
                />
              </label>

              <label
                class="studio-drop-cta studio-drop-cta-secondary"
                htmlFor="studio-drop-images"
              >
                <span>{studioT("chooseImages", {}, locale)}</span>
                <input
                  id="studio-drop-images"
                  class="studio-sr-input"
                  type="file"
                  multiple
                  accept={STUDIO_IMAGE_ACCEPT}
                  onChange={(e) => {
                    const files = e.currentTarget.files;
                    if (files && files.length > 0) void openBookInputs(files);
                    e.currentTarget.value = "";
                  }}
                />
              </label>

              <label
                class="studio-drop-cta studio-drop-cta-secondary"
                htmlFor="studio-drop-folder"
              >
                <span>{studioT("chooseFolder", {}, locale)}</span>
                <input
                  id="studio-drop-folder"
                  class="studio-sr-input"
                  type="file"
                  multiple
                  {...folderInputExtra}
                  onChange={(e) => {
                    const files = e.currentTarget.files;
                    if (files && files.length > 0) void openBookInputs(files);
                    e.currentTarget.value = "";
                  }}
                />
              </label>
            </div>
            <div class="studio-feature-row">
              <span class="studio-feature-item">
                <span class="studio-feature-dot" />
                {studioT("featureLazyLoad", {}, locale)}
              </span>
              <span class="studio-feature-item">
                <span class="studio-feature-dot" />
                {studioT("featureZeroCost", {}, locale)}
              </span>
              <span class="studio-feature-item">
                <span class="studio-feature-dot" />
                {studioT("featureFullExport", {}, locale)}
              </span>
            </div>
          </section>
        </main>
      ) : (
        <div class="studio-workspace">
          {/* Left Pane: Page List */}
          <aside class="studio-sidebar">
            <div class="studio-sidebar-header">
              <div class="studio-sidebar-meta">
                <span class="studio-sidebar-count">
                  {studioT("pagesCount", { count: book.pages.length }, locale)}
                </span>
                <span class="studio-sidebar-format">
                  {book.sourceKind.toUpperCase()}
                </span>
              </div>
              <div class="studio-filter-row" role="group">
                {(["all", "translated", "failed"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    class="studio-filter-btn"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                  >
                    {f === "all"
                      ? studioT("filterAll", {}, locale)
                      : f === "translated"
                        ? studioT("filterTranslated", {}, locale)
                        : studioT("filterFailed", {}, locale)}
                  </button>
                ))}
              </div>
            </div>

            <div class="studio-thumb-list">
              {filteredPages.map((page) => (
                <PageThumbnailItem
                  key={page.id}
                  book={book}
                  page={page}
                  state={pageStates.get(page.index) ?? createInitialPageState()}
                  active={page.index === activeIndex}
                  locale={locale}
                  onSelect={setActiveIndex}
                />
              ))}
            </div>
          </aside>

          {/* Center Pane: Viewer Stage */}
          <main class="studio-stage">
            <div class="studio-stage-bar">
              <div class="studio-stage-group">
                <div class="studio-pill-group">
                  <button
                    type="button"
                    class="studio-pill-btn"
                    aria-label={studioT("prevPage", {}, locale)}
                    disabled={activeIndex <= 0}
                    onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  >
                    ‹
                  </button>
                  <span class="studio-pill-label">
                    {activeIndex + 1} / {book.pages.length}
                  </span>
                  <button
                    type="button"
                    class="studio-pill-btn"
                    aria-label={studioT("nextPage", {}, locale)}
                    disabled={activeIndex >= book.pages.length - 1}
                    onClick={() =>
                      setActiveIndex((i) =>
                        Math.min(book.pages.length - 1, i + 1),
                      )
                    }
                  >
                    ›
                  </button>
                </div>

                <div class="segmented" role="group">
                  <button
                    type="button"
                    aria-pressed={!effectiveShowOriginal}
                    disabled={!activeState.translatedDataUrl}
                    onClick={() => setViewMode("translated")}
                  >
                    {studioT("viewTranslated", {}, locale)}
                  </button>
                  <button
                    type="button"
                    aria-pressed={effectiveShowOriginal}
                    onClick={() => setViewMode("original")}
                  >
                    {studioT("viewOriginal", {}, locale)}
                  </button>
                </div>
              </div>

              <div class="studio-stage-group">
                <div class="studio-pill-group">
                  <button
                    type="button"
                    class="studio-pill-btn"
                    aria-label={studioT("zoomOut", {}, locale)}
                    onClick={() =>
                      setZoom((z) => {
                        const base = z === "fit" ? 1 : z;
                        return Math.max(
                          0.5,
                          Math.round((base - 0.25) * 100) / 100,
                        );
                      })
                    }
                  >
                    −
                  </button>
                  <button
                    type="button"
                    class="studio-pill-btn"
                    onClick={() => setZoom("fit")}
                    title={studioT("zoomFit", {}, locale)}
                  >
                    {zoom === "fit"
                      ? studioT("zoomFit", {}, locale)
                      : `${Math.round(zoom * 100)}%`}
                  </button>
                  <button
                    type="button"
                    class="studio-pill-btn"
                    aria-label={studioT("zoomIn", {}, locale)}
                    onClick={() =>
                      setZoom((z) => {
                        const base = z === "fit" ? 1 : z;
                        return Math.min(
                          2.5,
                          Math.round((base + 0.25) * 100) / 100,
                        );
                      })
                    }
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  class="ui-button ui-button-secondary"
                  disabled={activeState.status === "translating"}
                  onClick={() =>
                    handleSinglePageTranslate(
                      activeState.status !== "idle",
                    )
                  }
                >
                  {activeState.status === "translating"
                    ? studioT("retranslating", {}, locale)
                    : activeState.status === "idle"
                      ? studioT("translatePage", {}, locale)
                      : studioT("forceRetranslate", {}, locale)}
                </button>
              </div>
            </div>

            <div class="studio-canvas-scroll">
              {activeState.status === "error" && activeState.error && (
                <div class="studio-stage-error" role="alert">
                  <span>
                    {studioT("pageErrorPrefix", {}, locale)}
                    {activeState.error}
                  </span>
                  <button
                    type="button"
                    class="ui-button ui-button-danger"
                    onClick={() => handleSinglePageTranslate(true)}
                  >
                    {studioT("forceRetranslate", {}, locale)}
                  </button>
                </div>
              )}

              {loadingPage && !displaySrc ? (
                <div class="studio-stage-loading">
                  {studioT("pageRenderLoading", {}, locale)}
                </div>
              ) : displaySrc ? (
                <>
                  <div class="studio-page-frame">
                    <img
                      src={displaySrc}
                      alt={book.pages[activeIndex]?.name ?? ""}
                      class={`studio-page-img${
                        zoom === "fit"
                          ? inspectorOpen
                            ? " studio-page-img-fit"
                            : " studio-page-img-fit-wide"
                          : ""
                      }`}
                      style={
                        zoom === "fit" || !naturalSize?.w
                          ? undefined
                          : {
                              width: `${Math.round(naturalSize.w * zoom)}px`,
                              height: "auto",
                            }
                      }
                      onLoad={(e) => {
                        const img = e.currentTarget;
                        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                          setNaturalSize({
                            w: img.naturalWidth,
                            h: img.naturalHeight,
                          });
                        }
                      }}
                    />

                    {highlightedBubble &&
                      naturalSize &&
                      naturalSize.w > 0 &&
                      naturalSize.h > 0 && (
                        <div class="studio-bubble-overlay-layer">
                          <div
                            class="studio-bubble-highlight"
                            style={{
                              left: `${(highlightedBubble.x / naturalSize.w) * 100}%`,
                              top: `${(highlightedBubble.y / naturalSize.h) * 100}%`,
                              width: `${(highlightedBubble.w / naturalSize.w) * 100}%`,
                              height: `${(highlightedBubble.h / naturalSize.h) * 100}%`,
                            }}
                          >
                            <span class="studio-bubble-highlight-tag">
                              #
                              {activeState.editableBoxes.findIndex(
                                (b) => b.id === highlightedBubble.id,
                              ) + 1}
                            </span>
                          </div>
                        </div>
                      )}
                  </div>

                  {activeState.translatedDataUrl && (
                    <div class="studio-stage-footer-hint">
                      {studioT("altPeekHint", {}, locale)}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          </main>

          {/* Right Pane: Collapsible Bubble Inspector */}
          {inspectorOpen && (
            <aside class="studio-inspector">
              <div class="studio-inspector-header">
                <div class="studio-inspector-title-wrap">
                  <h2>{studioT("inspectorTitle", {}, locale)}</h2>
                  {activeState.editableBoxes.length > 0 && (
                    <span class="studio-count-badge">
                      {studioT(
                        "bubbleCount",
                        { count: activeState.editableBoxes.length },
                        locale,
                      )}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  class="ui-button ui-button-quiet"
                  aria-label={studioT("inspectorCollapse", {}, locale)}
                  onClick={() => setInspectorOpen(false)}
                >
                  ×
                </button>
              </div>

              {activeState.editableBoxes.length > 0 && (
                <div class="studio-inspector-actions">
                  <div class="studio-inspector-action-btns">
                    <button
                      type="button"
                      class="ui-button ui-button-primary"
                      disabled={rerendering}
                      onClick={() => void handleLocalRerender()}
                    >
                      {rerendering
                        ? studioT("rerendering", {}, locale)
                        : studioT("rerenderNow", {}, locale)}
                    </button>
                    <button
                      type="button"
                      class="ui-button ui-button-secondary"
                      disabled={rerendering}
                      onClick={handleResetBubbles}
                    >
                      {studioT("resetEdits", {}, locale)}
                    </button>
                  </div>
                  {activeState.dirty && (
                    <span class="studio-unsaved-tag">
                      {studioT("unsavedHint", {}, locale)}
                    </span>
                  )}
                </div>
              )}

              <div class="studio-inspector-body">
                {activeState.editableBoxes.length > 0 ? (
                  activeState.editableBoxes.map((bubble, idx) => (
                    <div
                      key={bubble.id}
                      class={`studio-bubble-card${
                        highlightedBubbleId === bubble.id
                          ? " studio-bubble-card-active"
                          : ""
                      }`}
                      onMouseEnter={() => setHighlightedBubbleId(bubble.id)}
                      onMouseLeave={() =>
                        setHighlightedBubbleId((cur) =>
                          cur === bubble.id ? null : cur,
                        )
                      }
                      onFocusIn={() => setHighlightedBubbleId(bubble.id)}
                    >
                      <div class="studio-bubble-card-head">
                        <span class="studio-bubble-num">
                          {studioT("bubbleIndex", { index: idx + 1 }, locale)}
                        </span>
                      </div>

                      {bubble.originalText && (
                        <div
                          class="studio-bubble-orig"
                          title={bubble.originalText}
                        >
                          {bubble.originalText}
                        </div>
                      )}

                      <textarea
                        class="studio-bubble-textarea"
                        aria-label={`${studioT("bubbleTranslation", {}, locale)} #${idx + 1}`}
                        value={bubble.text}
                        onInput={(e) =>
                          handleBubblePatch(bubble.id, {
                            text: e.currentTarget.value,
                          })
                        }
                      />

                      <div class="studio-bubble-controls">
                        <select
                          class="studio-bubble-dir"
                          aria-label={studioT("bubbleDirection", {}, locale)}
                          value={bubble.direction}
                          onChange={(e) =>
                            handleBubblePatch(bubble.id, {
                              direction: e.currentTarget
                                .value as BubbleDirection,
                            })
                          }
                        >
                          <option value="auto">
                            {studioT("bubbleDirAuto", {}, locale)}
                          </option>
                          <option value="vertical">
                            {studioT("bubbleDirVertical", {}, locale)}
                          </option>
                          <option value="horizontal">
                            {studioT("bubbleDirHorizontal", {}, locale)}
                          </option>
                        </select>

                        <label class="studio-scale-control">
                          <span>{studioT("bubbleFontScale", {}, locale)}</span>
                          <input
                            type="range"
                            min="0.75"
                            max="1.4"
                            step="0.05"
                            value={bubble.fontScale}
                            onInput={(e) =>
                              handleBubblePatch(bubble.id, {
                                fontScale: Number(e.currentTarget.value),
                              })
                            }
                          />
                          <span class="studio-scale-val">
                            {bubble.fontScale.toFixed(2)}×
                          </span>
                        </label>
                      </div>
                    </div>
                  ))
                ) : (
                  <div class="studio-inspector-empty">
                    {activeState.status === "wordless" ? (
                      <p>{studioT("bubbleWordlessPrompt", {}, locale)}</p>
                    ) : activeState.status === "translated" ? (
                      <>
                        <p>{studioT("bubbleNoDataPrompt", {}, locale)}</p>
                        <button
                          type="button"
                          class="ui-button ui-button-secondary"
                          onClick={() => handleSinglePageTranslate(true)}
                        >
                          {studioT("forceRetranslate", {}, locale)}
                        </button>
                      </>
                    ) : (
                      <>
                        <p>{studioT("bubbleEmptyPrompt", {}, locale)}</p>
                        <button
                          type="button"
                          class="ui-button ui-button-primary"
                          disabled={activeState.status === "translating"}
                          onClick={() => handleSinglePageTranslate(false)}
                        >
                          {studioT("translatePage", {}, locale)}
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            </aside>
          )}
        </div>
      )}

      {altPeeking && activeState.translatedDataUrl && (
        <div class="studio-alt-pill">
          {studioT("viewOriginal", {}, locale)}
        </div>
      )}
    </div>
  );
}

export function initMangaStudio(
  root = typeof document !== "undefined"
    ? document.getElementById("app")
    : null,
): void {
  if (root) render(<MangaStudioApp />, root);
}

initMangaStudio();
