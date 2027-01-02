import { Suspense, useState, useEffect, useMemo, useDeferredValue, useCallback, useRef, Fragment } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { arrayUnion, collection, deleteField, doc, getDoc, getDocs, limit, onSnapshot, query, serverTimestamp, where, writeBatch } from "firebase/firestore";
import {
  FiPlus, FiSmartphone, FiMessageSquare, FiShoppingBag, FiPhone, FiUser,
  FiEdit2, FiTrash2, FiInbox, FiCalendar, FiChevronRight, FiChevronLeft,
  FiMapPin, FiSearch, FiX, FiClock, FiDatabase, FiTruck, FiFlag, FiFileText,
} from "react-icons/fi";
import { BiRupee } from "react-icons/bi";
import { db } from "../../firebase";
import EmptyState from "../Shared/EmptyState";
import { lazyWithRetry } from "../../utils/lazyWithRetry";
const AdminOrderModal = lazyWithRetry(() => import("../Shared/AdminOrderModal"));
import RiderAssignModal, {
  canonicalAreaForOrder,
  computeRiderOpenOrderCounts,
  fullAddressForOrder,
  getActiveRiderIdForOrder,
} from "../Shared/RiderAssignModal";
import { classifyOrderDelay } from "../../utils/delayClassification";
import { isTestOrder as isCanonicalTestOrder } from "../../utils/canonicalAnalytics";
import { isWalkInOrder } from "../../utils/orderPricing";
import { ALL_AREA_NAMES } from "../../utils/puneAreas";
import FilterPills from "../Shared/FilterPills";
import { REGULAR_CHANNELS, getServiceLabel, useRegularOrders } from "../../hooks/useRegularOrders";
import { useSearchHistory } from "../../hooks/useSearchHistory";
import { useRiderDailyCap } from "../../hooks/useRiderDailyCap";
import { useSharedRiders } from "../../utils/sharedFirestoreCollections";
import { formatTimeSlot, humanizeOrderStatus, humanizeServiceLabel } from "../../utils/formatUtils";
import { isTestRiderLike } from "../../utils/orderPricing";
import { calculateTAT } from "../../utils/dateUtils";
import { normalizeOrder } from "../../utils/orderNormalization";
import { buildNamePrefixVariants, classifyFullDbQuery, mergeFullDbOrders } from "../../utils/b2cDbSearch";
import { downloadCustomerBillPdf } from "../../utils/customerBillPdf";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { getOrderPartialMeta } from "../../utils/partialDelivery";
import { logStaffActivity } from "../../utils/staffActivityLog";
import { StatusPill } from "../ui";

const CHANNEL_ICONS = {
  App: FiSmartphone,
  Auto: FiMapPin,
  Website: FiShoppingBag,
  WhatsApp: FiMessageSquare,
  Outlet: FiShoppingBag,
  Call: FiPhone,
  Student: FiUser,
};
const CHANNEL_COLORS = {
  App: "#1390f1",
  Auto: "#0ea5e9",
  Website: "#6366f1",
  WhatsApp: "#25d366",
  Outlet: "#d97706",
  Call: "#7c3aed",
  Student: "#059669",
};
const STATUS_TONE = {
  Delivered: "emerald",
  Completed: "emerald",
  Confirmed: "blue",
  Pending: "amber",
  "Order Placed": "amber",
  Assigned: "blue",
  "Pickup on the Way": "blue",
  "Out for Pickup": "blue",
  Processing: "violet",
  "At Store": "violet",
  "Pickup Done": "blue",
  "Picked Up": "blue",
  "In Progress": "violet",
  "Ready for Delivery": "emerald",
  "Order Ready": "emerald",
  "Out for Delivery": "blue",
  "Partially Delivered": "amber",
  Cancelled: "rose",
  Resolved: "emerald",
  Abandoned: "slate",
};
const ITEMS_PER_PAGE = 15;

function getFormattedCreatedDate(order) {
  const raw = order.createdAtRaw || order.orderTimestamp || order.createdAt || order.date;
  if (!raw) return { dateStr: "—", timeStr: "" };

  // Date-only strings ("YYYY-MM-DD") must never pass through new Date() (shifts UTC midnight to 05:30 IST).
  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return { dateStr: raw.trim(), timeStr: "" };
  }

  let d = null;
  if (typeof raw === "object" && typeof raw.toDate === "function") {
    d = raw.toDate();
  } else if (typeof raw === "object" && Number.isFinite(raw.seconds)) {
    d = new Date(raw.seconds * 1000);
  } else if (typeof raw === "number") {
    d = new Date(raw < 100000000000 ? raw * 1000 : raw);
  } else if (typeof raw === "string") {
    d = new Date(raw);
  } else if (raw instanceof Date) {
    d = raw;
  }

  if (!d || isNaN(d.getTime())) {
    return { dateStr: order.date || "—", timeStr: "" };
  }

  const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const hours = d.getHours();
  const minutes = d.getMinutes();
  const seconds = d.getSeconds();
  const hasTime = hours !== 0 || minutes !== 0 || seconds !== 0;

  const timeStr = hasTime ? formatTimeSlot(d) : "";

  return { dateStr, timeStr };
}

export default function TransactionsLogDashboard({ currentOrders, onAddOrder, onEditOrder, onDeleteOrder }) {
  const navigate = useNavigate();
  const { isViewer, client } = useHostelAuth();
  const [searchParams] = useSearchParams();
  const initialUrlFilter = String(searchParams.get("filter") || "").toLowerCase();
  const [channelFilter, setChannelFilter] = useState("All");
  const [conflictsOnly, setConflictsOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState(
    ["overdue", "ready", "in_progress", "active", "completed", "cancelled"].includes(initialUrlFilter)
      ? initialUrlFilter
      : "all"
  );
  const [areaFilter, setAreaFilter] = useState("all");
  const [riderFilter, setRiderFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [subPassOnly, setSubPassOnly] = useState(false);
  const [hideCancelled, setHideCancelled] = useState(initialUrlFilter !== "cancelled");
  const [hideTestOrders, setHideTestOrders] = useState(true);
  const [testOrderTarget, setTestOrderTarget] = useState(null);
  const [testOrderReason, setTestOrderReason] = useState("");
  const [testOrderBusy, setTestOrderBusy] = useState(false);
  const [testOrderError, setTestOrderError] = useState("");
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [selectedDrilldownOrder, setSelectedDrilldownOrder] = useState(null);
  const [isDrilldownOpen, setIsDrilldownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const clearSearch = useCallback(() => setSearchQuery(""), []);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef(null);
  const { history: searchHistory, addHistory, removeHistory, clearHistory } = useSearchHistory(
    "andes_b2b_orders_search_history_v1",
    searchQuery
  );

  useEffect(() => {
    const onDocDown = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) setSearchFocused(false);
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);
  const [currentPage, setCurrentPage] = useState(1);
  const [showZeroChannels, setShowZeroChannels] = useState(false);
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [dbLookup, setDbLookup] = useState({ loading: false, query: "", results: [], error: "" });
  const dbLookupSeqRef = useRef(0);
  const { items: riders } = useSharedRiders();
  const { riderDailyCap: dailyCap } = useRiderDailyCap();
  const [assignModalOrder, setAssignModalOrder] = useState(null);
  const [assignToast, setAssignToast] = useState("");
  const [billBusyId, setBillBusyId] = useState("");

  const riderLoads = useMemo(() => computeRiderOpenOrderCounts(currentOrders), [currentOrders]);

  const trimmedQuery = deferredSearch.trim();
  const parsedDbQuery = useMemo(() => classifyFullDbQuery(trimmedQuery), [trimmedQuery]);

  const localSearchHitCount = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    if (!q) return (currentOrders || []).length;
    const tokens = q.split(/\s+/).filter(Boolean);
    let count = 0;
    for (const o of currentOrders || []) {
      if (o?.type !== "regular") continue;
      const hay = `${o.customerName || ""}\0${o.customerNumber || ""}\0${o.address || ""}\0${o.riderName || ""}\0${o.pickupRiderName || ""}\0${o.deliveryRiderName || ""}\0${o.id || ""}\0${o.globalOrderNumber || ""}\0${o.paymentId || ""}`.toLowerCase();
      if (tokens.every((t) => hay.includes(t))) count += 1;
    }
    return count;
  }, [currentOrders, trimmedQuery]);

  useEffect(() => {
    if (!parsedDbQuery.shouldAutoSearch) {
      dbLookupSeqRef.current += 1;
      setDbLookup((prev) =>
        prev.loading || prev.results.length || prev.error || prev.query
          ? { loading: false, query: "", results: [], error: "" }
          : prev
      );
      return undefined;
    }
    if (parsedDbQuery.onlyWhenLocalEmpty && localSearchHitCount > 0) {
      dbLookupSeqRef.current += 1;
      setDbLookup((prev) =>
        prev.loading || prev.results.length || prev.error || prev.query
          ? { loading: false, query: "", results: [], error: "" }
          : prev
      );
      return undefined;
    }

    const seq = dbLookupSeqRef.current + 1;
    dbLookupSeqRef.current = seq;
    const timer = window.setTimeout(async () => {
      if (dbLookupSeqRef.current !== seq) return;
      setDbLookup({ loading: true, query: parsedDbQuery.trimmed, results: [], error: "" });
      try {
        const found = new Map();
        const addSnap = (snap) => {
          snap?.docs?.forEach((d) => {
            found.set(d.id, normalizeOrder({ id: d.id, ...d.data() }, "cartdetails"));
          });
        };
        const tasks = [];
        if (parsedDbQuery.kind === "orderNumber") {
          tasks.push(
            getDocs(query(collection(db, "cartdetails"), where("globalOrderNumber", "==", parsedDbQuery.numericOrderNumber), limit(15)))
              .then(addSnap)
              .catch(() => null),
            getDocs(query(collection(db, "cartdetails"), where("globalOrderNumber", "==", parsedDbQuery.clean), limit(15)))
              .then(addSnap)
              .catch(() => null),
          );
        } else if (parsedDbQuery.kind === "phone") {
          const variants = parsedDbQuery.phoneVariants || [];
          if (variants.length > 0) {
            tasks.push(
              getDocs(query(collection(db, "cartdetails"), where("userMobile", "in", variants), limit(20)))
                .then(addSnap)
                .catch(() => null),
              getDocs(query(collection(db, "cartdetails"), where("phoneNumber", "in", variants), limit(20)))
                .then(addSnap)
                .catch(() => null),
              getDocs(query(collection(db, "cartdetails"), where("customerNumber", "in", variants), limit(20)))
                .then(addSnap)
                .catch(() => null),
            );
          }
        } else if (parsedDbQuery.kind === "idOrPayment") {
          tasks.push(
            getDoc(doc(db, "cartdetails", parsedDbQuery.clean))
              .then((snap) => {
                if (snap?.exists()) found.set(snap.id, normalizeOrder({ id: snap.id, ...snap.data() }, "cartdetails"));
              })
              .catch(() => null),
            getDocs(query(collection(db, "cartdetails"), where("paymentId", "==", parsedDbQuery.clean), limit(10)))
              .then(addSnap)
              .catch(() => null),
            getDocs(query(collection(db, "cartdetails"), where("razorpayPaymentId", "==", parsedDbQuery.clean), limit(10)))
              .then(addSnap)
              .catch(() => null),
          );
        } else if (parsedDbQuery.kind === "name") {
          buildNamePrefixVariants(parsedDbQuery.clean).forEach((prefix) => {
            const end = `${prefix}\uf8ff`;
            tasks.push(
              getDocs(query(collection(db, "cartdetails"), where("userName", ">=", prefix), where("userName", "<=", end), limit(15)))
                .then(addSnap)
                .catch(() => null),
              getDocs(query(collection(db, "cartdetails"), where("customerName", ">=", prefix), where("customerName", "<=", end), limit(15)))
                .then(addSnap)
                .catch(() => null),
            );
          });
        }

        await Promise.all(tasks);
        if (dbLookupSeqRef.current !== seq) return;
        const list = [...found.values()].filter((o) => o && o.type === "regular");
        setDbLookup({ loading: false, query: parsedDbQuery.trimmed, results: list, error: "" });
      } catch (err) {
        if (dbLookupSeqRef.current !== seq) return;
        setDbLookup({ loading: false, query: parsedDbQuery.trimmed, results: [], error: err?.message || "Database lookup failed." });
      }
    }, 280);

    return () => window.clearTimeout(timer);
  }, [parsedDbQuery, localSearchHitCount]);

  const mergedCurrentOrders = useMemo(
    () => (dbLookup.results.length > 0 ? mergeFullDbOrders(currentOrders, dbLookup.results) : currentOrders),
    [currentOrders, dbLookup.results]
  );

  const mergedOlderCount = useMemo(
    () => mergedCurrentOrders.filter((o) => o?._fromFullDb).length,
    [mergedCurrentOrders]
  );

  const handleQuickBillPdf = async (order, e) => {
    e?.stopPropagation?.();
    if (!order?.id || billBusyId) return;
    setBillBusyId(String(order.id));
    try {
      const res = await downloadCustomerBillPdf(order);
      const msg = `Bill PDF downloaded: ${res?.filename || "invoice.pdf"}`;
      setAssignToast(msg);
      window.setTimeout(() => setAssignToast((cur) => (cur === msg ? "" : cur)), 4000);
    } catch (err) {
      const msg = `Could not generate bill PDF: ${err?.message || "try again"}`;
      setAssignToast(msg);
      window.setTimeout(() => setAssignToast((cur) => (cur === msg ? "" : cur)), 4500);
    } finally {
      setBillBusyId("");
    }
  };

  const { channelStats, searchedOrders } = useRegularOrders(mergedCurrentOrders, channelFilter, deferredSearch);
  const isOrderCancelled = (o) => {
    const st = String(o?.status || o?.rawStatus || "").toLowerCase();
    return st.includes("cancel") || st === "abandoned" || o?.type === "abandoned";
  };
  const isOrderCompleted = (o) => {
    const st = String(o?.status || o?.rawStatus || "").toLowerCase();
    return st.includes("delivered") || st.includes("completed") || st === "resolved";
  };
  const isTestOrderRow = (o) => isCanonicalTestOrder(o);
  const regularPool = useMemo(() => (mergedCurrentOrders || []).filter((o) => o.type === "regular"), [mergedCurrentOrders]);
  const hiddenCancelledCount = useMemo(() => regularPool.filter(isOrderCancelled).length, [regularPool]);
  const hiddenTestCount = useMemo(() => regularPool.filter(isTestOrderRow).length, [regularPool]);
  const unassignedActiveCount = useMemo(
    () => regularPool.filter((o) => !isOrderCancelled(o) && !isOrderCompleted(o) && !isTestOrderRow(o) && !isWalkInOrder(o) && !classifyOrderDelay(o).isStuckLegacy && !getActiveRiderIdForOrder(o)).length,
    [regularPool]
  );
  const delayByOrderRef = useMemo(() => {
    const m = new WeakMap();
    for (const o of regularPool) {
      if (o && typeof o === "object" && !isOrderCancelled(o) && !isOrderCompleted(o)) {
        m.set(o, classifyOrderDelay(o));
      }
    }
    return m;
  }, [regularPool]);
  const areaByOrderRef = useMemo(() => {
    const m = new WeakMap();
    for (const o of regularPool) {
      if (o && typeof o === "object") m.set(o, canonicalAreaForOrder(o));
    }
    return m;
  }, [regularPool]);
  const getOrderDelay = useCallback((o) => delayByOrderRef.get(o) || classifyOrderDelay(o), [delayByOrderRef]);
  const getOrderArea = useCallback((o) => areaByOrderRef.get(o) ?? canonicalAreaForOrder(o), [areaByOrderRef]);

  const conflictCount = useMemo(() => (currentOrders || []).filter((o) => Boolean(o?.conflictFlag) && !isTestOrderRow(o)).length, [currentOrders]);
  const overdueCount = useMemo(
    () => regularPool.filter((o) => !isOrderCancelled(o) && !isOrderCompleted(o) && !isTestOrderRow(o) && getOrderDelay(o).isOperationalDelay).length,
    [regularPool, getOrderDelay]
  );
  const riderFilterOptions = useMemo(() => {
    const counts = new Map();
    const q = deferredSearch.trim().toLowerCase();
    for (const o of regularPool) {
      if (isOrderCancelled(o) || isOrderCompleted(o)) continue;
      if (channelFilter !== "All" && channelFilter !== "Cancelled" && o.channel !== channelFilter) continue;
      if (conflictsOnly && !o?.conflictFlag) continue;
      if (areaFilter !== "all" && getOrderArea(o) !== areaFilter) continue;
      if (subPassOnly && !(o.subscriptionOrder || o.usesSubscription || o.passApplied || o.andesPassApplied)) continue;
      if (statusFilter === "overdue" && !getOrderDelay(o).isOperationalDelay) continue;
      if (statusFilter === "ready" && !/ready for delivery/i.test(String(o.rawStatus || o.status || ""))) continue;
      if (statusFilter === "in_progress" && !/picked up|reached|at_store|washing|drying|ironing|folding|processing/i.test(String(o.rawStatus || o.status || ""))) continue;
      if (q) {
        const hay = `${o.customerName || ""}\0${o.customerNumber || ""}\0${o.address || ""}\0${o.riderName || ""}\0${o.pickupRiderName || ""}\0${o.deliveryRiderName || ""}\0${o.id || ""}\0${o.globalOrderNumber || ""}`.toLowerCase();
        if (!q.split(/\s+/).filter(Boolean).every((t) => hay.includes(t))) continue;
      }
      const rn = String(o.deliveryRiderName || o.pickupRiderName || o.riderName || "").trim();
      if (rn && rn !== "Assigned Rider" && rn !== "Not assigned" && !isTestRiderLike({ name: rn })) {
        counts.set(rn, (counts.get(rn) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [regularPool, deferredSearch, channelFilter, conflictsOnly, areaFilter, subPassOnly, statusFilter]);

  const displayedOrders = useMemo(() => {
    let base =
      statusFilter === "cancelled" || (!hideCancelled && channelFilter === "All")
        ? regularPool
            .filter((o) => (statusFilter === "cancelled" ? isOrderCancelled(o) : true))
            .filter((o) => {
              const q = deferredSearch.trim().toLowerCase();
              if (!q) return true;
              const hay = `${o.customerName || ""}\0${o.customerNumber || ""}\0${o.address || ""}\0${o.riderName || ""}\0${o.pickupRiderName || ""}\0${o.deliveryRiderName || ""}\0${o.id || ""}\0${o.globalOrderNumber || ""}\0${o.paymentId || ""}\0${o.paymentMethodLabel || ""}\0${o.userId || ""}`.toLowerCase();
              return q.split(/\s+/).filter(Boolean).every((t) => hay.includes(t));
            })
            .sort((a, b) => {
              const toTs = (o) => {
                const raw = o.createdAtRaw || o.orderTimestamp || o.createdAt || o.date;
                if (!raw) return 0;
                if (typeof raw === "number") return raw < 1e12 ? raw * 1000 : raw;
                if (typeof raw?.toMillis === "function") return raw.toMillis();
                if (typeof raw?.toDate === "function") return raw.toDate().getTime();
                if (typeof raw === "object" && Number.isFinite(raw.seconds)) return raw.seconds * 1000;
                const ms = Date.parse(String(raw));
                return Number.isNaN(ms) ? 0 : ms;
              };
              return toTs(b) - toTs(a) || String(b.date || "").localeCompare(String(a.date || ""));
            })
        : searchedOrders;

    if (hideTestOrders) {
      base = base.filter((o) => !isTestOrderRow(o));
    }
    if (conflictsOnly) base = base.filter((o) => Boolean(o?.conflictFlag));
    if (statusFilter === "active") {
      base = base.filter((o) => !isOrderCancelled(o) && !isOrderCompleted(o));
    } else if (statusFilter === "overdue") {
      base = base.filter((o) => !isOrderCancelled(o) && !isOrderCompleted(o) && getOrderDelay(o).isOperationalDelay);
    } else if (statusFilter === "ready") {
      base = base.filter((o) => !isOrderCancelled(o) && /ready for delivery/i.test(String(o.rawStatus || o.status || "")));
    } else if (statusFilter === "in_progress") {
      base = base.filter((o) => !isOrderCancelled(o) && /picked up|reached|at_store|washing|drying|ironing|folding|processing/i.test(String(o.rawStatus || o.status || "")));
    } else if (statusFilter === "completed") {
      base = base.filter((o) => isOrderCompleted(o));
    } else if (statusFilter === "cancelled") {
      base = base.filter((o) => isOrderCancelled(o));
    } else if (hideCancelled && channelFilter !== "Cancelled") {
      base = base.filter((o) => !isOrderCancelled(o));
    }
    if (areaFilter !== "all") {
      base = base.filter((o) => canonicalAreaForOrder(o) === areaFilter);
    }
    if (riderFilter !== "all") {
      base = base.filter((o) => {
        if (riderFilter === "unassigned") {
          return !isOrderCancelled(o) && !isOrderCompleted(o) && !getActiveRiderIdForOrder(o);
        }
        const rn = String(o.deliveryRiderName || o.pickupRiderName || o.riderName || "").trim();
        return rn === riderFilter;
      });
    }
    if (categoryFilter !== "all") {
      base = base.filter((o) => {
        const txt = `${o.service || ""} ${(o.serviceBreakdown || []).map((s) => s.name || "").join(" ")}`.toLowerCase();
        if (categoryFilter === "wash_fold") return txt.includes("fold");
        if (categoryFilter === "wash_iron") return txt.includes("wash") && txt.includes("iron");
        if (categoryFilter === "dry_clean") return txt.includes("dry");
        if (categoryFilter === "iron") return txt.includes("iron") && !txt.includes("wash");
        if (categoryFilter === "shoes") return txt.includes("shoe") || txt.includes("bag");
        return true;
      });
    }
    if (subPassOnly) {
      base = base.filter((o) => Boolean(o.subscriptionOrder || o.usesSubscription || o.passApplied || o.andesPassApplied));
    }
    if (unassignedOnly) {
      base = base.filter((o) => {
        if (statusFilter !== "cancelled" && isOrderCancelled(o)) return false;
        if (statusFilter !== "completed" && isOrderCompleted(o)) return false;
        return !getActiveRiderIdForOrder(o);
      });
    }
    return base;
  }, [
    conflictsOnly,
    searchedOrders,
    regularPool,
    statusFilter,
    hideCancelled,
    hideTestOrders,
    unassignedOnly,
    channelFilter,
    deferredSearch,
    areaFilter,
    riderFilter,
    categoryFilter,
    subPassOnly,
  ]);
  const isSearchStale = searchQuery !== deferredSearch;

  useEffect(() => {
    setCurrentPage(1);
  }, [channelFilter, deferredSearch, conflictsOnly, statusFilter, hideCancelled, hideTestOrders, unassignedOnly, areaFilter, riderFilter, categoryFilter, subPassOnly]);

  const confirmToggleTestOrder = async () => {
    if (!testOrderTarget?.id || testOrderBusy) return;
    const nextFlag = !isTestOrderRow(testOrderTarget);
    const cleanReason = testOrderReason.trim() || (nextFlag ? "Marked as test order" : "Restored to real orders");
    const actorEmail = client?.email || "admin";
    setTestOrderBusy(true);
    setTestOrderError("");
    try {
      const orderId = String(testOrderTarget.id);
      const col = testOrderTarget.source === "website" ? "website_orders" : "cartdetails";
      const fallbackDay = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
      const pDay = /^\d{4}-\d{2}-\d{2}/.test(String(testOrderTarget.pickupDate || ""))
        ? String(testOrderTarget.pickupDate).slice(0, 10)
        : (/^\d{4}-\d{2}-\d{2}/.test(String(testOrderTarget.date || "")) ? String(testOrderTarget.date).slice(0, 10) : fallbackDay);
      const batch = writeBatch(db);
      batch.set(doc(db, col, orderId), {
        isTestOrder: nextFlag,
        isTest: nextFlag,
        testOrder: nextFlag,
        testOrderMarkedAt: nextFlag ? serverTimestamp() : deleteField(),
        testOrderMarkedBy: nextFlag ? actorEmail : deleteField(),
        testOrderReason: nextFlag ? cleanReason : deleteField(),
        updatedAt: serverTimestamp(),
        updatedBy: actorEmail,
      }, { merge: true });
      if (col === "cartdetails") {
        batch.set(doc(db, "managerVerifications", orderId), {
          source: "b2c",
          orderId,
          pickupDate: pDay,
          ...(testOrderTarget.customerName ? { customer: testOrderTarget.customerName } : {}),
          isTestOrder: nextFlag,
          history: arrayUnion({
            at: new Date().toISOString(),
            by: actorEmail,
            portal: "admin_portal",
            action: "test_order_flag",
            reason: cleanReason,
          }),
          updatedAt: serverTimestamp(),
          updatedBy: actorEmail,
        }, { merge: true });
      }
      await batch.commit();
      logStaffActivity({
        action: "order_test_flag_updated",
        details: `${nextFlag ? "Marked" : "Unmarked"} order #${testOrderTarget.globalOrderNumber || orderId} as test order (${cleanReason})`,
        emailOverride: actorEmail,
        nameOverride: client?.name || "",
        role: client?.role || "",
        metadata: { orderId, isTestOrder: nextFlag, reason: cleanReason },
      });
      const msg = nextFlag
        ? `Order #${testOrderTarget.globalOrderNumber || orderId} marked as test order (excluded from reports).`
        : `Order #${testOrderTarget.globalOrderNumber || orderId} restored to real orders.`;
      setAssignToast(msg);
      window.setTimeout(() => setAssignToast((cur) => (cur === msg ? "" : cur)), 4500);
      setTestOrderTarget(null);
      setTestOrderReason("");
    } catch (err) {
      setTestOrderError(err?.message || "Could not update test order flag.");
    } finally {
      setTestOrderBusy(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(displayedOrders.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedOrders = useMemo(
    () => displayedOrders.slice((safePage - 1) * ITEMS_PER_PAGE, safePage * ITEMS_PER_PAGE),
    [displayedOrders, safePage]
  );
  const startItem = displayedOrders.length === 0 ? 0 : (safePage - 1) * ITEMS_PER_PAGE + 1;
  const endItem = Math.min(safePage * ITEMS_PER_PAGE, displayedOrders.length);

  const { activeChannels, zeroChannels } = useMemo(() => {
    const active = [];
    const zero = [];
    for (const c of REGULAR_CHANNELS) {
      if (c === "All") continue;
      ((channelStats[c]?.count || 0) > 0 ? active : zero).push(c);
    }
    const sortByCount = (a, b) => (channelStats[b]?.count || 0) - (channelStats[a]?.count || 0);
    return { activeChannels: active.sort(sortByCount), zeroChannels: zero.sort(sortByCount) };
  }, [channelStats]);

  const handleChannelChipClick = useCallback((channel) => {
    setChannelFilter((prev) => (prev === channel ? "All" : channel));
  }, []);

  const handleFilterPillChange = useCallback((value) => {
    setChannelFilter(value);
    setCurrentPage(1);
  }, []);

  const toggleExpandOrder = useCallback((orderId, e) => {
    e.stopPropagation();
    setExpandedOrderId((prev) => (prev === orderId ? null : orderId));
  }, []);

  const pageNumbers = useMemo(() => {
    const result = [];
    let last = 0;
    for (let p = 1; p <= totalPages; p++) {
      if (p === 1 || p === totalPages || Math.abs(p - safePage) <= 1) {
        if (last && p - last > 1) result.push("...");
        result.push(p);
        last = p;
      }
    }
    return result;
  }, [totalPages, safePage]);

  const renderPaymentBadge = (order, compact = false) => {
    const pMeta = order.partialMeta || getOrderPartialMeta(order);
    if (pMeta.hasExplicitSplitDue && pMeta.amountDue > 0) {
      return (
        <div className={`flex flex-col ${compact ? "items-end" : "items-center"}`}>
          <StatusPill tone="amber" label="Part Paid" size="xs" />
          {!compact && (
            <span className="mt-0.5 text-[10px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
              {pMeta.moneySplitLabel}
            </span>
          )}
        </div>
      );
    }
    if (order.isCashPayment) {
      return (
        <div className={`flex flex-col ${compact ? "items-end" : "items-center"}`}>
          <StatusPill
            tone="amber"
            label={order.isRiderPayment ? "Cash (Rider)" : "Cash (COD)"}
            size="xs"
          />
          {!compact && (
            <span
              className="mt-0.5 text-[10px] font-semibold"
              style={{ color: order.isPaid ? "var(--sem-emerald-fg)" : "var(--sem-amber-fg)" }}
            >
              {order.isPaid ? "● Paid" : "○ Pending"}
            </span>
          )}
        </div>
      );
    }
    if (order.isOnlinePayment) {
      return (
        <div className={`flex flex-col ${compact ? "items-end" : "items-center"}`}>
          <StatusPill
            tone="emerald"
            label={order.paymentMethodLabel || (order.isRiderPayment ? "Online (Rider)" : "Online")}
            size="xs"
          />
          {!compact && (
            <>
              <span
                className="mt-0.5 text-[10px] font-semibold"
                style={{ color: order.isPaid ? "var(--sem-emerald-fg)" : "var(--sem-amber-fg)" }}
              >
                {order.isPaid ? "● Paid" : "○ Pending"}
              </span>
              {order.paymentId && (
                <span
                  className="mt-0.5 max-w-[110px] truncate font-mono text-[9.5px]"
                  style={{ color: "var(--text-muted)" }}
                  title={`Payment ID: ${order.paymentId}`}
                >
                  {order.paymentId}
                </span>
              )}
            </>
          )}
        </div>
      );
    }
    return (
      <div className={`flex flex-col ${compact ? "items-end" : "items-center"}`}>
        <StatusPill tone="slate" label={order.paymentMethodLabel || "Pending"} size="xs" />
      </div>
    );
  };

  return (
    <div className="animate-fade-in space-y-4 console-font">
      {assignToast && (
        <div
          className="fixed bottom-5 right-5 z-[95] rounded-xl border px-4 py-2.5 text-[12.5px] font-semibold"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--accent-border)",
            color: "var(--text-primary)",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          {assignToast}
        </div>
      )}

      {/* Channel Chips & Status / Facet Filters */}
      <div className="console-card p-3.5 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(showZeroChannels ? [...activeChannels, ...zeroChannels] : activeChannels).map((channel) => {
            const Icon = CHANNEL_ICONS[channel];
            const stats = channelStats[channel] || { count: 0, revenue: 0 };
            const isActive = channelFilter === channel;
            const isZero = stats.count === 0;

            return (
              <button
                key={channel}
                type="button"
                onClick={() => handleChannelChipClick(channel)}
                className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors"
                style={
                  isActive
                    ? {
                        backgroundColor: "var(--accent)",
                        borderColor: "transparent",
                        color: "#ffffff",
                        boxShadow: "var(--accent-glow)",
                      }
                    : isZero
                      ? {
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-subtle)",
                        }
                      : {
                          backgroundColor: "var(--bg-surface)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }
                }
              >
                {Icon && <Icon size={12.5} style={!isActive && !isZero ? { color: CHANNEL_COLORS[channel] } : undefined} />}
                <span>{channel}</span>
                <span className="tabular font-semibold" style={!isActive && !isZero ? { color: "var(--text-primary)" } : undefined}>
                  {stats.count}
                </span>
                {!isZero && (
                  <span className="tabular text-[10.5px] opacity-80">
                    ₹{Math.round(Number(stats.revenue) || 0).toLocaleString("en-IN")}
                  </span>
                )}
              </button>
            );
          })}

          {(conflictCount > 0 || conflictsOnly) && (
            <button
              type="button"
              onClick={() => setConflictsOnly((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition-colors"
              style={
                conflictsOnly
                  ? { backgroundColor: "var(--sem-violet-fg)", borderColor: "transparent", color: "#ffffff" }
                  : {
                      backgroundColor: "var(--sem-violet-bg)",
                      borderColor: "var(--sem-violet-bd)",
                      color: "var(--sem-violet-fg)",
                    }
              }
            >
              <span>Conflicts</span>
              <span className="tabular">{conflictCount}</span>
            </button>
          )}

          {zeroChannels.length > 0 && showZeroChannels && (
            <button
              type="button"
              onClick={() => setShowZeroChannels(false)}
              className="inline-flex items-center gap-1 rounded-lg border border-dashed px-2.5 py-1 text-[11px] font-medium transition-colors"
              style={{
                borderColor: "var(--border-strong)",
                color: "var(--text-muted)",
              }}
            >
              Show less
            </button>
          )}
        </div>

        <div
          className="flex flex-wrap items-center gap-1.5 border-t pt-3"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          {[
            ["all", "All Status"],
            ["active", "Active"],
            ["overdue", `Overdue (${overdueCount})`],
            ["ready", "Order Ready"],
            ["in_progress", "In Progress"],
            ["completed", "Completed"],
            ["cancelled", "Cancelled"],
          ].map(([id, label]) => {
            const active = statusFilter === id;
            const isOverdueHot = id === "overdue" && overdueCount > 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setStatusFilter(id);
                }}
                className="tabular rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
                style={
                  active
                    ? id === "overdue"
                      ? { backgroundColor: "#e11d48", borderColor: "transparent", color: "#ffffff" }
                      : { backgroundColor: "var(--accent)", borderColor: "transparent", color: "#ffffff" }
                    : isOverdueHot
                      ? {
                          backgroundColor: "var(--sem-rose-bg)",
                          borderColor: "var(--sem-rose-bd)",
                          color: "var(--sem-rose-fg)",
                        }
                      : {
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }
                }
              >
                {label}
              </button>
            );
          })}

          <div className="flex flex-wrap items-center gap-1.5 sm:ml-auto">
            <select
              value={riderFilter}
              onChange={(e) => setRiderFilter(e.target.value)}
              className="console-input w-auto py-1 pl-2.5 pr-7 text-[11.5px]"
            >
              <option value="all">All Riders</option>
              <option value="unassigned">Unassigned ({unassignedActiveCount})</option>
              {riderFilterOptions.map(([rn, cnt]) => (
                <option key={rn} value={rn}>{rn} ({cnt})</option>
              ))}
            </select>
            <select
              value={areaFilter}
              onChange={(e) => setAreaFilter(e.target.value)}
              className="console-input w-auto py-1 pl-2.5 pr-7 text-[11.5px]"
            >
              <option value="all">All Areas (19)</option>
              {ALL_AREA_NAMES.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="console-input w-auto py-1 pl-2.5 pr-7 text-[11.5px]"
            >
              <option value="all">All Categories</option>
              <option value="wash_fold">Wash &amp; Fold</option>
              <option value="wash_iron">Wash &amp; Iron</option>
              <option value="dry_clean">Dry Clean</option>
              <option value="iron">Iron Only</option>
              <option value="shoes">Shoes &amp; Bags</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSubPassOnly((v) => !v)}
            className="rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
            style={
              subPassOnly
                ? { backgroundColor: "var(--sem-violet-fg)", borderColor: "transparent", color: "#ffffff" }
                : {
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-secondary)",
                  }
            }
          >
            Sub / Pass
          </button>
          <button
            type="button"
            onClick={() => setUnassignedOnly((v) => !v)}
            className="tabular rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
            style={
              unassignedOnly
                ? { backgroundColor: "#d97706", borderColor: "transparent", color: "#ffffff" }
                : {
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }
            }
          >
            Unassigned Only ({unassignedActiveCount})
          </button>
          <button
            type="button"
            onClick={() => {
              setHideCancelled((v) => {
                const next = !v;
                if (next && statusFilter === "cancelled") setStatusFilter("all");
                return next;
              });
            }}
            className="tabular rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
            style={
              hideCancelled
                ? {
                    backgroundColor: "var(--bg-surface-2)",
                    borderColor: "var(--border-strong)",
                    color: "var(--text-primary)",
                  }
                : {
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }
            }
          >
            {hideCancelled ? `Cancelled: Hidden (${hiddenCancelledCount})` : "Cancelled: Shown"}
          </button>
          <button
            type="button"
            onClick={() => setHideTestOrders((v) => !v)}
            className="tabular rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
            style={
              hideTestOrders
                ? {
                    backgroundColor: "var(--bg-surface-2)",
                    borderColor: "var(--border-strong)",
                    color: "var(--text-primary)",
                  }
                : {
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }
            }
          >
            {hideTestOrders ? `Test Orders: Hidden (${hiddenTestCount})` : `Test Orders: Shown (${hiddenTestCount})`}
          </button>
        </div>
      </div>

      {/* Filter Pills + Search + Action Button */}
      <div className="flex flex-col items-stretch justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 flex-col items-stretch gap-2.5 sm:flex-row sm:items-center">
          <FilterPills options={REGULAR_CHANNELS} activeValue={channelFilter} onChange={handleFilterPillChange} />
          <div ref={searchWrapRef} className="relative w-full shrink-0 sm:w-72">
            <FiSearch
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: "var(--text-muted)" }}
            />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchQuery.trim()) {
                  addHistory(searchQuery);
                  setSearchFocused(false);
                }
                if (e.key === "Escape") setSearchFocused(false);
              }}
              style={isSearchStale ? { opacity: 0.8 } : undefined}
              placeholder="Search name, phone, #ID, payment ID…"
              className="console-input pl-9 pr-8 py-2 text-[12.5px]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={clearSearch}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2"
                style={{ color: "var(--text-muted)" }}
              >
                <FiX size={14} />
              </button>
            )}
            {searchFocused && searchHistory.length > 0 && (
              <div
                className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border"
                style={{
                  backgroundColor: "var(--bg-elevated)",
                  borderColor: "var(--border-hairline)",
                  boxShadow: "var(--shadow-lg)",
                }}
              >
                <div
                  className="flex items-center justify-between border-b px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.05em]"
                  style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}
                >
                  <span>Recent searches (this device)</span>
                  <button
                    type="button"
                    onClick={clearHistory}
                    className="font-semibold hover:underline"
                    style={{ color: "var(--sem-rose-fg)" }}
                  >
                    Clear
                  </button>
                </div>
                <div className="max-h-48 overflow-y-auto divide-y console-scroll" style={{ borderColor: "var(--border-hairline)" }}>
                  {searchHistory
                    .filter((item) => !searchQuery.trim() || item.toLowerCase().includes(searchQuery.trim().toLowerCase()))
                    .map((item) => (
                      <div
                        key={item}
                        onClick={() => {
                          setSearchQuery(item);
                          addHistory(item);
                          setSearchFocused(false);
                        }}
                        className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[12px] transition-colors hover:bg-[var(--bg-hover)]"
                        style={{ color: "var(--text-secondary)", borderColor: "var(--border-hairline)" }}
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <FiClock size={12} style={{ color: "var(--text-muted)" }} className="shrink-0" />
                          {item}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeHistory(item);
                          }}
                          style={{ color: "var(--text-muted)" }}
                        >
                          <FiX size={12} />
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
        {!isViewer && onAddOrder && (
          <button
            type="button"
            onClick={onAddOrder}
            className="console-btn-primary h-9 whitespace-nowrap px-4"
          >
            <FiPlus size={14} /> Log New Order
          </button>
        )}
      </div>

      {/* Automatic Full-DB Search Status Chip (no manual click required) */}
      {(dbLookup.loading || mergedOlderCount > 0) && trimmedQuery && (
        <div
          className="inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[11.5px] font-medium"
          style={{
            backgroundColor: "var(--accent-soft)",
            borderColor: "var(--accent-border)",
            color: "var(--accent-ink)",
          }}
        >
          <FiDatabase size={12} className={dbLookup.loading ? "animate-pulse" : ""} />
          {dbLookup.loading
            ? `Searching full database for "${trimmedQuery}"…`
            : `Includes ${mergedOlderCount} older order${mergedOlderCount === 1 ? "" : "s"} from full database`}
        </div>
      )}
      {dbLookup.error && (
        <p
          className="rounded-xl border p-3 text-[12px] font-semibold"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          {dbLookup.error}
        </p>
      )}

      {/* Orders Ledger Card */}
      <div className="console-card overflow-hidden">
        <div
          className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3.5 sm:px-5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div>
            <h3
              className="font-display text-[15px] font-semibold tracking-[-0.015em]"
              style={{ color: "var(--text-primary)" }}
            >
              Placed Orders
            </h3>
            <p className="tabular mt-0.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              {deferredSearch
                ? `${displayedOrders.length} results for "${deferredSearch}"`
                : displayedOrders.length > 0
                  ? `Showing ${startItem}–${endItem} of ${displayedOrders.length} orders`
                  : "0 orders found"}
            </p>
          </div>
        </div>

        {/* Desktop Table */}
        <div className="hidden md:block console-table-wrap max-h-[620px] overflow-y-auto console-scroll">
          <table className="console-table min-w-full">
            <thead
              className="sticky top-0 z-10"
              style={{ backgroundColor: "var(--bg-surface-2)" }}
            >
              <tr>
                <th>Customer</th>
                <th>Service</th>
                <th className="!text-right whitespace-nowrap">KG / PCS</th>
                <th className="!text-right">Amount</th>
                <th className="!text-center">Payment</th>
                <th>Placed On</th>
                <th>Pickup</th>
                <th>Delivery</th>
                <th className="!text-center">Status</th>
                <th className="hidden 2xl:table-cell !text-center">TAT</th>
                <th
                  className="!text-right sticky right-0 z-20"
                  style={{
                    backgroundColor: "var(--bg-surface-2)",
                    boxShadow: "-6px 0 12px -6px rgba(0,0,0,0.08)",
                  }}
                >
                  Actions
                </th>
              </tr>
            </thead>
            <tbody>
              {paginatedOrders.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12">
                    <EmptyState
                      icon={deferredSearch ? FiSearch : FiInbox}
                      title={dbLookup.loading ? "Searching full database…" : deferredSearch ? "No results found" : "No matching transactions"}
                      message={
                        dbLookup.loading
                          ? `Looking across all orders for "${deferredSearch}".`
                          : deferredSearch
                            ? `No orders match "${deferredSearch}". Try a different name, phone, or address.`
                            : "Adjust your filters or start by logging a new customer order."
                      }
                    />
                  </td>
                </tr>
              ) : (
                paginatedOrders.map((order) => (
                  <Fragment key={order.id}>
                    <tr
                      onClick={() => {
                        setSelectedDrilldownOrder(order);
                        setIsDrilldownOpen(true);
                      }}
                      className={`group cursor-pointer ${
                        order.status === "Cancelled" || order.type === "abandoned" ? "opacity-55" : ""
                      }`}
                    >
                      {/* Customer */}
                      <td className="max-w-[260px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[13px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
                            {order.customerName || "Anonymous"}
                          </p>
                          <span
                            className="tabular rounded border px-1.5 py-[1px] font-mono text-[10px] font-semibold"
                            style={{
                              backgroundColor: "var(--bg-surface-2)",
                              borderColor: "var(--border-hairline)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {order.globalOrderNumber && /^\d+$/.test(String(order.globalOrderNumber).replace(/^#/, ""))
                              ? `#${String(order.globalOrderNumber).replace(/^#/, "")}`
                              : `Ref ${String(order.id || "").slice(-6).toUpperCase()}`}
                          </span>
                          {isTestOrderRow(order) && <StatusPill tone="amber" label="Test Order" size="xs" />}
                          {order._fromFullDb && <StatusPill tone="blue" label="Full DB" size="xs" />}
                          {order.priorityAutoEscalated && (
                            <span
                              className="rounded px-1.5 py-[1px] text-[9px] font-bold uppercase text-white"
                              style={{ backgroundColor: "#a21caf" }}
                            >
                              AUTO-SLA
                            </span>
                          )}
                          {order.slaApologyWhatsAppSent && (
                            <span
                              className="rounded px-1.5 py-[1px] text-[9px] font-bold uppercase text-white"
                              style={{ backgroundColor: "#059669" }}
                            >
                              WA SENT
                            </span>
                          )}
                        </div>
                        <p className="tabular text-[11px]" style={{ color: "var(--text-muted)" }}>
                          {order.customerNumber || "—"}
                        </p>
                        {(() => {
                          const canonArea = canonicalAreaForOrder(order);
                          const fullAddr = fullAddressForOrder(order);
                          return (
                            <div className="mt-1 space-y-0.5">
                              {canonArea && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded-full border px-2 py-[1px] text-[9.5px] font-semibold"
                                  style={{
                                    backgroundColor: "var(--sem-emerald-bg)",
                                    borderColor: "var(--sem-emerald-bd)",
                                    color: "var(--sem-emerald-fg)",
                                  }}
                                >
                                  <FiMapPin size={9} /> {canonArea}
                                </span>
                              )}
                              {fullAddr && (
                                <p className="break-words whitespace-normal text-[10.5px] leading-snug" style={{ color: "var(--text-muted)" }}>
                                  {fullAddr}
                                </p>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Service */}
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[12.5px] font-medium" style={{ color: "var(--text-primary)" }}>
                            {order.serviceBreakdown?.length > 1
                              ? getServiceLabel(order.service).replace(/\s*\+\s*\d+\s+more$/i, "").trim()
                              : getServiceLabel(order.service)}
                          </p>
                          {order.serviceBreakdown?.length > 1 && (
                            <button
                              type="button"
                              onClick={(e) => toggleExpandOrder(order.id, e)}
                              className="whitespace-nowrap rounded border px-1.5 py-[1px] text-[9.5px] font-semibold transition-colors"
                              style={{
                                backgroundColor: "var(--accent-soft)",
                                borderColor: "var(--accent-border)",
                                color: "var(--accent-ink)",
                              }}
                            >
                              +{order.serviceBreakdown.length - 1} more
                            </button>
                          )}
                          <span
                            className="whitespace-nowrap rounded border px-1.5 py-[1px] text-[9.5px] font-medium uppercase tracking-[0.03em]"
                            style={{
                              backgroundColor: "var(--bg-surface-2)",
                              borderColor: "var(--border-hairline)",
                              color: "var(--text-muted)",
                            }}
                          >
                            {order.channel || "direct"}
                          </span>
                        </div>
                      </td>

                      {/* Stats */}
                      <td className="tabular whitespace-nowrap text-right">
                        {order.weightPending ? (
                          <>
                            <p className="text-[11.5px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
                              Unweighed
                            </p>
                            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                              {order.items > 0 ? `${order.items} pcs` : "Pending"}
                            </p>
                          </>
                        ) : (
                          <>
                            <p className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                              {order.weight > 0 ? order.weight.toFixed(1) : "—"}{" "}
                              {order.weight > 0 && <span className="text-[10px] font-normal" style={{ color: "var(--text-muted)" }}>kg</span>}
                            </p>
                            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                              {order.items > 0 ? `${order.items} pcs` : "—"}
                            </p>
                          </>
                        )}
                      </td>

                      {/* Amount */}
                      <td className="tabular text-right">
                        <div className="inline-flex items-center justify-end gap-0.5 text-[13.5px] font-semibold" style={{ color: "var(--accent-ink)" }}>
                          <BiRupee size={13} />
                          <span>{order.amount?.toLocaleString("en-IN")}</span>
                        </div>
                        {order.walletAmountUsed > 0 && (
                          <div className="mt-0.5 whitespace-nowrap text-[9.5px] font-semibold" style={{ color: "var(--sem-violet-fg)" }}>
                            Wallet ₹{order.walletAmountUsed?.toLocaleString("en-IN")}
                          </div>
                        )}
                        {order.couponDiscount > 0 && (
                          <div className="mt-0.5 whitespace-nowrap text-[9.5px] font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                            Promo -₹{order.couponDiscount?.toLocaleString("en-IN")}
                          </div>
                        )}
                      </td>

                      {/* Payment */}
                      <td className="text-center">{renderPaymentBadge(order)}</td>

                      {/* Placed On */}
                      {(() => {
                        const placed = getFormattedCreatedDate(order);
                        return (
                          <td className="tabular whitespace-nowrap">
                            <p className="text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>{placed.dateStr}</p>
                            {placed.timeStr && <p className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>{placed.timeStr}</p>}
                          </td>
                        );
                      })()}

                      {/* Pickup */}
                      <td className="whitespace-nowrap">
                        <p className="tabular text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>
                          {formatTimeSlot(order.pickupDate || order.date) || "—"}
                        </p>
                        <p className="mt-0.5 flex items-center gap-1 text-[10.5px] font-medium" style={{ color: "var(--sem-violet-fg)" }} title="Pickup Rider">
                          <FiTruck size={10} />
                          <span>{order.pickupRiderName || order.riderName || "Not assigned"}</span>
                        </p>
                        {!isViewer && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAssignModalOrder(order);
                            }}
                            className="mt-1 inline-flex items-center gap-1 rounded border px-1.5 py-[2px] text-[9.5px] font-semibold transition-colors"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent-border)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            <FiTruck size={9} /> {order.riderId || order.deliveryRiderId ? "Reassign" : "Assign"}
                          </button>
                        )}
                      </td>

                      {/* Delivery */}
                      <td className="tabular whitespace-nowrap text-[12px]" style={{ color: "var(--text-secondary)" }}>
                        {formatTimeSlot(order.deliveryDate) || "Pending"}
                      </td>

                      {/* Status */}
                      <td className="text-center">
                        <div className="inline-flex flex-col items-center gap-1">
                          <StatusPill tone={STATUS_TONE[humanizeOrderStatus(order.status)] || STATUS_TONE[order.status] || "slate"} label={humanizeOrderStatus(order.status)} size="xs" />
                          {(() => {
                            const d = classifyOrderDelay(order);
                            if (!d.isOperationalDelay && !d.isCustomerHold) return null;
                            return (
                              <span
                                className="whitespace-nowrap rounded-full px-2 py-[1px] text-[9px] font-bold uppercase tracking-[0.03em] text-white"
                                style={{
                                  backgroundColor: d.isCustomerHold
                                    ? "#4f46e5"
                                    : d.category === "pickup_delay"
                                      ? "#e11d48"
                                      : "#d97706",
                                }}
                              >
                                {d.delayText}
                              </span>
                            );
                          })()}
                          {order.conflictFlag && (
                            <span
                              className="whitespace-nowrap rounded-full px-2 py-[1px] text-[9px] font-bold uppercase tracking-[0.03em] text-white"
                              style={{ backgroundColor: "#a21caf" }}
                              title={order.conflictReason || "Bag conflict"}
                            >
                              CONFLICT
                            </span>
                          )}
                        </div>
                      </td>

                      {/* TAT */}
                      <td className="hidden 2xl:table-cell tabular whitespace-nowrap text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
                        {calculateTAT(order.createdAtRaw, order.updatedAtRaw)}
                      </td>

                      {/* Actions */}
                      <td
                        className="sticky right-0 z-20 bg-[var(--bg-surface)] text-right transition-colors group-hover:bg-[var(--bg-surface-2)]"
                        style={{ boxShadow: "-6px 0 12px -6px rgba(0,0,0,0.08)" }}
                      >
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            disabled={billBusyId === String(order.id)}
                            title="Generate Customer Bill (PDF)"
                            aria-label="Generate Customer Bill PDF"
                            onClick={(e) => handleQuickBillPdf(order, e)}
                            className="rounded-lg border px-2 py-1 text-[10.5px] font-semibold inline-flex items-center gap-1 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)] disabled:opacity-50"
                            style={{
                              borderColor: "var(--border-hairline)",
                              color: "var(--text-secondary)",
                              backgroundColor: "var(--bg-surface-2)",
                            }}
                          >
                            <FiFileText size={11.5} />
                            <span className="hidden xl:inline">{billBusyId === String(order.id) ? "…" : "Bill"}</span>
                          </button>
                          {!isViewer && (
                            <>
                              <button
                                type="button"
                                title="Open Full Order Editor"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  navigate(`/admin/order-editor/${encodeURIComponent(order.id)}`);
                                }}
                                className="console-btn-primary whitespace-nowrap px-2.5 py-1 text-[10.5px]"
                              >
                                Full Editor
                              </button>
                              {onEditOrder && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onEditOrder(order);
                                  }}
                                  className="rounded-lg p-1.5 transition-colors hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)]"
                                  style={{ color: "var(--text-muted)" }}
                                  title="Quick Edit"
                                >
                                  <FiEdit2 size={13.5} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setTestOrderError("");
                                  setTestOrderReason("");
                                  setTestOrderTarget(order);
                                }}
                                className="rounded-lg p-1.5 transition-colors hover:bg-[var(--sem-amber-bg)] hover:text-[var(--sem-amber-fg)]"
                                style={{ color: isTestOrderRow(order) ? "var(--sem-amber-fg)" : "var(--text-muted)" }}
                                title={isTestOrderRow(order) ? "Unmark Test Order" : "This was a Test Order"}
                              >
                                <FiFlag size={13.5} />
                              </button>
                              {onDeleteOrder && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeleteOrder(order);
                                  }}
                                  className="rounded-lg p-1.5 transition-colors hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)]"
                                  style={{ color: "var(--text-muted)" }}
                                  title="Delete Order"
                                >
                                  <FiTrash2 size={13.5} />
                                </button>
                              )}
                            </>
                          )}
                          <FiChevronRight size={13} style={{ color: "var(--text-subtle)" }} />
                        </div>
                      </td>
                    </tr>

                    {/* Expandable Service Breakdown Row */}
                    {expandedOrderId === order.id && order.serviceBreakdown?.length > 1 && (
                      <tr style={{ backgroundColor: "var(--bg-surface-2)" }}>
                        <td colSpan={11} className="py-2.5 px-4">
                          <div
                            className="flex flex-wrap gap-2 border-l-2 pl-3"
                            style={{ borderColor: "var(--accent)" }}
                          >
                            {order.serviceBreakdown.map((line, index) => {
                              const qty = Number(line.quantity);
                              const wt = Number(line.weight);
                              return (
                                <span
                                  key={`${line.name}-${index}`}
                                  className="tabular rounded-md border px-2 py-1 text-[11px] font-medium"
                                  style={{
                                    backgroundColor: "var(--bg-surface)",
                                    borderColor: "var(--border-hairline)",
                                    color: "var(--text-secondary)",
                                  }}
                                >
                                  {humanizeServiceLabel(line.name)}
                                  {(qty > 0 || wt > 0) && " • "}
                                  {qty > 0 && `${qty} pcs`}
                                  {qty > 0 && wt > 0 && " / "}
                                  {wt > 0 && `${wt.toFixed(1)} kg`}
                                </span>
                              );
                            })}
                            {order.notes && (
                              <span className="self-center ml-1 text-[11px] italic" style={{ color: "var(--text-muted)" }}>
                                {order.notes}
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Desktop Pagination */}
        {displayedOrders.length > ITEMS_PER_PAGE && (
          <div
            className="hidden md:flex items-center justify-between border-t px-5 py-3"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: "var(--bg-surface-2)",
            }}
          >
            <p className="tabular text-[12px]" style={{ color: "var(--text-muted)" }}>
              Showing {startItem}–{endItem} of {displayedOrders.length} orders
            </p>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="console-btn-secondary h-8 w-8 p-0"
                aria-label="Previous page"
              >
                <FiChevronLeft size={15} />
              </button>
              {pageNumbers.map((p, i) =>
                p === "..." ? (
                  <span key={`dots-${i}`} className="select-none px-1.5 text-[12px]" style={{ color: "var(--text-subtle)" }}>
                    …
                  </span>
                ) : (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCurrentPage(p)}
                    className="tabular h-8 min-w-[32px] rounded-lg border px-2 text-[12px] font-semibold transition-colors"
                    style={
                      p === safePage
                        ? { backgroundColor: "var(--accent)", borderColor: "transparent", color: "#ffffff" }
                        : {
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--border-hairline)",
                            color: "var(--text-secondary)",
                          }
                    }
                  >
                    {p}
                  </button>
                )
              )}
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="console-btn-secondary h-8 w-8 p-0"
                aria-label="Next page"
              >
                <FiChevronRight size={15} />
              </button>
            </div>
          </div>
        )}

        {/* Mobile Card List */}
        <div className="md:hidden divide-y" style={{ borderColor: "var(--border-hairline)" }}>
          {paginatedOrders.length === 0 ? (
            <div className="p-8 text-center text-[12px] italic" style={{ color: "var(--text-muted)" }}>
              {deferredSearch ? `No results for "${deferredSearch}"` : "No matching transactions"}
            </div>
          ) : (
            paginatedOrders.map((order) => (
              <div
                key={order.id}
                onClick={() => {
                  setSelectedDrilldownOrder(order);
                  setIsDrilldownOpen(true);
                }}
                className={`cursor-pointer p-4 transition-colors active:bg-[var(--bg-surface-hover)] ${
                  order.status === "Cancelled" || order.type === "abandoned" ? "opacity-55" : ""
                }`}
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div className="mb-3 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h4 className="text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                        {order.customerName || "Anonymous"}
                      </h4>
                      <span
                        className="tabular rounded border px-1.5 py-[1px] font-mono text-[10px] font-semibold"
                        style={{
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {order.globalOrderNumber && /^\d+$/.test(String(order.globalOrderNumber).replace(/^#/, ""))
                          ? `#${String(order.globalOrderNumber).replace(/^#/, "")}`
                          : `Ref ${String(order.id || "").slice(-6).toUpperCase()}`}
                      </span>
                      {order.priorityAutoEscalated && (
                        <span className="rounded px-1.5 py-[1px] text-[8.5px] font-bold uppercase text-white" style={{ backgroundColor: "#a21caf" }}>
                          AUTO-SLA
                        </span>
                      )}
                      {order.slaApologyWhatsAppSent && (
                        <span className="rounded px-1.5 py-[1px] text-[8.5px] font-bold uppercase text-white" style={{ backgroundColor: "#059669" }}>
                          WA SENT
                        </span>
                      )}
                    </div>
                    <p className="tabular mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                      {order.customerNumber || "—"}
                    </p>
                    {(() => {
                      const canonArea = canonicalAreaForOrder(order);
                      const fullAddr = fullAddressForOrder(order);
                      return (
                        <div className="mt-1 space-y-0.5">
                          {canonArea && (
                            <span
                              className="inline-flex items-center gap-0.5 rounded-full border px-1.5 py-[1px] text-[9px] font-semibold"
                              style={{
                                backgroundColor: "var(--sem-emerald-bg)",
                                borderColor: "var(--sem-emerald-bd)",
                                color: "var(--sem-emerald-fg)",
                              }}
                            >
                              <FiMapPin size={8} /> {canonArea}
                            </span>
                          )}
                          {fullAddr && (
                            <p className="break-words whitespace-normal text-[10.5px] leading-snug" style={{ color: "var(--text-muted)" }}>
                              {fullAddr}
                            </p>
                          )}
                        </div>
                      );
                    })()}
                  </div>

                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <StatusPill tone={STATUS_TONE[humanizeOrderStatus(order.status)] || STATUS_TONE[order.status] || "slate"} label={humanizeOrderStatus(order.status)} size="xs" />
                    {isTestOrderRow(order) && <StatusPill tone="amber" label="Test Order" size="xs" />}
                    {order._fromFullDb && <StatusPill tone="blue" label="Full DB" size="xs" />}
                    {(() => {
                      const d = classifyOrderDelay(order);
                      if (!d.isOperationalDelay && !d.isCustomerHold) return null;
                      return (
                        <span
                          className="rounded-full px-2 py-[1px] text-[8.5px] font-bold uppercase tracking-[0.03em] text-white"
                          style={{
                            backgroundColor: d.isCustomerHold
                              ? "#4f46e5"
                              : d.category === "pickup_delay"
                                ? "#e11d48"
                                : "#d97706",
                          }}
                        >
                          {d.delayText}
                        </span>
                      );
                    })()}
                    {order.conflictFlag && (
                      <span className="rounded-full px-2 py-[1px] text-[8.5px] font-bold uppercase text-white" style={{ backgroundColor: "#a21caf" }}>
                        CONFLICT
                      </span>
                    )}
                    <div className="tabular flex items-center text-[14px] font-semibold" style={{ color: "var(--accent-ink)" }}>
                      <BiRupee size={13} />
                      <span>{order.amount?.toLocaleString("en-IN")}</span>
                    </div>
                    {renderPaymentBadge(order, true)}
                  </div>
                </div>

                <div
                  className="mb-2.5 flex items-center justify-between rounded-lg border px-3 py-2"
                  style={{
                    backgroundColor: "var(--bg-surface-2)",
                    borderColor: "var(--border-hairline)",
                  }}
                >
                  <div className="flex flex-col">
                    <span className="text-[9.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                      Service
                    </span>
                    <span className="text-[12px] font-medium" style={{ color: "var(--text-primary)" }}>
                      {getServiceLabel(order.service)}
                    </span>
                  </div>
                  <div className="tabular text-right">
                    <span className="block text-[9.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                      Metric · TAT {calculateTAT(order.createdAtRaw, order.updatedAtRaw)}
                    </span>
                    <span className="text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>
                      {order.weight?.toFixed(1)} kg / {order.items} pcs
                    </span>
                  </div>
                </div>

                {(() => {
                  const placed = getFormattedCreatedDate(order);
                  return (
                    <div
                      className="space-y-1.5 border-t pt-2.5 text-[11px]"
                      style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="tabular inline-flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
                          <FiCalendar size={11} style={{ color: "var(--accent)" }} />
                          Placed <strong style={{ color: "var(--text-primary)" }}>{placed.dateStr}</strong>
                          {placed.timeStr && <span className="opacity-75">({placed.timeStr})</span>}
                        </span>
                        <span className="tabular">
                          Drop:{" "}
                          <strong style={{ color: order.deliveryDate ? "var(--text-primary)" : "var(--sem-amber-fg)" }}>
                            {formatTimeSlot(order.deliveryDate) || "TBD"}
                          </strong>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="tabular">
                          Pickup: <strong style={{ color: "var(--text-primary)" }}>{formatTimeSlot(order.pickupDate || order.date) || "—"}</strong>
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className="inline-flex items-center gap-1 font-medium" style={{ color: "var(--sem-violet-fg)" }}>
                            <FiTruck size={11} />
                            {order.pickupRiderName || order.riderName || "Not assigned"}
                          </span>
                          <button
                            type="button"
                            disabled={billBusyId === String(order.id)}
                            onClick={(e) => handleQuickBillPdf(order, e)}
                            className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[10px] font-semibold disabled:opacity-50"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent-border)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            <FiFileText size={10} /> {billBusyId === String(order.id) ? "…" : "Bill PDF"}
                          </button>
                          {!isViewer && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setAssignModalOrder(order);
                              }}
                              className="rounded border px-2 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: "var(--accent-soft)",
                                borderColor: "var(--accent-border)",
                                color: "var(--accent-ink)",
                              }}
                            >
                              {order.riderId || order.deliveryRiderId ? "Reassign" : "Assign"}
                            </button>
                          )}
                          {!isViewer && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTestOrderError("");
                                setTestOrderReason("");
                                setTestOrderTarget(order);
                              }}
                              className="rounded border px-2 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: isTestOrderRow(order) ? "var(--accent-soft)" : "var(--sem-amber-bg)",
                                borderColor: isTestOrderRow(order) ? "var(--accent-border)" : "var(--sem-amber-bd)",
                                color: isTestOrderRow(order) ? "var(--accent-ink)" : "var(--sem-amber-fg)",
                              }}
                            >
                              {isTestOrderRow(order) ? "Unmark Test" : "Test?"}
                            </button>
                          )}
                          {!isViewer && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                navigate(`/admin/order-editor/${encodeURIComponent(order.id)}`);
                              }}
                              className="console-btn-primary px-2 py-0.5 text-[10px]"
                            >
                              Edit
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            ))
          )}

          {displayedOrders.length > ITEMS_PER_PAGE && (
            <div
              className="flex items-center justify-between border-t px-4 py-3"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface-2)",
              }}
            >
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="console-btn-secondary px-3 py-1.5 text-[12px]"
              >
                ← Prev
              </button>
              <span className="tabular text-[11.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="console-btn-secondary px-3 py-1.5 text-[12px]"
              >
                Next →
              </button>
            </div>
          )}
        </div>
      </div>

      {isDrilldownOpen && (
        <Suspense fallback={null}>
          <AdminOrderModal
            isOpen={isDrilldownOpen}
            onClose={() => setIsDrilldownOpen(false)}
            order={selectedDrilldownOrder}
            riders={riders}
            riderLoads={riderLoads}
            dailyCap={dailyCap}
          />
        </Suspense>
      )}

      <RiderAssignModal
        open={Boolean(assignModalOrder)}
        order={assignModalOrder}
        riders={riders}
        riderLoads={riderLoads}
        dailyCap={dailyCap}
        onAssigned={({ order: o, rider: target }) => {
          const msg = `Assigned Order #${o.globalOrderNumber || o.id} -> ${target?.name || "rider"}`;
          setAssignToast(msg);
          window.setTimeout(() => setAssignToast((cur) => (cur === msg ? "" : cur)), 4500);
        }}
        onClose={() => setAssignModalOrder(null)}
      />

      {testOrderTarget && (
        <div
          className="fixed inset-0 z-[1200] flex items-center justify-center bg-black/60 p-4"
          onClick={() => { if (!testOrderBusy) setTestOrderTarget(null); }}
        >
          <div
            className="w-full max-w-md space-y-3 rounded-2xl border p-5 shadow-2xl"
            style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <FiFlag size={16} style={{ color: isTestOrderRow(testOrderTarget) ? "var(--accent-ink)" : "var(--sem-amber-fg)" }} />
                <h3 className="text-[15px] font-bold">
                  {isTestOrderRow(testOrderTarget) ? "Unmark test order?" : "Mark as test order?"}
                </h3>
              </div>
              <button
                type="button"
                disabled={testOrderBusy}
                onClick={() => setTestOrderTarget(null)}
                style={{ color: "var(--text-muted)" }}
              >
                <FiX size={16} />
              </button>
            </div>
            <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              Order <b>#{testOrderTarget.globalOrderNumber || String(testOrderTarget.id).slice(-6)}</b> ({testOrderTarget.customerName || "Customer"}).{" "}
              {isTestOrderRow(testOrderTarget)
                ? "This will restore the order into revenue, payments, dispatch, and analytics reports."
                : "This order will be excluded from revenue, UPI & Payments, KPI counts, dispatch stats, delays, checklist, and reports."}
            </p>
            <input
              type="text"
              disabled={testOrderBusy}
              value={testOrderReason}
              onChange={(e) => setTestOrderReason(e.target.value)}
              placeholder={isTestOrderRow(testOrderTarget) ? "Optional note (e.g. Real customer order)" : "Optional reason (e.g. Internal QA check)"}
              className="console-input w-full text-[12.5px]"
            />
            {testOrderError && (
              <p className="text-[12px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>{testOrderError}</p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={testOrderBusy}
                onClick={() => setTestOrderTarget(null)}
                className="console-btn-secondary px-3 py-1.5 text-[12px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={testOrderBusy}
                onClick={confirmToggleTestOrder}
                className="console-btn-primary px-3.5 py-1.5 text-[12px]"
              >
                {testOrderBusy ? "Saving..." : isTestOrderRow(testOrderTarget) ? "Restore to Real Orders" : "Yes, Mark as Test Order"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
