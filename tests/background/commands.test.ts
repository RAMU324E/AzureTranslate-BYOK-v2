import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  COMMAND_ROUTES,
  EXTENSION_COMMAND_IDS,
  MANIFEST_COMMAND_IDS,
  routeExtensionCommand,
  type CommandRouterDependencies,
} from "../../src/background/commands";
import manifest from "../../src/manifest";

function dependencies(): CommandRouterDependencies {
  return {
    getActiveTabId: vi.fn().mockResolvedValue(42),
    sendControllerCommand: vi.fn().mockResolvedValue(undefined),
    sendTabMessage: vi.fn().mockResolvedValue(undefined),
    openSidePanel: vi.fn().mockResolvedValue(undefined),
  };
}

function loadLocaleMessages(
  locale: "zh_CN" | "en",
): Record<string, { message: string }> {
  const filePath = resolve(
    process.cwd(),
    "public",
    "_locales",
    locale,
    "messages.json",
  );
  return JSON.parse(readFileSync(filePath, "utf8")) as Record<
    string,
    { message: string }
  >;
}

describe("manifest command routing", () => {
  it("exposes exactly 8 localized manifest commands and routes every command", () => {
    expect(Object.keys(COMMAND_ROUTES).sort()).toEqual(
      [...EXTENSION_COMMAND_IDS].sort(),
    );

    const rawManifest = manifest as unknown as {
      default_locale?: string;
      name?: string;
      description?: string;
      commands?: Record<string, { description?: string }>;
    };
    const manifestCommands = rawManifest.commands ?? {};

    expect(rawManifest.default_locale).toBe("zh_CN");
    expect(rawManifest.name).toBe("__MSG_extName__");
    expect(rawManifest.description).toBe("__MSG_extDesc__");
    expect(Object.keys(manifestCommands).sort()).toEqual(
      [...MANIFEST_COMMAND_IDS].sort(),
    );
    expect(Object.keys(manifestCommands)).toHaveLength(8);

    const zhMessages = loadLocaleMessages("zh_CN");
    const enMessages = loadLocaleMessages("en");
    const placeholderValues = [
      rawManifest.name,
      rawManifest.description,
      ...Object.values(manifestCommands).map((entry) => entry.description),
    ];

    for (const value of placeholderValues) {
      expect(value).toMatch(/^__MSG_[A-Za-z0-9_]+__$/);
      const key = value!.slice("__MSG_".length, -"__".length);
      expect(zhMessages[key]?.message).toBeTruthy();
      expect(enMessages[key]?.message).toBeTruthy();
    }

    for (const id of Object.keys(manifestCommands)) {
      expect(COMMAND_ROUTES).toHaveProperty(id);
    }
  });

  it.each([
    "toggleTranslatePage",
    "toggleTranslateTheWholePage",
    "toggleOnlyTranslation",
    "toggleTranslateToThePageEndImmediately",
    "toggleTranslationMask",
    "toggleMouseHoverTranslateDirectly",
    "toggleVideoSubtitlePreTranslation",
  ] as const)("routes %s to the active tab controller", async (command) => {
    const target = dependencies();

    await expect(routeExtensionCommand(command, target)).resolves.toBe(true);

    expect(target.sendControllerCommand).toHaveBeenCalledWith(42, command);
  });

  it("routes manga chapter, side panel, input box, and AI writing feature commands", async () => {
    const target = dependencies();

    await routeExtensionCommand("toggleMangaChapter", target);
    await routeExtensionCommand("toggleSidePanel", target);
    await routeExtensionCommand("translateInputBox", target);
    await routeExtensionCommand("openAiWritingModal", target);

    expect(target.sendTabMessage).toHaveBeenCalledWith(42, {
      type: "byok_manga_toggle_chapter",
    });
    expect(target.openSidePanel).toHaveBeenCalledWith(42);
    expect(target.sendTabMessage).toHaveBeenCalledWith(42, {
      type: "translateInput",
      tabId: 42,
    });
    expect(target.sendTabMessage).toHaveBeenCalledWith(42, {
      type: "openAiWriting",
    });
  });

  it("does not open sidePanel when sidePanel is disabled in config", async () => {
    const target: CommandRouterDependencies = {
      ...dependencies(),
      isSidePanelEnabled: vi.fn().mockResolvedValue(false),
    };

    await expect(
      routeExtensionCommand("toggleSidePanel", target),
    ).resolves.toBe(true);

    expect(target.openSidePanel).not.toHaveBeenCalled();
  });
});
