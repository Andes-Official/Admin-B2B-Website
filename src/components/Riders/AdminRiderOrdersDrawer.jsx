import { useEffect, useMemo, useState } from "react";
import { collection, deleteDoc, doc, getDocs, query, runTransaction, serverTimestamp, setDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertTriangle,
  FiChevronDown,
  FiChevronUp,
  FiClock,
  FiEdit3,
  FiEye,
  FiMapPin,
  FiPackage,
  FiPhone,
  FiRepeat,
  FiSlash,
  FiTrash2,
  FiTruck,
  FiUserMinus,
  FiX,
} from "react-icons/fi";
import { auth, db, functions } from "../../firebase";
import { recordDeletionReport } from "../../utils/deletionReports";
import { logStaffActivity } from "../../utils/staffActivityLog";
import { bagDisplayCode, resolveOrderRouteDate, todayIstStr, tsToMs } from "../../utils/darkStore";
import {
  classifyOrderDelay,
  compareDelayedOrders,
  formatShortIstDate,
  formatShortIstDateTime,
} from "../../utils/delayClassification";
import RiderAssignModal, {
  canonicalAreaForOrder,
  canonicalRiderAreas,
  fullAddressForOrder,
  getActiveRiderIdForOrder,
  getOrderActiveLeg,
  resolveOrderCollection,
} from "../Shared/RiderAssignModal";

const ADMIN_ORDER_STATUSES = [
  "pending",
  "pickup partner on the way",
  "order picked up",
  "reached laundry facility",
  "processing",
  "ready for delivery",
  "delivery partner on the way",
  "out for delivery",
  "delivered",
];

const CANCEL_REASON_PRESETS = [
  "Customer requested cancellation",
  "Duplicate order",
  "Customer unreachable",
  "Outside serviceable area",
  "Wrong address / details",
];

function formatOrderServices(o) {
  const list = [];
  if (Array.isArray(o?.services) && o.services.length > 0) {
    for (const s of o.services) {
      if (typeof s === "string") list.push(s);
      else if (s && typeof s === "object") {
        const name = s.name || s.serviceName || s.title || s.service || "Service";
        const qty = s.quantity ?? s.count ?? s.weight;
        list.push(qty ? `${name} (${qty})` : name);
      }
    }
  } else if (Array.isArray(o?.items) && o.items.length > 0) {
    for (const it of o.items) {
      if (typeof it === "string") list.push(it);
      else if (it && typeof it === "object") {
        const name = it.name || it.itemName || it.service || "Item";
        const qty = it.quantity ?? it.count ?? it.weight;
        list.push(qty ? `${name} × ${qty}` : name);
      }
    }
  } else if (o?.serviceType || o?.service) {
    list.push(String(o.serviceType || o.service));
  }
  return list;
}

function formatOrderTotal(o) {
  const raw = o?.totalAmount ?? o?.totalCost ?? o?.finalAmount ?? o?.amount ?? o?.price ?? o?.total;
  const n = Number(raw);
  return Number.isFinite(n) ? `₹${Math.round(n)}` : "—";
}

function fmtIstTime(val) {
  const ms = tsToMs(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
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
  canDelete = false,
  onOpenMassReassign,
  onEditRider,
  onDisableRider,
  onReenableRider,
  onDeleteRider,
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
  const [expandedOrderId, setExpandedOrderId] = useState("");
  const [unassignTarget, setUnassignTarget] = useState(null);
  const [unassignReason, setUnassignReason] = useState("");
  const [unassignBusy, setUnassignBusy] = useState(false);
  const [statusTarget, setStatusTarget] = useState(null); // { order, nextStatus, reason }
  const [statusBusy, setStatusBusy] = useState(false);
  const [cancelTarget, setCancelTarget] = useState(null); // { order, step: 1 | 2, reason }
  const [cancelBusy, setCancelBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null); // { order, step: 1 | 2, reason, confirmWord }
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [sectionFilter, setSectionFilter] = useState("all"); // all | pickups | deliveries | in_store | upcoming | history
  const [orderSearch, setOrderSearch] = useState("");
  const [upcomingOpen, setUpcomingOpen] = useState(false);

  const todayIst = todayIstStr();
  const riderId = rider?.id || "";
  const riderKeySet = useMemo(
    () => new Set([rider?.id, rider?.uid, rider?.riderId].map((v) => String(v || "").trim()).filter(Boolean)),
    [rider?.id, rider?.uid, rider?.riderId]
  );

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

  const { pickups, deliveries, inStore, upcoming, historyAll, allOpen, delayedCount } = useMemo(() => {
    const pick = [];
    const del = [];
    const ins = [];
    const fut = [];
    const hist = [];
    let dCount = 0;
    const isInStoreStatus = (st) =>
      /picked\s*up|reached\s*(store|laundry)|at_store|in_store|store_intake|tagging|sorting|washing|drying|ironing|folding|packing|processing/i.test(st);
    const matchesAnyKey = (o) =>
      [o?.riderId, o?.pickupRiderId, o?.deliveryRiderId, o?.rider?.id, o?.rider?.riderId]
        .map((v) => String(v || "").trim())
        .some((v) => v && riderKeySet.has(v));
    for (const o of orders || []) {
      const linked = bagsByOrder.get(o.id) || [];
      const delayInfo = classifyOrderDelay(o, { bags: linked, todayDay: todayIst });
      const leg = getOrderActiveLeg(o);
      const rawSt = String(o?.rawStatus || o?.status || o?.zoneStatus || "").toLowerCase().trim();
      const anyMatch = matchesAnyKey(o);
      if (anyMatch) {
        hist.push({ ...o, _leg: leg || (isInStoreStatus(rawSt) ? "in_store" : "history"), _delay: delayInfo, _isFuture: false });
      }
      if (!leg) {
        if (anyMatch && isInStoreStatus(rawSt) && !/delivered|completed|cancel/i.test(rawSt)) {
          ins.push({ ...o, _leg: "in_store", _delay: delayInfo, _isFuture: false });
        }
        continue;
      }
      const ownerId = getActiveRiderIdForOrder(o);
      if (!ownerId || !riderKeySet.has(ownerId)) continue;
      const isFuture =
        !delayInfo.isOperationalDelay &&
        !delayInfo.isCustomerHold &&
        ((leg === "pickup" && delayInfo.pickupDay && delayInfo.pickupDay > todayIst) ||
          (leg === "delivery" && delayInfo.dropDay && delayInfo.dropDay > todayIst));
      const enriched = { ...o, _leg: leg, _delay: delayInfo, _isFuture: isFuture };
      if (delayInfo.isOperationalDelay) dCount += 1;
      if (isFuture) {
        fut.push(enriched);
      } else if (leg === "delivery") {
        del.push(enriched);
      } else {
        pick.push(enriched);
      }
    }
    const sortActive = (a, b) => {
      const cmp = compareDelayedOrders(a, b);
      if (cmp !== 0) return cmp;
      return String(resolveOrderRouteDate(a) || "9999").localeCompare(String(resolveOrderRouteDate(b) || "9999"));
    };
    pick.sort(sortActive);
    del.sort(sortActive);
    fut.sort((a, b) =>
      String(a._leg === "delivery" ? a._delay.dropDay : a._delay.pickupDay || "9999").localeCompare(
        String(b._leg === "delivery" ? b._delay.dropDay : b._delay.pickupDay || "9999")
      )
    );
    return { pickups: pick, deliveries: del, inStore: ins, upcoming: fut, historyAll: hist, allOpen: [...pick, ...del, ...fut], delayedCount: dCount };
  }, [orders, riderKeySet, bagsByOrder, todayIst]);

  const handleConfirmUnassign = async () => {
    if (!unassignTarget || unassignBusy) return;
    setUnassignBusy(true);
    try {
      const colName = resolveOrderCollection(unassignTarget);
      await httpsCallable(functions, "adminUnassignOrder")({
        orderId: String(unassignTarget.id),
        collection: colName,
        reason: unassignReason.trim() || `Unassigned from ${rider?.name || "rider"} by admin`,
      });
      logStaffActivity({
        action: "rider_unassigned",
        details: `Unassigned Order #${unassignTarget.globalOrderNumber || unassignTarget.id} from ${rider?.name || riderId}`,
        metadata: { orderId: String(unassignTarget.id), riderId, collection: colName, reason: unassignReason.trim() },
      });
      onToast?.(`Unassigned Order #${unassignTarget.globalOrderNumber || unassignTarget.id} — moved back to unassigned queue.`);
      setUnassignTarget(null);
      setUnassignReason("");
    } catch (err) {
      onError?.(String(err?.message || "Failed to unassign order.").replace(/^.*?:\s(?=[A-Z])/, ""));
    } finally {
      setUnassignBusy(false);
    }
  };

  const handleConfirmStatusChange = async () => {
    if (!statusTarget?.order || !statusTarget?.nextStatus || statusBusy) return;
    setStatusBusy(true);
    try {
      const colName = resolveOrderCollection(statusTarget.order);
      await httpsCallable(functions, "adminUpdateOrderStatus")({
        orderId: String(statusTarget.order.id),
        collection: colName,
        status: statusTarget.nextStatus,
        reason: statusTarget.reason?.trim() || "Updated from rider orders drawer",
      });
      logStaffActivity({
        action: "order_status_changed",
        details: `Set Order #${statusTarget.order.globalOrderNumber || statusTarget.order.id} status to "${statusTarget.nextStatus}"`,
        metadata: { orderId: String(statusTarget.order.id), status: statusTarget.nextStatus, collection: colName, reason: statusTarget.reason?.trim() || "" },
      });
      onToast?.(
        `Order #${statusTarget.order.globalOrderNumber || statusTarget.order.id} status set to "${statusTarget.nextStatus}".`
      );
      setStatusTarget(null);
    } catch (err) {
      onError?.(String(err?.message || "Failed to update order status.").replace(/^.*?:\s(?=[A-Z])/, ""));
    } finally {
      setStatusBusy(false);
    }
  };

  const handleConfirmCancelOrder = async () => {
    if (!cancelTarget?.order || cancelBusy) return;
    const reason = (cancelTarget.reason || "").trim();
    if (reason.length < 3) {
      onError?.("Enter a cancellation reason (at least 3 characters).");
      return;
    }
    setCancelBusy(true);
    try {
      const colName = resolveOrderCollection(cancelTarget.order);
      await httpsCallable(functions, "adminCancelOrder")({
        orderId: String(cancelTarget.order.id),
        collection: colName,
        reason,
      });
      logStaffActivity({
        action: "order_cancelled",
        details: `Cancelled Order #${cancelTarget.order.globalOrderNumber || cancelTarget.order.id} · Reason: ${reason}`,
        metadata: { orderId: String(cancelTarget.order.id), collection: colName, reason, riderId },
      });
      onToast?.(
        `Cancelled Order #${cancelTarget.order.globalOrderNumber || cancelTarget.order.id} and released any linked rider & bags.`
      );
      setCancelTarget(null);
    } catch (err) {
      onError?.(String(err?.message || "Failed to cancel order.").replace(/^.*?:\s(?=[A-Z])/, ""));
    } finally {
      setCancelBusy(false);
    }
  };

  const handleConfirmDeleteOrder = async () => {
    if (!canDelete || !deleteTarget?.order || deleteBusy) return;
    const reason = (deleteTarget.reason || "").trim();
    if (reason.length < 3) {
      onError?.("Enter a deletion reason (at least 3 characters).");
      return;
    }
    if (String(deleteTarget.confirmWord || "").trim().toUpperCase() !== "DELETE") {
      onError?.('Type "DELETE" to confirm permanent deletion.');
      return;
    }
    setDeleteBusy(true);
    try {
      const o = deleteTarget.order;
      const colName = resolveOrderCollection(o);
      // Release any linked jute bags and dark store slots first
      const linked = bagsByOrder.get(o.id) || [];
      for (const b of linked) {
        try {
          await setDoc(
            doc(db, "jute_bags", b.id),
            {
              status: "unassigned",
              bag_stage: null,
              slot_id: null,
              current_order_id: null,
              current_customer_name: null,
              current_service: null,
              priority_pinned: false,
              priority_pin_note: "",
              updated_at: serverTimestamp(),
            },
            { merge: true }
          );
          if (b.slot_id) {
            const slotRef = doc(db, "dark_store_slots", b.slot_id);
            await runTransaction(db, async (tx) => {
              const sSnap = await tx.get(slotRef);
              if (!sSnap.exists()) return;
              const prevIds = Array.isArray(sSnap.data()?.bagIds) ? sSnap.data().bagIds : [];
              const nextIds = prevIds.filter((id) => String(id).trim() !== b.id);
              tx.set(slotRef, { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() }, { merge: true });
            }).catch(() => {});
          }
        } catch {}
      }
      await deleteDoc(doc(db, colName, String(o.id)));
      await recordDeletionReport({
        category: "b2c_orders",
        actionLabel: `Deleted Order #${o.globalOrderNumber || o.id} from Rider Drawer`,
        reason,
        actor: {
          uid: auth.currentUser?.uid || "",
          email: auth.currentUser?.email || "",
        },
        records: [
          {
            id: o.id,
            collection: colName,
            orderNumber: o.globalOrderNumber || o.id,
            customerName: o.userName || o.customerName || "",
            customerMobile: o.userMobile || o.customerNumber || o.phoneNumber || "",
            status: o.rawStatus || o.status || "",
            riderId: rider?.id || "",
            riderName: rider?.name || "",
          },
        ],
      }).catch(() => {});
      onToast?.(
        `Permanently deleted Order #${o.globalOrderNumber || o.id} and logged it in Deletion Reports.`
      );
      setDeleteTarget(null);
    } catch (err) {
      onError?.(String(err?.message || "Failed to delete order.").replace(/^.*?:\s(?=[A-Z])/, ""));
    } finally {
      setDeleteBusy(false);
    }
  };

  const activeOrders = useMemo(() => [...pickups, ...deliveries], [pickups, deliveries]);
  const rawShownOrders =
    sectionFilter === "pickups"
      ? pickups
      : sectionFilter === "deliveries"
        ? deliveries
        : sectionFilter === "in_store"
          ? inStore
          : sectionFilter === "upcoming"
            ? upcoming
            : sectionFilter === "history"
              ? historyAll
              : activeOrders;
  const shownOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase().replace(/^#/, "");
    if (!q) return rawShownOrders;
    const pool = sectionFilter === "all" ? historyAll : rawShownOrders;
    return pool.filter((o) =>
      [o.globalOrderNumber, o.id, o.userName, o.customerName, o.userMobile, o.customerNumber, o.area, o.address, ...(o.juteBagIds || [])]
        .some((v) => String(v || "").toLowerCase().includes(q))
    );
  }, [rawShownOrders, historyAll, orderSearch, sectionFilter]);

  if (!rider) return null;

  const areas = canonicalRiderAreas(rider.assignedAreas);
  const isDisabled = Boolean(
    rider.removedAt ||
    rider.isActive === false ||
    (rider.isActive === undefined && rider.active === false)
  );
  const isRiderAccount = !rider.role || rider.role === "rider";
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
      logStaffActivity({
        action: "rider_shift_updated",
        details: `Updated shift for ${rider?.name || riderId} on ${editingShift.date} → ${shiftForm.status}`,
        metadata: { riderId, date: editingShift.date, status: shiftForm.status, note: shiftForm.note.trim() },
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
                    isDisabled
                      ? "bg-rose-100 text-rose-800"
                      : rider.onDuty
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {isDisabled ? "Disabled" : rider.onDuty ? "On Duty" : "Off Duty"}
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
              {isRiderAccount && (canManage || canDelete) && (onEditRider || onDisableRider || onReenableRider || onDeleteRider) && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {isDisabled ? (
                    <>
                      {canManage && onReenableRider && (
                        <button
                          type="button"
                          onClick={() => onReenableRider(rider)}
                          className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-extrabold text-emerald-800 hover:bg-emerald-100"
                        >
                          Re-enable Account
                        </button>
                      )}
                      {canDelete && onDeleteRider && (
                        <button
                          type="button"
                          onClick={() => onDeleteRider(rider)}
                          className="rounded-lg border border-rose-300 bg-rose-600 px-2.5 py-1 text-[11px] font-extrabold text-white hover:bg-rose-700"
                        >
                          Delete Permanently
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      {canManage && onEditRider && (
                        <button
                          type="button"
                          onClick={() => onEditRider(rider)}
                          className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-extrabold text-blue-700 hover:bg-blue-100"
                        >
                          Edit
                        </button>
                      )}
                      {canDelete && onDisableRider && (
                        <button
                          type="button"
                          onClick={() => onDisableRider(rider)}
                          className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-900 hover:bg-amber-100"
                        >
                          Disable
                        </button>
                      )}
                      {canDelete && onDeleteRider && (
                        <button
                          type="button"
                          onClick={() => onDeleteRider(rider)}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-extrabold text-rose-700 hover:bg-rose-100"
                        >
                          Delete
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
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
              <div className="flex flex-wrap rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
                {[
                  ["all", `Due Now (${activeOrders.length})`],
                  ["pickups", `Pickups (${pickups.length})`],
                  ["deliveries", `Deliveries (${deliveries.length})`],
                  ["in_store", `In Store (${inStore.length})`],
                  ...(upcoming.length > 0 ? [["upcoming", `Upcoming (${upcoming.length})`]] : []),
                  ["history", `History / All (${historyAll.length})`],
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
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Search #order (e.g. #3574), name, phone, bag…"
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 outline-none focus:border-emerald-600"
              />
              {delayedCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 text-[10.5px] font-black text-rose-800">
                  <FiAlertTriangle size={11} /> {delayedCount} Delayed (Pickup P0 first)
                </span>
              )}
            </div>

            {shownOrders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                {sectionFilter === "all" && upcoming.length > 0
                  ? `No orders due today or overdue. ${upcoming.length} scheduled future order(s) are tucked under Upcoming below.`
                  : "No open orders in this section."}
              </div>
            ) : (
              <div className="space-y-2">
                {shownOrders.map((o) => {
                  const orderArea = canonicalAreaForOrder(o);
                  const fullAddr = fullAddressForOrder(o);
                  const linkedBags = bagsByOrder.get(o.id) || [];
                  const delayInfo = o._delay || classifyOrderDelay(o, { bags: linkedBags, todayDay: todayIst });
                  const isOverdue = delayInfo.isOperationalDelay;
                  const bagCodes = linkedBags.length
                    ? linkedBags.map((b) => bagDisplayCode(b))
                    : Array.isArray(o.juteBagIds)
                      ? o.juteBagIds
                      : [];
                  const isDel = (o._leg || getOrderActiveLeg(o)) === "delivery";
                  const isExpanded = expandedOrderId === o.id;
                  const services = formatOrderServices(o);
                  const totalLabel = formatOrderTotal(o);
                  const phone = o.userMobile || o.customerNumber || o.phoneNumber || "";
                  const routeDate = resolveOrderRouteDate(o);
                  return (
                    <div
                      key={`${o._collection || o.source || "ord"}-${o.id}`}
                      className={`rounded-xl border p-3.5 space-y-2 transition ${
                        isOverdue ? "border-rose-300 bg-rose-50/40" : delayInfo.isCustomerHold ? "border-indigo-200 bg-indigo-50/30" : o._isFuture ? "border-sky-200 bg-sky-50/20" : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div
                        className="flex flex-wrap items-start justify-between gap-2 cursor-pointer"
                        onClick={() => setExpandedOrderId(isExpanded ? "" : o.id)}
                      >
                        <div className="min-w-0 flex-1">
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
                              <span
                                className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-black uppercase text-white ${
                                  delayInfo.category === "pickup_delay" ? "bg-rose-700" : "bg-amber-600"
                                }`}
                              >
                                <FiAlertTriangle size={9} /> {delayInfo.delayText}
                              </span>
                            )}
                            {delayInfo.isCustomerHold && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-indigo-700 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-white">
                                {delayInfo.delayText}
                              </span>
                            )}
                            {o._isFuture && (
                              <span className="rounded bg-sky-600 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-white">
                                Upcoming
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
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900">
                            <span>{o.userName || o.customerName || "Customer"}</span>
                            {phone && (
                              <a
                                href={`tel:${phone}`}
                                onClick={(e) => e.stopPropagation()}
                                className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-blue-700 hover:underline"
                              >
                                <FiPhone size={10} /> {phone}
                              </a>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpandedOrderId(isExpanded ? "" : o.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[10.5px] font-bold text-slate-600 hover:bg-slate-100"
                        >
                          <FiEye size={11} /> {isExpanded ? "Hide" : "Details"}
                          {isExpanded ? <FiChevronUp size={11} /> : <FiChevronDown size={11} />}
                        </button>
                      </div>

                      {/* Upfront Booked | Pickup | Delivery dates bar */}
                      <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-slate-200/80 bg-slate-50 px-2.5 py-1.5 text-[10px]">
                        <div>
                          <span className="block text-[9px] font-black uppercase text-slate-400">Booked</span>
                          <span className="font-bold text-slate-800">{formatShortIstDateTime(delayInfo.bookedMs)}</span>
                        </div>
                        <div>
                          <span className="block text-[9px] font-black uppercase text-slate-400">Pickup</span>
                          <span className={`font-bold ${delayInfo.category === "pickup_delay" ? "text-rose-700" : "text-slate-800"}`}>
                            {formatShortIstDate(delayInfo.pickupDay)}
                            {o.pickupSlot || o.pickupTime ? ` · ${String(o.pickupSlot || o.pickupTime).slice(0, 11)}` : ""}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[9px] font-black uppercase text-slate-400">Delivery</span>
                          <span className={`font-bold ${delayInfo.category === "delivery_delay" ? "text-amber-700" : "text-slate-800"}`}>
                            {formatShortIstDate(delayInfo.dropDay)}
                            {o.dropSlot || o.dropTime ? ` · ${String(o.dropSlot || o.dropTime).slice(0, 11)}` : ""}
                          </span>
                        </div>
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
                          {totalLabel !== "—" && (
                            <span className="font-mono font-bold text-slate-800">{totalLabel}</span>
                          )}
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

                      {/* Expanded Order Details */}
                      {isExpanded && (
                        <div className="mt-2 space-y-2 rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-[11px] text-slate-700">
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Order ID</span>
                              <span className="font-mono font-bold text-slate-900 break-all">{o.id}</span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Bill / Payment</span>
                              <span className="font-bold text-slate-900">
                                {totalLabel} · {o.paymentStatus || (o.paymentDone ? "Paid" : "Unpaid")}
                                {o.paymentMethod ? ` (${o.paymentMethod})` : ""}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Assignment</span>
                              <span className="font-bold text-slate-900 capitalize">
                                {o.assignmentMethod || "auto"} · {o._collection || "cartdetails"}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Pickup Slot</span>
                              <span className="font-semibold">
                                {o.pickupDate || "—"} {o.pickupSlot || o.pickupTime || ""}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Drop Slot</span>
                              <span className="font-semibold">
                                {o.dropDate || "—"} {o.dropSlot || o.dropTime || ""}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Clothes / Weight</span>
                              <span className="font-semibold">
                                {o.clothesCount ?? o.totalClothes ?? "—"} pcs · {o.weight ?? o.totalWeight ?? "—"} kg
                              </span>
                            </div>
                          </div>
                          {services.length > 0 && (
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Services / Items</span>
                              <div className="mt-1 flex flex-wrap gap-1">
                                {services.map((svc, idx) => (
                                  <span
                                    key={idx}
                                    className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-semibold text-slate-800"
                                  >
                                    {svc}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {linkedBags.length > 0 && (
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Linked Bags &amp; Racks</span>
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {linkedBags.map((b) => (
                                  <span
                                    key={b.id}
                                    className="rounded-md bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-bold text-[#bceb90]"
                                  >
                                    {bagDisplayCode(b)}{b.slot_id ? ` · Slot ${b.slot_id}` : ""}{b.bag_stage ? ` (${b.bag_stage})` : ""}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {(o.instructions || o.notes || o.specialInstructions) && (
                            <div>
                              <span className="block text-[9.5px] font-black uppercase text-slate-400">Notes</span>
                              <p className="font-medium text-slate-700">{o.instructions || o.notes || o.specialInstructions}</p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Action Bar */}
                      {canManage && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
                          <button
                            type="button"
                            onClick={() => setAssigningOrder(o)}
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[10.5px] font-extrabold text-blue-700 hover:bg-blue-100"
                          >
                            <FiRepeat size={11} /> Reassign
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setUnassignReason("");
                              setUnassignTarget(o);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[10.5px] font-extrabold text-amber-800 hover:bg-amber-100"
                          >
                            <FiUserMinus size={11} /> Unassign
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setStatusTarget({
                                order: o,
                                nextStatus: String(o.rawStatus || o.status || "pending").toLowerCase(),
                                reason: "",
                              })
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10.5px] font-extrabold text-slate-700 hover:bg-slate-100"
                          >
                            <FiEdit3 size={11} /> Change Status
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setCancelTarget({
                                order: o,
                                step: 1,
                                reason: "",
                              })
                            }
                            className="ml-auto inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[10.5px] font-extrabold text-rose-700 hover:bg-rose-100"
                          >
                            <FiSlash size={11} /> Cancel Order
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  order: o,
                                  step: 1,
                                  reason: "",
                                  confirmWord: "",
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-600 px-2.5 py-1 text-[10.5px] font-extrabold text-white hover:bg-red-700"
                            >
                              <FiTrash2 size={11} /> Delete
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Collapsible Upcoming / Future Scheduled Section */}
            {sectionFilter !== "upcoming" && upcoming.length > 0 && (
              <div className="rounded-xl border border-sky-200 bg-sky-50/40 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setUpcomingOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-extrabold text-sky-900 hover:bg-sky-50"
                >
                  <span>Upcoming / Scheduled Future ({upcoming.length}) — not due today</span>
                  {upcomingOpen ? <FiChevronUp size={14} /> : <FiChevronDown size={14} />}
                </button>
                {upcomingOpen && (
                  <div className="space-y-1.5 border-t border-sky-200/80 p-2.5">
                    {upcoming.map((o) => (
                      <div
                        key={`fut-${o.id}`}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-black text-slate-900">#{o.globalOrderNumber || o.id}</span>{" "}
                          <span className="font-bold text-slate-700">{o.userName || o.customerName || "Customer"}</span>
                          <span className="ml-2 rounded bg-sky-100 px-1.5 py-0.5 text-[9.5px] font-black uppercase text-sky-800">
                            {o._leg === "delivery" ? "Delivery" : "Pickup"}
                          </span>
                        </div>
                        <div className="text-[10.5px] font-semibold text-slate-600">
                          Booked {formatShortIstDate(o._delay.bookedMs)} · Pickup {formatShortIstDate(o._delay.pickupDay)} · Drop {formatShortIstDate(o._delay.dropDay)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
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

      {/* Unassign Confirmation Modal */}
      {unassignTarget && (
        <div
          className="fixed inset-0 z-[96] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => !unassignBusy && setUnassignTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-5 shadow-2xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Unassign Order #{unassignTarget.globalOrderNumber || unassignTarget.id}?
                </h3>
                <p className="text-[11px] font-semibold text-slate-500">
                  Removes this order from {rider.name || "this rider"} and puts it back in the Unassigned queue.
                </p>
              </div>
              <button type="button" onClick={() => !unassignBusy && setUnassignTarget(null)} className="text-slate-400 hover:text-slate-700">
                <FiX size={16} />
              </button>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[11px] font-semibold text-amber-900">
              Auto-assignment will skip this order until a manager manually assigns a rider (or runs Re-Auto Assign).
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">Reason (optional)</label>
              <input
                type="text"
                value={unassignReason}
                onChange={(e) => setUnassignReason(e.target.value)}
                placeholder="e.g., Rider overloaded / route change"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-semibold outline-none focus:border-amber-500"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={unassignBusy}
                onClick={() => setUnassignTarget(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600"
              >
                Keep Assigned
              </button>
              <button
                type="button"
                disabled={unassignBusy}
                onClick={handleConfirmUnassign}
                className="rounded-xl bg-amber-600 px-4 py-2 font-extrabold text-white hover:bg-amber-700 disabled:opacity-50"
              >
                {unassignBusy ? "Unassigning..." : "Confirm Unassign"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Change Order Status Modal */}
      {statusTarget && (
        <div
          className="fixed inset-0 z-[96] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => !statusBusy && setStatusTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-5 shadow-2xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Change Status · #{statusTarget.order.globalOrderNumber || statusTarget.order.id}
                </h3>
                <p className="text-[11px] font-semibold text-slate-500">
                  Current: {statusTarget.order.rawStatus || statusTarget.order.status || "pending"}
                </p>
              </div>
              <button type="button" onClick={() => !statusBusy && setStatusTarget(null)} className="text-slate-400 hover:text-slate-700">
                <FiX size={16} />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">New Status</label>
              <select
                value={statusTarget.nextStatus}
                onChange={(e) => setStatusTarget((p) => ({ ...p, nextStatus: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-bold capitalize"
              >
                {ADMIN_ORDER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">Note (optional)</label>
              <input
                type="text"
                value={statusTarget.reason}
                onChange={(e) => setStatusTarget((p) => ({ ...p, reason: e.target.value }))}
                placeholder="Reason for manual status update"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={statusBusy}
                onClick={() => setStatusTarget(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={statusBusy}
                onClick={handleConfirmStatusChange}
                className="rounded-xl bg-[#112d25] px-4 py-2 font-extrabold text-[#bceb90] disabled:opacity-50"
              >
                {statusBusy ? "Updating..." : "Update Status"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restricted 2-Step Cancel Order Modal */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-[97] flex items-center justify-center bg-slate-950/65 p-4 backdrop-blur-sm"
          onClick={() => !cancelBusy && setCancelTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-5 shadow-2xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-rose-100 pb-3">
              <div>
                <span className="inline-block rounded bg-rose-100 px-2 py-0.5 text-[10px] font-black uppercase text-rose-700">
                  Step {cancelTarget.step} of 2 · Destructive Action
                </span>
                <h3 className="mt-1 text-sm font-extrabold text-rose-900">
                  Cancel Order #{cancelTarget.order.globalOrderNumber || cancelTarget.order.id}?
                </h3>
                <p className="text-[11px] font-semibold text-slate-500">
                  {cancelTarget.order.userName || cancelTarget.order.customerName || "Customer"} · {formatOrderTotal(cancelTarget.order)}
                </p>
              </div>
              <button type="button" onClick={() => !cancelBusy && setCancelTarget(null)} className="text-slate-400 hover:text-slate-700">
                <FiX size={16} />
              </button>
            </div>

            {cancelTarget.step === 1 ? (
              <>
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[11px] font-semibold text-rose-900 space-y-1">
                  <div className="font-black">Warning: Cancelling this order will:</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>Mark the order as <strong>cancelled</strong> across Admin, Manager, Store &amp; User apps</li>
                    <li>Remove it from {rider.name || "the rider"}&apos;s active load immediately</li>
                    <li>Release any linked jute bags and free their dark store rack slots</li>
                  </ul>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">
                    Cancellation Reason *
                  </label>
                  <div className="mb-2 flex flex-wrap gap-1">
                    {CANCEL_REASON_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCancelTarget((p) => ({ ...p, reason: preset }))}
                        className={`rounded-lg border px-2 py-1 text-[10.5px] font-bold ${
                          cancelTarget.reason === preset
                            ? "border-rose-600 bg-rose-600 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={cancelTarget.reason}
                    onChange={(e) => setCancelTarget((p) => ({ ...p, reason: e.target.value }))}
                    placeholder="Type reason (min 3 characters)..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-semibold outline-none focus:border-rose-500"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCancelTarget(null)}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600"
                  >
                    Go Back
                  </button>
                  <button
                    type="button"
                    disabled={cancelTarget.reason.trim().length < 3}
                    onClick={() => setCancelTarget((p) => ({ ...p, step: 2 }))}
                    className="rounded-xl bg-rose-600 px-4 py-2 font-extrabold text-white hover:bg-rose-700 disabled:opacity-40"
                  >
                    Continue to Final Warning
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl border-2 border-rose-400 bg-rose-50 p-3.5 text-[11.5px] font-bold text-rose-950 space-y-1.5">
                  <div>
                    Final confirmation: Cancel Order{" "}
                    <span className="font-mono font-black">#{cancelTarget.order.globalOrderNumber || cancelTarget.order.id}</span>?
                  </div>
                  <div className="text-[11px] font-semibold text-rose-800">
                    Reason: &ldquo;{cancelTarget.reason.trim()}&rdquo;
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={cancelBusy}
                    onClick={() => setCancelTarget((p) => ({ ...p, step: 1 }))}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={cancelBusy}
                    onClick={handleConfirmCancelOrder}
                    className="rounded-xl bg-rose-700 px-4 py-2 font-black text-white hover:bg-rose-800 disabled:opacity-50"
                  >
                    {cancelBusy ? "Cancelling..." : "Yes, Cancel Order Permanently"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Restricted 2-Step Permanent Delete Order Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-[98] flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
          onClick={() => !deleteBusy && setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl bg-white p-5 shadow-2xl text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-red-100 pb-3">
              <div>
                <span className="inline-block rounded bg-red-100 px-2 py-0.5 text-[10px] font-black uppercase text-red-700">
                  Step {deleteTarget.step} of 2 · Permanent Deletion
                </span>
                <h3 className="mt-1 text-sm font-extrabold text-red-900">
                  Delete Order #{deleteTarget.order.globalOrderNumber || deleteTarget.order.id}?
                </h3>
                <p className="text-[11px] font-semibold text-slate-500">
                  {deleteTarget.order.userName || deleteTarget.order.customerName || "Customer"} · {formatOrderTotal(deleteTarget.order)}
                </p>
              </div>
              <button type="button" onClick={() => !deleteBusy && setDeleteTarget(null)} className="text-slate-400 hover:text-slate-700">
                <FiX size={16} />
              </button>
            </div>

            {deleteTarget.step === 1 ? (
              <>
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-[11px] font-semibold text-red-900 space-y-1">
                  <div className="font-black">Danger: Deleting this order cannot be undone.</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>Permanently removes the order from Firestore across all apps</li>
                    <li>Updates rider open load counts immediately</li>
                    <li>Releases any linked jute bags and dark store rack slots</li>
                    <li>Logs the full record in <strong>Deletion Reports</strong></li>
                  </ul>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-bold uppercase text-slate-500">
                    Deletion Reason *
                  </label>
                  <input
                    type="text"
                    value={deleteTarget.reason}
                    onChange={(e) => setDeleteTarget((p) => ({ ...p, reason: e.target.value }))}
                    placeholder="e.g., Test order / duplicate entry (min 3 chars)"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-semibold outline-none focus:border-red-500"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(null)}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleteTarget.reason.trim().length < 3}
                    onClick={() => setDeleteTarget((p) => ({ ...p, step: 2 }))}
                    className="rounded-xl bg-red-600 px-4 py-2 font-extrabold text-white hover:bg-red-700 disabled:opacity-40"
                  >
                    Continue to Final Warning
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-[11.5px] font-bold text-red-950 space-y-1">
                  <div>
                    Type <span className="rounded bg-red-200 px-1.5 py-0.5 font-mono font-black">DELETE</span> below to permanently erase Order #{deleteTarget.order.globalOrderNumber || deleteTarget.order.id}.
                  </div>
                  <div className="text-[11px] font-semibold text-red-800">
                    Reason: &ldquo;{deleteTarget.reason.trim()}&rdquo;
                  </div>
                </div>
                <input
                  type="text"
                  autoFocus
                  value={deleteTarget.confirmWord}
                  onChange={(e) => setDeleteTarget((p) => ({ ...p, confirmWord: e.target.value }))}
                  placeholder="Type DELETE to confirm"
                  className="w-full rounded-xl border border-red-300 bg-white px-3 py-2 font-mono font-black uppercase tracking-wider text-red-800 outline-none focus:border-red-600"
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={deleteBusy}
                    onClick={() => setDeleteTarget((p) => ({ ...p, step: 1 }))}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={deleteBusy || deleteTarget.confirmWord.trim().toUpperCase() !== "DELETE"}
                    onClick={handleConfirmDeleteOrder}
                    className="rounded-xl bg-red-700 px-4 py-2 font-black text-white hover:bg-red-800 disabled:opacity-40"
                  >
                    {deleteBusy ? "Deleting..." : "Permanently Delete Order"}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
