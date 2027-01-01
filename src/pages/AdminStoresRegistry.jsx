import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  Building2,
  Clock,
  ExternalLink,
  Layers,
  MapPin,
  Plus,
  SlidersHorizontal,
  Store,
  X,
} from "lucide-react";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { ConsoleSkeleton, RollingNumber, SlideOverDrawer, StatusPill } from "../components/ui";
import { isAdminOrDeveloperUser } from "../config/adminTabs";
import { useHostelAuth } from "../context/HostelAuthContext";
import { DEFAULT_STORES, useStore } from "../context/StoreContext";
import { db } from "../firebase";
import { logStaffActivity } from "../utils/staffActivityLog";

const DEFAULT_META_BY_ID = {
  "kothrud-dark-store": {
    name: "Kothrud · Dark Store HQ",
    shortName: "Kothrud HQ",
    type: "dark_store",
    city: "Pune",
    address: "Kothrud Processing Hub, Pune",
    acceptingOrders: true,
    isComingSoon: false,
    dailyCap: 250,
    radiusKm: 10,
    rackCount: 150,
    shelfSlots: 0,
    status: "active",
  },
  "bhugaon-outlet": {
    name: "Bhugaon · Retail Outlet",
    shortName: "Bhugaon Outlet",
    type: "outlet",
    city: "Pune",
    address: "Bhugaon Walk-In Counter, Pune",
    acceptingOrders: false,
    isComingSoon: true,
    launchDate: "2027-01-15",
    launchLabel: "Launching 15 Jan 2027",
    dailyCap: 0,
    radiusKm: 0,
    rackCount: 0,
    shelfSlots: 0,
    status: "coming_soon",
  },
};

function mergeStoreRecords(docs) {
  const map = new Map();
  for (const d of DEFAULT_STORES) {
    const meta = DEFAULT_META_BY_ID[d.id] || {};
    map.set(d.id, { ...meta, ...d, id: d.id, fromFirestore: false });
  }
  for (const docSnap of docs) {
    const data = docSnap.data() || {};
    const fallback = DEFAULT_META_BY_ID[docSnap.id] || {};
    const type = String(data.type || fallback.type || (docSnap.id.includes("dark") ? "dark_store" : "outlet"));
    const isPreLaunchBhugaon = docSnap.id === "bhugaon-outlet" && data.launched !== true;
    const isComingSoon =
      isPreLaunchBhugaon ||
      Boolean(data.isComingSoon) ||
      String(data.status || "").toLowerCase() === "coming_soon";
    const acceptingOrders = isComingSoon
      ? false
      : typeof data.acceptingOrders === "boolean"
        ? data.acceptingOrders
        : data.status !== "paused" && data.status !== "inactive" && data.active !== false;
    const status = isComingSoon
      ? "coming_soon"
      : String(data.status || (acceptingOrders ? "active" : "paused"));

    map.set(docSnap.id, {
      ...fallback,
      ...data,
      id: docSnap.id,
      name: String(data.name || data.displayName || fallback.name || docSnap.id),
      shortName: String(data.shortName || fallback.shortName || data.name || docSnap.id),
      type,
      city: String(data.city || fallback.city || "Pune"),
      address: String(data.address || fallback.address || ""),
      isComingSoon,
      launchDate: isComingSoon
        ? String(data.launchDate || fallback.launchDate || "2027-01-15")
        : data.launchDate || null,
      launchLabel: isComingSoon
        ? String(data.launchLabel || fallback.launchLabel || "Launching 15 Jan 2027")
        : null,
      acceptingOrders,
      dailyCap: Number(data.dailyCap ?? fallback.dailyCap ?? (isComingSoon ? 0 : 100)) || 0,
      radiusKm: Number(data.radiusKm ?? fallback.radiusKm ?? 0) || 0,
      rackCount: Number(data.rackCount ?? fallback.rackCount ?? 0) || 0,
      shelfSlots: Number(data.shelfSlots ?? data.shelfCount ?? fallback.shelfSlots ?? 0) || 0,
      status,
      fromFirestore: true,
    });
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.type === "dark_store" && b.type !== "dark_store") return -1;
    if (a.type !== "dark_store" && b.type === "dark_store") return 1;
    if (a.isComingSoon && !b.isComingSoon) return 1;
    if (!a.isComingSoon && b.isComingSoon) return -1;
    return a.name.localeCompare(b.name);
  });
}

function slugifyStoreId(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

const EMPTY_FORM = {
  id: "",
  name: "",
  shortName: "",
  type: "outlet",
  city: "Pune",
  address: "",
  dailyCap: "100",
  radiusKm: "5",
  rackCount: "0",
  shelfSlots: "20",
  acceptingOrders: true,
};

export default function AdminStoresRegistry() {
  const { client, logout } = useHostelAuth();
  const { getManagerPortalUrl } = useStore();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const canManage = isAdminOrDeveloperUser(client);
  const [stores, setStores] = useState(() => mergeStoreRecords([]));
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [creating, setCreating] = useState(false);

  const [editingStore, setEditingStore] = useState(null);
  const [editDraft, setEditDraft] = useState({});

  // Strictly reads/writes `store_locations` (NEVER `stores`, which holds Store Mobile App auth/FCM accounts).
  useEffect(() => {
    const unsub = onSnapshot(
      collection(db, "store_locations"),
      (snap) => {
        setStores(mergeStoreRecords(snap.docs));
        setLoading(false);
        setErrorMsg("");
      },
      (err) => {
        if (err?.code === "permission-denied") {
          setErrorMsg("Read-only view: unable to subscribe to store locations with current permissions.");
        }
        setStores(mergeStoreRecords([]));
        setLoading(false);
      }
    );
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const t = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  // Honest stats: never count pre-launch / coming-soon outlets in active capacity, racks, or shelf totals.
  const stats = useMemo(() => {
    let activeCount = 0;
    let comingSoonCount = 0;
    let totalCap = 0;
    let totalRacks = 0;
    let totalShelves = 0;
    for (const s of stores) {
      if (s.isComingSoon) {
        comingSoonCount += 1;
        continue;
      }
      if (s.acceptingOrders) activeCount += 1;
      totalCap += Number(s.dailyCap) || 0;
      totalRacks += Number(s.rackCount) || 0;
      totalShelves += Number(s.shelfSlots) || 0;
    }
    return {
      total: stores.length,
      activeCount,
      comingSoonCount,
      totalCap,
      totalRacks,
      totalShelves,
    };
  }, [stores]);

  const actorEmail = String(client?.email || "admin").trim();
  const actorName = String(client?.name || actorEmail.split("@")[0] || "Admin").trim();

  const handleToggleAccepting = useCallback(
    async (store) => {
      if (!canManage || savingId || store.isComingSoon) return;
      const nextAccepting = !store.acceptingOrders;
      setSavingId(store.id);
      setErrorMsg("");
      try {
        await setDoc(
          doc(db, "store_locations", store.id),
          {
            id: store.id,
            name: store.name,
            shortName: store.shortName,
            type: store.type,
            city: store.city,
            acceptingOrders: nextAccepting,
            status: nextAccepting ? "active" : "paused",
            dailyCap: Number(store.dailyCap) || 0,
            radiusKm: Number(store.radiusKm) || 0,
            rackCount: Number(store.rackCount) || 0,
            shelfSlots: Number(store.shelfSlots) || 0,
            updatedAt: serverTimestamp(),
            updatedBy: actorEmail,
          },
          { merge: true }
        );
        await logStaffActivity({
          action: "store_location_status_toggled",
          portal: "b2b",
          category: "settings",
          role: client?.role || "",
          details: `${nextAccepting ? "Opened" : "Paused"} orders for ${store.name} (${store.id})`,
          metadata: { storeId: store.id, acceptingOrders: nextAccepting },
        });
        setNotice(`${store.shortName || store.name} is now ${nextAccepting ? "accepting orders" : "paused"}.`);
      } catch (err) {
        setErrorMsg(err?.message || "Could not update store status.");
      } finally {
        setSavingId("");
      }
    },
    [actorEmail, canManage, client?.role, savingId]
  );

  const openEditDrawer = (store) => {
    setEditingStore(store);
    setEditDraft({
      name: store.name || "",
      shortName: store.shortName || "",
      address: store.address || "",
      city: store.city || "Pune",
      launchDate: store.launchDate || "2027-01-15",
      dailyCap: String(store.dailyCap ?? 0),
      radiusKm: String(store.radiusKm ?? 0),
      rackCount: String(store.rackCount ?? 0),
      shelfSlots: String(store.shelfSlots ?? 0),
    });
  };

  const handleSaveEdit = async (e) => {
    e.preventDefault();
    if (!canManage || !editingStore) return;
    setSavingId(editingStore.id);
    setErrorMsg("");
    try {
      const payload = {
        id: editingStore.id,
        name: String(editDraft.name || editingStore.name).trim(),
        shortName: String(editDraft.shortName || editingStore.shortName).trim(),
        address: String(editDraft.address || "").trim(),
        city: String(editDraft.city || "Pune").trim(),
        type: editingStore.type,
        dailyCap: Math.max(0, Math.round(Number(editDraft.dailyCap) || 0)),
        radiusKm: Math.max(0, Number(editDraft.radiusKm) || 0),
        rackCount: Math.max(0, Math.round(Number(editDraft.rackCount) || 0)),
        shelfSlots: Math.max(0, Math.round(Number(editDraft.shelfSlots) || 0)),
        ...(editingStore.isComingSoon
          ? {
              isComingSoon: true,
              status: "coming_soon",
              acceptingOrders: false,
              launchDate: String(editDraft.launchDate || editingStore.launchDate || "2027-01-15").trim(),
            }
          : {}),
        updatedAt: serverTimestamp(),
        updatedBy: actorEmail,
      };
      await setDoc(doc(db, "store_locations", editingStore.id), payload, { merge: true });
      await logStaffActivity({
        action: "store_location_updated",
        portal: "b2b",
        category: "settings",
        role: client?.role || "",
        details: `Updated store_locations/${editingStore.id} (Cap ${payload.dailyCap}, Radius ${payload.radiusKm}km, Racks ${payload.rackCount}, Shelves ${payload.shelfSlots})`,
        metadata: payload,
      });
      setNotice(`Saved changes for ${payload.shortName || payload.name}.`);
      setEditingStore(null);
    } catch (err) {
      setErrorMsg(err?.message || "Could not save store configuration.");
    } finally {
      setSavingId("");
    }
  };

  const handleCreateStore = async (e) => {
    e.preventDefault();
    if (!canManage || creating) return;
    const name = String(form.name || "").trim();
    const id = slugifyStoreId(form.id || name);
    if (!name || !id) {
      setErrorMsg("Enter a valid store name and ID.");
      return;
    }
    if (stores.some((s) => s.id === id)) {
      setErrorMsg(`Store ID "${id}" already exists.`);
      return;
    }
    setCreating(true);
    setErrorMsg("");
    try {
      const payload = {
        id,
        name,
        shortName: String(form.shortName || name).trim(),
        type: form.type === "dark_store" ? "dark_store" : "outlet",
        city: String(form.city || "Pune").trim(),
        address: String(form.address || "").trim(),
        acceptingOrders: Boolean(form.acceptingOrders),
        status: form.acceptingOrders ? "active" : "paused",
        dailyCap: Math.max(0, Math.round(Number(form.dailyCap) || 0)),
        radiusKm: form.type === "dark_store" ? Math.max(0, Number(form.radiusKm) || 0) : 0,
        rackCount: form.type === "dark_store" ? Math.max(0, Math.round(Number(form.rackCount) || 0)) : 0,
        shelfSlots: form.type === "outlet" ? Math.max(0, Math.round(Number(form.shelfSlots) || 0)) : 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: actorEmail,
        updatedBy: actorEmail,
      };
      await setDoc(doc(db, "store_locations", id), payload, { merge: true });
      await logStaffActivity({
        action: "store_location_created",
        portal: "b2b",
        category: "settings",
        role: client?.role || "",
        details: `Created store_locations/${id} (${name}, ${payload.type})`,
        metadata: { ...payload, createdByName: actorName },
      });
      setNotice(`Added "${name}" to Stores Registry.`);
      setForm(EMPTY_FORM);
      setAddOpen(false);
    } catch (err) {
      setErrorMsg(err?.message || "Could not create store location.");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="stores"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Stores Registry"
          subtitle="Directory backed by store_locations. Live dark store operations and floor blueprints open in the Manager Portal."
          hideStoreSwitcher
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            canManage ? (
              <button
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setAddOpen(true);
                }}
                className="console-btn-primary whitespace-nowrap"
              >
                <Plus size={14} />
                <span className="hidden sm:inline">Add Store</span>
              </button>
            ) : null
          }
        />

        {/* Hairline KPI Hero Band */}
        <section className="console-hero-aura console-band mt-2 border-t border-[var(--border-hairline)]">
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] lg:grid-cols-4 lg:divide-y-0">
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Registered Locations
              </p>
              <p className="tabular font-display mt-2 text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                <RollingNumber value={stats.total} />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-secondary)]">
                {stats.activeCount} live{stats.comingSoonCount > 0 ? ` · ${stats.comingSoonCount} pre-launch` : ""}
              </p>
            </div>
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Live Daily Cap
              </p>
              <p className="tabular font-display mt-2 text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                <RollingNumber value={stats.totalCap} suffix=" orders" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-secondary)]">
                Active hubs only
              </p>
            </div>
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Rack Slots &amp; Crates
              </p>
              <p className="tabular font-display mt-2 text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                <RollingNumber value={stats.totalRacks} />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-secondary)]">
                Kothrud ground floor capacity
              </p>
            </div>
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Under Works
              </p>
              <p className="tabular font-display mt-2 text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                <RollingNumber value={stats.comingSoonCount} />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-secondary)]">
                {stats.comingSoonCount > 0 ? "Bhugaon · Launching 15 Jan 2027" : "All locations open"}
              </p>
            </div>
          </div>
        </section>

        <div className="flex-1 space-y-4 px-4 py-5 lg:px-6">
          {errorMsg && (
            <div
              className="flex items-center justify-between gap-3 rounded-lg border px-4 py-2.5 text-[12.5px] font-medium"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              <span>{errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg("")} aria-label="Dismiss error">
                <X size={14} />
              </button>
            </div>
          )}

          {notice && (
            <div
              className="rounded-lg border px-4 py-2.5 text-[12.5px] font-medium"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              {notice}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12px] text-[var(--text-muted)]">
              Collection:{" "}
              <code className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
                store_locations
              </code>{" "}
              (separate from Store Mobile App auth collection)
            </p>
            {stats.comingSoonCount > 0 && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  borderColor: "var(--sem-amber-bd)",
                  backgroundColor: "var(--sem-amber-bg)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <Clock size={11} />
                Bhugaon orders currently served by Kothrud HQ
              </span>
            )}
          </div>

          {loading ? (
            <ConsoleSkeleton variant="table" rows={3} />
          ) : (
            <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen">
              {/* Desktop Hairline Ledger */}
              <div className="hidden md:block console-table-wrap">
                <table className="console-table">
                  <thead>
                    <tr>
                      <th>Location</th>
                      <th>Type &amp; City</th>
                      <th>Status</th>
                      <th>Capacity / Setup</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stores.map((store) => {
                      const isDarkStore = store.type === "dark_store";
                      const isSoon = Boolean(store.isComingSoon);
                      const Icon = isDarkStore ? Building2 : Store;
                      const isBusy = savingId === store.id;
                      const deepLinkUrl = !isSoon
                        ? getManagerPortalUrl({
                            tab: isDarkStore ? "floor" : "counter",
                            storeId: store.id,
                          })
                        : "";

                      return (
                        <tr key={store.id}>
                          <td>
                            <div className="flex items-start gap-3 py-1">
                              <span
                                className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]"
                                style={{ color: isSoon ? "var(--sem-amber-fg)" : "var(--accent)" }}
                              >
                                <Icon size={16} />
                              </span>
                              <div className="min-w-0">
                                <div className="font-display text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                                  {store.name}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                                  <code className="font-mono text-[11px] text-[var(--text-secondary)]">
                                    {store.id}
                                  </code>
                                  {store.address && <span>· {store.address}</span>}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="whitespace-nowrap">
                            <div className="text-[12.5px] font-medium text-[var(--text-primary)]">
                              {isDarkStore ? "Dark Store Hub" : "Retail Outlet"}
                            </div>
                            <div className="mt-0.5 inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)]">
                              <MapPin size={11} />
                              {store.city}
                            </div>
                          </td>
                          <td className="whitespace-nowrap">
                            {isSoon ? (
                              <StatusPill
                                tone="amber"
                                label="Under works · Launching 15 Jan 2027"
                              />
                            ) : (
                              <StatusPill
                                status={store.acceptingOrders ? "active" : "paused"}
                                label={store.acceptingOrders ? "Active · Accepting Orders" : "Paused"}
                              />
                            )}
                          </td>
                          <td>
                            {isSoon ? (
                              <div className="text-[12px] leading-snug">
                                <div className="font-medium text-[var(--text-primary)]">
                                  No live capacity yet
                                </div>
                                <div className="text-[11.5px] text-[var(--text-muted)]">
                                  Fulfilled by Kothrud Dark Store HQ
                                </div>
                              </div>
                            ) : (
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
                                <div>
                                  <span className="text-[var(--text-muted)]">Cap </span>
                                  <span className="tabular font-semibold text-[var(--text-primary)]">
                                    {store.dailyCap}/day
                                  </span>
                                </div>
                                {isDarkStore ? (
                                  <>
                                    <div>
                                      <span className="text-[var(--text-muted)]">Radius </span>
                                      <span className="tabular font-semibold text-[var(--text-primary)]">
                                        {store.radiusKm} km
                                      </span>
                                    </div>
                                    <div className="inline-flex items-center gap-1">
                                      <Layers size={12} className="text-[var(--text-muted)]" />
                                      <span className="tabular font-semibold text-[var(--text-primary)]">
                                        {store.rackCount} racks
                                      </span>
                                    </div>
                                  </>
                                ) : (
                                  <div>
                                    <span className="text-[var(--text-muted)]">Shelves </span>
                                    <span className="tabular font-semibold text-[var(--text-primary)]">
                                      {store.shelfSlots} slots
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canManage && !isSoon && (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleToggleAccepting(store)}
                                  className="console-btn-secondary py-1.5 px-2.5 text-[12px]"
                                >
                                  {isBusy ? "Saving…" : store.acceptingOrders ? "Pause" : "Resume"}
                                </button>
                              )}
                              {canManage && (
                                <button
                                  type="button"
                                  onClick={() => openEditDrawer(store)}
                                  className="console-btn-secondary py-1.5 px-2.5 text-[12px]"
                                >
                                  <SlidersHorizontal size={12} />
                                  <span>{isSoon ? "Pre-launch Setup" : "Configure"}</span>
                                </button>
                              )}
                              {!isSoon && deepLinkUrl && (
                                <a
                                  href={deepLinkUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="console-btn-primary py-1.5 px-2.5 text-[12px]"
                                >
                                  <span>{isDarkStore ? "Floor Blueprint" : "Outlet Counter"}</span>
                                  <ExternalLink size={12} />
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Hairline List */}
              <div className="divide-y divide-[var(--border-hairline)] md:hidden">
                {stores.map((store) => {
                  const isDarkStore = store.type === "dark_store";
                  const isSoon = Boolean(store.isComingSoon);
                  const Icon = isDarkStore ? Building2 : Store;
                  const isBusy = savingId === store.id;
                  const deepLinkUrl = !isSoon
                    ? getManagerPortalUrl({
                        tab: isDarkStore ? "floor" : "counter",
                        storeId: store.id,
                      })
                    : "";

                  return (
                    <article key={store.id} className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex min-w-0 items-start gap-2.5">
                          <span
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]"
                            style={{ color: isSoon ? "var(--sem-amber-fg)" : "var(--accent)" }}
                          >
                            <Icon size={16} />
                          </span>
                          <div className="min-w-0">
                            <h2 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                              {store.name}
                            </h2>
                            <p className="font-mono text-[11px] text-[var(--text-muted)]">
                              {store.id} · {store.city}
                            </p>
                          </div>
                        </div>
                        <StatusPill
                          size="xs"
                          tone={isSoon ? "amber" : store.acceptingOrders ? "emerald" : "slate"}
                          label={isSoon ? "Launching 15 Jan 2027" : store.acceptingOrders ? "Active" : "Paused"}
                        />
                      </div>

                      {isSoon ? (
                        <div
                          className="rounded-lg border px-3 py-2 text-[12px]"
                          style={{
                            borderColor: "var(--sem-amber-bd)",
                            backgroundColor: "var(--sem-amber-bg)",
                            color: "var(--sem-amber-fg)",
                          }}
                        >
                          Under works · No live outlet data yet. Served by Kothrud Dark Store HQ.
                        </div>
                      ) : (
                        <div className="grid grid-cols-3 gap-2 border-y border-[var(--border-hairline)] py-2.5 text-[12px]">
                          <div>
                            <div className="text-[10.5px] uppercase tracking-[0.04em] text-[var(--text-muted)]">Cap</div>
                            <div className="tabular font-semibold">{store.dailyCap}</div>
                          </div>
                          <div>
                            <div className="text-[10.5px] uppercase tracking-[0.04em] text-[var(--text-muted)]">
                              {isDarkStore ? "Radius" : "Channel"}
                            </div>
                            <div className="tabular font-semibold">
                              {isDarkStore ? `${store.radiusKm} km` : "Walk-In"}
                            </div>
                          </div>
                          <div>
                            <div className="text-[10.5px] uppercase tracking-[0.04em] text-[var(--text-muted)]">
                              {isDarkStore ? "Racks" : "Shelves"}
                            </div>
                            <div className="tabular font-semibold">
                              {isDarkStore ? store.rackCount : store.shelfSlots}
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2">
                        {canManage && !isSoon && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleAccepting(store)}
                            className="console-btn-secondary py-1.5 px-2.5 text-[12px]"
                          >
                            {isBusy ? "Saving…" : store.acceptingOrders ? "Pause Orders" : "Resume Orders"}
                          </button>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openEditDrawer(store)}
                            className="console-btn-secondary py-1.5 px-2.5 text-[12px]"
                          >
                            {isSoon ? "Pre-launch Setup" : "Configure"}
                          </button>
                        )}
                        {!isSoon && deepLinkUrl && (
                          <a
                            href={deepLinkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="console-btn-primary py-1.5 px-2.5 text-[12px]"
                          >
                            <span>{isDarkStore ? "Floor Blueprint" : "Outlet Counter"}</span>
                            <ExternalLink size={12} />
                          </a>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </main>

      {/* Edit / Pre-Launch Setup Drawer */}
      <SlideOverDrawer
        open={Boolean(editingStore)}
        onClose={() => setEditingStore(null)}
        title={
          editingStore
            ? editingStore.isComingSoon
              ? `Pre-launch Setup · ${editingStore.shortName || editingStore.name}`
              : `Configure ${editingStore.shortName || editingStore.name}`
            : "Configure Store"
        }
        subtitle={editingStore ? `store_locations/${editingStore.id}` : ""}
        footer={
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditingStore(null)} className="console-btn-secondary">
              Cancel
            </button>
            <button
              type="submit"
              form="store-edit-form"
              disabled={savingId === editingStore?.id}
              className="console-btn-primary"
            >
              {savingId === editingStore?.id ? "Saving…" : "Save Changes"}
            </button>
          </div>
        }
      >
        {editingStore && (
          <form id="store-edit-form" onSubmit={handleSaveEdit} className="space-y-4">
            {editingStore.isComingSoon && (
              <div
                className="rounded-lg border px-3.5 py-2.5 text-[12px] leading-relaxed"
                style={{
                  borderColor: "var(--sem-amber-bd)",
                  backgroundColor: "var(--sem-amber-bg)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <strong>Under works · Launching 15 Jan 2027.</strong> Editing metadata here updates pre-launch setup only. This outlet remains closed to live orders and continues to route customers to Kothrud HQ.
              </div>
            )}

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Display Name
              </label>
              <input
                className="console-input"
                value={editDraft.name}
                onChange={(e) => setEditDraft((d) => ({ ...d, name: e.target.value }))}
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Short Name
                </label>
                <input
                  className="console-input"
                  value={editDraft.shortName}
                  onChange={(e) => setEditDraft((d) => ({ ...d, shortName: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  City
                </label>
                <input
                  className="console-input"
                  value={editDraft.city}
                  onChange={(e) => setEditDraft((d) => ({ ...d, city: e.target.value }))}
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Address
              </label>
              <input
                className="console-input"
                value={editDraft.address}
                onChange={(e) => setEditDraft((d) => ({ ...d, address: e.target.value }))}
              />
            </div>

            {editingStore.isComingSoon && (
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Target Launch Date
                </label>
                <input
                  type="date"
                  className="console-input tabular"
                  value={editDraft.launchDate}
                  onChange={(e) => setEditDraft((d) => ({ ...d, launchDate: e.target.value }))}
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  {editingStore.isComingSoon ? "Planned Daily Cap" : "Daily Order Cap"}
                </label>
                <input
                  type="number"
                  min="0"
                  className="console-input tabular"
                  value={editDraft.dailyCap}
                  onChange={(e) => setEditDraft((d) => ({ ...d, dailyCap: e.target.value }))}
                />
              </div>
              {editingStore.type === "dark_store" ? (
                <>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                      Service Radius (km)
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.5"
                      className="console-input tabular"
                      value={editDraft.radiusKm}
                      onChange={(e) => setEditDraft((d) => ({ ...d, radiusKm: e.target.value }))}
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                      Rack Count
                    </label>
                    <input
                      type="number"
                      min="0"
                      className="console-input tabular"
                      value={editDraft.rackCount}
                      onChange={(e) => setEditDraft((d) => ({ ...d, rackCount: e.target.value }))}
                    />
                  </div>
                </>
              ) : (
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    {editingStore.isComingSoon ? "Planned Shelf Slots" : "Shelf Slots"}
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="console-input tabular"
                    value={editDraft.shelfSlots}
                    onChange={(e) => setEditDraft((d) => ({ ...d, shelfSlots: e.target.value }))}
                  />
                </div>
              )}
            </div>
          </form>
        )}
      </SlideOverDrawer>

      {/* Add New Store Slide-Over Drawer */}
      <SlideOverDrawer
        open={addOpen}
        onClose={() => !creating && setAddOpen(false)}
        title="Add New Store"
        subtitle="Creates a record in store_locations."
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={creating}
              onClick={() => setAddOpen(false)}
              className="console-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="store-add-form"
              disabled={creating}
              className="console-btn-primary"
            >
              {creating ? "Creating…" : "Create Store"}
            </button>
          </div>
        }
      >
        <form id="store-add-form" onSubmit={handleCreateStore} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Store Name
              </label>
              <input
                className="console-input"
                placeholder="e.g. Baner · Dark Store"
                value={form.name}
                onChange={(e) => {
                  const val = e.target.value;
                  setForm((f) => ({
                    ...f,
                    name: val,
                    id: f.id ? f.id : slugifyStoreId(val),
                  }));
                }}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Document ID (slug)
              </label>
              <input
                className="console-input font-mono"
                placeholder="baner-dark-store"
                value={form.id}
                onChange={(e) => setForm((f) => ({ ...f, id: slugifyStoreId(e.target.value) }))}
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Store Type
              </label>
              <select
                className="console-input"
                value={form.type}
                onChange={(e) => setForm((f) => ({ ...f, type: e.target.value }))}
              >
                <option value="dark_store">Dark Store</option>
                <option value="outlet">Retail Outlet</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Short Label
              </label>
              <input
                className="console-input"
                placeholder="Baner Hub"
                value={form.shortName}
                onChange={(e) => setForm((f) => ({ ...f, shortName: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                City
              </label>
              <input
                className="console-input"
                value={form.city}
                onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Address
              </label>
              <input
                className="console-input"
                placeholder="Street, landmark, pincode"
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Daily Cap
              </label>
              <input
                type="number"
                min="0"
                className="console-input tabular"
                value={form.dailyCap}
                onChange={(e) => setForm((f) => ({ ...f, dailyCap: e.target.value }))}
              />
            </div>
            {form.type === "dark_store" ? (
              <>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Radius (km)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    className="console-input tabular"
                    value={form.radiusKm}
                    onChange={(e) => setForm((f) => ({ ...f, radiusKm: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Rack Count
                  </label>
                  <input
                    type="number"
                    min="0"
                    className="console-input tabular"
                    value={form.rackCount}
                    onChange={(e) => setForm((f) => ({ ...f, rackCount: e.target.value }))}
                  />
                </div>
              </>
            ) : (
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Shelf Slots
                </label>
                <input
                  type="number"
                  min="0"
                  className="console-input tabular"
                  value={form.shelfSlots}
                  onChange={(e) => setForm((f) => ({ ...f, shelfSlots: e.target.value }))}
                />
              </div>
            )}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--text-primary)]">
            <input
              type="checkbox"
              checked={form.acceptingOrders}
              onChange={(e) => setForm((f) => ({ ...f, acceptingOrders: e.target.checked }))}
            />
            <span>Start accepting orders immediately</span>
          </label>
        </form>
      </SlideOverDrawer>
    </div>
  );
}
