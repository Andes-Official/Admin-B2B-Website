import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, getDocs } from "firebase/firestore";
import {
  FiActivity,
  FiDownload,
  FiLayers,
  FiTrendingUp,
  FiUsers,
} from "react-icons/fi";
import { db } from "../firebase";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import {
  ConsoleSkeleton,
  EChartCard,
  MetricFormulaEye,
  RollingNumber,
  StatusPill,
} from "../components/ui";
import { useHostelAuth, useHostelOrders } from "../context/HostelAuthContext";
import { useStore } from "../context/StoreContext";
import { useTheme } from "../context/ThemeContext";
import { computeCanonicalAnalytics } from "../utils/canonicalAnalytics";

const inr = (n) =>
  `₹${Math.round(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-IN")}`;

const inrCompact = (n) => {
  const val = Number(n) || 0;
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 10000000) return `${sign}₹${(abs / 10000000).toFixed(2)} Cr`;
  if (abs >= 100000) return `${sign}₹${(abs / 100000).toFixed(2)} L`;
  if (abs >= 1000) return `${sign}₹${(abs / 1000).toFixed(1)} k`;
  return `${sign}${inr(abs)}`;
};

function Medallion({ icon: Icon, tone = "blue" }) {
  const map = {
    blue: {
      bg: "var(--accent-soft)",
      fg: "var(--accent-ink)",
      bd: "var(--accent-border)",
    },
    emerald: {
      bg: "var(--sem-emerald-bg)",
      fg: "var(--sem-emerald-fg)",
      bd: "var(--sem-emerald-bd)",
    },
    violet: {
      bg: "var(--sem-violet-bg)",
      fg: "var(--sem-violet-fg)",
      bd: "var(--sem-violet-bd)",
    },
  };
  const s = map[tone] || map.blue;
  return (
    <span
      className="console-medallion"
      style={{ backgroundColor: s.bg, color: s.fg, borderColor: s.bd }}
      aria-hidden="true"
    >
      <Icon size={14} />
    </span>
  );
}

export default function InvestorDashboard() {
  const navigate = useNavigate();
  const { client, logout } = useHostelAuth();
  const { orders, isDataLoaded } = useHostelOrders();
  const { activeStoreId } = useStore();
  const { isDark } = useTheme();
  const [catalog, setCatalog] = useState([]);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Read-only catalog load (NEVER writes to Firestore)
  useEffect(() => {
    let live = true;
    getDocs(collection(db, "prices"))
      .then((snap) => live && setCatalog(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(() => live && setCatalog([]));
    return () => {
      live = false;
    };
  }, []);

  const handleSidebarTabChange = useCallback(
    (tab) => {
      setIsMobileMenuOpen(false);
      if (tab === "investors") return;
      navigate("/admin", { state: { initialTab: tab } });
    },
    [navigate]
  );

  // Investor Relations always reports consolidated company totals (storeId: "all"),
  // ignoring any stale localStorage store lock.
  const allTime = useMemo(
    () =>
      computeCanonicalAnalytics({
        orders,
        catalog,
        periodDays: "all",
        storeId: "all",
        excludeTestOrders: true,
        excludeTestRiders: true,
      }),
    [orders, catalog]
  );

  // Trailing 30-day run rate snapshot
  const last30 = useMemo(
    () =>
      computeCanonicalAnalytics({
        orders,
        catalog,
        periodDays: 30,
        storeId: "all",
        excludeTestOrders: true,
        excludeTestRiders: true,
      }),
    [orders, catalog]
  );

  // Trailing 90-day vs preceding 90-day QoQ growth
  const qoq = useMemo(() => {
    const cur90 = computeCanonicalAnalytics({
      orders,
      catalog,
      periodDays: 90,
      storeId: "all",
      excludeTestOrders: true,
      excludeTestRiders: true,
    });
    return {
      revenue90d: cur90.kpis.netRevenue,
      prevRevenue90d: cur90.kpis.prevNetRevenue,
      deltaPct: cur90.kpis.prevPeriodDeltaPct,
    };
  }, [orders, catalog]);

  const momGrowth = useMemo(() => {
    const series = allTime.monthlySeries;
    if (series.length < 2) return null;
    const todayIst = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 7);
    // Avoid showing misleading -100% MoM on Day 1 of an incomplete current month
    const completed = series.length >= 3 && series[series.length - 1]?.monthKey === todayIst
      ? series.slice(0, -1)
      : series;
    if (completed.length < 2) return null;
    const latest = completed[completed.length - 1];
    const prior = completed[completed.length - 2];
    const deltaPct =
      prior.totalRevenue > 0
        ? Math.round(((latest.totalRevenue - prior.totalRevenue) / prior.totalRevenue) * 1000) / 10
        : null;
    return { latest, prior, deltaPct };
  }, [allTime.monthlySeries]);

  const b2cMarginPct = useMemo(() => {
    const b2cSvcs = allTime.services.filter((s) => !["Student Laundry", "Linen", "Hotel / Airbnb"].includes(s.service));
    const rev = b2cSvcs.reduce((s, r) => s + r.revenue, 0);
    const profit = b2cSvcs.reduce((s, r) => s + r.estProfit, 0);
    return rev > 0 ? Math.round((profit / rev) * 1000) / 10 : null;
  }, [allTime.services]);

  const b2bMarginPct = useMemo(() => {
    const b2bSvcs = allTime.services.filter((s) => ["Student Laundry", "Linen", "Hotel / Airbnb"].includes(s.service));
    const rev = b2bSvcs.reduce((s, r) => s + r.revenue, 0);
    const profit = b2bSvcs.reduce((s, r) => s + r.estProfit, 0);
    return rev > 0 ? Math.round((profit / rev) * 1000) / 10 : null;
  }, [allTime.services]);

  const monthlyChartOption = useMemo(() => {
    const series = allTime.monthlySeries;
    if (!series.length) return null;
    const b2cBar = isDark
      ? {
          type: "linear",
          x: 0,
          y: 0,
          x2: 0,
          y2: 1,
          colorStops: [
            { offset: 0, color: "#2ea0ff" },
            { offset: 1, color: "rgba(19, 144, 241, 0.58)" },
          ],
        }
      : "#1390f1";
    const b2bBar = isDark
      ? {
          type: "linear",
          x: 0,
          y: 0,
          x2: 0,
          y2: 1,
          colorStops: [
            { offset: 0, color: "#34d399" },
            { offset: 1, color: "rgba(16, 185, 129, 0.52)" },
          ],
        }
      : "#10b981";
    const lineColor = isDark ? "#ffffff" : "#09090b";
    const mutedColor = isDark ? "#a1a1aa" : "#71717a";
    const gridColor = isDark ? "rgba(255,255,255,0.06)" : "rgba(9,9,11,0.05)";
    const areaFill = isDark
      ? {
          type: "linear",
          x: 0,
          y: 0,
          x2: 0,
          y2: 1,
          colorStops: [
            { offset: 0, color: "rgba(46, 160, 255, 0.14)" },
            { offset: 1, color: "rgba(46, 160, 255, 0)" },
          ],
        }
      : "rgba(9, 9, 11, 0.04)";

    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        backgroundColor: isDark ? "#121214" : "#ffffff",
        borderColor: isDark ? "rgba(255,255,255,0.14)" : "rgba(9,9,11,0.10)",
        borderWidth: 1,
        textStyle: {
          color: isDark ? "#ffffff" : "#09090b",
          fontSize: 12,
          fontFamily: "Inter, system-ui, sans-serif",
        },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const m = series[idx];
          return `${m.label}<br/>B2C: <b>${inr(m.b2cRevenue)}</b><br/>B2B: <b>${inr(m.b2bRevenue)}</b><br/>Total: <b>${inr(m.totalRevenue)}</b><br/>Orders: ${m.ordersDelivered} delivered (${m.weightKg.toFixed(1)} kg)`;
        },
      },
      legend: { bottom: 0, textStyle: { color: mutedColor } },
      xAxis: {
        type: "category",
        data: series.map((m) => m.label),
        axisLabel: { rotate: series.length > 8 ? 22 : 0, color: mutedColor },
        axisLine: { lineStyle: { color: isDark ? "rgba(255,255,255,0.12)" : "rgba(9,9,11,0.10)" } },
      },
      yAxis: [
        {
          type: "value",
          name: "Revenue",
          nameTextStyle: { color: mutedColor },
          axisLabel: {
            color: mutedColor,
            formatter: (v) =>
              v >= 100000 ? `₹${(v / 100000).toFixed(1)}L` : v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`,
          },
          splitLine: { lineStyle: { color: gridColor, type: "dashed" } },
        },
        {
          type: "value",
          name: "Orders",
          nameTextStyle: { color: mutedColor },
          axisLabel: { color: mutedColor },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "B2C Revenue",
          type: "bar",
          stack: "rev",
          barMaxWidth: 28,
          data: series.map((m) => m.b2cRevenue),
          itemStyle: { color: b2cBar },
        },
        {
          name: "B2B Revenue",
          type: "bar",
          stack: "rev",
          barMaxWidth: 28,
          data: series.map((m) => m.b2bRevenue),
          itemStyle: { color: b2bBar, borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Delivered Orders",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.25,
          symbolSize: 6,
          data: series.map((m) => m.ordersDelivered),
          lineStyle: { width: 2, color: lineColor },
          itemStyle: { color: lineColor },
          areaStyle: { color: areaFill },
        },
      ],
    };
  }, [allTime.monthlySeries, isDark]);

  const b2bSharePct =
    allTime.kpis.netRevenue > 0
      ? Math.round((allTime.kpis.b2bRevenue / allTime.kpis.netRevenue) * 1000) / 10
      : 0;
  const b2cSharePct =
    allTime.kpis.netRevenue > 0
      ? Math.round((allTime.kpis.b2cRevenue / allTime.kpis.netRevenue) * 1000) / 10
      : 0;
  const annualizedRunRate = last30.kpis.netRevenue * 12;

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="investors"
        setActiveTab={handleSidebarTabChange}
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Investor Performance Report"
          subtitle={`Reconciled read-only view · ${allTime.meta.start} to ${allTime.meta.end} (test orders & test riders excluded)`}
          hideStoreSwitcher
          onMenuClick={() => setIsMobileMenuOpen(true)}
          actions={
            <div className="flex items-center gap-2 print:hidden">
              <span className="hidden sm:inline-flex">
                <StatusPill label="Live · IST" tone="emerald" size="xs" />
              </span>
              <button
                type="button"
                onClick={() => window.print()}
                className="console-btn-secondary h-8 px-3 text-[12px]"
              >
                <FiDownload size={13} />
                <span className="hidden sm:inline">Print / PDF</span>
              </button>
            </div>
          }
        />

        {!isDataLoaded ? (
          <ConsoleSkeleton variant="page" />
        ) : (
          <div className="min-w-0 flex-1 space-y-4 p-4 lg:p-5 pb-12">
            {/* Sculpted Revolut Bento Headline Band */}
            <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {/* Net Revenue */}
              <div className="console-bento console-hero-aura flex flex-col justify-between p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Medallion icon={FiActivity} tone="blue" />
                    <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                      Cumulative net revenue
                    </span>
                  </div>
                  <MetricFormulaEye
                    title="Cumulative net revenue"
                    formula="Gross revenue − Discounts = Net revenue"
                    calculation={`${inr(allTime.kpis.grossRevenue)} − ${inr(allTime.kpis.discounts)} = ${inr(allTime.kpis.netRevenue)} (B2C ${inr(allTime.kpis.b2cRevenue)} + B2B ${inr(allTime.kpis.b2bRevenue)})`}
                    source="All-time non-test delivered orders · IST"
                    note="Excludes test orders and test riders; matches Analytics."
                  />
                </div>
                <div className="mt-4 font-display text-[clamp(26px,2.8vw,34px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                  <RollingNumber value={allTime.kpis.netRevenue} prefix="₹" formatINR />
                </div>
                <p className="tabular mt-2.5 text-[12px] text-[var(--text-muted)]">
                  {inrCompact(allTime.kpis.netRevenue)} · {allTime.kpis.ordersDelivered.toLocaleString("en-IN")} delivered orders
                </p>
              </div>

              {/* Annualized Run Rate / Growth */}
              <div className="console-bento flex flex-col justify-between p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Medallion icon={FiTrendingUp} tone="emerald" />
                    <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                      30d annualized run rate
                    </span>
                  </div>
                  <MetricFormulaEye
                    title="Run rate & growth"
                    formula="ARR = Trailing 30d net rev × 12; MoM / QoQ = (Cur − Prior) ÷ Prior"
                    calculation={`ARR: ${inr(last30.kpis.netRevenue)} × 12 = ${inr(annualizedRunRate)}${
                      qoq.deltaPct !== null
                        ? ` · QoQ: ${qoq.deltaPct >= 0 ? "+" : ""}${qoq.deltaPct.toFixed(1)}%`
                        : ""
                    }${
                      momGrowth?.deltaPct !== null && momGrowth?.deltaPct !== undefined
                        ? ` · MoM (${momGrowth.latest.label} vs ${momGrowth.prior.label}): ${momGrowth.deltaPct >= 0 ? "+" : ""}${momGrowth.deltaPct.toFixed(1)}%`
                        : ""
                    }`}
                    source={`IST window: ${last30.meta.start} to ${last30.meta.end}`}
                  />
                </div>
                <div className="mt-4 font-display text-[clamp(26px,2.8vw,34px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                  <RollingNumber value={annualizedRunRate} prefix="₹" formatINR />
                </div>
                <p className="tabular mt-2.5 text-[12px] text-[var(--text-muted)]">
                  {inr(last30.kpis.netRevenue)} ({last30.meta.start.slice(5)} to {last30.meta.end.slice(5)}) × 12
                  {qoq.deltaPct !== null && (
                    <>
                      {" · "}
                      <span
                        className="font-semibold"
                        style={{ color: qoq.deltaPct >= 0 ? "var(--sem-emerald-fg)" : "var(--sem-rose-fg)" }}
                      >
                        {qoq.deltaPct >= 0 ? "+" : ""}
                        {qoq.deltaPct.toFixed(1)}% QoQ
                      </span>
                    </>
                  )}
                </p>
              </div>

              {/* Delivered Weight & Rev/kg */}
              <div className="console-bento flex flex-col justify-between p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Medallion icon={FiLayers} tone="blue" />
                    <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                      Delivered weight &amp; yield
                    </span>
                  </div>
                  <MetricFormulaEye
                    title="Blended revenue per kg"
                    formula="Net revenue ÷ Delivered weight (kg)"
                    calculation={`${inr(allTime.kpis.netRevenue)} ÷ ${allTime.kpis.deliveredWeightKg.toFixed(1)} kg = ${inr(allTime.kpis.revPerKg)}/kg`}
                    source="All-time non-test delivered orders · IST"
                  />
                </div>
                <div className="mt-4 font-display text-[clamp(26px,2.8vw,34px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                  {allTime.kpis.deliveredWeightKg > 0 ? (
                    <RollingNumber value={allTime.kpis.deliveredWeightKg} suffix=" kg" decimals={1} />
                  ) : allTime.kpis.ordersDelivered > 0 ? (
                    <span title="Weight was not recorded on these piece-only or legacy batches">N/A</span>
                  ) : (
                    <span>0.0 kg</span>
                  )}
                </div>
                <p className="tabular mt-2.5 text-[12px] text-[var(--text-muted)]">
                  {allTime.kpis.deliveredWeightKg > 0 ? `${inr(allTime.kpis.revPerKg)}/kg blended yield` : "Yield unavailable (weight not captured)"}
                </p>
              </div>

              {/* Active Customers */}
              <div className="console-bento flex flex-col justify-between p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Medallion icon={FiUsers} tone="violet" />
                    <span className="text-[12px] font-semibold text-[var(--text-secondary)]">
                      Active customers (30d)
                    </span>
                  </div>
                  <MetricFormulaEye
                    title="Active B2C customers (30d)"
                    formula="Unique non-test B2C accounts; Repeat % = Repeat ÷ Active × 100"
                    calculation={`${last30.kpis.activeCustomers.toLocaleString("en-IN")} active · ${last30.kpis.repeatCustomers} repeat (${last30.kpis.repeatSharePct.toFixed(1)}%) · ${allTime.kpis.activeCustomers.toLocaleString("en-IN")} all-time`}
                    source="Trailing 30d non-test B2C orders · IST"
                  />
                </div>
                <div className="mt-4 font-display text-[clamp(26px,2.8vw,34px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                  <RollingNumber value={last30.kpis.activeCustomers} formatINR />
                </div>
                <p className="tabular mt-2.5 text-[12px] text-[var(--text-muted)]">
                  {last30.kpis.repeatSharePct.toFixed(1)}% repeat · {allTime.kpis.activeCustomers.toLocaleString("en-IN")} all-time
                </p>
              </div>
            </section>

            {/* Monthly Trajectory Chart */}
            <EChartCard
              className="!rounded-[20px]"
              question="Growth trajectory"
              title="Monthly revenue & order trajectory"
              subtitle="Live B2C + B2B delivered net revenue and completed orders grouped by IST month"
              option={monthlyChartOption}
              height={340}
              empty={!monthlyChartOption}
              emptyText="No delivered orders available yet to chart monthly trajectory."
            />

            {/* Segment Mix + Margin Summary */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="console-bento p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                      B2B vs B2C revenue mix
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      Cumulative delivered net revenue distribution
                    </p>
                  </div>
                  <MetricFormulaEye
                    title="B2B / B2C revenue mix"
                    formula="Segment share = Segment net rev ÷ Total net rev × 100"
                    calculation={`B2B: ${inr(allTime.kpis.b2bRevenue)} (${b2bSharePct.toFixed(1)}%) · B2C: ${inr(allTime.kpis.b2cRevenue)} (${b2cSharePct.toFixed(1)}%) · Total: ${inr(allTime.kpis.netRevenue)}`}
                    source="All-time non-test delivered orders · IST"
                    note="Est. gross margin = (Segment rev − Est. service cost) ÷ Segment rev."
                  />
                </div>
                <div className="mt-5 space-y-4">
                  {[
                    { label: "Institutional (B2B)", pct: b2bSharePct, amount: allTime.kpis.b2bRevenue, margin: b2bMarginPct, color: "var(--sem-emerald-fg)" },
                    { label: "Consumer (B2C)", pct: b2cSharePct, amount: allTime.kpis.b2cRevenue, margin: b2cMarginPct, color: "var(--accent)" },
                  ].map((seg) => (
                    <div key={seg.label}>
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]">
                        <span className="font-semibold text-[var(--text-primary)]">{seg.label}</span>
                        <span className="tabular text-[var(--text-secondary)]">
                          <strong className="text-[var(--text-primary)]">{inr(seg.amount)}</strong> · {seg.pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${Math.max(0, Math.min(100, seg.pct))}%`, backgroundColor: seg.color }}
                        />
                      </div>
                      <p className="tabular mt-1.5 text-[12px] text-[var(--text-muted)]">
                        Est. gross margin:{" "}
                        {seg.margin !== null ? `${seg.margin.toFixed(1)}%` : "Unavailable"}
                        {allTime.waterfall.hasEstimatedCosts ? " (includes catalog default estimates)" : ""}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              <section className="console-bento p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                      Quarterly &amp; unit snapshot
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      Live figures reconciled with Analytics &amp; Overview
                    </p>
                  </div>
                  <MetricFormulaEye
                    title="MoM & QoQ growth"
                    formula="Delta % = (Current − Prior) ÷ Prior × 100"
                    calculation={`90d QoQ: (${inr(qoq.revenue90d)} − ${inr(qoq.prevRevenue90d)})${
                      qoq.deltaPct !== null ? ` = ${qoq.deltaPct >= 0 ? "+" : ""}${qoq.deltaPct.toFixed(1)}%` : " (no prior base)"
                    }${
                      momGrowth
                        ? ` · MoM (${momGrowth.latest.label}): ${inr(momGrowth.latest.totalRevenue)} vs ${inr(momGrowth.prior.totalRevenue)}${
                            momGrowth.deltaPct !== null ? ` (${momGrowth.deltaPct >= 0 ? "+" : ""}${momGrowth.deltaPct.toFixed(1)}%)` : ""
                          }`
                        : ""
                    }`}
                    source="IST delivered order windows"
                  />
                </div>
                <div className="mt-4 divide-y divide-[var(--border-hairline)] text-[13px]">
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">Trailing 90-day revenue</span>
                    <span className="tabular font-semibold text-[var(--text-primary)]">{inr(qoq.revenue90d)}</span>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">Prior 90-day revenue</span>
                    <span className="tabular font-semibold text-[var(--text-primary)]">
                      {qoq.prevRevenue90d > 0 ? inr(qoq.prevRevenue90d) : "—"}
                    </span>
                  </div>
                  {momGrowth && (
                    <div className="flex items-center justify-between py-2.5">
                      <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                        MoM growth ({momGrowth.latest.label})
                        <MetricFormulaEye
                          title="MoM growth"
                          formula="(Latest month − Prior month) ÷ Prior month × 100"
                          calculation={`(${inr(momGrowth.latest.totalRevenue)} − ${inr(momGrowth.prior.totalRevenue)}) ÷ ${inr(momGrowth.prior.totalRevenue)} = ${
                            momGrowth.deltaPct !== null ? `${momGrowth.deltaPct >= 0 ? "+" : ""}${momGrowth.deltaPct.toFixed(1)}%` : "—"
                          }`}
                          source="Grouped by IST delivery month"
                        />
                      </span>
                      <span
                        className="tabular font-semibold"
                        style={{
                          color:
                            momGrowth.deltaPct === null
                              ? "var(--text-primary)"
                              : momGrowth.deltaPct >= 0
                                ? "var(--sem-emerald-fg)"
                                : "var(--sem-rose-fg)",
                        }}
                      >
                        {momGrowth.deltaPct !== null
                          ? `${momGrowth.deltaPct >= 0 ? "+" : ""}${momGrowth.deltaPct.toFixed(1)}%`
                          : "—"}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">30-day Net revenue</span>
                    <span className="tabular font-semibold text-[var(--text-primary)]">{inr(last30.kpis.netRevenue)}</span>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                      30-day Revenue per kg
                      <MetricFormulaEye
                        title="30-day Rev/kg"
                        formula="30d Net revenue ÷ 30d Delivered kg"
                        calculation={`${inr(last30.kpis.netRevenue)} ÷ ${last30.kpis.deliveredWeightKg.toFixed(1)} kg = ${inr(last30.kpis.revPerKg)}/kg`}
                        source="Trailing 30d delivered orders · IST"
                      />
                    </span>
                    <span className="tabular font-semibold text-[var(--text-primary)]">{inr(last30.kpis.revPerKg)}/kg</span>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">30-day Paid share</span>
                    <span className="tabular font-semibold text-[var(--text-primary)]">{last30.kpis.paidSharePct.toFixed(1)}%</span>
                  </div>
                </div>
              </section>
            </div>

            {/* Monthly Appendix Table */}
            <section className="console-bento overflow-hidden">
              <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
                <h2 className="font-display text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">Monthly appendix</h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  Complete delivered revenue ledger by IST month
                </p>
              </div>
              {allTime.monthlySeries.length === 0 ? (
                <div className="px-5 py-10 text-center text-[13px] text-[var(--text-muted)]">
                  No monthly revenue data yet.
                </div>
              ) : (
                <div className="console-table-wrap">
                  <table className="console-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th className="!text-right">Orders</th>
                        <th className="!text-right">Weight (kg)</th>
                        <th className="!text-right">B2C</th>
                        <th className="!text-right">B2B</th>
                        <th className="!text-right">Total</th>
                        <th className="!text-right">Rev/kg</th>
                        <th className="!text-right">Active cust.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...allTime.monthlySeries].reverse().map((row) => (
                        <tr key={row.monthKey}>
                          <td className="font-semibold text-[var(--text-primary)]">{row.label}</td>
                          <td className="tabular text-right text-[var(--text-secondary)]">{row.ordersDelivered.toLocaleString("en-IN")}</td>
                          <td className="tabular text-right text-[var(--text-secondary)]">
                            {row.weightKg > 0 ? row.weightKg.toFixed(1) : (row.monthKey < "2026-01" ? "Not recorded" : "0.0")}
                          </td>
                          <td className="tabular text-right text-[var(--text-secondary)]">{inr(row.b2cRevenue)}</td>
                          <td className="tabular text-right text-[var(--text-secondary)]">{inr(row.b2bRevenue)}</td>
                          <td className="tabular text-right font-semibold text-[var(--text-primary)]">{inr(row.totalRevenue)}</td>
                          <td className="tabular text-right text-[var(--text-secondary)]">{row.revPerKg ? inr(row.revPerKg) : "—"}</td>
                          <td className="tabular text-right text-[var(--text-secondary)]">{row.activeCustomers.toLocaleString("en-IN")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
