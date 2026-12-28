import { describe, expect, it } from "vitest";
import { getShortcutLabels, isMacPlatform } from "../platformShortcuts";
import { inferErrorCode, normalizeConsoleError } from "../consoleErrors";
import { ESRI_BASEMAPS, MAP_THEME_OPTIONS, resolveEsriBasemap } from "../mapThemes";

describe("platformShortcuts", () => {
  it("detects macOS and Windows/Linux accurately", () => {
    expect(isMacPlatform({ platform: "MacIntel", userAgent: "Mozilla/5.0" })).toBe(true);
    expect(isMacPlatform({ userAgentData: { platform: "macOS" }, platform: "" })).toBe(true);
    expect(isMacPlatform({ platform: "Win32", userAgent: "Windows NT 10.0" })).toBe(false);
    expect(isMacPlatform({ platform: "Linux x86_64", userAgent: "X11; Linux" })).toBe(false);
    expect(isMacPlatform({ platform: "", userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" })).toBe(true);
  });

  it("returns OS-native keycaps without Mac glyphs on Windows", () => {
    const mac = getShortcutLabels(true);
    expect(mac.searchKeys).toEqual(["⌘", "K"]);
    expect(mac.searchText).toBe("⌘K");
    expect(mac.lockKeys).toEqual(["⌘", "⇧", "L"]);
    expect(mac.lockText).toBe("⌘⇧L");

    const win = getShortcutLabels(false);
    expect(win.searchKeys).toEqual(["Ctrl", "K"]);
    expect(win.searchText).toBe("Ctrl+K");
    expect(win.lockKeys).toEqual(["Ctrl", "Shift", "L"]);
    expect(win.lockText).toBe("Ctrl+Shift+L");
  });
});

describe("consoleErrors", () => {
  it("maps standard Firebase and network errors to ANDES-* codes", () => {
    expect(inferErrorCode({ code: "permission-denied", message: "Missing perms" })).toBe("ANDES-FS-403");
    expect(inferErrorCode({ code: "unauthenticated" })).toBe("ANDES-AUTH-401");
    expect(inferErrorCode({ code: "failed-precondition" })).toBe("ANDES-FS-409");
    expect(inferErrorCode({ code: "not-found" })).toBe("ANDES-FS-404");
    expect(inferErrorCode({ code: "unavailable" })).toBe("ANDES-FS-503");
    expect(inferErrorCode({ code: "deadline-exceeded" })).toBe("ANDES-FN-504");
    expect(inferErrorCode({ code: "auth/too-many-requests" })).toBe("ANDES-AUTH-429");
    expect(inferErrorCode({ code: "functions/internal" })).toBe("ANDES-FN-500");
    expect(inferErrorCode(new Error("Failed to fetch"))).toBe("ANDES-NET-000");
    expect(inferErrorCode(new Error("boom"), "ANDES-THEME-001")).toBe("ANDES-THEME-001");
  });

  it("produces serializable diagnostics JSON with context metadata", () => {
    const norm = normalizeConsoleError(
      { code: "permission-denied", message: "Insufficient permissions", stack: "Error\n at save" },
      { action: "sub_deactivate", route: "/admin/subscriptions", actorRole: "manager", actorEmail: "m@andes.co.in" }
    );
    expect(norm.code).toBe("ANDES-FS-403");
    expect(norm.severity).toBe("error");
    const parsed = JSON.parse(norm.diagnosticsJson);
    expect(parsed.code).toBe("ANDES-FS-403");
    expect(parsed.action).toBe("sub_deactivate");
    expect(parsed.route).toBe("/admin/subscriptions");
    expect(parsed.actorRole).toBe("manager");
    expect(parsed.rawCode).toBe("permission-denied");
  });
});

describe("mapThemes", () => {
  it("resolves auto mode to dark/light Esri basemaps and keeps zero HOT tiles", () => {
    expect(MAP_THEME_OPTIONS.map((o) => o.id)).toEqual(["auto", "dark", "light", "street", "satellite"]);
    expect(resolveEsriBasemap("auto", true).id).toBe("dark");
    expect(resolveEsriBasemap("auto", false).id).toBe("light");
    expect(resolveEsriBasemap("satellite", false).id).toBe("satellite");
    Object.values(ESRI_BASEMAPS).forEach((preset) => {
      expect(preset.baseUrl).toContain("arcgisonline.com");
      expect(preset.baseUrl).not.toContain("openstreetmap.fr/hot");
    });
  });
});
