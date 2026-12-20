import { useEffect, useMemo, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertTriangle,
  FiClock,
  FiEdit3,
  FiMapPin,
  FiPackage,
  FiRepeat,
  FiTruck,
  FiX,
} from "react-icons/fi";
import { db, functions } from "../../firebase";
import { bagDisplayCode, resolveOrderRouteDate, todayIstStr, tsToMs } from "../../utils/darkStore";
import RiderAssignModal, {
  canonicalAreaForOrder,
  canonicalRiderAreas,
  fullAddressForOrder,
} from "../Shared/RiderAssignModal";

function fmtIstTime(val) {
  const ms = tsToMs(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function fmtDuration(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

function msToDatetimeLocalIst(ms) {
  if (!ms) return "";
  const ist = new Date(ms + 5.5 * 3600 * 1000);
  return ist.toISOString().slice(0, 16);
}

function datetimeLocalIstToMs(str) {
  if (!str) return null;
  const parsed = Date.parse(`${str}:00.000+05:30`);
  return Number.isNaN(parsed) ? null : parsed;
}

function isDeliveryPhase(order) {
  const st = String(order?.rawStatus || order?.status || order?.zoneStatus || "").toLowerCase();
  return (
    st.includes("ready for delivery") ||
    st.includes("out for delivery") ||
    st.includes("delivery partner")
  );
}

export default function AdminRiderOrdersDrawer({
  rider,
  allRiders = [],
  orders = [],
  bagsByOrder = new Map(),
  riderLoads = new Map(),
  dailyCap = 20,
  linkedWorker = null,
  canManage = false,
  onOpenMassReassign,
  onToast,
  onError,
  onClose,
}) {
  const [shifts, setShifts] = useState([]);
  const [loadingShifts, setLoadingShifts] = useState(false);
  const [editingShift, setEditingShift] = useState(null);
  const [shiftForm, setShiftForm] = useState({
    status: "checked_in",
    checkInLocal: "",
    checkOutLocal: "",
    note: "",
    syncOnDuty: true,
  });
  const [savingShift, setSavingShift] = useState(false);
  const [assigningOrder, setAssigningOrder] = useState(null);
  const [sectionFilter, setSectionFilter] = useState("all"); // all | pickups | deliveries

  const todayIst = todayIstStr();
  const riderId = rider?.id || "";

  useEffect(() => {
    if (!riderId) {
      setShifts([]);
      return undefined;
    }
    let alive = true;
    setLoadingShifts(true);
    // Single-field query + client-side sort (NO composite index!)
    getDocs(query(collection(db, "rider_shifts"), where("rider_id", "==", riderId)))
      .then((snap) => {
        if (!alive) return;
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
          .slice(0, 14);
        setShifts(list);
      })
      .catch(() => {
        if (alive) setShifts([]);
      })
      .finally(() => {
        if (alive) setLoadingShifts(false);
      });
    return () => {
      alive = false;
    };
  }, [riderId]);

  const { pickups, deliveries, allOpen } = useMemo(() => {
    const pick = [];
    const del = [];
    for (const o of orders || []) {
      const assignedIds = [o.riderId, o.pickupRiderId, o.deliveryRiderId].filter(Boolean);
      if (!assignedIds.includes(riderId)) continue;
      if (isDeliveryPhase(o) || (o.deliveryRiderId === riderId && o.pickupRiderId !== riderId)) {
        del.push(o);
      } else {
        pick.push(o);
      }
    }
    const sortByRoute = (a, b) =>
      String(resolveOrderRouteDate(a) || "9999").localeCompare(String(resolveOrderRouteDate(b) || "9999"));
    pick.sort(sortByRoute);
    del.sort(sortByRoute);
    return { pickups: pick, deliveries: del, allOpen: [...pick, ...del] };
  }, [orders, riderId]);

  if (!rider) return null;

  const areas = canonicalRiderAreas(rider.assignedAreas);
  const load = Number(riderLoads.get(riderId) ?? allOpen.length);
  const loadPct = Math.min(100, Math.round((load / Math.max(1, dailyCap)) * 100));
  const riderType = String(rider.riderType || "b2c").toUpperCase();

  const startEditShift = (sh) => {
    const dateStr = sh?.date || todayIst;
    const ciMs = Number(sh?.check_in_at_ms || 0) || tsToMs(sh?.check_in_at);
    const coMs = Number(sh?.check_out_at_ms || 0) || tsToMs(sh?.check_out_at);
    setEditingShift({ ...sh, date: dateStr });
    setShiftForm({
      status: sh?.status || "checked_in",
      checkInLocal: msToDatetimeLocalIst(ciMs),
      checkOutLocal: msToDatetimeLocalIst(coMs),
      note: sh?.note || "",
      syncOnDuty: dateStr === todayIst,
    });
  };

  const handleSaveShift = async (e) => {
    e.preventDefault();
    if (!editingShift || savingShift) return;
    setSavingShift(true);
    try {
      const checkInAtMs = datetimeLocalIstToMs(shiftForm.checkInLocal);
      const checkOutAtMs = datetimeLocalIstToMs(shiftForm.checkOutLocal);
      await httpsCallable(functions, "adminUpdateRiderShift")({
        riderId,
        date: editingShift.date,
        status: shiftForm.status,
        ...(checkInAtMs != null ? { checkInAtMs } : {}),
        ...(checkOutAtMs != null ? { checkOutAtMs } : {}),
        note: shiftForm.note.trim(),
        syncOnDuty: Boolean(shiftForm.syncOnDuty),
      });
      const updated = {
        ...editingShift,
        status: shiftForm.status,
        check_in_at_ms: checkInAtMs ?? editingShift.check_in_at_ms ?? null,
        check_out_at_ms: checkOutAtMs ?? editingShift.check_out_at_ms ?? null,
        worked_minutes:
          checkInAtMs != null && checkOutAtMs != null && checkOutAtMs > checkInAtMs
            ? Math.round((checkOutAtMs - checkInAtMs) / 60000)
            : editingShift.worked_minutes || 0,
        note: shiftForm.note.trim(),
      };
      setShifts((prev) => {
        const exists = prev.some((x) => x.date === editingShift.date);
        if (exists) return prev.map((x) => (x.date === editingShift.date ? updated : x));
        return [updated, ...prev].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
      });
      setEditingShift(null);
      onToast?.(`Updated shift for ${rider.name} (${editingShift.date}).`);
    } catch (err) {
      onError?.(err?.message || "Failed to update rider shift.");
    } finally {
      setSavingShift(false);
    }
  };

  const shownOrders =
    sectionFilter === "pickups" ? pickups : sectionFilter === "deliveries" ? deliveries : allOpen;

  return (
    <div
      className="fixed inset-0 z-[80] flex justify-end bg-slate-950/55 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="border-b border-slate-200 bg-slate-50 p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-xl bg-[#112d25] p-2 text-[#bceb90]">
                  <FiTruck size={16} />
                </span>
                <h2 className="text-base font-extrabold text-slate-900">{rider.name || rider.email}</h2>
                <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-black uppercase text-indigo-800">
                  {riderType}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                    rider.onDuty ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {rider.onDuty ? "On Duty" : "Off Duty"}
                </span>
                {linkedWorker && (
                  <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-extrabold text-sky-800">
                    Worker: {linkedWorker.name}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs font-medium text-slate-500">
                {rider.phone || "No mobile"} · {rider.email || ""}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {areas.length > 0 ? (
                  areas.map((a) => (
                    <span
                      key={a}
                      className="inline-flex items-center gap-1 rounded-md bg-white border border-slate-200 px-2 py-0.5 text-[10.5px] font-bold text-slate-700"
                    >
                      <FiMapPin size={9} className="text-emerald-700" /> {a}
                    </span>
                  ))
                ) : (
                  <span className="text-[11px] font-bold text-amber-700">No assigned areas</span>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              <FiX size={18} />
            </button>
          </div>

          {/* Daily Load Bar */}
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-extrabold text-slate-800">Daily Open Load</span>
              <div className="flex items-center gap-2">
                <span
                  className={`font-mono font-black ${
                    load >= dailyCap ? "text-rose-700" : load >= Math.ceil(dailyCap * 0.8) ? "text-amber-700" : "text-emerald-700"
                  }`}
                >
                  {load} / {dailyCap} orders
                </span>
                {canManage && allOpen.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenMassReassign?.(rider, allOpen)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#112d25] px-2.5 py-1 text-[11px] font-extrabold text-[#bceb90] hover:bg-[#1a4337]"
                  >
                    <FiRepeat size={11} /> Mass Reassign
                  </button>
                )}
              </div>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all ${
                  load >= dailyCap ? "bg-rose-600" : load >= Math.ceil(dailyCap * 0.8) ? "bg-amber-500" : "bg-emerald-600"
                }`}
                style={{ width: `${loadPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
          {/* Shift Check-in / Check-out Log */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
                <FiClock size={12} className="text-emerald-700" /> Shift Check-In / Out Log
              </h3>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    const existingToday = shifts.find((s) => s.date === todayIst);
                    startEditShift(existingToday || { date: todayIst, status: rider.onDuty ? "checked_in" : "checked_out" });
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[10.5px] font-bold text-indigo-800 hover:bg-indigo-100"
                >
                  <FiEdit3 size={10} /> Edit Today&apos;s Shift
                </button>
              )}
            </div>
            {loadingShifts ? (
              <p className="text-[11px] text-slate-400">Loading shift logs...</p>
            ) : shifts.length === 0 ? (
              <p className="text-[11px] text-slate-400">No rider shifts logged yet.</p>
            ) : (
              <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                {shifts.map((sh) => (
                  <div
                    key={sh.id || sh.date}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2"
                  >
                    <div>
                      <span className="font-mono font-extrabold text-slate-900">{sh.date}</span>
                      <span
                        className={`ml-2 rounded px-1.5 py-0.5 text-[9.5px] font-black uppercase ${
                          sh.status === "checked_in" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {sh.status === "checked_in" ? "Checked In" : "Checked Out"}
                      </span>
                      <div className="mt-0.5 text-[10.5px] text-slate-600">
                        In: <strong>{fmtIstTime(sh.check_in_at_ms || sh.check_in_at)}</strong> · Out:{" "}
                        <strong>{fmtIstTime(sh.check_out_at_ms || sh.check_out_at)}</strong>
                        {Number(sh.worked_minutes) > 0 ? ` · ${fmtDuration(sh.worked_minutes)}` : ""}
                        {sh.note ? ` · ${sh.note}` : ""}
                      </div>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => startEditShift(sh)}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10.5px] font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Edit
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Assigned Open Orders */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-800">
                <FiPackage size={13} className="text-emerald-700" />
                Assigned Open Orders ({allOpen.length})
              </h3>
              <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                {[
                  ["all", `All (${allOpen.length})`],
                  ["pickups", `Pickups (${pickups.length})`],
                  ["deliveries", `Deliveries (${deliveries.length})`],
                ].map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setSectionFilter(id)}
                    className={`rounded-md px-2.5 py-1 transition ${
                      sectionFilter === id ? "bg-[#112d25] text-[#bceb90]" : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {shownOrders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                No open orders in this section.
              </div>
            ) : (
              <div className="space-y-2">
                {shownOrders.map((o) => {
                  const orderArea = canonicalAreaForOrder(o);
                  const fullAddr = fullAddressForOrder(o);
                  const routeDate = resolveOrderRouteDate(o);
                  const isOverdue = Boolean(routeDate && routeDate < todayIst);
                  const linkedBags = bagsByOrder.get(o.id) || [];
                  const bagCodes = linkedBags.length
                    ? linkedBags.map((b) => bagDisplayCode(b))
                    : Array.isArray(o.juteBagIds)
                      ? o.juteBagIds
                      : [];
                  const isDel = isDeliveryPhase(o);
                  return (
                    <div
                      key={`${o._collection || o.source || "ord"}-${o.id}`}
                      className={`rounded-xl border p-3.5 space-y-2 ${
                        isOverdue ? "border-rose-300 bg-rose-50/40" : "border-slate-200 bg-white"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-xs font-black text-slate-900">
                              #{o.globalOrderNumber || o.id}
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[9.5px] font-black uppercase ${
                                isDel ? "bg-indigo-100 text-indigo-800" : "bg-sky-100 text-sky-800"
                              }`}
                            >
                              {isDel ? "Delivery" : "Pickup"}
                            </span>
                            {orderArea && (
                              <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                                <FiMapPin size={9} /> {orderArea}
                              </span>
                            )}
                            {isOverdue && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-white">
                                <FiAlertTriangle size={9} /> Overdue ({routeDate})
                              </span>
                            )}
                            {o.priorityAutoEscalated && (
                              <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-white">
                                AUTO-SLA
                              </span>
                            )}
                            {o.slaApologyWhatsAppSent && (
                              <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-white">
                                WA SENT
                              </span>
                            )}
                          </div>
                          <div className="mt-1 text-xs font-bold text-slate-900">
                            {o.userName || o.customerName || "Customer"}
                            {o.userMobile || o.customerNumber ? (
                              <span className="ml-2 font-mono text-[10.5px] font-normal text-slate-500">
                                {o.userMobile || o.customerNumber}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        {canManage && (
                          <button
                            type="button"
                            onClick={() => setAssigningOrder(o)}
                            className="shrink-0 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[10.5px] font-extrabold text-blue-700 hover:bg-blue-100"
                          >
                            Reassign
                          </button>
                        )}
                      </div>

                      {/* Full Address — NO truncation */}
                      {fullAddr && (
                        <p className="text-[11px] font-medium leading-relaxed text-slate-600 break-words whitespace-normal">
                          {fullAddr}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-500">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">
                            {o.rawStatus || o.status || "Pending"}
                          </span>
                          {routeDate && <span>Date: <strong>{routeDate}</strong></span>}
                        </div>
                        {bagCodes.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {bagCodes.map((code) => (
                              <span
                                key={code}
                                className="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-black text-[#bceb90]"
                              >
                                {code}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Edit Rider Shift Modal */}
      {editingShift && (
        <div
          className="fixed inset-0 z-[92] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => !savingShift && setEditingShift(null)}
        >
          <form
            onSubmit={handleSaveShift}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-5 shadow-2xl text-xs"
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Edit Rider Shift · {rider.name}
                </h3>
                <p className="font-mono text-[11px] text-slate-500">{editingShift.date}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingShift(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <FiX size={16} />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">Status</label>
              <select
                value={shiftForm.status}
                onChange={(e) => setShiftForm((p) => ({ ...p, status: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-bold"
              >
                <option value="checked_in">Checked In</option>
                <option value="checked_out">Checked Out</option>
              </select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">
                  Check-In (IST)
                </label>
                <input
                  type="datetime-local"
                  value={shiftForm.checkInLocal}
                  onChange={(e) => setShiftForm((p) => ({ ...p, checkInLocal: e.target.value }))}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] font-bold"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">
                  Check-Out (IST)
                </label>
                <input
                  type="datetime-local"
                  value={shiftForm.checkOutLocal}
                  onChange={(e) => setShiftForm((p) => ({ ...p, checkOutLocal: e.target.value }))}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 font-mono text-[11px] font-bold"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">Admin Note</label>
              <input
                type="text"
                value={shiftForm.note}
                onChange={(e) => setShiftForm((p) => ({ ...p, note: e.target.value }))}
                placeholder="Reason for manual shift correction"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={shiftForm.syncOnDuty}
                onChange={(e) => setShiftForm((p) => ({ ...p, syncOnDuty: e.target.checked }))}
              />
              <span>Sync rider&apos;s live On Duty flag with this shift status</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingShift(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingShift}
                className="rounded-xl bg-[#112d25] px-4 py-2 font-extrabold text-[#bceb90] disabled:opacity-50"
              >
                {savingShift ? "Saving..." : "Save Shift"}
              </button>
            </div>
          </form>
        </div>
      )}

      <RiderAssignModal
        open={Boolean(assigningOrder)}
        order={assigningOrder}
        riders={allRiders}
        riderLoads={riderLoads}
        dailyCap={dailyCap}
        onAssigned={({ order: o, rider: target }) => {
          onToast?.(`Reassigned Order #${o.globalOrderNumber || o.id} -> ${target?.name || "rider"}.`);
        }}
        onClose={() => setAssigningOrder(null)}
      />
    </div>
  );
}
