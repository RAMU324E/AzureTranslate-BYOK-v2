import { useEffect, useRef, useState } from "preact/hooks";
import browser from "webextension-polyfill";

import type {
  KConfig,
  PatternModeConfig,
  TranslationThemePatterns,
} from "../../shared/k-types";
import { LANGUAGE_CODES } from "../../shared/lang";
import type { LangCode } from "../../shared/types";
import { Button, Card, Field, Select, Toggle } from "../shared/components";
import { languageName, serviceName, t } from "../shared/i18n";
import type { KConfigUpdater } from "../shared/k-config";

interface ExpandedPanelProps {
  config: KConfig;
  onPatch: KConfigUpdater;
}

/** Dedicated Video Subtitle & Whisper ASR panel (cleanly separated from mouse/input clutter). */
export function VideoSubtitlePanel({
  config,
  onPatch,
}: ExpandedPanelProps): preact.JSX.Element {
  const sub = config.subtitle;
  const previewBg = hexToRgba(sub.backgroundColor, sub.backgroundOpacity);

  return (
    <div class="options-stack">
      <Card
        title={t("video.title")}
        subtitle={t("video.subtitle")}
        actions={
          <Button
            onClick={() =>
              void browser.tabs.create({
                url: browser.runtime.getURL("src/subtitle-file/index.html"),
              })
            }
          >
            {t("video.openSubtitleFile")}
          </Button>
        }
      >
        <div class="subtitle-preview-stage" data-pos={sub.position}>
          <div
            class="subtitle-preview-box"
            style={{ backgroundColor: previewBg }}
          >
            {sub.mode !== "translation-only" && (
              <span
                style={{
                  color: sub.sourceColor,
                  fontSize: `${Math.max(12, Math.min(26, sub.fontSize * 0.72))}px`,
                  lineHeight: 1.35,
                }}
              >
                Good subtitles let you watch without breaking immersion.
              </span>
            )}
            {sub.mode !== "source-only" && (
              <span
                style={{
                  color: sub.translationColor,
                  fontSize: `${Math.max(13, Math.min(28, sub.fontSize * 0.82))}px`,
                  fontWeight: 500,
                  lineHeight: 1.35,
                }}
              >
                {t("video.previewTranslation")}
              </span>
            )}
          </div>
        </div>

        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("video.enableSubtitles")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={sub.enabled}
                label={t("common.enabled")}
                onChange={(enabled) => patchSubtitle(onPatch, { enabled })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("video.youtubeEnhance")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={sub.youtube}
                label="YouTube"
                onChange={(youtube) => patchSubtitle(onPatch, { youtube })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("video.preTranslation")}</span>
              <small>{t("video.preTranslationDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={sub.preTranslation}
                label={t("video.preTranslation")}
                onChange={(preTranslation) =>
                  patchSubtitle(onPatch, { preTranslation })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="subtitle-mode">{t("features.subtitleMode")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="subtitle-mode"
                value={sub.mode}
                options={[
                  { value: "dual", label: t("mode.dual") },
                  { value: "translation-only", label: t("mode.translation") },
                  { value: "source-only", label: t("writing.source") },
                ]}
                onChange={(mode) =>
                  patchSubtitle(onPatch, {
                    mode: mode as KConfig["subtitle"]["mode"],
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="subtitle-position">
                {t("features.subtitlePosition")}
              </label>
            </div>
            <div class="setting-row-control">
              <Select
                id="subtitle-position"
                value={sub.position}
                options={[
                  { value: "bottom", label: t("video.posBottom") },
                  { value: "center", label: t("video.posCenter") },
                  { value: "top", label: t("video.posTop") },
                ]}
                onChange={(position) =>
                  patchSubtitle(onPatch, {
                    position: position as KConfig["subtitle"]["position"],
                  })
                }
              />
            </div>
          </div>
        </div>

        <details class="ui-disclosure">
          <summary>{t("video.appearanceDisclosure")}</summary>
          <div class="ui-disclosure-body">
            <div class="form-grid three-columns">
              <Field label={t("features.subtitleFontSize")} htmlFor="subtitle-font-size">
                <input
                  id="subtitle-font-size"
                  type="number"
                  min="10"
                  max="72"
                  value={sub.fontSize}
                  onInput={(event) => {
                    const fontSize = Number(event.currentTarget.value);
                    if (
                      Number.isFinite(fontSize) &&
                      fontSize >= 10 &&
                      fontSize <= 72
                    ) {
                      patchSubtitle(onPatch, { fontSize: Math.round(fontSize) });
                    }
                  }}
                />
              </Field>
              <Field label={t("video.backgroundOpacity")} htmlFor="subtitle-opacity">
                <input
                  id="subtitle-opacity"
                  type="number"
                  min="0"
                  max="1"
                  step="0.05"
                  value={sub.backgroundOpacity}
                  onInput={(event) => {
                    const backgroundOpacity = Number(event.currentTarget.value);
                    if (
                      Number.isFinite(backgroundOpacity) &&
                      backgroundOpacity >= 0 &&
                      backgroundOpacity <= 1
                    ) {
                      patchSubtitle(onPatch, { backgroundOpacity });
                    }
                  }}
                />
              </Field>
              <HexColorField
                id="subtitle-background"
                label={t("video.backgroundColor")}
                pickerLabel={t("video.pickBackgroundColor")}
                value={sub.backgroundColor}
                fallback="#080808"
                onChange={(backgroundColor) =>
                  patchSubtitle(onPatch, { backgroundColor })
                }
              />
              <HexColorField
                id="subtitle-color"
                label={t("video.sourceColor")}
                pickerLabel={t("video.pickSourceColor")}
                value={sub.sourceColor}
                fallback="#ffffff"
                onChange={(sourceColor) =>
                  patchSubtitle(onPatch, { sourceColor })
                }
              />
              <HexColorField
                id="subtitle-translation-color"
                label={t("video.translationColor")}
                pickerLabel={t("video.pickTranslationColor")}
                value={sub.translationColor}
                fallback="#ffffff"
                onChange={(translationColor) =>
                  patchSubtitle(onPatch, { translationColor })
                }
              />
              <Field label={t("video.offsetLabel")} htmlFor="subtitle-offset-x">
                <div class="color-input-row">
                  <input
                    id="subtitle-offset-x"
                    type="number"
                    aria-label={t("video.offsetX")}
                    value={sub.offsetX}
                    onInput={(event) => {
                      const v = Number(event.currentTarget.value);
                      if (Number.isFinite(v)) {
                        patchSubtitle(onPatch, { offsetX: v });
                      }
                    }}
                  />
                  <input
                    id="subtitle-offset-y"
                    type="number"
                    aria-label={t("video.offsetY")}
                    value={sub.offsetY}
                    onInput={(event) => {
                      const v = Number(event.currentTarget.value);
                      if (Number.isFinite(v)) {
                        patchSubtitle(onPatch, { offsetY: v });
                      }
                    }}
                  />
                </div>
              </Field>
            </div>
          </div>
        </details>
      </Card>

      <Card
        title={t("video.asrTitle")}
        subtitle={t("video.asrSubtitle")}
      >
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("video.asrShowButton")}</span>
              <small>{t("video.asrShortcutHint")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={sub.asrEnabled}
                label={t("video.asrToggleLabel")}
                onChange={(asrEnabled) =>
                  patchSubtitle(onPatch, { asrEnabled })
                }
              />
            </div>
          </div>
        </div>

        <div class="inline-actions" style={{ margin: "10px 0 12px" }}>
          <Button
            onClick={() =>
              patchSubtitle(onPatch, {
                asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
                asrModel: "whisper-large-v3-turbo",
              })
            }
          >
            {t("video.asrPresetGroq")}
          </Button>
          <Button
            onClick={() =>
              patchSubtitle(onPatch, {
                asrApiUrl: "https://api.openai.com/v1/audio/transcriptions",
                asrModel: "whisper-1",
              })
            }
          >
            {t("video.asrPresetOpenAI")}
          </Button>
        </div>

        <div class="form-grid two-columns">
          <Field label={t("video.asrApiUrl")} htmlFor="subtitle-asr-url">
            <input
              id="subtitle-asr-url"
              type="url"
              value={sub.asrApiUrl}
              onInput={(e) =>
                patchSubtitle(onPatch, {
                  asrApiUrl: e.currentTarget.value,
                })
              }
            />
          </Field>
          <Field
            label={t("video.asrApiKey")}
            htmlFor="subtitle-asr-key"
          >
            <input
              id="subtitle-asr-key"
              type="password"
              value={sub.asrApiKey}
              onInput={(e) =>
                patchSubtitle(onPatch, {
                  asrApiKey: e.currentTarget.value,
                })
              }
            />
          </Field>
          <Field label={t("video.asrModel")} htmlFor="subtitle-asr-model">
            <input
              id="subtitle-asr-model"
              type="text"
              value={sub.asrModel}
              onInput={(e) =>
                patchSubtitle(onPatch, {
                  asrModel: e.currentTarget.value,
                })
              }
            />
          </Field>
          <Field label={t("video.asrLanguage")} htmlFor="subtitle-asr-lang">
            <Select
              id="subtitle-asr-lang"
              value={sub.asrLanguage}
              options={[
                { value: "auto", label: t("video.asrLangAuto") },
                { value: "ja", label: t("video.asrLangJa") },
                { value: "en", label: t("video.asrLangEn") },
                { value: "ko", label: t("video.asrLangKo") },
                { value: "zh", label: t("video.asrLangZh") },
              ]}
              onChange={(asrLanguage) =>
                patchSubtitle(onPatch, { asrLanguage })
              }
            />
          </Field>
        </div>
      </Card>
    </div>
  );
}

/** Interactions & Auxiliary Tools panel (flat, decluttered, advanced JSON tucked into disclosures). */
export function ExpandedFeatureCards({
  config,
  onPatch,
}: ExpandedPanelProps): preact.JSX.Element {
  const serviceOptions = Object.entries(config.services).map(([id, svc]) => ({
    value: id,
    label: (svc as { name?: string }).name || serviceName(id),
  }));
  const targetLanguageOptions = [
    { value: "", label: t("features.followGlobal") },
    ...LANGUAGE_CODES.filter((code) => code !== "auto").map((code) => ({
      value: code,
      label: languageName(code),
    })),
  ];
  const inputTargetLanguageOptions = [
    { value: "auto", label: t("features.inputTargetAuto") },
    ...targetLanguageOptions,
  ];

  return (
    <>
      <Card title={t("features.selection")}>
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.enableSelection")}</span>
              <small>{t("features.enableSelectionDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.selection.enabled}
                label={t("features.enableSelection")}
                onChange={(enabled) =>
                  void onPatch({
                    selection: { ...config.selection, enabled },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="selection-trigger-mode">
                {t("features.selectionTrigger")}
              </label>
            </div>
            <div class="setting-row-control">
              <Select
                id="selection-trigger-mode"
                value={config.selection.triggerMode}
                disabled={!config.selection.enabled}
                options={[
                  { value: "icon-hover", label: t("features.iconHover") },
                  { value: "icon-click", label: t("features.iconClick") },
                  { value: "direct", label: t("features.direct") },
                ]}
                onChange={(triggerMode) =>
                  void onPatch((current) => ({
                    selection: {
                      ...current.selection,
                      triggerMode:
                        triggerMode as KConfig["selection"]["triggerMode"],
                    },
                  }))
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.dictionary")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.selection.dictionary}
                label={t("features.dictionary")}
                onChange={(dictionary) =>
                  void onPatch((current) => ({
                    selection: { ...current.selection, dictionary },
                  }))
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.autoRead")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.selection.autoRead}
                label={t("features.autoRead")}
                onChange={(autoRead) =>
                  void onPatch((current) => ({
                    selection: { ...current.selection, autoRead },
                  }))
                }
              />
            </div>
          </div>
        </div>
        <details class="ui-disclosure">
          <summary>{t("features.selectionScopeDisclosure")}</summary>
          <div class="ui-disclosure-body">
            <Field label={t("features.sitePatterns")} htmlFor="selection-sites">
              <DraftLinesTextarea
                id="selection-sites"
                values={config.selection.enabledPatterns}
                onCommit={(enabledPatterns) =>
                  void onPatch((current) => ({
                    selection: {
                      ...current.selection,
                      enabledPatterns,
                    },
                  }))
                }
              />
            </Field>
            <JsonField
              label={t("features.voiceMap")}
              value={config.selection.voiceByLanguage}
              onChange={(voiceByLanguage) =>
                void onPatch((current) => ({
                  selection: { ...current.selection, voiceByLanguage },
                }))
              }
            />
          </div>
        </details>
      </Card>

      <Card title={t("features.input")}>
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.enableInput")}</span>
              <small>{t("features.enableInputDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.input.enabled}
                label={t("features.enableInput")}
                onChange={(enabled) =>
                  void onPatch({ input: { ...config.input, enabled } })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="input-trigger">{t("features.inputTrigger")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="input-trigger"
                value={config.input.trigger}
                disabled={!config.input.enabled}
                options={[
                  { value: "//", label: t("features.triggerSlash") },
                  { value: "space3", label: t("features.triggerSpace") },
                ]}
                onChange={(trigger) =>
                  void onPatch({
                    input: {
                      ...config.input,
                      trigger: trigger as "//" | "space3",
                    },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="input-target-language">
                {t("features.inputTargetLanguage")}
              </label>
            </div>
            <div class="setting-row-control">
              <Select
                id="input-target-language"
                value={config.input.targetLanguage ?? ""}
                disabled={!config.input.enabled}
                options={inputTargetLanguageOptions}
                onChange={(targetLanguage) =>
                  void onPatch((current) => ({
                    input: {
                      ...current.input,
                      targetLanguage: (targetLanguage || undefined) as
                        | LangCode
                        | undefined,
                    },
                  }))
                }
              />
            </div>
          </div>
        </div>
        <details class="ui-disclosure">
          <summary>{t("features.inputAdvancedDisclosure")}</summary>
          <div class="ui-disclosure-body">
            <div class="form-grid two-columns">
              <Field label={t("features.inputMode")} htmlFor="input-trigger-mode">
                <Select
                  id="input-trigger-mode"
                  value={config.input.triggerMode}
                  options={[
                    { value: "prefix", label: t("features.triggerPrefix") },
                    { value: "trailing", label: t("features.triggerTrailing") },
                    { value: "both", label: t("features.triggerBoth") },
                  ]}
                  onChange={(triggerMode) =>
                    void onPatch((current) => ({
                      input: {
                        ...current.input,
                        triggerMode:
                          triggerMode as KConfig["input"]["triggerMode"],
                      },
                    }))
                  }
                />
              </Field>
              <TextField
                id="input-starting-key"
                label={t("features.startingKey")}
                value={config.input.startingTriggerKey}
                onChange={(startingTriggerKey) =>
                  void onPatch((current) => ({
                    input: { ...current.input, startingTriggerKey },
                  }))
                }
              />
              <TextField
                id="input-trailing-key"
                label={t("features.trailingKey")}
                value={
                  config.input.trailingTriggerKey === " "
                    ? "space"
                    : config.input.trailingTriggerKey
                }
                onChange={(value) =>
                  void onPatch((current) => ({
                    input: {
                      ...current.input,
                      trailingTriggerKey: value === "space" ? " " : value,
                    },
                  }))
                }
              />
              <NumberField
                id="input-trigger-count"
                label={t("features.trailingCount")}
                value={config.input.trailingTriggerCount}
                onChange={(trailingTriggerCount) =>
                  void onPatch((current) => ({
                    input: { ...current.input, trailingTriggerCount },
                  }))
                }
              />
              <NumberField
                id="input-trigger-timeout"
                label={t("features.trailingTimeout")}
                value={config.input.trailingTriggerTimeoutMs}
                onChange={(trailingTriggerTimeoutMs) =>
                  void onPatch((current) => ({
                    input: { ...current.input, trailingTriggerTimeoutMs },
                  }))
                }
              />
            </div>
            <Toggle
              checked={config.input.showTargetBar}
              label={t("features.targetBar")}
              onChange={(showTargetBar) =>
                void onPatch((current) => ({
                  input: { ...current.input, showTargetBar },
                }))
              }
            />
            <JsonField
              label={t("features.languageAliases")}
              value={config.input.languageAliases}
              onChange={(languageAliases) =>
                void onPatch((current) => ({
                  input: { ...current.input, languageAliases },
                }))
              }
            />
          </div>
        </details>
      </Card>

      <Card title={t("features.hover")}>
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.hoverDesc")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.hover.enabled}
                label={t("features.enableHover")}
                onChange={(enabled) =>
                  void onPatch({ hover: { ...config.hover, enabled } })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="hover-key">{t("features.holdKey")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="hover-key"
                value={config.hover.holdKey}
                disabled={!config.hover.enabled}
                options={["Alt", "Ctrl", "Shift"].map((key) => ({
                  value: key,
                  label: key,
                }))}
                onChange={(holdKey) =>
                  void onPatch({
                    hover: {
                      ...config.hover,
                      holdKey: holdKey as "Alt" | "Ctrl" | "Shift",
                    },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.hoverDirectDesc")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.hoverTranslateDirectly}
                label={t("features.hoverDirect")}
                onChange={(hoverTranslateDirectly) =>
                  void onPatch({ hoverTranslateDirectly })
                }
              />
            </div>
          </div>
        </div>
      </Card>

      <Card
        title={t("features.toolsTitle")}
        actions={
          <Button
            onClick={() =>
              void browser.tabs.create({
                url: browser.runtime.getURL("src/pdf/index.html"),
              })
            }
          >
            {t("features.openPdfReader")}
          </Button>
        }
      >
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.pdfAutoOpen")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.pdf.interceptLinks}
                label={t("features.pdfAutoOpen")}
                onChange={(interceptLinks) =>
                  void onPatch({ pdf: { ...config.pdf, interceptLinks } })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="pdf-mode">{t("features.pdfMode")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="pdf-mode"
                value={config.pdf.mode}
                options={[
                  { value: "dual", label: t("mode.dual") },
                  { value: "translation", label: t("mode.translation") },
                ]}
                onChange={(mode) =>
                  void onPatch({
                    pdf: {
                      ...config.pdf,
                      mode: mode as KConfig["pdf"]["mode"],
                    },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.sidePanelEnableDesc")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.sidePanel.enabled}
                label={t("features.enableSidePanel")}
                onChange={(enabled) =>
                  void onPatch({
                    sidePanel: { ...config.sidePanel, enabled },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="side-panel-language">
                {t("features.sidePanelTargetLang")}
              </label>
            </div>
            <div class="setting-row-control">
              <Select
                id="side-panel-language"
                value={config.sidePanel.targetLanguage ?? ""}
                options={targetLanguageOptions}
                onChange={(targetLanguage) =>
                  void onPatch({
                    sidePanel: {
                      ...config.sidePanel,
                      targetLanguage: (targetLanguage || undefined) as
                        | LangCode
                        | undefined,
                    },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("features.searchEnhancement")}</span>
              <small>{t("features.searchEnhancementDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.searchEnhancement.enabled}
                label={t("features.enableSearchEnhancement")}
                onChange={(enabled) =>
                  void onPatch({ searchEnhancement: { enabled } })
                }
              />
            </div>
          </div>
        </div>

        <details class="ui-disclosure">
          <summary>{t("features.toolsAdvancedDisclosure")}</summary>
          <div class="ui-disclosure-body">
            <div class="form-grid two-columns">
              <Field label={t("features.sidePanelService")} htmlFor="side-panel-service">
                <Select
                  id="side-panel-service"
                  value={config.sidePanel.service ?? config.service}
                  options={serviceOptions}
                  onChange={(service) =>
                    void onPatch({
                      sidePanel: { ...config.sidePanel, service },
                    })
                  }
                />
              </Field>
              <NumberField
                id="side-panel-history"
                label={t("features.historyLimit")}
                value={config.sidePanel.historyLimit}
                onChange={(historyLimit) =>
                  void onPatch({
                    sidePanel: { ...config.sidePanel, historyLimit },
                  })
                }
              />
              <TextField
                id="pdf-theme"
                label={t("features.pdfTheme")}
                value={config.pdf.theme}
                onChange={(theme) =>
                  void onPatch({ pdf: { ...config.pdf, theme } })
                }
              />
              <Field label={t("features.aiWritingTargetLang")} htmlFor="ai-writing-language">
                <Select
                  id="ai-writing-language"
                  value={config.aiWriting.targetLanguage ?? ""}
                  options={targetLanguageOptions}
                  onChange={(targetLanguage) =>
                    void onPatch({
                      aiWriting: {
                        ...config.aiWriting,
                        targetLanguage: (targetLanguage || undefined) as
                          | LangCode
                          | undefined,
                      },
                    })
                  }
                />
              </Field>
            </div>
            <Toggle
              checked={config.aiWriting.enabled}
              label={t("features.enableAiWriting")}
              onChange={(enabled) =>
                void onPatch({ aiWriting: { ...config.aiWriting, enabled } })
              }
            />
            {(
              [
                ["summarize", "features.promptSummarize"],
                ["polish", "features.promptPolish"],
                ["translate", "features.promptTranslate"],
                ["suggestions", "features.promptSuggestions"],
              ] as const
            ).map(([key, label]) => (
              <Field key={key} label={t(label)} htmlFor={`ai-prompt-${key}`}>
                <textarea
                  id={`ai-prompt-${key}`}
                  value={config.aiWriting.prompts[key]}
                  onInput={(event) =>
                    void onPatch((current) => ({
                      aiWriting: {
                        ...current.aiWriting,
                        prompts: {
                          ...current.aiWriting.prompts,
                          [key]: event.currentTarget.value,
                        },
                      },
                    }))
                  }
                />
              </Field>
            ))}
          </div>
        </details>
      </Card>
    </>
  );
}

/** Auto-translate site/language lists + advanced pattern & global CSS overrides. */
export function LanguageRuleCards({
  config,
  onPatch,
}: ExpandedPanelProps): preact.JSX.Element {
  return (
    <>
      <Card
        title={t("rules.allowBlockTitle")}
        subtitle={t("rules.allowBlockSubtitle")}
      >
        <div class="form-grid two-columns">
          <Field label={t("rules.alwaysSites")} htmlFor="always-sites">
            <DraftLinesTextarea
              id="always-sites"
              placeholder={"github.com\nnews.ycombinator.com"}
              values={config.alwaysTranslateSites}
              onCommit={(alwaysTranslateSites) =>
                void onPatch({ alwaysTranslateSites })
              }
            />
          </Field>
          <Field label={t("rules.neverSites")} htmlFor="never-sites">
            <DraftLinesTextarea
              id="never-sites"
              placeholder={"localhost\n127.0.0.1"}
              values={config.neverTranslateSites}
              onCommit={(neverTranslateSites) =>
                void onPatch({ neverTranslateSites })
              }
            />
          </Field>
          <DraftLanguagesInput
            id="always-languages"
            label={t("rules.alwaysLanguages")}
            values={config.alwaysTranslateLangs}
            onCommit={(alwaysTranslateLangs) =>
              void onPatch({ alwaysTranslateLangs })
            }
          />
          <DraftLanguagesInput
            id="never-languages"
            label={t("rules.neverLanguages")}
            values={config.neverTranslateLangs}
            onCommit={(neverTranslateLangs) =>
              void onPatch({ neverTranslateLangs })
            }
          />
        </div>
      </Card>

      <Card title={t("rules.globalCss")}>
        <div class="form-stack">
          <textarea
            class="rules-editor rules-editor-short"
            aria-label={t("rules.globalCss")}
            placeholder=".imt-target { opacity: 0.92; }"
            spellcheck={false}
            value={config.globalCustomCss}
            onInput={(event) =>
              void onPatch({ globalCustomCss: event.currentTarget.value })
            }
          />
          <details class="ui-disclosure">
            <summary>{t("rules.advancedPatternsDisclosure")}</summary>
            <div class="ui-disclosure-body">
              <JsonField
                label={t("rules.modeByLanguage")}
                value={config.translationModeLanguagePattern}
                onChange={(translationModeLanguagePattern) =>
                  void onPatch({ translationModeLanguagePattern })
                }
              />
              <JsonField
                label={t("rules.modeByUrl")}
                value={config.translationModeUrlPattern}
                onChange={(translationModeUrlPattern) =>
                  void onPatch({ translationModeUrlPattern })
                }
              />
              <JsonField
                label={t("rules.themePatterns")}
                value={config.translationThemePatterns}
                onChange={(translationThemePatterns) =>
                  void onPatch({ translationThemePatterns })
                }
              />
            </div>
          </details>
        </div>
      </Card>
    </>
  );
}

const VALID_LANG_CODES = new Set<string>(LANGUAGE_CODES);

function parseValidLanguages(raw: string): LangCode[] | null {
  const tokens = raw
    .split(/[,\s]+/)
    .map((language) => language.trim())
    .filter(Boolean);
  if (
    tokens.some(
      (token) => token.length < 2 || !VALID_LANG_CODES.has(token),
    )
  ) {
    return null;
  }
  return tokens as LangCode[];
}

function DraftLinesTextarea({
  id,
  placeholder,
  values,
  onCommit,
}: {
  id: string;
  placeholder?: string;
  values: readonly string[];
  onCommit: (next: string[]) => void;
}): preact.JSX.Element {
  const externalValue = values.join("\n");
  const [draft, setDraft] = useState(externalValue);
  const focusedRef = useRef(false);
  const lastExternalRef = useRef(externalValue);
  const lastCommittedRef = useRef(externalValue);

  useEffect(() => {
    if (externalValue !== lastExternalRef.current) {
      lastExternalRef.current = externalValue;
      if (!focusedRef.current && externalValue !== lastCommittedRef.current) {
        setDraft(externalValue);
      }
    }
  }, [externalValue]);

  const commit = (raw: string, normalize: boolean): void => {
    const parsed = lines(raw);
    const serialized = parsed.join("\n");
    lastCommittedRef.current = serialized;
    onCommit(parsed);
    if (normalize) setDraft(serialized);
  };

  return (
    <textarea
      id={id}
      placeholder={placeholder}
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onInput={(event) => {
        const next = event.currentTarget.value;
        setDraft(next);
        commit(next, false);
      }}
      onBlur={() => {
        focusedRef.current = false;
        commit(draft, true);
      }}
    />
  );
}

function DraftLanguagesInput({
  id,
  label,
  values,
  onCommit,
}: {
  id: string;
  label: string;
  values: readonly LangCode[];
  onCommit: (next: LangCode[]) => void;
}): preact.JSX.Element {
  const externalValue = values.join(", ");
  const [draft, setDraft] = useState(externalValue);
  const [invalid, setInvalid] = useState(false);
  const focusedRef = useRef(false);
  const lastExternalRef = useRef(externalValue);
  const lastCommittedRef = useRef(externalValue);

  useEffect(() => {
    if (externalValue !== lastExternalRef.current) {
      lastExternalRef.current = externalValue;
      if (!focusedRef.current && externalValue !== lastCommittedRef.current) {
        setDraft(externalValue);
        setInvalid(false);
      }
    }
  }, [externalValue]);

  const commit = (raw: string, normalize: boolean): void => {
    const parsed = parseValidLanguages(raw);
    if (!parsed) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const serialized = parsed.join(", ");
    lastCommittedRef.current = serialized;
    onCommit(parsed);
    if (normalize) setDraft(serialized);
  };

  return (
    <Field
      label={label}
      htmlFor={id}
      hint={invalid ? t("rules.invalidLangCodeHint") : undefined}
    >
      <input
        id={id}
        type="text"
        class={invalid ? "json-invalid" : undefined}
        value={draft}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onInput={(event) => {
          const next = event.currentTarget.value;
          setDraft(next);
          commit(next, false);
        }}
        onBlur={() => {
          focusedRef.current = false;
          commit(draft, true);
        }}
      />
    </Field>
  );
}

function TextField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}): preact.JSX.Element {
  return (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        type="text"
        value={value}
        onInput={(event) => onChange(event.currentTarget.value)}
      />
    </Field>
  );
}

function NumberField({
  id,
  label,
  value,
  onChange,
}: {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
}): preact.JSX.Element {
  return (
    <Field label={label} htmlFor={id}>
      <input
        id={id}
        type="number"
        min="1"
        value={value}
        onInput={(event) => {
          const number = Number(event.currentTarget.value);
          if (Number.isInteger(number) && number > 0) onChange(number);
        }}
      />
    </Field>
  );
}

function JsonField<T extends object>({
  label,
  value,
  onChange,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
}): preact.JSX.Element {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  const [invalid, setInvalid] = useState(false);
  return (
    <Field label={label}>
      <textarea
        class={invalid ? "json-invalid" : ""}
        aria-label={label}
        spellcheck={false}
        value={text}
        onInput={(event) => {
          const next = event.currentTarget.value;
          setText(next);
          try {
            const parsed: unknown = JSON.parse(next);
            if (isRecord(parsed)) {
              setInvalid(false);
              onChange(parsed as T);
            } else {
              setInvalid(true);
            }
          } catch {
            setInvalid(true);
          }
        }}
      />
    </Field>
  );
}

function HexColorField({
  id,
  label,
  pickerLabel,
  value,
  fallback,
  onChange,
}: {
  id: string;
  label: string;
  pickerLabel: string;
  value: string;
  fallback: string;
  onChange: (hex: string) => void;
}): preact.JSX.Element {
  const [draft, setDraft] = useState(value);
  const valid = /^#[0-9a-f]{6}$/i.test(draft);
  return (
    <Field label={label} htmlFor={id}>
      <div class="color-input-row">
        <input
          type="color"
          aria-label={pickerLabel}
          value={normalizeHex(value, fallback)}
          onInput={(e) => {
            const next = e.currentTarget.value;
            setDraft(next);
            onChange(next);
          }}
        />
        <input
          id={id}
          type="text"
          class={valid ? "" : "json-invalid"}
          value={draft}
          onInput={(e) => {
            const next = e.currentTarget.value.trim();
            setDraft(next);
            if (/^#[0-9a-f]{6}$/i.test(next)) {
              onChange(next);
            }
          }}
        />
      </div>
    </Field>
  );
}

function patchSubtitle(
  onPatch: KConfigUpdater,
  patch: Partial<KConfig["subtitle"]>,
): void {
  void onPatch((current) => ({
    subtitle: { ...current.subtitle, ...patch },
  })).catch(console.error);
}

function lines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeHex(hex: string, fallback: string): string {
  return /^#[0-9a-f]{6}$/i.test(hex) ? hex : fallback;
}

function hexToRgba(hex: string, opacity: number): string {
  const clean = normalizeHex(hex, "#080808").slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, opacity))})`;
}

export type { PatternModeConfig, TranslationThemePatterns };
