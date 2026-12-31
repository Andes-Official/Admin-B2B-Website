import { deleteApp, initializeApp } from "firebase/app";
import { getAuth, inMemoryPersistence, initializeAuth, signInWithEmailAndPassword, signOut } from "firebase/auth";
import { doc, getDoc, getFirestore, terminate } from "firebase/firestore";
import { firebaseConfig } from "../firebase";
import { resolveStaffLoginEmail } from "./staffEmailAlias";

export const LOCK_STORAGE_PREFIX = "andes_admin_screen_lock_v1:";
export const LOCK_SESSION_PREFIX = "andes_admin_locked_v1:";
export const LOCK_COOLDOWN_PREFIX = "andes_admin_lock_cooldown_v1:";
export const DEFAULT_LOCK_TIMEOUT_SECONDS = 120;

export const LOCK_TIMEOUT_OPTIONS = Object.freeze([
  { seconds: 60, label: "1 min" },
  { seconds: 120, label: "2 min (Default)" },
  { seconds: 300, label: "5 min" },
  { seconds: 600, label: "10 min" },
  { seconds: 900, label: "15 min" },
]);

export function isValidPin(pin) {
  return /^\d{4}$/.test(String(pin ?? ""));
}

export function shouldAnimateLockKey({ source = "click", detail = 0, pointerType = "" } = {}) {
  if (source === "keyboard") return false;
  const pt = String(pointerType || "").toLowerCase();
  if (pt === "mouse" || pt === "touch" || pt === "pen") return true;
  return Number(detail) > 0;
}

// Pure JS fallback hash if crypto.subtle is unavailable (e.g. non-HTTPS local LAN dev).
function fallbackHashHex(input) {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `fb_${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}

export async function hashPin(uid, pin) {
  const safeUid = String(uid || "anon").trim();
  const safePin = String(pin || "").trim();
  const salted = `${safeUid}:andes_screen_lock_v1:${safePin}`;

  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle?.digest) {
    const enc = new TextEncoder().encode(salted);
    const buf = await globalThis.crypto.subtle.digest("SHA-256", enc);
    return Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return fallbackHashHex(salted);
}

function getLocalStorageSafe() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function getSessionStorageSafe() {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function readLockConfig(uid) {
  const empty = {
    enabled: false,
    pinHash: "",
    timeoutSeconds: DEFAULT_LOCK_TIMEOUT_SECONDS,
    email: "",
    updatedAt: null,
  };
  if (!uid) return empty;
  const ls = getLocalStorageSafe();
  if (!ls) return empty;
  try {
    const raw = ls.getItem(`${LOCK_STORAGE_PREFIX}${uid}`);
    if (!raw) return empty;
    const parsed = JSON.parse(raw);
    const timeout = Number(parsed?.timeoutSeconds);
    return {
      enabled: Boolean(parsed?.enabled && parsed?.pinHash),
      pinHash: String(parsed?.pinHash || ""),
      timeoutSeconds:
        Number.isFinite(timeout) && timeout >= 30 && timeout <= 3600
          ? Math.round(timeout)
          : DEFAULT_LOCK_TIMEOUT_SECONDS,
      email: String(parsed?.email || ""),
      updatedAt: parsed?.updatedAt || null,
    };
  } catch {
    return empty;
  }
}

export function writeLockConfig(uid, config) {
  if (!uid) return false;
  const ls = getLocalStorageSafe();
  if (!ls) return false;
  try {
    const next = {
      enabled: Boolean(config?.enabled && config?.pinHash),
      pinHash: String(config?.pinHash || ""),
      timeoutSeconds: Number(config?.timeoutSeconds) || DEFAULT_LOCK_TIMEOUT_SECONDS,
      email: String(config?.email || ""),
      updatedAt: config?.updatedAt || new Date().toISOString(),
    };
    ls.setItem(`${LOCK_STORAGE_PREFIX}${uid}`, JSON.stringify(next));
    return true;
  } catch {
    return false;
  }
}

export function clearLockConfig(uid) {
  if (!uid) return;
  const ls = getLocalStorageSafe();
  const ss = getSessionStorageSafe();
  try {
    ls?.removeItem(`${LOCK_STORAGE_PREFIX}${uid}`);
    ss?.removeItem(`${LOCK_SESSION_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}

export function readSessionLocked(uid) {
  if (!uid) return false;
  const ss = getSessionStorageSafe();
  if (!ss) return false;
  try {
    return ss.getItem(`${LOCK_SESSION_PREFIX}${uid}`) === "1";
  } catch {
    return false;
  }
}

export function writeSessionLocked(uid, locked) {
  if (!uid) return;
  const ss = getSessionStorageSafe();
  if (!ss) return;
  try {
    if (locked) ss.setItem(`${LOCK_SESSION_PREFIX}${uid}`, "1");
    else ss.removeItem(`${LOCK_SESSION_PREFIX}${uid}`);
  } catch {
    // ignore storage errors
  }
}

export function readLockCooldown(uid) {
  if (!uid) return 0;
  const ls = getLocalStorageSafe();
  if (!ls) return 0;
  try {
    const val = Number(ls.getItem(`${LOCK_COOLDOWN_PREFIX}${uid}`) || 0);
    return Number.isFinite(val) && val > Date.now() ? val : 0;
  } catch {
    return 0;
  }
}

export function writeLockCooldown(uid, untilMs) {
  if (!uid) return;
  const ls = getLocalStorageSafe();
  if (!ls) return;
  try {
    if (untilMs && untilMs > Date.now()) {
      ls.setItem(`${LOCK_COOLDOWN_PREFIX}${uid}`, String(Math.round(untilMs)));
    } else {
      ls.removeItem(`${LOCK_COOLDOWN_PREFIX}${uid}`);
    }
  } catch {
    // ignore storage errors
  }
}

export function listAllSavedBrowserLocks() {
  const ls = getLocalStorageSafe();
  if (!ls) return [];
  const results = [];
  try {
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (!key || !key.startsWith(LOCK_STORAGE_PREFIX)) continue;
      const uid = key.slice(LOCK_STORAGE_PREFIX.length);
      const cfg = readLockConfig(uid);
      if (cfg.pinHash || cfg.enabled) {
        results.push({
          uid,
          email: cfg.email || uid,
          timeoutSeconds: cfg.timeoutSeconds,
          enabled: cfg.enabled,
          updatedAt: cfg.updatedAt,
          lockedInSession: readSessionLocked(uid),
        });
      }
    }
  } catch {
    return [];
  }
  return results.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
}

/**
 * STRICTLY developer-only override authority.
 * Admins, dashboardAdmins, managers, ops, finance, and disabled accounts CANNOT override.
 */
export function canOverrideScreenLock(user) {
  if (!user || user.disabled === true || user.active === false) return false;
  return String(user.role || "").trim().toLowerCase() === "developer";
}

/**
 * Verifies a developer account's credentials in an isolated secondary Firebase app
 * with in-memory auth persistence so the locked-out user's primary session is NEVER disturbed.
 */
export async function verifyDeveloperCredentialsOverride(email, password, _deps = null) {
  const trimmedEmail = String(email || "").trim();
  const pw = String(password || "");
  if (!trimmedEmail || !pw) {
    return { ok: false, error: "Enter developer email and password." };
  }

  const deps = {
    initializeApp,
    deleteApp,
    initializeAuth,
    inMemoryPersistence,
    getAuth,
    signInWithEmailAndPassword,
    signOut,
    doc,
    getDoc,
    getFirestore,
    terminate,
    firebaseConfig,
    resolveStaffLoginEmail,
    ...(_deps || {}),
  };

  let tempApp = null;
  let tempAuth = null;
  let tempDb = null;
  try {
    tempApp = deps.initializeApp(deps.firebaseConfig, `dev-override-${Date.now()}`);
    if (typeof deps.initializeAuth === "function" && deps.inMemoryPersistence) {
      try {
        tempAuth = deps.initializeAuth(tempApp, { persistence: deps.inMemoryPersistence });
      } catch (initErr) {
        if (initErr?.code === "auth/already-initialized" && typeof deps.getAuth === "function") {
          tempAuth = deps.getAuth(tempApp);
        } else {
          throw initErr;
        }
      }
    } else if (typeof deps.getAuth === "function") {
      tempAuth = deps.getAuth(tempApp);
    }
    tempDb = deps.getFirestore(tempApp);
    const aliasRes = await deps.resolveStaffLoginEmail(trimmedEmail);
    const resolvedEmail = aliasRes?.resolvedEmail || trimmedEmail;
    const cred = await deps.signInWithEmailAndPassword(tempAuth, resolvedEmail, pw);
    const profileSnap = await deps.getDoc(deps.doc(tempDb, "b2b_managers", cred.user.uid));
    if (!profileSnap.exists()) {
      return { ok: false, error: "Account not authorized as a developer." };
    }
    const profile = { uid: cred.user.uid, ...profileSnap.data() };
    if (!canOverrideScreenLock(profile)) {
      return { ok: false, error: "Only active Developer accounts can override screen locks." };
    }
    return {
      ok: true,
      developerUid: cred.user.uid,
      developerEmail: profile.email || cred.user.email || trimmedEmail,
    };
  } catch (err) {
    const code = err?.code || "";
    if (code === "auth/invalid-email") {
      return { ok: false, error: "Enter a valid developer email address." };
    }
    if (code === "auth/wrong-password" || code === "auth/invalid-credential" || code === "auth/user-not-found") {
      return { ok: false, error: "Invalid developer email or password." };
    }
    if (code === "auth/too-many-requests") {
      return { ok: false, error: "Too many failed attempts. Wait a moment and retry." };
    }
    return { ok: false, error: err?.message || "Could not verify developer credentials." };
  } finally {
    if (tempAuth) {
      await deps.signOut(tempAuth).catch(() => {});
    }
    if (tempDb && typeof deps.terminate === "function") {
      await deps.terminate(tempDb).catch(() => {});
    }
    if (tempApp) {
      await deps.deleteApp(tempApp).catch(() => {});
    }
  }
}
