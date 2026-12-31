import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, test, vi } from "vitest";
import {
  DEFAULT_LOCK_TIMEOUT_SECONDS,
  canOverrideScreenLock,
  clearLockConfig,
  hashPin,
  isValidPin,
  readLockConfig,
  shouldAnimateLockKey,
  verifyDeveloperCredentialsOverride,
  writeLockConfig,
} from "../screenLock";

function makeMockDeps({
  signInImpl = async () => ({ user: { uid: "dev-1", email: "dev@andes.co.in" } }),
  profileExists = true,
  profileData = { role: "developer", email: "dev@andes.co.in", disabled: false },
  aliasImpl = async (email) => ({ resolvedEmail: email, isAlias: false }),
  initAuthImpl,
} = {}) {
  const tempApp = { name: "temp-app" };
  const tempAuth = { name: "temp-auth" };
  const tempDb = { name: "temp-db" };
  const inMemoryPersistence = { type: "NONE" };
  return {
    tempApp,
    tempAuth,
    tempDb,
    inMemoryPersistence,
    initializeApp: vi.fn(() => tempApp),
    deleteApp: vi.fn(async () => {}),
    initializeAuth: vi.fn(initAuthImpl || (() => tempAuth)),
    inMemoryPersistenceObj: inMemoryPersistence,
    getAuth: vi.fn(() => tempAuth),
    signInWithEmailAndPassword: vi.fn(signInImpl),
    signOut: vi.fn(async () => {}),
    getFirestore: vi.fn(() => tempDb),
    terminate: vi.fn(async () => {}),
    doc: vi.fn((_db, col, id) => ({ col, id })),
    getDoc: vi.fn(async () => ({
      exists: () => profileExists,
      data: () => profileData,
    })),
    firebaseConfig: { apiKey: "k", projectId: "p", authDomain: "d" },
    resolveStaffLoginEmail: vi.fn(aliasImpl),
  };
}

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
    expect(canOverrideScreenLock({ role: "Developer", active: true })).toBe(true);
    expect(canOverrideScreenLock({ role: "developer", adminPermissions: true })).toBe(true);
    expect(canOverrideScreenLock({ role: "developer", disabled: true })).toBe(false);
    expect(canOverrideScreenLock({ role: "developer", active: false })).toBe(false);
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

describe("verifyDeveloperCredentialsOverride", () => {
  test("rejects blank email or blank password without initializing Firebase", async () => {
    const deps = makeMockDeps();
    expect(await verifyDeveloperCredentialsOverride("", "secret", deps)).toEqual({
      ok: false,
      error: "Enter developer email and password.",
    });
    expect(await verifyDeveloperCredentialsOverride("dev@andes.co.in", "", deps)).toEqual({
      ok: false,
      error: "Enter developer email and password.",
    });
    expect(deps.initializeApp).not.toHaveBeenCalled();
  });

  test.each(["auth/invalid-credential", "auth/wrong-password", "auth/user-not-found"])(
    "maps %s to clean credential error and cleans up temp app",
    async (code) => {
      const deps = makeMockDeps({
        signInImpl: async () => {
          throw Object.assign(new Error(`raw ${code}`), { code });
        },
      });
      const res = await verifyDeveloperCredentialsOverride("dev@andes.co.in", "wrong", deps);
      expect(res).toEqual({ ok: false, error: "Invalid developer email or password." });
      expect(deps.signOut).toHaveBeenCalledWith(deps.tempAuth);
      expect(deps.terminate).toHaveBeenCalledWith(deps.tempDb);
      expect(deps.deleteApp).toHaveBeenCalledWith(deps.tempApp);
    }
  );

  test("maps auth/too-many-requests and auth/invalid-email cleanly", async () => {
    const rateDeps = makeMockDeps({
      signInImpl: async () => {
        throw Object.assign(new Error("too many"), { code: "auth/too-many-requests" });
      },
    });
    expect(await verifyDeveloperCredentialsOverride("dev@andes.co.in", "pw", rateDeps)).toEqual({
      ok: false,
      error: "Too many failed attempts. Wait a moment and retry.",
    });

    const emailDeps = makeMockDeps({
      signInImpl: async () => {
        throw Object.assign(new Error("bad email"), { code: "auth/invalid-email" });
      },
    });
    expect(await verifyDeveloperCredentialsOverride("bad", "pw", emailDeps)).toEqual({
      ok: false,
      error: "Enter a valid developer email address.",
    });
  });

  test.each(["admin", "manager", "ops"])(
    "rejects valid credentials of non-developer role %s and cleans up temp app",
    async (role) => {
      const deps = makeMockDeps({
        profileData: { role, email: "staff@andes.co.in", disabled: false },
      });
      const res = await verifyDeveloperCredentialsOverride("staff@andes.co.in", "valid-pw", deps);
      expect(res).toEqual({
        ok: false,
        error: "Only active Developer accounts can override screen locks.",
      });
      expect(deps.signOut).toHaveBeenCalledWith(deps.tempAuth);
      expect(deps.terminate).toHaveBeenCalledWith(deps.tempDb);
      expect(deps.deleteApp).toHaveBeenCalledWith(deps.tempApp);
    }
  );

  test("rejects disabled or inactive developer accounts and missing profile docs", async () => {
    const disabledDeps = makeMockDeps({
      profileData: { role: "developer", email: "dev@andes.co.in", disabled: true },
    });
    expect(await verifyDeveloperCredentialsOverride("dev@andes.co.in", "pw", disabledDeps)).toEqual({
      ok: false,
      error: "Only active Developer accounts can override screen locks.",
    });
    expect(disabledDeps.deleteApp).toHaveBeenCalled();

    const inactiveDeps = makeMockDeps({
      profileData: { role: "developer", email: "dev@andes.co.in", active: false },
    });
    expect(await verifyDeveloperCredentialsOverride("dev@andes.co.in", "pw", inactiveDeps)).toEqual({
      ok: false,
      error: "Only active Developer accounts can override screen locks.",
    });
    expect(inactiveDeps.deleteApp).toHaveBeenCalled();

    const missingDeps = makeMockDeps({ profileExists: false });
    expect(await verifyDeveloperCredentialsOverride("dev@andes.co.in", "pw", missingDeps)).toEqual({
      ok: false,
      error: "Account not authorized as a developer.",
    });
    expect(missingDeps.deleteApp).toHaveBeenCalled();
  });

  test("succeeds for active developer using inMemoryPersistence and cleans up temp app", async () => {
    const deps = makeMockDeps({
      signInImpl: async () => ({ user: { uid: "dev-99", email: "satya@andes.co.in" } }),
      profileData: { role: "developer", email: "satya@andes.co.in", disabled: false, active: true },
    });
    const res = await verifyDeveloperCredentialsOverride("satya@andes.co.in", "real-pw", deps);
    expect(res).toEqual({
      ok: true,
      developerUid: "dev-99",
      developerEmail: "satya@andes.co.in",
    });
    expect(deps.initializeAuth).toHaveBeenCalledWith(deps.tempApp, {
      persistence: deps.inMemoryPersistence,
    });
    expect(deps.signOut).toHaveBeenCalledWith(deps.tempAuth);
    expect(deps.terminate).toHaveBeenCalledWith(deps.tempDb);
    expect(deps.deleteApp).toHaveBeenCalledWith(deps.tempApp);
  });

  test("resolves secondary staff email alias before signInWithEmailAndPassword", async () => {
    const deps = makeMockDeps({
      aliasImpl: async () => ({ resolvedEmail: "primary-dev@andes.co.in", isAlias: true }),
      signInImpl: async () => ({ user: { uid: "dev-2", email: "primary-dev@andes.co.in" } }),
      profileData: { role: "developer", email: "primary-dev@andes.co.in", disabled: false },
    });
    const res = await verifyDeveloperCredentialsOverride("alias-dev@andes.co.in", "pw", deps);
    expect(res.ok).toBe(true);
    expect(deps.resolveStaffLoginEmail).toHaveBeenCalledWith("alias-dev@andes.co.in");
    expect(deps.signInWithEmailAndPassword).toHaveBeenCalledWith(
      deps.tempAuth,
      "primary-dev@andes.co.in",
      "pw"
    );
  });

  test("removes passwordless developerQuickOverride and Unlock as Developer button from UI and context", () => {
    const overlaySrc = fs.readFileSync(
      fileURLToPath(new URL("../../components/Shared/ScreenLockOverlay.jsx", import.meta.url)),
      "utf8"
    );
    const ctxSrc = fs.readFileSync(
      fileURLToPath(new URL("../../context/ScreenLockContext.jsx", import.meta.url)),
      "utf8"
    );
    expect(overlaySrc).not.toContain("developerQuickOverride");
    expect(overlaySrc).not.toContain("Unlock as Developer");
    expect(ctxSrc).not.toContain("developerQuickOverride");
  });
});
