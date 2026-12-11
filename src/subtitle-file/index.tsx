import { render } from "preact";
import { useEffect, useState } from "preact/hooks";

import { loadConfig, onConfigChange } from "../shared/config";
import type { Config } from "../shared/types";
import { currentUiLocale, setUiLocaleOverride } from "../ui/shared/i18n";
import { applyUiTheme, type UiTheme } from "../ui/shared/theme";
import {
  parseSubtitleFile,
  serializeSubtitleFile,
  translatedFilename,
  type SubtitleFileDocument,
} from "./file-formats";
import {
  subtitleFileText as t,
  type SubtitleFileI18nKey,
} from "./i18n";
import { translateSubtitleFileCues } from "./translator";
import "./subtitle-file.css";

function cueTime(value: number): string {
  const minutes = Math.floor(value / 60);
  const seconds = value - minutes * 60;
  return `${String(minutes).padStart(2, "0")}:${seconds.toFixed(3).padStart(6, "0")}`;
}

function download(
  document: SubtitleFileDocument,
  mode: "bilingual" | "translation-only",
): void {
  const blob = new Blob(["\uFEFF", serializeSubtitleFile(document, mode)], {
    type: "text/plain;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement("a");
  anchor.href = url;
  anchor.download = translatedFilename(document, mode);
  anchor.click();
  URL.revokeObjectURL(url);
}

export function SubtitleFilePage(): preact.JSX.Element {
  const [config, setConfig] = useState<Config>();
  const [document, setDocument] = useState<SubtitleFileDocument>();
  const [busy, setBusy] = useState(false);
  const [errorKey, setErrorKey] = useState<SubtitleFileI18nKey | "">("");

  useEffect(() => {
    let active = true;
    const unsubscribe = onConfigChange((next) => {
      if (!active) return;
      setConfig(next);
      applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
    });
    void loadConfig()
      .then((next) => {
        if (!active) return;
        setConfig(next);
        applyUiTheme((next as { uiTheme?: UiTheme }).uiTheme);
      })
      .catch(() => {
        if (active) setErrorKey("configFailed");
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  if (config) {
    setUiLocaleOverride(config.uiLanguage);
  }
  const locale = currentUiLocale();
  if (typeof globalThis.document !== "undefined") {
    globalThis.document.title = t("title", locale);
    globalThis.document.documentElement.lang = locale;
  }

  const uiTheme = (config as { uiTheme?: UiTheme } | undefined)?.uiTheme;
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  const chooseFile = async (event: Event): Promise<void> => {
    const input = event.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const next = parseSubtitleFile(file.name, await file.text());
      setDocument(next);
      setErrorKey(next.cues.length ? "" : "noCues");
    } catch {
      setDocument(undefined);
      setErrorKey("loadFailed");
    }
  };

  const translateAll = async (): Promise<void> => {
    if (!document || !config || busy) return;
    setBusy(true);
    setErrorKey("");
    try {
      const cues = await translateSubtitleFileCues(document.cues, config);
      setDocument({ ...document, cues });
    } catch {
      setErrorKey("translateFailed");
    } finally {
      setBusy(false);
    }
  };

  const error = errorKey ? t(errorKey, locale) : "";
  const translated = document?.cues.some(
    (cue) => cue.translation !== undefined,
  );
  return (
    <main>
      <header>
        <h1>{t("title", locale)}</h1>
        <p>{t("description", locale)}</p>
      </header>
      <section class="toolbar" aria-label={t("title", locale)}>
        <label class="file-button" htmlFor="subtitle-file-input">
          {t("chooseFile", locale)}
          <input
            id="subtitle-file-input"
            name="subtitleFile"
            type="file"
            accept=".srt,.vtt,.ass,.ssa,text/vtt"
            onChange={(event) => void chooseFile(event)}
          />
        </label>
        <button
          type="button"
          disabled={!document?.cues.length || !config || busy}
          onClick={() => void translateAll()}
        >
          {busy ? t("translating", locale) : t("translate", locale)}
        </button>
        <button
          type="button"
          disabled={!document || !translated}
          onClick={() => document && download(document, "bilingual")}
        >
          {t("downloadBilingual", locale)}
        </button>
        <button
          type="button"
          disabled={!document || !translated}
          onClick={() => document && download(document, "translation-only")}
        >
          {t("downloadTranslation", locale)}
        </button>
      </section>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
      {!document && !error && <p class="empty">{t("empty", locale)}</p>}
      {document && (
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t("time", locale)}</th>
                <th>{t("source", locale)}</th>
                <th>{t("translation", locale)}</th>
              </tr>
            </thead>
            <tbody>
              {document.cues.map((cue, index) => (
                <tr key={`${cue.start}-${index}`}>
                  <td>
                    {cueTime(cue.start)}
                    <br />
                    {cueTime(cue.end)}
                  </td>
                  <td>{cue.text}</td>
                  <td>{cue.translation ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}

const root = document.querySelector("#app");
if (root) render(<SubtitleFilePage />, root);
