import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiActivity,
  FiAlertTriangle,
  FiChevronDown,
  FiChevronUp,
  FiClock,
  FiDownload,
  FiFilter,
  FiLayers,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiUser,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { ConsoleSkeleton, RollingNumber, StatusPill } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import {
  classifyLogPortal,
  filterActivityEntries,
  INITIAL_VISIBLE_COUNT,
  VISIBLE_STEP,
} from "../utils/activityLogFilters";
import { fetchUnifiedActivityFeed, formatActivityAction, formatBucketLabel, formatDeviceVia, formatSourceCollection } from "../utils/staffActivityLog";
import { downloadCsvFile, downloadExcelFile } from "../utils/walletExport";

export { classifyLogPortal };

const PORTAL_BUCKET_META = {
  b2b: { label: "Admin Portal", tone: "emerald" },
  manager: { label: "Manager Dashboard", tone: "blue" },
  store_app: { label: "Store App", tone: "amber" },
  rider_app: { label: "Rider App", tone: "slate" },
  system: { label: "System / Functions", tone: "violet" },
};

const PORTAL_META = {
  b2b: { label: "Admin Portal", tone: "emerald" },
  manager: { label: "Manager Dashboard", tone: "blue" },
  store_app: { label: "Store App", tone: "amber" },
  admin_functions: { label: "System / Functions", tone: "violet" },
  floor_bags: { label: "Floor & Bags", tone: "blue" },
  rider_app: { label: "Rider App", tone: "slate" },
  system: { label: "System / Functions", tone: "violet" },
};

const CATEGORY_META = {
  orders: { label: "Orders & Status", tone: "blue" },
  cancellations_deletions: { label: "Cancellations & Deletions", tone: "rose" },
  riders: { label: "Riders & Dispatch", tone: "blue" },
  dark_store_bags: { label: "Dark Store & Bags", tone: "emerald" },
  staff_auth: { label: "Staff & Auth", tone: "violet" },
  money_subs: { label: "Money / Wallets / Subs", tone: "amber" },
  settings: { label: "Services & Settings", tone: "slate" },
  security: { label: "Security Alerts", tone: "rose" },
};

function fmtActionLabel(action) {
  return formatActivityAction(action);
}

function fmtIst(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function todayIstStartMs() {
  const nowIst = new Date(Date.now() + 5.5 * 3600_000);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth();
  const d = nowIst.getUTCDate();
  return Date.UTC(y, m, d) - 5.5 * 3600_000;
}

function safePrettyJson(obj) {
  try {
    return JSON.stringify(obj, null, 2);
  } catch {
    return String(obj);
  }
}

export default function AdminActivityLog() {
  const { client, logout, hasAdminPermissions, permissions } = useHostelAuth();
  const navigate = useNavigate();

  const canExport = Boolean(permissions?.canExportData || hasAdminPermissions);
  const canReadStaffAudit =
    Boolean(hasAdminPermissions) ||
    client?.role === "admin" ||
    client?.role === "developer" ||
    Boolean(permissions?.canManageStaff);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [entries, setEntries] = useState([]);
  const [sources, setSources] = useState({});
  const [loading, setLoading] = useState(true);
  const [loadingPhase, setLoadingPhase] = useState("initial"); // initial | refresh | full_history | floor_bags | ""
  const [historyMode, setHistoryMode] = useState("quick"); // quick | full
  const [includeFloorAndBags, setIncludeFloorAndBags] = useState(false);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_COUNT);
  const [expandedId, setExpandedId] = useState(null);
  const requestSeqRef = useRef(0);
  const hasLoadedOnceRef = useRef(false);

  const [search, setSearch] = useState("");
  const [portalFilter, setPortalFilter] = useUrlState("portal", "all");
  const [categoryFilter, setCategoryFilter] = useUrlState("cat", "all");
  const [roleFilter, setRoleFilter] = useUrlState("role", "all");
  const [actorFilter, setActorFilter] = useUrlState("actor", "all");
  const [datePreset, setDatePreset] = useUrlState("range", "all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const loadFeed = useCallback(
    async ({ force = false, mode = "quick", phase = "initial" } = {}) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setLoadingPhase(phase);
      try {
        const res = await fetchUnifiedActivityFeed({
          force,
          includeFloorAndBags,
          includeStaffAdminAudit: canReadStaffAudit,
          mode,
        });
        if (seq !== requestSeqRef.current) return;
        hasLoadedOnceRef.current = true;
        setEntries(res.entries || []);
        setSources(res.sources || {});
        setHistoryMode(res.mode === "full" ? "full" : "quick");
      } catch (err) {
        console.warn("Could not load unified activity feed:", err);
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          setLoadingPhase("");
        }
      }
    },
    [includeFloorAndBags, canReadStaffAudit]
  );

  useEffect(() => {
    const phase = hasLoadedOnceRef.current ? "floor_bags" : "initial";
    loadFeed({ force: false, mode: "quick", phase });
  }, [loadFeed]);

  const actors = useMemo(() => {
    const map = new Map();
    for (const e of entries) {
      const key = String(e.by || "").trim();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, { key, label: e.byName && e.byName !== key ? `${e.byName} (${key})` : key });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [entries]);

  const {
    filtered,
    activePortalCounts: portalCounts,
    allPortalCounts,
    hasNonPortalFilter,
  } = useMemo(
    () =>
      filterActivityEntries(entries, {
        search,
        categoryFilter,
        roleFilter,
        actorFilter,
        datePreset,
        dateFrom,
        dateTo,
        portalFilter,
        todayStartMs: todayIstStartMs(),
        formatAction: fmtActionLabel,
      }),
    [entries, search, portalFilter, categoryFilter, roleFilter, actorFilter, datePreset, dateFrom, dateTo]
  );

  // Automatically hydrate full history whenever a non-portal filter or search is active so older matches (e.g. Security Alerts) are never missed.
  useEffect(() => {
    if (!loading && historyMode === "quick" && hasNonPortalFilter) {
      loadFeed({ force: false, mode: "full", phase: "full_history" });
    }
  }, [loading, historyMode, hasNonPortalFilter, loadFeed]);

  const shown = filtered.slice(0, visibleCount);
  const failedSources = Object.entries(sources).filter(([, ok]) => ok === false).map(([k]) => k);

  const activeFilterChips = useMemo(() => {
    const chips = [];
    if (categoryFilter !== "all") {
      chips.push(`Category: ${CATEGORY_META[categoryFilter]?.label || categoryFilter}`);
    }
    if (roleFilter !== "all") chips.push(`Role: ${roleFilter}`);
    if (actorFilter !== "all") chips.push(`Actor: ${actorFilter}`);
    if (datePreset !== "all") {
      const dateLabels = { today: "Today", "7d": "Last 7 days", "30d": "Last 30 days", custom: `${dateFrom || "…"} to ${dateTo || "…"}` };
      chips.push(`Date: ${dateLabels[datePreset] || datePreset}`);
    }
    if (search.trim()) chips.push(`Search: "${search.trim()}"`);
    return chips;
  }, [categoryFilter, roleFilter, actorFilter, datePreset, dateFrom, dateTo, search]);

  const loadingMessage =
    loadingPhase === "full_history"
      ? "Loading full audit history..."
      : loadingPhase === "floor_bags"
        ? "Loading Floor & Bags logs..."
        : loadingPhase === "refresh"
          ? "Refreshing live activity logs..."
          : "Loading recent activity logs...";

  const exportRows = () => {
    const headers = ["Time (IST)", "Actor", "Name", "Role", "Portal Bucket", "Raw Portal", "Category", "Action", "Details", "Source", "Device"];
    const rows = filtered.map((e) => [
      fmtIst(e.atMs),
      e.by,
      e.byName,
      e.byRole,
      PORTAL_BUCKET_META[classifyLogPortal(e)]?.label || "System / Functions",
      PORTAL_META[e.portal]?.label || e.portal,
      CATEGORY_META[e.category]?.label || e.category,
      fmtActionLabel(e.action),
      e.details,
      e.sourceCollection,
      e.device,
    ]);
    return { headers, rows };
  };

  const handleExportCsv = () => {
    const { headers, rows } = exportRows();
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(`andes_activity_log_${stamp}.csv`, [headers, ...rows]);
  };

  const handleExportXlsx = async () => {
    const { headers, rows } = exportRows();
    const stamp = new Date().toISOString().slice(0, 10);
    await downloadExcelFile(`andes_activity_log_${stamp}.xlsx`, [{ name: "Activity Log", rows: [headers, ...rows] }]);
  };

  const clearNonPortalFilters = () => {
    setSearch("");
    setCategoryFilter("all");
    setRoleFilter("all");
    setActorFilter("all");
    setDatePreset("all");
    setDateFrom("");
    setDateTo("");
    setVisibleCount(INITIAL_VISIBLE_COUNT);
  };

  const clearFilters = () => {
    clearNonPortalFilters();
    setPortalFilter("all");
  };

  const bucketCards = [
    {
      key: "all",
      label: hasNonPortalFilter ? "Matching Events" : "Total Events",
      value: portalCounts.totalCount,
      sub: hasNonPortalFilter
        ? `of ${allPortalCounts.totalCount} loaded`
        : historyMode === "quick"
          ? "Latest quick batch"
          : "All portals combined",
      color: "var(--text-muted)",
    },
    {
      key: "b2b",
      label: "Admin Portal",
      value: portalCounts.adminCount,
      sub: hasNonPortalFilter ? `of ${allPortalCounts.adminCount} total` : "Admin web actions",
      color: "var(--sem-emerald-fg)",
    },
    {
      key: "manager",
      label: "Manager Dashboard",
      value: portalCounts.managerCount,
      sub: hasNonPortalFilter ? `of ${allPortalCounts.managerCount} total` : "Manager web actions",
      color: "var(--accent-ink)",
    },
    {
      key: "store_app",
      label: "Store App",
      value: portalCounts.storeAppCount,
      sub: hasNonPortalFilter ? `of ${allPortalCounts.storeAppCount} total` : "Dark store app events",
      color: "var(--sem-amber-fg)",
    },
    {
      key: "rider_app",
      label: "Rider App",
      value: portalCounts.riderAppCount,
      sub: hasNonPortalFilter ? `of ${allPortalCounts.riderAppCount} total` : "Rider deliveries & pings",
      color: "var(--sem-slate-fg)",
    },
    {
      key: "system",
      label: "System / Functions",
      value: portalCounts.systemCount,
      sub: hasNonPortalFilter ? `of ${allPortalCounts.systemCount} total` : "Automated server events",
      color: "var(--sem-violet-fg)",
    },
  ];

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="activityLog"
        setActiveTab={(key) => navigate("/admin", { state: { initialTab: key } })}
        user={client}
        onLogout={logout}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Activity & Audit Log"
          subtitle="Complete unified audit trail across all portals. Every event belongs to exactly one portal bucket so counters sum strictly to total."
          hideStoreSwitcher
          onMenuClick={() => setMobileOpen(true)}
          actions={
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setIncludeFloorAndBags((v) => !v)}
                className={
                  includeFloorAndBags
                    ? "console-btn-primary h-8 whitespace-nowrap px-2.5 text-[12px]"
                    : "console-btn-secondary h-8 whitespace-nowrap px-2.5 text-[12px]"
                }
              >
                <FiLayers size={13} />
                <span className="hidden sm:inline">{includeFloorAndBags ? "Floor & Bags: ON" : "Floor & Bags"}</span>
              </button>
              {canExport && (
                <>
                  <button
                    type="button"
                    disabled={!filtered.length}
                    onClick={handleExportCsv}
                    className="console-btn-secondary hidden h-8 px-2.5 text-[12px] sm:inline-flex"
                  >
                    <FiDownload size={12.5} /> CSV
                  </button>
                  <button
                    type="button"
                    disabled={!filtered.length}
                    onClick={handleExportXlsx}
                    className="console-btn-secondary hidden h-8 px-2.5 text-[12px] sm:inline-flex"
                  >
                    <FiDownload size={12.5} /> Excel
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={loading}
                onClick={() => loadFeed({ force: true, mode: historyMode, phase: "refresh" })}
                className="console-btn-primary h-8 whitespace-nowrap px-3 text-[12px]"
              >
                <FiRefreshCw className={loading ? "animate-spin" : ""} size={12.5} />
                <span className="hidden sm:inline">{loading ? "Loading..." : "Refresh"}</span>
              </button>
            </div>
          }
        />

        {/* Hairline Mutually Exclusive Portal Counter Band */}
        <section className="console-band console-hero-aura hairline-t">
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0">
            {bucketCards.map((card, idx) => {
              const isAll = card.key === "all";
              const isSelected = isAll ? portalFilter === "all" : portalFilter === card.key;
              return (
                  <button
                  key={card.key}
                  type="button"
                  onClick={() => {
                    setPortalFilter(isAll ? "all" : portalFilter === card.key ? "all" : card.key);
                    setVisibleCount(INITIAL_VISIBLE_COUNT);
                  }}
                  className={`px-4 py-3.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)] lg:px-5 lg:py-4 ${
                    idx === 0 ? "col-span-2 sm:col-span-1" : ""
                  } ${isSelected && !isAll ? "bg-[var(--accent-soft)]/50" : ""}`}
                >
                  <p
                    className="text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                    style={{ color: card.color }}
                  >
                    {card.label}
                  </p>
                  {loading && entries.length === 0 ? (
                    <div className="console-skeleton mt-2 h-7 w-16 rounded-md" />
                  ) : (
                    <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                      <RollingNumber value={card.value} />
                    </p>
                  )}
                  <p className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>{loading && entries.length === 0 ? "Loading..." : card.sub}</span>
                    {isSelected && !isAll && (
                      <span className="font-semibold text-[var(--accent-ink)]">Active</span>
                    )}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Filter Toolbar */}
        <section className="console-band space-y-2.5 px-4 py-3 lg:px-6">
          {failedSources.length > 0 && (
            <div
              className="flex items-center gap-2 rounded-lg border px-3.5 py-2 text-[12px] font-medium"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
                color: "var(--sem-amber-fg)",
              }}
            >
              <FiAlertTriangle size={14} className="shrink-0" />
              <span>Some audit streams could not be loaded: {failedSources.join(", ")}. Showing available entries.</span>
            </div>
          )}

          {hasNonPortalFilter && (
            <div
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-[12px]"
              style={{
                backgroundColor: "var(--accent-soft)",
                borderColor: "var(--accent-border)",
                color: "var(--accent-ink)",
              }}
            >
              <div className="flex flex-wrap items-center gap-1.5">
                <FiFilter size={13} className="shrink-0" />
                <span className="font-semibold">Filtered:</span>
                <span>{activeFilterChips.join(" · ")}</span>
                <span className="opacity-80">
                  ({filtered.length} matching of {allPortalCounts.totalCount} loaded)
                </span>
              </div>
              <button
                type="button"
                onClick={clearNonPortalFilters}
                className="console-btn-secondary h-7 whitespace-nowrap px-2.5 text-[11.5px]"
              >
                <FiX size={12} /> Show all {allPortalCounts.totalCount} events
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <FiSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={13.5} />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setVisibleCount(INITIAL_VISIBLE_COUNT);
                }}
                placeholder="Search email, name, order #, bag code, reason, action, or details…"
                className="console-input py-1.5 pl-8 text-[12.5px]"
              />
            </div>
            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setVisibleCount(INITIAL_VISIBLE_COUNT);
              }}
              className="console-input w-auto py-1.5 px-2.5 text-[12px]"
            >
              <option value="all">All Categories</option>
              {Object.entries(CATEGORY_META).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            <select
              value={roleFilter}
              onChange={(e) => {
                setRoleFilter(e.target.value);
                setVisibleCount(INITIAL_VISIBLE_COUNT);
              }}
              className="console-input w-auto py-1.5 px-2.5 text-[12px]"
            >
              <option value="all">All Roles</option>
              <option value="admin">Admin</option>
              <option value="developer">Developer</option>
              <option value="manager">Manager</option>
              <option value="ops">Ops</option>
              <option value="finance">Finance</option>
              <option value="worker">Floor Worker</option>
            </select>
            <select
              value={actorFilter}
              onChange={(e) => {
                setActorFilter(e.target.value);
                setVisibleCount(INITIAL_VISIBLE_COUNT);
              }}
              className="console-input w-auto max-w-[210px] py-1.5 px-2.5 text-[12px]"
            >
              <option value="all">All Actors ({actors.length})</option>
              {actors.map((a) => (
                <option key={a.key} value={a.key}>{a.label}</option>
              ))}
            </select>
            <select
              value={datePreset}
              onChange={(e) => {
                setDatePreset(e.target.value);
                setVisibleCount(INITIAL_VISIBLE_COUNT);
              }}
              className="console-input w-auto py-1.5 px-2.5 text-[12px]"
            >
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="custom">Custom range</option>
            </select>
            {(search || portalFilter !== "all" || categoryFilter !== "all" || roleFilter !== "all" || actorFilter !== "all" || datePreset !== "all") && (
              <button type="button" onClick={clearFilters} className="console-btn-secondary py-1.5 px-2.5 text-[12px]">
                <FiX size={12} /> Clear
              </button>
            )}
          </div>

          {datePreset === "custom" && (
            <div className="flex flex-wrap items-center gap-2 text-[12px]">
              <label className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                From
                <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="console-input tabular w-auto py-1 px-2 text-[12px]" />
              </label>
              <label className="flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
                To
                <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="console-input tabular w-auto py-1 px-2 text-[12px]" />
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">
                <FiFilter size={11} /> Portal
              </span>
              {[
                ["all", `All (${portalCounts.totalCount})`],
                ["b2b", `Admin Portal (${portalCounts.adminCount})`],
                ["manager", `Manager (${portalCounts.managerCount})`],
                ["store_app", `Store App (${portalCounts.storeAppCount})`],
                ["rider_app", `Rider App (${portalCounts.riderAppCount})`],
                ["system", `System (${portalCounts.systemCount})`],
                ...(includeFloorAndBags ? [["floor_bags", "Floor & Bags"]] : []),
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setPortalFilter(key);
                    setVisibleCount(INITIAL_VISIBLE_COUNT);
                  }}
                  className={`tabular rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition-colors ${
                    portalFilter === key
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {historyMode === "quick" && !loading && (
                <button
                  type="button"
                  onClick={() => loadFeed({ force: false, mode: "full", phase: "full_history" })}
                  className="console-btn-secondary h-7 whitespace-nowrap px-2.5 text-[11.5px]"
                >
                  <FiClock size={11.5} /> Load full history
                </button>
              )}
              <StatusPill
                tone="blue"
                label={
                  hasNonPortalFilter
                    ? `${filtered.length} matching · ${allPortalCounts.totalCount} loaded`
                    : `${shown.length} of ${filtered.length} shown${historyMode === "quick" ? " (quick)" : ""}`
                }
                size="xs"
              />
            </div>
          </div>
        </section>

        {/* Audit Feed */}
        <div className="flex-1 space-y-3 px-4 py-4 lg:px-6 lg:py-5">
          {loading && (
            <div
              className="console-card overflow-hidden"
              role="status"
              aria-live="polite"
            >
              <div className="flex items-center gap-2.5 px-4 py-2.5 text-[12px] font-medium text-[var(--text-secondary)]">
                <FiRefreshCw className="animate-spin text-[var(--accent-ink)]" size={13} />
                <span>{loadingMessage}</span>
              </div>
              <div className="h-1 w-full bg-[var(--bg-surface-2)]">
                <div className="h-full w-2/5 animate-pulse rounded-full bg-[var(--accent-ink)]/70" />
              </div>
            </div>
          )}

          {loading && entries.length === 0 ? (
            <>
              <div className="hidden lg:block">
                <ConsoleSkeleton variant="table" rows={6} />
              </div>
              <div className="lg:hidden">
                <ConsoleSkeleton variant="cards" rows={4} />
              </div>
            </>
          ) : (
            <div className={loading ? "space-y-3 opacity-70 transition-opacity" : "space-y-3 transition-opacity"}>
              {/* Desktop Table */}
              <div className="console-card hidden overflow-hidden lg:block">
                <div className="console-table-wrap">
                  <table className="console-table">
                    <thead>
                      <tr>
                        <th>Time (IST)</th>
                        <th>Actor &amp; Role</th>
                        <th>Portal Bucket</th>
                        <th>Action</th>
                        <th>Details</th>
                        <th className="w-10 text-right" />
                      </tr>
                    </thead>
                    <tbody>
                      {shown.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-12 text-center text-[var(--text-muted)]">
                            <div className="mx-auto max-w-md space-y-2.5">
                              <p className="font-medium text-[var(--text-primary)]">
                                {entries.length === 0
                                  ? "No activity entries loaded yet."
                                  : hasNonPortalFilter && portalFilter !== "all"
                                    ? `No ${CATEGORY_META[categoryFilter]?.label || "matching"} events in ${PORTAL_BUCKET_META[portalFilter]?.label || "this portal"}.`
                                    : "No matching activity entries found."}
                              </p>
                              {entries.length > 0 && hasNonPortalFilter && (
                                <p className="text-[12px] text-[var(--text-muted)]">
                                  {allPortalCounts.totalCount} total events are loaded across all categories
                                  {portalFilter !== "all" && portalCounts.totalCount > 0
                                    ? ` (${portalCounts.totalCount} match your filter in other portals).`
                                    : "."}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                                {(hasNonPortalFilter || portalFilter !== "all") && (
                                  <button type="button" onClick={clearFilters} className="console-btn-primary h-8 px-3 text-[12px]">
                                    Show all {allPortalCounts.totalCount} events
                                  </button>
                                )}
                                {historyMode === "quick" && !loading && (
                                  <button
                                    type="button"
                                    onClick={() => loadFeed({ force: false, mode: "full", phase: "full_history" })}
                                    className="console-btn-secondary h-8 px-3 text-[12px]"
                                  >
                                    Load full history
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        shown.map((e) => {
                          const bucket = classifyLogPortal(e);
                          const pMeta = PORTAL_BUCKET_META[bucket] || PORTAL_BUCKET_META.system;
                          const cMeta = CATEGORY_META[e.category] || CATEGORY_META.settings;
                          const isOpen = expandedId === e.id;
                          const hasMeta = e.metadata && Object.keys(e.metadata).length > 0;
                          return (
                            <Fragment key={e.id}>
                              <tr
                                onClick={() => setExpandedId(isOpen ? null : e.id)}
                                className="cursor-pointer"
                              >
                                <td className="tabular whitespace-nowrap text-[var(--text-muted)]">
                                  <span className="inline-flex items-center gap-1">
                                    <FiClock size={11} /> {fmtIst(e.atMs)}
                                  </span>
                                </td>
                                <td>
                                  <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                                    <FiUser size={11} className="text-[var(--text-subtle)]" />
                                    <span>{e.byName || e.by}</span>
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                                    {e.byName && e.byName !== e.by && <span>{e.by}</span>}
                                    {e.byRole && (
                                      <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-[1px] text-[10px] font-semibold uppercase text-[var(--text-secondary)]">
                                        {e.byRole}
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="whitespace-nowrap">
                                  <StatusPill tone={pMeta.tone} label={pMeta.label} size="xs" />
                                </td>
                                <td className="whitespace-nowrap">
                                  <StatusPill tone={cMeta.tone} label={fmtActionLabel(e.action)} size="xs" />
                                </td>
                                <td className="max-w-[440px] text-[var(--text-secondary)]">
                                  <p className="line-clamp-2">{e.details}</p>
                                </td>
                                <td className="text-right text-[var(--text-subtle)]">
                                  {hasMeta || e.device ? (isOpen ? <FiChevronUp size={15} /> : <FiChevronDown size={15} />) : null}
                                </td>
                              </tr>
                              {isOpen && (
                                <tr>
                                  <td colSpan={6} className="bg-[var(--bg-surface-2)] px-5 py-3">
                                    <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 text-[11.5px]">
                                      <div className="flex flex-wrap items-center gap-3 text-[var(--text-secondary)]">
                                        <span><strong>Category:</strong> {cMeta.label}</span>
                                        <span><strong>Raw Portal:</strong> {formatBucketLabel(e.portal) || "System"}</span>
                                        <span><strong>Source:</strong> {formatSourceCollection(e.sourceCollection)}</span>
                                        {e.device && <span><strong>Device:</strong> {formatDeviceVia(e.device)}</span>}
                                        <span className="tabular font-mono"><strong>ID:</strong> {e.id}</span>
                                      </div>
                                      <div className="text-[var(--text-primary)]"><strong>Full Details:</strong> {e.details}</div>
                                      {(() => {
                                        const entryChanges = Array.isArray(e.changes)
                                          ? e.changes
                                          : Array.isArray(e.metadata?.changes)
                                          ? e.metadata.changes
                                          : [];
                                        if (entryChanges.length === 0) return null;
                                        return (
                                          <div className="flex flex-wrap gap-1.5 pt-1">
                                            {entryChanges.map((c, ci) => (
                                              <span
                                                key={ci}
                                                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)]"
                                              >
                                                {c.label || c.field}: {c.from === null || c.from === undefined || c.from === "" ? "—" : String(c.from)} → {c.to === null || c.to === undefined || c.to === "" ? "—" : String(c.to)}
                                              </span>
                                            ))}
                                          </div>
                                        );
                                      })()}
                                      {hasMeta && (
                                        <pre className="console-scroll max-h-56 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[#0a0f1c] p-3 text-[10.5px] leading-relaxed text-slate-100">
                                          {safePrettyJson(e.metadata)}
                                        </pre>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )}
                            </Fragment>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Mobile Cards */}
              <div className="space-y-2.5 lg:hidden">
                {shown.length === 0 ? (
                  <div className="console-card space-y-2.5 p-8 text-center text-[12.5px] text-[var(--text-muted)]">
                    <p className="font-medium text-[var(--text-primary)]">
                      {entries.length === 0
                        ? "No activity entries loaded yet."
                        : hasNonPortalFilter && portalFilter !== "all"
                          ? `No matching events in ${PORTAL_BUCKET_META[portalFilter]?.label || "this portal"}.`
                          : "No matching activity entries."}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {(hasNonPortalFilter || portalFilter !== "all") && (
                        <button type="button" onClick={clearFilters} className="console-btn-primary h-8 px-3 text-[12px]">
                          Show all {allPortalCounts.totalCount} events
                        </button>
                      )}
                      {historyMode === "quick" && !loading && (
                        <button
                          type="button"
                          onClick={() => loadFeed({ force: false, mode: "full", phase: "full_history" })}
                          className="console-btn-secondary h-8 px-3 text-[12px]"
                        >
                          Load full history
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  shown.map((e) => {
                    const pMeta = PORTAL_BUCKET_META[classifyLogPortal(e)] || PORTAL_BUCKET_META.system;
                    const cMeta = CATEGORY_META[e.category] || CATEGORY_META.settings;
                    const isOpen = expandedId === e.id;
                    return (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => setExpandedId(isOpen ? null : e.id)}
                        className="console-card block w-full p-3.5 text-left"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <StatusPill tone={cMeta.tone} label={fmtActionLabel(e.action)} size="xs" />
                          <StatusPill tone={pMeta.tone} label={pMeta.label} size="xs" />
                        </div>
                        <p className="mt-2 text-[12.5px] font-medium leading-snug text-[var(--text-primary)]">{e.details}</p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
                          <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-secondary)]">
                            <FiShield size={10} /> {e.byName || e.by}
                            {e.byRole ? ` · ${e.byRole.toUpperCase()}` : ""}
                          </span>
                          <span className="tabular">{fmtIst(e.atMs)}</span>
                        </div>
                        {isOpen && (
                          <div className="mt-2.5 space-y-1.5 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-secondary)]">
                            <div><strong>Email / ID:</strong> {e.by}</div>
                            <div><strong>Source:</strong> {e.sourceCollection}{e.device ? ` · ${e.device}` : ""}</div>
                            {e.metadata && (
                              <pre className="console-scroll max-h-44 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-[#0a0f1c] p-2.5 text-[10px] text-slate-100">
                                {safePrettyJson(e.metadata)}
                              </pre>
                            )}
                          </div>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {(filtered.length > shown.length || (historyMode === "quick" && !loading)) && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              {filtered.length > shown.length && (
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + VISIBLE_STEP)}
                  className="console-btn-secondary px-5"
                >
                  <FiActivity size={13} /> Show {Math.min(VISIBLE_STEP, filtered.length - shown.length)} more ({filtered.length - shown.length} remaining)
                </button>
              )}
              {historyMode === "quick" && !loading && (
                <button
                  type="button"
                  onClick={() => loadFeed({ force: false, mode: "full", phase: "full_history" })}
                  className="console-btn-primary px-5"
                >
                  <FiClock size={13} /> Load older history
                </button>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
