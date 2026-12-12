import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { sanitizeLogMessage } from "./byok-debug";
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

  it("validates http/https URLs and temperature bounds (0-2)", () => {
    expect(() =>
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        baseUrl: "javascript:alert(1)",
      }),
    ).toThrow();
    expect(() =>
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        baseUrl: "file:///etc/passwd",
      }),
    ).toThrow();
    expect(() =>
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        temperature: 2.5,
      }),
    ).toThrow();
    expect(() =>
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        temperature: -0.1,
      }),
    ).toThrow();
    expect(
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        baseUrl: "https://api.openai.com/v1",
        temperature: 1.5,
      }).temperature,
    ).toBe(1.5);
    expect(
      configSchema.parse({
        subtitle: { ...DEFAULT_CONFIG.subtitle, asrApiUrl: "" },
      }).subtitle.asrApiUrl,
    ).toBe("");
    expect(() =>
      configSchema.parse({
        subtitle: {
          ...DEFAULT_CONFIG.subtitle,
          asrApiUrl: "javascript:alert(1)",
        },
      }),
    ).toThrow();
  });

  it("recovers field-by-field in migrateConfig when one storage key is malformed", () => {
    const recovered = migrateConfig({
      version: 3,
      targetLanguage: "ja",
      uiTheme: "corrupted-theme",
      services: {
        google: { kind: "google", enabled: true },
        brokenService: {
          kind: "openai-compatible",
          enabled: true,
          model: "gpt-4o-mini",
          baseUrl: "javascript:bad",
          temperature: 99,
        },
        unknownKind: { kind: "not-a-kind", enabled: true },
      },
      subtitle: {
        ...DEFAULT_CONFIG.subtitle,
        fontSize: 32,
        asrApiUrl: "file:///bad",
      },
    });

    expect(recovered.targetLanguage).toBe("ja");
    expect(recovered.uiTheme).toBe("system");
    expect(recovered.services.brokenService).toMatchObject({
      kind: "openai-compatible",
      enabled: true,
      model: "gpt-4o-mini",
    });
    expect(recovered.services.brokenService?.baseUrl).toBeUndefined();
    expect(recovered.services.brokenService?.temperature).toBeUndefined();
    expect(recovered.services.unknownKind).toBeUndefined();
    expect(recovered.subtitle.fontSize).toBe(32);
    expect(recovered.subtitle.asrApiUrl).toBe(
      DEFAULT_CONFIG.subtitle.asrApiUrl,
    );
  });

  it("redacts expanded provider API key formats and query parameters in debug logs", () => {
    const raw =
      "sk-ant-api03-abcdef1234567890 sk-proj-abcdef1234567890 sk-or-v1-abcdef1234567890 gsk_abcdef1234567890 xai-abcdef1234567890 AIzaSyAbCdEfGhIjKlMnOpQr https://x.test/?key=secret1&api_key=secret2";
    const safe = sanitizeLogMessage(raw);
    expect(safe).not.toContain("abcdef1234567890");
    expect(safe).not.toContain("AIzaSyAbCdEfGhIjKlMnOpQr");
    expect(safe).not.toContain("secret1");
    expect(safe).not.toContain("secret2");
    expect(safe).toContain("?key=***&api_key=***");
  });
});
