import type { PageCommandId } from "../shared/j-types";
import type { TabMessage } from "../shared/messages";

export const CONTEXT_MENU_IDS = {
  translatePage: "imt-translate-page",
  translateSelection: "imt-translate-selection",
  translatePdf: "imt-translate-pdf",
  translateSubtitle: "imt-translate-subtitle",
  openSidePanel: "imt-open-side-panel",
} as const;

export interface ContextMenuCreateProperties {
  id: string;
  title: string;
  contexts: string[];
}

export interface ContextMenusApi {
  removeAll(): void | Promise<void>;
  create(properties: ContextMenuCreateProperties): string | number | void;
}

export interface ContextMenuClickInfo {
  menuItemId: string | number;
  selectionText?: string;
}

export interface ContextMenuTab {
  id?: number;
}

export interface ContextMenuDependencies {
  sendControllerCommand(tabId: number, command: PageCommandId): Promise<void>;
  sendTabMessage(tabId: number, message: TabMessage): Promise<void>;
  openExtensionPage(path: string): Promise<void>;
  openSidePanel(tabId: number): Promise<void>;
}

/** Resolve a localized string from chrome.i18n with a safe Chinese fallback. */
export function i18nText(key: string, fallback: string): string {
  try {
    const getMessage = (
      globalThis as unknown as {
        chrome?: { i18n?: { getMessage?: (name: string) => string } };
      }
    ).chrome?.i18n?.getMessage;
    const localized = typeof getMessage === "function" ? getMessage(key) : "";
    return localized || fallback;
  } catch {
    return fallback;
  }
}

function getMenuDefinitions(): ContextMenuCreateProperties[] {
  return [
    {
      id: CONTEXT_MENU_IDS.translatePage,
      title: i18nText("ctxTogglePage", "翻译网页 / 显示原文"),
      contexts: ["page"],
    },
    {
      id: CONTEXT_MENU_IDS.translateSelection,
      title: i18nText("ctxTranslateSelection", "翻译选中文本"),
      contexts: ["selection"],
    },
  ];
}

/** Recreate the complete menu set after extension install or update. */
export async function createContextMenus(api: ContextMenusApi): Promise<void> {
  await api.removeAll();
  for (const definition of getMenuDefinitions()) api.create({ ...definition });
}

/** Route a context-menu click without retaining the ContextMenus event object. */
export async function routeContextMenuClick(
  info: ContextMenuClickInfo,
  tab: ContextMenuTab | undefined,
  dependencies: ContextMenuDependencies,
): Promise<boolean> {
  const tabId = tab?.id;
  if (tabId === undefined) return false;
  const id = String(info.menuItemId);
  if (id === CONTEXT_MENU_IDS.translatePage) {
    await dependencies.sendControllerCommand(
      tabId,
      "toggleTranslateTheWholePage",
    );
    return true;
  }
  if (id === CONTEXT_MENU_IDS.translateSelection) {
    const text = info.selectionText?.trim();
    if (!text) return false;
    await dependencies.sendTabMessage(tabId, {
      type: "translateSelection",
      tabId,
      text,
    });
    return true;
  }
  if (id === CONTEXT_MENU_IDS.translatePdf) {
    await dependencies.openExtensionPage("src/pdf/index.html");
    return true;
  }
  if (id === CONTEXT_MENU_IDS.translateSubtitle) {
    await dependencies.openExtensionPage("src/subtitle-file/index.html");
    return true;
  }
  if (id === CONTEXT_MENU_IDS.openSidePanel) {
    await dependencies.openSidePanel(tabId);
    return true;
  }
  return false;
}
