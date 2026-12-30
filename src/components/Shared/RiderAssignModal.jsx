import { useEffect, useMemo, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { FiAlertTriangle, FiCheck, FiMapPin, FiTruck, FiX } from "react-icons/fi";
import { functions } from "../../firebase";
import { logStaffActivity } from "../../utils/staffActivityLog";
import { directActivatedMatch, resolveActivatedArea } from "../../utils/puneAreas";
import { isTerminalOrderStatus } from "../../utils/darkStore";
import { getOrderPartialMeta } from "../../utils/partialDelivery";
import { isTestOrder as isCanonicalTestOrder } from "../../utils/canonicalAnalytics";
import { isActiveDispatchRider, isPureStoreWalkInOrder, isTestRiderLike } from "../../utils/orderPricing";

export { isActiveDispatchRider, isPureStoreWalkInOrder, isTestRiderLike };

export function canonicalAreaForOrder(order) {
  if (!order) return "";
  const addressParts = [
    order.areaKey,
    order.area,
    typeof order.deliveryAddress === "string"
      ? order.deliveryAddress
      : order.deliveryAddress?.area || order.deliveryAddress?.address || order.deliveryAddress?.scAddress,
    order.location?.area,
    order.location?.address,
    order.userEnteredAddress,
    order.address,
    order.customerAddress,
  ]
    .filter(Boolean)
    .join(", ");
  const lat = order.location?.latitude ?? order.location?.lat ?? order.deliveryAddress?.lat ?? null;
  const lng = order.location?.longitude ?? order.location?.lng ?? order.deliveryAddress?.lng ?? null;
  return (
    resolveActivatedArea({
      areaKey: order.areaKey || "",
      text: addressParts,
      lat,
      lng,
      allowStoreHqFallback: Boolean(addressParts || (lat != null && lng != null)),
    }) ||
    order.area ||
    ""
  );
}

export function fullAddressForOrder(order) {
  if (!order) return "";
  if (typeof order.address === "string" && order.address.trim()) return order.address.trim();
  if (typeof order.deliveryAddress === "string" && order.deliveryAddress.trim()) return order.deliveryAddress.trim();
  if (order.deliveryAddress && typeof order.deliveryAddress === "object") {
    const { scAddress, addressLine, address, userEnteredAddress, scCity, scZip, pincode } = order.deliveryAddress;
    const joined = [addressLine || scAddress || address || userEnteredAddress, scCity, scZip || pincode]
      .filter(Boolean)
      .join(", ");
    if (joined) return joined;
  }
  if (order.location && typeof order.location === "object") {
    const joined = [order.userEnteredAddress, order.location.address || order.location.userEnteredAddress]
      .filter(Boolean)
      .filter((v, i, arr) => arr.indexOf(v) === i)
      .join(", ");
    if (joined) return joined;
  }
  return order.userEnteredAddress || order.customerAddress || "";
}

export function resolveOrderCollection(order) {
  if (!order) return "cartdetails";
  if (order._collection) return order._collection;
  if (order.source === "hostels" || order.source === "hostels_orders") return "hostels_orders";
  return "cartdetails";
}

const TERMINAL_RIDER_STATUSES = new Set([
  "delivered",
  "delivered_at_next_door",
  "completed",
  "cancelled",
  "canceled",
  "archived",
  "abandoned",
  "rejected",
  "refunded",
]);

const IN_STORE_STATUSES = new Set([
  "order picked up",
  "picked up",
  "picked_up",
  "reached store",
  "reached_store",
  "reached laundry facility",
  "reached_laundry",
  "at_store",
  "in_store",
  "store_intake",
  "tagging intake",
  "sorting pre-wash",
  "washing",
  "drying",
  "ironing",
  "folding",
  "packing",
  "processing",
]);

export function getOrderActiveLeg(order) {
  if (!order || order.deleted === true || order.isDeleted === true || order.archived === true) {
    return null;
  }
  if (isCanonicalTestOrder(order) || order.isStorePickup === true || isPureStoreWalkInOrder(order)) {
    return null;
  }
  const primarySt = String(order.rawStatus || order.status || "").toLowerCase().trim();
  const zoneSt = String(order.zoneStatus || "").toLowerCase().trim();
  const st = primarySt || zoneSt;
  const isPartial = st.includes("partial") || order.partialDelivery === true;
  if (!isPartial && (TERMINAL_RIDER_STATUSES.has(st) || isTerminalOrderStatus(st))) return null;
  if (!isPartial && zoneSt && (TERMINAL_RIDER_STATUSES.has(zoneSt) || isTerminalOrderStatus(zoneSt))) {
    if (!primarySt || IN_STORE_STATUSES.has(primarySt)) return null;
  }
  if (
    order.partialDeliveryReady === true ||
    st.includes("ready for delivery") ||
    st.includes("out for delivery") ||
    st.includes("delivery partner")
  ) {
    return "delivery";
  }
  if (isPartial || IN_STORE_STATUSES.has(st)) return null;
  return "pickup";
}

export function getActiveRiderIdForOrder(order) {
  const leg = getOrderActiveLeg(order);
  if (!leg) return "";
  if (leg === "delivery") {
    const explicitDelivId = String(order.deliveryRiderId || "").trim();
    const explicitDelivName = String(order.deliveryRiderName || "").trim();
    const rawGenericId = String(order.riderId || "").trim();
    const pickupId = String(order.pickupRiderId || "").trim();
    if (!explicitDelivId && !explicitDelivName && !order.deliveryRiderAssignedAt && pickupId && rawGenericId === pickupId) {
      return "";
    }
    return explicitDelivId || rawGenericId;
  }
  return String(order.riderId || order.pickupRiderId || "").trim();
}

export function computeRiderOpenOrderCounts(orders = []) {
  const counts = new Map();
  for (const o of orders || []) {
    if (!o) continue;
    const rid = getActiveRiderIdForOrder(o);
    if (!rid) continue;
    counts.set(rid, (counts.get(rid) || 0) + 1);
  }
  return counts;
}

export function canonicalRiderAreas(rawAreas) {
  const out = [];
  const seen = new Set();
  for (const a of rawAreas || []) {
    const canon = directActivatedMatch(a) || String(a || "").trim();
    if (canon && !seen.has(canon.toLowerCase())) {
      seen.add(canon.toLowerCase());
      out.push(canon);
    }
  }
  return out;
}

export default function RiderAssignModal({
  open,
  order,
  riders = [],
  riderLoads = new Map(),
  dailyCap = 20,
  initialRiderId = "",
  onAssigned,
  onClose,
}) {
  const [selectedRiderId, setSelectedRiderId] = useState(initialRiderId || "");
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setSelectedRiderId(initialRiderId || order?.deliveryRiderId || order?.riderId || "");
    setSearch("");
    setError("");
    setSaving(false);
  }, [open, order?.id, initialRiderId]);

  const activeRiders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (riders || [])
      .filter((r) => isActiveDispatchRider(r))
      .filter((r) => {
        if (!q) return true;
        return [r.name, r.phone, ...(r.assignedAreas || [])].some((v) => String(v || "").toLowerCase().includes(q));
      })
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
  }, [riders, search]);

  if (!open || !order) return null;

  const orderArea = canonicalAreaForOrder(order);
  const orderAddress = fullAddressForOrder(order);
  const orderLabel = order.globalOrderNumber || order.id;
  const colName = resolveOrderCollection(order);
  const selectedRider = activeRiders.find((r) => r.id === selectedRiderId) || (riders || []).find((r) => r.id === selectedRiderId);
  const selectedLoad = selectedRider ? Number(riderLoads.get(selectedRider.id) || 0) : 0;
  const isAtCap = selectedRider && selectedLoad >= dailyCap;

  const handleConfirm = async () => {
    if (!selectedRiderId || saving) return;
    setSaving(true);
    setError("");
    try {
      await httpsCallable(functions, "adminAssignOrder")({
        orderId: String(order.id),
        riderId: String(selectedRiderId),
        collection: colName,
      });
      logStaffActivity({
        action: "rider_assigned",
        details: `Assigned Order #${order.globalOrderNumber || order.id} to ${selectedRider?.name || selectedRiderId}`,
        metadata: { orderId: String(order.id), riderId: String(selectedRiderId), riderName: selectedRider?.name || "", collection: colName },
      });
      onAssigned?.({ order, rider: selectedRider });
      onClose?.();
    } catch (err) {
      const msg = String(err?.message || "Failed to assign order.");
      setError(msg.replace(/^.*?:\s(?=[A-Z])/, ""));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={() => !saving && onClose?.()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Assign Rider for order ${orderLabel}`}
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4" style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface-2)" }}>
          <div>
            <h3 className="font-display flex items-center gap-2 text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
              <FiTruck size={14} style={{ color: "var(--text-muted)" }} />
              Assign / Reassign Rider · #{orderLabel}
            </h3>
            <p className="mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
              {order.customerName || order.userName || "Customer"} · {colName}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => onClose?.()}
            className="console-btn-secondary h-8 w-8 p-0"
          >
            <FiX size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-5 text-xs">
          {(() => {
            const pm = getOrderPartialMeta(order);
            if (!pm.restAssignBanner && !pm.partReadyLabel) return null;
            return (
              <div
                className="rounded-xl border px-3 py-2 text-[11.5px] font-semibold"
                style={{
                  backgroundColor: pm.amountDue > 0 ? "var(--sem-amber-bg)" : "var(--accent-soft)",
                  borderColor: pm.amountDue > 0 ? "var(--sem-amber-bd)" : "var(--accent-border)",
                  color: pm.amountDue > 0 ? "var(--sem-amber-fg)" : "var(--accent-ink)",
                }}
              >
                {pm.restAssignBanner || pm.partReadyLabel}
                {pm.partReadyLabel && pm.restAssignBanner ? ` · ${pm.partReadyLabel}` : ""}
              </div>
            );
          })()}
          {/* Full Address + Canonical Area Pill */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Location</span>
              {orderArea && (
                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-extrabold text-emerald-800">
                  <FiMapPin size={10} /> {orderArea}
                </span>
              )}
            </div>
            <p className="text-xs font-medium text-slate-700 break-words whitespace-normal">
              {orderAddress || "No address provided"}
            </p>
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter riders by name, phone, or area..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold outline-none focus:border-emerald-600 focus:bg-white"
          />

          <div className="max-h-64 space-y-1.5 overflow-y-auto pr-1">
            {activeRiders.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">No active riders match your search.</p>
            ) : (
              activeRiders.map((r) => {
                const load = Number(riderLoads.get(r.id) || 0);
                const full = load >= dailyCap;
                const areas = canonicalRiderAreas(r.assignedAreas);
                const areaMatch = orderArea && areas.some((a) => a.toLowerCase() === orderArea.toLowerCase());
                const selected = r.id === selectedRiderId;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => {
                      setSelectedRiderId(r.id);
                      setError("");
                    }}
                    className={`flex w-full items-start justify-between gap-2 rounded-xl border p-3 text-left transition ${
                      selected
                        ? "border-[#1390f1] bg-[var(--accent-soft)] ring-1 ring-[#1390f1]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-extrabold text-slate-900">{r.name || r.email}</span>
                        {r.onDuty ? (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-emerald-800">
                            On Duty
                          </span>
                        ) : (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-slate-500">
                            Off Duty
                          </span>
                        )}
                        {areaMatch && (
                          <span className="rounded bg-blue-100 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-blue-800">
                            Area Match
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {areas.length > 0 ? (
                          areas.map((a) => (
                            <span
                              key={a}
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                orderArea && a.toLowerCase() === orderArea.toLowerCase()
                                  ? "bg-emerald-600 text-white"
                                  : "bg-slate-100 text-slate-600"
                              }`}
                            >
                              {a}
                            </span>
                          ))
                        ) : (
                          <span className="text-[10px] font-semibold text-amber-700">No assigned area</span>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span
                        className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-black ${
                          full
                            ? "bg-rose-100 text-rose-800 border border-rose-200"
                            : load >= Math.ceil(dailyCap * 0.8)
                              ? "bg-amber-100 text-amber-800 border border-amber-200"
                              : "bg-emerald-100 text-emerald-800 border border-emerald-200"
                        }`}
                      >
                        {load} / {dailyCap}
                      </span>
                      {selected && (
                        <span className="inline-flex items-center gap-0.5 text-[10px] font-extrabold text-[var(--accent-ink)]">
                          <FiCheck size={11} /> Selected
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {isAtCap && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-800">
              <FiAlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                {selectedRider?.name} is currently at or above the daily cap ({selectedLoad}/{dailyCap}). The server will reject assignment unless orders are reassigned first.
              </span>
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3">
          <button
            type="button"
            disabled={saving}
            onClick={() => onClose?.()}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving || !selectedRiderId}
            onClick={handleConfirm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-extrabold text-white hover:bg-[#0d7ad1] disabled:opacity-45"
          >
            {saving ? "Assigning..." : `Confirm Assign to ${selectedRider?.name || "Rider"}`}
          </button>
        </div>
      </div>
    </div>
  );
}
