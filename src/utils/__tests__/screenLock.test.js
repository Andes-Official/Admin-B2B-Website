import { describe, expect, test } from "vitest";
import {
  DEFAULT_LOCK_TIMEOUT_SECONDS,
  canOverrideScreenLock,
  clearLockConfig,
  hashPin,
  isValidPin,
  readLockConfig,
  shouldAnimateLockKey,
  writeLockConfig,
} from "../screenLock";

describe("screenLock utilities", () => {
  test("validates strictly 4 numeric digits", () => {
    expect(isValidPin("0000")).toBe(true);
    expect(isValidPin("1234")).toBe(true);
    expect(isValidPin("9876")).toBe(true);
    expect(isValidPin("123")).toBe(false);
    expect(isValidPin("12345")).toBe(false);
    expect(isValidPin("12ab")).toBe(false);
    expect(isValidPin("")).toBe(false);
    expect(isValidPin(null)).toBe(false);
  });

  test("hashes PINs deterministically per uid and differs across uids or pins", async () => {
    const h1 = await hashPin("uid-alpha", "4821");
    const h2 = await hashPin("uid-alpha", "4821");
    const h3 = await hashPin("uid-beta", "4821");
    const h4 = await hashPin("uid-alpha", "4822");
    expect(h1).toBeTruthy();
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).not.toBe(h4);
  });

  test("enforces strictly developer-only screen lock override authority", () => {
    expect(canOverrideScreenLock({ role: "developer", disabled: false })).toBe(true);
    expect(canOverrideScreenLock({ role: "developer", adminPermissions: true })).toBe(true);
    expect(canOverrideScreenLock({ role: "developer", disabled: true })).toBe(false);
    expect(canOverrideScreenLock({ role: "admin", adminPermissions: true })).toBe(false);
    expect(canOverrideScreenLock({ role: "dashboardAdmin", adminPermissions: true })).toBe(false);
    expect(canOverrideScreenLock({ role: "manager" })).toBe(false);
    expect(canOverrideScreenLock({ role: "ops" })).toBe(false);
    expect(canOverrideScreenLock({ role: "finance" })).toBe(false);
    expect(canOverrideScreenLock({ role: "client" })).toBe(false);
    expect(canOverrideScreenLock(null)).toBe(false);
  });

  test("storage helpers round-trip safely when browser storage is absent or mocked", () => {
    expect(readLockConfig("missing-uid")).toEqual({
      enabled: false,
      pinHash: "",
      timeoutSeconds: DEFAULT_LOCK_TIMEOUT_SECONDS,
      email: "",
      updatedAt: null,
    });
    expect(writeLockConfig("", { enabled: true, pinHash: "x" })).toBe(false);
    expect(() => clearLockConfig("missing-uid")).not.toThrow();
  });

  test("shouldAnimateLockKey animates only pointer clicks and never physical keyboard events", () => {
    expect(shouldAnimateLockKey({ source: "keyboard", detail: 1, pointerType: "mouse" })).toBe(false);
    expect(shouldAnimateLockKey({ source: "click", detail: 0, pointerType: "" })).toBe(false);
    expect(shouldAnimateLockKey({ source: "click", detail: 1, pointerType: "mouse" })).toBe(true);
    expect(shouldAnimateLockKey({ source: "click", detail: 0, pointerType: "touch" })).toBe(true);
    expect(shouldAnimateLockKey({ source: "click", detail: 0, pointerType: "pen" })).toBe(true);
    expect(shouldAnimateLockKey({ source: "click", detail: 1, pointerType: "" })).toBe(true);
  });
});
