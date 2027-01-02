import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";
import { useHostelAuth } from "./HostelAuthContext";
import { isPortalPreviewHost } from "../utils/portalEnv";

const STORAGE_KEY = "andes_admin_active_store";
const StoreContext = createContext(null);

export const DEFAULT_STORES = [
  {
    id: "kothrud-dark-store",
    name: "Kothrud · Dark Store HQ",
    shortName: "Kothrud HQ",
    type: "dark_store",
    status: "active",
    city: "Pune",
    isDefault: true,
  },
  {
    id: "bhugaon-outlet",
    name: "Bhugaon · Retail Outlet",
    shortName: "Bhugaon Outlet",
    type: "outlet",
    status: "coming_soon",
    isComingSoon: true,
    launchDate: "2027-01-15",
    launchLabel: "Launching 15 Jan",
    acceptingOrders: false,
    city: "Pune",
    isDefault: false,
  },
];

function deriveShortName(id, rawName) {
  if (id === "kothrud-dark-store") return "Kothrud HQ";
  if (id === "bhugaon-outlet") return "Bhugaon Outlet";
  const name = String(rawName || id || "").trim();
  if (name.includes("·")) return name.split("·")[0].trim();
  return name.length > 22 ? `${name.slice(0, 20).trim()}…` : name;
}

function normalizeStoreDoc(docId, data = {}) {
  const fallback = DEFAULT_STORES.find((s) => s.id === docId);
  const name = String(data.name || data.displayName || fallback?.name || docId).trim();
  const type = String(
    data.type || fallback?.type || (docId.toLowerCase().includes("dark") ? "dark_store" : "outlet")
  ).trim();
  const rawStatus = String(
    data.status || (data.active === false ? "inactive" : fallback?.status || "active")
  ).trim();
  const isPreLaunchBhugaon = docId === "bhugaon-outlet" && data.launched !== true;
  const status = isPreLaunchBhugaon ? "coming_soon" : rawStatus;
  const isComingSoon = isPreLaunchBhugaon || Boolean(data.isComingSoon) || status === "coming_soon";
  const shortName = String(data.shortName || data.label || fallback?.shortName || deriveShortName(docId, name)).trim();

  return {
    ...(fallback || {}),
    ...data,
    id: docId,
    name,
    shortName,
    label: name,
    shortLabel: shortName,
    type,
    status,
    isComingSoon,
    launchDate: isComingSoon ? String(data.launchDate || fallback?.launchDate || "2027-01-15") : data.launchDate || null,
    launchLabel: isComingSoon ? String(data.launchLabel || fallback?.launchLabel || "Launching 15 Jan") : data.launchLabel || null,
    acceptingOrders: isComingSoon ? false : data.acceptingOrders,
    city: String(data.city || fallback?.city || "Pune").trim(),
  };
}

function readInitialStoreId() {
  if (typeof window === "undefined") return "all";
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = params.get("store");
    if (fromUrl && fromUrl.trim()) return fromUrl.trim();
  } catch {
    // ignore URL parse error
  }
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim();
  } catch {
    // ignore storage error
  }
  return "all";
}

function syncStoreParamToUrl(storeId) {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    if (!storeId || storeId === "all") {
      url.searchParams.delete("store");
    } else {
      url.searchParams.set("store", storeId);
    }
    const next = `${url.pathname}${url.search}${url.hash}`;
    if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(window.history.state, "", next);
    }
  } catch {
    // ignore history errors
  }
}

export function getManagerPortalUrl({ tab = "overview", storeId = "kothrud-dark-store", orderId = "" } = {}) {
  const isPreview = isPortalPreviewHost();
  const base = isPreview ? "https://preview.manager.andes.co.in" : "https://manager.andes.co.in";
  const resolvedStore = !storeId || storeId === "all" ? "kothrud-dark-store" : String(storeId).trim();
  const params = new URLSearchParams();
  if (tab) params.set("tab", String(tab));
  if (resolvedStore) params.set("store", resolvedStore);
  if (orderId) params.set("order", String(orderId));
  return `${base}/?${params.toString()}`;
}

export function StoreProvider({ children }) {
  const { client, authResolved } = useHostelAuth();
  const [stores, setStores] = useState(() => DEFAULT_STORES);
  const [storesLoaded, setStoresLoaded] = useState(false);
  const [activeStoreId, setActiveStoreIdState] = useState(() => readInitialStoreId());

  // Safely subscribe to Firestore `store_locations` collection (NEVER `stores`, which belongs to the Store Mobile App).
  // Wait for auth to resolve with a signed-in user so we don't hit permission-denied on /login and permanently drop the listener.
  useEffect(() => {
    if (!authResolved || !client) return undefined;
    let active = true;
    let unsubscribe = () => {};
    try {
      unsubscribe = onSnapshot(
        collection(db, "store_locations"),
        (snap) => {
          if (!active) return;
          if (!snap.empty) {
            const mapped = new Map();
            // Always preserve built-in defaults if Firestore only holds partial store records
            snap.docs.forEach((docSnap) => {
              mapped.set(docSnap.id, normalizeStoreDoc(docSnap.id, docSnap.data() || {}));
            });
            const list = Array.from(mapped.values()).sort((a, b) => {
              if (a.isDefault && !b.isDefault) return -1;
              if (!a.isDefault && b.isDefault) return 1;
              if (a.type === "dark_store" && b.type !== "dark_store") return -1;
              if (a.type !== "dark_store" && b.type === "dark_store") return 1;
              return a.name.localeCompare(b.name);
            });
            setStores(list.length > 0 ? list : DEFAULT_STORES);
          } else {
            setStores(DEFAULT_STORES);
          }
          setStoresLoaded(true);
        },
        () => {
          if (!active) return;
          // Permission-denied or offline: keep fallback defaults cleanly.
          setStores((prev) => (prev && prev.length > 0 ? prev : DEFAULT_STORES));
          setStoresLoaded(true);
        }
      );
    } catch {
      setStoresLoaded(true);
    }
    return () => {
      active = false;
      try {
        unsubscribe();
      } catch {
        // ignore
      }
    };
  }, [authResolved, client?.uid]);

  // React to browser back/forward navigating `?store=`
  useEffect(() => {
    const onPopState = () => {
      try {
        const fromUrl = new URLSearchParams(window.location.search).get("store");
        setActiveStoreIdState(fromUrl && fromUrl.trim() ? fromUrl.trim() : "all");
      } catch {
        // ignore
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  // Guard against stale store id that no longer exists once Firestore loads
  useEffect(() => {
    if (!storesLoaded || activeStoreId === "all") return;
    const exists = stores.some((s) => s.id === activeStoreId);
    if (!exists) {
      setActiveStoreIdState("all");
      syncStoreParamToUrl("all");
      try {
        window.localStorage.setItem(STORAGE_KEY, "all");
      } catch {
        // ignore
      }
    }
  }, [storesLoaded, stores, activeStoreId]);

  const setActiveStoreId = useCallback((nextId) => {
    const resolved = nextId && String(nextId).trim() ? String(nextId).trim() : "all";
    setActiveStoreIdState(resolved);
    syncStoreParamToUrl(resolved);
    try {
      window.localStorage.setItem(STORAGE_KEY, resolved);
    } catch {
      // ignore
    }
  }, []);

  const storeOptions = useMemo(
    () => [
      { id: "all", name: "All Stores", shortName: "All Stores", label: "All Stores", shortLabel: "All Stores", type: "all", status: "active" },
      ...stores,
    ],
    [stores]
  );

  const activeStore = useMemo(
    () => (activeStoreId === "all" ? null : stores.find((s) => s.id === activeStoreId) || null),
    [activeStoreId, stores]
  );

  const isActiveStoreComingSoon = Boolean(
    activeStore && (activeStore.isComingSoon || activeStore.status === "coming_soon")
  );

  const value = useMemo(
    () => ({
      stores,
      storesLoaded,
      activeStoreId,
      setActiveStoreId,
      activeStore,
      storeOptions,
      isAllStores: activeStoreId === "all",
      isActiveStoreComingSoon,
      getManagerPortalUrl,
    }),
    [stores, storesLoaded, activeStoreId, setActiveStoreId, activeStore, storeOptions, isActiveStoreComingSoon]
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) {
    return {
      stores: DEFAULT_STORES,
      storesLoaded: false,
      activeStoreId: "all",
      setActiveStoreId: () => {},
      activeStore: null,
      storeOptions: [
        { id: "all", name: "All Stores", shortName: "All Stores", label: "All Stores", shortLabel: "All Stores", type: "all", status: "active" },
        ...DEFAULT_STORES.map((s) => ({ ...s, label: s.name, shortLabel: s.shortName })),
      ],
      isAllStores: true,
      isActiveStoreComingSoon: false,
      getManagerPortalUrl,
    };
  }
  return ctx;
}
