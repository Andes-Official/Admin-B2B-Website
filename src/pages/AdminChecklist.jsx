import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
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
  FiDollarSign,
  FiDownload,
  FiLayers,
  FiMessageSquare,
  FiPhone,
  FiRefreshCw,
  FiSearch,
  FiShoppingBag,
  FiStar,
  FiTruck,
  FiX,
  FiZap,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import { MetricFormulaEye } from "../components/ui";
import { useTheme } from "../context/ThemeContext";
import { useHostelOrders } from "../context/HostelAuthContext";
import { db, functions } from "../firebase";
import { ADMIN_CACHE_KEYS, ADMIN_SESSION_KEYS, getOrFetchCached } from "../utils/adminDataCache";
import { getWarmCollection } from "../utils/sharedFirestoreCollections";
import {
  computeDailyChecklistMetrics,
  formatDayShort,
  shiftIstDay,
} from "../utils/checklistMetrics";
import { todayIstDay } from "../utils/delayClassification";
import { downloadCsvFile } from "../utils/walletExport";

const ACCENT_BLUE = "#1390f1";
const ACCENT_SKY = "#2ea0ff";
const EMERALD = "#10b981";
const AMBER = "#f59e0b";
const ROSE = "#f43f5e";

const inr = (n) => {
  const val = Math.round(Number(n) || 0);
  return val < 0 ? `-₹${Math.abs(val).toLocaleString("en-IN")}` : `₹${val.toLocaleString("en-IN")}`;
};
const inrExact = (n) => {
  const val = Math.round((Number(n) || 0) * 100) / 100;
  return val < 0 ? `-₹${Math.abs(val).toLocaleString("en-IN")}` : `₹${val.toLocaleString("en-IN")}`;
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
    <span
      className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em]"
      style={{
        borderColor: "var(--sem-amber-bd)",
        backgroundColor: "var(--sem-amber-bg)",
        color: "var(--sem-amber-fg)",
      }}
    >
      {label}
    </span>
  );
}

function MiniStat({ label, value, sub, tone = "default", formulaEye = null, onClick }) {
  const valStyle =
    tone === "bad"
      ? { color: "var(--sem-rose-fg)" }
      : tone === "warn"
        ? { color: "var(--sem-amber-fg)" }
        : tone === "good"
          ? { color: "var(--sem-emerald-fg)" }
          : { color: "var(--text-primary)" };
  const cls = `console-card rounded-2xl !bg-[var(--bg-surface-2)]/85 px-3.5 py-3 text-left transition-colors ${
    onClick ? "cursor-pointer hover:!border-[var(--accent-border)] hover:!bg-[var(--accent-soft)]/35 active:scale-[0.99]" : ""
  }`;
  if (onClick) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClick();
          }
        }}
        className={`w-full ${cls}`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <p className="truncate text-[11px] font-medium text-[var(--text-muted)]">{label}</p>
            {formulaEye}
          </div>
          <FiArrowRight size={12} className="shrink-0 opacity-75" style={{ color: "var(--accent-ink)" }} />
        </div>
        <p className="mt-1.5 font-display text-[20px] font-bold leading-tight tracking-[-0.025em] tabular" style={valStyle}>
          {value}
        </p>
        {sub && <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{sub}</p>}
      </div>
    );
  }
  return (
    <div className={cls}>
      <div className="flex items-center justify-between gap-1.5">
        <p className="truncate text-[11px] font-medium text-[var(--text-muted)]">{label}</p>
        {formulaEye}
      </div>
      <p className="mt-1.5 font-display text-[20px] font-bold leading-tight tracking-[-0.025em] tabular" style={valStyle}>
        {value}
      </p>
      {sub && <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-muted)]">{sub}</p>}
    </div>
  );
}

function LedgerRow({ label, value, sub, badge, strong, formulaEye = null, valueTone = "default", onClick }) {
  const valStyle =
    valueTone === "good"
      ? { color: "var(--sem-emerald-fg)" }
      : valueTone === "bad"
        ? { color: "var(--sem-rose-fg)" }
        : valueTone === "muted"
          ? { color: "var(--text-muted)" }
          : { color: "var(--text-primary)" };
  const inner = (
    <>
      <div className="min-w-0 text-left">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`text-[13px] ${strong ? "font-semibold text-[var(--text-primary)]" : "font-medium text-[var(--text-secondary)]"}`}>
            {label}
          </span>
          {formulaEye}
          {badge}
        </div>
        {sub && <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">{sub}</p>}
      </div>
      <span className="inline-flex shrink-0 items-center gap-1.5 text-[13px] font-semibold tabular" style={valStyle}>
        {value}
        {onClick && <FiChevronRight size={14} className="opacity-70" style={{ color: "var(--accent-ink)" }} />}
      </span>
    </>
  );
  if (onClick) {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClick();
          }
        }}
        className={`flex w-full cursor-pointer items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-2 py-2.5 transition-colors last:border-b-0 hover:bg-[var(--bg-surface-hover)] ${
          strong ? "font-semibold" : ""
        }`}
      >
        {inner}
      </div>
    );
  }
  return (
    <div
      className={`flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-2 py-2.5 last:border-b-0 ${
        strong ? "font-semibold" : ""
      }`}
    >
      {inner}
    </div>
  );
}

function ChecklistDrilldownDrawer({ drilldown, onClose, onOpenOrder }) {
  const [q, setQ] = useState("");
  const deferredQ = useDeferredValue(q);
  const [visibleLimit, setVisibleLimit] = useState(80);

  useEffect(() => {
    setQ("");
    setVisibleLimit(80);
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
    const term = deferredQ.trim().toLowerCase().replace(/^#/, "");
    if (!term) return items;
    return items.filter((it) =>
      `${it.orderNumber || ""} ${it.customerName || ""} ${it.customerPhone || it.phone || ""} ${it.area || ""} ${it.note || ""} ${it.reason || ""} ${it.paymentLabel || ""}`
        .toLowerCase()
        .includes(term)
    );
  }, [drilldown, deferredQ]);

  if (!drilldown) return null;

  const totalAmount = filtered.reduce((sum, it) => sum + (Number(it.amount) || 0), 0);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end backdrop-blur-[3px] sm:items-stretch"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      role="dialog"
      aria-modal="true"
    >
      <button
        type="button"
        aria-label="Close details drawer"
        className="fixed inset-0 cursor-default"
        onClick={onClose}
      />
      <div
        className="relative z-10 flex max-h-[88vh] w-full flex-col rounded-t-2xl border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] sm:max-h-screen sm:w-[460px] sm:rounded-none"
        style={{ boxShadow: "var(--shadow-lg)" }}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-4 console-surface-sheen">
          <div className="min-w-0">
            <h3 className="font-display text-[16px] font-bold leading-snug tracking-[-0.015em] text-[var(--text-primary)]">
              {drilldown.title}
            </h3>
            {drilldown.subtitle && (
              <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">{drilldown.subtitle}</p>
            )}
            <div className="mt-2.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
              <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-0.5 text-[var(--text-secondary)]">
                {filtered.length} record{filtered.length === 1 ? "" : "s"}
              </span>
              {drilldown.showAmount !== false && totalAmount > 0 && (
                <span
                  className="tabular rounded-full border px-2.5 py-0.5"
                  style={{
                    borderColor: "var(--accent-border)",
                    backgroundColor: "var(--accent-soft)",
                    color: "var(--accent-ink)",
                  }}
                >
                  Total: {inr(totalAmount)}
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close drawer"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
          >
            <FiX size={16} />
          </button>
        </div>

        <div className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-4 py-3">
          <div className="relative">
            <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
            <input
              type="text"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search #order, customer, phone..."
              className="console-input !pl-9"
            />
          </div>
        </div>

        <div className="console-scroll flex-1 space-y-2 overflow-y-auto p-4">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-surface-2)]/70 px-4 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              No matching records.
            </div>
          ) : (
            filtered.slice(0, visibleLimit).map((item, idx) => {
              const phone = item.customerPhone || item.phone || "";
              const canOpenOrder = item.isOrder !== false && Boolean(item.orderId || item.id);
              const targetOrderId = item.orderId || item.id;
              return (
                <div
                  key={`${item.id || idx}_${item.note || ""}`}
                  className="cv-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/60 p-3 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular text-[13px] font-semibold text-[var(--text-primary)]">
                          {item.orderNumber ? `#${String(item.orderNumber).replace(/^#/, "")}` : "Entry"}
                        </span>
                        <span className="truncate text-[13px] font-medium text-[var(--text-secondary)]">
                          {item.customerName || "Customer"}
                        </span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                        {item.status && (
                          <span
                            className="rounded-full border px-2 py-0.5 font-semibold capitalize"
                            style={{
                              borderColor: "var(--accent-border)",
                              backgroundColor: "var(--accent-soft)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            {item.status}
                          </span>
                        )}
                        {item.paymentLabel && (
                          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-medium text-[var(--text-secondary)]">
                            {item.paymentLabel}
                          </span>
                        )}
                        {item.area && (
                          <span className="font-medium text-[var(--text-muted)]">{item.area}</span>
                        )}
                      </div>
                    </div>
                    {drilldown.showAmount !== false && Number(item.amount) > 0 && (
                      <span className="shrink-0 text-[13px] font-semibold text-[var(--text-primary)] tabular">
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
                        className="console-btn-secondary !px-2.5 !py-1 !text-[11px]"
                      >
                        <FiPhone size={11} /> {phone}
                      </a>
                    )}
                    {canOpenOrder && (
                      <button
                        type="button"
                        onClick={() => onOpenOrder(targetOrderId)}
                        className="console-btn-primary ml-auto !px-2.5 !py-1 !text-[11px]"
                      >
                        Order Editor <FiArrowRight size={11} />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
          {filtered.length > visibleLimit && (
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 100)}
                className="console-btn-secondary px-3 py-1.5 text-[11.5px] font-semibold"
              >
                Show 100 more ({filtered.length - visibleLimit} left)
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PillarShell({ index, id, title, subtitle, statusTone, badge, icon: Icon = null, children }) {
  const tonePalette =
    statusTone === "bad"
      ? { bg: "var(--sem-rose-bg)", fg: "var(--sem-rose-fg)", bd: "var(--sem-rose-bd)" }
      : statusTone === "warn"
        ? { bg: "var(--sem-amber-bg)", fg: "var(--sem-amber-fg)", bd: "var(--sem-amber-bd)" }
        : { bg: "var(--accent-soft)", fg: "var(--accent-ink)", bd: "var(--accent-border)" };
  return (
    <section
      id={id}
      className="console-bento scroll-mt-24 overflow-hidden p-4 lg:p-6"
    >
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
        <div className="flex items-start gap-3">
          <span
            className="console-medallion mt-0.5 !h-9 !w-9 !rounded-xl text-[11.5px] font-bold tabular"
            style={{
              borderColor: tonePalette.bd,
              backgroundColor: tonePalette.bg,
              color: tonePalette.fg,
            }}
          >
            {Icon ? <Icon size={16} /> : String(index).padStart(2, "0")}
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="tabular rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                {String(index).padStart(2, "0")}
              </span>
              <h2 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[var(--text-primary)] lg:text-[19px]">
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
    <div
      className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 text-[12px]"
      style={{ boxShadow: "var(--shadow-lg)" }}
    >
      <p className="mb-1 font-semibold text-[var(--text-primary)]">{label}</p>
      {payload.map((entry) => (
        <div key={entry.dataKey || entry.name} className="flex items-center justify-between gap-4 py-0.5">
          <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: entry.color }} />
            {entry.name}
          </span>
          <span className="font-semibold text-[var(--text-primary)] tabular">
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
  const { isDark } = useTheme();
  const chartPrimary = isDark ? ACCENT_SKY : ACCENT_BLUE;
  const chartGridColor = isDark ? "rgba(255,255,255,0.06)" : "rgba(9,9,11,0.06)";
  const chartTickColor = isDark ? "#a1a1aa" : "#71717a";
  const chartTickPrimary = isDark ? "#e4e4e7" : "#27272a";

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
      const STATIC_TTL_MS = 5 * 60 * 1000;
      const DAY_TTL_MS = 2 * 60 * 1000;

      const fetchCachedCol = (cacheKey, colName, fallbackWarmName = null, ttlMs = STATIC_TTL_MS) =>
        getOrFetchCached(
          cacheKey,
          async () => {
            if (!forceCallables && fallbackWarmName) {
              const warm = getWarmCollection(fallbackWarmName);
              if (warm) return warm;
            }
            const snap = await getDocs(collection(db, colName));
            return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
          },
          { ttlMs, force: forceCallables }
        );

      const tasks = [
        safeRun("bags", () => fetchCachedCol(`${ADMIN_CACHE_KEYS.CHECKLIST_STATIC}jute_bags`, "jute_bags", "jute_bags"), null).then((list) => {
          if (list) setBags(list);
        }),
        safeRun(
          "bag history",
          () =>
            getOrFetchCached(
              `${ADMIN_CACHE_KEYS.CHECKLIST_DAY}bag_hist:${selectedDate}`,
              async () => {
                const snap = await getDocs(
                  query(
                    collection(db, "bag_assignment_history"),
                    where("timestamp", ">=", startTs),
                    where("timestamp", "<=", endTs),
                    limit(600)
                  )
                );
                return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
              },
              { ttlMs: DAY_TTL_MS, force: forceCallables }
            ),
          null
        ).then((list) => {
          if (list) setBagHistory(list);
        }),
        safeRun("riders", () => fetchCachedCol(`${ADMIN_CACHE_KEYS.CHECKLIST_STATIC}riders`, "riders", "riders"), null).then((list) => {
          if (list) setRiders(list);
        }),
        safeRun(
          "rider shifts",
          () =>
            getOrFetchCached(
              `${ADMIN_CACHE_KEYS.CHECKLIST_DAY}rider_shifts:${selectedDate}`,
              async () => {
                const snap = await getDocs(query(collection(db, "rider_shifts"), where("date", "==", selectedDate)));
                return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
              },
              { ttlMs: DAY_TTL_MS, force: forceCallables }
            ),
          null
        ).then((list) => {
          if (list) setRiderShifts(list);
        }),
        safeRun("expenses", () => fetchCachedCol(`${ADMIN_CACHE_KEYS.CHECKLIST_STATIC}b2b_expenses`, "b2b_expenses"), null).then((list) => {
          if (list) setExpenses(list);
        }),
        safeRun("salary workers", () => fetchCachedCol(`${ADMIN_CACHE_KEYS.CHECKLIST_STATIC}salary_workers`, "salary_workers", "salary_workers"), null).then((list) => {
          if (list) setSalaryWorkers(list);
        }),
        safeRun("attendance", () => fetchCachedCol(`${ADMIN_CACHE_KEYS.CHECKLIST_STATIC}salary_attendance`, "salary_attendance"), null).then((list) => {
          if (list) setSalaryAttendance(list);
        }),
        safeRun("salary payments", () => fetchCachedCol(`${ADMIN_CACHE_KEYS.CHECKLIST_STATIC}salary_payments`, "salary_payments"), null).then((list) => {
          if (list) setSalaryPayments(list);
        }),
        safeRun("manual activations", () => fetchCachedCol(`${ADMIN_CACHE_KEYS.CHECKLIST_STATIC}manual_subscription_activations`, "manual_subscription_activations"), null).then((list) => {
          if (list) setManualActivations(list);
        }),
      ];

      if (!callablesLoadedRef.current || forceCallables) {
        const callResults = await Promise.all([
          safeRun(
            "subscriptions",
            () =>
              getOrFetchCached(
                ADMIN_CACHE_KEYS.SUBSCRIBERS,
                async () => {
                  const res = await httpsCallable(functions, "adminListLegacyAndCurrentSubscribers", { timeout: 60000 })({});
                  if (Array.isArray(res?.data?.subscribers)) return res.data.subscribers;
                  throw new Error("No subscribers returned");
                },
                {
                  ttlMs: STATIC_TTL_MS,
                  force: forceCallables,
                  persistSession: true,
                  sessionKey: ADMIN_SESSION_KEYS.SUBSCRIBERS,
                }
              ),
            null
          ).then((list) => {
            if (Array.isArray(list)) {
              setSubscribers(list);
              return true;
            }
            return false;
          }),
          safeRun(
            "Andes Pass",
            () =>
              getOrFetchCached(
                ADMIN_CACHE_KEYS.PASS_HOLDERS,
                async () => {
                  const res = await httpsCallable(functions, "adminListPassHolders", { timeout: 60000 })({});
                  if (Array.isArray(res?.data?.holders)) return res.data.holders;
                  throw new Error("No holders returned");
                },
                { ttlMs: STATIC_TTL_MS, force: forceCallables }
              ),
            null
          ).then((list) => {
            if (Array.isArray(list)) {
              setPassHolders(list);
              return true;
            }
            return false;
          }),
        ]);
        if (!callResults[0]) {
          // Graceful Firestore fallback if callable briefly fails so active count never reads 0 falsely
          await getDocs(query(collection(db, "users"), where("subscriptionActive", "==", true), limit(200)))
            .then((snap) => setSubscribers(snap.docs.map((d) => ({ uid: d.id, ...d.data(), active: true, status: "active" }))))
            .catch(() => {});
        }
        if (!callResults[1]) {
          await getDocs(query(collection(db, "users"), where("passActive", "==", true), limit(200)))
            .then((snap) => setPassHolders(snap.docs.map((d) => ({ uid: d.id, ...d.data(), pass: { active: true }, status: "active" }))))
            .catch(() => {});
        }
        if (callResults.every(Boolean)) {
          callablesLoadedRef.current = true;
        }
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
  const isTodayView = selectedDate === todayStr;
  const dayWord = isTodayView ? "today" : formatDayShort(selectedDate);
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
    { label: `Received ${dayWord}`, count: metrics.orders.darkStore.receivedToday, color: "#2563eb" },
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
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="checklist"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-24 lg:pb-12 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Daily operations checklist"
          subtitle={`${longIstDate(selectedDate)} · Individual B2C orders, cashflow, dark store SLA, riders, and customer care`}
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            <>
              <button
                type="button"
                onClick={() => setRefreshTick((t) => t + 1)}
                disabled={loadingSecondary}
                className="console-btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-[12px]"
              >
                <FiRefreshCw size={13} className={loadingSecondary ? "animate-spin" : ""} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="console-btn-primary inline-flex h-8 items-center gap-1.5 px-2.5 text-[12px]"
              >
                <FiDownload size={13} />
                <span className="hidden sm:inline">Export CSV</span>
              </button>
            </>
          }
        />

        <StoreScopeGate>
          <div className="space-y-4 px-4 pt-4 lg:px-6">
            {/* Date Controls & Status Bar */}
            <div className="console-card flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5">
                  <button
                    type="button"
                    aria-label="Previous day"
                    onClick={() => setSelectedDate((d) => shiftIstDay(d, -1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface)]"
                  >
                    <FiChevronLeft size={16} />
                  </button>
                  <div className="flex items-center gap-1.5 px-2">
                    <FiCalendar size={14} style={{ color: "var(--accent)" }} />
                    <input
                      type="date"
                      value={selectedDate}
                      onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                      className="bg-transparent text-[12.5px] font-semibold text-[var(--text-primary)] outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    aria-label="Next day"
                    disabled={selectedDate >= todayStr}
                    onClick={() => setSelectedDate((d) => shiftIstDay(d, 1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface)] disabled:opacity-30"
                  >
                    <FiChevronRight size={16} />
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedDate(todayStr)}
                  className={
                    selectedDate === todayStr
                      ? "console-btn-primary !px-3 !py-1.5 !text-[12px]"
                      : "console-btn-secondary !px-3 !py-1.5 !text-[12px]"
                  }
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDate(yesterdayStr)}
                  className={
                    selectedDate === yesterdayStr
                      ? "console-btn-primary !px-3 !py-1.5 !text-[12px]"
                      : "console-btn-secondary !px-3 !py-1.5 !text-[12px]"
                  }
                >
                  Yesterday
                </button>
                {metrics.isThursdayOff && (
                  <span
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                    style={{
                      borderColor: "var(--sem-violet-bd)",
                      backgroundColor: "var(--sem-violet-bg)",
                      color: "var(--sem-violet-fg)",
                    }}
                  >
                    <FiClock size={12} /> Thursday weekly off
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11.5px] font-medium text-[var(--text-muted)]">
                {sourceWarnings.length > 0 && (
                  <span
                    title={`Could not load: ${sourceWarnings.join(", ")}`}
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                    style={{
                      borderColor: "var(--sem-amber-bd)",
                      backgroundColor: "var(--sem-amber-bg)",
                      color: "var(--sem-amber-fg)",
                    }}
                  >
                    <FiAlertTriangle size={12} />
                    Partial feed ({sourceWarnings.length} unavailable)
                  </span>
                )}
                {lastSyncedAt && (
                  <span className="tabular">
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
            <div className="console-bento grid grid-cols-2 gap-0 overflow-hidden sm:grid-cols-3 lg:grid-cols-5">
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
              ].map((card, idx) => {
                const selected = activePillar === card.key;
                return (
                  <button
                    key={card.key}
                    type="button"
                    onClick={() => setActivePillar((p) => (p === card.key ? "all" : card.key))}
                    className={`border-b border-r border-[var(--border-hairline)] p-4 text-left transition-colors active:scale-[0.99] lg:border-b-0 ${
                      idx === 4 ? "col-span-2 sm:col-span-1 lg:border-r-0" : ""
                    } ${
                      selected
                        ? "bg-[var(--accent-soft)] shadow-[inset_0_-2px_0_var(--accent)]"
                        : "hover:bg-[var(--bg-surface-hover)]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                        style={{ color: selected ? "var(--accent-ink)" : "var(--text-muted)" }}
                      >
                        {card.num} · {card.title}
                      </span>
                      <StatusDot tone={tones[card.key]} />
                    </div>
                    <p className="mt-2 font-display text-[21px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)] tabular">
                      {card.value}
                    </p>
                    <p className="mt-1.5 truncate text-[11px] text-[var(--text-muted)]">
                      {card.sub}
                    </p>
                  </button>
                );
              })}
            </div>

            {/* Sticky Filter Strip */}
            <div className="sticky top-[49px] z-20 -mx-4 flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-topbar)] px-4 py-2 backdrop-blur-md lg:static lg:mx-0 lg:border-b-0 lg:bg-transparent lg:px-0 lg:py-0 lg:backdrop-blur-none">
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5">
                {PILLAR_TABS.map((t) => {
                  const active = activePillar === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      onClick={() => setActivePillar(t.key)}
                      className={`shrink-0 rounded-md px-3 py-1 text-[12px] font-semibold transition-colors whitespace-nowrap ${
                        active
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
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
                  icon={FiShoppingBag}
                  badge={
                    <div className="flex items-center gap-2">
                      <MetricFormulaEye
                        title="Individual orders (excl. B2B)"
                        formula="Count of non-test B2C orders (B2B / hostel plans excluded)"
                        calculation={`Booked: ${metrics.orders.counts.individualBookedToday} · Pickups on time: ${metrics.orders.pickups.completedOnTime}/${metrics.orders.pickups.planned} · Delivered: ${metrics.orders.deliveries.deliveredTotal} · Cancelled: ${metrics.orders.counts.cancelledToday}`}
                        source={`IST day: ${selectedDate}`}
                        note="Historical manual cleanups are excluded from delivery count."
                      />
                      <button
                        type="button"
                        onClick={() =>
                          openDrilldown(
                            `Booked on ${formatDayShort(selectedDate)}`,
                            "Individual B2C orders created on this date (click to open Order Editor)",
                            metrics.orders.counts.bookedItems
                          )
                        }
                        className="console-btn-secondary inline-flex items-center gap-1 rounded-full !px-3 !py-1 !text-[11px]"
                        style={{ color: "var(--accent-ink)" }}
                      >
                        {metrics.orders.counts.individualBookedToday} booked on {formatDayShort(selectedDate)}
                        <FiChevronRight size={12} />
                      </button>
                    </div>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                    <MiniStat
                      label="Pickups done"
                      value={metrics.orders.pickups.completedTotal}
                      sub={`${metrics.orders.pickups.completedOnTime} on time of ${metrics.orders.pickups.planned} planned`}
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
                            <div className="h-2.5 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                              <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                  width: `${stage.count > 0 ? Math.max(6, Math.round((stage.count / maxStageCount) * 100)) : 0}%`,
                                  backgroundColor: stage.color,
                                }}
                              />
                            </div>
                            <span className="text-right text-[12.5px] font-semibold text-[var(--text-primary)] tabular">
                              {stage.count}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
                        <span className="text-[12px] font-medium text-[var(--text-secondary)]">
                          Stuck more than 24 hours:{" "}
                          <b
                            style={{
                              color: metrics.orders.darkStore.stuckOver24h.count > 0 ? "var(--sem-rose-fg)" : "var(--sem-emerald-fg)",
                            }}
                          >
                            {metrics.orders.darkStore.stuckOver24h.count}
                          </b>
                        </span>
                        {metrics.orders.darkStore.stuckOver24h.count > 0 && (
                          <button
                            type="button"
                            onClick={() => setShowStuckList((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11.5px] font-semibold hover:underline"
                            style={{ color: "var(--accent-ink)" }}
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
                              className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-[12px] transition-opacity hover:opacity-90"
                              style={{
                                borderColor: "var(--sem-rose-bd)",
                                backgroundColor: "var(--sem-rose-bg)",
                              }}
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
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis dataKey="label" tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                            <Tooltip content={<ChartTooltip />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="pickupsDone" name="Pickups done" fill={chartPrimary} radius={[4, 4, 0, 0]} />
                            <Bar dataKey="deliveriesDone" name="Deliveries done" fill={EMERALD} radius={[4, 4, 0, 0]} />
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
                        {metrics.orders.counts.cancelReasonSummary.length > 4 && (
                          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                            Other (+{metrics.orders.counts.cancelReasonSummary.slice(4).reduce((s, r) => s + (r.count || 0), 0)})
                          </span>
                        )}
                      </div>
                      {metrics.orders.counts.cancelledOrders.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowCancelledList((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11.5px] font-semibold hover:underline"
                          style={{ color: "var(--accent-ink)" }}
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
                                <th className="py-2 pr-3 font-semibold">Order</th>
                                <th className="py-2 pr-3 font-semibold">Customer</th>
                                <th className="py-2 pr-3 font-semibold">Reason</th>
                                <th className="py-2 text-right font-semibold">Value</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-hairline)]">
                              {metrics.orders.counts.cancelledOrders.map((co) => (
                                <tr
                                  key={co.id}
                                  onClick={() => openOrderEditor(co.id)}
                                  className="cursor-pointer transition-colors hover:bg-[var(--bg-surface-hover)]"
                                >
                                  <td className="py-2 pr-3 font-semibold underline-offset-2 hover:underline tabular" style={{ color: "var(--accent-ink)" }}>
                                    #{co.orderNumber}
                                  </td>
                                  <td className="py-2 pr-3 text-[var(--text-secondary)]">{co.customerName}</td>
                                  <td className="py-2 pr-3 text-[var(--text-muted)]">{co.reason}</td>
                                  <td className="py-2 text-right font-semibold tabular text-[var(--text-primary)]">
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
                  icon={FiDollarSign}
                  badge={
                    <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11px] font-bold text-[var(--text-primary)] tabular-nums">
                      Booked value: {inr(metrics.money.inflow.bookedValueToday)}
                    </span>
                  }
                >
                  {/* Sculpted Hero Daily Balance Bento */}
                  <div className="console-bento console-hero-aura mb-5 grid overflow-hidden sm:grid-cols-3">
                    <div className="p-5">
                      <div className="flex items-center gap-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--accent-ink)" }}>
                          Money received {dayWord}
                        </p>
                        <MetricFormulaEye
                          title="Money inflow total"
                          formula="PhonePe + Direct UPI + Other online + Zoho + Cash + Subs + Andes Pass"
                          calculation={`${inr(metrics.money.inflow.phonePeToday.amount)} + ${inr(metrics.money.inflow.directUpiToday.amount)} + ${inr(metrics.money.inflow.otherOnlineToday?.amount || 0)} + ${inr(metrics.money.inflow.zohoToday.amount)} + ${inr(metrics.money.inflow.walletAndCashToday.cashAmount)} + ${inr(metrics.money.inflow.subscriptionsToday.amount)} + ${inr(metrics.money.inflow.andesPassToday.amount)} = ${inr(metrics.money.inflow.totalReceivedToday)}`}
                          source={`IST settlement date: ${selectedDate}`}
                          note={`Wallet balance applied (${inr(metrics.money.inflow.walletAndCashToday.walletAmount)}) is shown as reference and not double-counted.`}
                        />
                      </div>
                      <p className="mt-2 font-display text-[30px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)] tabular">
                        {inr(metrics.money.inflow.totalReceivedToday)}
                      </p>
                      <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                        Paid orders + Subscriptions + Andes Pass
                      </p>
                    </div>
                    <div className="border-t border-[var(--border-hairline)] p-5 sm:border-l sm:border-t-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--sem-amber-fg)" }}>
                          Spent &amp; daily payroll
                        </p>
                        <MetricFormulaEye
                          title="Daily wage accrual vs cash paid"
                          formula="Total spent = Rider cost + Worker cost + Logged expenses"
                          calculation={`Accrual: Riders ${inr(metrics.money.expenses.riderPayouts.accruedToday)} + Workers ${inr(metrics.money.expenses.workerCostToday.accruedToday)} · Logged exp: ${inr(metrics.money.expenses.detergentChemicalPackaging.amount + metrics.money.expenses.smallExpenseAndRepairs.amount + (metrics.money.expenses.otherLoggedExpenses?.amount || 0))} · Total ${inr(metrics.money.expenses.totalSpentToday)}`}
                          source="Cash payouts (reference only)"
                          note={`Cash paid ${dayWord}: Riders ${inr(metrics.money.expenses.riderPayouts.paidToday)}, Workers ${inr(metrics.money.expenses.workerCostToday.paidToday)}. ${metrics.money.balance.holidayPolicyNote}.`}
                        />
                      </div>
                      <p className="mt-2 font-display text-[30px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)] tabular">
                        {inr(metrics.money.expenses.totalSpentToday)}
                      </p>
                      <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                        Daily wage accrual (riders + workers) + logged expenses
                      </p>
                    </div>
                    <div className="border-t border-[var(--border-hairline)] p-5 sm:border-l sm:border-t-0">
                      <div className="flex items-center gap-1.5">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                          Daily net balance
                        </p>
                        <MetricFormulaEye
                          title="Daily balance net"
                          formula={`Money received ${dayWord} − Spent & daily payroll`}
                          calculation={`${inr(metrics.money.inflow.totalReceivedToday)} − ${inr(metrics.money.expenses.totalSpentToday)} = ${metrics.money.balance.netToday >= 0 ? "+" : ""}${inr(metrics.money.balance.netToday)}`}
                          source={`IST date: ${selectedDate}`}
                          note={`${metrics.money.balance.holidayPolicyNote}${metrics.money.balance.isThursdayOff ? " (Thursday weekly off reduces base accrual)." : "."}`}
                        />
                      </div>
                      <p
                        className="mt-2 font-display text-[30px] font-bold leading-none tracking-[-0.03em] tabular"
                        style={{
                          color: metrics.money.balance.netToday >= 0 ? "var(--sem-emerald-fg)" : "var(--sem-rose-fg)",
                        }}
                      >
                        {metrics.money.balance.netToday >= 0 ? "+" : ""}
                        {inr(metrics.money.balance.netToday)}
                      </p>
                      <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                        {metrics.money.balance.isThursdayOff
                          ? "Thursday off day (lower accrual)"
                          : `Received minus spent ${dayWord}`}
                      </p>
                    </div>
                  </div>

                  {/* Inflow & Expense Split Ledgers */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <h3 className="mb-2 text-[13.5px] font-extrabold text-[var(--text-primary)]">Money received breakdown</h3>
                      <LedgerRow
                        label={`Order value booked ${dayWord}`}
                        value={inr(metrics.money.inflow.bookedValueToday)}
                        sub="Total booked orders (reference, not collected yet)"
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
                        formulaEye={
                          <MetricFormulaEye
                            title="PhonePe gateway inflow"
                            formula="Σ verified PhonePe order payments settled on IST date"
                            calculation={`${metrics.money.inflow.phonePeToday.count} order(s) = ${inr(metrics.money.inflow.phonePeToday.amount)}`}
                            source="PhonePe payment gateway timestamp"
                          />
                        }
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
                        formulaEye={
                          <MetricFormulaEye
                            title="Direct UPI / doorstep online"
                            formula="Σ rider QR + pay-online-on-delivery (excl. PhonePe)"
                            calculation={`${metrics.money.inflow.directUpiToday.count} collection(s) = ${inr(metrics.money.inflow.directUpiToday.amount)}`}
                            source="Recorded delivery payment channel"
                            note="Separated from verified PhonePe gateway settlements."
                          />
                        }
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
                        label="Wallet balance applied"
                        value={inr(metrics.money.inflow.walletAndCashToday.walletAmount)}
                        sub={`${metrics.money.inflow.walletAndCashToday.cashCount > 0 ? `${metrics.money.inflow.walletAndCashToday.cashCount} legacy cash (${inr(metrics.money.inflow.walletAndCashToday.cashAmount)}) · ` : ""}Applied from customer wallet (UPI-only policy)`}
                        onClick={() =>
                          openDrilldown(
                            `Wallet Applied (${formatDayShort(selectedDate)})`,
                            "Orders paid using customer wallet balance on this date",
                            metrics.money.inflow.walletAndCashToday.items
                          )
                        }
                      />
                      <LedgerRow
                        label="Subscriptions"
                        value={inr(metrics.money.inflow.subscriptionsToday.amount)}
                        sub={`${metrics.money.inflow.subscriptionsToday.count} new ${dayWord} · ${metrics.money.inflow.subscriptionsToday.activeTotal} active`}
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
                        sub={`${metrics.money.inflow.andesPassToday.count} new ${dayWord} · ${metrics.money.inflow.andesPassToday.activeTotal} active`}
                        onClick={() =>
                          openDrilldown(
                            `Andes Pass (${formatDayShort(selectedDate)})`,
                            "Pass purchases recorded on this date",
                            metrics.money.inflow.andesPassToday.items
                          )
                        }
                      />
                      <LedgerRow
                        label={`Total received ${dayWord}`}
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
                        sub={`Daily wage accrual: ${inr(metrics.money.expenses.riderPayouts.accruedToday)}`}
                        formulaEye={
                          <MetricFormulaEye
                            title="Rider daily wage accrual"
                            formula="Total used in balance = Accrued daily wage + rider logged expenses"
                            calculation={`Accrued: ${inr(metrics.money.expenses.riderPayouts.accruedToday)}`}
                            source="salary_workers & salary_attendance"
                            note="Thursday is weekly off (4 holidays/month)."
                          />
                        }
                      />
                      <LedgerRow
                        label="Store worker daily wage cost"
                        value={inr(metrics.money.expenses.workerCostToday.total)}
                        sub={`Scheduled payroll: ${inr(metrics.money.expenses.workerCostToday.accruedToday)} (${metrics.money.expenses.workerCostToday.presentCount}/${metrics.money.expenses.workerCostToday.activeCount} on roster)`}
                        formulaEye={
                          <MetricFormulaEye
                            title="Store worker daily wage accrual"
                            formula="Total used in balance = Accrued daily wage + worker logged expenses"
                            calculation={`Accrued: ${inr(metrics.money.expenses.workerCostToday.accruedToday)} (${metrics.money.expenses.workerCostToday.presentCount}/${metrics.money.expenses.workerCostToday.activeCount} worked)`}
                            source="salary_workers & salary_attendance"
                            note="Thursday is weekly off (4 holidays/month); overtime counted if worked."
                          />
                        }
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
                        label={`Total spent ${dayWord}`}
                        value={inr(metrics.money.expenses.totalSpentToday)}
                        valueTone="bad"
                        strong
                      />
                      <div
                        className="mt-3 rounded-xl border px-3 py-2.5 text-[12px]"
                        style={{
                          borderColor: "var(--accent-border)",
                          backgroundColor: "var(--accent-soft)",
                          color: "var(--text-primary)",
                        }}
                      >
                        <strong className="font-semibold" style={{ color: "var(--accent-ink)" }}>Holiday rule:</strong>{" "}
                        {metrics.money.balance.holidayPolicyNote}.{" "}
                        {metrics.money.balance.isThursdayOff && (
                          <span className="ml-1 font-medium">
                            {isTodayView ? "Today" : formatDayShort(selectedDate)}: {metrics.money.expenses.workerCostToday.thursdayOffCount} off,{" "}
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
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis dataKey="label" tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                            <YAxis tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} tickFormatter={(v) => `₹${v >= 1000 ? `${Math.round(v / 1000)}k` : v}`} />
                            <Tooltip content={<ChartTooltip formatter={(v) => inr(v)} />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="received" name="Received" fill={chartPrimary} radius={[4, 4, 0, 0]} />
                            <Bar dataKey="spent" name="Spent + Payroll" fill={AMBER} radius={[4, 4, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-[13.5px] font-extrabold text-[var(--text-primary)]">Unpaid customer deliveries</h3>
                        <span
                          className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tabular"
                          style={{
                            borderColor: "var(--sem-amber-bd)",
                            backgroundColor: "var(--sem-amber-bg)",
                            color: "var(--sem-amber-fg)",
                          }}
                        >
                          {metrics.money.pendingPayments.unpaidDeliveriesOpen.count} open (30d)
                        </span>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2.5">
                        <MiniStat
                          label={`Unpaid ${dayWord}`}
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
                            className="mt-2 inline-flex items-center gap-1 text-[11.5px] font-semibold hover:underline"
                            style={{ color: "var(--accent-ink)" }}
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
                                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-left text-[12px] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface-hover)]"
                                >
                                  <div className="min-w-0 truncate">
                                    <span className="font-semibold tabular" style={{ color: "var(--accent-ink)" }}>
                                      #{u.orderNumber}
                                    </span>{" "}
                                    <span className="text-[var(--text-secondary)]">{u.customerName}</span>
                                    <span className="ml-1.5 text-[10.5px] text-[var(--text-muted)]">{u.deliveredDay}</span>
                                  </div>
                                  <span className="shrink-0 font-semibold tabular" style={{ color: "var(--sem-amber-fg)" }}>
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
                  icon={FiLayers}
                  badge={
                    <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1 text-[11px] font-bold text-[var(--text-primary)]">
                      {metrics.darkStoreWork.workload.bagsHandledToday} bags scanned {dayWord}
                    </span>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <MiniStat
                      label="Garments processed"
                      value={metrics.darkStoreWork.workload.garmentsProcessedToday}
                      sub={`Pieces finished / delivered ${dayWord}`}
                    />
                    <MiniStat
                      label="Weight processed"
                      value={kgFmt(metrics.darkStoreWork.workload.weightProcessedTodayKg)}
                      sub={`Total kilos handled ${dayWord}`}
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
                          <div className="flex items-center gap-1.5">
                            <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">48-hour delivery time</h3>
                            <MetricFormulaEye
                              title="48h SLA rate"
                              formula="Within 48h ÷ (Within 48h + Late delivered) × 100"
                              calculation={`${metrics.darkStoreWork.sla48h.finishedWithin48h} ÷ ${slaTotalDelivered} = ${
                                metrics.darkStoreWork.sla48h.slaRatePct !== null
                                  ? `${metrics.darkStoreWork.sla48h.slaRatePct}%`
                                  : "—"
                              }`}
                              source={`IST delivered orders on ${selectedDate}`}
                              note={`Currently open >48h: ${metrics.darkStoreWork.sla48h.crossed48hOpen} active order(s).`}
                            />
                          </div>
                          <span className="text-[18px] font-bold tabular" style={{ color: "var(--accent-ink)" }}>
                            {metrics.darkStoreWork.sla48h.slaRatePct !== null
                              ? `${metrics.darkStoreWork.sla48h.slaRatePct}%`
                              : "—"}
                          </span>
                        </div>
                        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-[var(--bg-surface)]">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{ width: `${slaTotalDelivered > 0 ? slaWidthPct : 0}%`, backgroundColor: "var(--accent)" }}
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
                            className="rounded-lg border p-2 transition-opacity hover:opacity-90"
                            style={{
                              borderColor: "var(--sem-emerald-bd)",
                              backgroundColor: "var(--sem-emerald-bg)",
                            }}
                          >
                            <p className="text-[18px] font-bold tabular" style={{ color: "var(--sem-emerald-fg)" }}>
                              {metrics.darkStoreWork.sla48h.finishedWithin48h}
                            </p>
                            <p className="text-[10.5px] font-medium" style={{ color: "var(--sem-emerald-fg)" }}>Within 48h</p>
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
                            className="rounded-lg border p-2 transition-opacity hover:opacity-90"
                            style={{
                              borderColor: "var(--sem-amber-bd)",
                              backgroundColor: "var(--sem-amber-bg)",
                            }}
                          >
                            <p className="text-[18px] font-bold tabular" style={{ color: "var(--sem-amber-fg)" }}>
                              {metrics.darkStoreWork.sla48h.crossed48hDelivered}
                            </p>
                            <p className="text-[10.5px] font-medium" style={{ color: "var(--sem-amber-fg)" }}>Late delivered</p>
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
                            className="rounded-lg border p-2 transition-opacity hover:opacity-90"
                            style={{
                              borderColor: "var(--sem-rose-bd)",
                              backgroundColor: "var(--sem-rose-bg)",
                            }}
                          >
                            <p className="text-[18px] font-bold tabular" style={{ color: "var(--sem-rose-fg)" }}>
                              {metrics.darkStoreWork.sla48h.crossed48hOpen}
                            </p>
                            <p className="text-[10.5px] font-medium" style={{ color: "var(--sem-rose-fg)" }}>Open &gt;48h</p>
                          </button>
                        </div>
                        {Number(metrics.darkStoreWork.sla48h.slaUnmeasuredDelivered || 0) > 0 && (
                          <p className="mt-2.5 text-[11px] leading-snug text-[var(--text-muted)]">
                            {metrics.darkStoreWork.sla48h.slaUnmeasuredDelivered} delivered order{metrics.darkStoreWork.sla48h.slaUnmeasuredDelivered === 1 ? "" : "s"} excluded from 48h SLA (missing pickup/ready timestamp).
                          </p>
                        )}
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
                                    className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                                    style={
                                      inc.resolved
                                        ? { borderColor: "var(--sem-emerald-bd)", backgroundColor: "var(--sem-emerald-bg)", color: "var(--sem-emerald-fg)" }
                                        : { borderColor: "var(--sem-rose-bd)", backgroundColor: "var(--sem-rose-bg)", color: "var(--sem-rose-fg)" }
                                    }
                                  >
                                    {inc.resolved ? "Resolved" : "Open"}
                                  </span>
                                </div>
                                <p className="mt-0.5 line-clamp-2 text-[var(--text-muted)]">
                                  {inc.customerName && !String(inc.description || "").trim().toLowerCase().startsWith(String(inc.customerName).trim().toLowerCase())
                                    ? `${inc.customerName}: ${inc.description || inc.orderRef}`
                                    : (inc.description || inc.orderRef)}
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
                            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                            <XAxis dataKey="label" tick={{ fontSize: 10.5, fill: chartTickColor }} axisLine={false} tickLine={false} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                            <Tooltip content={<ChartTooltip />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="processedToday" name={isTodayView ? "Processed today" : `Processed ${formatDayShort(selectedDate)}`} fill={chartPrimary} radius={[4, 4, 0, 0]} />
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
                  icon={FiTruck}
                  badge={
                    <Link
                      to="/admin/riders"
                      className="console-btn-secondary inline-flex items-center gap-1.5 rounded-full !px-3 !py-1 !text-[11px]"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      <FiTruck size={12} /> Open Riders
                    </Link>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                    <MiniStat
                      label="Riders present"
                      value={`${metrics.riders.attendance.presentCount} / ${metrics.riders.attendance.totalActive}`}
                      sub={`${metrics.riders.attendance.absentCount} absent ${dayWord}`}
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
                          : `No rider wage data ${dayWord}`
                      }
                      formulaEye={
                        <MetricFormulaEye
                          title="Rider cost per stop"
                          formula="Rider daily wage accrual pool ÷ Completed stops (pickups + deliveries)"
                          calculation={`${inr(metrics.riders.deliveryCost.riderDailyWageTotal)} ÷ ${metrics.riders.deliveryCost.totalCompletedLegsToday} leg(s) = ${
                            metrics.riders.deliveryCost.riderCostPerOrder !== null
                              ? inrExact(metrics.riders.deliveryCost.riderCostPerOrder)
                              : "—"
                          }`}
                          source="Daily attendance accrual & completed rider legs"
                        />
                      }
                    />
                  </div>

                  {/* Present / Absent Chips */}
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <div
                      className="rounded-xl border p-3.5"
                      style={{
                        borderColor: "var(--sem-emerald-bd)",
                        backgroundColor: "var(--sem-emerald-bg)",
                      }}
                    >
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--sem-emerald-fg)" }}>
                        Present ({metrics.riders.attendance.presentCount})
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {metrics.riders.attendance.presentRiders.length === 0 ? (
                          <span className="text-[12px] text-[var(--text-muted)]">No rider check-ins yet.</span>
                        ) : (
                          metrics.riders.attendance.presentRiders.map((name) => (
                            <span
                              key={name}
                              className="rounded-full border bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11.5px] font-medium text-[var(--text-primary)]"
                              style={{ borderColor: "var(--sem-emerald-bd)" }}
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
                    <div
                      className="mt-4 rounded-xl border p-3.5"
                      style={{
                        borderColor: "var(--sem-rose-bd)",
                        backgroundColor: "var(--sem-rose-bg)",
                      }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12.5px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
                          {metrics.riders.attendance.unassignedOrdersCount} active order
                          {metrics.riders.attendance.unassignedOrdersCount === 1 ? "" : "s"} not assigned to a rider
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowUnassignedList((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11.5px] font-semibold hover:underline"
                          style={{ color: "var(--sem-rose-fg)" }}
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
                              className="flex w-full items-center justify-between gap-2 rounded-lg border bg-[var(--bg-surface)] px-3 py-2 text-left text-[12px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                              style={{ borderColor: "var(--sem-rose-bd)" }}
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-semibold tabular" style={{ color: "var(--accent-ink)" }}>
                                  #{u.orderNumber}
                                </span>{" "}
                                <span className="text-[var(--text-secondary)]">{u.customerName}</span>
                              </div>
                              <span
                                className="shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase"
                                style={{
                                  borderColor: "var(--sem-rose-bd)",
                                  backgroundColor: "var(--sem-rose-bg)",
                                  color: "var(--sem-rose-fg)",
                                }}
                              >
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
                              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartGridColor} />
                              <XAxis dataKey="name" tick={{ fontSize: 10.5, fill: chartTickColor }} axisLine={false} tickLine={false} />
                              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                              <Tooltip content={<ChartTooltip />} />
                              <Legend wrapperStyle={{ fontSize: 11 }} />
                              <Bar dataKey="pickupsDone" name="Pickups" fill={chartPrimary} radius={[4, 4, 0, 0]} />
                              <Bar dataKey="deliveriesDone" name="Deliveries" fill={EMERALD} radius={[4, 4, 0, 0]} />
                              <Bar dataKey="lateOrMissedSlots" name="Late / missed" fill={ROSE} radius={[4, 4, 0, 0]} />
                            </BarChart>
                          </ResponsiveContainer>
                        </div>
                      )}
                    </div>

                    {/* EV Power Meter / Cost per Order */}
                    <div className="console-hero-aura flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] p-4 console-surface-sheen">
                      <div>
                        <div className="flex items-center gap-2" style={{ color: "var(--accent-ink)" }}>
                          <FiZap size={15} />
                          <span className="text-[11px] font-semibold uppercase tracking-[0.08em]">
                            EV power meter
                          </span>
                        </div>
                        <p className="mt-2 text-[12.5px] text-[var(--text-secondary)]">
                          Plug in {isTodayView ? "today's" : `${formatDayShort(selectedDate)}'s`} charging bill to split the juice per stop alongside rider wage cost.
                        </p>
                        <div className="mt-3">
                          <label className="mb-1 block text-[11px] font-semibold text-[var(--text-muted)]">
                            Electricity / charging {dayWord} (₹)
                          </label>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            inputMode="decimal"
                            value={evElectricityInput}
                            onChange={(e) => setEvElectricityInput(e.target.value)}
                            placeholder="e.g. 180"
                            className="console-input tabular !text-[14px] !font-semibold"
                          />
                        </div>
                      </div>
                      <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                            Combined cost / stop
                            <MetricFormulaEye
                              title="Combined cost per stop"
                              formula="(Rider daily wage pool + EV charging bill) ÷ Completed legs"
                              calculation={`(${inr(metrics.riders.deliveryCost.riderDailyWageTotal)} + ${inr(hasEvAmount ? evAmount : 0)}) ÷ ${metrics.riders.deliveryCost.totalCompletedLegsToday} = ${
                                combinedCostPerStop !== null ? inrExact(combinedCostPerStop) : "—"
                              }`}
                              source="Live EV calculator + daily rider accrual"
                            />
                          </span>
                          <span className="font-display text-[24px] font-bold tabular" style={{ color: "var(--accent-ink)" }}>
                            {combinedCostPerStop !== null ? inrExact(combinedCostPerStop) : "—"}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          {metrics.riders.deliveryCost.totalCompletedLegsToday > 0
                            ? `Across ${metrics.riders.deliveryCost.totalCompletedLegsToday} completed leg${metrics.riders.deliveryCost.totalCompletedLegsToday === 1 ? "" : "s"} ${selectedDate === todayStr ? "today" : `on ${selectedDate}`}`
                            : `Waiting for completed stops ${selectedDate === todayStr ? "today" : `on ${selectedDate}`}`}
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
                          <tbody className="divide-y divide-[var(--border-hairline)]">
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
                                className="cursor-pointer transition-colors hover:bg-[var(--bg-surface-hover)]"
                              >
                                <td className="px-4 py-2.5 font-semibold" style={{ color: "var(--accent-ink)" }}>
                                  {r.name}
                                </td>
                                <td className="px-4 py-2.5">
                                  <span
                                    className="inline-flex rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                                    style={
                                      r.present
                                        ? { borderColor: "var(--sem-emerald-bd)", backgroundColor: "var(--sem-emerald-bg)", color: "var(--sem-emerald-fg)" }
                                        : { borderColor: "var(--sem-slate-bd)", backgroundColor: "var(--sem-slate-bg)", color: "var(--sem-slate-fg)" }
                                    }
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
                            className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-3 text-left transition-colors active:scale-[0.99] hover:border-[var(--accent-border)]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[13.5px] font-extrabold text-[var(--text-primary)]">{r.name}</span>
                              <span
                                className="rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                                style={
                                  r.present
                                    ? { borderColor: "var(--sem-emerald-bd)", backgroundColor: "var(--sem-emerald-bg)", color: "var(--sem-emerald-fg)" }
                                    : { borderColor: "var(--sem-slate-bd)", backgroundColor: "var(--sem-slate-bg)", color: "var(--sem-slate-fg)" }
                                }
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
                  icon={FiMessageSquare}
                  badge={
                    <button
                      type="button"
                      onClick={() => navigate("/admin", { state: { initialTab: "issues" } })}
                      className="console-btn-secondary rounded-full !px-3 !py-1 !text-[11px]"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      Open Issue Tracker
                    </button>
                  }
                >
                  <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                    <MiniStat
                      label={`Received ${dayWord}`}
                      value={metrics.customerIssues.totals.receivedToday}
                      sub="New complaints"
                    />
                    <MiniStat
                      label={`Solved ${dayWord}`}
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
                      formulaEye={
                        <MetricFormulaEye
                          title="Andes Pass 120-min SLA"
                          formula="Pass holder tickets solved ≤ 120 min vs breached (>120 min) & open"
                          calculation={`${metrics.customerIssues.totals.passSla.solvedWithin120m} on time · ${metrics.customerIssues.totals.passSla.breached120m} breached · ${metrics.customerIssues.totals.passSla.openPassIssues} open`}
                          source="Andes Pass priority complaint queue"
                          note="Resolution window measures ticket created → resolved timestamp."
                        />
                      }
                    />
                    <MiniStat
                      label="Refunds & credits"
                      value={inr(metrics.customerIssues.refundsAndCreditsToday.totalAmount)}
                      sub={`${metrics.customerIssues.refundsAndCreditsToday.count} issued ${dayWord}`}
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
                            <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={chartGridColor} />
                            <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: chartTickColor }} axisLine={false} tickLine={false} />
                            <YAxis
                              type="category"
                              dataKey="label"
                              width={126}
                              tick={{ fontSize: 11, fill: chartTickPrimary }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip content={<ChartTooltip />} />
                            <Legend wrapperStyle={{ fontSize: 11 }} />
                            <Bar dataKey="todayCount" name={isTodayView ? "Today" : formatDayShort(selectedDate)} fill={chartPrimary} radius={[0, 4, 4, 0]} />
                            <Bar dataKey="openCount" name="Open now" fill={ROSE} radius={[0, 4, 4, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>

                      {metrics.customerIssues.refundsAndCreditsToday.items.length > 0 && (
                        <div className="mt-4 border-t border-[var(--border-hairline)] pt-3">
                          <p className="mb-2 text-[11.5px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                            Refunds &amp; wallet credits {dayWord}
                          </p>
                          <div className="space-y-1.5">
                            {metrics.customerIssues.refundsAndCreditsToday.items.map((rf) => (
                              <button
                                type="button"
                                key={rf.id}
                                onClick={() => openOrderEditor(rf.id)}
                                className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-left text-[12px] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface-hover)]"
                              >
                                <span className="truncate text-[var(--text-secondary)]">
                                  <b className="tabular" style={{ color: "var(--accent-ink)" }}>#{rf.orderNumber}</b> · {rf.customerName}{" "}
                                  <span className="text-[11px] text-[var(--text-muted)]">({rf.channel})</span>
                                </span>
                                <span className="shrink-0 font-semibold tabular" style={{ color: "var(--sem-rose-fg)" }}>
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
                                    {cb.orderNumber && !/missing/i.test(String(cb.orderNumber)) && (() => {
                                      const cleanRef = String(cb.orderNumber).replace(/^#/, "").trim();
                                      const displayRef = /^\d+$/.test(cleanRef) ? `#${cleanRef}` : `Ref ${cleanRef}`;
                                      return (
                                        <span className="text-[11px] font-semibold text-[var(--text-muted)]">
                                          {displayRef}
                                        </span>
                                      );
                                    })()}
                                    {cb.isPassHolder && (
                                      <span
                                        className="rounded-full border px-2 py-0.5 text-[9.5px] font-semibold uppercase tracking-wider"
                                        style={{
                                          borderColor: "var(--sem-violet-bd)",
                                          backgroundColor: "var(--sem-violet-bg)",
                                          color: "var(--sem-violet-fg)",
                                        }}
                                      >
                                        Pass
                                      </span>
                                    )}
                                    {cb.stars !== null ? (
                                      <span
                                        className="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                                        style={{
                                          borderColor: "var(--sem-rose-bd)",
                                          backgroundColor: "var(--sem-rose-bg)",
                                          color: "var(--sem-rose-fg)",
                                        }}
                                      >
                                        <FiStar size={10} /> {cb.stars}/5
                                      </span>
                                    ) : (
                                      <span
                                        className="inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                                        style={{
                                          borderColor: "var(--sem-amber-bd)",
                                          backgroundColor: "var(--sem-amber-bg)",
                                          color: "var(--sem-amber-fg)",
                                        }}
                                      >
                                        <FiAlertCircle size={10} /> Complaint
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-1 line-clamp-2 text-[12px] text-[var(--text-secondary)]">
                                    {String(cb.comment || "").replace(/^#?missing\s+(order|item)\s*[:\-–—]?\s*/i, "").trim() || "Follow-up requested"}
                                  </p>
                                  <p className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">{cb.date}</p>
                                </div>
                                <div className="flex shrink-0 items-center gap-1.5">
                                  {cb.source === "review" && String(cb.id).startsWith("rev_") && (
                                    <button
                                      type="button"
                                      onClick={() => openOrderEditor(String(cb.id).slice(4))}
                                      className="console-btn-secondary !px-2.5 !py-1.5 !text-[11px]"
                                    >
                                      Order <FiArrowRight size={11} />
                                    </button>
                                  )}
                                  {cb.phone && (
                                    <a
                                      href={`tel:${cb.phone}`}
                                      className="console-btn-primary shrink-0 !px-2.5 !py-1.5 !text-[11px]"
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
        </StoreScopeGate>
      </main>
      <ChecklistDrilldownDrawer
        drilldown={drilldown}
        onClose={() => setDrilldown(null)}
        onOpenOrder={openOrderEditor}
      />
    </div>
  );
}
