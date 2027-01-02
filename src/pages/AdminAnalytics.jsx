import { startTransition, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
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
import { loadPricesDocs } from "../utils/livePrices";
import { useStore } from "../context/StoreContext";
import { useTheme } from "../context/ThemeContext";
import { useUrlState } from "../hooks/useUrlState";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import SubscriptionsPassTab from "../components/Analytics/SubscriptionsPassTab";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import EChartCard from "../components/ui/EChartCard";
import {
  ConsoleSkeleton,
  MetricFormulaEye,
  RollingNumber,
  SlidingTabs,
  StatusPill,
} from "../components/ui";
import {
  computeCanonicalAnalytics,
  downloadCsv,
  downloadExcelXls,
  todayIstDay,
} from "../utils/canonicalAnalytics";
import "../utils/echartsAnalytics";

const PERIOD_OPTIONS = [
  { value: "1", label: "1d" },
  { value: "yesterday", label: "Yesterday" },
  { value: "3", label: "3d" },
  { value: "7", label: "7d" },
  { value: "mtd", label: "MTD" },
  { value: "last_month", label: "Last Month" },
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
  { id: "memberships", label: "Subscriptions & Pass" },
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
  "subscription-analytics": "memberships",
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
    accent: isDark ? "#2ea0ff" : "#1390f1",
    accentFillTop: isDark ? "rgba(46,160,255,0.24)" : "rgba(19,144,241,0.18)",
    accentFillBottom: isDark ? "rgba(46,160,255,0.01)" : "rgba(19,144,241,0.00)",
    emerald: isDark ? "#34d399" : "#10b981",
    amber: isDark ? "#fbbf24" : "#f59e0b",
    rose: isDark ? "#fb7185" : "#e11d48",
    violet: isDark ? "#a78bfa" : "#7c3aed",
    slate: isDark ? "#a1a1aa" : "#71717a",
    text: isDark ? "#ffffff" : "#09090b",
    muted: isDark ? "#a1a1aa" : "#71717a",
    surface: isDark ? "#121214" : "#ffffff",
    border: isDark ? "rgba(255,255,255,0.10)" : "rgba(9,9,11,0.10)",
    heatLow: isDark ? "#18181b" : "#f4f4f5",
    heatMid: isDark ? "#0d7ad1" : "#7cc4ff",
    heatHigh: isDark ? "#2ea0ff" : "#0b6cb8",
  };
}

function KpiTile({ label, value, prefix = "", suffix = "", decimals = 0, formatINR = false, sub = null, formula = null, className = "" }) {
  return (
    <div className={`console-bento console-hero-aura flex min-w-0 flex-col justify-between p-4 sm:p-5 ${className}`}>
      <div className="flex items-start justify-between gap-1.5">
        <p className="text-[11.5px] font-medium text-[var(--text-muted)]">{label}</p>
        {formula && <MetricFormulaEye {...formula} />}
      </div>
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
  const { kpis, dailySeries, hourlySeries, hourlyMeta, waterfall, channels, meta } = data;
  const isIntraday = meta?.spanDays === 1 && hourlyMeta?.hasTimedData && Array.isArray(hourlySeries) && hourlySeries.length > 0;
  const chartSeries = isIntraday ? hourlySeries : dailySeries;

  const revenueAreaOption = useMemo(() => {
    if (!chartSeries.length) return null;
    const revVals = chartSeries.map((d) => Number(d.netRevenue) || 0);
    const ordVals = chartSeries.map((d) => Number(d.delivered) || 0);
    let peakIdx = 0;
    for (let i = 1; i < revVals.length; i++) {
      if (revVals[i] > revVals[peakIdx]) peakIdx = i;
    }
    const peakVal = revVals[peakIdx] || 0;
    const avgVal = revVals.length ? Math.round(revVals.reduce((s, v) => s + v, 0) / revVals.length) : 0;
    const peakAlign = chartSeries.length <= 2 ? "center" : peakIdx <= 1 ? "left" : peakIdx >= chartSeries.length - 2 ? "right" : "center";

    return {
      grid: { left: 10, right: 16, top: 38, bottom: chartSeries.length > 14 ? 48 : 30, containLabel: true },
      tooltip: {
        trigger: "axis",
      },
      legend: { bottom: chartSeries.length > 14 ? 22 : 0, itemWidth: 10, itemHeight: 8 },
      ...(chartSeries.length > 14
        ? {
            dataZoom: [
              { type: "inside", throttle: 40 },
              {
                type: "slider",
                height: 14,
                bottom: 4,
                borderColor: pal.border,
                fillerColor: pal.accentFillTop,
                handleSize: 12,
                showDetail: false,
              },
            ],
          }
        : {}),
      xAxis: {
        type: "category",
        data: chartSeries.map((d) => d.label),
        boundaryGap: chartSeries.length <= 2,
      },
      yAxis: [
        {
          type: "value",
          max: (val) => (val.max > 0 ? Math.ceil(val.max * 1.22) : 1000),
          axisLabel: {
            formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`),
          },
        },
        {
          type: "value",
          minInterval: 1,
          max: (val) => (val.max > 0 ? Math.ceil(val.max * 2.1) : 5),
          axisLabel: { show: false },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Delivered Orders",
          type: "bar",
          yAxisIndex: 1,
          barMaxWidth: 14,
          data: ordVals,
          itemStyle: {
            color: isDark ? "rgba(167,139,250,0.28)" : "rgba(124,58,237,0.18)",
            borderRadius: [3, 3, 0, 0],
          },
        },
        {
          name: "Net Revenue",
          type: chartSeries.length === 1 ? "bar" : "line",
          barMaxWidth: 36,
          smooth: 0.4,
          showSymbol: chartSeries.length <= 7,
          symbol: "circle",
          symbolSize: 6,
          data: revVals,
          lineStyle: {
            width: 2.25,
            color: pal.accent,
            ...(isDark ? { shadowColor: "rgba(46,160,255,0.34)", shadowBlur: 10 } : {}),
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
          markLine:
            chartSeries.length >= 3 && avgVal > 0
              ? {
                  symbol: "none",
                  silent: true,
                  lineStyle: { color: pal.muted, type: "dashed", width: 1, opacity: 0.55 },
                  label: {
                    show: true,
                    position: "insideEndTop",
                    formatter: () => `Avg ${inr(avgVal)}`,
                    color: pal.muted,
                    fontSize: 10,
                  },
                  data: [{ yAxis: avgVal }],
                }
              : undefined,
          markPoint:
            peakVal > 0 && chartSeries.length >= 2
              ? {
                  symbol: "circle",
                  symbolSize: 8,
                  label: {
                    show: true,
                    position: "top",
                    distance: 8,
                    align: peakAlign,
                    formatter: () => `Peak ${inr(peakVal)}`,
                    color: pal.accent,
                    backgroundColor: pal.surface,
                    borderColor: pal.accent,
                    borderWidth: 1,
                    borderRadius: 999,
                    padding: [2, 7],
                    fontSize: 10,
                    fontWeight: 600,
                  },
                  itemStyle: { color: pal.accent, borderColor: pal.surface, borderWidth: 2 },
                  data: [{ coord: [peakIdx, peakVal] }],
                }
              : undefined,
        },
      ],
    };
  }, [chartSeries, dailySeries, pal, isDark]);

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
    const chPalette = [pal.accent, pal.emerald, pal.violet, pal.amber, "#38bdf8", pal.rose, pal.slate];
    const outerChannels = channels
      .filter((c) => c.netRevenue > 0)
      .map((c, idx) => ({
        value: c.netRevenue,
        name: c.channel,
        itemStyle: { color: chPalette[idx % chPalette.length] },
      }));
    return {
      tooltip: {
        trigger: "item",
        formatter: (p) => `${p.seriesName} · ${p.name}: <b>${inr(p.value)}</b> (${p.percent}%)`,
      },
      legend: { bottom: 0, left: "center", itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10.5 } },
      series: [
        {
          name: "Segment",
          type: "pie",
          radius: ["0%", "40%"],
          center: ["50%", "42%"],
          itemStyle: { borderColor: pal.surface, borderWidth: 2 },
          label: { show: false },
          data: [
            { value: kpis.b2cRevenue, name: "Consumer (B2C)", itemStyle: { color: pal.accent } },
            { value: kpis.b2bRevenue, name: "Institutional (B2B)", itemStyle: { color: pal.emerald } },
          ].filter((x) => x.value > 0),
        },
        {
          name: "Channel",
          type: "pie",
          radius: ["52%", "74%"],
          center: ["50%", "42%"],
          itemStyle: { borderColor: pal.surface, borderWidth: 2, borderRadius: 4 },
          label: { show: false },
          data: outerChannels,
        },
      ],
    };
  }, [kpis.b2cRevenue, kpis.b2bRevenue, channels, pal]);

  const collectionGaugeOption = useMemo(() => {
    const pct = Math.max(0, Math.min(100, Number(kpis.paidSharePct) || 0));
    const gaugeColor = pct >= 85 ? pal.emerald : pct >= 60 ? pal.amber : pal.rose;
    return {
      tooltip: {
        formatter: () => `Paid share: <b>${pct.toFixed(1)}%</b><br/>Unpaid delivered: <b>${inr(kpis.unpaidDeliveredAmount)}</b>`,
      },
      series: [
        {
          name: "Collection Health",
          type: "gauge",
          startAngle: 205,
          endAngle: -25,
          min: 0,
          max: 100,
          radius: "88%",
          center: ["50%", "58%"],
          progress: { show: true, roundCap: true, width: 14, itemStyle: { color: gaugeColor } },
          axisLine: { roundCap: true, lineStyle: { width: 14, color: [[1, isDark ? "rgba(255,255,255,0.08)" : "rgba(9,9,11,0.08)"]] } },
          pointer: { show: false },
          axisTick: { show: false },
          splitLine: { show: false },
          axisLabel: { show: false },
          title: { show: true, offsetCenter: [0, "24%"], fontSize: 11, color: pal.muted },
          detail: {
            valueAnimation: true,
            offsetCenter: [0, "-8%"],
            fontSize: 28,
            fontWeight: 700,
            color: pal.text,
            formatter: (v) => `${v.toFixed(0)}%`,
          },
          data: [{ value: pct, name: `${kpis.unpaidDeliveredCount} unpaid (${inr(kpis.unpaidDeliveredAmount)})` }],
        },
      ],
    };
  }, [kpis.paidSharePct, kpis.unpaidDeliveredAmount, kpis.unpaidDeliveredCount, pal, isDark]);

  const estCostTotal = Math.max(0, kpis.netRevenue - waterfall.netMargin);
  const paidDeliveredCount = Math.round((kpis.paidSharePct / 100) * kpis.ordersDelivered);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="Net revenue"
          value={kpis.netRevenue}
          prefix="₹"
          formatINR
          sub={<DeltaText pct={kpis.prevPeriodDeltaPct} />}
          formula={{
            title: "Net Revenue",
            formula: "Gross Revenue − Discounts (Delivered Orders)",
            calculation: `${inr(kpis.grossRevenue)} − ${inr(kpis.discounts)} = ${inr(kpis.netRevenue)}${kpis.prevNetRevenue > 0 ? ` (prior: ${inr(kpis.prevNetRevenue)})` : ""}`,
            source: "Reconciled delivered orders in selected IST window.",
          }}
        />
        <KpiTile
          label="Revenue per kg"
          value={kpis.revPerKg}
          prefix="₹"
          formatINR
          sub={<span className="tabular">{kpis.deliveredWeightKg.toLocaleString("en-IN")} kg delivered</span>}
          formula={{
            title: "Revenue per kg",
            formula: "Net Revenue ÷ Delivered Weight (kg)",
            calculation: `${inr(kpis.netRevenue)} ÷ ${kpis.deliveredWeightKg.toFixed(1)} kg = ${inr(kpis.revPerKg)}/kg`,
            source: "Single canonical realization formula used across all tabs.",
          }}
        />
        <KpiTile
          label="Orders delivered"
          value={kpis.ordersDelivered}
          formatINR
          sub={<span className="tabular">{kpis.deliveryRatePct}% of {kpis.ordersPlaced.toLocaleString("en-IN")} placed</span>}
          formula={{
            title: "Orders Delivered & Delivery Rate",
            formula: "Delivery Rate % = Delivered ÷ Placed × 100",
            calculation: `${kpis.ordersDelivered.toLocaleString("en-IN")} ÷ ${kpis.ordersPlaced.toLocaleString("en-IN")} = ${kpis.deliveryRatePct}%`,
            source: "Includes orders marked delivered/completed in selected IST window.",
          }}
        />
        <KpiTile
          label="Average order value"
          value={kpis.aovOverall}
          prefix="₹"
          formatINR
          sub={<span className="tabular">B2C AOV {inr(kpis.aovB2C)} · {kpis.paidSharePct}% paid</span>}
          formula={{
            title: "Average Order Value (AOV)",
            formula: "Net Revenue ÷ Orders Delivered",
            calculation: `${inr(kpis.netRevenue)} ÷ ${kpis.ordersDelivered.toLocaleString("en-IN")} = ${inr(kpis.aovOverall)} (B2C: ${inr(kpis.aovB2C)})`,
            source: "Overall delivered net value including B2B + B2C segments.",
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <KpiTile
          label="Paid share"
          value={kpis.paidSharePct}
          suffix="%"
          decimals={1}
          sub={
            <span className="tabular">
              {paidDeliveredCount.toLocaleString("en-IN")} paid · {kpis.unpaidDeliveredCount.toLocaleString("en-IN")} unpaid
              {kpis.deliveredBreakdown
                ? ` · ${kpis.deliveredBreakdown.zeroOrPlanB2c + kpis.deliveredBreakdown.b2b} plan/₹0/B2B`
                : ""}
            </span>
          }
          formula={{
            title: "Paid Share %",
            formula: "Paid Delivered Orders ÷ Total Delivered Orders × 100",
            calculation: kpis.deliveredBreakdown
              ? `${kpis.ordersDelivered.toLocaleString("en-IN")} delivered = ${kpis.deliveredBreakdown.paidB2c} paid B2C + ${kpis.deliveredBreakdown.unpaidB2c} unpaid B2C + ${kpis.deliveredBreakdown.zeroOrPlanB2c} ₹0/plan B2C + ${kpis.deliveredBreakdown.b2b} B2B`
              : `${paidDeliveredCount.toLocaleString("en-IN")} ÷ ${kpis.ordersDelivered.toLocaleString("en-IN")} = ${kpis.paidSharePct}%`,
            source: "Counts PhonePe, UPI, Wallet, Card & settled payments.",
          }}
        />
        <KpiTile
          label="Unpaid delivered"
          value={kpis.unpaidDeliveredAmount}
          prefix="₹"
          formatINR
          sub={
            <span className="tabular">
              {kpis.unpaidDeliveredCount.toLocaleString("en-IN")} delivered order{kpis.unpaidDeliveredCount === 1 ? "" : "s"} awaiting collection
              {kpis.unpaidActiveDeliveryCount > 0 ? ` · ${kpis.unpaidActiveDeliveryCount} out/ready` : ""}
            </span>
          }
          formula={{
            title: "Unpaid Delivered",
            formula: "Σ Net Revenue where B2C Delivered = true & Paid = false",
            calculation: `${inr(kpis.unpaidDeliveredAmount)} across ${kpis.unpaidDeliveredCount.toLocaleString("en-IN")} delivered B2C order(s)${kpis.unpaidActiveDeliveryCount > 0 ? ` (excludes ${kpis.unpaidActiveDeliveryCount} in-transit/ready totaling ${inr(kpis.unpaidActiveDeliveryAmount)})` : ""}`,
            source: "Matches Order Ledger Unpaid filter 1-to-1; excludes cancelled, open, and B2B.",
          }}
        />
        <KpiTile
          label={waterfall.hasEstimatedCosts ? "Est. net margin" : "Net margin"}
          value={waterfall.marginPct}
          suffix="%"
          decimals={1}
          sub={<span className="tabular">{inr(waterfall.netMargin)} profit · {inr(estCostTotal)} cost</span>}
          formula={{
            title: "Margin % Waterfall",
            formula: "(Net Revenue − Processing & Rider Cost) ÷ Net Revenue × 100",
            calculation: `(${inr(kpis.netRevenue)} − ${inr(estCostTotal)}) ÷ ${inr(kpis.netRevenue)} = ${waterfall.marginPct}%`,
            source: waterfall.hasEstimatedCosts
              ? "Uses catalog unit cost where set; missing items use estimated defaults."
              : "Derived strictly from catalog unit costs.",
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <EChartCard
            title="Daily net revenue"
            subtitle={`${data.meta.start} to ${data.meta.end} · IST`}
            option={revenueAreaOption}
            height={290}
            empty={!chartSeries.length || (kpis.netRevenue === 0 && kpis.ordersDelivered === 0)}
            emptyText="No delivered revenue recorded in this window."
          />
        </div>
        <div className="min-w-0 lg:col-span-5">
          <EChartCard
            title="Unit economics waterfall"
            subtitle={
              waterfall.hasEstimatedCosts
                ? `Est. margin ${waterfall.marginPct}% (catalog defaults marked estimated)`
                : `Margin ${waterfall.marginPct}% from catalog unit costs`
            }
            actions={
              <MetricFormulaEye
                title="Waterfall Unit Economics"
                formula="Gross Revenue − Discounts − Est. Cost = Net Margin"
                calculation={`${inr(kpis.grossRevenue)} − ${inr(kpis.discounts)} − ${inr(estCostTotal)} = ${inr(waterfall.netMargin)} (${waterfall.marginPct}%)`}
                source={waterfall.hasEstimatedCosts ? "Catalog defaults are labeled Est." : "Derived from catalog estCostInr."}
              />
            }
            option={waterfallOption}
            height={290}
            empty={kpis.grossRevenue === 0}
            emptyText="No delivered orders to build unit economics."
          />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-4 space-y-4">
          <EChartCard
            title="B2C vs B2B revenue mix"
            subtitle="Dual-ring split: segment (inner) & 7 channels (outer)"
            option={segmentOption}
            height={250}
            empty={kpis.b2cRevenue + kpis.b2bRevenue === 0}
            emptyText="No revenue split available."
          />
          <EChartCard
            title="Collection health gauge"
            subtitle="Share of delivered orders marked paid"
            option={collectionGaugeOption}
            height={210}
            empty={kpis.ordersDelivered === 0}
            emptyText="No delivered orders to evaluate paid share."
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

  const polarClockOption = useMemo(() => {
    const byHour = Array.from({ length: 24 }, () => 0);
    for (const [h, , c] of heatmap.data || []) {
      if (h >= 0 && h < 24) byHour[h] += Number(c) || 0;
    }
    const maxHour = Math.max(...byHour, 0);
    if (maxHour === 0) return null;
    return {
      tooltip: {
        trigger: "item",
        formatter: (p) => `${heatmap.hourLabels[p.dataIndex]}:00 IST — <b>${p.value}</b> orders`,
      },
      polar: { radius: ["22%", "78%"] },
      angleAxis: {
        type: "category",
        data: heatmap.hourLabels.map((h) => `${h}h`),
        startAngle: 90,
        axisLine: { lineStyle: { color: pal.border } },
        axisLabel: { interval: 2, color: pal.muted, fontSize: 10 },
      },
      radiusAxis: {
        splitNumber: 2,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: { show: false },
        splitLine: { lineStyle: { color: pal.border, type: "dashed" } },
      },
      series: [
        {
          name: "Orders by IST hour",
          type: "bar",
          coordinateSystem: "polar",
          roundCap: true,
          data: byHour.map((v) => ({
            value: v,
            itemStyle: {
              color: v === maxHour ? pal.accent : v >= maxHour * 0.5 ? pal.heatMid : pal.heatLow,
            },
          })),
        },
      ],
    };
  }, [heatmap, pal]);

  const forecastTotalOrders = forecast7d.reduce((s, f) => s + (Number(f.predictedOrders) || 0), 0);
  const forecastTotalRev = forecast7d.reduce((s, f) => s + (Number(f.predictedRevenue) || 0), 0);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="Orders placed"
          value={kpis.ordersPlaced}
          formatINR
          sub={<DeltaText pct={kpis.ordersDeltaPct} />}
          formula={{
            title: "Orders Placed",
            formula: "All non-test orders created in selected IST window",
            calculation: `${kpis.ordersPlaced.toLocaleString("en-IN")} placed${kpis.prevOrdersPlaced > 0 ? ` vs ${kpis.prevOrdersPlaced.toLocaleString("en-IN")} prior` : ""}`,
            source: "Excludes abandoned carts, issues & B2B room sync duplicates.",
          }}
        />
        <KpiTile
          label="Delivered"
          value={kpis.ordersDelivered}
          formatINR
          sub={<span className="tabular">{kpis.deliveryRatePct}% delivery rate</span>}
          formula={{
            title: "Delivery Rate %",
            formula: "Orders Delivered ÷ Orders Placed × 100",
            calculation: `${kpis.ordersDelivered.toLocaleString("en-IN")} ÷ ${kpis.ordersPlaced.toLocaleString("en-IN")} = ${kpis.deliveryRatePct}%`,
            source: "Statuses: delivered, delivered_at_next_door, completed, or deliveredAt timestamp.",
          }}
        />
        <KpiTile
          label="Cancelled"
          value={kpis.ordersCancelled}
          formatINR
          sub={<span className="tabular">{kpis.cancelRatePct}% cancel rate</span>}
          formula={{
            title: "Cancel Rate %",
            formula: "Orders Cancelled ÷ Orders Placed × 100",
            calculation: `${kpis.ordersCancelled.toLocaleString("en-IN")} ÷ ${kpis.ordersPlaced.toLocaleString("en-IN")} = ${kpis.cancelRatePct}%`,
            source: "Normalized into 6 root-cause buckets (refunded/rejected/cancelled).",
          }}
        />
        <KpiTile
          label="Open in-flight"
          value={kpis.ordersOpen}
          formatINR
          sub={<span className="tabular">{kpis.ordersOverdue} overdue</span>}
          formula={{
            title: "Open & Overdue Orders",
            formula: "Open = Placed − Delivered − Cancelled",
            calculation: `${kpis.ordersOpen.toLocaleString("en-IN")} open (${kpis.ordersOverdue.toLocaleString("en-IN")} past promised date or ≥ 3 days old)`,
            source: "Real-time snapshot of unfulfilled orders from the selected window.",
          }}
        />
      </div>

      <EChartCard
        title="Order leakage funnel"
        subtitle={
          sankey.conserved
            ? "Conserved end-to-end flow from placed orders to delivered, in-process, or cancelled bucket"
            : "Flow breakdown across lifecycle stages"
        }
        actions={
          <MetricFormulaEye
            title="Flow Conservation"
            formula="Placed = Awaiting Pickup + Cancelled + Picked Up (Delivered + In Processing)"
            calculation={`${kpis.ordersPlaced} placed → ${kpis.ordersDelivered} delivered, ${kpis.ordersOpen} open, ${kpis.ordersCancelled} cancelled`}
          />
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
            actions={
              <MetricFormulaEye
                title="7-Day Forecast"
                formula="Daily Avg(last 14d) × Weekend Multiplier (clamped 0.7×–1.5×)"
                calculation={`Next 7 days projected: ~${forecastTotalOrders} orders · ~${inr(forecastTotalRev)}`}
                source="Trailing 14-day IST series; weekend multiplier applies to Sat/Sun when ≥ 2 weekend & ≥ 3 weekday samples exist."
              />
            }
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-8">
          <EChartCard
            title="24×7 demand heatmap (IST)"
            subtitle={
              heatmap.missingHourCount > 0
                ? `Hour-by-day order creation density · ${heatmap.missingHourCount} order(s) without exact clock timestamp omitted`
                : "Hour-by-day order creation density in Asia/Kolkata (+05:30)"
            }
            option={heatmapOption}
            height={275}
            empty={heatmap.max === 0}
            emptyText="No timestamped orders available for the hourly heatmap."
          />
        </div>
        <div className="min-w-0 lg:col-span-4">
          <EChartCard
            title="24h demand clock (IST)"
            subtitle="Peak booking hours across the day"
            option={polarClockOption}
            height={275}
            empty={!polarClockOption}
            emptyText="No timestamped orders available for the clock chart."
          />
        </div>
      </div>
    </div>
  );
}

function CustomersCohortsTab({ data, isDark }) {
  const navigate = useNavigate();
  const pal = chartPalette(isDark);
  const { kpis, cohorts, sources, subscriptions } = data;
  const [mountNow] = useState(() => Date.now());

  const cachedWalletPulse = useMemo(() => {
    try {
      const raw =
        (typeof sessionStorage !== "undefined" && sessionStorage.getItem("andes_b2b_wallets_cache_v2")) ||
        (typeof localStorage !== "undefined" && localStorage.getItem("andes_b2b_wallets_cache_v2"));
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.wallets) ? parsed.wallets : null;
      if (!list || !list.length) return null;
      const savedAt = Number(parsed?.savedAt) || 0;
      if (savedAt && mountNow - savedAt > 5 * 60 * 1000) return null;
      let funded = 0;
      let totalBal = 0;
      let totalHeld = 0;
      for (const w of list) {
        const b = Number(w?.balance) || 0;
        const h = Number(w?.held) || 0;
        if (b > 0) {
          funded += 1;
          totalBal += b;
        }
        if (h > 0) totalHeld += h;
      }
      return { count: list.length, funded, totalBal: Math.round(totalBal), totalHeld: Math.round(totalHeld) };
    } catch {
      return null;
    }
  }, [mountNow]);

  const cohortCurveOption = useMemo(() => {
    const active = cohorts.filter((c) => c.size > 0);
    if (!active.length) return null;
    const linePalette = [pal.accent, pal.emerald, pal.violet, pal.amber];
    return {
      tooltip: { trigger: "axis", valueFormatter: (v) => (v === null || v === undefined ? "—" : `${v}%`) },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 8 },
      xAxis: { type: "category", data: ["Month 0", "Month +1", "Month +2", "Month +3"] },
      yAxis: { type: "value", min: 0, max: 100, axisLabel: { formatter: "{value}%" } },
      series: active.map((c, idx) => ({
        name: `${c.label} (${c.size})`,
        type: "line",
        smooth: 0.3,
        symbolSize: 6,
        connectNulls: false,
        data: c.cells.map((cell) => (cell.pct === null ? null : Number(cell.pct.toFixed(1)))),
        lineStyle: { width: 2.2, color: linePalette[idx % linePalette.length] },
        itemStyle: { color: linePalette[idx % linePalette.length] },
      })),
    };
  }, [cohorts, pal]);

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
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="Active B2C customers"
          value={kpis.activeCustomers}
          formatINR
          sub="Distinct delivered customers"
          formula={{
            title: "Active B2C Customers",
            formula: "Distinct non-B2B customers with ≥ 1 delivered order in window",
            calculation: `${kpis.activeCustomers.toLocaleString("en-IN")} active (${kpis.newCustomers.toLocaleString("en-IN")} new + ${kpis.repeatCustomers.toLocaleString("en-IN")} repeat)`,
            source: "Keyed by normalized 10-digit mobile number (fallback: lowercase name).",
          }}
        />
        <KpiTile
          label="New customers"
          value={kpis.newCustomers}
          formatINR
          sub="First delivered order in window"
          formula={{
            title: "New Customers",
            formula: "Customers whose first-ever delivered B2C order falls inside window",
            calculation: `${kpis.newCustomers.toLocaleString("en-IN")} of ${kpis.activeCustomers.toLocaleString("en-IN")} active`,
            source: "Scanned across full available order history.",
          }}
        />
        <KpiTile
          label="Repeat customers"
          value={kpis.repeatCustomers}
          formatINR
          sub="First order prior to window"
          formula={{
            title: "Repeat Customers",
            formula: "Active customers whose first delivered B2C order predates window start",
            calculation: `${kpis.repeatCustomers.toLocaleString("en-IN")} returning customers`,
            source: "Computed across full historical order timeline.",
          }}
        />
        <KpiTile
          label="Repeat share"
          value={kpis.repeatSharePct}
          suffix="%"
          decimals={1}
          sub="Share of active B2C base"
          formula={{
            title: "Repeat Share %",
            formula: "Repeat Customers ÷ Active B2C Customers × 100",
            calculation: `${kpis.repeatCustomers.toLocaleString("en-IN")} ÷ ${kpis.activeCustomers.toLocaleString("en-IN")} = ${kpis.repeatSharePct}%`,
          }}
        />
      </div>

      <section className="console-card overflow-hidden">
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <div>
            <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">4-month retention cohort grid</h3>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              Share of each monthly B2C cohort returning for a delivered order in subsequent IST months
            </p>
          </div>
          <MetricFormulaEye
            title="Cohort Retention %"
            formula="Cohort Customers Active in Month +N ÷ Cohort Size (Month 0) × 100"
            calculation={`${cohorts.length} cohorts tracked across Months 0 to +3`}
            source="Grouped by month of first-ever delivered B2C order (IST). Future months show '—'."
          />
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
                              backgroundColor: alpha > 0
                                ? isDark
                                  ? `rgba(46, 160, 255, ${alpha})`
                                  : `rgba(19, 144, 241, ${alpha})`
                                : "var(--bg-surface-2)",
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
        <div className="min-w-0 lg:col-span-7">
          <EChartCard
            title="Cohort retention decay curves"
            subtitle="Month-over-month return percentage by acquisition cohort"
            option={cohortCurveOption}
            height={265}
            empty={!cohortCurveOption}
            emptyText="No cohorts with delivered customers in this range."
          />
        </div>
        <div className="min-w-0 lg:col-span-5">
          {cachedWalletPulse ? (
            <section className="console-bento flex h-full flex-col justify-between p-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Cached wallet liability pulse
                  </span>
                  <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                    0 extra reads
                  </span>
                </div>
                <p className="tabular font-display mt-3 text-[34px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                  {inr(cachedWalletPulse.totalBal)}
                </p>
                <p className="tabular mt-2 text-[12px] text-[var(--text-secondary)]">
                  {cachedWalletPulse.funded.toLocaleString("en-IN")} funded of {cachedWalletPulse.count.toLocaleString("en-IN")} cached wallets
                  {cachedWalletPulse.totalHeld > 0 ? ` · ${inr(cachedWalletPulse.totalHeld)} held` : ""}
                </p>
                <div className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.round((cachedWalletPulse.funded / Math.max(1, cachedWalletPulse.count)) * 100)}%`,
                      background: "linear-gradient(90deg, #10b981, #34d399)",
                    }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate("/admin/wallets")}
                className="console-btn-secondary mt-5 w-full justify-between"
              >
                <span>Open Customer Wallets &amp; Visuals</span>
                <FiArrowUpRight size={14} />
              </button>
            </section>
          ) : (
            <section className="console-bento flex h-full flex-col justify-between p-5">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Wallet liability pulse
                </p>
                <p className="mt-2 text-[13px] font-semibold text-[var(--text-primary)]">
                  No cached wallet snapshot yet
                </p>
                <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--text-muted)]">
                  Open Customer Wallets once to load wallet balances and unlock balance-tier, source-mix, and top-funded charts with zero extra database reads here.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate("/admin/wallets")}
                className="console-btn-secondary mt-5 w-full justify-between"
              >
                <span>Go to Customer Wallets</span>
                <FiArrowUpRight size={14} />
              </button>
            </section>
          )}
        </div>
      </div>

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
            <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Subscriptions &amp; Andes Pass</h3>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-muted)]">
              <span>
                <strong className="font-semibold text-[var(--text-primary)]">Monthly plans:</strong>{" "}
                <span className="tabular">{subscriptions.planRedemptions}</span> orders ({subscriptions.redeemingCustomers} customers, {subscriptions.redeemedWeightKg.toFixed(1)} kg)
              </span>
              <span>
                <strong className="font-semibold text-[var(--text-primary)]">Andes Pass:</strong>{" "}
                <span className="tabular">{subscriptions.passOrders}</span> perk orders ({subscriptions.passCustomers} customers)
              </span>
            </div>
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

  const portfolioOption = useMemo(() => {
    const active = services.filter((s) => s.delivered > 0 || s.revenue > 0);
    if (!active.length) return null;
    const maxRev = Math.max(...active.map((s) => s.revenue), 1);
    return {
      tooltip: {
        trigger: "item",
        formatter: (p) => {
          const d = p.data;
          return `<b>${d.service}</b><br/>Delivered: ${d.value[0]} orders<br/>Margin: ${d.value[1].toFixed(1)}%<br/>Revenue: ${inr(d.revenue)}`;
        },
      },
      xAxis: { type: "value", name: "Orders", nameLocation: "middle", nameGap: 24, minInterval: 1 },
      yAxis: { type: "value", name: "Margin %", axisLabel: { formatter: "{value}%" } },
      series: [
        {
          name: "Services",
          type: "scatter",
          symbolSize: (val) => {
            const rev = Number(val?.[2]) || 0;
            return Math.max(14, Math.min(48, 12 + Math.sqrt(rev / maxRev) * 34));
          },
          data: active.map((s) => ({
            value: [s.delivered, Number(s.marginPct.toFixed(1)), s.revenue],
            service: s.service,
            revenue: s.revenue,
            itemStyle: {
              color: s.marginPct >= 52 ? pal.emerald : s.marginPct >= 40 ? pal.accent : pal.amber,
              opacity: 0.85,
              borderColor: pal.surface,
              borderWidth: 1.5,
            },
          })),
        },
      ],
    };
  }, [services, pal]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="Delivered weight"
          value={kpis.deliveredWeightKg}
          suffix=" kg"
          decimals={1}
          sub="Completed order weight"
          formula={{
            title: "Delivered Weight (kg)",
            formula: "Σ weight across delivered orders in selected window",
            calculation: `${kpis.deliveredWeightKg.toFixed(1)} kg across ${kpis.ordersDelivered.toLocaleString("en-IN")} delivered orders`,
          }}
        />
        <KpiTile
          label="Revenue per kg"
          value={kpis.revPerKg}
          prefix="₹"
          formatINR
          sub="Single reconciled formula"
          formula={{
            title: "Revenue per kg",
            formula: "Net Revenue ÷ Delivered Weight (kg)",
            calculation: `${inr(kpis.netRevenue)} ÷ ${kpis.deliveredWeightKg.toFixed(1)} kg = ${inr(kpis.revPerKg)}/kg`,
          }}
        />
        <KpiTile
          label="Issues logged"
          value={cx.totalIssues}
          formatINR
          sub={<span className="tabular">{cx.issueRatePct}% of delivered · {cx.openIssues} open</span>}
          formula={{
            title: "Issue Rate %",
            formula: "Logged Complaints / Issues ÷ Delivered Orders × 100",
            calculation: `${cx.totalIssues} ÷ ${kpis.ordersDelivered.toLocaleString("en-IN")} = ${cx.issueRatePct}% (${cx.openIssues} open)`,
            source: "Deduplicated across embedded issue docs, complaints & issues collections.",
          }}
        />
        <KpiTile
          label="Rewash orders"
          value={cx.rewashCount}
          formatINR
          sub={<span className="tabular">{cx.rewashRatePct}% rewash rate</span>}
          formula={{
            title: "Rewash Rate %",
            formula: "Rewash Orders ÷ Delivered Orders × 100",
            calculation: `${cx.rewashCount} ÷ ${kpis.ordersDelivered.toLocaleString("en-IN")} = ${cx.rewashRatePct}%`,
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-7">
          <EChartCard
            title="Service revenue & estimated profit"
            subtitle="Deduplicated service families joined to catalog unit cost where present"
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

      <EChartCard
        title="Service portfolio matrix"
        subtitle="Delivered volume vs margin % (bubble size = net revenue)"
        option={portfolioOption}
        height={280}
        empty={!portfolioOption}
        emptyText="No delivered services available to plot."
      />

      <section className="console-card overflow-hidden">
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <div>
            <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Service profitability</h3>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              Costs without catalog unit cost are transparently labeled <span className="font-semibold">Est.</span>
            </p>
          </div>
          <MetricFormulaEye
            title="Service Margin %"
            formula="(Service Revenue − Cost Basis) ÷ Service Revenue × 100"
            calculation={`${services.length} service families across ${inr(kpis.netRevenue)} revenue`}
            source="Cost uses catalog unit cost where configured; otherwise labeled Est."
          />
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

  const zoneTreemapOption = useMemo(() => {
    const active = zones.filter((z) => z.placed > 0);
    if (!active.length) return null;
    const colors = [pal.accent, pal.emerald, pal.violet, pal.amber, "#38bdf8", "#0d9488", pal.rose, pal.slate];
    return {
      tooltip: {
        formatter: (p) => {
          const d = p.data;
          if (!d || !d.name) return "";
          return `<b>${d.name}</b><br/>Placed: ${d.value} orders<br/>Delivered: ${d.delivered} · Revenue: ${inr(d.revenue)}<br/>Cancel rate: ${d.cancelRatePct}%`;
        },
      },
      series: [
        {
          name: "Pune zones",
          type: "treemap",
          roam: false,
          nodeClick: false,
          breadcrumb: { show: false },
          itemStyle: { borderColor: pal.surface, borderWidth: 2, gapWidth: 2 },
          label: { show: true, formatter: "{b}\n{c}", fontSize: 11, fontWeight: 600, color: "#ffffff" },
          data: active.slice(0, 14).map((z, idx) => ({
            name: z.zone,
            value: z.placed,
            delivered: z.delivered,
            revenue: z.revenue,
            cancelRatePct: z.cancelRatePct,
            itemStyle: { color: colors[idx % colors.length] },
          })),
        },
      ],
    };
  }, [zones, pal]);

  const riderVolumeOption = useMemo(() => {
    const top = riders.slice(0, 12);
    if (!top.length) return null;
    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { bottom: 0 },
      grid: { left: 10, right: 16, top: 16, bottom: 34, containLabel: true },
      xAxis: { type: "category", data: top.map((r) => (r.name.length > 12 ? `${r.name.slice(0, 11)}…` : r.name)) },
      yAxis: { type: "value", minInterval: 1 },
      series: [
        {
          name: "Delivered",
          type: "bar",
          stack: "r",
          barMaxWidth: 24,
          data: top.map((r) => r.delivered),
          itemStyle: { color: pal.emerald },
        },
        {
          name: "Open",
          type: "bar",
          stack: "r",
          barMaxWidth: 24,
          data: top.map((r) => r.open),
          itemStyle: { color: pal.accent, borderRadius: [4, 4, 0, 0] },
        },
      ],
    };
  }, [riders, pal]);

  const totalSlaSamples = riders.reduce((s, r) => s + (Number(r.slaSampleSize) || 0), 0);
  const totalSlaOnTime = riders.reduce((s, r) => s + (Number(r.onTimeCount) || 0), 0);
  const overallOnTimePct = totalSlaSamples > 0 ? (totalSlaOnTime / totalSlaSamples) * 100 : null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <KpiTile
          label="Active riders"
          value={riders.length}
          formatINR
          sub={data.meta.testRidersExcludedCount > 0 ? `${data.meta.testRidersExcludedCount} test rider rows hidden` : "Deduplicated roster"}
          formula={{
            title: "Active Riders",
            formula: "Unique canonical rider names with ≥ 1 assigned order in window",
            calculation: `${riders.length} rider(s)${overallOnTimePct !== null ? ` · Overall SLA ${overallOnTimePct.toFixed(1)}% (${totalSlaOnTime}/${totalSlaSamples})` : " · No SLA timestamps"}`,
            source: "Merges aliases (e.g. Maruti / Maruti1) and hides test riders when toggle is active.",
          }}
        />
        <KpiTile
          label="Deliveries completed"
          value={kpis.ordersDelivered}
          formatINR
          sub={`${kpis.ordersOpen} open in-flight`}
          formula={{
            title: "Deliveries Completed",
            formula: "Delivered orders assigned across active stores & riders",
            calculation: `${kpis.ordersDelivered.toLocaleString("en-IN")} delivered · ${kpis.ordersOpen.toLocaleString("en-IN")} open`,
          }}
        />
        <KpiTile
          label="Weight handled"
          value={kpis.deliveredWeightKg}
          suffix=" kg"
          decimals={1}
          sub="Completed deliveries"
          formula={{
            title: "Weight Handled",
            formula: "Σ delivered order weight (kg) across riders",
            calculation: `${kpis.deliveredWeightKg.toFixed(1)} kg completed`,
          }}
        />
        <KpiTile
          label="Pune zones active"
          value={zones.length}
          formatINR
          sub="Resolved by GPS / address"
          formula={{
            title: "Active Pune Zones",
            formula: "Distinct mapped area keys / PIN codes with orders in window",
            calculation: `${zones.length} active zone(s) tracked`,
            source: "Resolved from explicit zone, GPS coordinates, or address PIN.",
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {stores.map((st) => {
          const comingSoon = Boolean(st.isComingSoon || st.status === "coming_soon");
          return (
            <section key={st.id} className="console-card flex flex-col justify-between p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-display text-[15.5px] font-bold text-[var(--text-primary)]">{st.name}</h3>
                  <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">{st.type === "dark_store" ? "Dark Store HQ" : "Retail Outlet"}</p>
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
                <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-4">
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="min-w-0 lg:col-span-6">
          <EChartCard
            title="Pune zone demand treemap"
            subtitle="Tile size scales by orders placed across top active areas"
            option={zoneTreemapOption}
            height={285}
            empty={!zoneTreemapOption}
            emptyText="No zone demand recorded in this window."
          />
        </div>
        <div className="min-w-0 lg:col-span-6">
          <EChartCard
            title="Rider volume breakdown"
            subtitle="Delivered vs currently open orders per rider"
            option={riderVolumeOption}
            height={285}
            empty={!riderVolumeOption}
            emptyText="No rider orders in this window."
          />
        </div>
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
        <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
          <div>
            <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Rider performance</h3>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              Duplicate names merged (e.g. Maruti / Maruti1). SLA is computed strictly from real promised and delivered timestamps.
            </p>
          </div>
          <MetricFormulaEye
            title="Rider On-Time SLA %"
            formula="Delivered ≤ Promised Timestamp ÷ SLA-Eligible Deliveries × 100"
            calculation={
              overallOnTimePct !== null
                ? `${totalSlaOnTime} ÷ ${totalSlaSamples} on-time = ${overallOnTimePct.toFixed(1)}%`
                : "0 orders have both promised & delivered timestamps in this window"
            }
            source="Never estimated — riders without real SLA timestamps display 'No SLA timestamp'."
          />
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
                {(data.riderReconciliationRows || []).map((r) => (
                  <tr key={r.name} className="bg-[var(--bg-surface-2)]/60">
                    <td className="font-medium text-[var(--text-secondary)]">{r.name}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{r.placed.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right font-semibold text-[var(--text-secondary)]">{r.delivered.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{r.open.toLocaleString("en-IN")}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{r.weightKg.toFixed(1)}</td>
                    <td className="tabular text-right font-medium text-[var(--text-primary)]">{inr(r.revenue)}</td>
                    <td className="tabular text-right text-[var(--text-muted)]">—</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-[var(--border-strong)] bg-[var(--bg-surface-2)] font-semibold">
                  <td className="px-4 py-2.5 text-[var(--text-primary)]">Total (reconciled)</td>
                  <td className="tabular px-4 py-2.5 text-right text-[var(--text-primary)]">{kpis.ordersPlaced.toLocaleString("en-IN")}</td>
                  <td className="tabular px-4 py-2.5 text-right text-[var(--text-primary)]">{kpis.ordersDelivered.toLocaleString("en-IN")}</td>
                  <td className="tabular px-4 py-2.5 text-right text-[var(--text-primary)]">{kpis.ordersOpen.toLocaleString("en-IN")}</td>
                  <td className="tabular px-4 py-2.5 text-right text-[var(--text-primary)]">{kpis.deliveredWeightKg.toFixed(1)}</td>
                  <td className="tabular px-4 py-2.5 text-right text-[var(--text-primary)]">{inr(kpis.netRevenue)}</td>
                  <td className="tabular px-4 py-2.5 text-right text-[var(--text-muted)]">
                    {overallOnTimePct !== null ? `${overallOnTimePct.toFixed(1)}%` : "—"}
                  </td>
                </tr>
              </tfoot>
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
  const deferredQuery = useDeferredValue(query);
  const [quickFilter, setQuickFilter] = useState(initialFilter);
  const [sortBy, setSortBy] = useState("dayDesc");
  const [page, setPage] = useState(0);
  const pageSize = 25;

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      setQuickFilter(initialFilter);
      setPage(0);
    });
    return () => { active = false; };
  }, [initialFilter]);

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase().replace(/^#/, "");
    const list = data.ledgerRows.filter((row) => {
      if (quickFilter === "open" && !row.isOpen) return false;
      if (quickFilter === "overdue" && !row.isOverdue) return false;
      if (quickFilter === "delivered" && !row.isDelivered) return false;
      if (quickFilter === "cancelled" && !row.isCancelled) return false;
      if ((quickFilter === "unpaid" || quickFilter === "unpaid-delivered") && (!row.isDelivered || row.paid || row.isCancelled || row.b2b || (row.isPartPaid ? row.amountDue <= 0 : row.net <= 0) || row.isWeighed === false)) return false;
      if (!q) return true;
      return `${row.orderId} ${row.customerName} ${row.phone} ${row.channel} ${row.service} ${row.storeShortName} ${row.zone} ${row.riderName} ${row.uiStatus}`
        .toLowerCase()
        .includes(q);
    });

    const sorted = [...list];
    if (sortBy === "dayAsc") sorted.sort((a, b) => (a.createdMs || 0) - (b.createdMs || 0) || a.dayStr.localeCompare(b.dayStr));
    else if (sortBy === "netDesc") sorted.sort((a, b) => b.net - a.net);
    else if (sortBy === "netAsc") sorted.sort((a, b) => a.net - b.net);
    else if (sortBy === "weightDesc") sorted.sort((a, b) => b.weightKg - a.weightKg);
    else sorted.sort((a, b) => (b.createdMs || 0) - (a.createdMs || 0) || b.dayStr.localeCompare(a.dayStr));
    return sorted;
  }, [data.ledgerRows, deferredQuery, quickFilter, sortBy]);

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
          <MetricFormulaEye
            className="ml-1"
            title="Order Ledger Net Value"
            formula="Net Value = max(0, Gross Amount − Discount)"
            calculation={`${filtered.length.toLocaleString("en-IN")} matching orders · ${inr(filtered.reduce((s, r) => s + (Number(r.net) || 0), 0))} total net`}
            source="Overdue = open & past promised drop date (or ≥ 3d old). Unpaid = not cancelled & paid flag false."
          />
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
  const [days, setDays] = useUrlState("days", "mtd");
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
    () => {
      const todayIst = todayIstDay();
      let customFrom = null;
      let customTo = null;
      let periodDays = days === "all" ? "all" : days === "mtd" ? "mtd" : Number(days) || 30;
      if (days === "yesterday") {
        const y = new Date(Date.parse(`${todayIst}T12:00:00+05:30`) - 86400e3);
        const yDay = y.toISOString().slice(0, 10);
        customFrom = yDay;
        customTo = yDay;
        periodDays = 1;
      } else if (days === "last_month") {
        const [yr, mo] = todayIst.split("-").map(Number);
        const prevStart = new Date(Date.UTC(yr, mo - 2, 1));
        const prevEnd = new Date(Date.UTC(yr, mo - 1, 0));
        customFrom = prevStart.toISOString().slice(0, 10);
        customTo = prevEnd.toISOString().slice(0, 10);
        periodDays = prevEnd.getUTCDate();
      }
      return computeCanonicalAnalytics({
        orders,
        catalog,
        complaints,
        issues,
        periodDays,
        customFrom,
        customTo,
        storeId: activeStoreId || "all",
        service,
        channel,
        excludeTestOrders,
        excludeTestRiders,
      });
    },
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
    <div className="min-w-0 space-y-5 bg-[var(--bg-canvas)] p-4 pb-24 sm:p-6 lg:pb-12 console-font">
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
          className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5"
          role="group"
          aria-label="Period"
        >
          {PERIOD_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setDays(opt.value)}
              className={`shrink-0 rounded-md px-2.5 py-1 text-[12px] font-semibold transition-colors ${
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
          onChange={(e) => {
            const v = e.target.value;
            startTransition(() => setActiveStoreId(v));
          }}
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
          onChange={(e) => {
            const v = e.target.value;
            startTransition(() => setService(v));
          }}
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
          onChange={(e) => {
            const v = e.target.value;
            startTransition(() => setChannel(v));
          }}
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
              onChange={(e) => {
                const checked = e.target.checked;
                startTransition(() => setExcludeTestOrders(checked));
              }}
              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
            />
            <span>Exclude test orders</span>
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={excludeTestRiders}
              onChange={(e) => {
                const checked = e.target.checked;
                startTransition(() => setExcludeTestRiders(checked));
              }}
              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
            />
            <span>Exclude test riders</span>
          </label>
        </div>
      </div>

      {/* 7 SlidingTabs */}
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
      {resolvedTab === "memberships" && <SubscriptionsPassTab isDark={isDark} orders={orders} />}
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
    loadPricesDocs()
      .then((list) => {
        if (live) setCatalog(list);
      })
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
