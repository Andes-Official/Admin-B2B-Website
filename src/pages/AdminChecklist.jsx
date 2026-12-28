import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { collection, getDocs, limit, query, Timestamp, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  FiAlertCircle,
  FiAlertTriangle,
  FiArrowRight,
  FiCalendar,
  FiCheckCircle,
  FiChevronDown,
  FiChevronLeft,
  FiChevronRight,
  FiChevronUp,
  FiClock,
  FiDownload,
  FiPhone,
  FiRefreshCw,
  FiSearch,
  FiStar,
  FiTruck,
  FiX,
  FiZap,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { useHostelOrders } from "../context/HostelAuthContext";
import { db, functions } from "../firebase";
import {
  computeDailyChecklistMetrics,
  formatDayShort,
  shiftIstDay,
} from "../utils/checklistMetrics";
import { todayIstDay } from "../utils/delayClassification";
import { downloadCsvFile } from "../utils/walletExport";

const FOREST = "#112d25";
const EMERALD = "#16654e";
const EMERALD_MID = "#258a73";
const LIME = "#bceb90";
const AMBER = "#d97706";
const ROSE = "#be123c";
const SLATE = "#58706a";
const PAPER_BORDER = "#dfe8e2";

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
const inrExact = (n) => {
  const val = Number(n) || 0;
  return `₹${(Math.round(val * 100) / 100).toLocaleString("en-IN")}`;
};
const kgFmt = (n) => `${(Math.round((Number(n) || 0) * 10) / 10).toLocaleString("en-IN")} kg`;
const longIstDate = (dayStr) => {
  if (!dayStr) return "";
  const d = new Date(`${dayStr}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return dayStr;
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
};

function istDayBounds(dayStr) {
  const startMs = Date.parse(`${dayStr}T00:00:00.000+05:30`);
  const endMs = Date.parse(`${dayStr}T23:59:59.999+05:30`);
  return {
    startTs: Timestamp.fromMillis(Number.isFinite(startMs) ? startMs : Date.now() - 86400000),
    endTs: Timestamp.fromMillis(Number.isFinite(endMs) ? endMs : Date.now()),
  };
}

function StatusDot({ tone = "ok" }) {
  const cls =
    tone === "bad"
      ? "bg-rose-500"
      : tone === "warn"
        ? "bg-amber-500"
        : "bg-emerald-500";
  return <span className={`inline-block h-2 w-2 shrink-0 rounded-full ${cls}`} />;
}

function PendingTag({ label }) {
  return (
    <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-800">
      {label}
    </span>
  );
}

function MiniStat({ label, value, sub, tone = "default", onClick }) {
  const valCls =
    tone === "bad"
      ? "text-rose-700"
      : tone === "warn"
        ? "text-amber-700"
        : tone === "good"
          ? "text-emerald-700"
          : "text-[var(--text-primary)]";
  const cls = `rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3.5 py-3 text-left transition ${
    onClick ? "cursor-pointer hover:border-[#16654e] hover:bg-[#eff6f2] hover:shadow-sm active:scale-[0.99]" : ""
  }`;
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={`w-full ${cls}`}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.09em] text-[var(--text-muted)]">{label}</p>
          <FiArrowRight size={12} className="shrink-0 text-[#16654e] opacity-70" />
        </div>
        <p className={`mt-1 text-[20px] font-extrabold leading-tight tracking-tight tabular-nums ${valCls}`}>
          {value}
        </p>
        {sub && <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{sub}</p>}
      </button>
    );
  }
  return (
    <div className={cls}>
      <p className="text-[10.5px] font-bold uppercase tracking-[0.09em] text-[var(--text-muted)]">{label}</p>
      <p className={`mt-1 text-[20px] font-extrabold leading-tight tracking-tight tabular-nums ${valCls}`}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{sub}</p>}
    </div>
  );
}

function LedgerRow({ label, value, sub, badge, strong, valueTone = "default", onClick }) {
  const valCls =
    valueTone === "good"
      ? "text-emerald-700"
      : valueTone === "bad"
        ? "text-rose-700"
        : valueTone === "muted"
          ? "text-[var(--text-muted)]"
          : "text-[var(--text-primary)]";
  const inner = (
    <>
      <div className="min-w-0 text-left">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-[13px] ${strong ? "font-extrabold text-[var(--text-primary)]" : "font-medium text-[var(--text-secondary)]"}`}>
            {label}
          </span>
          {badge}
        </div>
        {sub && <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{sub}</p>}
      </div>
      <span className={`inline-flex shrink-0 items-center gap-1.5 text-[13.5px] font-bold tabular-nums ${valCls}`}>
        {value}
        {onClick && <FiChevronRight size={14} className="text-[#16654e] opacity-70" />}
      </span>
    </>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`flex w-full items-start justify-between gap-3 rounded-lg border-b border-[var(--border-hairline)] px-2 py-2.5 transition last:border-b-0 hover:bg-[#eff6f2] ${
          strong ? "font-extrabold" : ""
        }`}
      >
        {inner}
      </button>
    );
  }
  return (
    <div
      className={`flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] py-2.5 last:border-b-0 ${
        strong ? "font-extrabold" : ""
      }`}
    >
      {inner}
    </div>
  );
}

function ChecklistDrilldownDrawer({ drilldown, onClose, onOpenOrder }) {
  const [q, setQ] = useState("");

  useEffect(() => {
    setQ("");
  }, [drilldown?.title]);

  useEffect(() => {
    if (!drilldown) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drilldown, onClose]);

  const filtered = useMemo(() => {
    const items = drilldown?.items || [];
    const term = q.trim().toLowerCase().replace(/^#/, "");
    if (!term) return items;
    return items.filter((it) =>
      `${it.orderNumber || ""} ${it.customerName || ""} ${it.customerPhone || it.phone || ""} ${it.area || ""} ${it.note || ""} ${it.reason || ""} ${it.paymentLabel || ""}`
        .toLowerCase()
        .includes(term)
    );
  }, [drilldown, q]);

  if (!drilldown) return null;

  const totalAmount = filtered.reduce((sum, it) => sum + (Number(it.amount) || 0), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-end bg-[#0f1f1a]/45 backdrop-blur-[1px] sm:items-stretch">
      <button
        type="button"
        aria-label="Close details drawer"
        className="fixed inset-0 cursor-default"
        onClick={onClose}
      />
      <div className="relative z-10 flex max-h-[88vh] w-full flex-col rounded-t-2xl bg-[var(--bg-surface)] shadow-2xl sm:max-h-screen sm:w-[460px] sm:rounded-none">
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] bg-[#112d25] px-5 py-4 text-white">
          <div className="min-w-0">
            <h3 className="text-[17px] font-extrabold leading-snug">{drilldown.title}</h3>
            {drilldown.subtitle && (
              <p className="mt-0.5 text-[12px] text-white/75">{drilldown.subtitle}</p>
            )}
            <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-bold">
              <span className="rounded-full bg-white/15 px-2.5 py-0.5 tabular-nums">
                {filtered.length} record{filtered.length === 1 ? "" : "s"}
              </span>
              {drilldown.showAmount !== false && totalAmount > 0 && (
                <span className="rounded-full bg-[#bceb90] px-2.5 py-0.5 text-[#112d25] tabular-nums">
                  Total: {inr(totalAmount)}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-[var(--bg-surface)]/20"
          >
            <FiX size={16} />
          </button>
        </div>

        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-4 py-3">
          <div className="relative">
            <FiSearch size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search #order, customer, phone..."
              className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-2 pl-9 pr-3 text-[12.5px] font-medium text-[var(--text-primary)] outline-none focus:border-[#16654e]"
            />
          </div>
        </div>

        <div className="flex-1 space-y-2 overflow-y-auto p-4">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#cfdcd5] bg-[var(--bg-surface-2)]/70 px-4 py-10 text-center text-[13px] font-medium text-[var(--text-muted)]">
              No matching records.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const phone = item.customerPhone || item.phone || "";
              const canOpenOrder = item.isOrder !== false && Boolean(item.orderId || item.id);
              const targetOrderId = item.orderId || item.id;
              return (
                <div
                  key={`${item.id || idx}_${item.note || ""}`}
                  className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-extrabold text-[var(--text-primary)]">
                          {item.orderNumber ? `#${String(item.orderNumber).replace(/^#/, "")}` : "Entry"}
                        </span>
                        <span className="truncate text-[13px] font-bold text-[var(--text-secondary)]">
                          {item.customerName || "Customer"}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {item.status && (
                          <span className="rounded-full bg-[#e7f3ec] px-2 py-0.5 font-bold capitalize text-[#16654e]">
                            {item.status}
                          </span>
                        )}
                        {item.paymentLabel && (
                          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-semibold text-[var(--text-secondary)]">
                            {item.paymentLabel}
                          </span>
                        )}
                        {item.area && (
                          <span className="font-semibold text-[var(--text-muted)]">{item.area}</span>
                        )}
                      </div>
                    </div>
                    {drilldown.showAmount !== false && Number(item.amount) > 0 && (
                      <span className="shrink-0 text-[13.5px] font-extrabold text-[var(--text-primary)] tabular-nums">
                        {inr(item.amount)}
                      </span>
                    )}
                  </div>
                  {(item.note || item.reason) && (
                    <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">{item.note || item.reason}</p>
                  )}
                  <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-2">
                    {phone && (
                      <a
                        href={`tel:${phone}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-bold text-[#16654e] hover:bg-[#e7f3ec]"
                      >
                        <FiPhone size={11} /> {phone}
                      </a>
                    )}
                    {canOpenOrder && (
                      <button
                        type="button"
                        onClick={() => onOpenOrder(targetOrderId)}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg bg-[#112d25] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#1a4337]"
                      >
                        Order Editor <FiArrowRight size={11} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function PillarShell({ index, id, title, subtitle, statusTone, badge, children }) {
  return (
    <section
      id={id}
      className="scroll-mt-24 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 shadow-[0_1px_2px_rgba(17,45,37,0.03)] lg:p-6"
    >
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#112d25] text-[12px] font-extrabold text-[#bceb90] tabular-nums">
            {String(index).padStart(2, "0")}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[19px] font-extrabold tracking-tight text-[var(--text-primary)] lg:text-[21px]">
                {title}
              </h2>
              <StatusDot tone={statusTone} />
            </div>
            {subtitle && <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">{subtitle}</p>}
          </div>
        </div>
        {badge}
      </div>
      {children}
    </section>
  );
}

function ChartTooltip({ active, payload, label, formatter }) {
  if (!active || !payload || !payload.length) return null;
  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[12px] shadow-lg">
      <p className="mb-1 font-extrabold text-[var(--text-primary)]">{label}</p>
      {payload.map((entry) => (
        <div key={entry.dataKey || entry.name} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} />
            {entry.name}
          </span>
          <span className="font-bold text-[var(--text-primary)] tabular-nums">
            {formatter ? formatter(entry.value, entry.name) : entry.value}
          </span>
        </div>
      ))}
    </div>
  );
}

const PILLAR_TABS = [
  { key: "all", label: "All 5" },
  { key: "orders", label: "01 Orders" },
  { key: "money", label: "02 Money" },
  { key: "darkstore", label: "03 Dark Store" },
  { key: "riders", label: "04 Riders" },
  { key: "issues", label: "05 Issues" },
];

export default function AdminChecklist() {
  const navigate = useNavigate();
  const { client, orders, logout, isDataLoaded, isIssuesLoaded } = useHostelOrders();

  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState(() => todayIstDay());
  const [activePillar, setActivePillar] = useState("all");
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Secondary Firestore & callable datasets (loaded gracefully per source)
  const [loadingSecondary, setLoadingSecondary] = useState(false);
  const [sourceWarnings, setSourceWarnings] = useState([]);
  const [bags, setBags] = useState([]);
  const [bagHistory, setBagHistory] = useState([]);
  const [riders, setRiders] = useState([]);
  const [riderShifts, setRiderShifts] = useState([]);
  const [expenses, setExpenses] = useState([]);
  const [salaryWorkers, setSalaryWorkers] = useState([]);
  const [salaryAttendance, setSalaryAttendance] = useState([]);
  const [salaryPayments, setSalaryPayments] = useState([]);
  const [manualActivations, setManualActivations] = useState([]);
  const [subscribers, setSubscribers] = useState([]);
  const [passHolders, setPassHolders] = useState([]);
  const callablesLoadedRef = useRef(false);

  // Expandable details state
  const [showStuckList, setShowStuckList] = useState(false);
  const [showCancelledList, setShowCancelledList] = useState(false);
  const [showUnpaidList, setShowUnpaidList] = useState(false);
  const [showUnassignedList, setShowUnassignedList] = useState(false);
  const [evElectricityInput, setEvElectricityInput] = useState("");
  const [drilldown, setDrilldown] = useState(null);

  const openDrilldown = useCallback((title, subtitle, items, showAmount = true) => {
    setDrilldown({ title, subtitle, items: Array.isArray(items) ? items : [], showAmount });
  }, []);

  const openOrderEditor = useCallback(
    (orderId) => {
      if (!orderId) return;
      setDrilldown(null);
      navigate(`/admin/order-editor/${orderId}`);
    },
    [navigate]
  );

  const loadSecondaryData = useCallback(
    async (forceCallables = false) => {
      setLoadingSecondary(true);
      const warnings = [];
      const safeRun = async (label, fn, fallback) => {
        try {
          return await fn();
        } catch {
          warnings.push(label);
          return fallback;
        }
      };

      const { startTs, endTs } = istDayBounds(selectedDate);

      const tasks = [
        safeRun("bags", () => getDocs(collection(db, "jute_bags")), null).then((snap) => {
          if (snap) setBags(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun(
          "bag history",
          () =>
            getDocs(
              query(
                collection(db, "bag_assignment_history"),
                where("timestamp", ">=", startTs),
                where("timestamp", "<=", endTs),
                limit(600)
              )
            ),
          null
        ).then((snap) => {
          if (snap) setBagHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun("riders", () => getDocs(collection(db, "riders")), null).then((snap) => {
          if (snap) setRiders(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun(
          "rider shifts",
          () => getDocs(query(collection(db, "rider_shifts"), where("date", "==", selectedDate))),
          null
        ).then((snap) => {
          if (snap) setRiderShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun("expenses", () => getDocs(collection(db, "b2b_expenses")), null).then((snap) => {
          if (snap) setExpenses(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun("salary workers", () => getDocs(collection(db, "salary_workers")), null).then((snap) => {
          if (snap) setSalaryWorkers(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun("attendance", () => getDocs(collection(db, "salary_attendance")), null).then((snap) => {
          if (snap) setSalaryAttendance(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun("salary payments", () => getDocs(collection(db, "salary_payments")), null).then((snap) => {
          if (snap) setSalaryPayments(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }),
        safeRun("manual activations", () => getDocs(collection(db, "manual_subscription_activations")), null).then(
          (snap) => {
            if (snap) setManualActivations(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
          }
        ),
      ];

      if (!callablesLoadedRef.current || forceCallables) {
        callablesLoadedRef.current = true;
        tasks.push(
          safeRun(
            "subscriptions",
            () => httpsCallable(functions, "adminListLegacyAndCurrentSubscribers", { timeout: 60000 })({}),
            null
          ).then((res) => {
            if (res?.data?.subscribers) setSubscribers(res.data.subscribers);
          })
        );
        tasks.push(
          safeRun(
            "Andes Pass",
            () => httpsCallable(functions, "adminListPassHolders", { timeout: 60000 })({}),
            null
          ).then((res) => {
            if (res?.data?.holders) setPassHolders(res.data.holders);
          })
        );
      }

      await Promise.all(tasks);
      setSourceWarnings(warnings);
      setLastSyncedAt(new Date());
      setLoadingSecondary(false);
    },
    [selectedDate]
  );

  useEffect(() => {
    loadSecondaryData(refreshTick > 0);
  }, [loadSecondaryData, refreshTick]);

  const metrics = useMemo(
    () =>
      computeDailyChecklistMetrics({
        selectedDate,
        orders,
        bags,
        bagHistory,
        riders,
        riderShifts,
        expenses,
        salaryWorkers,
        salaryAttendance,
        salaryPayments,
        subscribers,
        passHolders,
        manualActivations,
      }),
    [
      selectedDate,
      orders,
      bags,
      bagHistory,
      riders,
      riderShifts,
      expenses,
      salaryWorkers,
      salaryAttendance,
      salaryPayments,
      subscribers,
      passHolders,
      manualActivations,
    ]
  );

  const todayStr = todayIstDay();
  const yesterdayStr = shiftIstDay(todayStr, -1);

  const evAmount = Number(evElectricityInput);
  const hasEvAmount = evElectricityInput.trim() !== "" && Number.isFinite(evAmount) && evAmount >= 0;
  const combinedCostPerStop = useMemo(() => {
    const legs = metrics.riders.deliveryCost.totalCompletedLegsToday;
    if (!(legs > 0)) return null;
    const base = metrics.riders.deliveryCost.riderDailyWageTotal || 0;
    const total = base + (hasEvAmount ? evAmount : 0);
    return total > 0 ? Math.round((total / legs) * 100) / 100 : null;
  }, [metrics.riders.deliveryCost, hasEvAmount, evAmount]);

  const handleExportCsv = () => {
    const m = metrics;
    const rows = [
      ["Pillar", "Metric", "Value", "Notes"],
      ["Orders", "Pickups planned", m.orders.pickups.planned, "Individual B2C only"],
      ["Orders", "Pickups completed on time", m.orders.pickups.completedOnTime, `Total done: ${m.orders.pickups.completedTotal}`],
      ["Orders", "Pickups delayed", m.orders.pickups.delayed, ""],
      ["Orders", "Pickups missed or rescheduled", m.orders.pickups.missedOrRescheduled, ""],
      ["Orders", "Received at dark store", m.orders.darkStore.receivedToday, ""],
      ["Orders", "Sitting on racks waiting", m.orders.darkStore.onRacksWaiting, ""],
      ["Orders", "In washing / drying", m.orders.darkStore.inProcess.washingDrying, ""],
      ["Orders", "In ironing / folding", m.orders.darkStore.inProcess.ironingFolding, ""],
      ["Orders", "In dry cleaning", m.orders.darkStore.inProcess.dryCleaning, ""],
      ["Orders", "Stuck >24 hours", m.orders.darkStore.stuckOver24h.count, ""],
      ["Orders", "Deliveries planned", m.orders.deliveries.planned, ""],
      ["Orders", "Deliveries on time", m.orders.deliveries.deliveredOnTime, `Total done: ${m.orders.deliveries.deliveredTotal}`],
      ["Orders", "Deliveries delayed or failed", m.orders.deliveries.delayedOrFailed, ""],
      ["Orders", "Ready on rack for dispatch", m.orders.deliveries.readyOnRackForDispatch, ""],
      ["Orders", "Individual orders booked today", m.orders.counts.individualBookedToday, "Business orders excluded"],
      ["Orders", "Cancelled today", m.orders.counts.cancelledToday, m.orders.counts.cancelReasonSummary.map((r) => `${r.reason}: ${r.count}`).join("; ")],
      ["Money", "Order value booked today (INR)", m.money.inflow.bookedValueToday, ""],
      ["Money", "PhonePe received today (INR)", m.money.inflow.phonePeToday.amount, `${m.money.inflow.phonePeToday.count} orders`],
      ["Money", "Direct UPI today (INR)", m.money.inflow.directUpiToday.amount, "Auto-integration pending"],
      ["Money", "Zoho Payments today (INR)", m.money.inflow.zohoToday.amount, "Not implemented"],
      ["Money", "Subscriptions today (INR)", m.money.inflow.subscriptionsToday.amount, `${m.money.inflow.subscriptionsToday.count} plans`],
      ["Money", "Andes Pass today (INR)", m.money.inflow.andesPassToday.amount, `${m.money.inflow.andesPassToday.count} passes`],
      ["Money", "Total received today (INR)", m.money.inflow.totalReceivedToday, ""],
      ["Money", "Unpaid deliveries today (INR)", m.money.pendingPayments.unpaidDeliveriesToday.amount, `${m.money.pendingPayments.unpaidDeliveriesToday.count} orders`],
      ["Money", "Rider payouts/cost today (INR)", m.money.expenses.riderPayouts.total, `Paid: ${m.money.expenses.riderPayouts.paidToday}, Accrued: ${m.money.expenses.riderPayouts.accruedToday}`],
      ["Money", "Worker salary/cost today (INR)", m.money.expenses.workerCostToday.total, `Paid: ${m.money.expenses.workerCostToday.paidToday}, Accrued: ${m.money.expenses.workerCostToday.accruedToday}`],
      ["Money", "Detergent/chemical/packaging (INR)", m.money.expenses.detergentChemicalPackaging.amount, "Dedicated logging pending"],
      ["Money", "Small expenses & repairs (INR)", m.money.expenses.smallExpenseAndRepairs.amount, "Dedicated logging pending"],
      ["Money", "Total spent today (INR)", m.money.expenses.totalSpentToday, ""],
      ["Money", "Daily balance (INR)", m.money.balance.netToday, m.money.balance.holidayPolicyNote],
      ["Dark Store", "Garments processed today", m.darkStoreWork.workload.garmentsProcessedToday, ""],
      ["Dark Store", "Weight processed today (kg)", m.darkStoreWork.workload.weightProcessedTodayKg, ""],
      ["Dark Store", "Pending work for tomorrow (orders)", m.darkStoreWork.workload.pendingForTomorrow.ordersCount, `${m.darkStoreWork.workload.pendingForTomorrow.garmentsCount} pcs`],
      ["Dark Store", "Pending dry clean vendor (bags)", m.darkStoreWork.workload.pendingDryCleanVendor.bagsCount, `${m.darkStoreWork.workload.pendingDryCleanVendor.ordersCount} orders`],
      ["Dark Store", "Finished within 48h", m.darkStoreWork.sla48h.finishedWithin48h, ""],
      ["Dark Store", "Crossed 48h (delivered)", m.darkStoreWork.sla48h.crossed48hDelivered, `Open >48h: ${m.darkStoreWork.sla48h.crossed48hOpen}`],
      ["Dark Store", "Rewash / re-iron", m.darkStoreWork.quality.rewashReironToday, `Open: ${m.darkStoreWork.quality.rewashReironOpen}`],
      ["Dark Store", "Missing / mixed / damaged", m.darkStoreWork.quality.missingMixedDamagedToday, `Open: ${m.darkStoreWork.quality.missingMixedDamagedOpen}`],
      ["Riders", "Present today", m.riders.attendance.presentCount, m.riders.attendance.presentRiders.join(", ")],
      ["Riders", "Absent today", m.riders.attendance.absentCount, m.riders.attendance.absentRiders.join(", ")],
      ["Riders", "Unassigned orders", m.riders.attendance.unassignedOrdersCount, ""],
      ["Riders", "Avg rider cost / order (INR)", m.riders.deliveryCost.riderCostPerOrder ?? "N/A", `${m.riders.deliveryCost.totalCompletedLegsToday} completed legs`],
      ["Issues", "Complaints received today", m.customerIssues.totals.receivedToday, ""],
      ["Issues", "Complaints solved today", m.customerIssues.totals.solvedToday, ""],
      ["Issues", "Open at end of day", m.customerIssues.totals.openAtEod, ""],
      ["Issues", "Andes Pass solved within 120m", m.customerIssues.totals.passSla.solvedWithin120m, `Breached: ${m.customerIssues.totals.passSla.breached120m}, Open: ${m.customerIssues.totals.passSla.openPassIssues}`],
      ["Issues", "Refunds & wallet credits today (INR)", m.customerIssues.refundsAndCreditsToday.totalAmount, `${m.customerIssues.refundsAndCreditsToday.count} refunds`],
      ["Issues", "Callbacks needed", m.customerIssues.callbackQueue.length, ""],
    ];
    downloadCsvFile(`andes-daily-checklist-${selectedDate}.csv`, rows);
  };

  // Status tones for the 5-pillar pulse bar
  const tones = {
    orders:
      metrics.orders.darkStore.stuckOver24h.count > 0 || metrics.orders.pickups.delayed > 2
        ? "bad"
        : metrics.orders.pickups.delayed > 0 || metrics.orders.deliveries.delayedOrFailed > 0
          ? "warn"
          : "ok",
    money:
      metrics.money.balance.netToday < 0
        ? "warn"
        : metrics.money.pendingPayments.unpaidDeliveriesToday.count > 3
          ? "warn"
          : "ok",
    darkstore:
      metrics.darkStoreWork.sla48h.crossed48hOpen > 0 || metrics.darkStoreWork.quality.missingMixedDamagedOpen > 0
        ? "bad"
        : metrics.darkStoreWork.sla48h.crossed48hDelivered > 0
          ? "warn"
          : "ok",
    riders:
      metrics.riders.attendance.unassignedOrdersCount > 2
        ? "bad"
        : metrics.riders.attendance.unassignedOrdersCount > 0 || metrics.riders.attendance.absentCount > 0
          ? "warn"
          : "ok",
    issues:
      metrics.customerIssues.totals.passSla.breached120m > 0 || metrics.customerIssues.totals.passSla.openPassIssues > 0
        ? "bad"
        : metrics.customerIssues.totals.openAtEod > 0 || metrics.customerIssues.callbackQueue.length > 0
          ? "warn"
          : "ok",
  };

  const showPillar = (key) => activePillar === "all" || activePillar === key;
  const pageLoading = !isDataLoaded || !isIssuesLoaded;

  const stagePipeline = [
    { label: "Received today", count: metrics.orders.darkStore.receivedToday, color: "#2563eb" },
    { label: "Waiting on racks", count: metrics.orders.darkStore.onRacksWaiting, color: "#64748b" },
    { label: "Washing / drying", count: metrics.orders.darkStore.inProcess.washingDrying, color: "#0284c7" },
    { label: "Ironing / folding", count: metrics.orders.darkStore.inProcess.ironingFolding, color: "#7c3aed" },
    { label: "Dry cleaning", count: metrics.orders.darkStore.inProcess.dryCleaning, color: "#d97706" },
    { label: "Ready for dispatch", count: metrics.orders.deliveries.readyOnRackForDispatch, color: "#059669" },
  ];
  const maxStageCount = Math.max(...stagePipeline.map((s) => s.count), 1);

  const slaTotalDelivered =
    metrics.darkStoreWork.sla48h.finishedWithin48h + metrics.darkStoreWork.sla48h.crossed48hDelivered;
  const slaWidthPct =
    metrics.darkStoreWork.sla48h.slaRatePct !== null ? metrics.darkStoreWork.sla48h.slaRatePct : 0;

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      <AdminSidebar
        activeTab="checklist"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      <main className="ml-0 flex min-h-screen flex-1 flex-col pb-24 lg:ml-[var(--admin-rail-w,212px)] lg:pb-12">
        <AdminPageHeader
          eyebrow="Operations workspace · Admins & Developers"
          title="Daily operations checklist"
          subtitle={`${longIstDate(selectedDate)} · Individual B2C orders, cashflow, dark store SLA, riders, and customer care`}
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            <>
              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                disabled={loadingSecondary}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[#e7f3ec] disabled:opacity-50"
              >
                <FiRefreshCw size={13} className={loadingSecondary ? "animate-spin" : ""} />
                Refresh
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#112d25] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1a4337]"
              >
                <FiDownload size={13} />
                Export CSV
              </button>
            </>
          }
        />

        <div className="space-y-5 px-4 pt-3 lg:px-10">
          {/* Date Controls & Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 shadow-[0_1px_2px_rgba(17,45,37,0.03)]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5">
                <button
                  type="button"
                  aria-label="Previous day"
                  onClick={() => setSelectedDate((d) => shiftIstDay(d, -1))}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                >
                  <FiChevronLeft size={16} />
                </button>
                <div className="flex items-center gap-1.5 px-2">
                  <FiCalendar size={14} className="text-[#16654e]" />
                  <input
                    type="date"
                    value={selectedDate}
                    onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                    className="bg-transparent text-[13px] font-bold text-[var(--text-primary)] outline-none"
                  />
                </div>
                <button
                  type="button"
                  aria-label="Next day"
                  disabled={selectedDate >= todayStr}
                  onClick={() => setSelectedDate((d) => shiftIstDay(d, 1))}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-primary)] hover:bg-[var(--bg-surface)] disabled:opacity-30"
                >
                  <FiChevronRight size={16} />
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDate(todayStr)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                  selectedDate === todayStr
                    ? "bg-[#112d25] text-[#bceb90]"
                    : "border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                }`}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(yesterdayStr)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                  selectedDate === yesterdayStr
                    ? "bg-[#112d25] text-[#bceb90]"
                    : "border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                }`}
              >
                Yesterday
              </button>
              {metrics.isThursdayOff && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-bold text-indigo-800">
                  <FiClock size={12} /> Thursday weekly off
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-medium text-[var(--text-muted)]">
              {sourceWarnings.length > 0 && (
                <span
                  title={`Could not load: ${sourceWarnings.join(", ")}`}
                  className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800"
                >
                  <FiAlertTriangle size={12} />
                  Partial feed ({sourceWarnings.length} unavailable)
                </span>
              )}
              {lastSyncedAt && (
                <span>
                  Updated{" "}
                  {lastSyncedAt.toLocaleTimeString("en-IN", {
                    timeZone: "Asia/Kolkata",
                    hour: "2-digit",
                    minute: "2-digit",
                    hour12: true,
                  })}{" "}
                  IST
                </span>
              )}
            </div>
          </div>

          {/* 5-Pillar Pulse Strip */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
            {[
              {
                key: "orders",
                num: "01",
                title: "Orders",
                value: `${metrics.orders.pickups.completedOnTime}/${metrics.orders.pickups.planned}`,
                sub: `${metrics.orders.darkStore.stuckOver24h.count} stuck >24h · ${metrics.orders.counts.cancelledToday} cancelled`,
              },
              {
                key: "money",
                num: "02",
                title: "Money & Balance",
                value: inr(metrics.money.balance.netToday),
                sub: `${inr(metrics.money.inflow.totalReceivedToday)} in · ${inr(metrics.money.expenses.totalSpentToday)} out`,
              },
              {
                key: "darkstore",
                num: "03",
                title: "Dark Store & SLA",
                value:
                  metrics.darkStoreWork.sla48h.slaRatePct !== null
                    ? `${metrics.darkStoreWork.sla48h.slaRatePct}%`
                    : `${metrics.darkStoreWork.workload.garmentsProcessedToday} pcs`,
                sub: `${kgFmt(metrics.darkStoreWork.workload.weightProcessedTodayKg)} · ${metrics.darkStoreWork.sla48h.crossed48hOpen} open >48h`,
              },
              {
                key: "riders",
                num: "04",
                title: "Riders & Fleet",
                value: `${metrics.riders.attendance.presentCount}/${metrics.riders.attendance.totalActive}`,
                sub: `${metrics.riders.attendance.unassignedOrdersCount} unassigned orders`,
              },
              {
                key: "issues",
                num: "05",
                title: "Issues & Feedback",
                value: `${metrics.customerIssues.totals.openAtEod} open`,
                sub: `${metrics.customerIssues.callbackQueue.length} callbacks · ${inr(metrics.customerIssues.refundsAndCreditsToday.totalAmount)} refunded`,
              },
            ].map((card) => {
              const selected = activePillar === card.key;
              return (
                <button
                  key={card.key}
                  type="button"
                  onClick={() => setActivePillar((p) => (p === card.key ? "all" : card.key))}
                  className={`rounded-2xl border p-3.5 text-left transition active:scale-[0.99] ${
                    selected
                      ? "border-[#112d25] bg-[#112d25] text-white shadow-md"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[#9eb9ae]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[10px] font-extrabold uppercase tracking-[0.12em] ${
                        selected ? "text-[#bceb90]" : "text-[var(--text-muted)]"
                      }`}
                    >
                      {card.num} · {card.title}
                    </span>
                    <StatusDot tone={tones[card.key]} />
                  </div>
                  <p className="mt-2 text-[22px] font-extrabold leading-none tracking-tight tabular-nums">
                    {card.value}
                  </p>
                  <p className={`mt-1.5 truncate text-[11px] ${selected ? "text-white/75" : "text-[var(--text-muted)]"}`}>
                    {card.sub}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Sticky Filter Strip */}
          <div className="sticky top-[57px] z-20 -mx-4 flex items-center gap-1.5 overflow-x-auto bg-[var(--bg-canvas)]/95 px-4 py-2 backdrop-blur-sm lg:static lg:mx-0 lg:bg-transparent lg:px-0 lg:py-0">
            {PILLAR_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setActivePillar(t.key)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-[12px] font-bold transition ${
                  activePillar === t.key
                    ? "bg-[#16654e] text-white"
                    : "border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[#e7f3ec]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {pageLoading ? (
            <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-10 text-center text-sm font-semibold text-[var(--text-muted)]">
              Syncing live orders, dark store bags, payroll, and complaints...
            </div>
          ) : (
            <div className="space-y-5">
              {/* ── PILLAR 01: ORDERS ── */}
              {showPillar("orders") && (
                <PillarShell
                  index={1}
                  id="pillar-orders"
                  title="Orders"
                  subtitle="Individual customer orders only. Business / B2B plan orders are excluded."
                  statusTone={tones.orders}
                  badge={
                    <button
                      type="button"
                      onClick={() =>
                        openDrilldown(
                          `Booked on ${formatDayShort(selectedDate)}`,
                          "Individual B2C orders created on this date (click to open Order Editor)",
                          metrics.orders.counts.bookedItems
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11px] font-bold text-[#16654e] transition hover:bg-[#e1efe7]"
                    >
                      {metrics.orders.counts.individualBookedToday} booked on {formatDayShort(selectedDate)}
                      <FiChevronRight size={12} />
                    </button>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <MiniStat
                      label="Pickups done"
                      value={metrics.orders.pickups.completedTotal}
                      sub={`${metrics.orders.pickups.completedOnTime} / ${metrics.orders.pickups.planned} on time`}
                      tone={metrics.orders.pickups.delayed > 0 ? "warn" : "good"}
                      onClick={() =>
                        openDrilldown(
                          `Pickups on ${formatDayShort(selectedDate)}`,
                          `${metrics.orders.pickups.completedTotal} completed · ${metrics.orders.pickups.planned} planned`,
                          metrics.orders.pickups.completedItems?.length
                            ? metrics.orders.pickups.completedItems
                            : metrics.orders.pickups.plannedItems
                        )
                      }
                    />
                    <MiniStat
                      label="Pickups delayed"
                      value={metrics.orders.pickups.delayed}
                      sub={`${metrics.orders.pickups.missedOrRescheduled} missed / rescheduled`}
                      tone={metrics.orders.pickups.delayed > 0 ? "bad" : "default"}
                      onClick={() =>
                        openDrilldown(
                          "Pickups delayed",
                          "Overdue or late pickups for this date",
                          metrics.orders.pickups.delayedItems
                        )
                      }
                    />
                    <MiniStat
                      label="Total Delivered"
                      value={metrics.orders.deliveries.deliveredTotal}
                      sub={`${metrics.orders.deliveries.deliveredOnTime} on time · ${metrics.orders.deliveries.planned} planned${metrics.orders.deliveries.manualCleanupsCount > 0 ? ` · ${metrics.orders.deliveries.manualCleanupsCount} old cleanups` : ""}`}
                      tone={metrics.orders.deliveries.deliveredTotal > 0 ? "good" : "default"}
                      onClick={() =>
                        openDrilldown(
                          `Total Delivered (${formatDayShort(selectedDate)})`,
                          `${metrics.orders.deliveries.deliveredTotal} actual deliveries (${metrics.orders.deliveries.deliveredOnTime} on time)${metrics.orders.deliveries.manualCleanupsCount > 0 ? ` · ${metrics.orders.deliveries.manualCleanupsCount} historical cleanups excluded` : ""}`,
                          metrics.orders.deliveries.deliveredItems
                        )
                      }
                    />
                    <MiniStat
                      label="Deliveries delayed"
                      value={metrics.orders.deliveries.delayedOrFailed}
                      sub={`${metrics.orders.deliveries.readyOnRackForDispatch} ready on rack`}
                      tone={metrics.orders.deliveries.delayedOrFailed > 0 ? "warn" : "default"}
                      onClick={() =>
                        openDrilldown(
                          "Deliveries delayed / failed",
                          "Late deliveries, overdue delivery legs, or failed attempts",
                          metrics.orders.deliveries.delayedItems
                        )
                      }
                    />
                    <MiniStat
                      label="Cancelled orders"
                      value={metrics.orders.counts.cancelledToday}
                      sub={`Stuck >24h: ${metrics.orders.darkStore.stuckOver24h.count}`}
                      tone={metrics.orders.counts.cancelledToday > 0 ? "warn" : "default"}
                      onClick={() =>
                        openDrilldown(
                          `Cancelled on ${formatDayShort(selectedDate)}`,
                          "Orders cancelled on this date with recorded reason",
                          metrics.orders.counts.cancelledOrders.map((c) => ({
                            ...c,
                            status: "Cancelled",
                            note: c.reason,
                            isOrder: true,
                          }))
                        )
                      }
                    />
                  </div>

                  <div className="mt-5 grid gap-5 lg:grid-cols-[1.15fr_1fr]">
                    {/* Dark Store Live Stage Pipeline */}
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-[13.5px] font-extrabold text-[var(--text-primary)]">
                          Dark store racks &amp; live stage flow
                        </h3>
                        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                          {metrics.orders.darkStore.inProcess.total} in process
                        </span>
                      </div>
                      <div className="space-y-2.5">
                        {stagePipeline.map((stage) => (
                          <div key={stage.label} className="grid grid-cols-[128px_1fr_32px] items-center gap-2.5">
                            <span className="truncate text-[12px] font-semibold text-[var(--text-secondary)]">{stage.label}</span>
                            <div className="h-2.5 overflow-hidden rounded-full bg-[#e6eeea]">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${stage.count > 0 ? Math.max(6, Math.round((stage.count / maxStageCount) * 100)) : 0}%`,
                                  backgroundColor: stage.color,
                                }}
                              />
                            </div>
                            <span className="text-right text-[12.5px] font-extrabold text-[var(--text-primary)] tabular-nums">
                              {stage.count}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e6eeea] pt-3">
                        <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                          Stuck more than 24 hours:{" "}
                          <b className={metrics.orders.darkStore.stuckOver24h.count > 0 ? "text-rose-700" : "text-emerald-700"}>
                            {metrics.orders.darkStore.stuckOver24h.count}
                          </b>
                        </span>
                        {metrics.orders.darkStore.stuckOver24h.count > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowStuckList((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[#16654e] hover:underline"
                          >
                            {showStuckList ? "Hide stuck orders" : "Inspect stuck orders"}
                            {showStuckList ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                          </button>
                        )}
                      </div>
                      {showStuckList && metrics.orders.darkStore.stuckOver24h.items.length > 0 && (
                        <div className="mt-3 max-h-56 space-y-1.5 overflow-y-auto pr-1">
                          {metrics.orders.darkStore.stuckOver24h.items.map((item) => (
                            <button
                              type="button"
                              key={`${item.orderId}_${item.bagCode}`}
                              onClick={() => openOrderEditor(item.orderId)}
                              className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50/70 px-3 py-2 text-left text-[12px] transition hover:bg-rose-100/70"
                            >
                              <div>
                                <span className="font-extrabold text-[var(--text-primary)]">#{item.orderNumber}</span>{" "}
                                <span className="text-[var(--text-secondary)]">{item.customerName}</span>
                                <span className="ml-2 text-[11px] font-semibold text-[var(--text-muted)]">
                                  Bag {item.bagCode} · Slot {item.slotId}
                                </span>
                              </div>
                              <span className="rounded-full bg-rose-600 px-2 py-0.5 text-[10.5px] font-bold text-white tabular-nums">
                                {item.dwellLabel}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* 7-Day Orders Chart */}
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-3 text-[13.5px] font-extrabold text-[var(--text-primary)]">
                        7-day pickups, deliveries &amp; cancellations
                      </h3>
                      <div className="h-[230px] w-full min-w-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={metrics.orders.trend7d} margin={{ top: 6, right: 8, left: -20, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dfe8e2" />
                            <XAxis dataKey="label" tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} />
                            <Tooltip content={<ChartTooltip />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="pickupsDone" name="Pickups done" fill={EMERALD} radius={[4, 4, 0, 0]} />
                            <Bar dataKey="deliveriesDone" name="Deliveries done" fill="#2563eb" radius={[4, 4, 0, 0]} />
                            <Bar dataKey="cancelled" name="Cancelled" fill={ROSE} radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>

                  {/* Cancelled Orders & Reasons */}
                  <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-[13.5px] font-extrabold text-[var(--text-primary)]">
                          Cancelled orders &amp; reasons ({metrics.orders.counts.cancelledToday})
                        </h3>
                        {metrics.orders.counts.cancelReasonSummary.slice(0, 4).map((rs) => (
                          <span
                            key={rs.reason}
                            className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-secondary)]"
                          >
                            {rs.reason}: {rs.count}
                          </span>
                        ))}
                      </div>
                      {metrics.orders.counts.cancelledOrders.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowCancelledList((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11.5px] font-bold text-[#16654e] hover:underline"
                        >
                          {showCancelledList ? "Hide list" : "Show list"}
                          {showCancelledList ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                        </button>
                      )}
                    </div>
                    {metrics.orders.counts.cancelledOrders.length === 0 ? (
                      <p className="mt-2 text-[12.5px] text-[var(--text-muted)]">No cancellations recorded on this day.</p>
                    ) : (
                      showCancelledList && (
                        <div className="mt-3 overflow-x-auto">
                          <table className="w-full min-w-[480px] text-left text-[12.5px]">
                            <thead>
                              <tr className="border-b border-[var(--border-hairline)] text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
                                <th className="py-2 pr-3 font-bold">Order</th>
                                <th className="py-2 pr-3 font-bold">Customer</th>
                                <th className="py-2 pr-3 font-bold">Reason</th>
                                <th className="py-2 text-right font-bold">Value</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#eaf0ec]">
                              {metrics.orders.counts.cancelledOrders.map((co) => (
                                <tr
                                  key={co.id}
                                  onClick={() => openOrderEditor(co.id)}
                                  className="cursor-pointer transition hover:bg-[#eff6f2]"
                                >
                                  <td className="py-2 pr-3 font-bold text-[#16654e] underline-offset-2 hover:underline">#{co.orderNumber}</td>
                                  <td className="py-2 pr-3 text-[var(--text-secondary)]">{co.customerName}</td>
                                  <td className="py-2 pr-3 text-[var(--text-muted)]">{co.reason}</td>
                                  <td className="py-2 text-right font-bold tabular-nums text-[var(--text-primary)]">
                                    {inr(co.amount)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )
                    )}
                  </div>
                </PillarShell>
              )}

              {/* ── PILLAR 02: MONEY & DAILY EXPENSE ── */}
              {showPillar("money") && (
                <PillarShell
                  index={2}
                  id="pillar-money"
                  title="Money & daily expense"
                  subtitle="Inflow by payment channel, unpaid deliveries, daily expenses, payroll accrual, and net balance."
                  statusTone={tones.money}
                  badge={
                    <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11px] font-bold text-[var(--text-primary)] tabular-nums">
                      Booked value: {inr(metrics.money.inflow.bookedValueToday)}
                    </span>
                  }
                >
                  {/* Deep Forest Daily Balance Hero */}
                  <div className="mb-5 grid gap-3 rounded-2xl bg-[#112d25] p-5 text-white sm:grid-cols-3">
                    <div>
                      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#bceb90]">
                        Money received today
                      </p>
                      <p className="mt-1.5 text-[28px] font-extrabold leading-none tracking-tight tabular-nums">
                        {inr(metrics.money.inflow.totalReceivedToday)}
                      </p>
                      <p className="mt-1.5 text-[11.5px] text-white/70">
                        Paid orders + Subscriptions + Andes Pass
                      </p>
                    </div>
                    <div className="border-t border-white/10 pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
                      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-amber-300">
                        Spent &amp; daily payroll
                      </p>
                      <p className="mt-1.5 text-[28px] font-extrabold leading-none tracking-tight tabular-nums">
                        {inr(metrics.money.expenses.totalSpentToday)}
                      </p>
                      <p className="mt-1.5 text-[11.5px] text-white/70">
                        Daily wage accrual (riders + workers) + logged expenses
                      </p>
                    </div>
                    <div className="border-t border-white/10 pt-3 sm:border-l sm:border-t-0 sm:pl-5 sm:pt-0">
                      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-white/75">
                        Daily net balance
                      </p>
                      <p
                        className={`mt-1.5 text-[28px] font-extrabold leading-none tracking-tight tabular-nums ${
                          metrics.money.balance.netToday >= 0 ? "text-[#bceb90]" : "text-rose-300"
                        }`}
                      >
                        {metrics.money.balance.netToday >= 0 ? "+" : ""}
                        {inr(metrics.money.balance.netToday)}
                      </p>
                      <p className="mt-1.5 text-[11.5px] text-white/70">
                        {metrics.money.balance.isThursdayOff
                          ? "Thursday off day (lower accrual)"
                          : "Received minus spent today"}
                      </p>
                    </div>
                  </div>

                  {/* Inflow & Expense Split Ledgers */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-2 text-[13.5px] font-extrabold text-[var(--text-primary)]">Money received breakdown</h3>
                      <LedgerRow
                        label="Order value booked today"
                        value={inr(metrics.money.inflow.bookedValueToday)}
                        sub="Total booked orders (reference, not cash received yet)"
                        valueTone="muted"
                        onClick={() =>
                          openDrilldown(
                            `Booked value (${formatDayShort(selectedDate)})`,
                            "Reference total of all individual orders placed on this date",
                            metrics.money.inflow.bookedItems
                          )
                        }
                      />
                      <LedgerRow
                        label="PhonePe payment gateway"
                        value={inr(metrics.money.inflow.phonePeToday.amount)}
                        sub={`${metrics.money.inflow.phonePeToday.count} verified PhonePe payment${metrics.money.inflow.phonePeToday.count === 1 ? "" : "s"}`}
                        onClick={() =>
                          openDrilldown(
                            `PhonePe Gateway (${formatDayShort(selectedDate)})`,
                            "Settled on this IST date via PhonePe payment gateway timestamp",
                            metrics.money.inflow.phonePeToday.items
                          )
                        }
                      />
                      <LedgerRow
                        label="Direct UPI / doorstep online"
                        badge={<PendingTag label="Auto-feed soon" />}
                        value={inr(metrics.money.inflow.directUpiToday.amount)}
                        sub={`${metrics.money.inflow.directUpiToday.count} rider QR / pay-online-on-delivery collections`}
                        onClick={() =>
                          openDrilldown(
                            `Direct UPI / Doorstep Online (${formatDayShort(selectedDate)})`,
                            "UPI, QR, and Pay-online-on-delivery collections (not PhonePe gateway)",
                            metrics.money.inflow.directUpiToday.items
                          )
                        }
                      />
                      {metrics.money.inflow.otherOnlineToday?.amount > 0 && (
                        <LedgerRow
                          label="Other online / manual"
                          value={inr(metrics.money.inflow.otherOnlineToday.amount)}
                          sub={`${metrics.money.inflow.otherOnlineToday.count} untagged online payment${metrics.money.inflow.otherOnlineToday.count === 1 ? "" : "s"}`}
                          onClick={() =>
                            openDrilldown(
                              `Other Online / Manual (${formatDayShort(selectedDate)})`,
                              "Paid orders without a specific gateway tag",
                              metrics.money.inflow.otherOnlineToday.items
                            )
                          }
                        />
                      )}
                      <LedgerRow
                        label="Zoho Payments"
                        badge={<PendingTag label="Not implemented" />}
                        value={metrics.money.inflow.zohoToday.amount > 0 ? inr(metrics.money.inflow.zohoToday.amount) : "Pending"}
                        sub="Gateway integration planned"
                        valueTone={metrics.money.inflow.zohoToday.amount > 0 ? "default" : "muted"}
                      />
                      <LedgerRow
                        label="Cash collected & wallet applied"
                        value={inr(metrics.money.inflow.walletAndCashToday.cashAmount)}
                        sub={`${metrics.money.inflow.walletAndCashToday.cashCount} cash · ${inr(metrics.money.inflow.walletAndCashToday.walletAmount)} wallet balance used`}
                        onClick={() =>
                          openDrilldown(
                            `Cash & Wallet (${formatDayShort(selectedDate)})`,
                            "Cash collections and wallet-only orders on this date",
                            metrics.money.inflow.walletAndCashToday.items
                          )
                        }
                      />
                      <LedgerRow
                        label="Subscriptions"
                        value={inr(metrics.money.inflow.subscriptionsToday.amount)}
                        sub={`${metrics.money.inflow.subscriptionsToday.count} new today · ${metrics.money.inflow.subscriptionsToday.activeTotal} active`}
                        onClick={() =>
                          openDrilldown(
                            `Subscriptions (${formatDayShort(selectedDate)})`,
                            "Subscription activations recorded on this date",
                            metrics.money.inflow.subscriptionsToday.items
                          )
                        }
                      />
                      <LedgerRow
                        label="Andes Pass"
                        value={inr(metrics.money.inflow.andesPassToday.amount)}
                        sub={`${metrics.money.inflow.andesPassToday.count} new today · ${metrics.money.inflow.andesPassToday.activeTotal} active`}
                        onClick={() =>
                          openDrilldown(
                            `Andes Pass (${formatDayShort(selectedDate)})`,
                            "Pass purchases recorded on this date",
                            metrics.money.inflow.andesPassToday.items
                          )
                        }
                      />
                      <LedgerRow
                        label="Total received today"
                        value={inr(metrics.money.inflow.totalReceivedToday)}
                        valueTone="good"
                        strong
                      />
                    </div>

                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-2 text-[13.5px] font-extrabold text-[var(--text-primary)]">Daily expense &amp; team cost</h3>
                      <LedgerRow
                        label="Rider daily wage cost"
                        value={inr(metrics.money.expenses.riderPayouts.total)}
                        sub={`Daily wage accrual: ${inr(metrics.money.expenses.riderPayouts.accruedToday)} · Cash paid ref: ${inr(metrics.money.expenses.riderPayouts.paidToday)}`}
                      />
                      <LedgerRow
                        label="Store worker daily wage cost"
                        value={inr(metrics.money.expenses.workerCostToday.total)}
                        sub={`Daily wage accrual: ${inr(metrics.money.expenses.workerCostToday.accruedToday)} (${metrics.money.expenses.workerCostToday.presentCount}/${metrics.money.expenses.workerCostToday.activeCount} worked) · Cash paid ref: ${inr(metrics.money.expenses.workerCostToday.paidToday)}`}
                      />
                      <LedgerRow
                        label="Detergent, chemical & packaging"
                        badge={<PendingTag label="Logging soon" />}
                        value={inr(metrics.money.expenses.detergentChemicalPackaging.amount)}
                        sub={`${metrics.money.expenses.detergentChemicalPackaging.count} entries in Expenses`}
                      />
                      <LedgerRow
                        label="Daily small expense & repairs"
                        badge={<PendingTag label="Logging soon" />}
                        value={inr(metrics.money.expenses.smallExpenseAndRepairs.amount)}
                        sub={`${metrics.money.expenses.smallExpenseAndRepairs.count} entries in Expenses`}
                      />
                      {metrics.money.expenses.otherLoggedExpenses.amount > 0 && (
                        <LedgerRow
                          label="Other logged expenses"
                          value={inr(metrics.money.expenses.otherLoggedExpenses.amount)}
                          sub={`${metrics.money.expenses.otherLoggedExpenses.count} entries`}
                        />
                      )}
                      <LedgerRow
                        label="Total spent today"
                        value={inr(metrics.money.expenses.totalSpentToday)}
                        valueTone="bad"
                        strong
                      />
                      <div className="mt-3 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2.5 text-[12px] text-indigo-950">
                        <strong className="font-bold">Holiday rule:</strong> {metrics.money.balance.holidayPolicyNote}.
                        {metrics.money.balance.isThursdayOff && (
                          <span className="ml-1 font-semibold">
                            Today: {metrics.money.expenses.workerCostToday.thursdayOffCount} off,{" "}
                            {metrics.money.expenses.workerCostToday.thursdayWorkedCount} worked overtime.
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 7-Day Cashflow Chart + Unpaid Deliveries */}
                  <div className="mt-5 grid gap-4 lg:grid-cols-[1.2fr_1fr]">
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-3 text-[13.5px] font-extrabold text-[var(--text-primary)]">
                        7-day received vs spent (INR)
                      </h3>
                      <div className="h-[230px] w-full min-w-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={metrics.money.trend7d} margin={{ top: 6, right: 8, left: -6, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dfe8e2" />
                            <XAxis dataKey="label" tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} />
                            <Tooltip content={<ChartTooltip formatter={(v) => inr(v)} />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="received" name="Received" fill={EMERALD} radius={[4, 4, 0, 0]} />
                            <Bar dataKey="spent" name="Spent + Payroll" fill={AMBER} radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[13.5px] font-extrabold text-[var(--text-primary)]">Unpaid customer deliveries</h3>
                        <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 tabular-nums">
                          {metrics.money.pendingPayments.unpaidDeliveriesOpen.count} open (30d)
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2.5">
                        <MiniStat
                          label="Unpaid today"
                          value={inr(metrics.money.pendingPayments.unpaidDeliveriesToday.amount)}
                          sub={`${metrics.money.pendingPayments.unpaidDeliveriesToday.count} deliveries`}
                          tone={metrics.money.pendingPayments.unpaidDeliveriesToday.count > 0 ? "warn" : "good"}
                          onClick={() =>
                            openDrilldown(
                              `Unpaid Deliveries (${formatDayShort(selectedDate)})`,
                              "Orders delivered or ready on this date with pending payment",
                              metrics.money.pendingPayments.unpaidDeliveriesToday.items
                            )
                          }
                        />
                        <MiniStat
                          label="Open 30-day due"
                          value={inr(metrics.money.pendingPayments.unpaidDeliveriesOpen.amount)}
                          sub={`${metrics.money.pendingPayments.unpaidDeliveriesOpen.count} delivered unpaid`}
                          tone={metrics.money.pendingPayments.unpaidDeliveriesOpen.count > 0 ? "warn" : "good"}
                          onClick={() =>
                            openDrilldown(
                              "Open 30-day Unpaid Deliveries",
                              "Delivered orders in the last 30 days still awaiting payment",
                              metrics.money.pendingPayments.unpaidDeliveriesOpen.items
                            )
                          }
                        />
                      </div>
                      <p className="mt-3 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                        Target flow: collect payment via auto-filled UPI QR before releasing the delivery OTP so unpaid handovers drop to zero.
                      </p>
                      {metrics.money.pendingPayments.unpaidDeliveriesOpen.items.length > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowUnpaidList((v) => !v)}
                            className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-bold text-[#16654e] hover:underline"
                          >
                            {showUnpaidList ? "Hide unpaid orders" : "View unpaid orders"}
                            {showUnpaidList ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                          </button>
                          {showUnpaidList && (
                            <div className="mt-2 max-h-44 space-y-1.5 overflow-y-auto pr-1">
                              {metrics.money.pendingPayments.unpaidDeliveriesOpen.items.map((u) => (
                                <button
                                  type="button"
                                  key={u.id}
                                  onClick={() => openOrderEditor(u.id)}
                                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-left text-[12px] transition hover:border-[#16654e] hover:bg-[#eff6f2]"
                                >
                                  <div className="min-w-0 truncate">
                                    <span className="font-bold text-[#16654e]">#{u.orderNumber}</span>{" "}
                                    <span className="text-[var(--text-secondary)]">{u.customerName}</span>
                                    <span className="ml-1.5 text-[10.5px] text-[var(--text-muted)]">{u.deliveredDay}</span>
                                  </div>
                                  <span className="shrink-0 font-extrabold text-amber-700 tabular-nums">
                                    {inr(u.amount)}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </PillarShell>
              )}

              {/* ── PILLAR 03: DARK STORE WORK & QUALITY ── */}
              {showPillar("darkstore") && (
                <PillarShell
                  index={3}
                  id="pillar-darkstore"
                  title="Dark store work & quality"
                  subtitle="Daily throughput, pending rollover work, dry-clean vendor queue, 48-hour SLA, and garment quality."
                  statusTone={tones.darkstore}
                  badge={
                    <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11px] font-bold text-[var(--text-primary)]">
                      {metrics.darkStoreWork.workload.bagsHandledToday} bags scanned today
                    </span>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <MiniStat
                      label="Garments processed"
                      value={metrics.darkStoreWork.workload.garmentsProcessedToday}
                      sub="Pieces finished / delivered today"
                    />
                    <MiniStat
                      label="Weight processed"
                      value={kgFmt(metrics.darkStoreWork.workload.weightProcessedTodayKg)}
                      sub="Total kilos handled today"
                    />
                    <MiniStat
                      label="Pending for tomorrow"
                      value={`${metrics.darkStoreWork.workload.pendingForTomorrow.ordersCount} orders`}
                      sub={`${metrics.darkStoreWork.workload.pendingForTomorrow.bagsCount} bags · ${metrics.darkStoreWork.workload.pendingForTomorrow.garmentsCount} pcs (${kgFmt(metrics.darkStoreWork.workload.pendingForTomorrow.weightKg)})`}
                      tone={metrics.darkStoreWork.workload.pendingForTomorrow.ordersCount > 15 ? "warn" : "default"}
                    />
                    <MiniStat
                      label="Dry clean vendor queue"
                      value={`${metrics.darkStoreWork.workload.pendingDryCleanVendor.bagsCount} bags`}
                      sub={`${metrics.darkStoreWork.workload.pendingDryCleanVendor.ordersCount} orders · ${metrics.darkStoreWork.workload.pendingDryCleanVendor.garmentsCount} pcs`}
                    />
                  </div>

                  {/* 48h SLA Attainment + Lane Breakdown Chart */}
                  <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1.2fr]">
                    <div className="space-y-4">
                      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-[13.5px] font-extrabold text-[var(--text-primary)]">48-hour delivery time</h3>
                          <span className="text-[18px] font-extrabold tabular-nums text-[#16654e]">
                            {metrics.darkStoreWork.sla48h.slaRatePct !== null
                              ? `${metrics.darkStoreWork.sla48h.slaRatePct}%`
                              : "—"}
                          </span>
                        </div>
                        <div className="mt-3 h-3 overflow-hidden rounded-full bg-[#e6eeea]">
                          <div
                            className="h-full rounded-full bg-[#16654e] transition-all duration-500"
                            style={{ width: `${slaTotalDelivered > 0 ? slaWidthPct : 0}%` }}
                          />
                        </div>
                        <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              openDrilldown(
                                "Delivered within 48h",
                                `Orders completed within target SLA on ${formatDayShort(selectedDate)}`,
                                metrics.darkStoreWork.sla48h.within48hItems
                              )
                            }
                            className="rounded-lg bg-emerald-50 p-2 transition hover:ring-1 hover:ring-emerald-400"
                          >
                            <p className="text-[18px] font-extrabold text-emerald-700 tabular-nums">
                              {metrics.darkStoreWork.sla48h.finishedWithin48h}
                            </p>
                            <p className="text-[10.5px] font-semibold text-emerald-900">Within 48h</p>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openDrilldown(
                                "Late delivered (>48h)",
                                `Orders completed past SLA on ${formatDayShort(selectedDate)}`,
                                metrics.darkStoreWork.sla48h.crossed48hDeliveredItems
                              )
                            }
                            className="rounded-lg bg-amber-50 p-2 transition hover:ring-1 hover:ring-amber-400"
                          >
                            <p className="text-[18px] font-extrabold text-amber-700 tabular-nums">
                              {metrics.darkStoreWork.sla48h.crossed48hDelivered}
                            </p>
                            <p className="text-[10.5px] font-semibold text-amber-900">Late delivered</p>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openDrilldown(
                                "Open >48h",
                                "Active orders currently past their 48h / 24h SLA",
                                metrics.darkStoreWork.sla48h.crossed48hOpenItems
                              )
                            }
                            className="rounded-lg bg-rose-50 p-2 transition hover:ring-1 hover:ring-rose-400"
                          >
                            <p className="text-[18px] font-extrabold text-rose-700 tabular-nums">
                              {metrics.darkStoreWork.sla48h.crossed48hOpen}
                            </p>
                            <p className="text-[10.5px] font-semibold text-rose-900">Open &gt;48h</p>
                          </button>
                        </div>
                      </div>

                      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                        <h3 className="mb-3 text-[13.5px] font-extrabold text-[var(--text-primary)]">Quality check</h3>
                        <div className="grid grid-cols-2 gap-2.5">
                          <MiniStat
                            label="Rewash / re-iron"
                            value={metrics.darkStoreWork.quality.rewashReironToday}
                            sub={`${metrics.darkStoreWork.quality.rewashReironOpen} open now`}
                            tone={metrics.darkStoreWork.quality.rewashReironOpen > 0 ? "warn" : "good"}
                          />
                          <MiniStat
                            label="Missing / mixed / damaged"
                            value={metrics.darkStoreWork.quality.missingMixedDamagedToday}
                            sub={`${metrics.darkStoreWork.quality.missingMixedDamagedOpen} open now`}
                            tone={metrics.darkStoreWork.quality.missingMixedDamagedOpen > 0 ? "bad" : "good"}
                          />
                        </div>
                        {metrics.darkStoreWork.quality.incidents.length > 0 && (
                          <div className="mt-3 max-h-36 space-y-1.5 overflow-y-auto pr-1">
                            {metrics.darkStoreWork.quality.incidents.map((inc) => (
                              <div
                                key={inc.id}
                                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[11.5px]"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-bold text-[var(--text-primary)]">{inc.type}</span>
                                  <span
                                    className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                      inc.resolved
                                        ? "bg-emerald-50 text-emerald-700"
                                        : "bg-rose-50 text-rose-700"
                                    }`}
                                  >
                                    {inc.resolved ? "Resolved" : "Open"}
                                  </span>
                                </div>
                                <p className="mt-0.5 line-clamp-2 text-[var(--text-muted)]">
                                  {inc.customerName}: {inc.description || inc.orderRef}
                                </p>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-3 text-[13.5px] font-extrabold text-[var(--text-primary)]">
                        Workload by service lane
                      </h3>
                      <div className="h-[270px] w-full min-w-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={metrics.darkStoreWork.sla48h.laneBreakdown}
                            margin={{ top: 6, right: 8, left: -20, bottom: 0 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dfe8e2" />
                            <XAxis dataKey="label" tick={{ fontSize: 10.5, fill: SLATE }} axisLine={false} tickLine={false} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} />
                            <Tooltip content={<ChartTooltip />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="processedToday" name="Processed today" fill={EMERALD} radius={[4, 4, 0, 0]} />
                            <Bar dataKey="active" name="Active in store" fill="#64748b" radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  </div>
                </PillarShell>
              )}

              {/* ── PILLAR 04: RIDERS & DELIVERY TEAM ── */}
              {showPillar("riders") && (
                <PillarShell
                  index={4}
                  id="pillar-riders"
                  title="Riders & delivery team"
                  subtitle="Attendance, unassigned orders, per-rider completions, late slots, and average delivery cost per order."
                  statusTone={tones.riders}
                  badge={
                    <Link
                      to="/admin/riders"
                      className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11px] font-bold text-[#16654e] hover:bg-[#e1efe7]"
                    >
                      <FiTruck size={12} /> Open Riders
                    </Link>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <MiniStat
                      label="Riders present"
                      value={`${metrics.riders.attendance.presentCount} / ${metrics.riders.attendance.totalActive}`}
                      sub={`${metrics.riders.attendance.absentCount} absent today`}
                      tone={metrics.riders.attendance.presentCount > 0 ? "good" : "warn"}
                    />
                    <MiniStat
                      label="Unassigned orders"
                      value={metrics.riders.attendance.unassignedOrdersCount}
                      sub="Active legs waiting for a rider"
                      tone={metrics.riders.attendance.unassignedOrdersCount > 0 ? "bad" : "good"}
                      onClick={() =>
                        openDrilldown(
                          "Unassigned active orders",
                          "Orders waiting for pickup or delivery rider assignment",
                          metrics.riders.attendance.unassignedOrders
                        )
                      }
                    />
                    <MiniStat
                      label="Completed stops"
                      value={metrics.riders.deliveryCost.totalCompletedLegsToday}
                      sub="Pickups + deliveries completed"
                    />
                    <MiniStat
                      label="Rider cost / order"
                      value={
                        metrics.riders.deliveryCost.riderCostPerOrder !== null
                          ? inrExact(metrics.riders.deliveryCost.riderCostPerOrder)
                          : "—"
                      }
                      sub={
                        metrics.riders.deliveryCost.riderDailyWageTotal > 0
                          ? `Pool: ${inr(metrics.riders.deliveryCost.riderDailyWageTotal)}/day`
                          : "No rider wage data today"
                      }
                    />
                  </div>

                  {/* Present / Absent Chips */}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                      <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-emerald-900">
                        Present ({metrics.riders.attendance.presentCount})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {metrics.riders.attendance.presentRiders.length === 0 ? (
                          <span className="text-[12px] text-[var(--text-muted)]">No rider check-ins yet.</span>
                        ) : (
                          metrics.riders.attendance.presentRiders.map((name) => (
                            <span
                              key={name}
                              className="rounded-full border border-emerald-200 bg-white px-2.5 py-0.5 text-[11.5px] font-semibold text-emerald-900"
                            >
                              {name}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
                      <p className="mb-2 text-[11px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                        Absent / No shift ({metrics.riders.attendance.absentCount})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {metrics.riders.attendance.absentRiders.length === 0 ? (
                          <span className="text-[12px] font-semibold text-emerald-700">Full team active.</span>
                        ) : (
                          metrics.riders.attendance.absentRiders.map((name) => (
                            <span
                              key={name}
                              className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold text-[var(--text-muted)]"
                            >
                              {name}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Unassigned Orders Expandable */}
                  {metrics.riders.attendance.unassignedOrdersCount > 0 && (
                    <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50/50 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12.5px] font-extrabold text-rose-900">
                          {metrics.riders.attendance.unassignedOrdersCount} active order
                          {metrics.riders.attendance.unassignedOrdersCount === 1 ? "" : "s"} not assigned to a rider
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowUnassignedList((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11.5px] font-bold text-rose-700 hover:underline"
                        >
                          {showUnassignedList ? "Hide" : "Show orders"}
                          {showUnassignedList ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                        </button>
                      </div>
                      {showUnassignedList && (
                        <div className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
                          {metrics.riders.attendance.unassignedOrders.map((u) => (
                            <button
                              type="button"
                              key={u.id}
                              onClick={() => openOrderEditor(u.id)}
                              className="flex w-full items-center justify-between gap-2 rounded-lg border border-rose-200 bg-white px-3 py-2 text-left text-[12px] transition hover:bg-rose-50"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-bold text-[#16654e]">#{u.orderNumber}</span>{" "}
                                <span className="text-[var(--text-secondary)]">{u.customerName}</span>
                              </div>
                              <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold uppercase text-rose-800">
                                {u.leg}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Per-Rider BarChart + EV Cost Meter */}
                  <div className="mt-5 grid gap-4 lg:grid-cols-[1.35fr_0.9fr]">
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-3 text-[13.5px] font-extrabold text-[var(--text-primary)]">
                        Daily work per rider
                      </h3>
                      {metrics.riders.perRider.length === 0 ? (
                        <p className="py-10 text-center text-[13px] text-[var(--text-muted)]">No rider records loaded.</p>
                      ) : (
                        <div className="h-[230px] w-full min-w-0">
                          <ResponsiveContainer width="100%" height="100%">
                            <BarChart
                              data={metrics.riders.perRider.slice(0, 10)}
                              margin={{ top: 6, right: 8, left: -20, bottom: 0 }}
                            >
                              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#dfe8e2" />
                              <XAxis dataKey="name" tick={{ fontSize: 10.5, fill: SLATE }} axisLine={false} tickLine={false} />
                              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} />
                              <Tooltip content={<ChartTooltip />} />
                              <Legend wrapperStyle={{ fontSize: 11 }} />
                              <Bar dataKey="pickupsDone" name="Pickups" fill={EMERALD} radius={[4, 4, 0, 0]} />
                              <Bar dataKey="deliveriesDone" name="Deliveries" fill="#2563eb" radius={[4, 4, 0, 0]} />
                              <Bar dataKey="lateOrMissedSlots" name="Late / missed" fill={ROSE} radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>

                    {/* EV Power Meter / Cost per Order */}
                    <div className="flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[#112d25] p-4 text-white">
                      <div>
                        <div className="flex items-center gap-2 text-[#bceb90]">
                          <FiZap size={16} />
                          <span className="text-[11px] font-extrabold uppercase tracking-[0.12em]">
                            EV power meter
                          </span>
                        </div>
                        <p className="mt-2 text-[12.5px] text-white/75">
                          Plug in today&apos;s charging bill to split the juice per stop alongside rider wage cost.
                        </p>
                        <div className="mt-3">
                          <label className="mb-1 block text-[10.5px] font-bold uppercase tracking-wider text-white/65">
                            Electricity / charging today (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            inputMode="decimal"
                            value={evElectricityInput}
                            onChange={(e) => setEvElectricityInput(e.target.value)}
                            placeholder="e.g. 180"
                            className="w-full rounded-xl border border-white/20 bg-white/10 px-3 py-2 text-[14px] font-bold text-white placeholder-white/40 outline-none focus:border-[#bceb90]"
                          />
                        </div>
                      </div>
                      <div className="mt-4 border-t border-white/15 pt-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-[12px] text-white/75">Combined cost / stop</span>
                          <span className="text-[24px] font-extrabold text-[#bceb90] tabular-nums">
                            {combinedCostPerStop !== null ? inrExact(combinedCostPerStop) : "—"}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-white/60">
                          {metrics.riders.deliveryCost.totalCompletedLegsToday > 0
                            ? `Across ${metrics.riders.deliveryCost.totalCompletedLegsToday} completed legs today`
                            : "Waiting for completed stops today"}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Rider Scorecard: Desktop Table + Mobile Cards */}
                  {metrics.riders.perRider.length > 0 && (
                    <div className="mt-4">
                      <div className="hidden overflow-x-auto rounded-xl border border-[var(--border-hairline)] md:block">
                        <table className="w-full text-left text-[12.5px]">
                          <thead className="bg-[var(--bg-surface-2)] text-[10.5px] uppercase tracking-wider text-[var(--text-muted)]">
                            <tr>
                              <th className="px-4 py-2.5 font-bold">Rider</th>
                              <th className="px-4 py-2.5 font-bold">Status</th>
                              <th className="px-4 py-2.5 text-right font-bold">Pickups</th>
                              <th className="px-4 py-2.5 text-right font-bold">Deliveries</th>
                              <th className="px-4 py-2.5 text-right font-bold">Open assigned</th>
                              <th className="px-4 py-2.5 text-right font-bold">Late / missed</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#eaf0ec]">
                            {metrics.riders.perRider.map((r) => (
                              <tr
                                key={r.id}
                                onClick={() =>
                                  openDrilldown(
                                    `${r.name} · Orders (${formatDayShort(selectedDate)})`,
                                    `${r.pickupsDone} pickup(s) · ${r.deliveriesDone} delivery(s) · ${r.activePending} open`,
                                    r.orders
                                  )
                                }
                                className="cursor-pointer transition hover:bg-[#eff6f2]"
                              >
                                <td className="px-4 py-2.5 font-bold text-[#16654e]">{r.name}</td>
                                <td className="px-4 py-2.5">
                                  <span
                                    className={`inline-flex rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                                      r.present
                                        ? "bg-emerald-50 text-emerald-700"
                                        : "bg-slate-100 text-slate-600"
                                    }`}
                                  >
                                    {r.present ? "Present" : "Absent"}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-right font-bold tabular-nums text-[var(--text-primary)]">{r.pickupsDone}</td>
                                <td className="px-4 py-2.5 text-right font-bold tabular-nums text-[var(--text-primary)]">{r.deliveriesDone}</td>
                                <td className="px-4 py-2.5 text-right tabular-nums text-[var(--text-muted)]">{r.activePending}</td>
                                <td
                                  className={`px-4 py-2.5 text-right font-bold tabular-nums ${
                                    r.lateOrMissedSlots > 0 ? "text-rose-700" : "text-[var(--text-muted)]"
                                  }`}
                                >
                                  {r.lateOrMissedSlots}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="grid gap-2 md:hidden">
                        {metrics.riders.perRider.map((r) => (
                          <button
                            type="button"
                            key={r.id}
                            onClick={() =>
                              openDrilldown(
                                `${r.name} · Orders (${formatDayShort(selectedDate)})`,
                                `${r.pickupsDone} pickup(s) · ${r.deliveriesDone} delivery(s) · ${r.activePending} open`,
                                r.orders
                              )
                            }
                            className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-3 text-left transition active:scale-[0.99] hover:border-[#16654e]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13.5px] font-extrabold text-[var(--text-primary)]">{r.name}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  r.present ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {r.present ? "Present" : "Absent"}
                              </span>
                            </div>
                            <div className="mt-2 grid grid-cols-4 gap-1 text-center text-[11px]">
                              <div className="rounded-lg bg-[var(--bg-surface)] py-1.5">
                                <p className="font-extrabold tabular-nums text-[var(--text-primary)]">{r.pickupsDone}</p>
                                <p className="text-[9.5px] text-[var(--text-muted)]">Pickups</p>
                              </div>
                              <div className="rounded-lg bg-[var(--bg-surface)] py-1.5">
                                <p className="font-extrabold tabular-nums text-[var(--text-primary)]">{r.deliveriesDone}</p>
                                <p className="text-[9.5px] text-[var(--text-muted)]">Drops</p>
                              </div>
                              <div className="rounded-lg bg-[var(--bg-surface)] py-1.5">
                                <p className="font-extrabold tabular-nums text-[var(--text-muted)]">{r.activePending}</p>
                                <p className="text-[9.5px] text-[var(--text-muted)]">Open</p>
                              </div>
                              <div className="rounded-lg bg-[var(--bg-surface)] py-1.5">
                                <p className={`font-extrabold tabular-nums ${r.lateOrMissedSlots > 0 ? "text-rose-700" : "text-[var(--text-muted)]"}`}>
                                  {r.lateOrMissedSlots}
                                </p>
                                <p className="text-[9.5px] text-[var(--text-muted)]">Late</p>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </PillarShell>
              )}

              {/* ── PILLAR 05: CUSTOMER ISSUES & FEEDBACK ── */}
              {showPillar("issues") && (
                <PillarShell
                  index={5}
                  id="pillar-issues"
                  title="Customer issues & feedback"
                  subtitle="Complaints, 120-minute Andes Pass SLA, root problem areas, refunds, and unhappy customer callbacks."
                  statusTone={tones.issues}
                  badge={
                    <button
                      type="button"
                      onClick={() => navigate("/admin", { state: { initialTab: "issues" } })}
                      className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11px] font-bold text-[#16654e] hover:bg-[#e1efe7]"
                    >
                      Open Issue Tracker
                    </button>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                    <MiniStat
                      label="Received today"
                      value={metrics.customerIssues.totals.receivedToday}
                      sub="New complaints"
                    />
                    <MiniStat
                      label="Solved today"
                      value={metrics.customerIssues.totals.solvedToday}
                      sub="Closed on this date"
                      tone="good"
                    />
                    <MiniStat
                      label="Open at EOD"
                      value={metrics.customerIssues.totals.openAtEod}
                      sub="Still unresolved"
                      tone={metrics.customerIssues.totals.openAtEod > 0 ? "warn" : "good"}
                    />
                    <MiniStat
                      label="Pass 120-min SLA"
                      value={`${metrics.customerIssues.totals.passSla.solvedWithin120m} on time`}
                      sub={`${metrics.customerIssues.totals.passSla.breached120m} breached · ${metrics.customerIssues.totals.passSla.openPassIssues} open`}
                      tone={
                        metrics.customerIssues.totals.passSla.breached120m > 0 ||
                        metrics.customerIssues.totals.passSla.openPassIssues > 0
                          ? "bad"
                          : "good"
                      }
                    />
                    <MiniStat
                      label="Refunds & credits"
                      value={inr(metrics.customerIssues.refundsAndCreditsToday.totalAmount)}
                      sub={`${metrics.customerIssues.refundsAndCreditsToday.count} issued today`}
                    />
                  </div>

                  <div className="mt-5 grid gap-4 lg:grid-cols-[1.05fr_1.15fr]">
                    {/* Main Problem Areas Chart */}
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-3 text-[13.5px] font-extrabold text-[var(--text-primary)]">
                        Main problem areas
                      </h3>
                      <div className="h-[230px] w-full min-w-0">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart
                            data={metrics.customerIssues.problemAreas}
                            layout="vertical"
                            margin={{ top: 4, right: 16, left: 10, bottom: 0 }}
                          >
                            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#dfe8e2" />
                            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: SLATE }} axisLine={false} tickLine={false} />
                            <YAxis
                              type="category"
                              dataKey="label"
                              width={126}
                              tick={{ fontSize: 11, fill: "#2d433e" }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip content={<ChartTooltip />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="todayCount" name="Today" fill={EMERALD_MID} radius={[0, 4, 4, 0]} />
                            <Bar dataKey="openCount" name="Open now" fill={ROSE} radius={[0, 4, 4, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>

                      {metrics.customerIssues.refundsAndCreditsToday.items.length > 0 && (
                        <div className="mt-4 border-t border-[#e6eeea] pt-3">
                          <p className="mb-2 text-[11.5px] font-extrabold uppercase tracking-wider text-[var(--text-secondary)]">
                            Refunds &amp; wallet credits today
                          </p>
                          <div className="space-y-1.5">
                            {metrics.customerIssues.refundsAndCreditsToday.items.map((rf) => (
                              <button
                                type="button"
                                key={rf.id}
                                onClick={() => openOrderEditor(rf.id)}
                                className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-left text-[12px] transition hover:border-[#16654e] hover:bg-[#eff6f2]"
                              >
                                <span className="truncate text-[var(--text-secondary)]">
                                  <b className="text-[#16654e]">#{rf.orderNumber}</b> · {rf.customerName}{" "}
                                  <span className="text-[11px] text-[var(--text-muted)]">({rf.channel})</span>
                                </span>
                                <span className="shrink-0 font-extrabold text-rose-700 tabular-nums">
                                  {inr(rf.amount)}
                                </span>
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Callback Queue */}
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <div className="mb-3 flex items-center justify-between gap-2">
                        <h3 className="text-[13.5px] font-extrabold text-[var(--text-primary)]">
                          Unhappy customers &amp; callbacks ({metrics.customerIssues.callbackQueue.length})
                        </h3>
                        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                          Reviews ≤3★ &amp; urgent complaints
                        </span>
                      </div>

                      {metrics.customerIssues.callbackQueue.length === 0 ? (
                        <div className="flex items-center gap-2 rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-8 text-[13px] font-medium text-[var(--text-muted)]">
                          <FiCheckCircle className="shrink-0 text-emerald-600" size={18} />
                          <span>No low ratings or urgent complaints waiting for a callback.</span>
                        </div>
                      ) : (
                        <div className="max-h-[300px] space-y-2 overflow-y-auto pr-1">
                          {metrics.customerIssues.callbackQueue.map((cb) => (
                            <div
                              key={cb.id}
                              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="text-[13px] font-extrabold text-[var(--text-primary)]">
                                      {cb.customerName}
                                    </span>
                                    <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                                      #{cb.orderNumber}
                                    </span>
                                    {cb.isPassHolder && (
                                      <span className="rounded-full bg-[#112d25] px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wider text-[#bceb90]">
                                        Pass
                                      </span>
                                    )}
                                    {cb.stars !== null ? (
                                      <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-bold text-rose-700">
                                        <FiStar size={10} /> {cb.stars}/5
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-2 py-0.5 text-[10.5px] font-bold text-amber-800">
                                        <FiAlertCircle size={10} /> Complaint
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 line-clamp-2 text-[12px] text-[var(--text-secondary)]">{cb.comment}</p>
                                  <p className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">{cb.date}</p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {cb.source === "review" && String(cb.id).startsWith("rev_") && (
                                    <button
                                      type="button"
                                      onClick={() => openOrderEditor(String(cb.id).slice(4))}
                                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] font-bold text-[#16654e] hover:bg-[#e7f3ec]"
                                    >
                                      Order <FiArrowRight size={11} />
                                    </button>
                                  )}
                                  {cb.phone && (
                                    <a
                                      href={`tel:${cb.phone}`}
                                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#16654e] px-2.5 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#114f3d]"
                                    >
                                      <FiPhone size={12} /> Call
                                    </a>
                                  )}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </PillarShell>
              )}
            </div>
          )}
        </div>
      </main>
      <ChecklistDrilldownDrawer
        drilldown={drilldown}
        onClose={() => setDrilldown(null)}
        onOpenOrder={openOrderEditor}
      />
    </div>
  );
}
