import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Plus,
  Search,
  Truck,
} from "lucide-react";
import { db } from "../firebase";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import DeliveryFeeSettingsPanel from "../components/Services/DeliveryFeeSettingsPanel";
import PremiumCarouselManager from "../components/Services/PremiumCarouselManager";
import ServiceEditor from "../components/Services/ServiceEditor";
import InstantSwitch from "../components/Services/InstantSwitch";
import { ConsoleSkeleton, RollingNumber, SlidingTabs, StatusPill } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { SERVICE_CATEGORIES, SERVICE_STATUSES, canonicalCategory, instantUnitOf, unitOf } from "../constants/serviceCatalog";
import { describeCatalogError, reorderServices, serviceStatusOf, setServiceStatus } from "../utils/serviceCatalog";
import { logStaffActivity } from "../utils/staffActivityLog";
import { useStoreConfig } from "../hooks/useStoreConfig";
import { invalidatePricesCache } from "../utils/livePrices";

const STATUS_BY_VALUE = Object.fromEntries(SERVICE_STATUSES.map((s) => [s.value, s]));
const CATEGORY_LABEL = Object.fromEntries(SERVICE_CATEGORIES.map((c) => [c.value, c.label]));

const CATEGORY_TABS = [
  { id: "all", label: "All" },
  { id: "general", label: "General" },
  { id: "dry cleaning", label: "Dry Cleaning" },
  { id: "household", label: "Household" },
  { id: "shoes", label: "Footwear" },
  { id: "bags", label: "Bags" },
  { id: "premium", label: "Premium Care" },
];

const sellingPriceOf = (s) => {
  if (unitOf(s.serviceName) === "kg") return Number(s.rateByKg) || 0;
  if (Number(s.rateByPiece) > 0) return Number(s.rateByPiece);
  if (Number(s.rateByPair) > 0) return Number(s.rateByPair);
  return 0;
};

const priceSummary = (s) => {
  const parts = [];
  if (unitOf(s.serviceName) === "kg") {
    parts.push(Number(s.rateByKg) > 0 ? `₹${s.rateByKg}/kg` : "Rate not set");
  } else if (Number(s.rateByPiece) > 0) parts.push(`₹${s.rateByPiece}/pc`);
  else if (Number(s.rateByPair) > 0) parts.push(`₹${s.rateByPair}/pc`);
  else if (Number(s.minPrice) > 0 && Number(s.maxPrice) > 0 && Number(s.minPrice) !== Number(s.maxPrice)) {
    parts.push(`₹${s.minPrice}–₹${s.maxPrice}`);
  } else if (Number(s.minPrice) > 0) parts.push(`From ₹${s.minPrice}`);
  else if (Number(s.price) > 0) parts.push(`₹${s.price}`);
  const iu = instantUnitOf(s.serviceName);
  if (iu === "kg" && Number(s.instantRateByKg) > 0) parts.push(`Instant ₹${s.instantRateByKg}/kg`);
  else if (iu === "piece" && Number(s.instantRateByPiece) > 0) parts.push(`Instant ₹${s.instantRateByPiece}/pc`);
  else if (iu) parts.push("Instant 2× regular");
  if (Array.isArray(s.subServices) && s.subServices.length) parts.push(`${s.subServices.length} sub`);
  return parts.join(" · ") || "Rate not set";
};

function CostCell({ service, isViewer, onSaveCost }) {
  const initial = service.estCostInr === undefined || service.estCostInr === null ? "" : String(service.estCostInr);
  const [val, setVal] = useState(initial);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setVal(service.estCostInr === undefined || service.estCostInr === null ? "" : String(service.estCostInr));
  }, [service.estCostInr]);

  const sell = sellingPriceOf(service);
  const costNum = val === "" ? null : Number(val);
  const marginPct = sell > 0 && costNum !== null && Number.isFinite(costNum) && costNum >= 0
    ? Math.round(((sell - costNum) / sell) * 100)
    : null;
  const dirty = val !== initial;

  const commit = async () => {
    if (!dirty || isViewer || saving) return;
    const numeric = val.trim() === "" ? null : Number(val);
    if (numeric !== null && (!Number.isFinite(numeric) || numeric < 0)) return;
    setSaving(true);
    try {
      await onSaveCost(service, numeric);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-1 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent-soft)]">
        <span className="mr-1 text-[11px] font-semibold text-[var(--text-muted)]">₹</span>
        <input
          type="number"
          min="0"
          step="any"
          disabled={isViewer || saving}
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
          placeholder="Cost"
          aria-label={`Estimated cost for ${service.serviceName}`}
          className="tabular w-14 bg-transparent text-[12px] font-semibold text-[var(--text-primary)] outline-none placeholder:text-[var(--text-subtle)]"
        />
      </div>
      {dirty && !isViewer && (
        <button
          type="button"
          onClick={commit}
          disabled={saving}
          aria-label="Save cost"
          className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-white transition-opacity hover:opacity-90"
        >
          <Check size={12} />
        </button>
      )}
      {marginPct !== null && (
        <span
          className="tabular text-[11px] font-semibold"
          style={{
            color:
              marginPct >= 40
                ? "var(--sem-emerald-fg)"
                : marginPct >= 15
                  ? "var(--sem-amber-fg)"
                  : "var(--sem-rose-fg)",
          }}
          title="Gross Margin %"
        >
          {marginPct}%
        </span>
      )}
    </div>
  );
}

export default function AdminServices() {
  const navigate = useNavigate();
  const { client, logout, isViewer } = useHostelAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const [services, setServices] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [statusFilter, setStatusFilter] = useState("active");
  const [categoryTab, setCategoryTab] = useState("all");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState(undefined);
  const [carouselOpen, setCarouselOpen] = useState(false);
  const [deliveryPanelOpen, setDeliveryPanelOpen] = useState(false);
  const [deliverySummary, setDeliverySummary] = useState(null);
  const [dragId, setDragId] = useState(null);
  const [actionError, setActionError] = useState("");

  const { config: sharedStoreCfg, loaded: sharedStoreCfgLoaded } = useStoreConfig();

  useEffect(() => {
    if (!sharedStoreCfgLoaded) return;
    const d = sharedStoreCfg || {};
    const p = d.delivery_fee_policy || {};
    setDeliverySummary({
      mov: p.minOrderValue ?? d.minimum_order_value ?? 149,
      fee: p.deliveryFee ?? 30,
      freeAbove: p.freeDeliveryAbove ?? d.free_delivery_threshold ?? 300,
      passFreeAbove: p.passFreeDeliveryAbove ?? 149,
      mode: p.mode || "threshold",
    });
  }, [sharedStoreCfg, sharedStoreCfgLoaded]);

  useEffect(
    () =>
      onSnapshot(
        collection(db, "prices"),
        (snap) => {
          invalidatePricesCache();
          setServices(
            snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .filter((s) => String(s.serviceName || "").trim())
          );
        },
        (err) => setLoadError(err.message)
      ),
    []
  );

  const handleSidebarTabChange = useCallback(
    (tab) => {
      setIsMobileMenuOpen(false);
      if (tab === "services") return;
      if (tab === "wallets") { navigate("/admin/wallets"); return; }
      if (tab === "dataExport") { navigate("/admin/data-export"); return; }
      if (tab === "b2b") { navigate("/admin/b2b-orders"); return; }
      if (tab === "regular") { navigate("/admin/regular-orders"); return; }
      if (tab === "investors") { navigate("/admin/investors"); return; }
      if (tab === "expenses") { navigate("/admin/expenses"); return; }
      if (tab === "salaries") { navigate("/admin/salaries"); return; }
      if (tab === "calculator") { navigate("/admin/calculator"); return; }
      if (tab === "dailyReport") { navigate("/admin/daily-report"); return; }
      if (tab === "metaleads") { navigate("/admin/meta-leads"); return; }
      if (tab === "coupons") { navigate("/admin/coupons"); return; }
      navigate("/admin", { state: { initialTab: tab } });
    },
    [navigate]
  );

  const counts = useMemo(() => {
    const c = { active: 0, hidden: 0, archived: 0 };
    for (const s of services || []) c[serviceStatusOf(s)] += 1;
    return c;
  }, [services]);

  const normalizeDisplayCategory = (raw) => {
    const s = String(raw || "").trim();
    const lower = s.toLowerCase();
    if (lower === "dry_cleaning" || lower === "dryclean") return "dry cleaning";
    if (lower === "premiumgeneral") return "premium";
    if (lower === "premiumothers") return "premium";
    return canonicalCategory(s);
  };

  const categoryCounts = useMemo(() => {
    const c = { all: 0 };
    for (const tab of CATEGORY_TABS) if (tab.id !== "all") c[tab.id] = 0;
    for (const s of services || []) {
      if (serviceStatusOf(s) !== statusFilter) continue;
      c.all += 1;
      const cat = normalizeDisplayCategory(s.category);
      const bucket = c[cat] !== undefined ? cat : "other";
      c[bucket] = (c[bucket] || 0) + 1;
    }
    return c;
  }, [services, statusFilter]);

  // Detect soft duplicate SKU names across non-archived services (e.g. duplicate Jeans / Sweater).
  const duplicateNames = useMemo(() => {
    const freq = new Map();
    for (const s of services || []) {
      if (serviceStatusOf(s) === "archived") continue;
      const key = String(s.serviceName || "").trim().toLowerCase();
      if (!key) continue;
      freq.set(key, (freq.get(key) || 0) + 1);
    }
    const dupes = new Set();
    for (const [k, n] of freq.entries()) if (n > 1) dupes.add(k);
    return dupes;
  }, [services]);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map();
    for (const s of services || []) {
      if (serviceStatusOf(s) !== statusFilter) continue;
      const catRaw = normalizeDisplayCategory(s.category);
      const knownIds = new Set(CATEGORY_TABS.map((t) => t.id));
      const cat = knownIds.has(catRaw) ? catRaw : "other";
      if (categoryTab !== "all" && cat !== categoryTab) continue;
      if (q && !String(s.serviceName || "").toLowerCase().includes(q)) continue;
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat).push(s);
    }
    for (const list of map.values()) {
      list.sort(
        (a, b) =>
          (Number(a.displayOrder) || 999) - (Number(b.displayOrder) || 999) ||
          String(a.serviceName).localeCompare(String(b.serviceName))
      );
    }
    const order = SERVICE_CATEGORIES.map((c) => c.value);
    return [...map.entries()].sort(([a], [b]) => {
      const ia = order.indexOf(a);
      const ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
  }, [services, statusFilter, categoryTab, query]);

  const instantServices = useMemo(() => {
    if (statusFilter !== "active" || (categoryTab !== "all" && categoryTab !== "general")) return [];
    const q = query.trim().toLowerCase();
    const seen = new Set();
    const out = [];
    for (const s of services || []) {
      const unit = instantUnitOf(s.serviceName);
      if (!unit || serviceStatusOf(s) !== "active") continue;
      if (!(Number(unit === "kg" ? s.rateByKg : s.rateByPiece) > 0)) continue;
      const key = String(s.serviceName).trim().toLowerCase();
      if (seen.has(key)) continue;
      if (q && !key.includes(q)) continue;
      seen.add(key);
      out.push(s);
    }
    return out;
  }, [services, statusFilter, categoryTab, query]);

  const run = async (fn) => {
    setActionError("");
    try {
      await fn();
    } catch (err) {
      setActionError(describeCatalogError(err));
    }
  };

  const handleSaveCost = async (service, estCostInr) => {
    await run(async () => {
      await updateDoc(doc(db, "prices", service.id), {
        estCostInr: estCostInr === null ? null : Number(estCostInr),
        updatedAt: serverTimestamp(),
        updatedBy: client?.email || "",
      });
      await logStaffActivity({
        action: "service_est_cost_updated",
        portal: "b2b",
        category: "settings",
        role: client?.role || "",
        details: `Set est. cost ₹${estCostInr ?? "—"} for "${service.serviceName}"`,
        metadata: { serviceId: service.id, estCostInr },
      });
    });
  };

  const handleDrop = (list, targetId) => {
    const from = list.findIndex((s) => s.id === dragId);
    const to = list.findIndex((s) => s.id === targetId);
    setDragId(null);
    if (from < 0 || to < 0 || from === to) return;
    const next = [...list];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    run(() => reorderServices(next));
  };

  const canReorder = !isViewer && !query.trim();

  const tabsWithCounts = [
    ...CATEGORY_TABS.filter((t) => t.id !== "premium" || (categoryCounts[t.id] || 0) > 0),
    ...((categoryCounts.other || 0) > 0 ? [{ id: "other", label: "Other" }] : []),
  ].map((t) => ({
    ...t,
    count: categoryCounts[t.id] || 0,
  }));

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="services"
        setActiveTab={handleSidebarTabChange}
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      {carouselOpen && <PremiumCarouselManager readOnly={isViewer} onClose={() => setCarouselOpen(false)} />}

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Service Catalog"
          subtitle="Manage service pricing, inline unit costs, gross margin %, instant mode, and delivery fee rules."
          hideStoreSwitcher
          onMenuClick={() => setIsMobileMenuOpen(true)}
          actions={
            <>
              <button
                type="button"
                onClick={() => setCarouselOpen(true)}
                className="console-btn-secondary h-8 px-2.5 text-[12px] whitespace-nowrap"
              >
                <span className="hidden sm:inline">Premium Carousel</span>
                <span className="sm:hidden">Carousel</span>
              </button>
              {!isViewer && (
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="console-btn-primary h-8 px-2.5 text-[12px] whitespace-nowrap"
                >
                  <Plus size={14} />
                  <span>New Service</span>
                </button>
              )}
            </>
          }
        />

        {/* Luminous Hairline Summary Band */}
        <section className="console-band console-hero-aura mt-1">
          <div className="grid grid-cols-2 divide-y divide-[var(--border-hairline)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            <div className="px-4 py-3.5 lg:px-6">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Active SKUs</p>
              <p className="mt-1 font-display text-[22px] font-semibold tracking-tight" style={{ color: "var(--sem-emerald-fg)" }}>
                <RollingNumber value={counts.active} formatINR />
              </p>
            </div>
            <div className="px-4 py-3.5 lg:px-6">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Hidden</p>
              <p className="mt-1 font-display text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">
                <RollingNumber value={counts.hidden} formatINR />
              </p>
            </div>
            <div className="px-4 py-3.5 lg:px-6">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Archived</p>
              <p className="mt-1 font-display text-[22px] font-semibold tracking-tight text-[var(--text-muted)]">
                <RollingNumber value={counts.archived} formatINR />
              </p>
            </div>
            <div className="px-4 py-3.5 lg:px-6">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Duplicate Names</p>
              <p
                className="mt-1 font-display text-[22px] font-semibold tracking-tight"
                style={{ color: duplicateNames.size > 0 ? "var(--sem-amber-fg)" : "var(--text-primary)" }}
              >
                <RollingNumber value={duplicateNames.size} formatINR />
              </p>
            </div>
          </div>
        </section>

        <div className="space-y-4 px-4 py-5 lg:px-6">
          <InstantSwitch isViewer={isViewer} />

          {/* Delivery Fee Collapsible */}
          <div className="console-card overflow-hidden">
            <button
              type="button"
              onClick={() => setDeliveryPanelOpen((v) => !v)}
              className="flex w-full flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <Truck size={15} />
                </span>
                <div className="min-w-0">
                  <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                    Delivery Fee &amp; Min Order Controls
                  </p>
                  <p className="tabular truncate text-[12px] text-[var(--text-muted)]">
                    {deliverySummary
                      ? `MOV ₹${deliverySummary.mov} · Fee ₹${deliverySummary.fee} below ₹${deliverySummary.freeAbove} · Pass free ₹${deliverySummary.passFreeAbove}+ (${deliverySummary.mode})`
                      : "Configure dynamic delivery fee, slabs, pass rules & per-user overrides"}
                  </p>
                </div>
              </div>
              <span className="console-btn-secondary px-2.5 py-1 text-[11.5px]">
                {deliveryPanelOpen ? "Hide" : "Edit"}
                {deliveryPanelOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
              </span>
            </button>
            {deliveryPanelOpen && (
              <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-4">
                <DeliveryFeeSettingsPanel isViewer={isViewer} />
              </div>
            )}
          </div>

          {duplicateNames.size > 0 && (
            <div
              className="flex items-start gap-2.5 rounded-xl border px-4 py-3 text-[12.5px] font-medium"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
                color: "var(--sem-amber-fg)",
              }}
            >
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>
                Potential duplicate SKU names detected ({duplicateNames.size}):{" "}
                <strong>{Array.from(duplicateNames).slice(0, 6).join(", ")}</strong>
                {duplicateNames.size > 6 ? "…" : ""}. Review matching items before editing prices.
              </span>
            </div>
          )}

          {/* Category SlidingTabs + Filters */}
          <div className="console-card space-y-3 p-4">
            <SlidingTabs
              tabs={tabsWithCounts}
              activeId={categoryTab}
              onChange={setCategoryTab}
              layoutId="services-category-tabs"
            />

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5">
                {SERVICE_STATUSES.map((s) => {
                  const active = statusFilter === s.value;
                  return (
                    <button
                      key={s.value}
                      type="button"
                      title={s.hint}
                      onClick={() => setStatusFilter(s.value)}
                      className={`rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {s.label} <span className="tabular opacity-75">{counts[s.value]}</span>
                    </button>
                  );
                })}
              </div>
              <div className="relative sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={14} />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search SKU or service…"
                  className="console-input pl-9"
                />
              </div>
            </div>

            <p className="text-[11.5px] text-[var(--text-muted)]">
              {STATUS_BY_VALUE[statusFilter].hint}. Edit <strong className="text-[var(--text-primary)]">Est. Cost ₹</strong> inline to feed Analytics gross margin %. {canReorder && "Drag rows to reorder."}
            </p>
          </div>

          {(loadError || actionError) && (
            <div
              className="flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-[12.5px] font-semibold"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              <span>{loadError || actionError}</span>
              {actionError && !loadError && (
                <button type="button" onClick={() => setActionError("")} className="underline">
                  Dismiss
                </button>
              )}
            </div>
          )}

          {services === null ? (
            <ConsoleSkeleton variant="table" rows={8} />
          ) : grouped.length === 0 ? (
            <div className="console-card border-dashed p-10 text-center text-[13px] text-[var(--text-muted)]">
              No {STATUS_BY_VALUE[statusFilter].label.toLowerCase()} services{query ? ` matching "${query}"` : ""}.
            </div>
          ) : (
            grouped.map(([category, list]) => (
              <section key={category} className="console-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-4 py-2.5">
                  <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    {CATEGORY_LABEL[category] || `${category} · not shown in app`}{" "}
                    <span className="tabular opacity-75">· {list.length}</span>
                  </h2>
                  <span className="hidden text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-subtle)] sm:inline">
                    Est. Cost ₹ / Margin
                  </span>
                </div>
                <ul className="divide-y divide-[var(--border-hairline)]">
                  {list.map((s) => {
                    const isDupe = duplicateNames.has(String(s.serviceName || "").trim().toLowerCase());
                    return (
                      <li
                        key={s.id}
                        draggable={canReorder}
                        onDragStart={() => setDragId(s.id)}
                        onDragOver={(e) => canReorder && e.preventDefault()}
                        onDrop={() => handleDrop(list, s.id)}
                        className={`flex flex-wrap items-center gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-surface-hover)] ${
                          dragId === s.id ? "opacity-40" : ""
                        }`}
                      >
                        {canReorder && <GripVertical className="shrink-0 cursor-grab text-[var(--text-subtle)]" size={15} />}
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[9px] text-[var(--text-subtle)]">
                          {s.imageUrl ? <img src={s.imageUrl} alt="" loading="lazy" decoding="async" className="h-full w-full object-cover" /> : (s.imageId || "—")}
                        </div>
                        <button type="button" onClick={() => setEditing(s)} className="min-w-[160px] flex-1 text-left">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                              {s.serviceName || "(no name)"}
                            </p>
                            {isDupe && <StatusPill tone="amber" label="Duplicate SKU" size="xs" />}
                          </div>
                          <p className="tabular truncate text-[12px] text-[var(--text-muted)]">
                            {priceSummary(s)}
                          </p>
                        </button>

                        <CostCell service={s} isViewer={isViewer} onSaveCost={handleSaveCost} />

                        {!isViewer && (
                          <select
                            aria-label="Status"
                            value={serviceStatusOf(s)}
                            onChange={(e) => run(() => setServiceStatus(s, e.target.value))}
                            className="console-input w-auto px-2.5 py-1.5 text-[12px]"
                          >
                            {SERVICE_STATUSES.map((st) => (
                              <option key={st.value} value={st.value}>
                                {st.label}
                              </option>
                            ))}
                          </select>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}

          {instantServices.length > 0 && (
            <section className="console-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-4 py-2.5">
                <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Andes Instant <span className="tabular opacity-75">· {instantServices.length}</span>
                </h2>
                <span className="text-[11px] text-[var(--text-muted)]">Instant price set on service, or 2× regular when empty</span>
              </div>
              <ul className="divide-y divide-[var(--border-hairline)]">
                {instantServices.map((s) => {
                  const kg = instantUnitOf(s.serviceName) === "kg";
                  const rate = Number(kg ? s.instantRateByKg : s.instantRateByPiece);
                  const base = Number(kg ? s.rateByKg : s.rateByPiece);
                  return (
                    <li key={s.id}>
                      <button
                        type="button"
                        onClick={() => setEditing(s)}
                        className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                      >
                        <span className="text-[13px] font-semibold text-[var(--text-primary)]">{s.serviceName}</span>
                        <span className="tabular text-[12px] text-[var(--text-muted)]">
                          ₹{rate > 0 ? rate : base * 2}/{kg ? "kg" : "pc"}{rate > 0 ? "" : " (2× regular)"}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      </main>

      {editing !== undefined && (
        <ServiceEditor
          key={editing?.id || "new"}
          service={editing}
          allServices={services || []}
          readOnly={isViewer}
          onClose={() => setEditing(undefined)}
        />
      )}
    </div>
  );
}
