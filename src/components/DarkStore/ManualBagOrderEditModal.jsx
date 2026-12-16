import { useEffect, useMemo, useState } from "react";
import { addDoc, collection, doc, getDoc, serverTimestamp, writeBatch } from "firebase/firestore";
import { getDownloadURL, listAll, ref } from "firebase/storage";
import { FiCamera, FiEdit3, FiLock, FiPackage, FiRefreshCw, FiSave, FiX } from "react-icons/fi";
import { db, storage } from "../../firebase";
import { BAG_STAGES, bagDisplayCode, WORKFLOW_LANES } from "../../utils/darkStore";
import { logStaffActivity } from "../../utils/staffActivityLog";

const BAG_STATUSES = [
  { id: "unassigned", label: "Unassigned (Free)" },
  { id: "assigned", label: "Assigned (Pickup / Active)" },
  { id: "at_store", label: "At Store" },
  { id: "out_for_delivery", label: "Out for Delivery" },
];

const ORDER_STATUSES = [
  "Order Placed",
  "Picked Up",
  "Reached Store",
  "Washing",
  "Drying",
  "Ironing",
  "Ready for Delivery",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
];

const ZONE_STATUSES = [
  { id: "", label: "No Zone Override" },
  { id: "pickup", label: "Pickup" },
  { id: "intake", label: "At Store Intake" },
  { id: "washing", label: "Washing" },
  { id: "drying", label: "Drying" },
  { id: "ironing_folding", label: "Ironing & Folding" },
  { id: "ready_for_delivery", label: "Ready for Delivery" },
  { id: "out_for_delivery", label: "Out for Delivery" },
  { id: "delivered", label: "Delivered" },
];

export default function ManualBagOrderEditModal({
  bag,
  slots = [],
  user,
  canEdit = false,
  onClose,
  onSaved,
}) {
  const [form, setForm] = useState(() => ({
    status: bag?.status || "unassigned",
    bag_stage: bag?.bag_stage || "",
    service_lane: bag?.service_lane || WORKFLOW_LANES[0].id,
    slot_id: bag?.slot_id || "",
    current_order_id: bag?.current_order_id || "",
    current_customer_name: bag?.current_customer_name || "",
    current_service: bag?.current_service || "",
    priority_pinned: Boolean(bag?.priority_pinned),
    priority_pin_note: bag?.priority_pin_note || "",
    orderStatus: "",
    orderZoneStatus: "",
    orderNote: "",
    reason: "",
  }));
  const [orderDoc, setOrderDoc] = useState(null);
  const [orderLoading, setOrderLoading] = useState(Boolean(bag?.current_order_id));
  const [extraStoragePhotos, setExtraStoragePhotos] = useState([]);
  const [lightboxUrl, setLightboxUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const resolvedOrderId = String(bag?.current_order_id || "").trim();

  useEffect(() => {
    let live = true;
    setExtraStoragePhotos([]);
    if (!resolvedOrderId) {
      setOrderDoc(null);
      setOrderLoading(false);
      return undefined;
    }
    setOrderLoading(true);
    getDoc(doc(db, "cartdetails", resolvedOrderId))
      .then(async (snap) => {
        if (!live) return;
        if (snap.exists()) {
          const data = snap.data() || {};
          setOrderDoc({ id: snap.id, ...data });
          setForm((prev) => ({
            ...prev,
            orderStatus: data.status || "",
            orderZoneStatus: data.zoneStatus || "",
            orderNote: data.dark_store_note || "",
          }));
          const hasDocPhotos =
            (Array.isArray(data.photoUrls) && data.photoUrls.length > 0) ||
            (Array.isArray(data.rewashPhotoUrls) && data.rewashPhotoUrls.length > 0) ||
            (Array.isArray(data.imageUrls) && data.imageUrls.length > 0);
          if (!hasDocPhotos) {
            const rawName = String(data.userName || data.customerName || "").trim();
            const safeFolder = rawName.toLowerCase().replace(/[^a-z0-9]/g, "_") || "unknown_user";
            const candidates = [`order_photos/${resolvedOrderId}`, `order_photos/${safeFolder}/${resolvedOrderId}`];
            for (const p of candidates) {
              try {
                const listed = await listAll(ref(storage, p));
                if (listed.items.length > 0) {
                  const urls = await Promise.all(listed.items.slice(0, 12).map((item) => getDownloadURL(item)));
                  if (live) setExtraStoragePhotos(urls.filter(Boolean));
                  break;
                }
              } catch (_) {}
            }
          }
        } else {
          setOrderDoc(null);
        }
      })
      .catch(() => {
        if (live) setOrderDoc(null);
      })
      .finally(() => {
        if (live) setOrderLoading(false);
      });
    return () => {
      live = false;
    };
  }, [resolvedOrderId]);

  const orderPhotos = useMemo(() => {
    const items = [];
    const seen = new Set();
    const pushUrl = (url, tag) => {
      const s = String(url || "").trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      items.push({ url: s, tag });
    };
    (Array.isArray(orderDoc?.photoUrls) ? orderDoc.photoUrls : []).forEach((u) => pushUrl(u, "Rider / Order"));
    (Array.isArray(orderDoc?.rewashPhotoUrls) ? orderDoc.rewashPhotoUrls : []).forEach((u) => pushUrl(u, "Rewash"));
    (Array.isArray(orderDoc?.imageUrls) ? orderDoc.imageUrls : []).forEach((u) => pushUrl(u, "Pickup Photo"));
    extraStoragePhotos.forEach((u) => pushUrl(u, "Storage Photo"));
    return items;
  }, [orderDoc, extraStoragePhotos]);

  const sortedSlots = useMemo(
    () => [...slots].sort((a, b) => String(a.slotId || "").localeCompare(String(b.slotId || ""), undefined, { numeric: true })),
    [slots]
  );

  if (!bag) return null;

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const handleQuickFreeBag = () => {
    if (!canEdit) return;
    set({
      status: "unassigned",
      bag_stage: "",
      slot_id: "",
      current_order_id: "",
      current_customer_name: "",
      current_service: "",
      priority_pinned: false,
      priority_pin_note: "",
      reason: form.reason || "Force-released / cleared bag manually",
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canEdit) return;
    setError("");
    setSaving(true);
    try {
      const reason = form.reason.trim() || "Manual dark store override";
      const prevSlotId = String(bag.slot_id || "").trim();
      const nextSlotId = String(form.slot_id || "").trim();
      const nextOrderId = form.current_order_id.trim();

      const bagPatch = {
        status: form.status || "unassigned",
        bag_stage: form.bag_stage || null,
        service_lane: form.service_lane || null,
        slot_id: nextSlotId || null,
        current_order_id: nextOrderId || null,
        current_customer_name: form.current_customer_name.trim() || null,
        current_service: form.current_service.trim() || null,
        priority_pinned: Boolean(form.priority_pinned),
        priority_pin_note: form.priority_pinned ? form.priority_pin_note.trim() : "",
        updated_at: serverTimestamp(),
        manual_override_at: serverTimestamp(),
        manual_override_by: user?.email || "admin",
      };

      const batch = writeBatch(db);
      batch.set(doc(db, "jute_bags", bag.id), bagPatch, { merge: true });

      if (prevSlotId && prevSlotId !== nextSlotId) {
        const oldSlot = slots.find((s) => s.slotId === prevSlotId);
        const nextOldIds = (oldSlot?.bagIds || []).filter((id) => id !== bag.id);
        batch.set(
          doc(db, "dark_store_slots", prevSlotId),
          { bagIds: nextOldIds, usedUnits: nextOldIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }
      if (nextSlotId && nextSlotId !== prevSlotId) {
        const newSlot = slots.find((s) => s.slotId === nextSlotId);
        const nextNewIds = Array.from(new Set([...(newSlot?.bagIds || []), bag.id]));
        batch.set(
          doc(db, "dark_store_slots", nextSlotId),
          { bagIds: nextNewIds, usedUnits: nextNewIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      const orderChanges = {};
      if (orderDoc && orderDoc.id) {
        if (form.orderStatus && form.orderStatus !== orderDoc.status) {
          orderChanges.status = form.orderStatus;
        }
        if ((form.orderZoneStatus || "") !== (orderDoc.zoneStatus || "")) {
          orderChanges.zoneStatus = form.orderZoneStatus || null;
        }
        if (form.orderNote.trim() !== String(orderDoc.dark_store_note || "").trim()) {
          orderChanges.dark_store_note = form.orderNote.trim();
        }
        if (Object.keys(orderChanges).length > 0) {
          orderChanges.updatedAt = serverTimestamp();
          batch.set(doc(db, "cartdetails", orderDoc.id), orderChanges, { merge: true });
        }
      }

      await batch.commit();

      await addDoc(collection(db, "bag_assignment_history"), {
        action: "manual_override",
        bag_id: bag.id,
        bag_code: bagDisplayCode(bag),
        order_id: nextOrderId || resolvedOrderId || null,
        before: {
          status: bag.status || null,
          bag_stage: bag.bag_stage || null,
          service_lane: bag.service_lane || null,
          slot_id: bag.slot_id || null,
          current_order_id: bag.current_order_id || null,
          order_status: orderDoc?.status || null,
          zone_status: orderDoc?.zoneStatus || null,
        },
        after: {
          status: bagPatch.status,
          bag_stage: bagPatch.bag_stage,
          service_lane: bagPatch.service_lane,
          slot_id: bagPatch.slot_id,
          current_order_id: bagPatch.current_order_id,
          order_status: orderChanges.status ?? orderDoc?.status ?? null,
          zone_status: orderChanges.zoneStatus ?? orderDoc?.zoneStatus ?? null,
        },
        reason,
        by: user?.email || "admin",
        portal: "b2b",
        at: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: "dark_store_manual_override",
        portal: "b2b",
        role: user?.role || "",
        emailOverride: user?.email || "",
        nameOverride: user?.name || "",
        uidOverride: user?.uid || "",
        details: `Manual override on bag ${bagDisplayCode(bag)}${nextOrderId ? ` (Order ${nextOrderId})` : ""}: stage=${bagPatch.bag_stage || "none"}, slot=${bagPatch.slot_id || "none"}${orderChanges.status ? `, orderStatus=${orderChanges.status}` : ""} · Reason: ${reason}`,
      });

      onSaved?.(`Saved manual override for bag ${bagDisplayCode(bag)}`);
      onClose?.();
    } catch (err) {
      setError(err?.message || "Could not save override.");
    } finally {
      setSaving(false);
    }
  };

  const statusChoices = useMemo(() => {
    const setVals = new Set(ORDER_STATUSES);
    if (orderDoc?.status) setVals.add(orderDoc.status);
    return Array.from(setVals);
  }, [orderDoc]);

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs" onClick={() => !saving && onClose?.()}>
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl bg-[#112d25] p-2 text-[#bceb90]">
              <FiPackage size={18} />
            </span>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Inspect / Override Bag <span className="font-mono">{bagDisplayCode(bag)}</span>
              </h2>
              <p className="text-xs text-slate-500">
                Bag ID: <span className="font-mono">{bag.id}</span>
                {resolvedOrderId ? (
                  <> · Linked Order: <span className="font-mono font-bold text-slate-700">{resolvedOrderId}</span></>
                ) : " · No order linked"}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <FiX size={18} />
          </button>
        </div>

        {!canEdit && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
            <FiLock size={14} className="shrink-0" />
            <span>Read-only preview. Grant &ldquo;Manual Edit Dark Store Orders/Bags&rdquo; in Staff Accounts to modify stages, slots, or order status.</span>
          </div>
        )}

        {/* Bag fields */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
              <FiEdit3 size={13} /> Bag Workflow &amp; Rack Placement
            </h3>
            {canEdit && (
              <button
                type="button"
                onClick={handleQuickFreeBag}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
              >
                <FiRefreshCw size={11} /> Unassign &amp; Free Bag
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Bag Stage</label>
              <select
                disabled={!canEdit || saving}
                value={form.bag_stage}
                onChange={(e) => set({ bag_stage: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                <option value="">None / Cleared</option>
                {BAG_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Bag Status</label>
              <select
                disabled={!canEdit || saving}
                value={form.status}
                onChange={(e) => set({ status: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                {BAG_STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Workflow Lane</label>
              <select
                disabled={!canEdit || saving}
                value={form.service_lane}
                onChange={(e) => set({ service_lane: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                {WORKFLOW_LANES.map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Rack Slot</label>
              <select
                disabled={!canEdit || saving}
                value={form.slot_id}
                onChange={(e) => set({ slot_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                <option value="">Unassigned / Floor</option>
                {sortedSlots.map((sl) => (
                  <option key={sl.slotId} value={sl.slotId}>
                    {sl.slotId} ({(sl.bagIds || []).length}/{sl.capacity ?? 2}{sl.excluded ? " · OFF" : ""})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Linked Order ID</label>
              <input
                disabled={!canEdit || saving}
                value={form.current_order_id}
                onChange={(e) => set({ current_order_id: e.target.value })}
                placeholder="e.g. ORD..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Customer Name (on bag)</label>
              <input
                disabled={!canEdit || saving}
                value={form.current_customer_name}
                onChange={(e) => set({ current_customer_name: e.target.value })}
                placeholder="Customer name"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 disabled:bg-slate-100"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-center pt-1">
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800">
              <input
                type="checkbox"
                disabled={!canEdit || saving}
                checked={form.priority_pinned}
                onChange={(e) => set({ priority_pinned: e.target.checked })}
              />
              Pin Bag to Priority Top
            </label>
            <input
              disabled={!canEdit || saving || !form.priority_pinned}
              value={form.priority_pin_note}
              onChange={(e) => set({ priority_pin_note: e.target.value })}
              placeholder="Priority note shown to floor workers"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 disabled:bg-slate-100"
            />
          </div>
        </div>

        {/* Linked CartDetails Order fields */}
        {resolvedOrderId && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                Linked Order (<span className="font-mono">{resolvedOrderId}</span>)
              </h3>
              {orderDoc && (
                <span className="text-[11px] font-semibold text-slate-500">
                  {orderDoc.customerName || orderDoc.userName || bag.current_customer_name || "Customer"}
                  {orderDoc.customerPhone || orderDoc.phone ? ` · ${orderDoc.customerPhone || orderDoc.phone}` : ""}
                </span>
              )}
            </div>

            {orderLoading ? (
              <p className="text-xs text-slate-400">Loading order record...</p>
            ) : !orderDoc ? (
              <p className="text-xs text-amber-700">Order document not found in cartdetails (bag record can still be corrected above).</p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Order Status</label>
                  <select
                    disabled={!canEdit || saving}
                    value={form.orderStatus}
                    onChange={(e) => set({ orderStatus: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
                  >
                    {statusChoices.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Dark Store Zone Status</label>
                  <select
                    disabled={!canEdit || saving}
                    value={form.orderZoneStatus}
                    onChange={(e) => set({ orderZoneStatus: e.target.value })}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
                  >
                    {ZONE_STATUSES.map((z) => (
                      <option key={z.id} value={z.id}>{z.label}</option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Dark Store / Floor Note</label>
                  <input
                    disabled={!canEdit || saving}
                    value={form.orderNote}
                    onChange={(e) => set({ orderNote: e.target.value })}
                    placeholder="Optional note for skipped stage or manual fix"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 disabled:bg-slate-100"
                  />
                </div>
                {orderPhotos.length > 0 && (
                  <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase text-slate-600">
                      <FiCamera size={12} /> Order &amp; Rider Photos ({orderPhotos.length})
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {orderPhotos.map((p) => (
                        <button
                          key={p.url}
                          type="button"
                          onClick={() => setLightboxUrl(p.url)}
                          className="group relative h-20 w-20 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs hover:ring-2 hover:ring-emerald-600"
                          title="Click to enlarge photo"
                        >
                          <img src={p.url} alt={p.tag} className="h-full w-full object-cover" loading="lazy" />
                          <span className="absolute inset-x-0 bottom-0 bg-slate-900/70 px-1 py-0.5 text-[9px] font-bold text-white truncate">
                            {p.tag}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {canEdit && (
          <div>
            <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Audit Reason (logged)</label>
            <input
              disabled={saving}
              value={form.reason}
              onChange={(e) => set({ reason: e.target.value })}
              placeholder="e.g. Worker skipped drying scan, corrected stage manually"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
            />
          </div>
        )}

        {error && <p className="rounded-xl bg-red-50 p-2.5 text-xs font-semibold text-red-700">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            {canEdit ? "Cancel" : "Close"}
          </button>
          {canEdit && (
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337] disabled:opacity-50"
            >
              <FiSave size={13} /> {saving ? "Saving..." : "Save Manual Override"}
            </button>
          )}
        </div>
      </form>
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/85 p-4"
          onClick={() => setLightboxUrl("")}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl("")}
            className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
          >
            <FiX size={20} />
          </button>
          <img
            src={lightboxUrl}
            alt="Order enlargement"
            className="max-h-[88vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
