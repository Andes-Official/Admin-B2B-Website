import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, getDocs } from "firebase/firestore";
import { FiDownload } from "react-icons/fi";
import { db } from "../firebase";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminTopBar from "../components/Layout/AdminTopBar";
import { ConsoleSkeleton, EChartCard, RollingNumber, StatusPill } from "../components/ui";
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

  // All-time reconciled snapshot
  const allTime = useMemo(
    () =>
      computeCanonicalAnalytics({
        orders,
        catalog,
        periodDays: "all",
        storeId: activeStoreId || "all",
        excludeTestOrders: true,
        excludeTestRiders: true,
      }),
    [orders, catalog, activeStoreId]
  );

  // Trailing 30-day run rate snapshot
  const last30 = useMemo(
    () =>
      computeCanonicalAnalytics({
        orders,
        catalog,
        periodDays: 30,
        storeId: activeStoreId || "all",
        excludeTestOrders: true,
        excludeTestRiders: true,
      }),
    [orders, catalog, activeStoreId]
  );

  // Trailing 90-day vs preceding 90-day QoQ growth
  const qoq = useMemo(() => {
    const cur90 = computeCanonicalAnalytics({
      orders,
      catalog,
      periodDays: 90,
      storeId: activeStoreId || "all",
      excludeTestOrders: true,
      excludeTestRiders: true,
    });
    return {
      revenue90d: cur90.kpis.netRevenue,
      prevRevenue90d: cur90.kpis.prevNetRevenue,
      deltaPct: cur90.kpis.prevPeriodDeltaPct,
    };
  }, [orders, catalog, activeStoreId]);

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
    const accent = isDark ? "#38bdf8" : "#0ea5e9";
    const emerald = isDark ? "#34d399" : "#10b981";
    const lineColor = isDark ? "#f1f5f9" : "#0f172a";
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const m = series[idx];
          return `${m.label}<br/>B2C: <b>${inr(m.b2cRevenue)}</b><br/>B2B: <b>${inr(m.b2bRevenue)}</b><br/>Total: <b>${inr(m.totalRevenue)}</b><br/>Orders: ${m.ordersDelivered} delivered (${m.weightKg.toFixed(1)} kg)`;
        },
      },
      legend: { bottom: 0 },
      xAxis: {
        type: "category",
        data: series.map((m) => m.label),
        axisLabel: { rotate: series.length > 8 ? 22 : 0 },
      },
      yAxis: [
        {
          type: "value",
          name: "Revenue",
          axisLabel: {
            formatter: (v) =>
              v >= 100000 ? `₹${(v / 100000).toFixed(1)}L` : v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`,
          },
        },
        {
          type: "value",
          name: "Orders",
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
          itemStyle: { color: accent },
        },
        {
          name: "B2B Revenue",
          type: "bar",
          stack: "rev",
          barMaxWidth: 28,
          data: series.map((m) => m.b2bRevenue),
          itemStyle: { color: emerald, borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Delivered Orders",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.25,
          data: series.map((m) => m.ordersDelivered),
          lineStyle: { width: 2, color: lineColor },
          itemStyle: { color: lineColor },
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
    <div className="flex min-h-screen overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      <AdminSidebar
        activeTab="investors"
        setActiveTab={handleSidebarTabChange}
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      <main className="ml-0 flex min-h-screen min-w-0 flex-1 flex-col lg:ml-[var(--admin-rail-w,212px)]">
        <AdminTopBar
          title="Investor Relations"
          hideDateFilter
          onMenuClick={() => setIsMobileMenuOpen(true)}
        />

        {!isDataLoaded ? (
          <ConsoleSkeleton variant="page" />
        ) : (
          <div className="min-w-0 space-y-5 p-4 pb-24 sm:p-6 lg:p-8 lg:pb-12">
            {/* Header Strip */}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="font-display text-[22px] font-bold tracking-[-0.025em] text-[var(--text-primary)] sm:text-[26px]">
                    Investor Performance Report
                  </h1>
                  <StatusPill label="Live · IST" tone="emerald" size="xs" />
                </div>
                <p className="mt-1 text-[13px] text-[var(--text-muted)]">
                  Reconciled read-only view ·{" "}
                  <span className="tabular">
                    {allTime.meta.start} to {allTime.meta.end}
                  </span>{" "}
                  (test orders &amp; test riders excluded)
                </p>
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="console-btn-secondary print:hidden"
              >
                <FiDownload size={14} />
                Print / Export PDF
              </button>
            </div>

            {/* Primary KPIs */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <div className="console-card p-5">
                <p className="text-[12px] font-medium text-[var(--text-muted)]">Cumulative net revenue</p>
                <div className="mt-2 font-display text-[28px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                  <RollingNumber value={allTime.kpis.netRevenue} prefix="₹" formatINR />
                </div>
                <p className="tabular mt-2 text-[12px] text-[var(--text-secondary)]">
                  {inrCompact(allTime.kpis.netRevenue)} · {allTime.kpis.ordersDelivered.toLocaleString("en-IN")} delivered orders
                </p>
              </div>

              <div className="console-card p-5">
                <p className="text-[12px] font-medium text-[var(--text-muted)]">30-day revenue run rate</p>
                <div className="mt-2 font-display text-[28px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                  <RollingNumber value={annualizedRunRate} prefix="₹" formatINR />
                </div>
                <p className="tabular mt-2 text-[12px] text-[var(--text-secondary)]">
                  {inr(last30.kpis.netRevenue)} trailing 30d × 12
                  {qoq.deltaPct !== null && (
                    <>
                      {" · "}
                      <span className={qoq.deltaPct >= 0 ? "text-[var(--sem-emerald-fg)]" : "text-[var(--sem-rose-fg)]"}>
                        {qoq.deltaPct >= 0 ? "+" : ""}
                        {qoq.deltaPct.toFixed(1)}% QoQ
                      </span>
                    </>
                  )}
                </p>
              </div>

              <div className="console-card p-5">
                <p className="text-[12px] font-medium text-[var(--text-muted)]">Delivered weight &amp; yield</p>
                <div className="mt-2 font-display text-[28px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                  <RollingNumber value={allTime.kpis.deliveredWeightKg} suffix=" kg" decimals={1} />
                </div>
                <p className="tabular mt-2 text-[12px] text-[var(--text-secondary)]">
                  {inr(allTime.kpis.revPerKg)}/kg blended yield
                </p>
              </div>

              <div className="console-card p-5">
                <p className="text-[12px] font-medium text-[var(--text-muted)]">Active B2C customers (30d)</p>
                <div className="mt-2 font-display text-[28px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)]">
                  <RollingNumber value={last30.kpis.activeCustomers} formatINR />
                </div>
                <p className="tabular mt-2 text-[12px] text-[var(--text-secondary)]">
                  {last30.kpis.repeatSharePct.toFixed(1)}% repeat share · {allTime.kpis.activeCustomers.toLocaleString("en-IN")} all-time
                </p>
              </div>
            </div>

            {/* Monthly Trajectory Chart */}
            <EChartCard
              title="Monthly revenue & order trajectory"
              subtitle="Live B2C + B2B delivered net revenue and completed orders grouped by IST month"
              option={monthlyChartOption}
              height={340}
              empty={!monthlyChartOption}
              emptyText="No delivered orders available yet to chart monthly trajectory."
            />

            {/* Segment Mix + Margin Summary */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <section className="console-card p-5">
                <h2 className="font-display text-[15px] font-bold text-[var(--text-primary)]">
                  B2B vs B2C revenue mix
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  Cumulative delivered net revenue distribution
                </p>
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

              <section className="console-card p-5">
                <h2 className="font-display text-[15px] font-bold text-[var(--text-primary)]">
                  Quarterly &amp; unit snapshot
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  Live figures reconciled with Analytics &amp; Overview
                </p>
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
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">30-day Net revenue</span>
                    <span className="tabular font-semibold text-[var(--text-primary)]">{inr(last30.kpis.netRevenue)}</span>
                  </div>
                  <div className="flex items-center justify-between py-2.5">
                    <span className="text-[var(--text-secondary)]">30-day Revenue per kg</span>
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
            <section className="console-card overflow-hidden">
              <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
                <h2 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Monthly appendix</h2>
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
                          <td className="tabular text-right text-[var(--text-secondary)]">{row.weightKg.toFixed(1)}</td>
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
