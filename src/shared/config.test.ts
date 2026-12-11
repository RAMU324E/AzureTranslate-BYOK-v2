import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import {
  DEFAULT_CONFIG,
  configSchema,
  migrateConfig,
  serviceConfigSchema,
} from "./config";

describe("config uiTheme and custom service profiles", () => {
  it("defaults uiTheme to system and accepts light/dark/system", () => {
    expect(DEFAULT_CONFIG.uiTheme).toBe("system");
    expect(configSchema.parse({ uiTheme: "light" }).uiTheme).toBe("light");
    expect(configSchema.parse({ uiTheme: "dark" }).uiTheme).toBe("dark");
    expect(configSchema.parse({ uiTheme: "system" }).uiTheme).toBe("system");
    expect(() => configSchema.parse({ uiTheme: "sepia" })).toThrow();
  });

  it("migrates legacy stored configs lacking uiTheme with backward compatibility", () => {
    const legacy = {
      version: 3,
      targetLanguage: "zh-CN",
      service: "google",
      services: {
        google: { kind: "google", enabled: true },
      },
    };
    const migrated = migrateConfig(legacy);
    expect(migrated.uiTheme).toBe("system");
    expect(migrated.targetLanguage).toBe("zh-CN");
  });

  it("supports optional display name on ServiceConfig for custom profiles", () => {
    const parsed = serviceConfigSchema.parse({
      kind: "openai-compatible",
      name: "DS Relay",
      enabled: true,
      baseUrl: "https://relay.example.com/v1",
      model: "deepseek-chat",
      apiKey: "sk-test",
    });
    expect(parsed.name).toBe("DS Relay");
    expect(parsed.kind).toBe("openai-compatible");

    const full = migrateConfig({
      version: 3,
      service: "custom-openai-1731000000",
      services: {
        ...DEFAULT_CONFIG.services,
        "custom-openai-1731000000": parsed,
      },
    });
    expect(full.services["custom-openai-1731000000"]?.name).toBe("DS Relay");
  });

  it("preserves optional translationLanguagePairs in config schema", () => {
    const parsed = migrateConfig({
      version: 3,
      translationLanguagePairs: [{ from: "zh-CN", to: "zh-TW" }],
    });
    expect(parsed.translationLanguagePairs).toEqual([
      { from: "zh-CN", to: "zh-TW" },
    ]);
  });
});
