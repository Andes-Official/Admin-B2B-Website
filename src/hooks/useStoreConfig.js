import { useSyncExternalStore } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";

// Single ref-counted listener for `store_settings/config` across the entire Admin portal,
// with a 60s warm keepalive so rapid tab switches never tear down and re-read the doc.
const WARM_KEEPALIVE_MS = 60 * 1000;

let sharedState = { config: {}, exists: false, loaded: false, error: null };
let unsubFirestore = null;
let keepaliveTimer = null;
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

function ensureSubscribed() {
  clearKeepalive();
  if (unsubFirestore) return;
  try {
    unsubFirestore = onSnapshot(
      doc(db, "store_settings", "config"),
      (snap) => {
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
        sharedState = {
          ...sharedState,
          loaded: true,
          error: error || null,
        };
        notifyListeners();
      },
    );
  } catch (error) {
    sharedState = { ...sharedState, loaded: true, error: error || null };
    notifyListeners();
  }
}

function subscribeStoreConfig(listener) {
  listeners.add(listener);
  ensureSubscribed();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && unsubFirestore && keepaliveTimer === null) {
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
  };
}

export function resetStoreConfigStore() {
  clearKeepalive();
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
