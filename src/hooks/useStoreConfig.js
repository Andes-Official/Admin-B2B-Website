import { useSyncExternalStore } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";

// Single ref-counted listener for `store_settings/config` across the entire Admin portal,
// with a 60s warm keepalive so rapid tab switches never tear down and re-read the doc.
const WARM_KEEPALIVE_MS = 60 * 1000;
const ERROR_RETRY_DELAYS_MS = [3000, 10000, 30000];

let sharedState = { config: {}, exists: false, loaded: false, error: null };
let unsubFirestore = null;
let keepaliveTimer = null;
let retryTimer = null;
let retryCount = 0;
const listeners = new Set();
const noopSubscribe = () => () => {};

function notifyListeners() {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore subscriber errors
    }
  }
}

function clearKeepalive() {
  if (keepaliveTimer !== null) {
    globalThis.clearTimeout(keepaliveTimer);
    keepaliveTimer = null;
  }
}

function clearRetry() {
  if (retryTimer !== null) {
    globalThis.clearTimeout(retryTimer);
    retryTimer = null;
  }
}

function scheduleRetry() {
  clearRetry();
  if (listeners.size === 0 || retryCount >= ERROR_RETRY_DELAYS_MS.length) return;
  const delay = ERROR_RETRY_DELAYS_MS[retryCount];
  retryCount += 1;
  retryTimer = globalThis.setTimeout(() => {
    retryTimer = null;
    if (listeners.size > 0 && !unsubFirestore) {
      ensureSubscribed();
    }
  }, delay);
}

function ensureSubscribed() {
  clearKeepalive();
  clearRetry();
  if (unsubFirestore) return;
  try {
    unsubFirestore = onSnapshot(
      doc(db, "store_settings", "config"),
      (snap) => {
        retryCount = 0;
        clearRetry();
        const exists = snap.exists();
        sharedState = {
          config: exists ? snap.data() || {} : {},
          exists,
          loaded: true,
          error: null,
        };
        notifyListeners();
      },
      (error) => {
        clearKeepalive();
        if (unsubFirestore) {
          try {
            unsubFirestore();
          } catch {
            // ignore
          }
          unsubFirestore = null;
        }
        sharedState = {
          ...sharedState,
          loaded: true,
          error: error || null,
        };
        notifyListeners();
        scheduleRetry();
      },
    );
  } catch (error) {
    unsubFirestore = null;
    sharedState = { ...sharedState, loaded: true, error: error || null };
    notifyListeners();
    scheduleRetry();
  }
}

function subscribeStoreConfig(listener) {
  listeners.add(listener);
  if (listeners.size === 1 && !unsubFirestore) {
    retryCount = 0;
  }
  ensureSubscribed();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      clearRetry();
      retryCount = 0;
      if (unsubFirestore && keepaliveTimer === null) {
        keepaliveTimer = globalThis.setTimeout(() => {
          keepaliveTimer = null;
          if (listeners.size === 0 && unsubFirestore) {
            try {
              unsubFirestore();
            } catch {
              // ignore
            }
            unsubFirestore = null;
          }
        }, WARM_KEEPALIVE_MS);
      }
    }
  };
}

export function resetStoreConfigStore() {
  clearKeepalive();
  clearRetry();
  retryCount = 0;
  if (unsubFirestore) {
    try {
      unsubFirestore();
    } catch {
      // ignore
    }
    unsubFirestore = null;
  }
  sharedState = { config: {}, exists: false, loaded: false, error: null };
  notifyListeners();
}

export function useStoreConfig(enabled = true) {
  return useSyncExternalStore(
    enabled ? subscribeStoreConfig : noopSubscribe,
    getStoreConfigSnapshot,
    getStoreConfigSnapshot,
  );
}

export function getStoreConfigSnapshot() {
  return sharedState;
}
