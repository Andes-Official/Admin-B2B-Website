import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as echarts from "echarts";
import {
  FiArrowRight,
  FiArrowUpRight,
  FiCheckCircle,
  FiLayers,
  FiMapPin,
  FiSliders,
} from "react-icons/fi";
import { useStore } from "../../context/StoreContext";
import { useTheme } from "../../context/ThemeContext";
import { RollingNumber, SlideOverDrawer } from "../ui";
import { computeCanonicalAnalytics, dayDiffIst } from "../../utils/canonicalAnalytics";
import { getMonthStartString, getTodayString } from "../../hooks/useAdminDashboardData";

const inr = (n) =>
  `₹${Math.round(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-IN")}`;

function shiftIstDays(dateStr, deltaDays) {
  const ms = Date.parse(`${dateStr}T12:00:00+05:30`);
  if (!Number.isFinite(ms)) return dateStr;
  const shifted = new Date(ms + deltaDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(shifted);
}

const PERIOD_PRESETS = [
  { id: "7d", label: "7d" },
  { id: "30d", label: "30d" },
  { id: "mtd", label: "MTD" },
  { id: "90d", label: "90d" },
  { id: "all", label: "All" },
];

function SeverityDot({ tone = "blue" }) {
  const color =
    tone === "critical" || tone === "rose"
      ? "#f43f5e"
      : tone === "warning" || tone === "amber"
        ? "#f59e0b"
        : tone === "emerald"
          ? "#10b981"
          : "#1390f1";
  return (
    <span
      className="inline-block h-[6px] w-[6px] shrink-0 rounded-full"
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
}

function RevenueHeroSpline({ series = [], isDark }) {
  const ref = useRef(null);
  const chartRef = useRef(null);

  const option = useMemo(() => {
    if (!series.length) return null;
    const labels = series.map((d) => d.label);
    const values = series.map((d) => Number(d.netRevenue) || 0);
    let peakIdx = 0;
    for (let i = 1; i < values.length; i++) {
      if (values[i] > values[peakIdx]) peakIdx = i;
    }
    const peakVal = values[peakIdx] || 0;

    const lineColor = isDark ? "#38bdf8" : "#1390f1";
    const fillTop = isDark ? "rgba(56,189,248,0.26)" : "rgba(19,144,241,0.18)";
    const fillBottom = isDark ? "rgba(56,189,248,0.01)" : "rgba(19,144,241,0.00)";
    const gridColor = isDark ? "rgba(255,255,255,0.05)" : "rgba(15,17,21,0.055)";
    const axisMuted = isDark ? "#64748b" : "#8a8d96";
    const tooltipBg = isDark ? "#0d1017" : "#ffffff";
    const tooltipBd = isDark ? "rgba(255,255,255,0.14)" : "#e6e5e0";
    const tooltipText = isDark ? "#f8fafc" : "#0f1115";

    return {
      animationDuration: 420,
      animationEasing: "cubicOut",
      grid: { left: 4, right: 12, top: 20, bottom: 22, containLabel: true },
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBd,
        borderWidth: 1,
        padding: [8, 11],
        textStyle: {
          color: tooltipText,
          fontSize: 12,
          fontFamily: "Inter, system-ui, sans-serif",
        },
        extraCssText: isDark
          ? "border-radius: 10px; box-shadow: 0 12px 32px rgba(0,0,0,0.48);"
          : "border-radius: 10px; box-shadow: 0 10px 26px rgba(15,17,21,0.10);",
        axisPointer: {
          type: "line",
          lineStyle: {
            color: isDark ? "rgba(56,189,248,0.45)" : "rgba(19,144,241,0.4)",
            width: 1,
            type: "dashed",
          },
        },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const pt = series[idx];
          if (!pt) return "";
          return `
            <div style="font-variant-numeric: tabular-nums;">
              <div style="font-size:11px; color:${axisMuted}; margin-bottom:3px;">${pt.day}</div>
              <div style="font-size:14px; font-weight:700; color:${tooltipText};">${inr(pt.netRevenue)}</div>
              <div style="font-size:11px; color:${axisMuted}; margin-top:2px;">${pt.delivered} delivered · ${pt.placed} placed${pt.weightKg ? ` · ${pt.weightKg} kg` : ""}</div>
            </div>
          `;
        },
      },
      xAxis: {
        type: "category",
        boundaryGap: false,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisMuted,
          fontSize: 11,
          fontFamily: "Inter, system-ui, sans-serif",
          margin: 10,
          interval: series.length <= 10 ? 0 : "auto",
        },
      },
      yAxis: {
        type: "value",
        splitNumber: 3,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisMuted,
          fontSize: 11,
          fontFamily: "Inter, system-ui, sans-serif",
          formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`),
        },
        splitLine: { lineStyle: { color: gridColor, type: "solid" } },
      },
      series: [
        {
          name: "Net revenue",
          type: "line",
          smooth: 0.42,
          showSymbol: false,
          symbol: "circle",
          symbolSize: 7,
          data: values,
          lineStyle: {
            width: 2.25,
            color: lineColor,
            ...(isDark ? { shadowColor: "rgba(56,189,248,0.38)", shadowBlur: 12 } : {}),
          },
          itemStyle: {
            color: lineColor,
            borderColor: isDark ? "#090b10" : "#fcfcfb",
            borderWidth: 2,
          },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                { offset: 0, color: fillTop },
                { offset: 1, color: fillBottom },
              ],
            },
          },
          markPoint:
            peakVal > 0
              ? {
                  symbol: "circle",
                  symbolSize: 8,
                  label: {
                    show: true,
                    position: "top",
                    distance: 6,
                    formatter: () => `Peak ${inr(peakVal)}`,
                    fontSize: 10.5,
                    fontWeight: 600,
                    fontFamily: "Inter, system-ui, sans-serif",
                    color: isDark ? "#7dd3fc" : "#0b6cb8",
                  },
                  itemStyle: {
                    color: lineColor,
                    borderColor: isDark ? "#090b10" : "#ffffff",
                    borderWidth: 2,
                  },
                  data: [{ coord: [peakIdx, peakVal] }],
                }
              : undefined,
        },
      ],
    };
  }, [series, isDark]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !option) return undefined;

    let chart = chartRef.current;
    if (!chart || chart.isDisposed()) {
      chart = echarts.init(el, undefined, { renderer: "canvas" });
      chartRef.current = chart;
    }
    chart.setOption(option, { notMerge: true });

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (chartRef.current && !chartRef.current.isDisposed()) chartRef.current.resize();
          })
        : null;
    ro?.observe(el);

    return () => {
      ro?.disconnect();
    };
  }, [option]);

  useEffect(() => {
    return () => {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
        chartRef.current = null;
      }
    };
  }, []);

  if (!series.length) {
    return (
      <div className="flex h-[210px] items-center justify-center text-[12.5px] text-[var(--text-muted)]">
        No daily revenue points recorded in this period.
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="h-[210px] w-full"
      role="img"
      aria-label="Daily net revenue trend chart"
    />
  );
}

function MiniSparkline({ values = [], color = "#1390f1" }) {
  const pathData = useMemo(() => {
    const nums = values.slice(-18).map((v) => Number(v) || 0);
    if (nums.length < 2) return null;
    const max = Math.max(...nums, 1);
    const min = Math.min(...nums, 0);
    const span = Math.max(max - min, 1);
    const w = 92;
    const h = 24;
    const pts = nums.map((v, i) => {
      const x = (i / (nums.length - 1)) * w;
      const y = h - 3 - ((v - min) / span) * (h - 6);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    });
    return `M ${pts.join(" L ")}`;
  }, [values]);

  if (!pathData) return null;
  return (
    <svg width="92" height="24" viewBox="0 0 92 24" className="shrink-0 overflow-visible" aria-hidden="true">
      <path d={pathData} fill="none" stroke={color} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function InspectorBody({
  selection,
  data,
  activeStoreId,
  setActiveStoreId,
  getManagerPortalUrl,
  onNavigateTarget,
  navigate,
}) {
  const { kpis, stores, channels, exceptions, meta } = data;

  if (!selection) return null;

  // Exception inspector
  if (selection.kind === "exception") {
    const exc = exceptions.find((e) => e.id === selection.id);
    if (exc) {
      const tone = exc.severity === "critical" ? "critical" : exc.severity === "warning" ? "warning" : "blue";
      return (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            <SeverityDot tone={tone} />
            <span>Priority Triage</span>
          </div>

          <div>
            <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
              {exc.title}
            </h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              {exc.detail}
            </p>
          </div>

          <div className="grid grid-cols-2 border-y border-[var(--border-hairline)]">
            <div className="py-3 pr-3 border-r border-[var(--border-hairline)]">
              <p className="text-[11px] text-[var(--text-muted)]">Severity</p>
              <p className="mt-1 text-[13px] font-semibold capitalize text-[var(--text-primary)]">{exc.severity}</p>
            </div>
            <div className="py-3 pl-3">
              <p className="text-[11px] text-[var(--text-muted)]">Window</p>
              <p className="tabular mt-1 text-[13px] font-semibold text-[var(--text-primary)]">{meta.spanDays}d IST</p>
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Recommended action
            </p>
            <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              {exc.id === "overdue"
                ? "Review stalled pickups and overdue drop-offs in the Order Ledger, then coordinate riders from the Manager Portal."
                : exc.id === "unpaid"
                  ? "Confirm UPI settlements or pending collections before closing out delivered orders."
                  : exc.id === "issues"
                    ? "Assign and resolve high-priority complaints first to protect repeat order retention."
                    : exc.id === "outside-area"
                      ? "Check repeated Pune pin cancellations to decide whether to expand serviceability zones."
                      : "Audit flagged records and normalize reason labels so leakage metrics stay clean."}
            </p>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={() => onNavigateTarget(exc.target)}
              className="console-btn-primary w-full justify-between"
            >
              <span>{exc.actionLabel}</span>
              <FiArrowRight size={14} />
            </button>
          </div>
        </div>
      );
    }
  }

  // Facility inspector
  if (selection.kind === "store") {
    const st = stores.find((s) => s.id === selection.id);
    if (st) {
      const isDarkStore = st.type === "dark_store";
      const comingSoon = Boolean(st.isComingSoon || st.status === "coming_soon");
      if (comingSoon) {
        return (
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
              <FiMapPin size={12} className="text-amber-500" />
              <span>Retail Outlet · Pre-launch</span>
            </div>

            <div>
              <span
                className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                style={{
                  borderColor: "var(--sem-amber-bd)",
                  backgroundColor: "var(--sem-amber-bg)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <span className="h-[6px] w-[6px] rounded-full bg-amber-500" aria-hidden="true" />
                Launching 15 Jan 2027
              </span>
              <h3 className="font-display mt-2.5 text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
                {st.name}
              </h3>
            </div>

            <p className="border-y border-[var(--border-hairline)] py-3 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              Under works · Launches 15 January 2027 · Bhugaon area pickups/deliveries are fulfilled by Kothrud HQ.
            </p>

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="button"
                onClick={() => setActiveStoreId("kothrud-dark-store")}
                className="console-btn-primary w-full justify-between"
              >
                <span>Switch to Kothrud HQ</span>
                <FiArrowRight size={14} />
              </button>
            </div>
          </div>
        );
      }
      const isScoped = activeStoreId === st.id;
      const revShare = kpis.netRevenue > 0 ? Math.round((st.revenue / kpis.netRevenue) * 100) : 0;
      return (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            <FiMapPin size={12} className="text-[var(--accent)]" />
            <span>{isDarkStore ? "Dark Store HQ" : "Retail Outlet"}</span>
          </div>

          <div>
            <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
              {st.name}
            </h3>
            <p className="tabular mt-1 text-[12px] text-[var(--text-muted)]">
              {meta.start} to {meta.end} (IST)
            </p>
          </div>

          <div className="py-3 border-y border-[var(--border-hairline)]">
            <p className="text-[11px] text-[var(--text-muted)]">Net revenue</p>
            <p className="tabular font-display mt-0.5 text-[28px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              {inr(st.revenue)}
            </p>
            <p className="tabular mt-1.5 text-[12px] text-[var(--text-secondary)]">
              {revShare}% of total · {st.revPerKg ? `${inr(st.revPerKg)}/kg` : "No weight logged"}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <p className="text-[10.5px] text-[var(--text-muted)]">Placed</p>
              <p className="tabular mt-0.5 text-[14px] font-semibold text-[var(--text-primary)]">{st.placed}</p>
            </div>
            <div>
              <p className="text-[10.5px] text-[var(--text-muted)]">Open</p>
              <p className="tabular mt-0.5 text-[14px] font-semibold text-[var(--text-primary)]">{st.open}</p>
            </div>
            <div>
              <p className="text-[10.5px] text-[var(--text-muted)]">Paid</p>
              <p className="tabular mt-0.5 text-[14px] font-semibold text-[var(--text-primary)]">
                {st.delivered > 0 ? `${st.paidSharePct.toFixed(0)}%` : "0%"}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={() => setActiveStoreId(isScoped ? "all" : st.id)}
              className="console-btn-primary w-full justify-between"
            >
              <span>{isScoped ? "Clear facility filter (All Stores)" : `Scope console to ${st.shortName || st.name}`}</span>
              <FiSliders size={13} />
            </button>
            <a
              href={getManagerPortalUrl({
                tab: isDarkStore ? "floor" : "counter",
                storeId: st.id,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className="console-btn-secondary w-full justify-between"
            >
              <span>{isDarkStore ? "Open Floor Blueprint" : "Open Outlet Counter"}</span>
              <FiArrowUpRight size={13} />
            </a>
          </div>
        </div>
      );
    }
  }

  // Channel inspector
  if (selection.kind === "channel") {
    const ch = channels.find((c) => c.channel === selection.id);
    if (ch) {
      return (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            <FiLayers size={12} className="text-[var(--accent)]" />
            <span>Channel Yield</span>
          </div>

          <div>
            <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
              {ch.channel}
            </h3>
            <p className="tabular mt-1 text-[12px] text-[var(--text-muted)]">
              {ch.sharePct}% of period net revenue
            </p>
          </div>

          <div className="py-3 border-y border-[var(--border-hairline)]">
            <p className="tabular font-display text-[28px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              {inr(ch.netRevenue)}
            </p>
            <p className="tabular mt-1.5 text-[12px] text-[var(--text-secondary)]">
              {ch.revPerKg ? `${inr(ch.revPerKg)}/kg` : "No weight"} · {ch.weightKg.toFixed(1)} kg delivered
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <p className="text-[10.5px] text-[var(--text-muted)]">Placed</p>
              <p className="tabular mt-0.5 text-[14px] font-semibold text-[var(--text-primary)]">{ch.placed}</p>
            </div>
            <div>
              <p className="text-[10.5px] text-[var(--text-muted)]">Delivered</p>
              <p className="tabular mt-0.5 text-[14px] font-semibold text-[var(--text-primary)]">{ch.delivered}</p>
            </div>
            <div>
              <p className="text-[10.5px] text-[var(--text-muted)]">Cancelled</p>
              <p className="tabular mt-0.5 text-[14px] font-semibold text-[var(--text-primary)]">{ch.cancelled}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => navigate(`/admin/analytics?channel=${encodeURIComponent(ch.channel)}`)}
            className="console-btn-primary w-full justify-between"
          >
            <span>Inspect in Analytics</span>
            <FiArrowRight size={14} />
          </button>
        </div>
      );
    }
  }

  // Metric quadrant inspector
  const metricId = selection.kind === "metric" ? selection.id : "revenue";
  const metricSpecs = {
    revenue: {
      eyebrow: "Revenue Snapshot",
      title: "Period net revenue",
      value: inr(kpis.netRevenue),
      sub: `${inr(kpis.revPerKg)}/kg · ${kpis.deliveredWeightKg.toFixed(1)} kg delivered`,
      summary: "B2C and B2B delivered revenue reconciled against the 6-tab Analytics engine.",
      stats: [
        ["B2C", inr(kpis.b2cRevenue)],
        ["B2B", inr(kpis.b2bRevenue)],
        ["AOV", inr(kpis.aovOverall)],
      ],
      cta: "Open 6-tab Analytics",
      onClick: () => navigate("/admin/analytics"),
    },
    orders: {
      eyebrow: "Volume & Completion",
      title: "Orders placed",
      value: kpis.ordersPlaced.toLocaleString("en-IN"),
      sub: `${kpis.deliveryRatePct}% delivered · ${kpis.ordersCancelled} cancelled`,
      summary: `${kpis.activeCustomers} active B2C customers in this window with ${kpis.repeatSharePct}% repeat share.`,
      stats: [
        ["Delivered", kpis.ordersDelivered],
        ["Open", kpis.ordersOpen],
        ["Cancelled", kpis.ordersCancelled],
      ],
      cta: "Inspect Order Ledger",
      onClick: () => onNavigateTarget("ledger"),
    },
    unpaid: {
      eyebrow: "Receivables",
      title: "Unpaid delivered orders",
      value: inr(kpis.unpaidDeliveredAmount),
      sub: `${kpis.unpaidDeliveredCount} delivered orders awaiting payment`,
      summary: "Prioritize UPI payment confirmation and reconciliation for delivered bags still marked unpaid.",
      stats: [
        ["Unpaid #", kpis.unpaidDeliveredCount],
        ["Paid share", `${kpis.paidSharePct}%`],
        ["Avg order", inr(kpis.aovOverall)],
      ],
      cta: "Reconcile unpaid orders",
      onClick: () => onNavigateTarget("ledger-unpaid"),
    },
    overdue: {
      eyebrow: "SLA Watch",
      title: "Overdue & in-flight",
      value: String(kpis.ordersOverdue),
      sub: `${kpis.ordersOpen} open orders active right now`,
      summary: "Orders past promised drop date without delivered confirmation. Check pickup/drop bottlenecks.",
      stats: [
        ["Overdue", kpis.ordersOverdue],
        ["In-flight", kpis.ordersOpen],
        ["Delivered", kpis.ordersDelivered],
      ],
      cta: "Inspect overdue orders",
      onClick: () => onNavigateTarget("ledger-overdue"),
    },
    issues: {
      eyebrow: "Support Queue",
      title: "Open customer issues",
      value: String(data.cx.openIssuesAllTime),
      sub: `${data.cx.totalIssues} logged in period · ${data.cx.rewashCount} rewash`,
      summary: "Unresolved support tickets across stores. Resolving rewash and SLA complaints early lowers churn.",
      stats: [
        ["Open now", data.cx.openIssuesAllTime],
        ["In period", data.cx.totalIssues],
        ["Rewash", data.cx.rewashCount],
      ],
      cta: "Open Issues queue",
      onClick: () => onNavigateTarget("issues"),
    },
  };

  const spec = metricSpecs[metricId] || metricSpecs.revenue;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
        <FiCheckCircle size={12} className="text-[var(--accent)]" />
        <span>{spec.eyebrow}</span>
      </div>

      <div>
        <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
          {spec.title}
        </h3>
        <p className="tabular font-display mt-2 text-[30px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
          {spec.value}
        </p>
        <p className="tabular mt-1.5 text-[12px] text-[var(--text-secondary)]">{spec.sub}</p>
      </div>

      <div className="grid grid-cols-3 gap-2 border-y border-[var(--border-hairline)] py-3">
        {spec.stats.map(([lbl, val]) => (
          <div key={lbl}>
            <p className="text-[10.5px] text-[var(--text-muted)]">{lbl}</p>
            <p className="tabular mt-0.5 text-[13.5px] font-semibold text-[var(--text-primary)]">{val}</p>
          </div>
        ))}
      </div>

      <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">{spec.summary}</p>

      <button
        type="button"
        onClick={spec.onClick}
        className="console-btn-primary w-full justify-between"
      >
        <span>{spec.cta}</span>
        <FiArrowRight size={14} />
      </button>
    </div>
  );
}

/**
 * Revolut × Rezonna × Linear Hybrid Executive Overview.
 * Zero floating card soup: full-bleed hairline architecture, monumental revenue hero
 * with silky gradient spline, 2×2 verdict matrix, facility & 7-channel ledgers,
 * priority triage stream, and docked live inspector (SlideOverDrawer below xl).
 */
export default function AdminOverviewTab({
  orders = [],
  catalog = [],
  daysInRange,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  onGo,
}) {
  const navigate = useNavigate();
  const { activeStoreId, setActiveStoreId, getManagerPortalUrl } = useStore();
  const { isDark } = useTheme();
  const [periodOverride, setPeriodOverride] = useState(null);
  const [selected, setSelected] = useState(null);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);

  const activePreset = useMemo(() => {
    if (periodOverride) return periodOverride;
    if (!dateFrom || !dateTo) return "mtd";
    const today = getTodayString();
    const monthStart = getMonthStartString();
    if (dateFrom === monthStart && dateTo === today) return "mtd";
    const span = Math.max(1, dayDiffIst(dateFrom, dateTo) + 1);
    if (span === 7 && dateTo === today) return "7d";
    if (span === 30 && dateTo === today) return "30d";
    if (span === 90 && dateTo === today) return "90d";
    return "custom";
  }, [periodOverride, dateFrom, dateTo]);

  const analyticsArgs = useMemo(() => {
    const today = getTodayString();
    if (periodOverride === "all") {
      return { periodDays: "all", customFrom: null, customTo: null };
    }
    if (periodOverride === "7d") {
      return { periodDays: 7, customFrom: shiftIstDays(today, -6), customTo: today };
    }
    if (periodOverride === "30d") {
      return { periodDays: 30, customFrom: shiftIstDays(today, -29), customTo: today };
    }
    if (periodOverride === "90d") {
      return { periodDays: 90, customFrom: shiftIstDays(today, -89), customTo: today };
    }
    if (periodOverride === "mtd") {
      const mStart = getMonthStartString();
      return {
        periodDays: Math.max(1, dayDiffIst(mStart, today) + 1),
        customFrom: mStart,
        customTo: today,
      };
    }
    if (dateFrom && dateTo && dateFrom <= dateTo) {
      return {
        periodDays: Math.max(1, dayDiffIst(dateFrom, dateTo) + 1),
        customFrom: dateFrom,
        customTo: dateTo,
      };
    }
    return {
      periodDays: Number(daysInRange) > 0 ? Number(daysInRange) : 30,
      customFrom: null,
      customTo: null,
    };
  }, [periodOverride, dateFrom, dateTo, daysInRange]);

  const data = useMemo(
    () =>
      computeCanonicalAnalytics({
        orders,
        catalog,
        periodDays: analyticsArgs.periodDays,
        customFrom: analyticsArgs.customFrom,
        customTo: analyticsArgs.customTo,
        storeId: activeStoreId || "all",
        excludeTestOrders: true,
        excludeTestRiders: true,
      }),
    [orders, catalog, analyticsArgs, activeStoreId]
  );

  const { kpis, stores, channels, exceptions, dailySeries, cx, meta } = data;

  const visibleChannels = useMemo(
    () =>
      channels.filter(
        (ch) => !(ch.channel === "Bhugaon Outlet" && Number(ch.placed) === 0 && Number(ch.netRevenue) === 0)
      ),
    [channels]
  );

  const maxChannelRev = useMemo(
    () => Math.max(...visibleChannels.map((c) => Number(c.netRevenue) || 0), 1),
    [visibleChannels]
  );

  const handleSelectPeriod = (presetId) => {
    const today = getTodayString();
    if (presetId === "all") {
      setPeriodOverride("all");
      return;
    }
    setPeriodOverride(presetId);
    if (typeof setDateFrom === "function" && typeof setDateTo === "function") {
      if (presetId === "7d") {
        setDateFrom(shiftIstDays(today, -6));
        setDateTo(today);
      } else if (presetId === "30d") {
        setDateFrom(shiftIstDays(today, -29));
        setDateTo(today);
      } else if (presetId === "90d") {
        setDateFrom(shiftIstDays(today, -89));
        setDateTo(today);
      } else if (presetId === "mtd") {
        setDateFrom(getMonthStartString());
        setDateTo(today);
      }
    }
  };

  const handleNavigateTarget = (target) => {
    if (target === "issues") {
      if (typeof onGo === "function") onGo("issues");
      else navigate("/admin", { state: { initialTab: "issues" } });
      return;
    }
    if (target === "ledger-overdue") {
      navigate("/admin/analytics?tab=ledger&filter=overdue");
      return;
    }
    if (target === "ledger-unpaid") {
      navigate("/admin/analytics?tab=ledger&filter=unpaid");
      return;
    }
    if (target === "ledger") {
      navigate("/admin/analytics?tab=ledger");
      return;
    }
    if (target === "zones") {
      navigate("/admin/analytics?tab=riders");
      return;
    }
    if (target === "leakage") {
      navigate("/admin/analytics?tab=orders");
      return;
    }
    navigate("/admin/analytics");
  };

  const effectiveSelection = useMemo(() => {
    if (selected) return selected;
    if (exceptions.length > 0) return { kind: "exception", id: exceptions[0].id };
    return { kind: "metric", id: "revenue" };
  }, [selected, exceptions]);

  const selectItem = (next) => {
    setSelected(next);
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      setMobileInspectorOpen(true);
    }
  };

  const isSelected = (kind, id) =>
    effectiveSelection?.kind === kind && effectiveSelection?.id === id;

  const placedSparkValues = useMemo(() => dailySeries.map((d) => d.placed), [dailySeries]);

  return (
    <div className="min-w-0 console-font bg-[var(--bg-surface)] dark:bg-[var(--bg-canvas)]">
      {/* ── BAND 1: Revolut Hero Revenue Spline + Rezonna 2×2 Hairline Verdict Matrix ── */}
      <section className="grid grid-cols-1 border-b border-[var(--border-hairline)] lg:grid-cols-12">
        {/* Left 7 Cols: Hero Revenue + Silky Gradient Spline */}
        <div className="console-hero-aura min-w-0 px-4 pt-5 pb-4 lg:col-span-7 lg:border-r lg:border-[var(--border-hairline)] lg:px-6 lg:pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
              <span className="font-medium text-[var(--text-secondary)]">Net revenue</span>
              <span className="text-[var(--text-subtle)]">·</span>
              <span className="tabular">
                {meta.start} to {meta.end}
              </span>
            </div>

            {/* Inline Period Switcher */}
            <div
              className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5"
              role="group"
              aria-label="Revenue period"
            >
              {PERIOD_PRESETS.map((p) => {
                const active = activePreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleSelectPeriod(p.id)}
                    className={`rounded-md px-2 py-[3px] text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={() => selectItem({ kind: "metric", id: "revenue" })}
              className="text-left focus:outline-none"
              title="Inspect revenue breakdown"
            >
              <div className="font-display text-[clamp(36px,4vw,46px)] font-bold leading-none tracking-[-0.035em] text-[var(--text-primary)]">
                <RollingNumber value={kpis.netRevenue} prefix="₹" formatINR />
              </div>
            </button>
            {kpis.prevPeriodDeltaPct !== null && Number.isFinite(kpis.prevPeriodDeltaPct) && (
              <span
                className={`tabular text-[12.5px] font-semibold ${
                  kpis.prevPeriodDeltaPct >= 0
                    ? "text-[var(--sem-emerald-fg)]"
                    : "text-[var(--sem-rose-fg)]"
                }`}
              >
                {kpis.prevPeriodDeltaPct >= 0 ? "+" : ""}
                {kpis.prevPeriodDeltaPct.toFixed(1)}% vs prior
              </span>
            )}
          </div>

          <p className="tabular mt-1.5 text-[12.5px] text-[var(--text-secondary)]">
            {inr(kpis.revPerKg)}/kg · {kpis.deliveredWeightKg.toFixed(1)} kg delivered ·{" "}
            {kpis.deliveryRatePct}% completion · {kpis.paidSharePct}% paid
          </p>

          <div className="mt-4">
            <RevenueHeroSpline series={dailySeries} isDark={isDark} />
          </div>
        </div>

        {/* Right 5 Cols: Pure 1px-Ruled 2×2 Verdict Matrix */}
        <div className="grid grid-cols-2 border-t border-[var(--border-hairline)] lg:col-span-5 lg:border-t-0">
          {/* Quadrant 1: Orders Placed */}
          <button
            type="button"
            onClick={() => selectItem({ kind: "metric", id: "orders" })}
            className={`group flex flex-col justify-between border-r border-b border-[var(--border-hairline)] p-4 text-left transition-colors lg:p-5 ${
              isSelected("metric", "orders")
                ? "bg-[var(--accent-soft)]/60"
                : "hover:bg-[var(--bg-hover)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--text-muted)]">Orders placed</span>
              <SeverityDot tone="blue" />
            </div>
            <div className="mt-4 flex items-end justify-between gap-2">
              <div className="font-display text-[clamp(26px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={kpis.ordersPlaced} formatINR />
              </div>
              <div className="hidden sm:block">
                <MiniSparkline values={placedSparkValues} color={isDark ? "#38bdf8" : "#1390f1"} />
              </div>
            </div>
            <p className="tabular mt-2.5 text-[11.5px] text-[var(--text-secondary)]">
              {kpis.ordersDeltaPct !== null ? (
                <>
                  <span
                    className={
                      kpis.ordersDeltaPct >= 0
                        ? "font-semibold text-[var(--sem-emerald-fg)]"
                        : "font-semibold text-[var(--sem-rose-fg)]"
                    }
                  >
                    {kpis.ordersDeltaPct >= 0 ? "+" : ""}
                    {kpis.ordersDeltaPct.toFixed(1)}%
                  </span>{" "}
                  · {kpis.deliveryRatePct}% delivered
                </>
              ) : (
                `${kpis.ordersDelivered} delivered · ${kpis.ordersCancelled} cancelled`
              )}
            </p>
          </button>

          {/* Quadrant 2: Unpaid Delivered */}
          <button
            type="button"
            onClick={() => selectItem({ kind: "metric", id: "unpaid" })}
            className={`group flex flex-col justify-between border-b border-[var(--border-hairline)] p-4 text-left transition-colors lg:p-5 ${
              isSelected("metric", "unpaid")
                ? "bg-[var(--accent-soft)]/60"
                : "hover:bg-[var(--bg-hover)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--text-muted)]">Unpaid delivered</span>
              <SeverityDot tone={kpis.unpaidDeliveredCount > 0 ? "amber" : "emerald"} />
            </div>
            <div className="mt-4 font-display text-[clamp(26px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              <RollingNumber value={kpis.unpaidDeliveredAmount} prefix="₹" formatINR />
            </div>
            <p className="tabular mt-2.5 text-[11.5px] text-[var(--text-secondary)]">
              {kpis.unpaidDeliveredCount} order{kpis.unpaidDeliveredCount === 1 ? "" : "s"} awaiting reconciliation
            </p>
          </button>

          {/* Quadrant 3: Overdue & In-flight */}
          <button
            type="button"
            onClick={() => selectItem({ kind: "metric", id: "overdue" })}
            className={`group flex flex-col justify-between border-r border-[var(--border-hairline)] p-4 text-left transition-colors lg:p-5 ${
              isSelected("metric", "overdue")
                ? "bg-[var(--accent-soft)]/60"
                : "hover:bg-[var(--bg-hover)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--text-muted)]">Overdue &amp; in-flight</span>
              <SeverityDot tone={kpis.ordersOverdue > 0 ? "rose" : "emerald"} />
            </div>
            <div className="mt-4 font-display text-[clamp(26px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              <RollingNumber value={kpis.ordersOverdue} formatINR />
            </div>
            <p className="tabular mt-2.5 text-[11.5px] text-[var(--text-secondary)]">
              {kpis.ordersOpen} open order{kpis.ordersOpen === 1 ? "" : "s"} currently active
            </p>
          </button>

          {/* Quadrant 4: Open Issues */}
          <button
            type="button"
            onClick={() => selectItem({ kind: "metric", id: "issues" })}
            className={`group flex flex-col justify-between p-4 text-left transition-colors lg:p-5 ${
              isSelected("metric", "issues")
                ? "bg-[var(--accent-soft)]/60"
                : "hover:bg-[var(--bg-hover)]"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--text-muted)]">Open issues</span>
              <SeverityDot tone={cx.openIssuesAllTime > 0 ? "amber" : "emerald"} />
            </div>
            <div className="mt-4 font-display text-[clamp(26px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              <RollingNumber value={cx.openIssuesAllTime} formatINR />
            </div>
            <p className="tabular mt-2.5 text-[11.5px] text-[var(--text-secondary)]">
              {cx.totalIssues} logged in period · {cx.rewashCount} rewash
            </p>
          </button>
        </div>
      </section>

      {/* ── BAND 2: 3-Column Operational Workspace (Ledger · Triage Stream · Docked Inspector) ── */}
      <section className="grid grid-cols-1 lg:grid-cols-12">
        {/* Col 1 (5 cols): Facility Ledger + 7-Channel Yield Table */}
        <div className="min-w-0 lg:col-span-6 lg:border-r lg:border-[var(--border-hairline)] xl:col-span-5">
          {/* Facility Ledger */}
          <div className="border-b border-[var(--border-hairline)]">
            <div className="flex items-center justify-between px-4 py-3 lg:px-6">
              <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Facility ledger
              </h2>
              <span className="tabular text-[11px] text-[var(--text-subtle)]">{stores.length} sites</span>
            </div>

            <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
              {stores.map((st) => {
                const isDarkStore = st.type === "dark_store";
                const comingSoon = Boolean(st.isComingSoon || st.status === "coming_soon");
                const rowSelected = isSelected("store", st.id);
                return (
                  <div
                    key={st.id}
                    onClick={() => selectItem({ kind: "store", id: st.id })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        selectItem({ kind: "store", id: st.id });
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    className={`flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition-colors lg:px-6 ${
                      rowSelected ? "bg-[var(--accent-soft)]/70" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                          {st.shortName || st.name}
                        </span>
                        {comingSoon ? (
                          <span
                            className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold"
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
                            href={getManagerPortalUrl({
                              tab: isDarkStore ? "floor" : "counter",
                              storeId: st.id,
                            })}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-medium text-[var(--accent-ink)] hover:underline"
                          >
                            {isDarkStore ? "Floor" : "Counter"}
                            <FiArrowUpRight size={11} />
                          </a>
                        )}
                      </div>
                      <p className="tabular mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        {comingSoon
                          ? "Under works · Served by Kothrud HQ"
                          : `${st.open} open · ${st.revPerKg ? `${inr(st.revPerKg)}/kg` : "0/kg"} · ${st.delivered > 0 ? `${st.paidSharePct.toFixed(0)}% paid` : "0% paid"}`}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      {comingSoon ? (
                        <p className="text-[12px] font-medium text-[var(--text-muted)]">Under works</p>
                      ) : (
                        <>
                          <p className="tabular text-[13.5px] font-semibold text-[var(--text-primary)]">
                            {inr(st.revenue)}
                          </p>
                          <p className="tabular text-[11px] text-[var(--text-subtle)]">{st.placed} placed</p>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 7-Channel Yield Table */}
          <div>
            <div className="flex items-center justify-between px-4 py-3 lg:px-6">
              <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                7-channel yield
              </h2>
              <button
                type="button"
                onClick={() => navigate("/admin/analytics")}
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent-ink)] hover:underline"
              >
                Full analytics
                <FiArrowRight size={11} />
              </button>
            </div>

            <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
              {visibleChannels.map((ch) => {
                const pctBar = Math.max(ch.netRevenue > 0 ? 3 : 0, Math.round((ch.netRevenue / maxChannelRev) * 100));
                const rowSelected = isSelected("channel", ch.channel);
                return (
                  <button
                    key={ch.channel}
                    type="button"
                    onClick={() => selectItem({ kind: "channel", id: ch.channel })}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors lg:px-6 ${
                      rowSelected ? "bg-[var(--accent-soft)]/70" : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-medium text-[var(--text-primary)]">
                          {ch.channel}
                        </span>
                        <span className="tabular text-[11px] text-[var(--text-muted)]">
                          {ch.placed} · {ch.sharePct}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-[3px] w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{ width: `${pctBar}%`, backgroundColor: "var(--accent)" }}
                        />
                      </div>
                    </div>
                    <span className="tabular w-[76px] shrink-0 text-right text-[12.5px] font-semibold text-[var(--text-primary)]">
                      {inr(ch.netRevenue)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Col 2 (4 cols): Priority Triage Stream */}
        <div className="min-w-0 border-t border-[var(--border-hairline)] lg:col-span-6 lg:border-t-0 xl:col-span-4 xl:border-r">
          <div className="flex items-center justify-between px-4 py-3 lg:px-5">
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Priority triage
            </h2>
            <span className="tabular text-[11px] font-medium text-[var(--text-secondary)]">
              {exceptions.length} active
            </span>
          </div>

          {exceptions.length === 0 ? (
            <div className="border-t border-[var(--border-hairline)] px-5 py-12 text-center text-[12.5px] text-[var(--text-muted)]">
              No active exceptions detected in this period.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
              {exceptions.map((exc) => {
                const rowSelected = isSelected("exception", exc.id);
                const tone =
                  exc.severity === "critical" ? "critical" : exc.severity === "warning" ? "warning" : "blue";
                const metricBadge =
                  exc.id === "overdue"
                    ? String(kpis.ordersOverdue)
                    : exc.id === "unpaid"
                      ? inr(kpis.unpaidDeliveredAmount)
                      : exc.id === "issues"
                        ? String(cx.openIssuesAllTime)
                        : exc.actionLabel;
                return (
                  <button
                    key={exc.id}
                    type="button"
                    onClick={() => selectItem({ kind: "exception", id: exc.id })}
                    className={`flex w-full items-start justify-between gap-3 px-4 py-3.5 text-left transition-colors lg:px-5 ${
                      rowSelected
                        ? "bg-[var(--accent-soft)] shadow-[inset_2px_0_0_var(--accent)]"
                        : "hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <SeverityDot tone={tone} />
                        <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                          {exc.title}
                        </span>
                      </div>
                      <p className="mt-1 pl-[14px] text-[12px] leading-snug text-[var(--text-muted)]">
                        {exc.detail}
                      </p>
                    </div>
                    <span className="tabular shrink-0 self-center text-[12px] font-semibold text-[var(--text-primary)]">
                      {metricBadge}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Col 3 (3 cols on xl+): Linear Docked Live Inspector */}
        <aside
          aria-label="Live inspector"
          className="hidden min-w-0 bg-[var(--bg-canvas)]/55 p-5 xl:col-span-3 xl:block"
        >
          <InspectorBody
            selection={effectiveSelection}
            data={data}
            activeStoreId={activeStoreId}
            setActiveStoreId={setActiveStoreId}
            getManagerPortalUrl={getManagerPortalUrl}
            onNavigateTarget={handleNavigateTarget}
            navigate={navigate}
          />
        </aside>
      </section>

      {/* Slide-over Inspector for tablet & mobile (<xl) */}
      <SlideOverDrawer
        open={mobileInspectorOpen}
        onClose={() => setMobileInspectorOpen(false)}
        title="Inspector"
        widthClass="max-w-[380px]"
      >
        <div className="p-5">
          <InspectorBody
            selection={effectiveSelection}
            data={data}
            activeStoreId={activeStoreId}
            setActiveStoreId={setActiveStoreId}
            getManagerPortalUrl={getManagerPortalUrl}
            onNavigateTarget={(target) => {
              setMobileInspectorOpen(false);
              handleNavigateTarget(target);
            }}
            navigate={(path) => {
              setMobileInspectorOpen(false);
              navigate(path);
            }}
          />
        </div>
      </SlideOverDrawer>
    </div>
  );
}
