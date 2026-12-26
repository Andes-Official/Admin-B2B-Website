import { useState, useEffect, useMemo, useDeferredValue, useCallback, useRef, Fragment } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { collection, doc, getDoc, getDocs, limit, onSnapshot, query, where } from "firebase/firestore";
import { FiPlus, FiSmartphone, FiMessageSquare, FiShoppingBag, FiPhone, FiUser, FiEdit2, FiTrash2, FiInbox, FiCalendar, FiChevronRight, FiChevronLeft, FiMapPin, FiSearch, FiX, FiClock, FiDatabase, FiTruck } from "react-icons/fi";
import { BiRupee } from "react-icons/bi";
import { db } from "../../firebase";
import EmptyState from "../Shared/EmptyState";
import AdminOrderModal from "../Shared/AdminOrderModal";
import RiderAssignModal, { canonicalAreaForOrder, computeRiderOpenOrderCounts, fullAddressForOrder, getActiveRiderIdForOrder } from "../Shared/RiderAssignModal";
import { classifyOrderDelay } from "../../utils/delayClassification";
import { ALL_AREA_NAMES } from "../../utils/puneAreas";
import FilterPills from "../Shared/FilterPills";
import TabSectionCard from "../Shared/TabSectionCard";
import { REGULAR_CHANNELS, getServiceLabel, useRegularOrders } from "../../hooks/useRegularOrders";
import { useSearchHistory } from "../../hooks/useSearchHistory";
import { formatTimeSlot, humanizeServiceLabel } from "../../utils/formatUtils";
import { calculateTAT } from "../../utils/dateUtils";
import { normalizeOrder } from "../../utils/orderNormalization";
import { useHostelAuth } from "../../context/HostelAuthContext";

const CHANNEL_ICONS = { App: FiSmartphone, Auto: FiMapPin, Website: FiShoppingBag, WhatsApp: FiMessageSquare, Outlet: FiShoppingBag, Call: FiPhone, Student: FiUser };
const CHANNEL_COLORS = { App: "#16654e", Auto: "#0EA5E9", Website: "#6366F1", WhatsApp: "#25D366", Outlet: "#D97706", Call: "#7C3AED", Student: "#059669" };
const STATUS_BADGE = {
  Delivered:      "bg-emerald-50 text-emerald-700 border-emerald-100",
  Confirmed:      "bg-blue-50 text-blue-700 border-blue-100",
  Pending:        "bg-amber-50 text-amber-700 border-amber-100",
  Processing:     "bg-indigo-50 text-indigo-700 border-indigo-100",
  "Pickup Done":  "bg-cyan-50 text-cyan-700 border-cyan-100",
  "In Progress":  "bg-violet-50 text-violet-700 border-violet-100",
  Cancelled:      "bg-red-50 text-red-600 border-red-100",
  Resolved:       "bg-teal-50 text-teal-700 border-teal-100",
  Abandoned:      "bg-gray-50 text-gray-400 border-gray-100",
};
const ITEMS_PER_PAGE = 15;

function getFormattedCreatedDate(order) {
  const raw = order.createdAtRaw || order.orderTimestamp || order.createdAt || order.date;
  if (!raw) return { dateStr: "—", timeStr: "" };

  let d = null;
  if (typeof raw === "object" && typeof raw.toDate === "function") {
    d = raw.toDate();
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
  const { isViewer } = useHostelAuth();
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
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [selectedDrilldownOrder, setSelectedDrilldownOrder] = useState(null);
  const [isDrilldownOpen, setIsDrilldownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearch = useDeferredValue(searchQuery);
  const clearSearch = useCallback(() => setSearchQuery(""), []);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef(null);
  const { history: searchHistory, addHistory, removeHistory, clearHistory } = useSearchHistory("andes_b2b_orders_search_history_v1", searchQuery);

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
  const [riders, setRiders] = useState([]);
  const [dailyCap, setDailyCap] = useState(20);
  const [assignModalOrder, setAssignModalOrder] = useState(null);
  const [assignToast, setAssignToast] = useState("");

  useEffect(() => {
    const unsubRiders = onSnapshot(
      query(collection(db, "riders"), limit(300)),
      (snap) => setRiders(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    const unsubCfg = onSnapshot(
      doc(db, "store_settings", "config"),
      (snap) => {
        const rawCap = Number(snap.data()?.riderDailyOrderCap);
        setDailyCap(Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : 20);
      },
      () => {}
    );
    return () => {
      unsubRiders();
      unsubCfg();
    };
  }, []);

  const riderLoads = useMemo(() => computeRiderOpenOrderCounts(currentOrders), [currentOrders]);

  const trimmedQuery = deferredSearch.trim();
  const canLookupDb = useMemo(() => {
    const clean = trimmedQuery.replace(/^#/, "");
    if (!clean) return false;
    const digits = clean.replace(/\D/g, "");
    return /^\d{1,7}$/.test(clean) || (digits.length >= 10 && digits.length <= 13) || (clean.length >= 12 && /^[a-zA-Z0-9_-]+$/.test(clean));
  }, [trimmedQuery]);

  useEffect(() => {
    if (!trimmedQuery || dbLookup.query !== trimmedQuery) {
      setDbLookup((prev) => (prev.results.length || prev.error || prev.query ? { loading: false, query: "", results: [], error: "" } : prev));
    }
  }, [trimmedQuery]);

  const runDbLookup = async () => {
    if (!canLookupDb || dbLookup.loading) return;
    const clean = trimmedQuery.replace(/^#/, "");
    const digits = clean.replace(/\D/g, "");
    setDbLookup({ loading: true, query: trimmedQuery, results: [], error: "" });
    try {
      const found = new Map();
      if (/^\d{1,7}$/.test(clean)) {
        const snap = await getDocs(query(collection(db, "cartdetails"), where("globalOrderNumber", "==", Number(clean)), limit(10)));
        snap.docs.forEach((d) => found.set(d.id, normalizeOrder({ id: d.id, ...d.data() }, "cartdetails")));
      }
      if (digits.length >= 10 && digits.length <= 13) {
        const ten = digits.slice(-10);
        const variants = [...new Set([ten, `+91${ten}`, `91${ten}`, clean])].slice(0, 4);
        const snaps = await Promise.all([
          getDocs(query(collection(db, "cartdetails"), where("userMobile", "in", variants), limit(20))).catch(() => null),
          getDocs(query(collection(db, "cartdetails"), where("phoneNumber", "in", variants), limit(20))).catch(() => null),
        ]);
        snaps.forEach((s) => s?.docs?.forEach((d) => found.set(d.id, normalizeOrder({ id: d.id, ...d.data() }, "cartdetails"))));
      }
      if (clean.length >= 12 && /^[a-zA-Z0-9_-]+$/.test(clean)) {
        const snap = await getDoc(doc(db, "cartdetails", clean)).catch(() => null);
        if (snap?.exists()) found.set(snap.id, normalizeOrder({ id: snap.id, ...snap.data() }, "cartdetails"));
      }
      const list = [...found.values()];
      setDbLookup({ loading: false, query: trimmedQuery, results: list, error: "" });
      if (list.length === 1) {
        setSelectedDrilldownOrder(list[0]);
        setIsDrilldownOpen(true);
      }
    } catch (err) {
      setDbLookup({ loading: false, query: trimmedQuery, results: [], error: err?.message || "Database lookup failed." });
    }
  };

  const { channelStats, searchedOrders } = useRegularOrders(currentOrders, channelFilter, deferredSearch);
  const isOrderCancelled = (o) => {
    const st = String(o?.status || o?.rawStatus || "").toLowerCase();
    return st.includes("cancel") || st === "abandoned" || o?.type === "abandoned";
  };
  const isOrderCompleted = (o) => {
    const st = String(o?.status || o?.rawStatus || "").toLowerCase();
    return st.includes("delivered") || st.includes("completed") || st === "resolved";
  };
  const regularPool = useMemo(
    () => (currentOrders || []).filter((o) => o.type === "regular"),
    [currentOrders]
  );
  const hiddenCancelledCount = useMemo(
    () => regularPool.filter(isOrderCancelled).length,
    [regularPool]
  );
  const unassignedActiveCount = useMemo(
    () =>
      regularPool.filter(
        (o) => !isOrderCancelled(o) && !isOrderCompleted(o) && !getActiveRiderIdForOrder(o)
      ).length,
    [regularPool]
  );
  const conflictCount = useMemo(
    () => (currentOrders || []).filter((o) => Boolean(o?.conflictFlag)).length,
    [currentOrders]
  );
  const overdueCount = useMemo(
    () => regularPool.filter((o) => !isOrderCancelled(o) && !isOrderCompleted(o) && classifyOrderDelay(o).isOperationalDelay).length,
    [regularPool]
  );
  const riderFilterOptions = useMemo(() => {
    const counts = new Map();
    for (const o of regularPool) {
      if (isOrderCancelled(o) || isOrderCompleted(o)) continue;
      const rn = String(o.deliveryRiderName || o.pickupRiderName || o.riderName || "").trim();
      if (rn && rn !== "Assigned Rider" && rn !== "Not assigned") {
        counts.set(rn, (counts.get(rn) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [regularPool]);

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
            .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0))
        : searchedOrders;

    if (conflictsOnly) base = base.filter((o) => Boolean(o?.conflictFlag));
    if (statusFilter === "active") {
      base = base.filter((o) => !isOrderCancelled(o) && !isOrderCompleted(o));
    } else if (statusFilter === "overdue") {
      base = base.filter((o) => !isOrderCancelled(o) && !isOrderCompleted(o) && classifyOrderDelay(o).isOperationalDelay);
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
  }, [conflictsOnly, searchedOrders, regularPool, statusFilter, hideCancelled, unassignedOnly, channelFilter, deferredSearch, areaFilter, riderFilter, categoryFilter, subPassOnly]);
  const isSearchStale = searchQuery !== deferredSearch;

  // Reset page when filters change
  useEffect(() => { setCurrentPage(1); }, [channelFilter, deferredSearch, conflictsOnly, statusFilter, hideCancelled, unassignedOnly, areaFilter, riderFilter, categoryFilter, subPassOnly]);

  // ─── Pagination ───
  const totalPages = Math.max(1, Math.ceil(displayedOrders.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedOrders = useMemo(
    () => displayedOrders.slice((safePage - 1) * ITEMS_PER_PAGE, safePage * ITEMS_PER_PAGE),
    [displayedOrders, safePage]
  );
  const startItem = displayedOrders.length === 0 ? 0 : (safePage - 1) * ITEMS_PER_PAGE + 1;
  const endItem = Math.min(safePage * ITEMS_PER_PAGE, displayedOrders.length);

  // ─── Optimization #2: Single-pass partition & sort for channels ───
  const { activeChannels, zeroChannels } = useMemo(() => {
    const active = [], zero = [];
    for (const c of REGULAR_CHANNELS) {
      if (c === "All") continue;
      ((channelStats[c]?.count || 0) > 0 ? active : zero).push(c);
    }
    const sortByCount = (a, b) => (channelStats[b]?.count || 0) - (channelStats[a]?.count || 0);
    return { activeChannels: active.sort(sortByCount), zeroChannels: zero.sort(sortByCount) };
  }, [channelStats]);

  const handleChannelChipClick = useCallback((channel) => {
    setChannelFilter(prev => prev === channel ? "All" : channel);
  }, []);

  const handleFilterPillChange = useCallback((value) => {
    setChannelFilter(value);
    setCurrentPage(1);
  }, []);

  const toggleExpandOrder = useCallback((orderId, e) => {
    e.stopPropagation();
    setExpandedOrderId(prev => prev === orderId ? null : orderId);
  }, []);

  // ─── Optimization #4: Single-pass pagination page numbers ───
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

  return (
    <div className="animate-fade-in space-y-4">
      {assignToast && (
        <div className="fixed bottom-5 right-5 z-[95] rounded-xl bg-[#112d25] px-4 py-2.5 text-xs font-bold text-[#bceb90] shadow-xl">
          {assignToast}
        </div>
      )}
      {/* ═══════════ Optimization #1: Consolidated Channel Chip Rendering ═══════════ */}
      <div className="flex flex-wrap items-center gap-2">
        {(showZeroChannels ? [...activeChannels, ...zeroChannels] : activeChannels).map(channel => {
          const Icon = CHANNEL_ICONS[channel];
          const stats = channelStats[channel] || { count: 0, revenue: 0 };
          const isActive = channelFilter === channel;
          const isZero = stats.count === 0;

          return (
            <button
              key={channel}
              onClick={() => handleChannelChipClick(channel)}
              className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[12px] font-bold transition-all ${
                isActive ? "bg-blue-600 text-white shadow-sm" : isZero ? "bg-slate-50 border border-gray-100 text-slate-400 hover:border-gray-200" : "bg-white border border-gray-200 text-slate-600 hover:border-blue-300 hover:bg-blue-50/50"
              }`}
            >
              {Icon && <Icon size={13} style={!isActive && !isZero ? { color: CHANNEL_COLORS[channel] } : {}} />}
              <span>{channel}</span>
              <span className={`font-black ${isActive ? "text-white/90" : isZero ? "text-slate-400" : "text-slate-900"}`}>{stats.count}</span>
              {!isZero && <span className={`text-[10px] ${isActive ? "text-white/70" : "text-slate-400"}`}>₹{stats.revenue.toLocaleString()}</span>}
            </button>
          );
        })}

        {(conflictCount > 0 || conflictsOnly) && (
          <button
            type="button"
            onClick={() => setConflictsOnly((prev) => !prev)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[12px] font-black border-2 transition-all"
            style={
              conflictsOnly
                ? { backgroundColor: "#a21caf", borderColor: "#a21caf", color: "#ffffff" }
                : { backgroundColor: "#fdf4ff", borderColor: "#e879f9", color: "#a21caf" }
            }
          >
            <span>Conflicts</span>
            <span>{conflictCount}</span>
          </button>
        )}

        <div className="flex flex-wrap items-center gap-1.5 pl-1 border-l border-slate-200">
          {[
            ["all", "All Status"],
            ["active", "Active"],
            ["overdue", `Overdue (${overdueCount})`],
            ["ready", "Order Ready"],
            ["in_progress", "In Progress"],
            ["completed", "Completed"],
            ["cancelled", "Cancelled"],
          ].map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setStatusFilter(id);
                if (id === "cancelled") setHideCancelled(false);
              }}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition-all ${
                statusFilter === id
                  ? id === "overdue" ? "bg-rose-600 border-rose-600 text-white" : "bg-[#112d25] border-[#112d25] text-[#bceb90]"
                  : id === "overdue" && overdueCount > 0 ? "bg-rose-50 border-rose-200 text-rose-700" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
              }`}
            >
              {label}
            </button>
          ))}
          <select
            value={riderFilter}
            onChange={(e) => setRiderFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700"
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
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700"
          >
            <option value="all">All Areas (19)</option>
            {ALL_AREA_NAMES.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700"
          >
            <option value="all">All Categories</option>
            <option value="wash_fold">Wash &amp; Fold</option>
            <option value="wash_iron">Wash &amp; Iron</option>
            <option value="dry_clean">Dry Clean</option>
            <option value="iron">Iron Only</option>
            <option value="shoes">Shoes &amp; Bags</option>
          </select>
          <button
            type="button"
            onClick={() => setSubPassOnly((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition-all ${
              subPassOnly ? "bg-indigo-700 border-indigo-700 text-white" : "bg-white border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            Sub / Pass
          </button>
          <button
            type="button"
            onClick={() => setUnassignedOnly((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition-all ${
              unassignedOnly
                ? "bg-amber-600 border-amber-600 text-white"
                : "bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100"
            }`}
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
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold border transition-all ${
              hideCancelled
                ? "bg-slate-800 border-slate-800 text-white"
                : "bg-rose-50 border-rose-200 text-rose-700 hover:bg-rose-100"
            }`}
          >
            {hideCancelled ? `Cancelled: Hidden (${hiddenCancelledCount})` : "Cancelled: Shown"}
          </button>
        </div>

        {zeroChannels.length > 0 && (
          <button
            onClick={() => setShowZeroChannels(prev => !prev)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-slate-400 bg-slate-50 border border-dashed border-slate-200 hover:border-slate-300 hover:text-slate-500 transition-all"
          >
            {showZeroChannels ? (
              "Show less"
            ) : (
              <>+{zeroChannels.length} more <span className="text-[10px] text-slate-300">(0 orders)</span></>
            )}
          </button>
        )}
      </div>

      {/* ═══════════ Filters + Search + Action Button ═══════════ */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1 min-w-0">
          <FilterPills options={REGULAR_CHANNELS} activeValue={channelFilter} onChange={handleFilterPillChange} />
          <div ref={searchWrapRef} className="relative w-full sm:w-72 shrink-0">
            <FiSearch size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && searchQuery.trim()) { addHistory(searchQuery); setSearchFocused(false); }
                if (e.key === "Escape") setSearchFocused(false);
              }}
              style={isSearchStale ? { opacity: 0.8 } : undefined}
              placeholder="Search name, phone, #ID, payment ID…"
              className="w-full pl-10 pr-9 py-2 bg-white border border-gray-200 rounded-xl text-[13px] font-medium text-slate-700 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 transition-all shadow-sm"
            />
            {searchQuery && (
              <button onClick={clearSearch} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 transition-colors">
                <FiX size={15} />
              </button>
            )}
            {searchFocused && searchHistory.length > 0 && (
              <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
                <div className="flex items-center justify-between px-3 py-1.5 border-b border-slate-100 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <span>Recent searches (this device)</span>
                  <button type="button" onClick={clearHistory} className="text-red-500 hover:text-red-700">Clear</button>
                </div>
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-50">
                  {searchHistory
                    .filter((item) => !searchQuery.trim() || item.toLowerCase().includes(searchQuery.trim().toLowerCase()))
                    .map((item) => (
                      <div
                        key={item}
                        onClick={() => { setSearchQuery(item); addHistory(item); setSearchFocused(false); }}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 truncate"><FiClock size={12} className="text-slate-400 shrink-0" />{item}</span>
                        <button type="button" onClick={(e) => { e.stopPropagation(); removeHistory(item); }} className="text-slate-400 hover:text-slate-700"><FiX size={12} /></button>
                      </div>
                    ))}
                </div>
              </div>
            )}
          </div>
        </div>
        {!isViewer && onAddOrder && (
          <button
            onClick={onAddOrder}
            className="flex items-center justify-center gap-2.5 px-5 py-2.5 bg-blue-600 text-white text-[13px] font-black rounded-xl hover:bg-blue-700 transition-all shadow-lg active:scale-95 uppercase tracking-widest whitespace-nowrap"
          >
            <FiPlus size={16} /> Log New Order
          </button>
        )}
      </div>

      {/* Whole-database lookup bar when searching a number / order ID / phone */}
      {canLookupDb && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-900">
          <span>
            Searching loaded date range only. Need an older order for <b>"{trimmedQuery}"</b>?
            <span className="ml-1 text-blue-700/80">(Exact indexed lookup · uses 1–2 DB reads)</span>
          </span>
          <button
            type="button"
            disabled={dbLookup.loading}
            onClick={runDbLookup}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <FiDatabase size={13} /> {dbLookup.loading ? "Searching DB…" : `Search full DB for "${trimmedQuery}"`}
          </button>
        </div>
      )}
      {dbLookup.error && <p className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">{dbLookup.error}</p>}
      {dbLookup.query && !dbLookup.loading && (
        <div className="rounded-xl border border-blue-200 bg-white p-3 shadow-sm space-y-2">
          <div className="flex items-center justify-between text-xs font-bold text-slate-700">
            <span>Full database results for "{dbLookup.query}": {dbLookup.results.length} found</span>
            <button type="button" onClick={() => setDbLookup({ loading: false, query: "", results: [], error: "" })} className="text-slate-400 hover:text-slate-700">Dismiss</button>
          </div>
          {dbLookup.results.length > 0 && (
            <div className="divide-y divide-slate-100">
              {dbLookup.results.map((ord) => (
                <div
                  key={ord.id}
                  onClick={() => { setSelectedDrilldownOrder(ord); setIsDrilldownOpen(true); }}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs hover:bg-slate-50 cursor-pointer rounded-lg px-2"
                >
                  <div>
                    <span className="font-bold text-slate-900">{ord.customerName || "Customer"}</span>
                    <span className="ml-2 text-slate-500">{ord.customerNumber || ""}</span>
                    <span className="ml-2 font-mono text-[10px] text-slate-400">#{ord.globalOrderNumber || ord.id.slice(-6)}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold text-emerald-700">₹{Number(ord.amount || 0).toLocaleString("en-IN")}</span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">{ord.paymentMethodLabel || "Pending"}</span>
                    <span className="text-slate-400">{ord.date || "—"}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ═══════════ Table Card ═══════════ */}
      <TabSectionCard
        title="Placed Orders"
        subtitle={
          deferredSearch
            ? `${displayedOrders.length} results for "${deferredSearch}"`
            : displayedOrders.length > 0
              ? `Showing ${startItem}–${endItem} of ${displayedOrders.length} orders`
              : "0 orders found"
        }
      >
        {/* ── Desktop Table ── */}
        <div className="hidden md:block overflow-x-auto max-h-[600px] overflow-y-auto">
          <table className="w-full min-w-full">
            <thead className="bg-[#f3f6f2] sticky top-0 z-10">
              <tr>
                <th className="text-left text-[11px] font-black text-[#58706a] px-2.5 py-3.5 uppercase tracking-[0.08em]">Customer</th>
                <th className="text-left text-[11px] font-black text-[#58706a] px-2.5 py-3.5 uppercase tracking-[0.08em]">Service</th>
                <th className="text-right text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em] whitespace-nowrap">KG / PCS</th>
                <th className="text-right text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em]">Amount</th>
                <th className="text-center text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em]">Payment</th>
                <th className="text-left text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em]">Placed On</th>
                <th className="text-left text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em]">Pickup</th>
                <th className="text-left text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em]">Delivery</th>
                <th className="text-center text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em]">Status</th>
                <th className="hidden 2xl:table-cell text-center text-[11px] font-black text-[#58706a] px-2 py-3.5 uppercase tracking-[0.08em]">TAT</th>
                {!isViewer && (
                  <th className="text-right text-[11px] font-black text-[#58706a] px-2.5 py-3.5 uppercase tracking-[0.08em] sticky right-0 bg-[#f3f6f2] z-20 shadow-[-4px_0_8px_rgba(0,0,0,0.04)]">Actions</th>
                )}
              </tr>
            </thead>
            <tbody>
              {paginatedOrders.length === 0 ? (
                <tr>
                  <td colSpan={!isViewer ? 11 : 10} className="px-4 py-12">
                    <EmptyState
                      icon={deferredSearch ? FiSearch : FiInbox}
                      title={deferredSearch ? "No results found" : "No matching transactions"}
                      message={deferredSearch ? `No orders match "${deferredSearch}". Try a different name, phone, or address.` : "Adjust your filters or start by logging a new customer order."}
                    />
                  </td>
                </tr>
              ) : paginatedOrders.map((order) => (
                <Fragment key={order.id}>
                  <tr
                    onClick={() => { setSelectedDrilldownOrder(order); setIsDrilldownOpen(true); }}
                    className={`border-b border-gray-50 hover:bg-[#f3f6f2] transition-colors group cursor-pointer ${
                      (order.status === "Cancelled" || order.type === "abandoned") ? "opacity-50" : ""
                    }`}
                  >
                    {/* Customer */}
                    <td className="px-2.5 py-3 max-w-[260px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-[13px] font-black text-[#172c28] tracking-tight">{order.customerName || "Anonymous"}</p>
                        {order.priorityAutoEscalated && (
                          <span className="rounded bg-fuchsia-700 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">AUTO-SLA</span>
                        )}
                        {order.slaApologyWhatsAppSent && (
                          <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">WA SENT</span>
                        )}
                      </div>
                      <p className="text-[11px] font-medium text-slate-400">{order.customerNumber || "no contact"}</p>
                      {(() => {
                        const canonArea = canonicalAreaForOrder(order);
                        const fullAddr = fullAddressForOrder(order);
                        return (
                          <div className="mt-1 space-y-0.5">
                            {canonArea && (
                              <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[9.5px] font-extrabold text-emerald-800">
                                <FiMapPin size={9} /> {canonArea}
                              </span>
                            )}
                            {fullAddr && (
                              <p className="text-[10.5px] font-medium leading-snug text-slate-500 break-words whitespace-normal">
                                {fullAddr}
                              </p>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    {/* Service — compact: title + "+N more" badge + channel badge */}
                    <td className="px-2.5 py-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-[13px] font-bold text-slate-700">{getServiceLabel(order.service)}</p>
                        {order.serviceBreakdown?.length > 1 && (
                          <button
                            onClick={(e) => toggleExpandOrder(order.id, e)}
                            className="text-[9px] font-black px-1.5 py-0.5 rounded bg-blue-50 text-blue-600 border border-blue-100 hover:bg-blue-100 transition-colors whitespace-nowrap"
                          >
                            +{order.serviceBreakdown.length - 1} more
                          </button>
                        )}
                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 uppercase tracking-tighter whitespace-nowrap">
                          {order.channel || "direct"}
                        </span>
                      </div>
                    </td>
                    {/* Stats */}
                    <td className="px-2 py-3 text-right whitespace-nowrap">
                      <p className="text-[13px] font-black text-slate-800">{order.weight?.toFixed(1) || "0.0"} <span className="text-[10px] text-slate-400">kg</span></p>
                      <p className="text-[11px] font-bold text-slate-400">{order.items || "—"} pcs</p>
                    </td>
                    {/* Amount */}
                    <td className="px-2 py-3 text-right">
                      <div className="flex items-center justify-end gap-0.5 text-[14px] font-black text-blue-600 tracking-tight">
                        <BiRupee size={13} className="mb-0.5" />
                        <span>{order.amount?.toLocaleString()}</span>
                      </div>
                      {(order.walletAmountUsed > 0) && (
                        <div className="text-[9px] font-bold text-violet-500 mt-0.5 text-right whitespace-nowrap">💳 ₹{order.walletAmountUsed?.toLocaleString()}</div>
                      )}
                      {order.couponDiscount > 0 && (
                        <div className="text-[9px] font-bold text-emerald-500 mt-0.5 text-right whitespace-nowrap">🏷️ -₹{order.couponDiscount?.toLocaleString()}</div>
                      )}
                    </td>
                    {/* Payment: Cash vs Online + Rider confirmation */}
                    <td className="px-2 py-3 text-center">
                      {order.isCashPayment ? (
                        <div className="flex flex-col items-center">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-amber-50 text-amber-800 border border-amber-200">
                            💵 {order.isRiderPayment ? "Cash (Rider)" : "Cash (COD)"}
                          </span>
                          <span className={`text-[9px] font-bold mt-0.5 ${order.isPaid ? "text-emerald-600" : "text-amber-600"}`}>
                            {order.isPaid ? "● Paid" : "○ Pending"}
                          </span>
                        </div>
                      ) : order.isOnlinePayment ? (
                        <div className="flex flex-col items-center">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-emerald-50 text-emerald-800 border border-emerald-200">
                            💳 {order.paymentMethodLabel || (order.isRiderPayment ? "Online (Rider)" : "Online")}
                          </span>
                          <span className={`text-[9px] font-bold mt-0.5 ${order.isPaid ? "text-emerald-600" : "text-amber-600"}`}>
                            {order.isPaid ? "● Paid" : "○ Pending"}
                          </span>
                          {order.paymentId && (
                            <span
                              className="mt-0.5 max-w-[110px] truncate font-mono text-[9px] text-slate-400"
                              title={`Payment ID: ${order.paymentId}`}
                            >
                              {order.paymentId}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="flex flex-col items-center">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold text-slate-400 bg-slate-50 border border-slate-200">
                            {order.paymentMethodLabel || "Pending"}
                          </span>
                        </div>
                      )}
                    </td>
                    {/* Dates */}
                    {(() => {
                      const placed = getFormattedCreatedDate(order);
                      return (
                        <td className="px-2 py-3">
                          <p className="text-[12px] font-black text-slate-700">{placed.dateStr}</p>
                          {placed.timeStr && <p className="text-[10px] font-medium text-slate-400">{placed.timeStr}</p>}
                        </td>
                      );
                    })()}
                    <td className="px-2 py-3">
                      <p className="text-[12px] font-bold text-slate-700">{formatTimeSlot(order.pickupDate || order.date) || "—"}</p>
                      <p className="text-[10px] font-bold text-indigo-600 flex items-center gap-1 mt-0.5" title="Pickup Rider">
                        <span>🚴</span>
                        <span>{order.pickupRiderName || order.riderName || "Not assigned"}</span>
                      </p>
                      {!isViewer && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAssignModalOrder(order);
                          }}
                          className="mt-1 inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[9.5px] font-extrabold text-blue-700 hover:bg-blue-100"
                        >
                          <FiTruck size={9} /> {order.riderId || order.deliveryRiderId ? "Reassign" : "Assign"}
                        </button>
                      )}
                    </td>
                    <td className="px-2 py-3 text-[12px] font-bold text-slate-500">{formatTimeSlot(order.deliveryDate) || "Pending"}</td>
                    {/* Status */}
                    <td className="px-2 py-3 text-center">
                      <div className="inline-flex flex-col items-center gap-1">
                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border whitespace-nowrap ${STATUS_BADGE[order.status] || "bg-gray-100 text-gray-500 border-gray-200"}`}>
                          {order.status}
                        </span>
                        {(() => {
                          const d = classifyOrderDelay(order);
                          if (!d.isOperationalDelay && !d.isCustomerHold) return null;
                          return (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider text-white whitespace-nowrap ${
                                d.isCustomerHold ? "bg-indigo-600" : d.category === "pickup_delay" ? "bg-rose-700" : "bg-amber-600"
                              }`}
                            >
                              {d.delayText}
                            </span>
                          );
                        })()}
                        {order.conflictFlag && (
                          <span
                            className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider text-white whitespace-nowrap"
                            style={{ backgroundColor: "#a21caf" }}
                            title={order.conflictReason || "Bag conflict"}
                          >
                            CONFLICT
                          </span>
                        )}
                      </div>
                    </td>
                    {/* TAT */}
                    <td className="hidden 2xl:table-cell px-2 py-3 text-center">
                      <span className="text-[12px] font-bold text-slate-500 whitespace-nowrap">
                        {calculateTAT(order.createdAtRaw, order.updatedAtRaw)}
                      </span>
                    </td>
                    {/* Actions — sticky right with Tailwind arbitrary shadow */}
                    {!isViewer && (
                      <td className="px-4 py-3 text-right sticky right-0 bg-white z-20 group-hover:bg-[#f3f6f2] transition-colors shadow-[-4px_0_8px_rgba(0,0,0,0.04)]">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            title="Open Full Order Editor"
                            onClick={(e) => { e.stopPropagation(); navigate(`/admin/order-editor/${encodeURIComponent(order.id)}`); }}
                            className="rounded-lg bg-[#112d25] px-2 py-1 text-[10px] font-extrabold text-[#bceb90] hover:bg-[#1a4337] whitespace-nowrap"
                          >
                            Full Editor
                          </button>
                          {onEditOrder && (
                            <button onClick={(e) => { e.stopPropagation(); onEditOrder(order); }} className="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-all" title="Quick Edit">
                              <FiEdit2 size={14} />
                            </button>
                          )}
                          {onDeleteOrder && (
                            <button onClick={(e) => { e.stopPropagation(); onDeleteOrder(order); }} className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all">
                              <FiTrash2 size={14} />
                            </button>
                          )}
                          <FiChevronRight size={14} className="text-slate-300 ml-0.5" />
                        </div>
                      </td>
                    )}
                  </tr>
                  {/* ── Expandable Service Breakdown Row ── */}
                  {expandedOrderId === order.id && order.serviceBreakdown?.length > 1 && (
                    <tr className="bg-slate-50/50 border-b border-gray-50">
                      <td colSpan="10" className="px-4 py-3">
                        <div className="flex flex-wrap gap-2 pl-4 border-l-2 border-blue-200">
                          {order.serviceBreakdown.map((line, index) => {
                            const qty = Number(line.quantity);
                            const wt = Number(line.weight);
                            return (
                              <span key={`${line.name}-${index}`} className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-white text-slate-600 border border-slate-100 shadow-sm">
                                {humanizeServiceLabel(line.name)}
                                {(qty > 0 || wt > 0) && " • "}
                                {qty > 0 && `${qty} pcs`}
                                {qty > 0 && wt > 0 && " / "}
                                {wt > 0 && `${wt.toFixed(1)} kg`}
                              </span>
                            );
                          })}
                          {order.notes && (
                            <span className="text-[11px] font-medium text-slate-400 italic self-center ml-2">
                              {order.notes}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>

        {/* ── Desktop Pagination ── */}
        {displayedOrders.length > ITEMS_PER_PAGE && (
          <div className="hidden md:flex items-center justify-between px-6 py-3 border-t border-gray-100 bg-[#FAFBFC]">
            <p className="text-[12px] font-bold text-slate-400">
              Showing {startItem}–{endItem} of {displayedOrders.length} orders
            </p>
            <div className="flex items-center gap-1">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="p-1.5 rounded-lg border border-gray-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
              >
                <FiChevronLeft size={16} />
              </button>
              {pageNumbers.map((p, i) =>
                p === "..." ? (
                  <span key={`dots-${i}`} className="px-1.5 text-slate-300 text-[12px] select-none">…</span>
                ) : (
                  <button
                    key={p}
                    onClick={() => setCurrentPage(p)}
                    className={`min-w-[32px] h-8 rounded-lg text-[12px] font-bold transition-all ${
                      p === safePage
                        ? "bg-blue-600 text-white shadow-sm"
                        : "text-slate-500 hover:bg-slate-100"
                    }`}
                  >
                    {p}
                  </button>
                )
              )}
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="p-1.5 rounded-lg border border-gray-200 text-slate-500 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all"
              >
                <FiChevronRight size={16} />
              </button>
            </div>
          </div>
        )}

        {/* ── Mobile View ── */}
        <div className="md:hidden divide-y divide-gray-50">
          {paginatedOrders.length === 0 ? (
            <div className="p-8 text-center text-slate-400 text-xs italic uppercase">
              {deferredSearch ? `No results for "${deferredSearch}"` : "No matching transactions"}
            </div>
          ) : paginatedOrders.map((order) => (
            <div
              key={order.id}
              onClick={() => { setSelectedDrilldownOrder(order); setIsDrilldownOpen(true); }}
              className={`p-4 active:bg-slate-50 transition-colors cursor-pointer ${
                (order.status === "Cancelled" || order.type === "abandoned") ? "opacity-50" : ""
              }`}
            >
              <div className="flex justify-between items-start mb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h4 className="text-sm font-black text-[#172c28]">{order.customerName || "Anonymous"}</h4>
                    {order.priorityAutoEscalated && (
                      <span className="rounded bg-fuchsia-700 px-1.5 py-0.5 text-[8.5px] font-black uppercase text-white">AUTO-SLA</span>
                    )}
                    {order.slaApologyWhatsAppSent && (
                      <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[8.5px] font-black uppercase text-white">WA SENT</span>
                    )}
                  </div>
                  <p className="text-[10px] font-bold text-slate-400 uppercase">{order.customerNumber || "NO CONTACT"}</p>
                  {(() => {
                    const canonArea = canonicalAreaForOrder(order);
                    const fullAddr = fullAddressForOrder(order);
                    return (
                      <div className="mt-1 space-y-0.5">
                        {canonArea && (
                          <span className="inline-flex items-center gap-0.5 rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[9px] font-extrabold text-emerald-800">
                            <FiMapPin size={8} /> {canonArea}
                          </span>
                        )}
                        {fullAddr && (
                          <p className="text-[10px] leading-snug text-slate-500 break-words whitespace-normal">{fullAddr}</p>
                        )}
                      </div>
                    );
                  })()}
                </div>
                <div className="flex flex-col items-end">
                  <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border mb-1.5 ${STATUS_BADGE[order.status] || "bg-gray-100 text-gray-500 border-gray-200"}`}>
                    {order.status}
                  </span>
                  {(() => {
                    const d = classifyOrderDelay(order);
                    if (!d.isOperationalDelay && !d.isCustomerHold) return null;
                    return (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider text-white mb-1 ${
                          d.isCustomerHold ? "bg-indigo-600" : d.category === "pickup_delay" ? "bg-rose-700" : "bg-amber-600"
                        }`}
                      >
                        {d.delayText}
                      </span>
                    );
                  })()}
                  {order.conflictFlag && (
                    <span
                      className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider text-white mb-1"
                      style={{ backgroundColor: "#a21caf" }}
                    >
                      CONFLICT
                    </span>
                  )}
                  <div className="text-[9px] font-bold text-slate-400 mb-1 uppercase">
                    TAT: {calculateTAT(order.createdAtRaw, order.updatedAtRaw)}
                  </div>
                  <div className="flex items-center gap-0.5 text-sm font-black text-blue-600">
                    <BiRupee size={12} className="text-blue-400" />
                    <span>{order.amount?.toLocaleString()}</span>
                  </div>
                  <div className="mt-1">
                    {order.isCashPayment ? (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-200">
                        💵 {order.isRiderPayment ? "Cash (Rider)" : "Cash (COD)"}
                      </span>
                    ) : order.isOnlinePayment ? (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-emerald-50 text-emerald-800 border border-emerald-200">
                        💳 {order.isRiderPayment ? (order.paymentMethodLabel || "Online (Rider)") : "Online"}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[9px] font-bold text-slate-400 bg-slate-50 border border-slate-200">
                        {order.paymentMethodLabel || "Pending"}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="bg-slate-50/50 rounded-xl p-3 border border-slate-100/50 flex items-center justify-between mb-3">
                <div className="flex flex-col">
                  <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-0.5">Service</span>
                  <span className="text-[11px] font-bold text-slate-700">{getServiceLabel(order.service)}</span>
                </div>
                <div className="text-right">
                  <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest block mb-0.5">Metric</span>
                  <span className="text-[11px] font-black text-slate-700">{order.weight?.toFixed(1)} KG / {order.items} PCS</span>
                </div>
              </div>

              {(() => {
                const placed = getFormattedCreatedDate(order);
                return (
                  <div className="flex flex-col gap-1.5 text-[10px] font-bold text-slate-500 mt-3 pt-2 border-t border-slate-100/60">
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-1.5 text-slate-700">
                        <FiCalendar size={12} className="text-blue-600" />
                        <span>Placed: <strong className="text-slate-900 font-black">{placed.dateStr}</strong> {placed.timeStr && <span className="text-[9px] font-medium text-slate-400">({placed.timeStr})</span>}</span>
                      </div>
                    </div>
                    <div className="flex justify-between items-center">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[9px] uppercase tracking-widest text-slate-400">Pickup:</span>
                        <span className="text-slate-700 font-bold">{formatTimeSlot(order.pickupDate || order.date) || "—"}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="flex items-center gap-1 text-[10px] font-bold text-indigo-600" title="Pickup Rider">
                          <span>🚴</span>
                          <span>{order.pickupRiderName || order.riderName || "Not assigned"}</span>
                        </div>
                        {!isViewer && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setAssignModalOrder(order);
                            }}
                            className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[9px] font-extrabold text-blue-700"
                          >
                            {order.riderId || order.deliveryRiderId ? "Reassign" : "Assign"}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-[9px] uppercase tracking-widest text-slate-400">Delivery:</span>
                      <span className={order.deliveryDate ? "text-slate-700 font-bold" : "text-amber-500 font-bold"}>{formatTimeSlot(order.deliveryDate) || "TBD"}</span>
                    </div>
                  </div>
                );
              })()}
            </div>
          ))}

          {/* Mobile Pagination */}
          {displayedOrders.length > ITEMS_PER_PAGE && (
            <div className="flex items-center justify-between px-4 py-3 bg-[#FAFBFC]">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={safePage <= 1}
                className="px-3 py-1.5 rounded-lg border border-gray-200 text-[12px] font-bold text-slate-500 disabled:opacity-30 transition-all"
              >
                ← Prev
              </button>
              <span className="text-[11px] font-bold text-slate-400">
                {safePage} / {totalPages}
              </span>
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={safePage >= totalPages}
                className="px-3 py-1.5 rounded-lg border border-gray-200 text-[12px] font-bold text-slate-500 disabled:opacity-30 transition-all"
              >
                Next →
              </button>
            </div>
          )}
        </div>
      </TabSectionCard>

      <AdminOrderModal
        isOpen={isDrilldownOpen}
        onClose={() => setIsDrilldownOpen(false)}
        order={selectedDrilldownOrder}
        riders={riders}
        riderLoads={riderLoads}
        dailyCap={dailyCap}
      />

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
    </div>
  );
}
