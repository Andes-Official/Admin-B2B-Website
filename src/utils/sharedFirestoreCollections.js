import { useSyncExternalStore } from "react";
import { collection, limit, onSnapshot, query } from "firebase/firestore";
import { db } from "../firebase";

// Shared ref-counted Firestore collection stores with a 90s warm keepalive so switching
// between Dark Store, Live Map, Riders, Order Editor, Staffs, B2C Orders, and Checklist
// reuses live data instead of tearing down and re-downloading the same collections.
const WARM_KEEPALIVE_MS = 90 * 1000;
const ERROR_RETRY_DELAYS_MS = [3000, 10000, 30000];
const noopSubscribe = () => () => {};

function createSharedCollectionStore({ name, buildQuery, mapDocs }) {
  let state = { items: [], loaded: false, error: null };
  let unsub = null;
  let keepaliveTimer = null;
  let retryTimer = null;
  let retryCount = 0;
  const listeners = new Set();

  const notify = () => {
    for (const fn of listeners) {
      try {
        fn();
      } catch {
        // ignore subscriber errors
      }
    }
  };

  const clearKeepalive = () => {
    if (keepaliveTimer !== null) {
      globalThis.clearTimeout(keepaliveTimer);
      keepaliveTimer = null;
    }
  };

  const clearRetry = () => {
    if (retryTimer !== null) {
      globalThis.clearTimeout(retryTimer);
      retryTimer = null;
    }
  };

  const scheduleRetry = () => {
    clearRetry();
    if (listeners.size === 0 || retryCount >= ERROR_RETRY_DELAYS_MS.length) return;
    const delay = ERROR_RETRY_DELAYS_MS[retryCount];
    retryCount += 1;
    retryTimer = globalThis.setTimeout(() => {
      retryTimer = null;
      if (listeners.size > 0 && !unsub) {
        ensure();
      }
    }, delay);
  };

  const ensure = () => {
    clearKeepalive();
    clearRetry();
    if (unsub) return;
    try {
      const q = buildQuery();
      unsub = onSnapshot(
        q,
        (snap) => {
          retryCount = 0;
          clearRetry();
          const raw = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          const items = mapDocs ? mapDocs(raw, snap) : raw;
          state = { items, loaded: true, error: null };
          notify();
        },
        (error) => {
          clearKeepalive();
          if (unsub) {
            try {
              unsub();
            } catch {
              // ignore
            }
            unsub = null;
          }
          state = { ...state, loaded: true, error: error || null };
          notify();
          scheduleRetry();
        },
      );
    } catch (error) {
      unsub = null;
      state = { ...state, loaded: true, error: error || null };
      notify();
      scheduleRetry();
    }
  };

  const subscribe = (listener) => {
    listeners.add(listener);
    if (listeners.size === 1 && !unsub) {
      retryCount = 0;
    }
    ensure();
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) {
        clearRetry();
        retryCount = 0;
        if (unsub && keepaliveTimer === null) {
          keepaliveTimer = globalThis.setTimeout(() => {
            keepaliveTimer = null;
            if (listeners.size === 0 && unsub) {
              try {
                unsub();
              } catch {
                // ignore
              }
              unsub = null;
            }
          }, WARM_KEEPALIVE_MS);
        }
      }
    };
  };

  const getSnapshot = () => state;

  const reset = () => {
    clearKeepalive();
    clearRetry();
    retryCount = 0;
    if (unsub) {
      try {
        unsub();
      } catch {
        // ignore
      }
      unsub = null;
    }
    state = { items: [], loaded: false, error: null };
    notify();
  };

  const patchLocal = (updater) => {
    if (typeof updater !== "function") return;
    state = { ...state, items: updater(state.items) };
    notify();
  };

  const useHook = (enabled = true) =>
    useSyncExternalStore(
      enabled ? subscribe : noopSubscribe,
      getSnapshot,
      getSnapshot,
    );

  return {
    name,
    useHook,
    getSnapshot,
    patchLocal,
    reset,
  };
}

export const sharedRidersStore = createSharedCollectionStore({
  name: "riders",
  buildQuery: () => query(collection(db, "riders"), limit(300)),
});

export const sharedJuteBagsStore = createSharedCollectionStore({
  name: "jute_bags",
  buildQuery: () => collection(db, "jute_bags"),
  mapDocs: (list) =>
    list.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" })),
});

export const sharedDarkStoreSlotsStore = createSharedCollectionStore({
  name: "dark_store_slots",
  buildQuery: () => collection(db, "dark_store_slots"),
  mapDocs: (_list, snap) => snap.docs.map((d) => ({ slotId: d.id, id: d.id, ...d.data() })),
});

export const sharedSalaryWorkersStore = createSharedCollectionStore({
  name: "salary_workers",
  buildQuery: () => collection(db, "salary_workers"),
});

const STORE_MAP = {
  riders: sharedRidersStore,
  jute_bags: sharedJuteBagsStore,
  dark_store_slots: sharedDarkStoreSlotsStore,
  salary_workers: sharedSalaryWorkersStore,
};

export function useSharedRiders(enabled = true) {
  return sharedRidersStore.useHook(enabled);
}

export function useSharedJuteBags(enabled = true) {
  return sharedJuteBagsStore.useHook(enabled);
}

export function useSharedDarkStoreSlots(enabled = true) {
  return sharedDarkStoreSlotsStore.useHook(enabled);
}

export function useSharedSalaryWorkers(enabled = true) {
  return sharedSalaryWorkersStore.useHook(enabled);
}

export function getWarmCollection(name) {
  const store = STORE_MAP[name];
  if (!store) return null;
  const snap = store.getSnapshot();
  return snap.loaded ? snap.items : null;
}

export function resetSharedFirestoreCollections() {
  sharedRidersStore.reset();
  sharedJuteBagsStore.reset();
  sharedDarkStoreSlotsStore.reset();
  sharedSalaryWorkersStore.reset();
}
