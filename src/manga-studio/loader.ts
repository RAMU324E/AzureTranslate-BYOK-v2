import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
} from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

import {
  compareNaturalPath,
  extractZipEntryBytes,
  indexZipArchive,
  type ZipEntryRecord,
} from "../shared/zip";

if (GlobalWorkerOptions && !GlobalWorkerOptions.workerSrc) {
  GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

export type StudioSourceKind = "zip" | "cbz" | "pdf" | "images";

export interface StudioPageDescriptor {
  id: string;
  index: number;
  name: string;
  path: string;
  sourceKind: StudioSourceKind;
  sizeBytes?: number;
}

export interface StudioBook {
  bookId: string;
  title: string;
  sourceKind: StudioSourceKind;
  pages: readonly StudioPageDescriptor[];
  /** Lazily extract or rasterize the page's original image as a data URL. */
  loadPageDataUrl(index: number): Promise<string>;
  /** Lazily load a lightweight thumbnail URL (Blob URL or data URL) for sidebar display. */
  loadPageThumbnail(index: number): Promise<string>;
  /** Release cached PDF document, Blob URLs, and buffers. */
  dispose(): Promise<void> | void;
}

export interface StudioInputFile {
  file: File;
  relativePath?: string;
}

const IMAGE_EXT_MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  avif: "image/avif",
};

const MAX_CACHED_DATA_URLS = 24;
const MAX_CACHED_PDF_DATA_URLS = 16;
const MAX_CACHED_THUMBS = 256;

export const MAX_DROP_DEPTH = 16;
export const MAX_DROP_FILES = 2000;

export const PDF_TARGET_RENDER_WIDTH = 1500;
export const PDF_MAX_RENDER_DIM = 2200;
const PDF_THUMB_TARGET_WIDTH = 240;
const PDF_THUMB_MAX_DIM = 360;

/** Generate a short unique book id for local cache namespacing. */
function generateBookId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

/** Check whether a path belongs to macOS metadata or hidden dot-files/folders. */
export function isHiddenOrSystemPath(rawPath: string): boolean {
  const normalized = String(rawPath || "").replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  if (!segments.length) return true;
  for (const seg of segments) {
    if (seg.toUpperCase() === "__MACOSX") return true;
    if (seg.startsWith(".")) return true;
  }
  return false;
}

/** Extract lowercase file extension (without leading dot). */
export function getFileExtension(path: string): string {
  const clean = String(path || "").split(/[\\/]/).pop() ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot <= 0 || dot === clean.length - 1) return "";
  return clean.slice(dot + 1).toLowerCase();
}

/** Check whether a path is a supported manga image (and not hidden/__MACOSX). */
export function isSupportedMangaImagePath(rawPath: string): boolean {
  if (isHiddenOrSystemPath(rawPath)) return false;
  const ext = getFileExtension(rawPath);
  return ext in IMAGE_EXT_MIME;
}

export function mimeTypeForPath(rawPath: string, fallbackMime = ""): string {
  const ext = getFileExtension(rawPath);
  if (ext in IMAGE_EXT_MIME) return IMAGE_EXT_MIME[ext]!;
  if (fallbackMime && fallbackMime.startsWith("image/")) {
    return fallbackMime.split(";")[0]!.trim().toLowerCase();
  }
  return "image/jpeg";
}

export function isZipOrCbzFile(file: Pick<File, "name" | "type">): boolean {
  const ext = getFileExtension(file.name);
  if (ext === "zip" || ext === "cbz") return true;
  const type = (file.type || "").toLowerCase();
  return (
    type === "application/zip" ||
    type === "application/x-zip-compressed" ||
    type === "application/vnd.comicbook+zip"
  );
}

export function isPdfFile(file: Pick<File, "name" | "type">): boolean {
  const ext = getFileExtension(file.name);
  if (ext === "pdf") return true;
  return (file.type || "").toLowerCase() === "application/pdf";
}

/** Encode arbitrary bytes into a base64 data URL without overflowing call stacks. */
export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    let chunkStr = "";
    for (let j = 0; j < slice.length; j++) {
      chunkStr += String.fromCharCode(slice[j]!);
    }
    parts.push(chunkStr);
  }
  return `data:${mime};base64,${btoa(parts.join(""))}`;
}

/** Bounded LRU map with optional eviction hook (e.g. revoking Blob URLs). */
class LruCache<K, V> {
  private readonly map = new Map<K, V>();
  constructor(
    private readonly maxSize: number,
    private readonly onEvict?: (value: V) => void,
  ) {}

  get(key: K): V | undefined {
    const value = this.map.get(key);
    if (value === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    const prev = this.map.get(key);
    if (prev !== undefined) {
      this.map.delete(key);
      if (prev !== value) this.onEvict?.(prev);
    }
    this.map.set(key, value);
    while (this.map.size > this.maxSize) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldestVal = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldestVal !== undefined) this.onEvict?.(oldestVal);
    }
  }

  clear(): void {
    if (this.onEvict) {
      for (const value of this.map.values()) {
        this.onEvict(value);
      }
    }
    this.map.clear();
  }
}

function safeRevokeObjectUrl(url: string): void {
  if (!url.startsWith("blob:")) return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // ignore
  }
}

function tryCreateBlobUrl(bytes: Uint8Array, mime: string): string | null {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return null;
  }
  try {
    const blob = new Blob([bytes as BlobPart], { type: mime });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

function stripExtension(filename: string): string {
  const base = String(filename || "").split(/[\\/]/).pop() ?? "";
  return base.replace(/\.[^.]+$/, "").trim() || "local-manga";
}

function basenameOf(path: string): string {
  return String(path || "").split(/[\\/]/).pop() || path;
}

/**
 * Load a `.zip` or `.cbz` archive lazily by indexing its Central Directory first.
 * Images are only decompressed on demand when a page is viewed, translated, or exported.
 */
export function loadZipBookFromBytes(
  archiveBytes: Uint8Array,
  filename: string,
): StudioBook {
  const ext = getFileExtension(filename);
  const sourceKind: StudioSourceKind = ext === "cbz" ? "cbz" : "zip";
  const allEntries = indexZipArchive(archiveBytes);
  const imageEntries: ZipEntryRecord[] = allEntries
    .filter((entry) => isSupportedMangaImagePath(entry.name))
    .sort((a, b) => compareNaturalPath(a.name, b.name));

  if (!imageEntries.length) {
    throw new Error("Archive contains no supported manga image files");
  }

  const bookId = generateBookId(sourceKind);
  const pages: StudioPageDescriptor[] = imageEntries.map((entry, index) => ({
    id: `${bookId}-p${index + 1}`,
    index,
    name: basenameOf(entry.name),
    path: entry.name,
    sourceKind,
    sizeBytes: entry.uncompressedSize,
  }));

  let disposed = false;
  let bytesRef: Uint8Array | null = archiveBytes;
  const dataUrlCache = new LruCache<number, string>(MAX_CACHED_DATA_URLS);
  const thumbCache = new LruCache<number, string>(
    MAX_CACHED_THUMBS,
    safeRevokeObjectUrl,
  );
  const inFlightDataUrls = new Map<number, Promise<string>>();

  const loadPageDataUrl = async (index: number): Promise<string> => {
    if (disposed || !bytesRef) throw new Error("Book has been disposed");
    const entry = imageEntries[index];
    if (!entry) throw new Error(`Page index out of range: ${index}`);
    const cached = dataUrlCache.get(index);
    if (cached) return cached;

    const existing = inFlightDataUrls.get(index);
    if (existing) return existing;

    const task = (async () => {
      if (disposed || !bytesRef) throw new Error("Book has been disposed");
      const rawBytes = await extractZipEntryBytes(bytesRef, entry);
      const mime = mimeTypeForPath(entry.name);
      const dataUrl = bytesToDataUrl(rawBytes, mime);
      if (!disposed) {
        dataUrlCache.set(index, dataUrl);
      }
      return dataUrl;
    })().finally(() => {
      inFlightDataUrls.delete(index);
    });

    inFlightDataUrls.set(index, task);
    return task;
  };

  const loadPageThumbnail = async (index: number): Promise<string> => {
    if (disposed || !bytesRef) throw new Error("Book has been disposed");
    const entry = imageEntries[index];
    if (!entry) throw new Error(`Page index out of range: ${index}`);
    const cached = thumbCache.get(index);
    if (cached) return cached;

    const rawBytes = await extractZipEntryBytes(bytesRef, entry);
    if (disposed) throw new Error("Book has been disposed");
    const mime = mimeTypeForPath(entry.name);
    const blobUrl = tryCreateBlobUrl(rawBytes, mime);
    const url = blobUrl ?? bytesToDataUrl(rawBytes, mime);
    thumbCache.set(index, url);
    return url;
  };

  return {
    bookId,
    title: stripExtension(filename),
    sourceKind,
    pages,
    loadPageDataUrl,
    loadPageThumbnail,
    dispose() {
      disposed = true;
      dataUrlCache.clear();
      thumbCache.clear();
      inFlightDataUrls.clear();
      bytesRef = null;
    },
  };
}

export async function loadZipBook(file: File): Promise<StudioBook> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return loadZipBookFromBytes(bytes, file.name);
}

/**
 * Load multiple local image files or a folder selection in natural path order.
 */
export function loadImageFilesBook(
  inputs: readonly (File | StudioInputFile)[],
): StudioBook {
  const normalized: Array<{ file: File; path: string }> = [];
  for (const item of inputs) {
    const file = item instanceof File ? item : item.file;
    const rawRel =
      item instanceof File
        ? ((item as File & { webkitRelativePath?: string }).webkitRelativePath ||
            item.name)
        : (item.relativePath ||
            (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
            file.name);
    const cleanPath = String(rawRel || file.name).replace(/\\/g, "/");
    if (isHiddenOrSystemPath(cleanPath)) continue;
    const isImage =
      isSupportedMangaImagePath(cleanPath) ||
      (Boolean(file.type) && file.type.toLowerCase().startsWith("image/"));
    if (!isImage) continue;
    normalized.push({ file, path: cleanPath });
  }

  normalized.sort((a, b) => compareNaturalPath(a.path, b.path));
  if (!normalized.length) {
    throw new Error("No supported manga image files selected");
  }

  const bookId = generateBookId("images");
  const pages: StudioPageDescriptor[] = normalized.map((entry, index) => ({
    id: `${bookId}-p${index + 1}`,
    index,
    name: basenameOf(entry.path),
    path: entry.path,
    sourceKind: "images",
    sizeBytes: entry.file.size,
  }));

  // Derive book title from common root folder if uploaded from a directory
  const firstDir = normalized[0]!.path.includes("/")
    ? normalized[0]!.path.split("/")[0]
    : "";
  const hasSharedFolder =
    Boolean(firstDir) &&
    normalized.every((item) => item.path.startsWith(`${firstDir}/`));
  const title = hasSharedFolder
    ? firstDir!
    : normalized.length === 1
      ? stripExtension(normalized[0]!.file.name)
      : `${stripExtension(normalized[0]!.file.name)} (${normalized.length}p)`;

  let disposed = false;
  const dataUrlCache = new LruCache<number, string>(MAX_CACHED_DATA_URLS);
  const thumbCache = new LruCache<number, string>(
    MAX_CACHED_THUMBS,
    safeRevokeObjectUrl,
  );
  const inFlightDataUrls = new Map<number, Promise<string>>();

  const loadPageDataUrl = async (index: number): Promise<string> => {
    if (disposed) throw new Error("Book has been disposed");
    const entry = normalized[index];
    if (!entry) throw new Error(`Page index out of range: ${index}`);
    const cached = dataUrlCache.get(index);
    if (cached) return cached;

    const existing = inFlightDataUrls.get(index);
    if (existing) return existing;

    const task = (async () => {
      const buf = new Uint8Array(await entry.file.arrayBuffer());
      if (disposed) throw new Error("Book has been disposed");
      const mime = mimeTypeForPath(entry.path, entry.file.type);
      const dataUrl = bytesToDataUrl(buf, mime);
      dataUrlCache.set(index, dataUrl);
      return dataUrl;
    })().finally(() => {
      inFlightDataUrls.delete(index);
    });

    inFlightDataUrls.set(index, task);
    return task;
  };

  const loadPageThumbnail = async (index: number): Promise<string> => {
    if (disposed) throw new Error("Book has been disposed");
    const entry = normalized[index];
    if (!entry) throw new Error(`Page index out of range: ${index}`);
    const cached = thumbCache.get(index);
    if (cached) return cached;

    if (typeof URL !== "undefined" && typeof URL.createObjectURL === "function") {
      try {
        const blobUrl = URL.createObjectURL(entry.file);
        thumbCache.set(index, blobUrl);
        return blobUrl;
      } catch {
        // fall back to dataUrl
      }
    }
    return loadPageDataUrl(index);
  };

  return {
    bookId,
    title,
    sourceKind: "images",
    pages,
    loadPageDataUrl,
    loadPageThumbnail,
    dispose() {
      disposed = true;
      dataUrlCache.clear();
      thumbCache.clear();
      inFlightDataUrls.clear();
    },
  };
}

/**
 * Compute crisp reading scale for scanned PDF pages:
 * targets ~1500px width (1400-1600px range) while capping max dimension <= 2200px.
 */
export function computePdfRenderScale(
  baseWidth: number,
  baseHeight: number,
  targetWidth = PDF_TARGET_RENDER_WIDTH,
  maxDim = PDF_MAX_RENDER_DIM,
): number {
  const safeW = Math.max(1, baseWidth);
  const safeH = Math.max(1, baseHeight);
  let scale = targetWidth / safeW;
  scale = Math.max(0.05, Math.min(3, scale));
  const maxSide = Math.max(safeW, safeH);
  const maxAllowedScale = maxDim / maxSide;
  if (scale > maxAllowedScale) {
    scale = maxAllowedScale;
  }
  return Math.max(0.05, scale);
}

async function renderPdfPageToJpegDataUrl(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  targetWidth: number,
  maxDim: number,
  quality: number,
): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber);
  const canvas = document.createElement("canvas");
  try {
    const baseViewport = page.getViewport({ scale: 1 });
    const scale = computePdfRenderScale(
      baseViewport.width,
      baseViewport.height,
      targetWidth,
      maxDim,
    );
    const viewport = page.getViewport({ scale });
    const width = Math.max(1, Math.round(viewport.width));
    const height = Math.max(1, Math.round(viewport.height));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D context unavailable for PDF rendering");
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    try {
      page.cleanup();
    } catch {
      // ignore
    }
  }
}

/**
 * Load a scanned / manga `.pdf` file via `pdfjs-dist`, rasterizing pages lazily on demand.
 */
export async function loadPdfBookFromBytes(
  pdfBytes: Uint8Array,
  filename: string,
): Promise<StudioBook> {
  if (GlobalWorkerOptions && !GlobalWorkerOptions.workerSrc) {
    GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
  }

  const loadingTask: PDFDocumentLoadingTask = getDocument({
    data: pdfBytes.slice(),
  });
  let pdfDoc: PDFDocumentProxy;
  try {
    pdfDoc = await loadingTask.promise;
  } catch (err) {
    void loadingTask.destroy();
    throw err;
  }

  const totalPages = pdfDoc.numPages;
  if (totalPages < 1) {
    await loadingTask.destroy();
    throw new Error("PDF document contains no pages");
  }

  const bookId = generateBookId("pdf");
  const padWidth = Math.max(3, String(totalPages).length);
  const pages: StudioPageDescriptor[] = Array.from(
    { length: totalPages },
    (_, index) => {
      const label = `${String(index + 1).padStart(padWidth, "0")}.jpg`;
      return {
        id: `${bookId}-p${index + 1}`,
        index,
        name: label,
        path: label,
        sourceKind: "pdf",
      };
    },
  );

  let disposed = false;
  const dataUrlCache = new LruCache<number, string>(MAX_CACHED_PDF_DATA_URLS);
  const thumbCache = new LruCache<number, string>(
    MAX_CACHED_THUMBS,
    safeRevokeObjectUrl,
  );
  const inFlightPages = new Map<number, Promise<string>>();
  const inFlightThumbs = new Map<number, Promise<string>>();

  const loadPageDataUrl = async (index: number): Promise<string> => {
    if (disposed) throw new Error("PDF book has been disposed");
    if (index < 0 || index >= totalPages) {
      throw new Error(`PDF page index out of range: ${index}`);
    }
    const cached = dataUrlCache.get(index);
    if (cached) return cached;

    const existing = inFlightPages.get(index);
    if (existing) return existing;

    const task = (async () => {
      const dataUrl = await renderPdfPageToJpegDataUrl(
        pdfDoc,
        index + 1,
        PDF_TARGET_RENDER_WIDTH,
        PDF_MAX_RENDER_DIM,
        0.92,
      );
      if (disposed) throw new Error("PDF book has been disposed");
      dataUrlCache.set(index, dataUrl);
      return dataUrl;
    })().finally(() => {
      inFlightPages.delete(index);
    });

    inFlightPages.set(index, task);
    return task;
  };

  const loadPageThumbnail = async (index: number): Promise<string> => {
    if (disposed) throw new Error("PDF book has been disposed");
    if (index < 0 || index >= totalPages) {
      throw new Error(`PDF page index out of range: ${index}`);
    }
    const cached = thumbCache.get(index);
    if (cached) return cached;

    const existing = inFlightThumbs.get(index);
    if (existing) return existing;

    const task = (async () => {
      const dataUrl = await renderPdfPageToJpegDataUrl(
        pdfDoc,
        index + 1,
        PDF_THUMB_TARGET_WIDTH,
        PDF_THUMB_MAX_DIM,
        0.78,
      );
      if (disposed) throw new Error("PDF book has been disposed");
      thumbCache.set(index, dataUrl);
      return dataUrl;
    })().finally(() => {
      inFlightThumbs.delete(index);
    });

    inFlightThumbs.set(index, task);
    return task;
  };

  return {
    bookId,
    title: stripExtension(filename),
    sourceKind: "pdf",
    pages,
    loadPageDataUrl,
    loadPageThumbnail,
    async dispose() {
      if (disposed) return;
      disposed = true;
      dataUrlCache.clear();
      thumbCache.clear();
      inFlightPages.clear();
      inFlightThumbs.clear();
      try {
        await loadingTask.destroy();
      } catch {
        // ignore
      }
    },
  };
}

export async function loadPdfBook(file: File): Promise<StudioBook> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  return loadPdfBookFromBytes(bytes, file.name);
}

/**
 * Smart entry point accepting `.zip`/`.cbz`, `.pdf`, or multiple image files/folders.
 */
export async function loadStudioBookFromFiles(
  fileList: FileList | readonly (File | StudioInputFile)[],
): Promise<StudioBook> {
  const items: StudioInputFile[] = [];
  const rawArr = Array.from(fileList as ArrayLike<File | StudioInputFile>);
  for (const item of rawArr) {
    if (item instanceof File) {
      items.push({ file: item });
    } else if (item?.file) {
      items.push(item);
    }
  }
  if (!items.length) {
    throw new Error("No files provided");
  }

  // Filter out __MACOSX and hidden dot-files BEFORE checking for archives or PDFs
  // so e.g. __MACOSX/._book.cbz never shadows book.cbz.
  const visibleItems = items.filter((item) => {
    const path =
      item.relativePath ||
      (item.file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      item.file.name;
    return !isHiddenOrSystemPath(path);
  });

  if (!visibleItems.length) {
    throw new Error("No supported manga files found (.zip, .cbz, .pdf, or images)");
  }

  if (visibleItems.length === 1) {
    const only = visibleItems[0]!.file;
    if (isZipOrCbzFile(only)) return loadZipBook(only);
    if (isPdfFile(only)) return loadPdfBook(only);
  }

  const imageItems = visibleItems.filter((item) => {
    const path =
      item.relativePath ||
      (item.file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      item.file.name;
    return (
      isSupportedMangaImagePath(path) ||
      (Boolean(item.file.type) &&
        item.file.type.toLowerCase().startsWith("image/"))
    );
  });
  if (imageItems.length > 0) {
    return loadImageFilesBook(imageItems);
  }

  const archiveItem = visibleItems.find((item) => isZipOrCbzFile(item.file));
  if (archiveItem) return loadZipBook(archiveItem.file);

  const pdfItem = visibleItems.find((item) => isPdfFile(item.file));
  if (pdfItem) return loadPdfBook(pdfItem.file);

  throw new Error("No supported manga files found (.zip, .cbz, .pdf, or images)");
}

interface WebkitFileSystemEntry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (
    success: (file: File) => void,
    error?: (err: unknown) => void,
  ) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: WebkitFileSystemEntry[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
}

async function readWebkitEntryRecursively(
  entry: WebkitFileSystemEntry,
  prefix = "",
  depth = 0,
  budget: { count: number } = { count: 0 },
): Promise<StudioInputFile[]> {
  if (depth > MAX_DROP_DEPTH || budget.count >= MAX_DROP_FILES) {
    return [];
  }
  if (entry.isFile && typeof entry.file === "function") {
    budget.count += 1;
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    const relativePath = prefix ? `${prefix}/${file.name}` : file.name;
    return [{ file, relativePath }];
  }
  if (entry.isDirectory && typeof entry.createReader === "function") {
    if (depth >= MAX_DROP_DEPTH) return [];
    const reader = entry.createReader();
    const collected: WebkitFileSystemEntry[] = [];
    for (;;) {
      const batch = await new Promise<WebkitFileSystemEntry[]>(
        (resolve, reject) => {
          reader.readEntries(resolve, reject);
        },
      );
      if (!batch.length) break;
      collected.push(...batch);
      if (collected.length + budget.count >= MAX_DROP_FILES * 2) break;
    }
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const out: StudioInputFile[] = [];
    for (const child of collected) {
      if (budget.count >= MAX_DROP_FILES) break;
      const nested = await readWebkitEntryRecursively(
        child,
        nextPrefix,
        depth + 1,
        budget,
      );
      out.push(...nested);
    }
    return out;
  }
  return [];
}

/** Extract files (including dropped directories) from a drag-and-drop DataTransfer. */
export async function extractFilesFromDataTransfer(
  dataTransfer: DataTransfer | null,
): Promise<StudioInputFile[]> {
  if (!dataTransfer) return [];
  const dtItems = dataTransfer.items;
  if (dtItems && dtItems.length > 0) {
    const entries: WebkitFileSystemEntry[] = [];
    for (let i = 0; i < dtItems.length; i++) {
      const item = dtItems[i] as DataTransferItem & {
        webkitGetAsEntry?: () => WebkitFileSystemEntry | null;
      };
      const entry = item?.webkitGetAsEntry?.();
      if (entry) entries.push(entry);
    }
    if (entries.length > 0) {
      const out: StudioInputFile[] = [];
      const budget = { count: 0 };
      for (const entry of entries) {
        if (budget.count >= MAX_DROP_FILES) break;
        try {
          out.push(...(await readWebkitEntryRecursively(entry, "", 0, budget)));
        } catch {
          // ignore unreadable entry
        }
      }
      if (out.length > 0) return out;
    }
  }
  return Array.from(dataTransfer.files || [])
    .slice(0, MAX_DROP_FILES)
    .map((file) => ({ file }));
}
