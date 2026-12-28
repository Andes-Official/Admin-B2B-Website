import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useHostelAuth } from "./HostelAuthContext";
import { logStaffActivity } from "../utils/staffActivityLog";
import {
  DEFAULT_LOCK_TIMEOUT_SECONDS,
  LOCK_SESSION_PREFIX,
  canOverrideScreenLock,
  clearLockConfig,
  hashPin,
  isValidPin,
  readLockConfig,
  readSessionLocked,
  verifyDeveloperCredentialsOverride,
  writeLockConfig,
  writeSessionLocked,
} from "../utils/screenLock";

const ScreenLockContext = createContext(null);

export function ScreenLockProvider({ children }) {
  const { client, isAdmin } = useHostelAuth();
  const uid = isAdmin && client?.uid ? client.uid : null;
  const isDeveloper = canOverrideScreenLock(client);

  const [lockConfig, setLockConfig] = useState(() => readLockConfig(uid));
  const [isLocked, setIsLocked] = useState(() => (uid ? readSessionLocked(uid) : false));
  const [lockReason, setLockReason] = useState("manual");
  const lastActivityRef = useRef(Date.now());
  const lastWriteThrottleRef = useRef(0);
  const prevUidRef = useRef(uid);

  // Sync config & session lock state when signed-in account changes
  useEffect(() => {
    const prevUid = prevUidRef.current;
    prevUidRef.current = uid;

    // Clear session lock flag for previous user on sign-out so next user is never stuck
    if (prevUid && prevUid !== uid) {
      writeSessionLocked(prevUid, false);
    }

    if (!uid) {
      setLockConfig({
        enabled: false,
        pinHash: "",
        timeoutSeconds: DEFAULT_LOCK_TIMEOUT_SECONDS,
        email: "",
        updatedAt: null,
      });
      setIsLocked(false);
      setLockReason("manual");
      return;
    }

    const cfg = readLockConfig(uid);
    setLockConfig(cfg);
    const persistedLocked = cfg.enabled && readSessionLocked(uid);
    setIsLocked(persistedLocked);
    setLockReason(persistedLocked ? "inactivity" : "manual");
    lastActivityRef.current = Date.now();
  }, [uid]);

  const isEnabled = Boolean(uid && lockConfig.enabled && lockConfig.pinHash);

  const lockNow = useCallback(
    (reason = "manual") => {
      if (!uid || !lockConfig.enabled || !lockConfig.pinHash) return;
      setLockReason(reason);
      setIsLocked(true);
      writeSessionLocked(uid, true);
    },
    [uid, lockConfig.enabled, lockConfig.pinHash]
  );

  const unlockState = useCallback(() => {
    if (uid) writeSessionLocked(uid, false);
    setIsLocked(false);
    lastActivityRef.current = Date.now();
  }, [uid]);

  // Inactivity detection (mousemove, mousedown, keydown, pointerdown, touchstart, wheel, scroll + visibilitychange)
  useEffect(() => {
    if (!isEnabled || isLocked) return undefined;
    const timeoutMs = (lockConfig.timeoutSeconds || DEFAULT_LOCK_TIMEOUT_SECONDS) * 1000;

    const markActive = () => {
      const now = Date.now();
      if (now - lastWriteThrottleRef.current < 400) return;
      lastWriteThrottleRef.current = now;
      lastActivityRef.current = now;
    };

    const checkTimeout = () => {
      if (Date.now() - lastActivityRef.current >= timeoutMs) {
        lockNow("inactivity");
      }
    };

    const events = ["mousemove", "mousedown", "keydown", "pointerdown", "touchstart", "wheel", "scroll"];
    events.forEach((ev) => window.addEventListener(ev, markActive, { passive: true }));
    document.addEventListener("visibilitychange", checkTimeout);
    const interval = window.setInterval(checkTimeout, 1000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, markActive));
      document.removeEventListener("visibilitychange", checkTimeout);
      window.clearInterval(interval);
    };
  }, [isEnabled, isLocked, lockConfig.timeoutSeconds, lockNow]);

  // Global shortcut: Ctrl+Shift+L / Cmd+Shift+L
  useEffect(() => {
    if (!isEnabled || isLocked) return undefined;
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        lockNow("manual");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isEnabled, isLocked, lockNow]);

  const setPin = useCallback(
    async (newPin, timeoutSeconds) => {
      if (!uid) return { ok: false, error: "Not signed in." };
      if (!isValidPin(newPin)) return { ok: false, error: "PIN must be exactly 4 digits." };
      const pinHash = await hashPin(uid, newPin);
      const next = {
        enabled: true,
        pinHash,
        timeoutSeconds: Number(timeoutSeconds) || lockConfig.timeoutSeconds || DEFAULT_LOCK_TIMEOUT_SECONDS,
        email: client?.email || "",
        updatedAt: new Date().toISOString(),
      };
      writeLockConfig(uid, next);
      setLockConfig(next);
      lastActivityRef.current = Date.now();
      return { ok: true, config: next };
    },
    [uid, lockConfig.timeoutSeconds, client?.email]
  );

  const updateTimeout = useCallback(
    (timeoutSeconds) => {
      if (!uid) return;
      const resolved = Math.max(30, Math.min(3600, Number(timeoutSeconds) || DEFAULT_LOCK_TIMEOUT_SECONDS));
      const next = { ...lockConfig, timeoutSeconds: resolved, email: client?.email || lockConfig.email || "" };
      writeLockConfig(uid, next);
      setLockConfig(next);
      lastActivityRef.current = Date.now();
    },
    [uid, lockConfig, client?.email]
  );

  const disableLock = useCallback(
    async (currentPin, { bypassPin = false } = {}) => {
      if (!uid) return { ok: false, error: "Not signed in." };
      if (!bypassPin && lockConfig.enabled && lockConfig.pinHash) {
        if (!isValidPin(currentPin)) {
          return { ok: false, error: "Enter your current 4-digit PIN to disable screen lock." };
        }
        const hashed = await hashPin(uid, currentPin);
        if (hashed !== lockConfig.pinHash) {
          return { ok: false, error: "Incorrect PIN." };
        }
      }
      clearLockConfig(uid);
      setLockConfig({
        enabled: false,
        pinHash: "",
        timeoutSeconds: lockConfig.timeoutSeconds || DEFAULT_LOCK_TIMEOUT_SECONDS,
        email: client?.email || "",
        updatedAt: null,
      });
      setIsLocked(false);
      return { ok: true };
    },
    [uid, lockConfig, client?.email]
  );

  const verifyAndUnlock = useCallback(
    async (pin) => {
      if (!uid || !lockConfig.pinHash) return { ok: false, error: "No PIN configured." };
      if (!isValidPin(pin)) return { ok: false, error: "Enter a 4-digit PIN." };
      const hashed = await hashPin(uid, pin);
      if (hashed !== lockConfig.pinHash) {
        return { ok: false, error: "Incorrect PIN." };
      }
      unlockState();
      return { ok: true };
    },
    [uid, lockConfig.pinHash, unlockState]
  );

  const developerQuickOverride = useCallback(
    async ({ clearPin = false } = {}) => {
      if (!isDeveloper || !uid) {
        return { ok: false, error: "Only Developer accounts can override screen locks." };
      }
      logStaffActivity({
        action: "screen_lock_developer_override",
        details: `Developer ${client?.email || uid} bypassed own screen lock${clearPin ? " and cleared PIN" : ""}`,
        metadata: { targetUid: uid, targetEmail: client?.email || "", clearedPin: Boolean(clearPin), mode: "self" },
      });
      if (clearPin) {
        clearLockConfig(uid);
        setLockConfig({
          enabled: false,
          pinHash: "",
          timeoutSeconds: DEFAULT_LOCK_TIMEOUT_SECONDS,
          email: client?.email || "",
          updatedAt: null,
        });
      }
      unlockState();
      return { ok: true };
    },
    [isDeveloper, uid, client?.email, unlockState]
  );

  const developerCredentialOverride = useCallback(
    async (devEmail, devPassword, { clearPin = false } = {}) => {
      const res = await verifyDeveloperCredentialsOverride(devEmail, devPassword);
      if (!res.ok) return res;

      logStaffActivity({
        action: "screen_lock_developer_override",
        details: `Developer ${res.developerEmail} overrode screen lock for ${client?.email || uid}${clearPin ? " and cleared PIN" : ""}`,
        metadata: {
          developerUid: res.developerUid,
          developerEmail: res.developerEmail,
          targetUid: uid,
          targetEmail: client?.email || "",
          clearedPin: Boolean(clearPin),
          mode: "credential_override",
        },
      });

      if (clearPin && uid) {
        clearLockConfig(uid);
        setLockConfig({
          enabled: false,
          pinHash: "",
          timeoutSeconds: DEFAULT_LOCK_TIMEOUT_SECONDS,
          email: client?.email || "",
          updatedAt: null,
        });
      }
      unlockState();
      return { ok: true, developerEmail: res.developerEmail };
    },
    [uid, client?.email, unlockState]
  );

  const clearAnyBrowserLock = useCallback(
    (targetUid, targetEmail = "") => {
      if (!isDeveloper || !targetUid) return { ok: false, error: "Developer role required." };
      clearLockConfig(targetUid);
      try {
        window.sessionStorage.removeItem(`${LOCK_SESSION_PREFIX}${targetUid}`);
      } catch {
        // ignore
      }
      if (targetUid === uid) {
        setLockConfig({
          enabled: false,
          pinHash: "",
          timeoutSeconds: DEFAULT_LOCK_TIMEOUT_SECONDS,
          email: client?.email || "",
          updatedAt: null,
        });
        setIsLocked(false);
      }
      logStaffActivity({
        action: "screen_lock_developer_override",
        details: `Developer ${client?.email || uid} cleared saved browser lock for ${targetEmail || targetUid}`,
        metadata: { targetUid, targetEmail, clearedPin: true, mode: "settings_panel" },
      });
      return { ok: true };
    },
    [isDeveloper, uid, client?.email]
  );

  const value = useMemo(
    () => ({
      lockConfig,
      isLocked,
      lockReason,
      isEnabled,
      isDeveloper,
      lockNow,
      setPin,
      updateTimeout,
      disableLock,
      verifyAndUnlock,
      developerQuickOverride,
      developerCredentialOverride,
      clearAnyBrowserLock,
    }),
    [
      lockConfig,
      isLocked,
      lockReason,
      isEnabled,
      isDeveloper,
      lockNow,
      setPin,
      updateTimeout,
      disableLock,
      verifyAndUnlock,
      developerQuickOverride,
      developerCredentialOverride,
      clearAnyBrowserLock,
    ]
  );

  return <ScreenLockContext.Provider value={value}>{children}</ScreenLockContext.Provider>;
}

export function useScreenLock() {
  const ctx = useContext(ScreenLockContext);
  if (!ctx) {
    return {
      lockConfig: { enabled: false, pinHash: "", timeoutSeconds: DEFAULT_LOCK_TIMEOUT_SECONDS, email: "", updatedAt: null },
      isLocked: false,
      lockReason: "manual",
      isEnabled: false,
      isDeveloper: false,
      lockNow: () => {},
      setPin: async () => ({ ok: false, error: "Unavailable" }),
      updateTimeout: () => {},
      disableLock: async () => ({ ok: false, error: "Unavailable" }),
      verifyAndUnlock: async () => ({ ok: false, error: "Unavailable" }),
      developerQuickOverride: async () => ({ ok: false, error: "Unavailable" }),
      developerCredentialOverride: async () => ({ ok: false, error: "Unavailable" }),
      clearAnyBrowserLock: () => ({ ok: false, error: "Unavailable" }),
    };
  }
  return ctx;
}
