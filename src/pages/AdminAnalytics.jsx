import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { collection, getDocs } from "firebase/firestore";
import {
  FiArrowUpRight,
  FiBarChart2,
  FiDownload,
  FiFileText,
  FiSearch,
  FiExternalLink,
} from "react-icons/fi";
import { db } from "../firebase";
import { useHostelAuth, useHostelOrders } from "../context/HostelAuthContext";
import { useStore } from "../context/StoreContext";
import { useTheme } from "../context/ThemeContext";
import { useUrlState } from "../hooks/useUrlState";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import {
  ConsoleSkeleton,
  EChartCard,
  RollingNumber,
  SlidingTabs,
  StatusPill,
} from "../components/ui";
import {
  computeCanonicalAnalytics,
  downloadCsv,
  downloadExcelXls,
} from "../utils/canonicalAnalytics";

const PERIOD_OPTIONS = [
  { value: "7", label: "7d" },
  { value: "30", label: "30d" },
  { value: "60", label: "60d" },
  { value: "120", label: "120d" },
  { value: "365", label: "365d" },
  { value: "all", label: "All" },
];

const ANALYTICS_TABS = [
  { id: "executive", label: "Executive & Revenue" },
  { id: "orders", label: "Orders & Leakage" },
  { id: "customers", label: "Customers & Cohorts" },
  { id: "services", label: "Services & Ops" },
  { id: "riders", label: "Riders & Zones" },
  { id: "ledger", label: "Order Ledger" },
];

const LEGACY_SLUG_TO_TAB = {
  "executive-overview": "executive",
  "revenue-and-unit-economics": "executive",
  "order-intelligence": "orders",
  "forecasting-and-alerts": "orders",
  "customer-acquisition-and-orders": "customers",
  "retention-and-cohorts": "customers",
  "subscription-analytics": "customers",
  "marketing-and-conversion": "customers",
  "service-intelligence": "services",
  "dark-store-and-processing": "services",
  "customer-experience": "services",
  "rider-and-logistics": "riders",
  "location-intelligence": "riders",
  "order-records": "ledger",
};

const inr = (n) =>
  `₹${Math.round(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-IN")}`;

function chartPalette(isDark) {
  return {
    accent: isDark ? "#38bdf8" : "#1390f1",
    accentFillTop: isDark ? "rgba(56,189,248,0.26)" : "rgba(19,144,241,0.18)",
    accentFillBottom: isDark ? "rgba(56,189,248,0.01)" : "rgba(19,144,241,0.00)",
    emerald: isDark ? "#34d399" : "#10b981",
    amber: isDark ? "#fbbf24" : "#f59e0b",
    rose: isDark ? "#fb7185" : "#e11d48",
    violet: isDark ? "#a78bfa" : "#7c3aed",
    slate: isDark ? "#94a3b8" : "#64748b",
    text: isDark ? "#e2e8f0" : "#0f172a",
    muted: isDark ? "#94a3b8" : "#64748b",
    surface: isDark ? "#0c1526" : "#ffffff",
    border: isDark ? "rgba(148,163,184,0.16)" : "#e2e8f0",
    heatLow: isDark ? "#111d33" : "#f1f5f9",
    heatMid: isDark ? "#0369a1" : "#7dd3fc",
    heatHigh: isDark ? "#38bdf8" : "#0369a1",
  };
}

function KpiTile({ label, value, prefix = "", suffix = "", decimals = 0, formatINR = false, sub = null, className = "" }) {
  return (
    <div className={`flex min-w-0 flex-col justify-between p-4 sm:p-5 ${className}`}>
      <p className="text-[11.5px] font-medium text-[var(--text-muted)]">{label}</p>
      <div className="mt-2.5 font-display text-[clamp(24px,2.4vw,30px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
        <RollingNumber value={value} prefix={prefix} suffix={suffix} decimals={decimals} formatINR={formatINR} />
      </div>
      {sub && <div className="mt-2 text-[11.5px] font-medium text-[var(--text-secondary)]">{sub}</div>}
    </div>
  );
}

function DeltaText({ pct, label = "vs prior" }) {
  if (pct === null || pct === undefined || !Number.isFinite(pct)) {
    return <span className="text-[var(--text-muted)]">Prior period unavailable</span>;
  }
  const positive = pct >= 0;
  return (
    <span className="tabular">
      <span className={positive ? "font-semibold text-[var(--sem-emerald-fg)]" : "font-semibold text-[var(--sem-rose-fg)]"}>
        {positive ? "+" : ""}
        {pct.toFixed(1)}%
      </span>{" "}
      <span className="text-[var(--text-muted)]">{label}</span>
    </span>
  );
}

function ExecutiveRevenueTab({ data, isDark }) {
  const pal = chartPalette(isDark);
  const { kpis, dailySeries, waterfall, channels } = data;

  const revenueAreaOption = useMemo(() => {
    if (!dailySeries.length) return null;
    return {
      tooltip: {
        trigger: "axis",
        valueFormatter: (val) => inr(val),
      },
      xAxis: {
        type: "category",
        data: dailySeries.map((d) => d.label),
        boundaryGap: false,
      },
      yAxis: {
        type: "value",
        axisLabel: {
          formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`),
        },
      },
      series: [
        {
          name: "Net Revenue",
          type: "line",
          smooth: 0.42,
          showSymbol: false,
          symbol: "circle",
          symbolSize: 6,
          data: dailySeries.map((d) => d.netRevenue),
          lineStyle: {
            width: 2.25,
            color: pal.accent,
            ...(isDark ? { shadowColor: "rgba(56,189,248,0.34)", shadowBlur: 10 } : {}),
          },
          itemStyle: { color: pal.accent },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: pal.accentFillTop },
                { offset: 1, color: pal.accentFillBottom },
              ],
            },
          },
        },
      ],
    };
  }, [dailySeries, pal]);

  const waterfallOption = useMemo(() => {
    const gross = kpis.grossRevenue;
    const disc = kpis.discounts;
    const cost = Math.max(0, kpis.netRevenue - waterfall.netMargin);
    const margin = waterfall.netMargin;
    const labels = ["Gross Revenue", "Discounts", "Est. Cost", "Net Margin"];
    const base = [0, Math.max(0, gross - disc), Math.max(0, margin), 0];
    const bars = [
      { value: gross, itemStyle: { color: pal.accent, borderRadius: [4, 4, 0, 0] } },
      { value: disc, itemStyle: { color: pal.amber, borderRadius: [4, 4, 0, 0] } },
      { value: cost, itemStyle: { color: pal.rose, borderRadius: [4, 4, 0, 0] } },
      {
        value: Math.abs(margin),
        itemStyle: { color: margin >= 0 ? pal.emerald : pal.rose, borderRadius: [4, 4, 0, 0] },
      },
    ];
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const signed = idx === 1 ? -disc : idx === 2 ? -cost : idx === 3 ? margin : gross;
          return `${labels[idx]}: <b>${signed < 0 ? "-" : ""}${inr(Math.abs(signed))}</b>`;
        },
      },
      xAxis: { type: "category", data: labels },
      yAxis: {
        type: "value",
        axisLabel: { formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`) },
      },
      series: [
        {
          name: "Offset",
          type: "bar",
          stack: "wf",
          silent: true,
          itemStyle: { color: "transparent", borderColor: "transparent" },
          emphasis: { itemStyle: { color: "transparent" } },
          data: base,
        },
        {
          name: "Amount",
          type: "bar",
          stack: "wf",
          barMaxWidth: 46,
          data: bars,
          label: {
            show: true,
            position: "top",
            color: pal.muted,
            fontSize: 11,
            formatter: (p) => {
              const idx = p.dataIndex;
              const signed = idx === 1 ? -disc : idx === 2 ? -cost : idx === 3 ? margin : gross;
              return `${signed < 0 ? "-" : ""}${inr(Math.abs(signed))}`;
            },
          },
        },
      ],
    };
  }, [kpis, waterfall, pal]);

  const segmentOption = useMemo(() => {
    const total = kpis.b2cRevenue + kpis.b2bRevenue;
    if (total <= 0) return null;
    return {
      tooltip: {
        trigger: "item",
        formatter: (p) => `${p.name}: <b>${inr(p.value)}</b> (${p.percent}%)`,
      },
      legend: { bottom: 0, left: "center" },
      series: [
        {
          name: "Segment",
          type: "pie",
          radius: ["54%", "78%"],
          center: ["50%", "44%"],
          itemStyle: { borderColor: pal.surface, borderWidth: 2 },
          label: { show: false },
          data: [
            { value: kpis.b2cRevenue, name: "Consumer (B2C)", itemStyle: { color: pal.accent } },
            { value: kpis.b2bRevenue, name: "Institutional (B2B)", itemStyle: { color: pal.emerald } },
          ],
        },
      ],
    };
  }, [kpis.b2cRevenue, kpis.b2bRevenue, pal]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="Net revenue"
          value={kpis.netRevenue}
          prefix="₹"
          formatINR
          sub={<DeltaText pct={kpis.prevPeriodDeltaPct} />}
          className="border-b border-[var(--border-hairline)] sm:border-r xl:border-b-0"
        />
        <KpiTile
          label="Revenue per kg"
          value={kpis.revPerKg}
          prefix="₹"
          formatINR
          sub={<span className="tabular">{kpis.deliveredWeightKg.toLocaleString("en-IN")} kg delivered</span>}
          className="border-b border-[var(--border-hairline)] xl:border-r xl:border-b-0"
        />
        <KpiTile
          label="Orders delivered"
          value={kpis.ordersDelivered}
          formatINR
          sub={<span className="tabular">{kpis.deliveryRatePct}% of {kpis.ordersPlaced.toLocaleString("en-IN")} placed</span>}
          className="border-b border-[var(--border-hairline)] sm:border-b-0 sm:border-r"
        />
        <KpiTile
          label="Average order value"
          value={kpis.aovOverall}
          prefix="₹"
          formatINR
          sub={<span className="tabular">B2C AOV {inr(kpis.aovB2C)} · {kpis.paidSharePct}% paid</span>}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <EChartCard
            title="Daily net revenue"
            subtitle={`${data.meta.start} to ${data.meta.end} · IST`}
            option={revenueAreaOption}
            height={290}
            empty={!dailySeries.length || kpis.netRevenue === 0}
            emptyText="No delivered revenue recorded in this window."
          />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <EChartCard
            title="Unit economics waterfall"
            subtitle={
              waterfall.hasEstimatedCosts
                ? `Est. margin ${waterfall.marginPct}% (catalog defaults marked estimated)`
                : `Margin ${waterfall.marginPct}% from catalog estCostInr`
            }
            option={waterfallOption}
            height={290}
            empty={kpis.grossRevenue === 0}
            emptyText="No delivered orders to build unit economics."
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-4">
          <EChartCard
            title="B2C vs B2B revenue mix"
            subtitle="Delivered net revenue split"
            option={segmentOption}
            height={280}
            empty={kpis.b2cRevenue + kpis.b2bRevenue === 0}
            emptyText="No revenue split available."
          />
        </div>
        <section className="console-card min-w-0 overflow-hidden lg:col-span-8">
          <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
            <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">7-channel breakdown</h3>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              Reconciled net revenue and volume across all booking channels
            </p>
          </div>
          <div className="console-table-wrap">
            <table className="console-table">
              <thead>
                <tr>
                  <th>Channel</th>
                  <th className="!text-right">Placed</th>
                  <th className="!text-right">Delivered</th>
                  <th className="!text-right">Weight (kg)</th>
                  <th className="!text-right">Rev/kg</th>
                  <th className="!text-right">Net revenue</th>
                  <th className="!text-right">Share</th>
                </tr>
              </thead>
              <tbody>
                {channels.map((ch) => (
                  <tr key={ch.channel}>
                    <td className="font-medium text-[var(--text-primary)]">{ch.channel}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{ch.placed.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{ch.delivered.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{ch.weightKg.toFixed(1)}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{ch.revPerKg ? inr(ch.revPerKg) : "—"}</td>
                    <td className="tabular text-right font-semibold text-[var(--text-primary)]">{inr(ch.netRevenue)}</td>
                    <td className="tabular text-right text-[var(--text-muted)]">{ch.sharePct.toFixed(1)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}

function OrdersLeakageTab({ data, isDark }) {
  const pal = chartPalette(isDark);
  const { kpis, sankey, dailySeries, forecast7d, heatmap, cancellations } = data;

  const sankeyOption = useMemo(() => {
    if (!sankey.links.length) return null;
    return {
      tooltip: { trigger: "item", triggerOn: "mousemove" },
      series: [
        {
          type: "sankey",
          left: 12,
          right: 120,
          top: 12,
          bottom: 12,
          emphasis: { focus: "adjacency" },
          nodeGap: 12,
          nodeWidth: 16,
          lineStyle: { color: "source", curveness: 0.45, opacity: isDark ? 0.42 : 0.35 },
          label: { color: pal.text, fontSize: 11.5, fontFamily: "Inter, system-ui, sans-serif" },
          data: sankey.nodes.map((n) => ({
            ...n,
            itemStyle: {
              color: n.name === "Delivered"
                ? pal.emerald
                : n.name.startsWith("Cancelled")
                  ? pal.rose
                  : n.name === "Placed"
                    ? pal.accent
                    : n.name === "In Processing" || n.name === "Awaiting Pickup"
                      ? pal.amber
                      : pal.slate,
            },
          })),
          links: sankey.links,
        },
      ],
    };
  }, [sankey, pal, isDark]);

  const trendForecastOption = useMemo(() => {
    if (!dailySeries.length) return null;
    const recent = dailySeries.slice(-30);
    const labels = [...recent.map((d) => d.label), ...forecast7d.map((f) => f.label)];
    const actualData = [...recent.map((d) => d.placed), ...forecast7d.map(() => null)];
    const forecastData = [
      ...recent.map((_, i) => (i === recent.length - 1 ? recent[recent.length - 1].placed : null)),
      ...forecast7d.map((f) => f.predictedOrders),
    ];
    return {
      tooltip: { trigger: "axis" },
      legend: { bottom: 0 },
      xAxis: { type: "category", data: labels },
      yAxis: { type: "value", minInterval: 1 },
      series: [
        {
          name: "Orders placed",
          type: "line",
          smooth: 0.2,
          data: actualData,
          lineStyle: { width: 2.2, color: pal.accent },
          itemStyle: { color: pal.accent },
          showSymbol: recent.length <= 16,
        },
        {
          name: "7-day forecast",
          type: "line",
          smooth: 0.2,
          data: forecastData,
          lineStyle: { width: 2, type: "dashed", color: pal.violet },
          itemStyle: { color: pal.violet },
          symbolSize: 5,
        },
      ],
    };
  }, [dailySeries, forecast7d, pal]);

  const heatmapOption = useMemo(() => {
    return {
      tooltip: {
        position: "top",
        formatter: (p) => {
          const [h, d, c] = p.data;
          return `${heatmap.weekdayLabels[d]} ${heatmap.hourLabels[h]}:00 IST — <b>${c}</b> orders`;
        },
      },
      grid: { left: 42, right: 16, top: 10, bottom: 38, containLabel: false },
      xAxis: {
        type: "category",
        data: heatmap.hourLabels,
        splitArea: { show: false },
        axisLabel: { interval: 2, color: pal.muted, fontSize: 10.5 },
      },
      yAxis: {
        type: "category",
        data: heatmap.weekdayLabels,
        splitArea: { show: false },
        axisLabel: { color: pal.muted, fontSize: 11 },
      },
      visualMap: {
        min: 0,
        max: Math.max(1, heatmap.max),
        show: false,
        inRange: {
          color: [pal.heatLow, pal.heatMid, pal.heatHigh],
        },
      },
      series: [
        {
          name: "Orders",
          type: "heatmap",
          data: heatmap.data,
          itemStyle: {
            borderColor: pal.surface,
            borderWidth: 2,
            borderRadius: 3,
          },
        },
      ],
    };
  }, [heatmap, pal]);

  const cancelOption = useMemo(() => {
    const active = cancellations.filter((c) => c.count > 0);
    if (!active.length) return null;
    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 10, right: 20, top: 12, bottom: 10, containLabel: true },
      xAxis: { type: "value", minInterval: 1 },
      yAxis: { type: "category", data: [...active].reverse().map((c) => c.bucket) },
      series: [
        {
          name: "Cancelled orders",
          type: "bar",
          barMaxWidth: 22,
          data: [...active].reverse().map((c) => c.count),
          itemStyle: { color: pal.rose, borderRadius: [0, 4, 4, 0] },
        },
      ],
    };
  }, [cancellations, pal]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Orders placed" value={kpis.ordersPlaced} formatINR sub={<DeltaText pct={kpis.ordersDeltaPct} />} className="border-b border-[var(--border-hairline)] sm:border-r xl:border-b-0" />
        <KpiTile label="Delivered" value={kpis.ordersDelivered} formatINR sub={<span className="tabular">{kpis.deliveryRatePct}% conversion</span>} className="border-b border-[var(--border-hairline)] xl:border-r xl:border-b-0" />
        <KpiTile label="Cancelled" value={kpis.ordersCancelled} formatINR sub={<span className="tabular">{kpis.cancelRatePct}% cancel rate</span>} className="border-b border-[var(--border-hairline)] sm:border-b-0 sm:border-r" />
        <KpiTile label="Open in-flight" value={kpis.ordersOpen} formatINR sub={<span className="tabular">{kpis.ordersOverdue} overdue</span>} />
      </div>

      <EChartCard
        title="Order leakage funnel"
        subtitle={
          sankey.conserved
            ? "Conserved end-to-end flow from placed orders to delivered, in-process, or cancelled bucket"
            : "Flow breakdown across lifecycle stages"
        }
        option={sankeyOption}
        height={320}
        empty={!sankey.links.length}
        emptyText="No orders available in this period to render funnel."
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <EChartCard
            title="Order volume & 7-day trailing forecast"
            subtitle="14-day moving average with weekend demand adjustment"
            option={trendForecastOption}
            height={280}
            empty={!dailySeries.length}
            emptyText="No daily trend data in this period."
          />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <EChartCard
            title="Cancellation reasons (6 buckets)"
            subtitle={
              data.meta.invalidCancelReasonsCount > 0
                ? `${data.meta.invalidCancelReasonsCount} row(s) flagged with invalid "delivery/drop done" text under Other`
                : "Normalized free-text cancellation buckets"
            }
            option={cancelOption}
            height={280}
            empty={!cancellations.some((c) => c.count > 0)}
            emptyText="No cancellations in this period."
          />
        </div>
      </div>

      <EChartCard
        title="24×7 demand heatmap (IST)"
        subtitle={
          heatmap.missingHourCount > 0
            ? `Hour-by-day order creation density · ${heatmap.missingHourCount} order(s) without exact clock timestamp omitted`
            : "Hour-by-day order creation density in Asia/Kolkata (+05:30)"
        }
        option={heatmapOption}
        height={270}
        empty={heatmap.max === 0}
        emptyText="No timestamped orders available for the hourly heatmap."
      />
    </div>
  );
}

function CustomersCohortsTab({ data, isDark }) {
  const pal = chartPalette(isDark);
  const { kpis, cohorts, sources, subscriptions } = data;

  const sourceOption = useMemo(() => {
    const top = sources.slice(0, 8);
    if (!top.length) return null;
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const row = [...top].reverse()[idx];
          return `${row.source}: <b>${row.customers}</b> customers · ${inr(row.revenue)}`;
        },
      },
      grid: { left: 10, right: 20, top: 12, bottom: 10, containLabel: true },
      xAxis: { type: "value", minInterval: 1 },
      yAxis: { type: "category", data: [...top].reverse().map((s) => s.source) },
      series: [
        {
          name: "New customers",
          type: "bar",
          barMaxWidth: 20,
          data: [...top].reverse().map((s) => s.customers),
          itemStyle: { color: pal.accent, borderRadius: [0, 4, 4, 0] },
        },
      ],
    };
  }, [sources, pal]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Active B2C customers" value={kpis.activeCustomers} formatINR sub="Distinct delivered customers" className="border-b border-[var(--border-hairline)] sm:border-r xl:border-b-0" />
        <KpiTile label="New customers" value={kpis.newCustomers} formatINR sub="First delivered order in window" className="border-b border-[var(--border-hairline)] xl:border-r xl:border-b-0" />
        <KpiTile label="Repeat customers" value={kpis.repeatCustomers} formatINR sub="First order prior to window" className="border-b border-[var(--border-hairline)] sm:border-b-0 sm:border-r" />
        <KpiTile label="Repeat share" value={kpis.repeatSharePct} suffix="%" decimals={1} sub="Share of active B2C base" />
      </div>

      <section className="console-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">4-month retention cohort grid</h3>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Share of each monthly B2C cohort returning for a delivered order in subsequent IST months
          </p>
        </div>
        <div className="console-table-wrap">
          <table className="console-table">
            <thead>
              <tr>
                <th>Cohort month</th>
                <th className="!text-right">Customers</th>
                <th className="!text-center">Month 0</th>
                <th className="!text-center">Month +1</th>
                <th className="!text-center">Month +2</th>
                <th className="!text-center">Month +3</th>
              </tr>
            </thead>
            <tbody>
              {cohorts.map((row) => (
                <tr key={row.monthKey}>
                  <td className="font-semibold text-[var(--text-primary)]">{row.label}</td>
                  <td className="tabular text-right text-[var(--text-secondary)]">{row.size.toLocaleString("en-IN")}</td>
                  {row.cells.map((cell) => {
                    const pending = cell.pct === null;
                    const alpha = pending || cell.pct === 0 ? 0 : Math.min(0.85, 0.1 + (cell.pct / 100) * 0.72);
                    const highContrast = alpha > 0.48;
                    return (
                      <td key={cell.offset} className="text-center">
                        {pending ? (
                          <span className="text-[var(--text-subtle)]">—</span>
                        ) : (
                          <span
                            className="tabular inline-flex min-w-[68px] items-center justify-center rounded-md px-2 py-1 text-[12px] font-semibold"
                            style={{
                              backgroundColor: alpha > 0 ? `rgba(14, 165, 233, ${alpha})` : "var(--bg-surface-2)",
                              color: highContrast ? "#ffffff" : "var(--text-primary)",
                            }}
                          >
                            {cell.pct.toFixed(0)}%
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-6">
          <EChartCard
            title="Acquisition sources"
            subtitle="New B2C customers by first-order source"
            option={sourceOption}
            height={270}
            empty={!sources.length}
            emptyText="No new B2C customer acquisitions in this period."
          />
        </div>
        <section className="console-card min-w-0 overflow-hidden lg:col-span-6">
          <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
            <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Subscriptions & Pass redemptions</h3>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              <span className="tabular">{subscriptions.planRedemptions}</span> plan orders ({subscriptions.redeemingCustomers} customers, {subscriptions.redeemedWeightKg.toFixed(1)} kg) ·{" "}
              <span className="tabular">{subscriptions.passOrders}</span> Pass orders
            </p>
          </div>
          {subscriptions.byService.length === 0 ? (
            <div className="px-5 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              No subscription plan redemptions recorded in this period.
            </div>
          ) : (
            <div className="console-table-wrap">
              <table className="console-table">
                <thead>
                  <tr>
                    <th>Service</th>
                    <th className="!text-right">Redemptions</th>
                    <th className="!text-right">Weight (kg)</th>
                  </tr>
                </thead>
                <tbody>
                  {subscriptions.byService.map((s) => (
                    <tr key={s.service}>
                      <td className="font-medium text-[var(--text-primary)]">{s.service}</td>
                      <td className="tabular text-right text-[var(--text-secondary)]">{s.orders.toLocaleString("en-IN")}</td>
                      <td className="tabular text-right text-[var(--text-secondary)]">{s.weightKg.toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function ServicesOpsTab({ data, isDark }) {
  const pal = chartPalette(isDark);
  const { kpis, services, cx } = data;

  const serviceBarOption = useMemo(() => {
    const top = services.slice(0, 10);
    if (!top.length) return null;
    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { bottom: 0 },
      xAxis: {
        type: "category",
        data: top.map((s) => (s.service.length > 14 ? `${s.service.slice(0, 13)}…` : s.service)),
        axisLabel: { rotate: top.length > 5 ? 18 : 0 },
      },
      yAxis: {
        type: "value",
        axisLabel: { formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`) },
      },
      series: [
        {
          name: "Net revenue",
          type: "bar",
          barMaxWidth: 24,
          data: top.map((s) => s.revenue),
          itemStyle: { color: pal.accent, borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Est. profit",
          type: "bar",
          barMaxWidth: 24,
          data: top.map((s) => Math.max(0, s.estProfit)),
          itemStyle: { color: pal.emerald, borderRadius: [4, 4, 0, 0] },
        },
      ],
    };
  }, [services, pal]);

  const issuesOption = useMemo(() => {
    const top = cx.byRootCause.slice(0, 8);
    if (!top.length) return null;
    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { bottom: 0 },
      grid: { left: 10, right: 20, top: 12, bottom: 32, containLabel: true },
      xAxis: { type: "value", minInterval: 1 },
      yAxis: { type: "category", data: [...top].reverse().map((c) => c.cause) },
      series: [
        {
          name: "Open",
          type: "bar",
          stack: "iss",
          barMaxWidth: 20,
          data: [...top].reverse().map((c) => c.open),
          itemStyle: { color: pal.rose },
        },
        {
          name: "Resolved",
          type: "bar",
          stack: "iss",
          barMaxWidth: 20,
          data: [...top].reverse().map((c) => c.resolved),
          itemStyle: { color: pal.emerald, borderRadius: [0, 4, 4, 0] },
        },
      ],
    };
  }, [cx.byRootCause, pal]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Delivered weight" value={kpis.deliveredWeightKg} suffix=" kg" decimals={1} sub="Completed order weight" className="border-b border-[var(--border-hairline)] sm:border-r xl:border-b-0" />
        <KpiTile label="Revenue per kg" value={kpis.revPerKg} prefix="₹" formatINR sub="Single reconciled formula" className="border-b border-[var(--border-hairline)] xl:border-r xl:border-b-0" />
        <KpiTile label="Issues logged" value={cx.totalIssues} formatINR sub={<span className="tabular">{cx.issueRatePct}% of delivered · {cx.openIssues} open</span>} className="border-b border-[var(--border-hairline)] sm:border-b-0 sm:border-r" />
        <KpiTile label="Rewash orders" value={cx.rewashCount} formatINR sub={<span className="tabular">{cx.rewashRatePct}% rewash rate</span>} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <EChartCard
            title="Service revenue & estimated profit"
            subtitle="Deduplicated service families joined to catalog estCostInr where present"
            option={serviceBarOption}
            height={290}
            empty={!services.length}
            emptyText="No service records match these filters."
          />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <EChartCard
            title="Customer issues by root cause"
            subtitle="Complaints & operational issues logged in window"
            option={issuesOption}
            height={290}
            empty={!cx.byRootCause.length}
            emptyText="No complaints or issues recorded in this window."
          />
        </div>
      </div>

      <section className="console-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Service profitability</h3>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Costs without catalog <code className="font-mono text-[11px]">estCostInr</code> are transparently labeled <span className="font-semibold">Est.</span>
          </p>
        </div>
        {services.length === 0 ? (
          <div className="px-5 py-10 text-center text-[12.5px] text-[var(--text-muted)]">No service records found.</div>
        ) : (
          <div className="console-table-wrap">
            <table className="console-table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th className="!text-right">Placed</th>
                  <th className="!text-right">Delivered</th>
                  <th className="!text-right">Weight (kg)</th>
                  <th className="!text-right">Revenue</th>
                  <th className="!text-right">Cost basis</th>
                  <th className="!text-right">Margin</th>
                </tr>
              </thead>
              <tbody>
                {services.map((s) => (
                  <tr key={s.service}>
                    <td className="font-medium text-[var(--text-primary)]">{s.service}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{s.placed.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{s.delivered.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{s.weightKg.toFixed(1)}</td>
                    <td className="tabular text-right font-semibold text-[var(--text-primary)]">{inr(s.revenue)}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">
                      {inr(s.estCost)}
                      {s.estimated && <span className="ml-1 text-[10.5px] text-[var(--text-muted)]">Est.</span>}
                    </td>
                    <td className="tabular text-right font-semibold text-[var(--text-primary)]">
                      {s.revenue > 0 ? `${s.marginPct.toFixed(1)}%` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function RidersZonesTab({ data, isDark, getManagerPortalUrl }) {
  const pal = chartPalette(isDark);
  const { stores, riders, zones, kpis } = data;

  const zoneOption = useMemo(() => {
    const top = zones.slice(0, 10);
    if (!top.length) return null;
    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { bottom: 0 },
      xAxis: {
        type: "category",
        data: top.map((z) => (z.zone.length > 13 ? `${z.zone.slice(0, 12)}…` : z.zone)),
        axisLabel: { rotate: top.length > 5 ? 18 : 0 },
      },
      yAxis: { type: "value", minInterval: 1 },
      series: [
        {
          name: "Orders placed",
          type: "bar",
          barMaxWidth: 20,
          data: top.map((z) => z.placed),
          itemStyle: { color: pal.accent, borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Cancelled",
          type: "bar",
          barMaxWidth: 20,
          data: top.map((z) => z.cancelled),
          itemStyle: { color: pal.amber, borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Outside area",
          type: "bar",
          barMaxWidth: 20,
          data: top.map((z) => z.outsideAreaCancels),
          itemStyle: { color: pal.rose, borderRadius: [4, 4, 0, 0] },
        },
      ],
    };
  }, [zones, pal]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile label="Active riders" value={riders.length} formatINR sub={data.meta.testRidersExcludedCount > 0 ? `${data.meta.testRidersExcludedCount} test rider rows hidden` : "Deduplicated roster"} className="border-b border-[var(--border-hairline)] sm:border-r xl:border-b-0" />
        <KpiTile label="Deliveries completed" value={kpis.ordersDelivered} formatINR sub={`${kpis.ordersOpen} open in-flight`} className="border-b border-[var(--border-hairline)] xl:border-r xl:border-b-0" />
        <KpiTile label="Weight handled" value={kpis.deliveredWeightKg} suffix=" kg" decimals={1} sub="Completed deliveries" className="border-b border-[var(--border-hairline)] sm:border-b-0 sm:border-r" />
        <KpiTile label="Pune zones active" value={zones.length} formatINR sub="Resolved by GPS / address" />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {stores.map((st) => {
          const comingSoon = Boolean(st.isComingSoon || st.status === "coming_soon");
          return (
            <section key={st.id} className="console-card flex flex-col justify-between p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-[15.5px] font-bold text-[var(--text-primary)]">{st.name}</h3>
                  <p className="mt-0.5 font-mono text-[11.5px] text-[var(--text-muted)]">{st.id}</p>
                </div>
                {comingSoon ? (
                  <span
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold"
                    style={{
                      borderColor: "var(--sem-amber-bd)",
                      backgroundColor: "var(--sem-amber-bg)",
                      color: "var(--sem-amber-fg)",
                    }}
                  >
                    Launching 15 Jan
                  </span>
                ) : (
                  <a
                    href={getManagerPortalUrl({ tab: st.type === "dark_store" ? "floor" : "counter", storeId: st.id })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="console-btn-secondary shrink-0 !px-2.5 !py-1.5 !text-[11.5px]"
                  >
                    {st.type === "dark_store" ? "Open Floor" : "Open Counter"}
                    <FiArrowUpRight size={13} />
                  </a>
                )}
              </div>
              {comingSoon ? (
                <div className="mt-5 border-t border-[var(--border-hairline)] pt-4 text-[12.5px] text-[var(--text-secondary)]">
                  Under works · Launches 15 January 2027. Bhugaon area pickups and deliveries are fulfilled by Kothrud HQ.
                </div>
              ) : (
                <div className="mt-5 grid grid-cols-4 gap-3 border-t border-[var(--border-hairline)] pt-4">
                  <div>
                    <p className="text-[11px] font-medium text-[var(--text-muted)]">Revenue</p>
                    <p className="tabular mt-1 text-[15px] font-bold text-[var(--text-primary)]">{inr(st.revenue)}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-[var(--text-muted)]">Rev/kg</p>
                    <p className="tabular mt-1 text-[15px] font-bold text-[var(--text-primary)]">{st.revPerKg ? inr(st.revPerKg) : "—"}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-[var(--text-muted)]">Delivered</p>
                    <p className="tabular mt-1 text-[15px] font-bold text-[var(--text-primary)]">{st.delivered}</p>
                  </div>
                  <div>
                    <p className="text-[11px] font-medium text-[var(--text-muted)]">Overdue</p>
                    <p className={`tabular mt-1 text-[15px] font-bold ${st.overdue > 0 ? "text-[var(--sem-rose-fg)]" : "text-[var(--text-primary)]"}`}>
                      {st.overdue}
                    </p>
                  </div>
                </div>
              )}
            </section>
          );
        })}
      </div>

      <EChartCard
        title="Pune zone demand vs cancellation hotspots"
        subtitle="Top active zones showing total placed, cancelled, and outside-area cancellations"
        option={zoneOption}
        height={290}
        empty={!zones.length}
        emptyText="No zone activity recorded in this window."
      />

      <section className="console-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Rider performance</h3>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Duplicate names merged (e.g. Maruti / Maruti1). SLA is computed strictly from real promised and delivered timestamps.
          </p>
        </div>
        {riders.length === 0 ? (
          <div className="px-5 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
            No riders recorded in this window.
          </div>
        ) : (
          <div className="console-table-wrap">
            <table className="console-table">
              <thead>
                <tr>
                  <th>Rider</th>
                  <th className="!text-right">Placed</th>
                  <th className="!text-right">Delivered</th>
                  <th className="!text-right">Open</th>
                  <th className="!text-right">Weight (kg)</th>
                  <th className="!text-right">Revenue</th>
                  <th className="!text-right">On-Time SLA</th>
                </tr>
              </thead>
              <tbody>
                {riders.map((r) => (
                  <tr key={r.name}>
                    <td className="font-medium text-[var(--text-primary)]">{r.name}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{r.placed.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right font-semibold text-[var(--text-primary)]">{r.delivered.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{r.open.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{r.weightKg.toFixed(1)}</td>
                    <td className="tabular text-right text-[var(--text-primary)]">{inr(r.revenue)}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">
                      {r.onTimePct !== null ? (
                        <span className="font-semibold text-[var(--text-primary)]">
                          {r.onTimePct.toFixed(1)}%{" "}
                          <span className="text-[11px] font-normal text-[var(--text-muted)]">({r.slaSampleSize})</span>
                        </span>
                      ) : (
                        <span className="text-[11.5px] text-[var(--text-muted)]">No SLA timestamp</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

const LEDGER_FILTERS = [
  { id: "all", label: "All" },
  { id: "open", label: "Open" },
  { id: "overdue", label: "Overdue" },
  { id: "delivered", label: "Delivered" },
  { id: "cancelled", label: "Cancelled" },
  { id: "unpaid", label: "Unpaid" },
];

function OrderLedgerTab({ data, getManagerPortalUrl, initialFilter = "all" }) {
  const [query, setQuery] = useState("");
  const [quickFilter, setQuickFilter] = useState(initialFilter);
  const [sortBy, setSortBy] = useState("dayDesc");
  const [page, setPage] = useState(0);
  const pageSize = 25;

  useEffect(() => {
    setQuickFilter(initialFilter);
    setPage(0);
  }, [initialFilter]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^#/, "");
    const list = data.ledgerRows.filter((row) => {
      if (quickFilter === "open" && !row.isOpen) return false;
      if (quickFilter === "overdue" && !row.isOverdue) return false;
      if (quickFilter === "delivered" && !row.isDelivered) return false;
      if (quickFilter === "cancelled" && !row.isCancelled) return false;
      if (quickFilter === "unpaid" && (row.paid || row.isCancelled)) return false;
      if (!q) return true;
      return `${row.orderId} ${row.customerName} ${row.phone} ${row.channel} ${row.service} ${row.storeShortName} ${row.zone} ${row.riderName} ${row.uiStatus}`
        .toLowerCase()
        .includes(q);
    });

    const sorted = [...list];
    if (sortBy === "dayAsc") sorted.sort((a, b) => a.dayStr.localeCompare(b.dayStr));
    else if (sortBy === "netDesc") sorted.sort((a, b) => b.net - a.net);
    else if (sortBy === "netAsc") sorted.sort((a, b) => a.net - b.net);
    else if (sortBy === "weightDesc") sorted.sort((a, b) => b.weightKg - a.weightKg);
    return sorted;
  }, [data.ledgerRows, query, quickFilter, sortBy]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const visible = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);

  return (
    <section className="console-card overflow-hidden">
      <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:w-72">
            <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Search #order, customer, zone..."
              className="console-input !pl-9"
              aria-label="Search order ledger"
            />
          </div>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort ledger"
            className="console-input !w-auto"
          >
            <option value="dayDesc">Newest first</option>
            <option value="dayAsc">Oldest first</option>
            <option value="netDesc">Highest value</option>
            <option value="netAsc">Lowest value</option>
            <option value="weightDesc">Heaviest first</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {LEDGER_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                setQuickFilter(f.id);
                setPage(0);
              }}
              className={`rounded-lg border px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                quickFilter === f.id
                  ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="px-5 py-12 text-center text-[13px] text-[var(--text-muted)]">
          No orders match your current search or filter.
        </div>
      ) : (
        <div className="console-table-wrap">
          <table className="console-table">
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Store</th>
                <th>Channel</th>
                <th>Service</th>
                <th>Date</th>
                <th className="!text-right">Weight</th>
                <th className="!text-right">Net value</th>
                <th>Payment</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={`${row.docId}-${row.orderId}`}>
                  <td className="tabular font-semibold">
                    <a
                      href={getManagerPortalUrl({ tab: "orders", storeId: row.storeId, orderId: row.docId })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[var(--accent-ink)] hover:underline"
                      title="Open in Manager Portal"
                    >
                      #{String(row.orderId).replace(/^#/, "")}
                      <FiExternalLink size={11} className="shrink-0 opacity-70" />
                    </a>
                  </td>
                  <td className="max-w-[180px] truncate font-medium text-[var(--text-primary)]">{row.customerName}</td>
                  <td className="whitespace-nowrap text-[12px] text-[var(--text-secondary)]">{row.storeShortName}</td>
                  <td className="whitespace-nowrap text-[var(--text-secondary)]">{row.channel}</td>
                  <td className="whitespace-nowrap text-[var(--text-secondary)]">{row.service}</td>
                  <td className="tabular whitespace-nowrap text-[var(--text-secondary)]">{row.dayStr}</td>
                  <td className="tabular whitespace-nowrap text-right text-[var(--text-secondary)]">
                    {row.weightKg > 0 ? `${row.weightKg.toFixed(1)} kg` : "—"}
                  </td>
                  <td className="tabular whitespace-nowrap text-right font-semibold text-[var(--text-primary)]">{inr(row.net)}</td>
                  <td className="whitespace-nowrap">
                    {row.isCancelled ? (
                      <span className="text-[12px] text-[var(--text-subtle)]">—</span>
                    ) : row.paid ? (
                      <StatusPill label={row.paymentStatus} tone={row.isUpi ? "blue" : "emerald"} size="xs" />
                    ) : (
                      <StatusPill label="Unpaid" tone="amber" size="xs" />
                    )}
                  </td>
                  <td className="whitespace-nowrap">
                    <StatusPill label={row.uiStatus} status={row.status} size="xs" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-4 py-3 text-[12px] text-[var(--text-muted)] sm:px-5">
        <span className="tabular">
          {filtered.length.toLocaleString("en-IN")} order{filtered.length === 1 ? "" : "s"} · Page {safePage + 1} of {pageCount}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={safePage === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="console-btn-secondary !px-3 !py-1.5 !text-[12px]"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={safePage >= pageCount - 1}
            onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
            className="console-btn-secondary !px-3 !py-1.5 !text-[12px]"
          >
            Next
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * Pure Analytics workspace (safe to render in unit tests without Firestore).
 */
export function AnalyticsView({ orders = [], catalog = [], complaints = [], issues = [], canExport = true }) {
  const { report: slug } = useParams();
  const { isDark } = useTheme();
  const { activeStoreId, setActiveStoreId, storeOptions, getManagerPortalUrl } = useStore();

  const initialTab = slug && LEGACY_SLUG_TO_TAB[slug] ? LEGACY_SLUG_TO_TAB[slug] : "executive";
  const [activeTab, setActiveTab] = useUrlState("tab", initialTab);
  const [days, setDays] = useUrlState("days", "30");
  const [service, setService] = useUrlState("service", "all");
  const [channel, setChannel] = useUrlState("channel", "all");
  const [excludeTestOrders, setExcludeTestOrders] = useUrlState("ext", true);
  const [excludeTestRiders, setExcludeTestRiders] = useUrlState("exr", true);
  const [ledgerPreset, setLedgerPreset] = useUrlState("filter", "all");

  // Keep valid tab id even when navigated via legacy report slug
  const resolvedTab = useMemo(() => {
    if (ANALYTICS_TABS.some((t) => t.id === activeTab)) return activeTab;
    return initialTab;
  }, [activeTab, initialTab]);

  const data = useMemo(
    () =>
      computeCanonicalAnalytics({
        orders,
        catalog,
        complaints,
        issues,
        periodDays: days === "all" ? "all" : Number(days) || 30,
        storeId: activeStoreId || "all",
        service,
        channel,
        excludeTestOrders,
        excludeTestRiders,
      }),
    [orders, catalog, complaints, issues, days, activeStoreId, service, channel, excludeTestOrders, excludeTestRiders]
  );

  const exportRows = useMemo(
    () =>
      data.ledgerRows.map((r) => [
        r.orderId,
        r.customerName,
        r.storeShortName,
        r.channel,
        r.service,
        r.dayStr,
        r.weightKg,
        r.gross,
        r.discount,
        r.net,
        r.paymentStatus,
        r.uiStatus,
        r.riderName,
        r.zone,
      ]),
    [data.ledgerRows]
  );
  const exportHeaders = [
    "Order ID",
    "Customer",
    "Store",
    "Channel",
    "Service",
    "Date (IST)",
    "Weight (kg)",
    "Gross (₹)",
    "Discount (₹)",
    "Net (₹)",
    "Payment",
    "Status",
    "Rider",
    "Zone",
  ];

  const handleExportCsv = () => {
    downloadCsv(`andes-analytics-${data.meta.start}-to-${data.meta.end}.csv`, exportHeaders, exportRows);
  };

  const handleExportExcel = () => {
    downloadExcelXls(
      `andes-analytics-${data.meta.start}-to-${data.meta.end}.xls`,
      "Analytics",
      exportHeaders,
      exportRows
    );
  };

  return (
    <div className="min-w-0 space-y-5 bg-[var(--bg-surface)] dark:bg-[var(--bg-canvas)] p-4 pb-24 sm:p-6 lg:pb-12 console-font">
      {/* Page Heading + Export */}
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
        <div>
          <h1 className="font-display text-[22px] font-bold tracking-[-0.025em] text-[var(--text-primary)] sm:text-[24px]">
            Andes Analytics
          </h1>
          <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
            Reconciled live intelligence · <span className="tabular">{data.meta.start} to {data.meta.end}</span> (IST)
            {data.meta.testOrdersExcludedCount > 0 && (
              <span> · {data.meta.testOrdersExcludedCount} test orders excluded</span>
            )}
          </p>
        </div>
        {canExport && (
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={handleExportCsv} className="console-btn-secondary">
              <FiDownload size={13.5} />
              Export CSV
            </button>
            <button type="button" onClick={handleExportExcel} className="console-btn-primary">
              <FiFileText size={13.5} />
              Export Excel
            </button>
          </div>
        )}
      </div>

      {/* Shared Top Filter Bar (hairline strip, zero floating box soup) */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-hairline)] pb-4">
        <div
          className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5"
          role="group"
          aria-label="Period"
        >
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setDays(opt.value)}
              className={`rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors ${
                String(days) === opt.value
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <select
          aria-label="Filter store"
          value={activeStoreId || "all"}
          onChange={(e) => setActiveStoreId(e.target.value)}
          className="console-input !w-auto !py-1.5 !text-[12px]"
        >
          {storeOptions.map((opt) => (
            <option key={opt.id} value={opt.id}>
              {opt.shortName || opt.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter service"
          value={service}
          onChange={(e) => setService(e.target.value)}
          className="console-input !w-auto !py-1.5 !text-[12px]"
        >
          <option value="all">All services</option>
          {data.meta.availableServices.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter channel"
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
          className="console-input !w-auto !py-1.5 !text-[12px]"
        >
          <option value="all">All channels</option>
          {data.meta.availableChannels.map((ch) => (
            <option key={ch} value={ch}>
              {ch}
            </option>
          ))}
        </select>

        <div className="flex flex-wrap items-center gap-3 pl-1 text-[12px] font-medium text-[var(--text-secondary)]">
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={excludeTestOrders}
              onChange={(e) => setExcludeTestOrders(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
            />
            <span>Exclude test orders</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={excludeTestRiders}
              onChange={(e) => setExcludeTestRiders(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
            />
            <span>Exclude test riders</span>
          </label>
        </div>
      </div>

      {/* 6 SlidingTabs */}
      <div className="max-w-full overflow-x-auto pb-0.5">
        <SlidingTabs
          tabs={ANALYTICS_TABS}
          activeId={resolvedTab}
          onChange={(nextTab) => {
            setActiveTab(nextTab);
            if (nextTab === "ledger" && !ledgerPreset) setLedgerPreset("all");
          }}
          layoutId="andes-analytics-tabs"
        />
      </div>

      {/* Active Panel */}
      {resolvedTab === "executive" && <ExecutiveRevenueTab data={data} isDark={isDark} />}
      {resolvedTab === "orders" && <OrdersLeakageTab data={data} isDark={isDark} />}
      {resolvedTab === "customers" && <CustomersCohortsTab data={data} isDark={isDark} />}
      {resolvedTab === "services" && <ServicesOpsTab data={data} isDark={isDark} />}
      {resolvedTab === "riders" && (
        <RidersZonesTab data={data} isDark={isDark} getManagerPortalUrl={getManagerPortalUrl} />
      )}
      {resolvedTab === "ledger" && (
        <OrderLedgerTab
          data={data}
          getManagerPortalUrl={getManagerPortalUrl}
          initialFilter={ledgerPreset || "all"}
        />
      )}
    </div>
  );
}

export default function AdminAnalytics() {
  const navigate = useNavigate();
  const { client, logout } = useHostelAuth();
  const { orders, isDataLoaded, permissions } = useHostelOrders();
  const [catalog, setCatalog] = useState(null);
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  useEffect(() => {
    let live = true;
    getDocs(collection(db, "prices"))
      .then((snap) => live && setCatalog(snap.docs.map((d) => ({ id: d.id, ...d.data() }))))
      .catch(() => live && setCatalog([]));
    return () => {
      live = false;
    };
  }, []);

  return (
    <div className="flex min-h-screen overflow-x-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="analytics"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />
      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Analytics"
          subtitle="Reconciled live intelligence across orders, revenue, cohorts, services, and riders."
          compact
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            <button
              type="button"
              onClick={() => navigate("/admin?tab=kpis")}
              className="console-btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-[12px] font-medium whitespace-nowrap"
            >
              <FiBarChart2 size={13} />
              <span className="hidden sm:inline">Monthly KPIs</span>
            </button>
          }
        />
        <StoreScopeGate>
          {!isDataLoaded || !catalog ? (
            <div className="p-4 lg:p-6">
              <ConsoleSkeleton variant="page" />
            </div>
          ) : (
            <AnalyticsView
              orders={orders}
              catalog={catalog}
              canExport={Boolean(permissions?.canExportData ?? true)}
            />
          )}
        </StoreScopeGate>
      </main>
    </div>
  );
}
