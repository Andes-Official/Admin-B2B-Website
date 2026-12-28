import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import * as echarts from "echarts";
import { AnimatePresence, motion } from "framer-motion";
import {
  FiActivity,
  FiAlertCircle,
  FiAlertTriangle,
  FiArrowRight,
  FiArrowUpRight,
  FiCheckCircle,
  FiClock,
  FiCreditCard,
  FiLayers,
  FiMapPin,
  FiMessageSquare,
  FiShoppingBag,
  FiSliders,
} from "react-icons/fi";
import { useStore } from "../../context/StoreContext";
import { useTheme } from "../../context/ThemeContext";
import { MetricFormulaEye, RollingNumber, SlideOverDrawer } from "../ui";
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

function getToneStyles(tone = "blue") {
  if (tone === "critical" || tone === "rose") {
    return {
      bg: "var(--sem-rose-bg)",
      fg: "var(--sem-rose-fg)",
      bd: "var(--sem-rose-bd)",
      dot: "#f43f5e",
    };
  }
  if (tone === "warning" || tone === "amber") {
    return {
      bg: "var(--sem-amber-bg)",
      fg: "var(--sem-amber-fg)",
      bd: "var(--sem-amber-bd)",
      dot: "#f59e0b",
    };
  }
  if (tone === "emerald") {
    return {
      bg: "var(--sem-emerald-bg)",
      fg: "var(--sem-emerald-fg)",
      bd: "var(--sem-emerald-bd)",
      dot: "#10b981",
    };
  }
  return {
    bg: "var(--accent-soft)",
    fg: "var(--accent-ink)",
    bd: "var(--accent-border)",
    dot: "var(--accent)",
  };
}

function IconMedallion({ tone = "blue", icon: Icon, size = 14 }) {
  const s = getToneStyles(tone);
  return (
    <span
      className="console-medallion"
      style={{ backgroundColor: s.bg, color: s.fg, borderColor: s.bd }}
      aria-hidden="true"
    >
      <Icon size={size} />
    </span>
  );
}

function SeverityDot({ tone = "blue" }) {
  const s = getToneStyles(tone);
  return (
    <span
      className="inline-block h-[6px] w-[6px] shrink-0 rounded-full"
      style={{ backgroundColor: s.dot }}
      aria-hidden="true"
    />
  );
}

function RevenueHeroSpline({ series = [], isDark, onHoverDay }) {
  const ref = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(series);
  const onHoverDayRef = useRef(onHoverDay);

  useEffect(() => {
    seriesRef.current = series;
  }, [series]);

  useEffect(() => {
    onHoverDayRef.current = onHoverDay;
  }, [onHoverDay]);

  const option = useMemo(() => {
    if (!series.length) return null;
    const labels = series.map((d) => d.label);
    const values = series.map((d) => Number(d.netRevenue) || 0);
    let peakIdx = 0;
    for (let i = 1; i < values.length; i++) {
      if (values[i] > values[peakIdx]) peakIdx = i;
    }
    const peakVal = values[peakIdx] || 0;

    const lineColor = isDark ? "#2ea0ff" : "#1390f1";
    const fillTop = isDark ? "rgba(46,160,255,0.22)" : "rgba(19,144,241,0.16)";
    const fillBottom = isDark ? "rgba(46,160,255,0.0)" : "rgba(19,144,241,0.0)";
    const gridColor = isDark ? "rgba(255,255,255,0.06)" : "rgba(9,9,11,0.055)";
    const axisMuted = isDark ? "#a1a1aa" : "#71717a";
    const tooltipBg = isDark ? "#121214" : "#ffffff";
    const tooltipBd = isDark ? "rgba(255,255,255,0.14)" : "rgba(9,9,11,0.10)";
    const tooltipText = isDark ? "#ffffff" : "#09090b";
    const dotBorder = isDark ? "#121214" : "#ffffff";

    return {
      animationDuration: 420,
      animationEasing: "cubicOut",
      grid: { left: 4, right: 12, top: 24, bottom: 22, containLabel: true },
      tooltip: {
        trigger: "axis",
        backgroundColor: tooltipBg,
        borderColor: tooltipBd,
        borderWidth: 1,
        padding: [8, 12],
        textStyle: {
          color: tooltipText,
          fontSize: 12,
          fontFamily: "Inter, system-ui, sans-serif",
        },
        extraCssText: isDark
          ? "border-radius: 12px; box-shadow: 0 14px 36px rgba(0,0,0,0.62);"
          : "border-radius: 12px; box-shadow: 0 12px 28px rgba(9,9,11,0.12);",
        axisPointer: {
          type: "line",
          lineStyle: {
            color: isDark ? "rgba(46,160,255,0.45)" : "rgba(19,144,241,0.38)",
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
          symbolSize: 8,
          data: values,
          lineStyle: {
            width: 2.75,
            color: lineColor,
            ...(isDark ? { shadowColor: "rgba(46,160,255,0.34)", shadowBlur: 14 } : {}),
          },
          itemStyle: {
            color: lineColor,
            borderColor: dotBorder,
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
                    distance: 7,
                    formatter: () => `Peak ${inr(peakVal)}`,
                    fontSize: 10.5,
                    fontWeight: 600,
                    fontFamily: "Inter, system-ui, sans-serif",
                    color: isDark ? "#60b8ff" : "#0b6cb8",
                  },
                  itemStyle: {
                    color: lineColor,
                    borderColor: dotBorder,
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

    const handleAxisPointer = (event) => {
      const idx =
        typeof event?.axesInfo?.[0]?.value === "number"
          ? event.axesInfo[0].value
          : typeof event?.dataIndex === "number"
            ? event.dataIndex
            : -1;
      const pt = idx >= 0 ? seriesRef.current[idx] || null : null;
      onHoverDayRef.current?.(pt);
    };
    const handleGlobalOut = () => {
      onHoverDayRef.current?.(null);
    };

    chart.off("updateAxisPointer");
    chart.off("globalout");
    chart.on("updateAxisPointer", handleAxisPointer);
    chart.on("globalout", handleGlobalOut);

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
      <div className="flex h-[230px] items-center justify-center rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 text-[12.5px] text-[var(--text-muted)]">
        No daily revenue points recorded in this period.
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="h-[230px] w-full"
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
    const w = 88;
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
    <svg width="88" height="24" viewBox="0 0 88 24" className="shrink-0 overflow-visible" aria-hidden="true">
      <path d={pathData} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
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
      const s = getToneStyles(tone);
      const ExcIcon = exc.severity === "critical" ? FiAlertTriangle : FiAlertCircle;
      return (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <IconMedallion tone={tone} icon={ExcIcon} size={14} />
            <div>
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                Priority Triage
              </p>
              <span
                className="inline-flex items-center gap-1 text-[11px] font-semibold capitalize"
                style={{ color: s.fg }}
              >
                <SeverityDot tone={tone} />
                {exc.severity} priority
              </span>
            </div>
          </div>

          <div>
            <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
              {exc.title}
            </h3>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              {exc.detail}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3">
              <p className="text-[10.5px] text-[var(--text-muted)]">Severity</p>
              <p className="mt-1 text-[13px] font-semibold capitalize text-[var(--text-primary)]">{exc.severity}</p>
            </div>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3">
              <p className="text-[10.5px] text-[var(--text-muted)]">Window</p>
              <p className="tabular mt-1 text-[13px] font-semibold text-[var(--text-primary)]">{meta.spanDays}d IST</p>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-3">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              Recommended action
            </p>
            <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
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

          <button
            type="button"
            onClick={() => onNavigateTarget(exc.target)}
            className="console-btn-primary w-full justify-between"
          >
            <span>{exc.actionLabel}</span>
            <FiArrowRight size={14} />
          </button>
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
            <div className="flex items-center gap-2.5">
              <IconMedallion tone="amber" icon={FiMapPin} size={14} />
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
                Retail Outlet · Pre-launch
              </span>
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

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              Under works · Launches 15 January 2027 · Bhugaon area pickups/deliveries are fulfilled by Kothrud HQ.
            </div>

            <button
              type="button"
              onClick={() => setActiveStoreId("kothrud-dark-store")}
              className="console-btn-primary w-full justify-between"
            >
              <span>Switch to Kothrud HQ</span>
              <FiArrowRight size={14} />
            </button>
          </div>
        );
      }
      const isScoped = activeStoreId === st.id;
      const revShare = kpis.netRevenue > 0 ? Math.round((st.revenue / kpis.netRevenue) * 100) : 0;
      return (
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <IconMedallion tone="blue" icon={FiMapPin} size={14} />
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
              {isDarkStore ? "Dark Store HQ" : "Retail Outlet"}
            </span>
          </div>

          <div>
            <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
              {st.name}
            </h3>
            <p className="tabular mt-1 text-[11.5px] text-[var(--text-muted)]">
              {meta.start} to {meta.end} (IST)
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
            <p className="text-[10.5px] font-medium text-[var(--text-muted)]">Net revenue</p>
            <p className="tabular font-display mt-1 text-[28px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              {inr(st.revenue)}
            </p>
            <p className="tabular mt-1.5 text-[11.5px] text-[var(--text-secondary)]">
              {revShare}% of total · {st.revPerKg ? `${inr(st.revPerKg)}/kg` : "No weight logged"}
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[
              ["Placed", st.placed],
              ["Open", st.open],
              ["Paid", st.delivered > 0 ? `${st.paidSharePct.toFixed(0)}%` : "0%"],
            ].map(([lbl, val]) => (
              <div
                key={lbl}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5"
              >
                <p className="text-[10px] text-[var(--text-muted)]">{lbl}</p>
                <p className="tabular mt-0.5 text-[13.5px] font-semibold text-[var(--text-primary)]">{val}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2 pt-0.5">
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
          <div className="flex items-center gap-2.5">
            <IconMedallion tone="blue" icon={FiLayers} size={14} />
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
              Channel Yield
            </span>
          </div>

          <div>
            <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
              {ch.channel}
            </h3>
            <p className="tabular mt-1 text-[11.5px] text-[var(--text-muted)]">
              {ch.sharePct}% of period net revenue
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
            <p className="tabular font-display text-[28px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              {inr(ch.netRevenue)}
            </p>
            <p className="tabular mt-1.5 text-[11.5px] text-[var(--text-secondary)]">
              {ch.revPerKg ? `${inr(ch.revPerKg)}/kg` : "No weight"} · {ch.weightKg.toFixed(1)} kg delivered
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {[
              ["Placed", ch.placed],
              ["Delivered", ch.delivered],
              ["Cancelled", ch.cancelled],
            ].map(([lbl, val]) => (
              <div
                key={lbl}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5"
              >
                <p className="text-[10px] text-[var(--text-muted)]">{lbl}</p>
                <p className="tabular mt-0.5 text-[13.5px] font-semibold text-[var(--text-primary)]">{val}</p>
              </div>
            ))}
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
      icon: FiActivity,
      tone: "blue",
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
      icon: FiShoppingBag,
      tone: "blue",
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
      icon: FiCreditCard,
      tone: kpis.unpaidDeliveredCount > 0 ? "amber" : "emerald",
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
      icon: FiClock,
      tone: kpis.ordersOverdue > 0 ? "rose" : "emerald",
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
      icon: FiMessageSquare,
      tone: data.cx.openIssuesAllTime > 0 ? "amber" : "emerald",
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
      <div className="flex items-center gap-2.5">
        <IconMedallion tone={spec.tone} icon={spec.icon || FiCheckCircle} size={14} />
        <span className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--text-muted)]">
          {spec.eyebrow}
        </span>
      </div>

      <div>
        <h3 className="font-display text-[17px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)]">
          {spec.title}
        </h3>
        <div className="mt-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
          <p className="tabular font-display text-[30px] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
            {spec.value}
          </p>
          <p className="tabular mt-1.5 text-[11.5px] text-[var(--text-secondary)]">{spec.sub}</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2">
        {spec.stats.map(([lbl, val]) => (
          <div
            key={lbl}
            className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5"
          >
            <p className="text-[10px] text-[var(--text-muted)]">{lbl}</p>
            <p className="tabular mt-0.5 text-[13px] font-semibold text-[var(--text-primary)]">{val}</p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/70 p-3">
        <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
          Action note
        </p>
        <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">{spec.summary}</p>
      </div>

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
 * Revolut × Resona × Linear Sculpted Bento Executive Overview.
 * Pure neutral pitch-black dark mode (#000000 canvas, #121214 carbon bento),
 * spring period pills, interactive chart-scrubbing hero figure, formula eyes,
 * tinted icon medallions, facility & 7-channel cards, triage stream, and docked inspector.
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
  const [hoveredDay, setHoveredDay] = useState(null);

  const handleHoverDay = useCallback((pt) => {
    setHoveredDay((prev) => {
      if (!prev && !pt) return prev;
      if (prev && pt && prev.day === pt.day && prev.netRevenue === pt.netRevenue) return prev;
      return pt;
    });
  }, []);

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
    setHoveredDay(null);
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

  const inspectorKey = `${effectiveSelection.kind}-${effectiveSelection.id}`;

  const selectItem = (next) => {
    setSelected(next);
    if (typeof window !== "undefined" && window.innerWidth < 1280) {
      setMobileInspectorOpen(true);
    }
  };

  const isSelected = (kind, id) =>
    effectiveSelection?.kind === kind && effectiveSelection?.id === id;

  const placedSparkValues = useMemo(() => dailySeries.map((d) => d.placed), [dailySeries]);

  const paidDeliveredCount = Math.max(0, kpis.ordersDelivered - kpis.unpaidDeliveredCount);
  const unpaidPct = kpis.ordersDelivered > 0 ? Math.round((kpis.unpaidDeliveredCount / kpis.ordersDelivered) * 100) : 0;
  const paidPct = kpis.ordersDelivered > 0 ? 100 - unpaidPct : 0;
  const overdueLoadPct = Math.min(100, Math.round((kpis.ordersOverdue / Math.max(kpis.ordersOpen, 1)) * 100));

  const deltaPositive =
    kpis.prevPeriodDeltaPct !== null && Number.isFinite(kpis.prevPeriodDeltaPct) && kpis.prevPeriodDeltaPct >= 0;

  return (
    <div className="min-w-0 console-font bg-[var(--bg-canvas)] p-4 lg:p-5 space-y-4">
      {/* ── ROW 1: Sculpted Hero Revenue Spline + 2×2 Sculpted Metric Bento Grid ── */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left 7 Cols: Hero Revenue Bento */}
        <div className="console-bento console-hero-aura flex min-w-0 flex-col overflow-hidden p-5 lg:col-span-7 lg:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                Net revenue
              </span>
              <MetricFormulaEye
                title="Net revenue"
                formula="Gross revenue − Discounts = Net revenue"
                calculation={`${inr(kpis.grossRevenue)} − ${inr(kpis.discounts)} = ${inr(kpis.netRevenue)}${
                  kpis.prevNetRevenue > 0 ? ` · Prior: ${inr(kpis.prevNetRevenue)}` : ""
                }`}
                source="IST window · non-test delivered orders"
                note="Test orders and test riders are excluded; reconciles with 6-tab Analytics."
              />
              <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                {meta.start} to {meta.end}
              </span>
            </div>

            {/* Spring-animated Period Switcher */}
            <div
              className="inline-flex items-center gap-0.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-1"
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
                    className={`relative rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="overview-period-pill"
                        transition={{ type: "spring", stiffness: 520, damping: 38, mass: 0.7 }}
                        className="absolute inset-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                        style={{ boxShadow: "var(--shadow-xs)" }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="relative z-10">{p.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-x-3.5 gap-y-2">
            <button
              type="button"
              onClick={() => selectItem({ kind: "metric", id: "revenue" })}
              className="text-left focus:outline-none"
              title="Inspect revenue breakdown"
            >
              <div className="tabular font-display text-[clamp(42px,4.6vw,54px)] font-bold leading-none tracking-[-0.04em] text-[var(--text-primary)]">
                {hoveredDay ? (
                  <span>{inr(hoveredDay.netRevenue)}</span>
                ) : (
                  <RollingNumber value={kpis.netRevenue} prefix="₹" formatINR />
                )}
              </div>
            </button>

            {hoveredDay ? (
              <span
                className="tabular inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold"
                style={{
                  borderColor: "var(--accent-border)",
                  backgroundColor: "var(--accent-soft)",
                  color: "var(--accent-ink)",
                }}
              >
                <span>{hoveredDay.day}</span>
                <span className="opacity-55">·</span>
                <span>{hoveredDay.delivered} delivered</span>
              </span>
            ) : (
              kpis.prevPeriodDeltaPct !== null &&
              Number.isFinite(kpis.prevPeriodDeltaPct) && (
                <span
                  className="tabular inline-flex items-center rounded-full border px-2.5 py-1 text-[11.5px] font-semibold"
                  style={
                    deltaPositive
                      ? {
                          borderColor: "var(--sem-emerald-bd)",
                          backgroundColor: "var(--sem-emerald-bg)",
                          color: "var(--sem-emerald-fg)",
                        }
                      : {
                          borderColor: "var(--sem-rose-bd)",
                          backgroundColor: "var(--sem-rose-bg)",
                          color: "var(--sem-rose-fg)",
                        }
                  }
                >
                  {deltaPositive ? "+" : ""}
                  {kpis.prevPeriodDeltaPct.toFixed(1)}% vs prior
                </span>
              )
            )}
          </div>

          {/* Inline yield pills */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
              <span className="tabular font-semibold text-[var(--text-primary)]">{inr(kpis.revPerKg)}/kg</span>
              <span>yield</span>
              <MetricFormulaEye
                title="Revenue per kg"
                formula="Net revenue ÷ Delivered weight (kg)"
                calculation={`${inr(kpis.netRevenue)} ÷ ${kpis.deliveredWeightKg.toFixed(1)} kg = ${inr(kpis.revPerKg)}/kg`}
                source="IST window · non-test delivered orders"
                note="Uses summed billed/actual kg across delivered orders in scope."
              />
            </span>
            <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
              {kpis.deliveredWeightKg.toFixed(1)} kg delivered
            </span>
            <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
              {kpis.deliveryRatePct}% completion
            </span>
            <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)]">
              {kpis.paidSharePct}% paid
            </span>
          </div>

          <div className="mt-4 flex-1">
            <RevenueHeroSpline
              series={dailySeries}
              isDark={isDark}
              onHoverDay={handleHoverDay}
            />
          </div>
        </div>

        {/* Right 5 Cols: 2×2 Sculpted Metric Bento Grid */}
        <div className="grid grid-cols-2 gap-3.5 lg:col-span-5">
          {/* Card 1: Orders Placed */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => selectItem({ kind: "metric", id: "orders" })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                selectItem({ kind: "metric", id: "orders" });
              }
            }}
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left lg:p-5 ${
              isSelected("metric", "orders")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <IconMedallion tone="blue" icon={FiShoppingBag} size={14} />
                <span className="truncate text-[12px] font-semibold text-[var(--text-secondary)]">
                  Orders placed
                </span>
              </div>
              <MetricFormulaEye
                title="Orders placed"
                formula="Placed = Delivered + Open + Cancelled"
                calculation={`${kpis.ordersPlaced.toLocaleString("en-IN")} placed · ${kpis.ordersDelivered} delivered (${kpis.deliveryRatePct}%) · ${kpis.ordersOpen} open · ${kpis.ordersCancelled} cancelled`}
                source="IST created date · non-test orders"
                note={
                  kpis.ordersDeltaPct !== null
                    ? `Period delta: ${kpis.ordersDeltaPct >= 0 ? "+" : ""}${kpis.ordersDeltaPct.toFixed(1)}% vs prior window (${kpis.prevOrdersPlaced}).`
                    : "All-time window has no prior comparison."
                }
              />
            </div>

            <div className="mt-5 font-display text-[clamp(28px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              <RollingNumber value={kpis.ordersPlaced} formatINR />
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="hidden sm:block">
                <MiniSparkline values={placedSparkValues} color={isDark ? "#2ea0ff" : "#1390f1"} />
              </div>
              <span
                className="tabular inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                style={{
                  borderColor: "var(--accent-border)",
                  backgroundColor: "var(--accent-soft)",
                  color: "var(--accent-ink)",
                }}
              >
                {kpis.deliveryRatePct}% deliv
              </span>
            </div>
          </div>

          {/* Card 2: Unpaid Delivered */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => selectItem({ kind: "metric", id: "unpaid" })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                selectItem({ kind: "metric", id: "unpaid" });
              }
            }}
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left lg:p-5 ${
              isSelected("metric", "unpaid")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <IconMedallion
                  tone={kpis.unpaidDeliveredCount > 0 ? "amber" : "emerald"}
                  icon={FiCreditCard}
                  size={14}
                />
                <span className="truncate text-[12px] font-semibold text-[var(--text-secondary)]">
                  Unpaid delivered
                </span>
              </div>
              <MetricFormulaEye
                title="Unpaid delivered"
                formula="Σ net amount of delivered orders where paid = false"
                calculation={`${kpis.unpaidDeliveredCount} unpaid (${inr(kpis.unpaidDeliveredAmount)}) vs ${paidDeliveredCount} paid of ${kpis.ordersDelivered} delivered (${kpis.paidSharePct}% paid)`}
                source="IST window · non-test delivered orders"
                note="Prioritize UPI confirmation before closing out handovers."
              />
            </div>

            <div className="mt-5 font-display text-[clamp(28px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              <RollingNumber value={kpis.unpaidDeliveredAmount} prefix="₹" formatINR />
            </div>

            <div className="mt-4 space-y-1.5">
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                <div
                  className="h-full transition-all duration-300"
                  style={{ width: `${paidPct}%`, backgroundColor: "#10b981" }}
                />
                <div
                  className="h-full transition-all duration-300"
                  style={{ width: `${unpaidPct}%`, backgroundColor: "#f59e0b" }}
                />
              </div>
              <p className="tabular flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>{kpis.paidSharePct}% paid</span>
                <span>{kpis.unpaidDeliveredCount} unpaid</span>
              </p>
            </div>
          </div>

          {/* Card 3: Overdue & In-flight */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => selectItem({ kind: "metric", id: "overdue" })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                selectItem({ kind: "metric", id: "overdue" });
              }
            }}
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left lg:p-5 ${
              isSelected("metric", "overdue")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <IconMedallion
                  tone={kpis.ordersOverdue > 0 ? "rose" : "emerald"}
                  icon={FiClock}
                  size={14}
                />
                <span className="truncate text-[12px] font-semibold text-[var(--text-secondary)]">
                  Overdue &amp; in-flight
                </span>
              </div>
              <MetricFormulaEye
                title="Overdue load"
                formula="Overdue ÷ max(Open, 1) × 100"
                calculation={`${kpis.ordersOverdue} overdue ÷ max(${kpis.ordersOpen}, 1) = ${overdueLoadPct}% of open orders`}
                source="Active non-test orders past promised drop date"
                note="Orders stay open until marked delivered or cancelled."
              />
            </div>

            <div className="mt-5 font-display text-[clamp(28px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              <RollingNumber value={kpis.ordersOverdue} formatINR />
            </div>

            <div className="mt-4 space-y-1.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${overdueLoadPct}%`,
                    backgroundColor: kpis.ordersOverdue > 0 ? "#f43f5e" : "#10b981",
                  }}
                />
              </div>
              <p className="tabular flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>{kpis.ordersOpen} open</span>
                <span>{overdueLoadPct}% overdue</span>
              </p>
            </div>
          </div>

          {/* Card 4: Open Issues */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => selectItem({ kind: "metric", id: "issues" })}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                selectItem({ kind: "metric", id: "issues" });
              }
            }}
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left lg:p-5 ${
              isSelected("metric", "issues")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <IconMedallion
                  tone={cx.openIssuesAllTime > 0 ? "amber" : "emerald"}
                  icon={FiMessageSquare}
                  size={14}
                />
                <span className="truncate text-[12px] font-semibold text-[var(--text-secondary)]">
                  Open issues
                </span>
              </div>
              <MetricFormulaEye
                title="Open customer issues"
                formula="Count of unresolved complaints across all dates"
                calculation={`${cx.openIssuesAllTime} open now · ${cx.totalIssues} logged in period · ${cx.rewashCount} rewash flags`}
                source="Issue Tracker live queue (non-test orders)"
                note="Open count spans all dates so unresolved tickets never drop off."
              />
            </div>

            <div className="mt-5 font-display text-[clamp(28px,2.5vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
              <RollingNumber value={cx.openIssuesAllTime} formatINR />
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                {cx.totalIssues} in period
              </span>
              <span
                className="tabular rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                style={
                  cx.rewashCount > 0
                    ? {
                        borderColor: "var(--sem-amber-bd)",
                        backgroundColor: "var(--sem-amber-bg)",
                        color: "var(--sem-amber-fg)",
                      }
                    : {
                        borderColor: "var(--border-hairline)",
                        backgroundColor: "var(--bg-surface-2)",
                        color: "var(--text-muted)",
                      }
                }
              >
                {cx.rewashCount} rewash
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ── ROW 2: Sculpted 3-Column Bento Workspace ── */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Col 1: Facility Pulse + 7-Channel Yield */}
        <div className="min-w-0 space-y-4 lg:col-span-6 xl:col-span-5">
          {/* Facility Pulse Card */}
          <div className="console-bento overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
              <div className="flex items-center gap-2.5">
                <IconMedallion tone="blue" icon={FiMapPin} size={14} />
                <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Facility pulse
                </h2>
              </div>
              <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                {stores.length} sites
              </span>
            </div>

            <div className="divide-y divide-[var(--border-hairline)]">
              {stores.map((st) => {
                const isDarkStore = st.type === "dark_store";
                const comingSoon = Boolean(st.isComingSoon || st.status === "coming_soon");
                const rowSelected = isSelected("store", st.id);
                const paidWidth = st.delivered > 0 ? Math.max(0, Math.min(100, Math.round(st.paidSharePct))) : 0;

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
                    className={`cursor-pointer px-4 py-3.5 transition-colors lg:px-5 ${
                      rowSelected
                        ? "bg-[var(--accent-soft)]/55 shadow-[inset_3px_0_0_var(--accent)]"
                        : "hover:bg-[var(--bg-surface-hover)]"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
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
                              className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-ink)] transition-opacity hover:opacity-85"
                            >
                              {isDarkStore ? "Floor" : "Counter"}
                              <FiArrowUpRight size={10} />
                            </a>
                          )}
                        </div>

                        {comingSoon ? (
                          <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">
                            Under works · Served by Kothrud HQ
                          </p>
                        ) : (
                          <div className="mt-2 space-y-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                                <span className="tabular font-semibold text-[var(--text-primary)]">
                                  {st.revPerKg ? `${inr(st.revPerKg)}/kg` : "0/kg"}
                                </span>
                                <MetricFormulaEye
                                  title={`${st.shortName || st.name} Rev/kg`}
                                  formula="Store net revenue ÷ Store delivered kg"
                                  calculation={`${inr(st.revenue)} ÷ ${Number(st.weightKg || 0).toFixed(1)} kg = ${
                                    st.revPerKg ? `${inr(st.revPerKg)}/kg` : "0/kg"
                                  }`}
                                  source="Facility-scoped delivered orders"
                                />
                              </span>
                              <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                                {st.open} open
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{
                                    width: `${paidWidth}%`,
                                    background: "linear-gradient(90deg, #10b981, #34d399)",
                                  }}
                                />
                              </div>
                              <span className="tabular text-[10.5px] font-medium text-[var(--text-muted)]">
                                {st.delivered > 0 ? `${st.paidSharePct.toFixed(0)}% paid` : "0% paid"}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="shrink-0 text-right">
                        {comingSoon ? (
                          <span className="text-[12px] font-medium text-[var(--text-muted)]">
                            Under works
                          </span>
                        ) : (
                          <>
                            <p className="tabular text-[14.5px] font-bold text-[var(--text-primary)]">
                              {inr(st.revenue)}
                            </p>
                            <p className="tabular mt-0.5 text-[11px] text-[var(--text-muted)]">
                              {st.placed} placed
                            </p>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* 7-Channel Yield Card */}
          <div className="console-bento overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
              <div className="flex items-center gap-2.5">
                <IconMedallion tone="blue" icon={FiLayers} size={14} />
                <div className="flex items-center gap-1.5">
                  <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                    7-channel yield
                  </h2>
                  <MetricFormulaEye
                    title="7-channel yield share"
                    formula="Channel net revenue ÷ Total net revenue × 100"
                    calculation={
                      visibleChannels[0]
                        ? `Top: ${visibleChannels[0].channel} (${inr(visibleChannels[0].netRevenue)} ÷ ${inr(kpis.netRevenue)} = ${visibleChannels[0].sharePct}%)`
                        : `Total net revenue: ${inr(kpis.netRevenue)}`
                    }
                    source="IST window · non-test delivered orders"
                    note="Zero-activity pre-launch outlet rows are hidden automatically."
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigate("/admin/analytics")}
                className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[var(--accent-ink)] hover:underline"
              >
                Full analytics
                <FiArrowRight size={11} />
              </button>
            </div>

            <div className="divide-y divide-[var(--border-hairline)]">
              {visibleChannels.map((ch) => {
                const pctBar = Math.max(
                  ch.netRevenue > 0 ? 4 : 0,
                  Math.round((ch.netRevenue / maxChannelRev) * 100)
                );
                const rowSelected = isSelected("channel", ch.channel);
                return (
                  <button
                    key={ch.channel}
                    type="button"
                    onClick={() => selectItem({ kind: "channel", id: ch.channel })}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors lg:px-5 ${
                      rowSelected
                        ? "bg-[var(--accent-soft)]/55 shadow-[inset_3px_0_0_var(--accent)]"
                        : "hover:bg-[var(--bg-surface-hover)]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                          {ch.channel}
                        </span>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="tabular text-[11px] text-[var(--text-muted)]">
                            {ch.placed} orders
                          </span>
                          <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                            {ch.sharePct}%
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 h-[5px] w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${pctBar}%`,
                            background: "linear-gradient(90deg, #1390f1, #2ea0ff)",
                          }}
                        />
                      </div>
                    </div>
                    <span className="tabular w-[78px] shrink-0 text-right text-[12.5px] font-bold text-[var(--text-primary)]">
                      {inr(ch.netRevenue)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Col 2: Priority Triage Card */}
        <div className="min-w-0 lg:col-span-6 xl:col-span-4">
          <div className="console-bento h-full overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
              <div className="flex items-center gap-2.5">
                <IconMedallion
                  tone={exceptions.some((e) => e.severity === "critical") ? "rose" : "amber"}
                  icon={FiAlertCircle}
                  size={14}
                />
                <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  Priority triage
                </h2>
              </div>
              <span className="tabular rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                {exceptions.length} active
              </span>
            </div>

            {exceptions.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-5 py-16 text-center">
                <IconMedallion tone="emerald" icon={FiCheckCircle} size={15} />
                <p className="mt-3 text-[13px] font-semibold text-[var(--text-primary)]">All clear</p>
                <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                  No active exceptions detected in this period.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {exceptions.map((exc) => {
                  const rowSelected = isSelected("exception", exc.id);
                  const tone =
                    exc.severity === "critical" ? "critical" : exc.severity === "warning" ? "warning" : "blue";
                  const s = getToneStyles(tone);
                  const ExcIcon = exc.severity === "critical" ? FiAlertTriangle : FiAlertCircle;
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
                          ? "bg-[var(--accent-soft)]/60 shadow-[inset_3px_0_0_var(--accent)]"
                          : "hover:bg-[var(--bg-surface-hover)]"
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <IconMedallion tone={tone} icon={ExcIcon} size={13} />
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-semibold text-[var(--text-primary)]">
                            {exc.title}
                          </span>
                          <p className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-muted)]">
                            {exc.detail}
                          </p>
                        </div>
                      </div>
                      <span
                        className="tabular shrink-0 self-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                        style={{
                          borderColor: s.bd,
                          backgroundColor: s.bg,
                          color: s.fg,
                        }}
                      >
                        {metricBadge}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Col 3 (xl+): Docked Live Inspector */}
        <aside aria-label="Live inspector" className="hidden min-w-0 xl:col-span-3 xl:block">
          <div className="console-bento sticky top-16 p-5">
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={inspectorKey}
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.16, ease: [0.22, 0.8, 0.2, 1] }}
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
              </motion.div>
            </AnimatePresence>
          </div>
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
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={`drawer-${inspectorKey}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.22, 0.8, 0.2, 1] }}
            >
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
            </motion.div>
          </AnimatePresence>
        </div>
      </SlideOverDrawer>
    </div>
  );
}
