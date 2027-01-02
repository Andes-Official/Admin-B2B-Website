import { useEffect, useMemo, useState } from "react";
import { collection, deleteDoc, doc, getDocs, limit, orderBy, query, runTransaction, serverTimestamp, setDoc, where } from "firebase/firestore";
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
import { canCancelOrDeleteOrder, collectRiderPartialTrips, fmtInrPlain } from "../../utils/partialDelivery";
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
    // Try ordered+bounded query first (avoids reading all historical shifts forever);
    // fall back to single-field limit if composite index isn't deployed.
    const fetchShifts = async () => {
      try {
        return await getDocs(query(collection(db, "rider_shifts"), where("rider_id", "==", riderId), orderBy("date", "desc"), limit(30)));
      } catch {
        return await getDocs(query(collection(db, "rider_shifts"), where("rider_id", "==", riderId), limit(60)));
      }
    };
    fetchShifts()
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
      const delayInfo = classifyOrderDelay(o, { bags: linked, referenceDay: todayIst });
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
    const guard = canCancelOrDeleteOrder(cancelTarget.order);
    if (!guard.allowed) {
      onError?.(guard.reason);
      setCancelTarget(null);
      return;
    }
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
    const delGuard = canCancelOrDeleteOrder(deleteTarget.order);
    if (!delGuard.allowed) {
      onError?.(delGuard.reason);
      setDeleteTarget(null);
      return;
    }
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
      className="fixed inset-0 z-[80] flex justify-end backdrop-blur-[3px] console-font"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <FiTruck size={15} />
                </span>
                <h2 className="font-display text-base font-bold text-[var(--text-primary)]">{rider.name || rider.email}</h2>
                <span
                  className="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase"
                  style={{
                    backgroundColor: "var(--sem-violet-bg)",
                    borderColor: "var(--sem-violet-bd)",
                    color: "var(--sem-violet-fg)",
                  }}
                >
                  {riderType}
                </span>
                <span
                  className="rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase"
                  style={
                    isDisabled
                      ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
                      : rider.onDuty
                        ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                        : { backgroundColor: "var(--sem-slate-bg)", borderColor: "var(--sem-slate-bd)", color: "var(--sem-slate-fg)" }
                  }
                >
                  {isDisabled ? "Disabled" : rider.onDuty ? "On Duty" : "Off Duty"}
                </span>
                {linkedWorker && (
                  <span
                    className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent-border)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    Worker: {linkedWorker.name}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                {rider.phone || "No mobile"} · {rider.email || ""}
              </p>
              <div className="mt-2 flex flex-wrap gap-1">
                {areas.length > 0 ? (
                  areas.map((a) => (
                    <span
                      key={a}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)]"
                    >
                      <FiMapPin size={9} style={{ color: "var(--accent)" }} /> {a}
                    </span>
                  ))
                ) : (
                  <span className="text-[11px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>No assigned areas</span>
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
                          className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                          style={{
                            backgroundColor: "var(--sem-emerald-bg)",
                            borderColor: "var(--sem-emerald-bd)",
                            color: "var(--sem-emerald-fg)",
                          }}
                        >
                          Re-enable Account
                        </button>
                      )}
                      {canDelete && onDeleteRider && (
                        <button
                          type="button"
                          onClick={() => onDeleteRider(rider)}
                          className="console-btn-danger py-1 px-2.5 text-[11px]"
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
                          className="console-btn-secondary py-1 px-2.5 text-[11px]"
                          style={{ color: "var(--accent-ink)" }}
                        >
                          Edit
                        </button>
                      )}
                      {canDelete && onDisableRider && (
                        <button
                          type="button"
                          onClick={() => onDisableRider(rider)}
                          className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                          style={{
                            backgroundColor: "var(--sem-amber-bg)",
                            borderColor: "var(--sem-amber-bd)",
                            color: "var(--sem-amber-fg)",
                          }}
                        >
                          Disable
                        </button>
                      )}
                      {canDelete && onDeleteRider && (
                        <button
                          type="button"
                          onClick={() => onDeleteRider(rider)}
                          className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                          style={{
                            backgroundColor: "var(--sem-rose-bg)",
                            borderColor: "var(--sem-rose-bd)",
                            color: "var(--sem-rose-fg)",
                          }}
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
              className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <FiX size={18} />
            </button>
          </div>

          {/* Daily Load Bar */}
          <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 console-surface-sheen">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[var(--text-primary)]">Daily Open Load</span>
              <div className="flex items-center gap-2">
                <span
                  className="tabular font-mono font-bold"
                  style={{
                    color:
                      load >= dailyCap
                        ? "var(--sem-rose-fg)"
                        : load >= Math.ceil(dailyCap * 0.8)
                          ? "var(--sem-amber-fg)"
                          : "var(--sem-emerald-fg)",
                  }}
                >
                  {load} / {dailyCap} orders
                </span>
                {canManage && allOpen.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onOpenMassReassign?.(rider, allOpen)}
                    className="console-btn-primary py-1 px-2.5 text-[11px]"
                  >
                    <FiRepeat size={11} /> Mass Reassign
                  </button>
                )}
              </div>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
              <div
                className={`h-full rounded-full transition-all ${
                  load >= dailyCap ? "bg-rose-500" : load >= Math.ceil(dailyCap * 0.8) ? "bg-amber-500" : "bg-[var(--accent)]"
                }`}
                style={{ width: `${loadPct}%` }}
              />
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs console-scroll">
          {/* Shift Check-in / Check-out Log */}
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
                <FiClock size={12} style={{ color: "var(--accent)" }} /> Shift Check-In / Out Log
              </h3>
              {canManage && (
                <button
                  type="button"
                  onClick={() => {
                    const existingToday = shifts.find((s) => s.date === todayIst);
                    startEditShift(existingToday || { date: todayIst, status: rider.onDuty ? "checked_in" : "checked_out" });
                  }}
                  className="console-btn-secondary py-1 px-2.5 text-[10.5px]"
                  style={{ color: "var(--accent-ink)" }}
                >
                  <FiEdit3 size={10} /> Edit Today&apos;s Shift
                </button>
              )}
            </div>
            {loadingShifts ? (
              <p className="text-[11px] text-[var(--text-muted)]">Loading shift logs...</p>
            ) : shifts.length === 0 ? (
              <p className="text-[11px] text-[var(--text-muted)]">No rider shifts logged yet.</p>
            ) : (
              <div className="max-h-40 divide-y divide-[var(--border-hairline)] overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-scroll">
                {shifts.map((sh) => (
                  <div
                    key={sh.id || sh.date}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2"
                  >
                    <div>
                      <span className="tabular font-mono font-bold text-[var(--text-primary)]">{sh.date}</span>
                      <span
                        className="ml-2 rounded border px-1.5 py-0.5 text-[9.5px] font-bold uppercase"
                        style={
                          sh.status === "checked_in"
                            ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                            : { backgroundColor: "var(--sem-slate-bg)", borderColor: "var(--sem-slate-bd)", color: "var(--sem-slate-fg)" }
                        }
                      >
                        {sh.status === "checked_in" ? "Checked In" : "Checked Out"}
                      </span>
                      <div className="tabular mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                        In: <strong className="text-[var(--text-primary)]">{fmtIstTime(sh.check_in_at_ms || sh.check_in_at)}</strong> · Out:{" "}
                        <strong className="text-[var(--text-primary)]">{fmtIstTime(sh.check_out_at_ms || sh.check_out_at)}</strong>
                        {Number(sh.worked_minutes) > 0 ? ` · ${fmtDuration(sh.worked_minutes)}` : ""}
                        {sh.note ? ` · ${sh.note}` : ""}
                      </div>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => startEditShift(sh)}
                        className="console-btn-secondary py-1 px-2 text-[10.5px]"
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
              <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
                <FiPackage size={13} style={{ color: "var(--accent)" }} />
                Assigned Open Orders ({allOpen.length})
              </h3>
              <div className="flex flex-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-[11px] font-medium">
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
                    className={`rounded-md px-2.5 py-1 transition-colors ${
                      sectionFilter === id ? "bg-[var(--accent)] text-white font-semibold" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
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
                className="console-input text-xs"
              />
              {delayedCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <FiAlertTriangle size={11} /> {delayedCount} Delayed (Pickup P0 first)
                </span>
              )}
            </div>

            {shownOrders.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-hairline)] p-8 text-center text-xs text-[var(--text-muted)]">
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
                  const delayInfo = o._delay || classifyOrderDelay(o, { bags: linkedBags, referenceDay: todayIst });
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
                      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 space-y-2 transition-colors hover:border-[var(--border-strong)]"
                      style={
                        isOverdue
                          ? { boxShadow: "inset 3px 0 0 #e11d48", backgroundColor: "var(--sem-rose-bg)" }
                          : delayInfo.isCustomerHold
                            ? { boxShadow: "inset 3px 0 0 #8b5cf6" }
                            : o._isFuture
                              ? { boxShadow: "inset 3px 0 0 var(--accent)" }
                              : undefined
                      }
                    >
                      <div
                        className="flex flex-wrap items-start justify-between gap-2 cursor-pointer"
                        onClick={() => setExpandedOrderId(isExpanded ? "" : o.id)}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="tabular font-mono text-xs font-bold text-[var(--text-primary)]">
                              #{o.globalOrderNumber || o.id}
                            </span>
                            <span
                              className="rounded border px-1.5 py-0.5 text-[9.5px] font-bold uppercase"
                              style={
                                isDel
                                  ? { backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)", color: "var(--sem-violet-fg)" }
                                  : { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent-ink)" }
                              }
                            >
                              {isDel ? "Delivery" : "Pickup"}
                            </span>
                            {orderArea && (
                              <span
                                className="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--sem-emerald-bg)",
                                  borderColor: "var(--sem-emerald-bd)",
                                  color: "var(--sem-emerald-fg)",
                                }}
                              >
                                <FiMapPin size={9} /> {orderArea}
                              </span>
                            )}
                            {isOverdue && (
                              <span
                                className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-white ${
                                  delayInfo.category === "pickup_delay" ? "bg-rose-700" : "bg-amber-600"
                                }`}
                              >
                                <FiAlertTriangle size={9} /> {delayInfo.delayText}
                              </span>
                            )}
                            {delayInfo.isCustomerHold && (
                              <span className="inline-flex items-center gap-0.5 rounded bg-violet-700 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-white">
                                {delayInfo.delayText}
                              </span>
                            )}
                            {o._isFuture && (
                              <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-white">
                                Upcoming
                              </span>
                            )}
                            {o.priorityAutoEscalated && (
                              <span className="rounded bg-amber-600 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-white">
                                AUTO-SLA
                              </span>
                            )}
                            {o.slaApologyWhatsAppSent && (
                              <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[9.5px] font-bold uppercase text-white">
                                WA SENT
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                            <span>{o.userName || o.customerName || "Customer"}</span>
                            {phone && (
                              <a
                                href={`tel:${phone}`}
                                onClick={(e) => e.stopPropagation()}
                                className="tabular inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold hover:underline"
                                style={{ color: "var(--accent-ink)" }}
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
                          className="console-btn-secondary py-1 px-2 text-[10.5px]"
                        >
                          <FiEye size={11} /> {isExpanded ? "Hide" : "Details"}
                          {isExpanded ? <FiChevronUp size={11} /> : <FiChevronDown size={11} />}
                        </button>
                      </div>

                      {/* Upfront Booked | Pickup | Delivery dates bar */}
                      <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[10px]">
                        <div>
                          <span className="block text-[9px] font-semibold uppercase text-[var(--text-muted)]">Booked</span>
                          <span className="tabular font-semibold text-[var(--text-primary)]">{formatShortIstDateTime(delayInfo.bookedMs)}</span>
                        </div>
                        <div>
                          <span className="block text-[9px] font-semibold uppercase text-[var(--text-muted)]">Pickup</span>
                          <span
                            className="tabular font-semibold"
                            style={{ color: delayInfo.category === "pickup_delay" ? "var(--sem-rose-fg)" : "var(--text-primary)" }}
                          >
                            {formatShortIstDate(delayInfo.pickupDay)}
                            {o.pickupSlot || o.pickupTime ? ` · ${String(o.pickupSlot || o.pickupTime).slice(0, 11)}` : ""}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[9px] font-semibold uppercase text-[var(--text-muted)]">Delivery</span>
                          <span
                            className="tabular font-semibold"
                            style={{ color: delayInfo.category === "delivery_delay" ? "var(--sem-amber-fg)" : "var(--text-primary)" }}
                          >
                            {formatShortIstDate(delayInfo.dropDay)}
                            {o.dropSlot || o.dropTime ? ` · ${String(o.dropSlot || o.dropTime).slice(0, 11)}` : ""}
                          </span>
                        </div>
                      </div>

                      {/* Full Address — NO truncation */}
                      {fullAddr && (
                        <p className="text-[11px] font-medium leading-relaxed text-[var(--text-secondary)] break-words whitespace-normal">
                          {fullAddr}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--text-muted)]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-semibold text-[var(--text-secondary)]">
                            {o.rawStatus || o.status || "Pending"}
                          </span>
                          {routeDate && <span>Date: <strong className="tabular text-[var(--text-primary)]">{routeDate}</strong></span>}
                          {totalLabel !== "—" && (
                            <span className="tabular font-mono font-bold text-[var(--text-primary)]">{totalLabel}</span>
                          )}
                        </div>
                        {bagCodes.length > 0 && (
                          <div className="flex flex-wrap gap-1">
                            {bagCodes.map((code) => (
                              <span
                                key={code}
                                className="rounded border px-1.5 py-0.5 font-mono text-[10px] font-bold"
                                style={{
                                  backgroundColor: "var(--accent-soft)",
                                  borderColor: "var(--accent-border)",
                                  color: "var(--accent-ink)",
                                }}
                              >
                                {code}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Expanded Order Details */}
                      {isExpanded && (
                        <div className="mt-2 space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-[11px] text-[var(--text-secondary)]">
                          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Order ID</span>
                              <span className="font-mono font-semibold text-[var(--text-primary)] break-all">{o.id}</span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Bill / Payment</span>
                              <span className="tabular font-semibold text-[var(--text-primary)]">
                                {totalLabel} · {o.paymentStatus || (o.paymentDone ? "Paid" : "Unpaid")}
                                {o.paymentMethod ? ` (${o.paymentMethod})` : ""}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Assignment</span>
                              <span className="font-semibold text-[var(--text-primary)] capitalize">
                                {o.assignmentMethod || "auto"} · {o._collection || "cartdetails"}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Pickup Slot</span>
                              <span className="tabular font-medium text-[var(--text-primary)]">
                                {o.pickupDate || "—"} {o.pickupSlot || o.pickupTime || ""}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Drop Slot</span>
                              <span className="tabular font-medium text-[var(--text-primary)]">
                                {o.dropDate || "—"} {o.dropSlot || o.dropTime || ""}
                              </span>
                            </div>
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Clothes / Weight</span>
                              <span className="tabular font-medium text-[var(--text-primary)]">
                                {o.clothesCount ?? o.totalClothes ?? "—"} pcs · {o.weight ?? o.totalWeight ?? "—"} kg
                              </span>
                            </div>
                          </div>
                          {services.length > 0 && (
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Services / Items</span>
                              <div className="mt-1 flex flex-wrap gap-1">
                                {services.map((svc, idx) => (
                                  <span
                                    key={idx}
                                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)]"
                                  >
                                    {svc}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {linkedBags.length > 0 && (
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Linked Bags &amp; Racks</span>
                              <div className="mt-1 flex flex-wrap gap-1.5">
                                {linkedBags.map((b) => (
                                  <span
                                    key={b.id}
                                    className="rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold"
                                    style={{
                                      backgroundColor: "var(--accent-soft)",
                                      borderColor: "var(--accent-border)",
                                      color: "var(--accent-ink)",
                                    }}
                                  >
                                    {bagDisplayCode(b)}{b.slot_id ? ` · Slot ${b.slot_id}` : ""}{b.bag_stage ? ` (${b.bag_stage})` : ""}
                                  </span>
                                ))}
                              </div>
                            </div>
                          )}
                          {(o.instructions || o.notes || o.specialInstructions) && (
                            <div>
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Notes</span>
                              <p className="font-medium text-[var(--text-primary)]">{o.instructions || o.notes || o.specialInstructions}</p>
                            </div>
                          )}
                        </div>
                      )}

                      {/* Action Bar */}
                      {canManage && (
                        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2">
                          <button
                            type="button"
                            onClick={() => setAssigningOrder(o)}
                            className="console-btn-secondary py-1 px-2.5 text-[10.5px]"
                            style={{ color: "var(--accent-ink)" }}
                          >
                            <FiRepeat size={11} /> Reassign
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setUnassignReason("");
                              setUnassignTarget(o);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-semibold transition-opacity hover:opacity-85"
                            style={{
                              backgroundColor: "var(--sem-amber-bg)",
                              borderColor: "var(--sem-amber-bd)",
                              color: "var(--sem-amber-fg)",
                            }}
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
                            className="console-btn-secondary py-1 px-2.5 text-[10.5px]"
                          >
                            <FiEdit3 size={11} /> Change Status
                          </button>
                          {(() => {
                            const g = canCancelOrDeleteOrder(o);
                            return (
                              <>
                                <button
                                  type="button"
                                  disabled={!g.allowed}
                                  title={!g.allowed ? g.reason : "Cancel order"}
                                  onClick={() => {
                                    if (!g.allowed) { onError?.(g.reason); return; }
                                    setCancelTarget({
                                      order: o,
                                      reason: "",
                                    });
                                  }}
                                  className="ml-auto inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[10.5px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-45 disabled:cursor-not-allowed"
                                  style={{
                                    backgroundColor: "var(--sem-rose-bg)",
                                    borderColor: "var(--sem-rose-bd)",
                                    color: "var(--sem-rose-fg)",
                                  }}
                                >
                                  <FiSlash size={11} /> Cancel Order
                                </button>
                                {canDelete && (
                                  <button
                                    type="button"
                                    disabled={!g.allowed}
                                    title={!g.allowed ? g.reason : "Delete order"}
                                    onClick={() => {
                                      if (!g.allowed) { onError?.(g.reason); return; }
                                      setDeleteTarget({
                                        order: o,
                                        step: 1,
                                        reason: "",
                                        confirmWord: "",
                                      });
                                    }}
                                    className="console-btn-danger py-1 px-2.5 text-[10.5px] disabled:opacity-45 disabled:cursor-not-allowed"
                                  >
                                    <FiTrash2 size={11} /> Delete
                                  </button>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Collapsible Upcoming / Future Scheduled Section */}
            {sectionFilter !== "upcoming" && upcoming.length > 0 && (
              <div
                className="overflow-hidden rounded-xl border"
                style={{
                  borderColor: "var(--accent-border)",
                  backgroundColor: "var(--accent-soft)",
                }}
              >
                <button
                  type="button"
                  onClick={() => setUpcomingOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold"
                  style={{ color: "var(--accent-ink)" }}
                >
                  <span>Upcoming / Scheduled Future ({upcoming.length}) — not due today</span>
                  {upcomingOpen ? <FiChevronUp size={14} /> : <FiChevronDown size={14} />}
                </button>
                {upcomingOpen && (
                  <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--accent-border)] bg-[var(--bg-surface)]">
                    {upcoming.map((o) => (
                      <div
                        key={`fut-${o.id}`}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="tabular font-mono font-bold text-[var(--text-primary)]">#{o.globalOrderNumber || o.id}</span>{" "}
                          <span className="font-semibold text-[var(--text-secondary)]">{o.userName || o.customerName || "Customer"}</span>
                          <span
                            className="ml-2 rounded border px-1.5 py-0.5 text-[9.5px] font-bold uppercase"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent-border)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            {o._leg === "delivery" ? "Delivery" : "Pickup"}
                          </span>
                        </div>
                        <div className="tabular text-[10.5px] text-[var(--text-muted)]">
                          Booked {formatShortIstDateTime(o._delay.bookedMs)} · Pickup {formatShortIstDate(o._delay.pickupDay)} · Drop {formatShortIstDate(o._delay.dropDay)}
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
          className="fixed inset-0 z-[92] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !savingShift && setEditingShift(null)}
        >
          <form
            onSubmit={handleSaveShift}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
          >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                  Edit Rider Shift · {rider.name}
                </h3>
                <p className="tabular font-mono text-[11px] text-[var(--text-muted)]">{editingShift.date}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingShift(null)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <FiX size={16} />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Status</label>
              <select
                value={shiftForm.status}
                onChange={(e) => setShiftForm((p) => ({ ...p, status: e.target.value }))}
                className="console-input text-xs"
              >
                <option value="checked_in">Checked In</option>
                <option value="checked_out">Checked Out</option>
              </select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Check-In (IST)
                </label>
                <input
                  type="datetime-local"
                  value={shiftForm.checkInLocal}
                  onChange={(e) => setShiftForm((p) => ({ ...p, checkInLocal: e.target.value }))}
                  className="console-input tabular font-mono text-[11px]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Check-Out (IST)
                </label>
                <input
                  type="datetime-local"
                  value={shiftForm.checkOutLocal}
                  onChange={(e) => setShiftForm((p) => ({ ...p, checkOutLocal: e.target.value }))}
                  className="console-input tabular font-mono text-[11px]"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Admin Note</label>
              <input
                type="text"
                value={shiftForm.note}
                onChange={(e) => setShiftForm((p) => ({ ...p, note: e.target.value }))}
                placeholder="Reason for manual shift correction"
                className="console-input text-xs"
              />
            </div>
            <label className="flex cursor-pointer items-center gap-2 font-medium text-[var(--text-secondary)]">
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
                className="console-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingShift}
                className="console-btn-primary"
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
          className="fixed inset-0 z-[96] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !unassignBusy && setUnassignTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                  Unassign Order #{unassignTarget.globalOrderNumber || unassignTarget.id}?
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Removes this order from {rider.name || "this rider"} and puts it back in the Unassigned queue.
                </p>
              </div>
              <button type="button" onClick={() => !unassignBusy && setUnassignTarget(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <FiX size={16} />
              </button>
            </div>
            <div
              className="rounded-xl border p-3 text-[11px] font-medium"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
                color: "var(--sem-amber-fg)",
              }}
            >
              Auto-assignment will skip this order until a manager manually assigns a rider (or runs Re-Auto Assign).
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Reason (optional)</label>
              <input
                type="text"
                value={unassignReason}
                onChange={(e) => setUnassignReason(e.target.value)}
                placeholder="e.g., Rider overloaded / route change"
                className="console-input text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={unassignBusy}
                onClick={() => setUnassignTarget(null)}
                className="console-btn-secondary"
              >
                Keep Assigned
              </button>
              <button
                type="button"
                disabled={unassignBusy}
                onClick={handleConfirmUnassign}
                className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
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
          className="fixed inset-0 z-[96] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !statusBusy && setStatusTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
                  Change Status · #{statusTarget.order.globalOrderNumber || statusTarget.order.id}
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Current: {statusTarget.order.rawStatus || statusTarget.order.status || "pending"}
                </p>
              </div>
              <button type="button" onClick={() => !statusBusy && setStatusTarget(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <FiX size={16} />
              </button>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">New Status</label>
              <select
                value={statusTarget.nextStatus}
                onChange={(e) => setStatusTarget((p) => ({ ...p, nextStatus: e.target.value }))}
                className="console-input text-xs capitalize"
              >
                {ADMIN_ORDER_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Note (optional)</label>
              <input
                type="text"
                value={statusTarget.reason}
                onChange={(e) => setStatusTarget((p) => ({ ...p, reason: e.target.value }))}
                placeholder="Reason for manual status update"
                className="console-input text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={statusBusy}
                onClick={() => setStatusTarget(null)}
                className="console-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={statusBusy}
                onClick={handleConfirmStatusChange}
                className="console-btn-primary"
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
          className="fixed inset-0 z-[97] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !cancelBusy && setCancelTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <span
                  className="inline-block rounded border px-2 py-0.5 text-[10px] font-bold uppercase"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  Step {cancelTarget.step} of 2 · Destructive Action
                </span>
                <h3 className="font-display mt-1 text-sm font-bold text-[var(--text-primary)]">
                  Cancel Order #{cancelTarget.order.globalOrderNumber || cancelTarget.order.id}?
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {cancelTarget.order.userName || cancelTarget.order.customerName || "Customer"} · {formatOrderTotal(cancelTarget.order)}
                </p>
              </div>
              <button type="button" onClick={() => !cancelBusy && setCancelTarget(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <FiX size={16} />
              </button>
            </div>

            {cancelTarget.step === 1 ? (
              <>
                <div
                  className="rounded-xl border p-3 text-[11px] font-medium space-y-1"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <div className="font-bold">Warning: Cancelling this order will:</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>Mark the order as <strong>cancelled</strong> across Admin, Manager, Store &amp; User apps</li>
                    <li>Remove it from {rider.name || "the rider"}&apos;s active load immediately</li>
                    <li>Release any linked jute bags and free their dark store rack slots</li>
                  </ul>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Cancellation Reason *
                  </label>
                  <div className="mb-2 flex flex-wrap gap-1">
                    {CANCEL_REASON_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCancelTarget((p) => ({ ...p, reason: preset }))}
                        className={`rounded-lg border px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                          cancelTarget.reason === preset
                            ? "border-rose-600 bg-rose-600 text-white"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                    className="console-input text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCancelTarget(null)}
                    className="console-btn-secondary"
                  >
                    Go Back
                  </button>
                  <button
                    type="button"
                    disabled={cancelTarget.reason.trim().length < 3}
                    onClick={() => setCancelTarget((p) => ({ ...p, step: 2 }))}
                    className="console-btn-danger"
                  >
                    Continue to Final Warning
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  className="rounded-xl border-2 p-3.5 text-[11.5px] font-semibold space-y-1.5"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <div>
                    Final confirmation: Cancel Order{" "}
                    <span className="tabular font-mono font-bold">#{cancelTarget.order.globalOrderNumber || cancelTarget.order.id}</span>?
                  </div>
                  <div className="text-[11px] opacity-90">
                    Reason: &ldquo;{cancelTarget.reason.trim()}&rdquo;
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={cancelBusy}
                    onClick={() => setCancelTarget((p) => ({ ...p, step: 1 }))}
                    className="console-btn-secondary"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={cancelBusy}
                    onClick={handleConfirmCancelOrder}
                    className="console-btn-danger"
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
          className="fixed inset-0 z-[98] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !deleteBusy && setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-md space-y-3.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-xs text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
              <div>
                <span
                  className="inline-block rounded border px-2 py-0.5 text-[10px] font-bold uppercase"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  Step {deleteTarget.step} of 2 · Permanent Deletion
                </span>
                <h3 className="font-display mt-1 text-sm font-bold text-[var(--text-primary)]">
                  Delete Order #{deleteTarget.order.globalOrderNumber || deleteTarget.order.id}?
                </h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {deleteTarget.order.userName || deleteTarget.order.customerName || "Customer"} · {formatOrderTotal(deleteTarget.order)}
                </p>
              </div>
              <button type="button" onClick={() => !deleteBusy && setDeleteTarget(null)} className="text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <FiX size={16} />
              </button>
            </div>

            {deleteTarget.step === 1 ? (
              <>
                <div
                  className="rounded-xl border p-3 text-[11px] font-medium space-y-1"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <div className="font-bold">Danger: Deleting this order cannot be undone.</div>
                  <ul className="list-disc pl-4 space-y-0.5">
                    <li>Permanently removes the order from Firestore across all apps</li>
                    <li>Updates rider open load counts immediately</li>
                    <li>Releases any linked jute bags and dark store rack slots</li>
                    <li>Logs the full record in <strong>Deletion Reports</strong></li>
                  </ul>
                </div>
                <div>
                  <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Deletion Reason *
                  </label>
                  <input
                    type="text"
                    value={deleteTarget.reason}
                    onChange={(e) => setDeleteTarget((p) => ({ ...p, reason: e.target.value }))}
                    placeholder="e.g., Test order / duplicate entry (min 3 chars)"
                    className="console-input text-xs"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(null)}
                    className="console-btn-secondary"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleteTarget.reason.trim().length < 3}
                    onClick={() => setDeleteTarget((p) => ({ ...p, step: 2 }))}
                    className="console-btn-danger"
                  >
                    Continue to Final Warning
                  </button>
                </div>
              </>
            ) : (
              <>
                <div
                  className="rounded-xl border-2 p-3 text-[11.5px] font-semibold space-y-1"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <div>
                    Type <span className="rounded bg-rose-600/20 px-1.5 py-0.5 font-mono font-bold">DELETE</span> below to permanently erase Order #{deleteTarget.order.globalOrderNumber || deleteTarget.order.id}.
                  </div>
                  <div className="text-[11px] opacity-90">
                    Reason: &ldquo;{deleteTarget.reason.trim()}&rdquo;
                  </div>
                </div>
                <input
                  type="text"
                  autoFocus
                  value={deleteTarget.confirmWord}
                  onChange={(e) => setDeleteTarget((p) => ({ ...p, confirmWord: e.target.value }))}
                  placeholder="Type DELETE to confirm"
                  className="console-input font-mono font-bold uppercase tracking-wider"
                  style={{ borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
                />
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={deleteBusy}
                    onClick={() => setDeleteTarget((p) => ({ ...p, step: 1 }))}
                    className="console-btn-secondary"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    disabled={deleteBusy || deleteTarget.confirmWord.trim().toUpperCase() !== "DELETE"}
                    onClick={handleConfirmDeleteOrder}
                    className="console-btn-danger"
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
