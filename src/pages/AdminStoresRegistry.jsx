import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  Building2,
  ExternalLink,
  Layers,
  MapPin,
  Plus,
  Store,
  X,
} from "lucide-react";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminTopBar from "../components/Layout/AdminTopBar";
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
    dailyCap: 250,
    radiusKm: 10,
    rackCount: 152,
    shelfSlots: 0,
    status: "active",
  },
  "bhugaon-outlet": {
    name: "Bhugaon · Retail Outlet",
    shortName: "Bhugaon Outlet",
    type: "outlet",
    city: "Pune",
    address: "Bhugaon Walk-In Counter, Pune",
    acceptingOrders: true,
    dailyCap: 80,
    radiusKm: 0,
    rackCount: 0,
    shelfSlots: 20,
    status: "active",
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
    const acceptingOrders =
      typeof data.acceptingOrders === "boolean"
        ? data.acceptingOrders
        : data.status !== "paused" && data.status !== "inactive" && data.active !== false;
    map.set(docSnap.id, {
      ...fallback,
      ...data,
      id: docSnap.id,
      name: String(data.name || data.displayName || fallback.name || docSnap.id),
      shortName: String(data.shortName || fallback.shortName || data.name || docSnap.id),
      type,
      city: String(data.city || fallback.city || "Pune"),
      acceptingOrders,
      dailyCap: Number(data.dailyCap ?? fallback.dailyCap ?? 100) || 0,
      radiusKm: Number(data.radiusKm ?? fallback.radiusKm ?? 0) || 0,
      rackCount: Number(data.rackCount ?? fallback.rackCount ?? 0) || 0,
      shelfSlots: Number(data.shelfSlots ?? data.shelfCount ?? fallback.shelfSlots ?? 0) || 0,
      status: String(data.status || (acceptingOrders ? "active" : "paused")),
      fromFirestore: true,
    });
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.type === "dark_store" && b.type !== "dark_store") return -1;
    if (a.type !== "dark_store" && b.type === "dark_store") return 1;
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
          setErrorMsg("Read-only view: unable to subscribe to store_locations with current permissions.");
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

  const stats = useMemo(() => {
    let activeCount = 0;
    let totalCap = 0;
    let totalRacks = 0;
    let totalShelves = 0;
    for (const s of stores) {
      if (s.acceptingOrders) activeCount += 1;
      totalCap += Number(s.dailyCap) || 0;
      totalRacks += Number(s.rackCount) || 0;
      totalShelves += Number(s.shelfSlots) || 0;
    }
    return { total: stores.length, activeCount, totalCap, totalRacks, totalShelves };
  }, [stores]);

  const actorEmail = String(client?.email || "admin").trim();
  const actorName = String(client?.name || actorEmail.split("@")[0] || "Admin").trim();

  const handleToggleAccepting = useCallback(async (store) => {
    if (!canManage || savingId) return;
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
  }, [actorEmail, canManage, client?.role, savingId]);

  const openEditDrawer = (store) => {
    setEditingStore(store);
    setEditDraft({
      name: store.name || "",
      shortName: store.shortName || "",
      address: store.address || "",
      city: store.city || "Pune",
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
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      <AdminSidebar
        activeTab="stores"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />
      <main className="ml-0 flex min-h-screen flex-1 flex-col lg:ml-[var(--admin-rail-w,212px)]">
        <AdminTopBar
          title="Stores Registry"
          hideDateFilter
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            canManage ? (
              <button
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setAddOpen(true);
                }}
                className="console-btn-primary"
              >
                <Plus size={14} /> Add New Store
              </button>
            ) : null
          }
        />

        <div className="space-y-5 p-4 sm:p-6 lg:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[12.5px] font-medium text-[var(--text-muted)]">
                Registry backed by <code className="rounded bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[11.5px] text-[var(--text-primary)]">store_locations</code>. Floor ops and live outlet counters open in the Manager Portal.
              </p>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={() => {
                  setForm(EMPTY_FORM);
                  setAddOpen(true);
                }}
                className="console-btn-primary sm:hidden"
              >
                <Plus size={14} /> Add New Store
              </button>
            )}
          </div>

          {errorMsg && (
            <div
              className="flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[12.5px] font-semibold"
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
              className="rounded-xl border px-4 py-3 text-[12.5px] font-semibold"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              {notice}
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            <div className="console-card p-4 sm:p-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Registered Stores
              </p>
              <p className="mt-2 font-display text-[26px] font-bold leading-none text-[var(--text-primary)]">
                <RollingNumber value={stats.total} />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                {stats.activeCount} accepting orders
              </p>
            </div>
            <div className="console-card p-4 sm:p-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Combined Daily Cap
              </p>
              <p className="mt-2 font-display text-[26px] font-bold leading-none text-[var(--text-primary)]">
                <RollingNumber value={stats.totalCap} suffix=" orders" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Across all active hubs</p>
            </div>
            <div className="console-card p-4 sm:p-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Dark Store Racks
              </p>
              <p className="mt-2 font-display text-[26px] font-bold leading-none text-[var(--text-primary)]">
                <RollingNumber value={stats.totalRacks} />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Ground floor capacity</p>
            </div>
            <div className="console-card p-4 sm:p-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Outlet Shelf Slots
              </p>
              <p className="mt-2 font-display text-[26px] font-bold leading-none text-[var(--text-primary)]">
                <RollingNumber value={stats.totalShelves} />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Walk-in pickup shelves</p>
            </div>
          </div>

          {loading ? (
            <ConsoleSkeleton variant="cards" rows={2} />
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {stores.map((store) => {
                const isDarkStore = store.type === "dark_store";
                const Icon = isDarkStore ? Building2 : Store;
                const deepLinkUrl = getManagerPortalUrl({
                  tab: isDarkStore ? "floor" : "counter",
                  storeId: store.id,
                });
                const isBusy = savingId === store.id;

                return (
                  <article key={store.id} className="console-card flex flex-col justify-between p-5 sm:p-6">
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--accent)]">
                            <Icon size={18} />
                          </span>
                          <div className="min-w-0">
                            <h2 className="truncate font-display text-[16px] font-bold text-[var(--text-primary)]">
                              {store.name}
                            </h2>
                            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                              <code className="rounded bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                                {store.id}
                              </code>
                              <span className="inline-flex items-center gap-1">
                                <MapPin size={11} /> {store.city}
                              </span>
                            </div>
                          </div>
                        </div>
                        <StatusPill
                          status={store.acceptingOrders ? "active" : "paused"}
                          label={store.acceptingOrders ? "Accepting Orders" : "Paused"}
                        />
                      </div>

                      {store.address && (
                        <p className="text-[12.5px] text-[var(--text-secondary)]">{store.address}</p>
                      )}

                      <div className="grid grid-cols-3 gap-3 border-y border-[var(--border-hairline)] py-3.5">
                        <div>
                          <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                            Daily Cap
                          </p>
                          <p className="tabular mt-1 text-[15px] font-bold text-[var(--text-primary)]">
                            {store.dailyCap}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                            {isDarkStore ? "Radius" : "Channel"}
                          </p>
                          <p className="tabular mt-1 text-[15px] font-bold text-[var(--text-primary)]">
                            {isDarkStore ? `${store.radiusKm} km` : "Walk-In"}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                            {isDarkStore ? "Racks" : "Shelf Slots"}
                          </p>
                          <p className="tabular mt-1 inline-flex items-center gap-1 text-[15px] font-bold text-[var(--text-primary)]">
                            <Layers size={13} className="text-[var(--text-muted)]" />
                            {isDarkStore ? store.rackCount : store.shelfSlots}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {canManage && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleToggleAccepting(store)}
                            className="console-btn-secondary"
                          >
                            {isBusy
                              ? "Saving…"
                              : store.acceptingOrders
                                ? "Pause Orders"
                                : "Resume Orders"}
                          </button>
                        )}
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => openEditDrawer(store)}
                            className="console-btn-secondary"
                          >
                            Configure
                          </button>
                        )}
                      </div>

                      <a
                        href={deepLinkUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="console-btn-primary"
                      >
                        <span>{isDarkStore ? "Open Floor Blueprint" : "Open Outlet Counter"}</span>
                        <ExternalLink size={13} />
                      </a>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Edit Drawer */}
      <SlideOverDrawer
        open={Boolean(editingStore)}
        onClose={() => setEditingStore(null)}
        title={editingStore ? `Configure ${editingStore.shortName || editingStore.name}` : "Configure Store"}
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
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Daily Order Cap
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
                    Shelf Slots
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

      {/* Add New Store Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Add new store">
          <div className="fixed inset-0 bg-[var(--bg-overlay)] backdrop-blur-[3px]" onClick={() => !creating && setAddOpen(false)} />
          <div className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-lg)]">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Add New Store</h3>
                <p className="text-[11.5px] text-[var(--text-muted)]">Creates a record in <code className="font-mono">store_locations</code>.</p>
              </div>
              <button
                type="button"
                disabled={creating}
                onClick={() => setAddOpen(false)}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)]"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
            </div>
            <form onSubmit={handleCreateStore} className="space-y-4 p-5">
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

              <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={form.acceptingOrders}
                  onChange={(e) => setForm((f) => ({ ...f, acceptingOrders: e.target.checked }))}
                />
                <span>Start accepting orders immediately</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" disabled={creating} onClick={() => setAddOpen(false)} className="console-btn-secondary">
                  Cancel
                </button>
                <button type="submit" disabled={creating} className="console-btn-primary">
                  {creating ? "Creating…" : "Create Store"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
