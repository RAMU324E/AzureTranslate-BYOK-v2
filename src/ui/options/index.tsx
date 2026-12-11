import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import browser from "webextension-polyfill";

import { builtinRules } from "../../background/rules/builtin-rules";
import { SUBTITLE_ADAPTERS } from "../../content/features/subtitle/adapters";
import { DEFAULT_SERVICES } from "../../shared/config";
import { BUILTIN_MANGA_DOMAINS } from "../../shared/manga-sites";
import {
  PROMPT_PRESETS,
  STARTER_GLOSSARY_PACKS,
  type PromptPresetId,
} from "../../shared/prompt-presets";
import {
  createService,
  DEFAULT_PROMPTS,
  getModels,
  serviceFields,
  type ServiceFieldDescriptor,
} from "../../background/services";
import type { KConfig } from "../../shared/k-types";
import { LANGUAGE_CODES } from "../../shared/lang";
import {
  sendToBackground,
  type ServiceTestResult,
} from "../../shared/messages";
import type {
  JsonValue,
  LangCode,
  Rule,
  ServiceConfig,
  TranslationMode,
} from "../../shared/types";
import { Button, Card, Field, Select, Toggle } from "../shared/components";
import {
  parseImportedConfig,
  serializeConfig,
} from "../shared/config-transfer";
import {
  currentUiLocale,
  glossaryPackDescription,
  glossaryPackLabel,
  languageName,
  promptPresetDescription,
  promptPresetLabel,
  serviceName,
  setUiLocaleOverride,
  t,
  type I18nKey,
} from "../shared/i18n";
import { useKConfig, type KConfigUpdater } from "../shared/k-config";
import {
  clearCache,
  getBrowserCommandBindings,
  getCacheCount,
  testServiceConnection,
} from "../shared/runtime";
import { applyUiTheme, type UiTheme } from "../shared/theme";
import {
  ExpandedFeatureCards,
  LanguageRuleCards,
  VideoSubtitlePanel,
} from "./expanded-panels";
import { MangaPanel } from "./manga-panel";
import "../shared/styles.css";
import "./options.css";

type TabId =
  | "basic"
  | "services"
  | "manga"
  | "video"
  | "features"
  | "rules"
  | "glossary"
  | "shortcuts"
  | "data";

const tabs: readonly { id: TabId; labelKey: I18nKey }[] = [
  { id: "basic", labelKey: "tab.basic" },
  { id: "services", labelKey: "tab.services" },
  { id: "manga", labelKey: "tab.manga" },
  { id: "video", labelKey: "tab.video" },
  { id: "features", labelKey: "tab.features" },
  { id: "rules", labelKey: "tab.rules" },
  { id: "glossary", labelKey: "tab.glossary" },
  { id: "shortcuts", labelKey: "tab.shortcuts" },
  { id: "data", labelKey: "tab.data" },
];

function tabLabel(tab: (typeof tabs)[number]): string {
  return t(tab.labelKey);
}

function tabFromHash(): TabId {
  const candidate = window.location.hash.slice(1) as TabId;
  return tabs.some((tab) => tab.id === candidate) ? candidate : "basic";
}

function TabIcon({ id }: { id: TabId }): preact.JSX.Element {
  const props = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.8",
    "stroke-linecap": "round" as const,
    "stroke-linejoin": "round" as const,
    "aria-hidden": true,
  };
  switch (id) {
    case "basic":
      return (
        <svg {...props}>
          <line x1="4" y1="6" x2="20" y2="6" />
          <line x1="4" y1="12" x2="20" y2="12" />
          <line x1="4" y1="18" x2="20" y2="18" />
          <circle cx="9" cy="6" r="2" fill="currentColor" />
          <circle cx="15" cy="12" r="2" fill="currentColor" />
          <circle cx="10" cy="18" r="2" fill="currentColor" />
        </svg>
      );
    case "services":
      return (
        <svg {...props}>
          <path d="M12 2L2 7l10 5 10-5-10-5z" />
          <path d="M2 17l10 5 10-5" />
          <path d="M2 12l10 5 10-5" />
        </svg>
      );
    case "manga":
      return (
        <svg {...props}>
          <rect x="3" y="3" width="18" height="18" rx="2" />
          <circle cx="8.5" cy="8.5" r="1.5" />
          <path d="M21 15l-5-5L5 21" />
        </svg>
      );
    case "video":
      return (
        <svg {...props}>
          <rect x="2" y="4" width="20" height="14" rx="2" />
          <polygon points="10,8 15,11 10,14" fill="currentColor" stroke="none" />
          <line x1="7" y1="21" x2="17" y2="21" />
        </svg>
      );
    case "features":
      return (
        <svg {...props}>
          <path d="M4 4l7 17 2.5-6.5L20 12 4 4z" />
        </svg>
      );
    case "rules":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="9" />
          <line x1="3" y1="12" x2="21" y2="12" />
          <path d="M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
        </svg>
      );
    case "glossary":
      return (
        <svg {...props}>
          <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" />
          <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" />
        </svg>
      );
    case "shortcuts":
      return (
        <svg {...props}>
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <line x1="6" y1="9" x2="6.01" y2="9" />
          <line x1="10" y1="9" x2="10.01" y2="9" />
          <line x1="14" y1="9" x2="14.01" y2="9" />
          <line x1="18" y1="9" x2="18.01" y2="9" />
          <line x1="7" y1="15" x2="17" y2="15" />
        </svg>
      );
    case "data":
      return (
        <svg {...props}>
          <ellipse cx="12" cy="5" rx="8" ry="3" />
          <path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5" />
          <path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3" />
        </svg>
      );
  }
}

export function Options(): preact.JSX.Element {
  const [activeTab, setActiveTab] = useState<TabId>(tabFromHash);
  const { config, error, updateConfig } = useKConfig();

  useEffect(() => {
    const updateFromHash = (): void => setActiveTab(tabFromHash());
    window.addEventListener("hashchange", updateFromHash);
    return () => window.removeEventListener("hashchange", updateFromHash);
  }, []);

  const uiTheme = (config as { uiTheme?: UiTheme } | undefined)?.uiTheme;
  useEffect(() => {
    applyUiTheme(uiTheme);
  }, [uiTheme]);

  if (!config) {
    return (
      <main class="options-loading">
        <p class={error ? "ui-status ui-status-error" : "ui-status"}>
          {error ? t("common.saveFailed") : t("common.loading")}
        </p>
      </main>
    );
  }

  setUiLocaleOverride(config.uiLanguage);
  const currentLocale = currentUiLocale();
  if (typeof document !== "undefined") {
    document.title = t("options.title");
    document.documentElement.lang = currentLocale;
  }
  const currentTab = tabs.find((tab) => tab.id === activeTab)!;
  const currentTheme: UiTheme = uiTheme ?? "system";

  return (
    <main class="options-shell">
      <aside class="options-sidebar">
        <div class="options-brand">
          <img
            class="options-brand-icon"
            src="icons/icon-48.png"
            alt=""
            width="26"
            height="26"
          />
          <div class="options-brand-text">
            <h1>{t("app.name")}</h1>
            <span class="options-brand-ver">v0.1</span>
          </div>
        </div>
        <nav role="tablist" aria-label={t("options.title")}>
          {tabs.map((tab) => (
            <button
              key={tab.id}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              aria-controls={`panel-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
            >
              <TabIcon id={tab.id} />
              <span>{tabLabel(tab)}</span>
            </button>
          ))}
        </nav>

        <div class="sidebar-theme-footer">
          <div
            class="sidebar-theme-switch"
            role="group"
            aria-label={t("options.uiTheme")}
          >
            {(
              [
                ["system", "common.auto"],
                ["light", "uiTheme.light"],
                ["dark", "uiTheme.dark"],
              ] as const
            ).map(([mode, labelKey]) => (
              <button
                key={mode}
                type="button"
                aria-pressed={currentTheme === mode}
                onClick={() =>
                  save(updateConfig, {
                    uiTheme: mode,
                  } as Partial<Omit<KConfig, "version">>)
                }
              >
                {t(labelKey)}
              </button>
            ))}
          </div>
        </div>
      </aside>

      <div
        id={`panel-${activeTab}`}
        class="options-content"
        role="tabpanel"
        aria-labelledby={`tab-${activeTab}`}
      >
        <header class="options-content-header">
          <h2>{tabLabel(currentTab)}</h2>
          <div class="inline-actions">
            {error && (
              <p role="alert" class="ui-status ui-status-error">
                {t("common.saveFailed")}
              </p>
            )}
            <button
              type="button"
              class="ui-button ui-button-secondary"
              style={{
                minHeight: "28px",
                padding: "0 10px",
                fontSize: "12px",
                gap: "4px",
              }}
              aria-label={t("options.toggleLanguage")}
              title={t("options.toggleLanguage")}
              onClick={() =>
                save(updateConfig, {
                  uiLanguage: currentLocale === "en" ? "zh-CN" : "en",
                })
              }
            >
              <span
                style={{
                  opacity: currentLocale === "en" ? 0.55 : 1,
                  fontWeight: currentLocale === "en" ? 450 : 650,
                }}
              >
                中
              </span>
              <span style={{ opacity: 0.4 }}>/</span>
              <span
                style={{
                  opacity: currentLocale === "en" ? 1 : 0.55,
                  fontWeight: currentLocale === "en" ? 650 : 450,
                }}
              >
                EN
              </span>
            </button>
          </div>
        </header>
        {activeTab === "basic" && (
          <BasicPanel config={config} onPatch={updateConfig} />
        )}
        {activeTab === "services" && (
          <ServicesPanel config={config} onPatch={updateConfig} />
        )}
        {activeTab === "manga" && (
          <MangaPanel config={config} onPatch={updateConfig} />
        )}
        {activeTab === "video" && (
          <VideoSubtitlePanel config={config} onPatch={updateConfig} />
        )}
        {activeTab === "features" && (
          <FeaturesPanel config={config} onPatch={updateConfig} />
        )}
        {activeTab === "rules" && (
          <RulesPanel config={config} onPatch={updateConfig} />
        )}
        {activeTab === "glossary" && (
          <GlossaryPanel config={config} onPatch={updateConfig} />
        )}
        {activeTab === "shortcuts" && <ShortcutsPanel />}
        {activeTab === "data" && (
          <DataPanel config={config} onPatch={updateConfig} />
        )}
      </div>
    </main>
  );
}

interface PanelProps {
  config: KConfig;
  onPatch: KConfigUpdater;
}

const CURATED_THEMES: readonly (readonly [string, I18nKey])[] = [
  ["none", "theme.none"],
  ["underline", "theme.underline"],
  ["dashed", "theme.dashed"],
  ["thinDashed", "theme.thinDashed"],
  ["wavy", "theme.wavy"],
  ["highlight", "theme.highlight"],
  ["marker", "theme.marker"],
  ["paper", "theme.paper"],
  ["blockquote", "theme.blockquote"],
  ["solidBorder", "theme.solidBorder"],
  ["weakening", "theme.weakening"],
  ["grey", "theme.grey"],
  ["blur", "theme.blur"],
];

function BasicPanel({ config, onPatch }: PanelProps): preact.JSX.Element {
  const languageOptions = LANGUAGE_CODES.map((code) => ({
    value: code,
    label: languageName(code),
  }));
  const targetLanguageOptions = languageOptions.filter(
    (option) => option.value !== "auto",
  );
  const currentTheme: UiTheme =
    (config as { uiTheme?: UiTheme }).uiTheme ?? "system";

  return (
    <div class="options-stack">
      <Card title={t("basic.languageAndDisplay")}>
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="ui-language">{t("basic.uiLanguage")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="ui-language"
                value={config.uiLanguage}
                options={[
                  { value: "auto", label: t("common.auto") },
                  { value: "zh-CN", label: "简体中文" },
                  { value: "zh-TW", label: "繁體中文" },
                  { value: "ja", label: "日本語" },
                  { value: "en", label: "English" },
                ]}
                onChange={(uiLanguage) =>
                  save(onPatch, {
                    uiLanguage: uiLanguage as KConfig["uiLanguage"],
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("basic.appearanceTheme")}</span>
              <small>{t("basic.appearanceThemeDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <div
                class="segmented"
                role="group"
                aria-label={t("basic.appearanceTheme")}
              >
                {(
                  [
                    ["system", "uiTheme.system"],
                    ["light", "uiTheme.light"],
                    ["dark", "uiTheme.dark"],
                  ] as const
                ).map(([mode, labelKey]) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={currentTheme === mode}
                    onClick={() =>
                      save(onPatch, {
                        uiTheme: mode,
                      } as Partial<Omit<KConfig, "version">>)
                    }
                  >
                    {t(labelKey)}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="target-language">{t("basic.targetLanguage")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="target-language"
                value={config.targetLanguage}
                options={targetLanguageOptions}
                onChange={(value) =>
                  save(onPatch, { targetLanguage: value as LangCode })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="source-language">{t("basic.sourceLanguage")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="source-language"
                value={config.sourceLanguage}
                options={languageOptions}
                onChange={(value) =>
                  save(onPatch, { sourceLanguage: value as LangCode })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("popup.mode")}</span>
            </div>
            <div class="setting-row-control-compact">
              <div class="segmented options-segmented" role="group">
                {(["dual", "translation"] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={config.translationMode === mode}
                    onClick={() =>
                      save(onPatch, {
                        translationMode: mode as TranslationMode,
                      })
                    }
                  >
                    {t(mode === "dual" ? "mode.dual" : "mode.translation")}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="prompt-preset">{t("basic.promptPreset")}</label>
              <small>
                {(() => {
                  const preset =
                    ((config as { promptPreset?: PromptPresetId })
                      .promptPreset ?? "auto");
                  if (preset === "auto") {
                    return t("preset.autoDesc");
                  }
                  return promptPresetDescription(preset);
                })()}
              </small>
            </div>
            <div class="setting-row-control">
              <Select
                id="prompt-preset"
                value={
                  (config as { promptPreset?: PromptPresetId }).promptPreset ??
                  "auto"
                }
                options={[
                  { value: "auto", label: t("preset.auto") },
                  ...PROMPT_PRESETS.map((preset) => ({
                    value: preset.id,
                    label: promptPresetLabel(preset.id),
                  })),
                ]}
                onChange={(promptPreset) =>
                  save(onPatch, {
                    promptPreset: promptPreset as PromptPresetId,
                  } as Partial<Omit<KConfig, "version">>)
                }
              />
            </div>
          </div>
        </div>
      </Card>

      <Card title={t("basic.theme")}>
        <div class="theme-picker">
          {CURATED_THEMES.map(([theme, labelKey]) => (
            <button
              key={theme}
              type="button"
              class="theme-choice"
              aria-pressed={config.theme === theme}
              onClick={() => save(onPatch, { theme })}
            >
              <span class={`theme-swatch theme-${theme}`} aria-hidden="true">
                Aa
              </span>
              <span>{t(labelKey)}</span>
            </button>
          ))}
        </div>
        <div class="theme-preview-box">
          <p class="theme-preview-orig">
            Clean typography makes reading across languages calm and effortless.
          </p>
          <p
            class={`theme-preview theme-${config.theme}`}
            style={{
              fontFamily: config.font || "inherit",
              fontSize: config.translationFontSize
                ? String(config.translationFontSize)
                : undefined,
              color: config.translationColor || undefined,
              lineHeight: config.translationLineHeight
                ? String(config.translationLineHeight)
                : undefined,
            }}
          >
            {t("basic.themePreview")}
          </p>
        </div>

        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="translation-font">{t("basic.font")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="translation-font"
                value={config.font || ""}
                options={[
                  { value: "", label: t("basic.followPageFont") },
                  { value: "system-ui", label: t("basic.systemFont") },
                  { value: "PingFang SC", label: t("basic.chineseFont") },
                  { value: "serif", label: t("basic.serifFont") },
                  { value: "monospace", label: t("basic.monospaceFont") },
                ]}
                onChange={(font) => save(onPatch, { font: font || undefined })}
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("basic.translationMask")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.translationMask}
                label={t("basic.translationMaskToggle")}
                onChange={(translationMask) =>
                  save(onPatch, { translationMask })
                }
              />
            </div>
          </div>
        </div>

        <details class="ui-disclosure">
          <summary>{t("basic.typographyDisclosure")}</summary>
          <div class="ui-disclosure-body">
            <div class="form-grid three-columns">
              <Field
                label={t("basic.translationFontSize")}
                htmlFor="translation-font-size"
              >
                <input
                  id="translation-font-size"
                  type="text"
                  placeholder={t("basic.placeholderFollowPage")}
                  value={String(config.translationFontSize ?? "")}
                  onInput={(e) =>
                    save(onPatch, {
                      translationFontSize: e.currentTarget.value || undefined,
                    })
                  }
                />
              </Field>
              <Field
                label={t("basic.translationColor")}
                htmlFor="translation-color"
              >
                <input
                  id="translation-color"
                  type="text"
                  placeholder={t("basic.placeholderFollowTheme")}
                  value={config.translationColor ?? ""}
                  onInput={(e) =>
                    save(onPatch, {
                      translationColor: e.currentTarget.value || undefined,
                    })
                  }
                />
              </Field>
              <Field
                label={t("basic.translationLineHeight")}
                htmlFor="translation-line-height"
              >
                <input
                  id="translation-line-height"
                  type="text"
                  placeholder={t("basic.placeholderFollowPage")}
                  value={String(config.translationLineHeight ?? "")}
                  onInput={(e) =>
                    save(onPatch, {
                      translationLineHeight: e.currentTarget.value || undefined,
                    })
                  }
                />
              </Field>
            </div>
          </div>
        </details>
      </Card>

      <Card title={t("basic.floatBallAndPolicy")}>
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("basic.floatBall")}</span>
              <small>{t("basic.floatBallDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.floatBall.enabled}
                label={t("common.enabled")}
                onChange={(enabled) =>
                  save(onPatch, {
                    floatBall: { ...config.floatBall, enabled },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="float-position">{t("basic.floatBallPosition")}</label>
            </div>
            <div class="setting-row-control">
              <Select
                id="float-position"
                value={config.floatBall.position}
                disabled={!config.floatBall.enabled}
                options={[
                  { value: "left", label: t("position.left") },
                  { value: "right", label: t("position.right") },
                ]}
                onChange={(position) =>
                  save(onPatch, {
                    floatBall: {
                      ...config.floatBall,
                      position: position as "left" | "right",
                    },
                  })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("basic.translateMainOnly")}</span>
              <small>{t("basic.translateMainOnlyDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.translateMainOnly}
                label={t("basic.translateMainOnlyToggle")}
                onChange={(translateMainOnly) =>
                  save(onPatch, { translateMainOnly })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("basic.translateToPageEnd")}</span>
              <small>{t("basic.translateToPageEndDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.translateToPageEndImmediately}
                label={t("basic.translateToPageEnd")}
                onChange={(translateToPageEndImmediately) =>
                  save(onPatch, { translateToPageEndImmediately })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("basic.enableEditTranslation")}</span>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.enableEditTranslation}
                label={t("basic.enableEditTranslationToggle")}
                onChange={(enableEditTranslation) =>
                  save(onPatch, { enableEditTranslation })
                }
              />
            </div>
          </div>
        </div>

        <details class="ui-disclosure">
          <summary>{t("basic.scanAdvancedDisclosure")}</summary>
          <div class="ui-disclosure-body">
            <div class="form-grid three-columns">
              {(() => {
                const activeSvc = config.services[config.service];
                if (!activeSvc) return null;
                const defaultLimit =
                  config.service === "google" || config.service === "bing"
                    ? { concurrency: "4", rps: "5" }
                    : { concurrency: "2", rps: "2" };
                const patchActiveRate = (
                  patch: Partial<{ concurrency: number; rps: number }>,
                ): void => {
                  save(onPatch, (current) => {
                    const curSvc = current.services[current.service];
                    if (!curSvc) return {};
                    const merged = { ...curSvc.rateLimit, ...patch };
                    if (!merged.concurrency) delete merged.concurrency;
                    if (!merged.rps) delete merged.rps;
                    return {
                      services: {
                        ...current.services,
                        [current.service]: {
                          ...curSvc,
                          rateLimit:
                            Object.keys(merged).length > 0 ? merged : undefined,
                        },
                      },
                    };
                  });
                };
                return (
                  <>
                    <Field
                      label={`${t("services.concurrency")} (${serviceName(config.service)})`}
                      htmlFor="basic-service-concurrency"
                    >
                      <input
                        id="basic-service-concurrency"
                        type="number"
                        min="1"
                        step="1"
                        placeholder={defaultLimit.concurrency}
                        value={
                          activeSvc.rateLimit?.concurrency !== undefined
                            ? String(activeSvc.rateLimit.concurrency)
                            : ""
                        }
                        onInput={(e) => {
                          const raw = e.currentTarget.value.trim();
                          if (!raw) {
                            patchActiveRate({ concurrency: undefined });
                            return;
                          }
                          const v = Number(raw);
                          if (Number.isInteger(v) && v > 0) {
                            patchActiveRate({ concurrency: v });
                          }
                        }}
                      />
                    </Field>
                    <Field
                      label={`${t("services.rps")} (${serviceName(config.service)})`}
                      htmlFor="basic-service-rps"
                    >
                      <input
                        id="basic-service-rps"
                        type="number"
                        min="0.1"
                        step="0.5"
                        placeholder={defaultLimit.rps}
                        value={
                          activeSvc.rateLimit?.rps !== undefined
                            ? String(activeSvc.rateLimit.rps)
                            : ""
                        }
                        onInput={(e) => {
                          const raw = e.currentTarget.value.trim();
                          if (!raw) {
                            patchActiveRate({ rps: undefined });
                            return;
                          }
                          const v = Number(raw);
                          if (Number.isFinite(v) && v > 0) {
                            patchActiveRate({ rps: v });
                          }
                        }}
                      />
                    </Field>
                  </>
                );
              })()}
              <Field
                label={t("basic.immediateConcurrency")}
                htmlFor="immediate-concurrency"
              >
                <input
                  id="immediate-concurrency"
                  type="number"
                  min="1"
                  value={config.immediateTranslationConcurrency}
                  onInput={(e) => {
                    const v = Number(e.currentTarget.value);
                    if (Number.isInteger(v) && v > 0) {
                      save(onPatch, { immediateTranslationConcurrency: v });
                    }
                  }}
                />
              </Field>
              <Field
                label={t("basic.mainFrameMinTextCount")}
                htmlFor="main-frame-minimum"
              >
                <input
                  id="main-frame-minimum"
                  type="number"
                  min="0"
                  value={config.mainFrameMinTextCount}
                  onInput={(e) => {
                    const v = Number(e.currentTarget.value);
                    if (Number.isInteger(v) && v >= 0) {
                      save(onPatch, { mainFrameMinTextCount: v });
                    }
                  }}
                />
              </Field>
              <Field
                label={t("basic.contextWordLimit")}
                htmlFor="context-word-limit"
              >
                <input
                  id="context-word-limit"
                  type="number"
                  min="1"
                  value={config.contextWordLimit}
                  onInput={(e) => {
                    const v = Number(e.currentTarget.value);
                    if (Number.isInteger(v) && v > 0) {
                      save(onPatch, { contextWordLimit: v });
                    }
                  }}
                />
              </Field>
            </div>
          </div>
        </details>
      </Card>
    </div>
  );
}

const PRIMARY_SERVICE_FIELDS = new Set<string>([
  "apiKey",
  "baseUrl",
  "model",
  "reasoningEffort",
  "reasoningEffortAssistant",
  "region",
  "appId",
  "secret",
  "deployment",
  "apiVersion",
  "formality",
  "method",
]);

const SERVICE_ORDER = [
  "openai-compatible",
  "openai-responses",
  "claude",
  "gemini",
  "google",
  "bing",
];

const LEGACY_PRESET_CLONES = new Set([
  "deepseek",
  "openrouter",
  "groq",
  "ollama",
  "custom-http",
]);

function isVisibleService(
  id: string,
  svc: ServiceConfig,
  activeWeb: string,
  activeManga: string,
): boolean {
  if (!LEGACY_PRESET_CLONES.has(id)) return true;
  return Boolean(
    svc.enabled ||
      svc.apiKey?.trim() ||
      svc.baseUrl?.trim() ||
      activeWeb === id ||
      activeManga === id,
  );
}

function sortServiceIds(ids: string[]): string[] {
  return [...ids].sort((a, b) => {
    const ia = SERVICE_ORDER.indexOf(a);
    const ib = SERVICE_ORDER.indexOf(b);
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    if (a.startsWith("custom-") && !b.startsWith("custom-")) {
      return -1;
    }
    if (!a.startsWith("custom-") && b.startsWith("custom-")) {
      return 1;
    }
    return a.localeCompare(b);
  });
}

type NewProfileKind =
  | "openai-compatible"
  | "openai-responses"
  | "claude"
  | "gemini";

function ServicesPanel({ config, onPatch }: PanelProps): preact.JSX.Element {
  const serviceIds = sortServiceIds(
    Object.entries(config.services)
      .filter(([id, svc]) =>
        isVisibleService(id, svc, config.service, config.manga.visionService),
      )
      .map(([id]) => id),
  );
  const [selectedService, setSelectedService] = useState(
    serviceIds.includes("openai-compatible")
      ? "openai-compatible"
      : (serviceIds[0] ?? ""),
  );
  const [newProfileKind, setNewProfileKind] =
    useState<NewProfileKind>("openai-compatible");
  const activeId = config.services[selectedService]
    ? selectedService
    : (serviceIds[0] ?? "");
  const service = config.services[activeId];

  const addCustomProfile = (): void => {
    const suffix = Date.now().toString(36).slice(-5);
    const prefix =
      newProfileKind === "openai-compatible"
        ? "custom-openai"
        : `custom-${newProfileKind}`;
    const id = `${prefix}-${suffix}`;
    const count =
      Object.keys(config.services).filter((s) => s.startsWith("custom-"))
        .length + 1;
    const defaults: Record<NewProfileKind, ServiceConfig> = {
      "openai-compatible": {
        kind: "openai-compatible",
        name: t("services.customNameOai", { count }),
        enabled: true,
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-4o-mini",
        reasoningEffort: "medium",
      },
      "openai-responses": {
        kind: "openai-responses",
        name: t("services.customNameResponses", { count }),
        enabled: true,
        baseUrl: "https://api.openai.com/v1",
        apiPath: "/responses",
        model: "gpt-5-mini",
        reasoningEffort: "medium",
      },
      claude: {
        kind: "claude",
        name: t("services.customNameClaude", { count }),
        enabled: true,
        baseUrl: "https://api.anthropic.com/v1",
        model: "claude-sonnet-4-20250514",
      },
      gemini: {
        kind: "gemini",
        name: t("services.customNameGemini", { count }),
        enabled: true,
        model: "gemini-2.5-flash",
        reasoningEffort: "medium",
      },
    };
    save(onPatch, (current) => ({
      services: {
        ...current.services,
        [id]: defaults[newProfileKind],
      },
    }));
    setSelectedService(id);
  };

  const deleteCustomProfile = (id: string): void => {
    if (id in DEFAULT_SERVICES) return;
    if (!window.confirm(t("services.deleteCustomConfirm"))) return;
    let fallbackService = "google";
    save(onPatch, (current) => {
      const next = { ...current.services };
      delete next[id];
      fallbackService =
        next.google && next.google.enabled !== false
          ? "google"
          : (Object.entries(next).find(([, svc]) => svc.enabled)?.[0] ??
              "google");
      return {
        services: next,
        service: current.service === id ? fallbackService : current.service,
        manga:
          current.manga.visionService === id
            ? { ...current.manga, visionService: "" }
            : current.manga,
      };
    });
    setSelectedService(fallbackService);
  };

  return (
    <div class="options-stack">
      <Card
        title={t("services.configured")}
        subtitle={t("services.configuredSubtitle")}
        actions={
          <div style={{ width: "168px" }}>
            <Select
              id="service-editor-select"
              ariaLabel={t("services.selectService")}
              value={activeId}
              options={serviceIds.map((serviceId) => ({
                value: serviceId,
                label:
                  (config.services[serviceId] as { name?: string })?.name ||
                  serviceName(serviceId),
              }))}
              onChange={setSelectedService}
            />
          </div>
        }
      >
        <div class="service-pill-bar">
          {serviceIds.map((id) => {
            const svc = config.services[id]!;
            const label =
              (svc as { name?: string }).name || serviceName(id);
            const hasConfig = Boolean(svc.enabled || svc.apiKey);
            return (
              <button
                key={id}
                type="button"
                class="service-pill"
                aria-pressed={activeId === id}
                onClick={() => setSelectedService(id)}
              >
                {hasConfig && <span class="service-pill-dot" />}
                <span>{label}</span>
                {config.service === id && (
                  <span class="service-pill-badge">{t("services.badgeWeb")}</span>
                )}
                {config.manga.visionService === id && (
                  <span class="service-pill-badge">{t("services.badgeManga")}</span>
                )}
              </button>
            );
          })}
        </div>
        <div class="inline-actions" style={{ marginTop: "10px" }}>
          <div style={{ width: "172px" }}>
            <Select
              id="new-profile-kind"
              ariaLabel={t("services.newProfileProtocol")}
              value={newProfileKind}
              options={[
                { value: "openai-compatible", label: t("services.protocolOpenAICompat") },
                { value: "openai-responses", label: t("services.protocolOpenAIResponses") },
                { value: "claude", label: t("service.claude") },
                { value: "gemini", label: t("service.gemini") },
              ]}
              onChange={(v) => setNewProfileKind(v as NewProfileKind)}
            />
          </div>
          <Button onClick={addCustomProfile}>{t("services.addCustomProfile")}</Button>
        </div>
      </Card>

      {service ? (
        <ServiceCard
          key={activeId}
          serviceId={activeId}
          service={service}
          isDefaultWeb={config.service === activeId}
          isDefaultManga={config.manga.visionService === activeId}
          isCustom={!(activeId in DEFAULT_SERVICES)}
          from={config.sourceLanguage}
          to={config.targetLanguage}
          onPatch={onPatch}
          onDelete={() => deleteCustomProfile(activeId)}
        />
      ) : null}
    </div>
  );
}

interface ServiceCardProps {
  serviceId: string;
  service: ServiceConfig;
  isDefaultWeb: boolean;
  isDefaultManga: boolean;
  isCustom: boolean;
  from: LangCode;
  to: LangCode;
  onPatch: KConfigUpdater;
  onDelete: () => void;
}

function ServiceCard({
  serviceId,
  service,
  isDefaultWeb,
  isDefaultManga,
  isCustom,
  from,
  to,
  onPatch,
  onDelete,
}: ServiceCardProps): preact.JSX.Element {
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ServiceTestResult>();
  const pairSupported = serviceSupportsPair(serviceId, service, from, to);

  const displayName =
    (service as { name?: string }).name || serviceName(serviceId);
  const fieldLocale = currentUiLocale() === "en" ? "en" : "zh-CN";
  const directFields = serviceFields(serviceId, fieldLocale);
  const allFields = directFields.length
    ? directFields
    : serviceFields(service.kind, fieldLocale);
  const primaryFields = allFields.filter((f) =>
    PRIMARY_SERVICE_FIELDS.has(f.name),
  );
  const advancedFields = allFields.filter(
    (f) => !PRIMARY_SERVICE_FIELDS.has(f.name),
  );

  const updateService = (patch: Partial<ServiceConfig>): void => {
    save(onPatch, (current) => ({
      services: {
        ...current.services,
        [serviceId]: { ...current.services[serviceId]!, ...patch },
      },
    }));
  };

  const runTest = async (): Promise<void> => {
    setTesting(true);
    setTestResult(undefined);
    try {
      const result = await testServiceConnection(serviceId, service);
      setTestResult(
        result ?? {
          ok: false,
          latencyMs: 0,
          error: t("services.testUnavailable"),
        },
      );
    } catch (error) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        error:
          error instanceof Error ? error.message : t("services.testFailed"),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card
      title={displayName}
      actions={
        <div class="inline-actions">
          <Toggle
            checked={service.enabled ?? false}
            label={t("common.enabled")}
            onChange={(enabled) => updateService({ enabled })}
          />
          {isCustom && (
            <Button variant="danger" onClick={onDelete}>
              {t("common.remove")}
            </Button>
          )}
        </div>
      }
    >
      {!pairSupported && (
        <p role="alert" class="ui-status ui-status-error" style={{ marginBottom: "10px" }}>
          {t("services.unsupportedPair", { from, to })}
        </p>
      )}

      {isCustom && (
        <div style={{ marginBottom: "12px" }}>
          <Field label={t("services.profileName")} htmlFor={`${serviceId}-custom-name`}>
            <input
              id={`${serviceId}-custom-name`}
              type="text"
              value={(service as { name?: string }).name ?? ""}
              onInput={(e) =>
                updateService({
                  name: e.currentTarget.value,
                } as Partial<ServiceConfig>)
              }
            />
          </Field>
        </div>
      )}

      <div class="form-grid two-columns service-fields">
        {primaryFields.map((field) => (
          <ServiceField
            key={field.name}
            descriptor={field}
            serviceId={serviceId}
            service={service}
            showKey={showKey}
            onToggleKey={() => setShowKey((value) => !value)}
            onChange={(value) => {
              const patch = serviceFieldPatch(service, field.name, value);
              if (Object.keys(patch).length > 0) updateService(patch);
            }}
          />
        ))}
      </div>

      <div class="service-test-row" style={{ marginTop: "14px" }}>
        <Button variant="primary" disabled={testing} onClick={() => void runTest()}>
          {t(testing ? "services.testing" : "services.test")}
        </Button>
        <Button
          disabled={isDefaultWeb}
          onClick={() =>
            save(onPatch, (current) => ({
              service: serviceId,
              services: {
                ...current.services,
                [serviceId]: { ...current.services[serviceId]!, enabled: true },
              },
            }))
          }
        >
          {t(isDefaultWeb ? "services.isDefaultWeb" : "services.setDefaultWeb")}
        </Button>
        {(service.kind === "openai-compatible" ||
          service.kind === "openai-responses" ||
          service.kind === "claude" ||
          service.kind === "gemini") && (
          <Button
            disabled={isDefaultManga}
            onClick={() =>
              save(onPatch, (current) => ({
                manga: { ...current.manga, visionService: serviceId },
                services: {
                  ...current.services,
                  [serviceId]: {
                    ...current.services[serviceId]!,
                    enabled: true,
                  },
                },
              }))
            }
          >
            {t(
              isDefaultManga
                ? "services.isDefaultManga"
                : "services.setDefaultManga",
            )}
          </Button>
        )}
        {testResult && (
          <p
            role="status"
            class={`ui-status ${
              testResult.ok ? "ui-status-success" : "ui-status-error"
            }`}
          >
            {testResult.ok
              ? t("services.testSuccessDetail", {
                  latency: testResult.latencyMs,
                  sample: testResult.sample,
                })
              : t("services.testFailedDetail", {
                  latency: testResult.latencyMs,
                  error: testResult.error,
                })}
          </p>
        )}
      </div>

      {advancedFields.length > 0 && (
        <details class="ui-disclosure">
          <summary>{t("services.advancedDisclosure")}</summary>
          <div class="ui-disclosure-body">
            <div class="form-grid two-columns service-fields">
              {advancedFields.map((field) => (
                <ServiceField
                  key={field.name}
                  descriptor={field}
                  serviceId={serviceId}
                  service={service}
                  showKey={showKey}
                  onToggleKey={() => setShowKey((value) => !value)}
                  onChange={(value) => {
                    const patch = serviceFieldPatch(service, field.name, value);
                    if (Object.keys(patch).length > 0) updateService(patch);
                  }}
                />
              ))}
            </div>
          </div>
        </details>
      )}
    </Card>
  );
}

export function serviceSupportsPair(
  serviceId: string,
  serviceConfig: ServiceConfig,
  from: LangCode,
  to: LangCode,
): boolean {
  try {
    const service = createService(serviceId, serviceConfig);
    return (
      service.supportsPair?.(from, to) ??
      service.supportsLangs?.(from, to) ??
      true
    );
  } catch {
    return false;
  }
}

function isValidHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isValidHeadersJson(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      Object.values(parsed as Record<string, unknown>).every(
        (item) => typeof item === "string",
      )
    );
  } catch {
    return false;
  }
}

function normalizeModelLines(raw: string): string {
  return raw
    .split(/\r?\n/)
    .map((item) => item.trim())
    .filter(Boolean)
    .join("\n");
}

function ServiceField({
  descriptor,
  serviceId,
  service,
  showKey,
  onToggleKey,
  onChange,
}: {
  descriptor: ServiceFieldDescriptor;
  serviceId: string;
  service: ServiceConfig;
  showKey: boolean;
  onToggleKey: () => void;
  onChange: (value: string) => void;
}): preact.JSX.Element {
  const id = `${serviceId}-${descriptor.name}`;
  const value = serviceFieldValue(service, descriptor.name);
  const label = descriptor.label;
  const hint = descriptor.hint;
  const usesDraft =
    descriptor.name === "models" ||
    descriptor.name === "headers" ||
    descriptor.name === "baseUrl";
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);
  const focusedRef = useRef(false);
  const lastExternalRef = useRef(value);
  const lastCommittedRef = useRef(value);

  useEffect(() => {
    if (!usesDraft) return;
    if (value !== lastExternalRef.current) {
      lastExternalRef.current = value;
      if (!focusedRef.current && value !== lastCommittedRef.current) {
        setDraft(value);
        setInvalid(false);
      }
    }
  }, [usesDraft, value]);

  if (descriptor.type === "checkbox") {
    return (
      <Toggle
        checked={value === "true"}
        label={label}
        onChange={(checked) => onChange(String(checked))}
      />
    );
  }
  if (descriptor.type === "select") {
    const options = descriptor.options ?? [];
    return (
      <Field label={label} htmlFor={id} hint={hint}>
        <Select
          id={id}
          value={value}
          options={options.map((option) => ({
            value: option,
            label: descriptor.optionLabels?.[option] ?? option,
          }))}
          onChange={onChange}
        />
      </Field>
    );
  }
  if (descriptor.type === "textarea") {
    if (descriptor.name === "models" || descriptor.name === "headers") {
      const isHeaders = descriptor.name === "headers";
      const commitDraft = (next: string, normalizeOnCommit: boolean): void => {
        if (isHeaders) {
          const valid = isValidHeadersJson(next);
          setInvalid(!valid);
          if (!valid) return;
          const trimmed = next.trim();
          const normalized = trimmed
            ? JSON.stringify(JSON.parse(trimmed), null, 2)
            : "";
          lastCommittedRef.current = normalized;
          onChange(trimmed);
          if (normalizeOnCommit) setDraft(normalized);
          return;
        }
        const normalized = normalizeModelLines(next);
        lastCommittedRef.current = normalized;
        onChange(next);
        if (normalizeOnCommit) setDraft(normalized);
      };
      return (
        <Field
          label={label}
          htmlFor={id}
          hint={
            isHeaders && invalid
              ? t("services.headersInvalidHint")
              : hint
          }
        >
          <textarea
            id={id}
            class={isHeaders && invalid ? "json-invalid" : undefined}
            spellcheck={isHeaders ? false : undefined}
            value={draft}
            onFocus={() => {
              focusedRef.current = true;
            }}
            onInput={(event) => {
              const next = event.currentTarget.value;
              setDraft(next);
              commitDraft(next, false);
            }}
            onBlur={() => {
              focusedRef.current = false;
              commitDraft(draft, true);
            }}
          />
        </Field>
      );
    }
    return (
      <Field label={label} htmlFor={id}>
        <textarea
          id={id}
          placeholder={
            descriptor.name === "promptSystem"
              ? DEFAULT_PROMPTS.default.system
              : descriptor.name === "promptUser"
                ? DEFAULT_PROMPTS.default.user
                : undefined
          }
          value={value}
          onInput={(event) => onChange(event.currentTarget.value)}
        />
      </Field>
    );
  }
  const modelOptions =
    descriptor.type === "model"
      ? (() => {
          const direct = getModels(serviceId, service.models);
          return direct.length ? direct : getModels(service.kind, service.models);
        })()
      : undefined;
  const isBaseUrl = descriptor.name === "baseUrl";
  const input = isBaseUrl ? (
    <input
      id={id}
      type="url"
      class={invalid ? "json-invalid" : undefined}
      value={draft}
      onFocus={() => {
        focusedRef.current = true;
      }}
      onInput={(event) => {
        const next = event.currentTarget.value;
        setDraft(next);
        const valid = isValidHttpUrl(next);
        setInvalid(!valid);
        if (valid) {
          const trimmed = next.trim();
          lastCommittedRef.current = trimmed;
          onChange(trimmed);
        }
      }}
      onBlur={() => {
        focusedRef.current = false;
        const valid = isValidHttpUrl(draft);
        setInvalid(!valid);
        if (valid) {
          const trimmed = draft.trim();
          lastCommittedRef.current = trimmed;
          onChange(trimmed);
          setDraft(trimmed);
        }
      }}
    />
  ) : (
    <input
      id={id}
      type={
        descriptor.type === "password" && showKey
          ? "text"
          : descriptor.type === "model"
            ? "text"
            : descriptor.type
      }
      list={modelOptions?.length ? `${id}-models` : undefined}
      placeholder={descriptor.placeholder}
      value={value}
      onInput={(event) => onChange(event.currentTarget.value)}
    />
  );
  return (
    <Field
      label={label}
      htmlFor={id}
      hint={isBaseUrl && invalid ? t("services.baseUrlInvalidHint") : hint}
    >
      {descriptor.type === "password" ? (
        <div class="password-field">
          {input}
          <button type="button" onClick={onToggleKey}>
            {t(showKey ? "common.hide" : "common.show")}
          </button>
        </div>
      ) : (
        <>
          {input}
          {modelOptions?.length ? (
            <datalist id={`${id}-models`}>
              {modelOptions.map((model) => (
                <option key={model} value={model} />
              ))}
            </datalist>
          ) : null}
        </>
      )}
    </Field>
  );
}

function serviceFieldValue(
  service: ServiceConfig,
  key: ServiceFieldDescriptor["name"],
): string {
  if (key === "reasoningEffort") return service.reasoningEffort ?? "default";
  if (key === "reasoningEffortAssistant") {
    return service.reasoningEffortAssistant ?? "medium";
  }
  if (key === "concurrency") {
    return service.rateLimit?.concurrency !== undefined
      ? String(service.rateLimit.concurrency)
      : "";
  }
  if (key === "rps") {
    return service.rateLimit?.rps !== undefined
      ? String(service.rateLimit.rps)
      : "";
  }
  const value = service[key];
  if (key === "models") return service.models?.join("\n") ?? "";
  if (key === "headers") return value ? JSON.stringify(value, null, 2) : "";
  return value === undefined ? "" : String(value);
}

function serviceFieldPatch(
  service: ServiceConfig,
  key: ServiceFieldDescriptor["name"],
  value: string,
): Partial<ServiceConfig> {
  if (key === "stream") return { stream: value === "true" };
  if (key === "concurrency" || key === "rps") {
    const trimmed = value.trim();
    const nextRate = { ...service.rateLimit };
    if (!trimmed) {
      delete nextRate[key];
      return {
        rateLimit: Object.keys(nextRate).length > 0 ? nextRate : undefined,
      };
    }
    const parsed = Number(trimmed);
    const valid =
      key === "concurrency"
        ? Number.isInteger(parsed) && parsed > 0
        : Number.isFinite(parsed) && parsed > 0;
    if (!valid) return {};
    nextRate[key] = parsed;
    return { rateLimit: nextRate };
  }
  if (key === "models") {
    return {
      models: value
        .split(/\r?\n/)
        .map((item) => item.trim())
        .filter(Boolean),
    };
  }
  if (key === "headers") {
    try {
      const headers: unknown = value ? JSON.parse(value) : undefined;
      return headers && typeof headers === "object" && !Array.isArray(headers)
        ? { headers: headers as Record<string, string> }
        : { headers: undefined };
    } catch {
      return {};
    }
  }
  if (key === "temperature") {
    const trimmed = value.trim();
    if (!trimmed) return { temperature: undefined };
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? { temperature: parsed } : {};
  }
  if (
    key === "maxTokens" ||
    key === "timeoutMs" ||
    key === "maxBatchSize" ||
    key === "maxBatchChars"
  ) {
    const trimmed = value.trim();
    if (!trimmed) return { [key]: undefined } as Partial<ServiceConfig>;
    const parsed = Number(trimmed);
    return Number.isInteger(parsed) && parsed > 0
      ? ({ [key]: parsed } as Partial<ServiceConfig>)
      : {};
  }
  return { [key]: value || undefined } as Partial<ServiceConfig>;
}

function FeaturesPanel({ config, onPatch }: PanelProps): preact.JSX.Element {
  return (
    <div class="options-stack">
      <ExpandedFeatureCards config={config} onPatch={onPatch} />
    </div>
  );
}

function RulesPanel({ config, onPatch }: PanelProps): preact.JSX.Element {
  const [ruleSearch, setRuleSearch] = useState("");
  const [ruleText, setRuleText] = useState(() =>
    JSON.stringify(config.userRules, null, 2),
  );
  const [validation, setValidation] = useState<{
    ok: boolean;
    message: string;
  }>();
  const [remoteRules, setRemoteRules] = useState(config.remoteRules);
  const [remoteStatus, setRemoteStatus] = useState<string>();

  const query = ruleSearch.trim().toLowerCase();
  const matchedBuiltin = query
    ? builtinRules.filter(
        (r) =>
          (r.id ?? "").toLowerCase().includes(query) ||
          r.matches.some((m) => m.toLowerCase().includes(query)),
      )
    : builtinRules;

  const saveRemoteRules = async (): Promise<void> => {
    const valid = remoteRules.every(({ url }) => {
      try {
        return ["http:", "https:"].includes(new URL(url).protocol);
      } catch {
        return false;
      }
    });
    if (!valid) {
      setRemoteStatus(t("rules.remoteInvalidUrl"));
      return;
    }
    try {
      await onPatch({ remoteRules });
      setRemoteStatus(t("rules.remoteSaved"));
    } catch {
      setRemoteStatus(t("common.saveFailed"));
    }
  };

  const validateRules = async (): Promise<void> => {
    let value: unknown;
    try {
      value = JSON.parse(ruleText);
    } catch {
      setValidation({ ok: false, message: t("rules.invalidJson") });
      return;
    }

    if (!Array.isArray(value)) {
      setValidation({
        ok: false,
        message: t("rules.invalidSchema", { detail: "[]: Expected an array" }),
      });
      return;
    }

    const results = await Promise.all(
      value.map((rule) =>
        sendToBackground({
          type: "validateRule",
          rule: rule as JsonValue,
        }),
      ),
    );
    const invalid = results.find((result) => !result.ok);
    if (invalid) {
      setValidation({
        ok: false,
        message: t("rules.invalidSchema", {
          detail: invalid.errors[0] ?? "Invalid rule",
        }),
      });
      return;
    }

    try {
      const rules = value as Rule[];
      await onPatch({ userRules: rules });
      setRuleText(JSON.stringify(rules, null, 2));
      setValidation({ ok: true, message: t("rules.valid") });
    } catch {
      setValidation({ ok: false, message: t("common.saveFailed") });
    }
  };

  return (
    <div class="options-stack rules-layout">
      <LanguageRuleCards config={config} onPatch={onPatch} />

      <Card
        title={t("rules.builtin")}
        subtitle={t("rules.builtinSubtitle")}
      >
        <div class="stats-strip">
          <span class="stat-chip">
            {t("rules.statWeb")} <strong>{builtinRules.length}</strong>{" "}
            {t("rules.statWebUnit")}
          </span>
          <span class="stat-chip">
            {t("rules.statManga")} <strong>{BUILTIN_MANGA_DOMAINS.length}</strong>
          </span>
          <span class="stat-chip">
            {t("rules.statVideo")} <strong>{SUBTITLE_ADAPTERS.length}</strong>
          </span>
        </div>
        <input
          type="text"
          aria-label={t("rules.searchAria")}
          placeholder={t("rules.searchPlaceholder")}
          value={ruleSearch}
          onInput={(e) => setRuleSearch(e.currentTarget.value)}
        />
        {matchedBuiltin.length ? (
          <>
            <ul class="rule-list">
              {matchedBuiltin.slice(0, 40).map((rule, index) => (
                <li key={rule.id || `${rule.matches.join("|")}-${index}`}>
                  <strong>{rule.id || rule.matches[0]}</strong>
                  <span>{rule.matches.slice(0, 3).join(", ")}</span>
                </li>
              ))}
            </ul>
            {matchedBuiltin.length > 40 && (
              <p class="ui-status" style={{ marginTop: "6px" }}>
                {t("rules.showingTop", { count: matchedBuiltin.length })}
              </p>
            )}
          </>
        ) : (
          <p class="ui-status" style={{ marginTop: "8px" }}>
            {t("rules.noMatch")}
          </p>
        )}
      </Card>

      <Card title={t("rules.user")}>
        <div class="form-stack">
          <textarea
            class="rules-editor"
            aria-label={t("rules.user")}
            spellcheck={false}
            value={ruleText}
            onInput={(event) => setRuleText(event.currentTarget.value)}
          />
          <div class="rules-actions">
            <Button variant="primary" onClick={() => void validateRules()}>
              {t("common.validate")}
            </Button>
            {validation && (
              <p
                role={validation.ok ? "status" : "alert"}
                class={`ui-status ${
                  validation.ok ? "ui-status-success" : "ui-status-error"
                }`}
              >
                {validation.message}
              </p>
            )}
          </div>
        </div>
      </Card>

      <Card title={t("rules.remoteTitle")}>
        <div class="form-stack">
          {remoteRules.map((subscription, index) => (
            <div class="remote-rule-row" key={index}>
              <input
                type="url"
                aria-label={t("rules.remoteUrlAria", { index: index + 1 })}
                value={subscription.url}
                onInput={(event) =>
                  setRemoteRules((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index
                        ? { ...item, url: event.currentTarget.value }
                        : item,
                    ),
                  )
                }
              />
              <Toggle
                checked={subscription.enabled}
                label={t("common.enabled")}
                onChange={(enabled) =>
                  setRemoteRules((current) =>
                    current.map((item, itemIndex) =>
                      itemIndex === index ? { ...item, enabled } : item,
                    ),
                  )
                }
              />
              <Button
                variant="quiet"
                aria-label={t("rules.remoteRemoveAria", { index: index + 1 })}
                onClick={() =>
                  setRemoteRules((current) =>
                    current.filter((_, itemIndex) => itemIndex !== index),
                  )
                }
              >
                {t("common.remove")}
              </Button>
            </div>
          ))}
          <div class="rules-actions">
            <Button
              onClick={() =>
                setRemoteRules((current) => [
                  ...current,
                  { url: "https://", enabled: true },
                ])
              }
            >
              {t("rules.remoteAdd")}
            </Button>
            <Button variant="primary" onClick={() => void saveRemoteRules()}>
              {t("rules.remoteSave")}
            </Button>
          </div>
          {remoteStatus && <p role="status" class="ui-status">{remoteStatus}</p>}
        </div>
      </Card>
    </div>
  );
}

function GlossaryPanel({ config, onPatch }: PanelProps): preact.JSX.Element {
  const [packStatus, setPackStatus] = useState<string>("");
  const updateEntry = (
    index: number,
    key: "k" | "v" | "domain",
    value: string,
  ): void => {
    const glossaries = config.glossaries.map((entry, entryIndex) =>
      entryIndex === index ? { ...entry, [key]: value } : entry,
    );
    save(onPatch, { glossaries });
  };

  const applyStarterPack = (packId: string): void => {
    const pack = STARTER_GLOSSARY_PACKS.find((p) => p.id === packId);
    if (!pack) return;
    const label = glossaryPackLabel(pack.id, pack.label);
    const existingKeys = new Set(
      config.glossaries.map(
        (item) => `${item.k.trim().toLowerCase()}|${(item.domain ?? "").trim().toLowerCase()}`,
      ),
    );
    const additions = pack.entries.filter(
      (entry) =>
        !existingKeys.has(
          `${entry.k.trim().toLowerCase()}|${(entry.domain ?? "").trim().toLowerCase()}`,
        ),
    );
    if (!additions.length) {
      setPackStatus(t("glossary.packAlreadyAdded", { label }));
      return;
    }
    save(onPatch, {
      glossaries: [
        ...config.glossaries,
        ...additions.map((entry) =>
          entry.domain
            ? { k: entry.k, v: entry.v, domain: entry.domain }
            : { k: entry.k, v: entry.v },
        ),
      ],
    });
    setPackStatus(
      t("glossary.packImported", { count: additions.length, label }),
    );
  };

  return (
    <Card
      title={t("glossary.title")}
      subtitle={t("glossary.subtitle")}
    >
      <div class="inline-actions" style={{ marginBottom: "14px" }}>
        {STARTER_GLOSSARY_PACKS.map((pack) => (
          <Button
            key={pack.id}
            title={glossaryPackDescription(pack.id, pack.description)}
            onClick={() => applyStarterPack(pack.id)}
          >
            {t("glossary.importPack", {
              label: glossaryPackLabel(pack.id, pack.label),
            })}
          </Button>
        ))}
        {packStatus && (
          <span class="ui-status ui-status-success">{packStatus}</span>
        )}
      </div>
      <div class="glossary-header" aria-hidden="true">
        <span>{t("glossary.source")}</span>
        <span>{t("glossary.target")}</span>
        <span>{t("glossary.domainOptional")}</span>
        <span />
      </div>
      {config.glossaries.length ? (
        <div class="glossary-list">
          {config.glossaries.map((entry, index) => (
            <div class="glossary-row" key={index}>
              <input
                type="text"
                aria-label={`${t("glossary.source")} ${index + 1}`}
                value={entry.k}
                onInput={(event) =>
                  updateEntry(index, "k", event.currentTarget.value)
                }
              />
              <input
                type="text"
                aria-label={`${t("glossary.target")} ${index + 1}`}
                value={entry.v}
                onInput={(event) =>
                  updateEntry(index, "v", event.currentTarget.value)
                }
              />
              <input
                type="text"
                aria-label={t("glossary.domainAria", { index: index + 1 })}
                placeholder={t("glossary.domainPlaceholder")}
                value={entry.domain ?? ""}
                onInput={(event) =>
                  updateEntry(index, "domain", event.currentTarget.value)
                }
              />
              <Button
                variant="quiet"
                aria-label={`${t("common.remove")} ${index + 1}`}
                onClick={() =>
                  save(onPatch, {
                    glossaries: config.glossaries.filter(
                      (_, entryIndex) => entryIndex !== index,
                    ),
                  })
                }
              >
                {t("common.remove")}
              </Button>
            </div>
          ))}
        </div>
      ) : (
        <p class="ui-status" style={{ marginBottom: "12px" }}>
          {t("glossary.empty")}
        </p>
      )}
      <Button
        onClick={() =>
          save(onPatch, {
            glossaries: [...config.glossaries, { k: "", v: "" }],
          })
        }
      >
        {t("glossary.add")}
      </Button>
    </Card>
  );
}

const CLEAN_SHORTCUT_COMMANDS: readonly {
  id: string;
  labelKey: I18nKey;
}[] = [
  { id: "toggleTranslatePage", labelKey: "shortcuts.toggle" },
  { id: "toggleTranslateTheWholePage", labelKey: "shortcuts.wholePage" },
  { id: "toggleOnlyTranslation", labelKey: "shortcuts.onlyTranslation" },
  { id: "toggleMangaChapter", labelKey: "shortcuts.mangaChapter" },
  { id: "translateInputBox", labelKey: "shortcuts.input" },
  { id: "toggleSidePanel", labelKey: "shortcuts.sidePanel" },
  { id: "toggleMouseHoverTranslateDirectly", labelKey: "shortcuts.hoverDirect" },
  { id: "openAiWritingModal", labelKey: "shortcuts.aiWriting" },
];

function ShortcutsPanel(): preact.JSX.Element {
  const [bindings, setBindings] = useState<
    Array<{ name: string; description: string; shortcut: string }>
  >([]);
  useEffect(() => {
    void getBrowserCommandBindings()
      .then(setBindings)
      .catch(() => setBindings([]));
  }, []);
  const bindingsByName = new Map(bindings.map((item) => [item.name, item]));
  return (
    <Card title={t("shortcuts.title")}>
      <p class="ui-status">{t("shortcuts.description")}</p>
      <dl class="shortcut-list">
        {CLEAN_SHORTCUT_COMMANDS.map((command) => {
          const binding = bindingsByName.get(command.id);
          const shortcut = binding?.shortcut ?? "";
          return (
            <div key={command.id}>
              <dt>{t(command.labelKey)}</dt>
              <dd>{shortcut || t("shortcuts.unknown")}</dd>
            </div>
          );
        })}
      </dl>
      <button
        type="button"
        class="btn ui-button ui-button-secondary"
        onClick={() =>
          void browser.tabs.create({ url: "chrome://extensions/shortcuts" })
        }
      >
        {t("shortcuts.manage")}
      </button>
    </Card>
  );
}

function DataPanel({ config, onPatch }: PanelProps): preact.JSX.Element {
  const [cacheCount, setCacheCount] = useState<number>();
  const [cacheStatus, setCacheStatus] = useState<string>();
  const [redactApiKeys, setRedactApiKeys] = useState(true);
  const [importStatus, setImportStatus] = useState<{
    ok: boolean;
    message: string;
  }>();

  useEffect(() => {
    void getCacheCount()
      .then(setCacheCount)
      .catch(() => setCacheCount(undefined));
  }, []);

  const clear = async (): Promise<void> => {
    try {
      const [cleared, mangaRes] = await Promise.all([
        clearCache(),
        browser.runtime
          .sendMessage({ type: "byok_purge_manga_cache", maxAgeMs: 0 })
          .catch(() => undefined) as Promise<
          { ok?: boolean; removed?: number } | undefined
        >,
      ]);
      if (cleared === undefined && !mangaRes?.ok) {
        setCacheStatus(t("data.cacheClearFailed"));
        return;
      }
      setCacheCount(0);
      const webCount = cleared ?? 0;
      const mangaCount = mangaRes?.ok ? (mangaRes.removed ?? 0) : 0;
      setCacheStatus(
        mangaCount > 0
          ? t("data.cacheClearedWithManga", { count: webCount, mangaCount })
          : t("data.cacheCleared", { count: webCount }),
      );
    } catch {
      setCacheStatus(t("data.cacheClearFailed"));
    }
  };

  const download = (): void => {
    const blob = new Blob([serializeConfig(config, redactApiKeys)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "byok-translate-config.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const importFile = async (file: File): Promise<void> => {
    const raw = await file.text();
    try {
      JSON.parse(raw);
    } catch {
      setImportStatus({
        ok: false,
        message: t("data.importInvalidJson"),
      });
      return;
    }

    let imported: ReturnType<typeof parseImportedConfig>;
    try {
      imported = parseImportedConfig(raw);
    } catch {
      setImportStatus({
        ok: false,
        message: t("data.importInvalidSchema"),
      });
      return;
    }

    if (!window.confirm(t("data.importConfirm"))) return;

    try {
      const { version: _version, ...patch } = imported.patch as Partial<KConfig>;
      void _version;
      if (imported.sourceFormat === "v1") {
        await onPatch((current) => ({
          ...patch,
          services: patch.services
            ? { ...current.services, ...patch.services }
            : current.services,
          manga: imported.v1MangaPatch
            ? { ...current.manga, ...imported.v1MangaPatch }
            : current.manga,
          subtitle: imported.v1SubtitlePatch
            ? { ...current.subtitle, ...imported.v1SubtitlePatch }
            : current.subtitle,
        }));
      } else {
        await onPatch(patch);
      }
      setImportStatus({
        ok: true,
        message: imported.summary || t("data.imported"),
      });
    } catch {
      setImportStatus({ ok: false, message: t("common.saveFailed") });
    }
  };

  return (
    <div class="options-stack">
      <Card title={t("data.cache")}>
        <div class="setting-rows">
          <div class="setting-row">
            <div class="setting-row-label">
              <span>{t("data.enableCache")}</span>
              <small>{t("data.enableCacheDesc")}</small>
            </div>
            <div class="setting-row-control-compact">
              <Toggle
                checked={config.cache.enabled}
                label={t("common.enabled")}
                onChange={(enabled) =>
                  void onPatch({ cache: { ...config.cache, enabled } })
                }
              />
            </div>
          </div>
          <div class="setting-row">
            <div class="setting-row-label">
              <label for="cache-max-age">{t("data.cacheMaxAgeDays")}</label>
            </div>
            <div class="setting-row-control">
              <input
                id="cache-max-age"
                type="number"
                min="1"
                value={config.cache.maxAgeDays}
                onInput={(event) => {
                  const maxAgeDays = Number(event.currentTarget.value);
                  if (Number.isInteger(maxAgeDays) && maxAgeDays > 0) {
                    void onPatch({
                      cache: { ...config.cache, maxAgeDays },
                    });
                  }
                }}
              />
            </div>
          </div>
        </div>
        <div class="data-row">
          <div>
            <p>
              {cacheCount === undefined
                ? t("data.cacheUnavailable")
                : t("data.cacheCount", { count: cacheCount })}
            </p>
            {cacheStatus && <p class="ui-status">{cacheStatus}</p>}
          </div>
          <Button variant="danger" onClick={() => void clear()}>
            {t("data.clearCache")}
          </Button>
        </div>
      </Card>

      <Card title={t("data.export")}>
        <div class="form-stack">
          <label class="checkbox-row">
            <input
              type="checkbox"
              checked={redactApiKeys}
              onChange={(event) =>
                setRedactApiKeys(event.currentTarget.checked)
              }
            />
            <span>{t("data.redactApiKeys")}</span>
          </label>
          <div>
            <Button onClick={download}>{t("data.exportButton")}</Button>
          </div>
        </div>
      </Card>

      <Card
        title={t("data.import")}
        subtitle={t("data.importSubtitle")}
      >
        <div class="form-stack">
          <div>
            <label class="file-picker">
              <span class="ui-button ui-button-secondary">
                {t("data.importButton")}
              </span>
              <input
                type="file"
                accept="application/json,.json"
                aria-label={t("data.importButton")}
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void importFile(file);
                  event.currentTarget.value = "";
                }}
              />
            </label>
          </div>
          {importStatus && (
            <p
              role={importStatus.ok ? "status" : "alert"}
              class={`ui-status ${
                importStatus.ok ? "ui-status-success" : "ui-status-error"
              }`}
            >
              {importStatus.message}
            </p>
          )}
          <p class="ui-status">{t("data.about")}</p>
        </div>
      </Card>
    </div>
  );
}

function save(
  update: KConfigUpdater,
  patch:
    | Partial<Omit<KConfig, "version">>
    | ((config: KConfig) => Partial<Omit<KConfig, "version">>),
): void {
  void update(patch).catch(console.error);
}

const root = document.getElementById("app");
if (root) render(<Options />, root);
