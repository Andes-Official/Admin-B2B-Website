import { describe, expect, it } from "vitest";
import { getShortcutLabels, isMacPlatform } from "../platformShortcuts";
import { extractReadableMessage, inferErrorCode, normalizeConsoleError } from "../consoleErrors";
import { classifyError, formatActionableError } from "../errorGuidance";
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

  it("emits specific ANDES-FN-* / domain codes and preserves real server messages", () => {
    const precond = Object.assign(
      new Error("Order is still at the laundry facility / in processing."),
      { code: "functions/failed-precondition" }
    );
    expect(inferErrorCode(precond)).toBe("ANDES-FN-412");
    expect(classifyError(precond, "Assign rider").title).toBe("Assign rider blocked");
    expect(classifyError(precond, "Assign rider").explanation).toBe(
      "Order is still at the laundry facility / in processing."
    );
    expect(formatActionableError(precond, "Assign rider")).toContain("(ANDES-FN-412)");

    const cap = Object.assign(
      new Error("Rider Pritam Kumar already has 30/30 orders today. Maximum 30 orders/day reached."),
      { code: "functions/failed-precondition" }
    );
    expect(inferErrorCode(cap)).toBe("ANDES-RIDER-CAP");
    expect(inferErrorCode(new Error("Rack slot G11 is full (3/3)."))).toBe("ANDES-RACK-FULL");
    expect(inferErrorCode(new Error("Check store capacity plan for Saturday."))).not.toBe("ANDES-RACK-FULL");

    const norm = normalizeConsoleError(precond, { action: "assign_rider" });
    expect(norm.message).toBe("Order is still at the laundry facility / in processing.");
    expect(extractReadableMessage("functions/failed-precondition: No bags ready.")).toBe("No bags ready.");
  });

  it("avoids false positives on order numbers, rider status, runtime JS, and chunk errors", () => {
    expect(inferErrorCode(new Error("Order #4041 cannot be edited"))).not.toBe("ANDES-FS-404");
    expect(inferErrorCode(new Error("Order #4032 needs bags"))).not.toBe("ANDES-FS-403");
    expect(inferErrorCode(new Error("Order #4019 waiting for pickup"))).not.toBe("ANDES-AUTH-401");
    expect(inferErrorCode(new Error("Order #4290 missing address"))).not.toBe("ANDES-AUTH-429");
    expect(inferErrorCode(Object.assign(new Error("Rider is offline right now."), { code: "unavailable" }))).not.toBe("ANDES-NET-000");

    const ruleErr = new Error("Cannot cancel after a part delivery (2 bags already delivered).");
    expect(classifyError(ruleErr, "Cancel").code).toBe("ANDES-OPS-422");
    expect(classifyError(ruleErr, "Cancel").explanation).toBe(
      "Cannot cancel after a part delivery (2 bags already delivered)."
    );

    const rtErr = new TypeError("Cannot read properties of undefined (reading 'id')");
    expect(inferErrorCode(rtErr)).toBe("ANDES-UI-500");
    expect(classifyError(rtErr, "Orders").title).toBe("Orders screen error");

    const chunkErr = new Error("Loading chunk 42 failed.");
    expect(inferErrorCode(chunkErr)).toBe("ANDES-UI-CHUNK");
    expect(classifyError(chunkErr).kind).toBe("chunk");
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
