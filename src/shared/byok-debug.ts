/**
 * Sanitized BYOK Debug Log Ring Buffer + Optional Native Host Local File Sink.
 * - Never persists API keys, Authorization headers, or relay URLs.
 * - Keeps latest 200 entries in memory + chrome.storage.session.
 * - Optionally flushes to %LOCALAPPDATA%\byok-translate\debug.log via Native Host (2MB auto-rotation).
 */

export interface ByokLogEntry {
  ts: number;
  level: "info" | "warn" | "error";
  tag: string;
  msg: string;
}

export const BYOK_NATIVE_HOST_NAME = "com.immersive.byok.asr";
export const NATIVE_MESSAGING_PERMISSION = "nativeMessaging";
const SESSION_LOG_KEY = "byok_debug_logs_v2";
const FILE_SINK_STORAGE_KEY = "byok_debug_file_sink_enabled";
const MAX_LOGS = 200;

const UNSUPPORTED_PERMISSION_ERROR_RE =
  /unsupported|unknown|invalid|cannot contain|not listed/i;

interface ChromePermissionsEventLike {
  addListener?: (
    cb: (permissions: { permissions?: string[]; origins?: string[] }) => void,
  ) => void;
  removeListener?: (
    cb: (permissions: { permissions?: string[]; origins?: string[] }) => void,
  ) => void;
}

interface ChromePermissionsLike {
  contains?: (permissions: {
    permissions?: string[];
    origins?: string[];
  }) => Promise<boolean> | boolean;
  request?: (permissions: {
    permissions?: string[];
    origins?: string[];
  }) => Promise<boolean> | boolean;
  onAdded?: ChromePermissionsEventLike;
  onRemoved?: ChromePermissionsEventLike;
}

export type NativeMessagingAccess =
  | { ok: true }
  | { ok: false; reason: "permission_denied" | "unavailable" };

function getPermissionsApi(): ChromePermissionsLike | undefined {
  try {
    const g = globalThis as {
      chrome?: { permissions?: ChromePermissionsLike };
      browser?: { permissions?: ChromePermissionsLike };
    };
    return g.chrome?.permissions ?? g.browser?.permissions;
  } catch {
    return undefined;
  }
}

export function hasNativeMessagingApi(): boolean {
  try {
    const g = globalThis as {
      chrome?: { runtime?: { sendNativeMessage?: unknown } };
    };
    return typeof g.chrome?.runtime?.sendNativeMessage === "function";
  } catch {
    return false;
  }
}

export function canRequestNativeMessagingPermission(): boolean {
  return typeof getPermissionsApi()?.request === "function";
}

export async function checkNativeMessagingAccess(): Promise<NativeMessagingAccess> {
  const perms = getPermissionsApi();
  if (typeof perms?.contains === "function") {
    let granted = false;
    try {
      granted = Boolean(
        await perms.contains({ permissions: [NATIVE_MESSAGING_PERMISSION] }),
      );
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    if (!granted) {
      return { ok: false, reason: "permission_denied" };
    }
  }
  if (!hasNativeMessagingApi()) {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true };
}

export async function hasNativeMessagingPermission(): Promise<boolean> {
  return (await checkNativeMessagingAccess()).ok;
}

export async function queryNativeMessagingPermission(): Promise<boolean> {
  const perms = getPermissionsApi();
  if (typeof perms?.contains === "function") {
    try {
      return Boolean(
        await perms.contains({ permissions: [NATIVE_MESSAGING_PERMISSION] }),
      );
    } catch {
      return false;
    }
  }
  return hasNativeMessagingApi();
}

/**
 * Request optional `nativeMessaging` permission synchronously inside a user gesture.
 * Do NOT await anything before invoking this from a click/change handler.
 */
export async function requestNativeMessagingPermission(): Promise<{
  granted: boolean;
  supported: boolean;
  error?: string;
}> {
  const perms = getPermissionsApi();
  if (typeof perms?.request !== "function") {
    if (hasNativeMessagingApi()) {
      return { granted: true, supported: true };
    }
    return { granted: false, supported: false };
  }
  try {
    const granted = Boolean(
      await perms.request({ permissions: [NATIVE_MESSAGING_PERMISSION] }),
    );
    return { granted, supported: true };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const unsupported = UNSUPPORTED_PERMISSION_ERROR_RE.test(error);
    return {
      granted: false,
      supported: !unsupported,
      error,
    };
  }
}

export function subscribeNativeMessagingPermission(
  cb: (granted: boolean) => void,
): () => void {
  const perms = getPermissionsApi();
  const onAddedApi = perms?.onAdded;
  const onRemovedApi = perms?.onRemoved;
  if (
    typeof onAddedApi?.addListener !== "function" &&
    typeof onRemovedApi?.addListener !== "function"
  ) {
    return () => {};
  }
  const handleAdded = (changed?: { permissions?: string[] }): void => {
    if (changed?.permissions?.includes(NATIVE_MESSAGING_PERMISSION)) {
      cb(true);
    }
  };
  const handleRemoved = (changed?: { permissions?: string[] }): void => {
    if (changed?.permissions?.includes(NATIVE_MESSAGING_PERMISSION)) {
      cb(false);
    }
  };
  try {
    onAddedApi?.addListener?.(handleAdded);
  } catch {
    // ignore unavailable event
  }
  try {
    onRemovedApi?.addListener?.(handleRemoved);
  } catch {
    // ignore unavailable event
  }
  return () => {
    try {
      onAddedApi?.removeListener?.(handleAdded);
    } catch {
      // ignore
    }
    try {
      onRemovedApi?.removeListener?.(handleRemoved);
    } catch {
      // ignore
    }
  };
}

let ringBuffer: ByokLogEntry[] = [];
let hydratePromise: Promise<void> | null = null;
let fileSinkEnabled = false;
let fileSinkInit = false;
let pendingLines: string[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;

/** Redact tokens, keys, and secrets before storing or displaying any log line. */
export function sanitizeLogMessage(raw: unknown): string {
  let s = String(raw ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .trim();
  // Redact query-string keys (?key=..., &api_key=..., etc.)
  s = s.replace(
    /([?&](?:key|api[_-]?key|token|access_token)=)[^&\s"'#]+/gi,
    "$1***",
  );
  // Redact Bearer / provider-specific API key patterns
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/-]{8,}/gi, "Bearer ***");
  s = s.replace(
    /\b(sk-(?:ant|proj|or-v1|live|test)|gsk|xai|sk|zk|pk|rk|key)[-_][A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g,
    "$1-***",
  );
  s = s.replace(
    /\bAIza[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g,
    "AIza-***",
  );
  s = s.replace(
    /((?:api[_-]?key|x-api-key|x-goog-api-key|authorization|token|secret)\s*[:=]\s*["']?)[^\s"',;]+/gi,
    "$1***",
  );
  if (s.length > 420) s = s.slice(0, 420) + "…";
  return s;
}

export function formatLogLine(entry: ByokLogEntry): string {
  const d = new Date(entry.ts);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  const stamp = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  return `[${stamp}] [${entry.level.toUpperCase()}] [${entry.tag}] ${entry.msg}`;
}

function ensureHydrated(): Promise<void> {
  if (!hydratePromise) {
    hydratePromise = (async () => {
      try {
        const sess = await chrome.storage?.session?.get?.(SESSION_LOG_KEY);
        const saved = sess?.[SESSION_LOG_KEY];
        if (Array.isArray(saved) && saved.length > 0) {
          ringBuffer = [...saved, ...ringBuffer].slice(-MAX_LOGS);
        }
      } catch {
        // ignore storage.session unavailable in tests
      }
    })();
  }
  return hydratePromise;
}

async function ensureFileSinkState(): Promise<boolean> {
  if (!fileSinkInit) {
    fileSinkInit = true;
    try {
      const res = await chrome.storage?.local?.get?.(FILE_SINK_STORAGE_KEY);
      fileSinkEnabled = res?.[FILE_SINK_STORAGE_KEY] === true;
    } catch {
      fileSinkEnabled = false;
    }
  }
  if (!fileSinkEnabled) return false;
  const access = await checkNativeMessagingAccess();
  return access.ok;
}

function scheduleFileFlush(): void {
  if (!fileSinkEnabled || !pendingLines.length || flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (!fileSinkEnabled || !pendingLines.length) return;
    const lines = pendingLines.splice(0, 60);
    void (async () => {
      const access = await checkNativeMessagingAccess();
      if (!access.ok) {
        pendingLines = [];
        return;
      }
      try {
        chrome.runtime?.sendNativeMessage?.(
          BYOK_NATIVE_HOST_NAME,
          { action: "debug_log_append", lines },
          () => {
            void chrome.runtime?.lastError;
          },
        );
      } catch {
        // ignore if native host not installed
      }
      if (pendingLines.length > 0) {
        scheduleFileFlush();
      }
    })();
  }, 500);
}

export async function appendByokLog(
  level: "info" | "warn" | "error",
  tag: string,
  msg: string,
): Promise<void> {
  await ensureHydrated();
  const entry: ByokLogEntry = {
    ts: Date.now(),
    level: level === "error" || level === "warn" ? level : "info",
    tag: String(tag || "byok").slice(0, 28),
    msg: sanitizeLogMessage(msg),
  };
  ringBuffer.push(entry);
  if (ringBuffer.length > MAX_LOGS) {
    ringBuffer = ringBuffer.slice(-MAX_LOGS);
  }
  try {
    void chrome.storage?.session?.set?.({ [SESSION_LOG_KEY]: ringBuffer });
  } catch {
    // ignore
  }
  if (await ensureFileSinkState()) {
    pendingLines.push(formatLogLine(entry));
    if (pendingLines.length > 200) pendingLines = pendingLines.slice(-200);
    scheduleFileFlush();
  }
}

export async function getByokLogs(): Promise<{
  entries: ByokLogEntry[];
  text: string;
  fileSinkEnabled: boolean;
}> {
  await ensureHydrated();
  const sink = await ensureFileSinkState();
  return {
    entries: [...ringBuffer],
    text: ringBuffer.map(formatLogLine).join("\n"),
    fileSinkEnabled: sink,
  };
}

export async function clearByokLogs(): Promise<void> {
  ringBuffer = [];
  pendingLines = [];
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  hydratePromise = Promise.resolve();
  try {
    await chrome.storage?.session?.remove?.(SESSION_LOG_KEY);
  } catch {
    // ignore
  }
  if (await ensureFileSinkState()) {
    try {
      chrome.runtime?.sendNativeMessage?.(
        BYOK_NATIVE_HOST_NAME,
        { action: "debug_log_clear" },
        () => {
          void chrome.runtime?.lastError;
        },
      );
    } catch {
      // ignore if native host not installed
    }
  }
}

export async function setByokFileSink(enabled: boolean): Promise<{
  ok: boolean;
  fileSinkEnabled: boolean;
  logPath?: string;
  error?: string;
}> {
  fileSinkEnabled = Boolean(enabled);
  fileSinkInit = true;
  try {
    await chrome.storage?.local?.set?.({
      [FILE_SINK_STORAGE_KEY]: fileSinkEnabled,
    });
  } catch {
    // ignore
  }
  if (!fileSinkEnabled) {
    pendingLines = [];
    return { ok: true, fileSinkEnabled: false };
  }
  const probe = await probeByokFileSink();
  if (!probe.ok) {
    fileSinkEnabled = false;
    try {
      await chrome.storage?.local?.set?.({ [FILE_SINK_STORAGE_KEY]: false });
    } catch {
      // ignore
    }
  }
  return {
    ok: probe.ok,
    fileSinkEnabled,
    logPath: probe.logPath,
    error: probe.error,
  };
}

export async function probeByokFileSink(): Promise<{
  ok: boolean;
  logPath?: string;
  error?: string;
}> {
  const access = await checkNativeMessagingAccess();
  if (!access.ok) {
    return {
      ok: false,
      error:
        access.reason === "permission_denied"
          ? "nativeMessaging permission not granted"
          : "nativeMessaging unavailable",
    };
  }
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(
        BYOK_NATIVE_HOST_NAME,
        { action: "debug_log_info" },
        (resp: unknown) => {
          const err = chrome.runtime?.lastError;
          if (err) {
            resolve({ ok: false, error: err.message || "Native host unreachable" });
            return;
          }
          const data = resp as { ok?: boolean; logPath?: string; error?: string } | undefined;
          if (data?.ok) {
            resolve({ ok: true, logPath: data.logPath });
          } else {
            resolve({ ok: false, error: data?.error || "Probe failed" });
          }
        },
      );
    } catch (e) {
      resolve({
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  });
}
