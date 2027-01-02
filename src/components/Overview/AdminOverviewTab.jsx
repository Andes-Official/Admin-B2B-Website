import { startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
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
import MetricFormulaEye from "../ui/MetricFormulaEye";
import RollingNumber from "../ui/RollingNumber";
import SlideOverDrawer from "../ui/SlideOverDrawer";
import { computeCanonicalAnalytics, dayDiffIst } from "../../utils/canonicalAnalytics";
import { getMonthStartString, getTodayString } from "../../hooks/useAdminDashboardData";

let echartsCoreMod = null;
let echartsCorePromise = null;
function loadEchartsCore() {
  if (echartsCoreMod) return Promise.resolve(echartsCoreMod);
  if (!echartsCorePromise) {
    echartsCorePromise = import("../../utils/echartsCore").then((m) => {
      echartsCoreMod = m.default || m.echarts;
      return echartsCoreMod;
    });
  }
  return echartsCorePromise;
}

function SvgSplinePreview({ series = [], isDark, mode = "combo" }) {
  const { linePath, areaPath, lineColor, fillColor } = useMemo(() => {
    const vals = series.map((d) => (mode === "orders" ? Number(d.placed) || 0 : Number(d.netRevenue) || 0));
    const max = Math.max(...vals, 1);
    const w = 640;
    const h = 180;
    const padX = 12;
    const padTop = 18;
    const padBot = 16;
    const plotW = w - padX * 2;
    const plotH = h - padTop - padBot;
    const pts = vals.map((v, i) => {
      const x = vals.length <= 1 ? w / 2 : padX + (i / (vals.length - 1)) * plotW;
      const y = padTop + plotH - (v / max) * plotH;
      return [x, y];
    });
    const lp = pts
      .map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(" ");
    const ap =
      pts.length > 1
        ? `${lp} L${pts[pts.length - 1][0].toFixed(1)},${(padTop + plotH).toFixed(1)} L${pts[0][0].toFixed(1)},${(padTop + plotH).toFixed(1)} Z`
        : "";
    return {
      linePath: lp,
      areaPath: ap,
      lineColor: isDark ? "#4f9bf2" : "#1390f1",
      fillColor: isDark ? "rgba(79,155,242,0.16)" : "rgba(19,144,241,0.14)",
    };
  }, [series, isDark, mode]);

  return (
    <div className="relative flex h-[240px] w-full items-center justify-center overflow-hidden">
      <svg viewBox="0 0 640 180" preserveAspectRatio="none" className="h-[190px] w-full opacity-85" aria-hidden="true">
        {areaPath && <path d={areaPath} fill={fillColor} />}
        {linePath && <path d={linePath} fill="none" stroke={lineColor} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
      </svg>
    </div>
  );
}

const inr = (n) =>
  `₹${Math.round(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-IN")}`;

function shiftIstDays(dateStr, deltaDays) {
  const ms = Date.parse(`${dateStr}T12:00:00+05:30`);
  if (!Number.isFinite(ms)) return dateStr;
  const shifted = new Date(ms + deltaDays * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(shifted);
}

const IST_SHORT_DATE_FMT = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
});

function fmtDateRange(start, end) {
  const fmt = (d) => {
    const ms = Date.parse(`${d}T12:00:00+05:30`);
    return Number.isFinite(ms) ? IST_SHORT_DATE_FMT.format(new Date(ms)) : String(d || "");
  };
  if (!start) return fmt(end);
  if (!end || start === end) return fmt(start);
  return `${fmt(start)} – ${fmt(end)}`;
}

const PERIOD_PRESETS = [
  { id: "1d", label: "1d" },
  { id: "3d", label: "3d" },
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
      dot: "var(--sem-rose-fg)",
    };
  }
  if (tone === "warning" || tone === "amber") {
    return {
      bg: "var(--sem-amber-bg)",
      fg: "var(--sem-amber-fg)",
      bd: "var(--sem-amber-bd)",
      dot: "var(--sem-amber-fg)",
    };
  }
  if (tone === "emerald") {
    return {
      bg: "var(--sem-emerald-bg)",
      fg: "var(--sem-emerald-fg)",
      bd: "var(--sem-emerald-bd)",
      dot: "var(--sem-emerald-fg)",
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

function RevenueHeroSpline({ series = [], isDark, mode = "combo", isIntraday = false, onHoverDay }) {
  const ref = useRef(null);
  const chartRef = useRef(null);
  const seriesRef = useRef(series);
  const onHoverDayRef = useRef(onHoverDay);
  const [echartsLib, setEchartsLib] = useState(() => echartsCoreMod);

  useEffect(() => {
    if (echartsLib) return undefined;
    let alive = true;
    loadEchartsCore().then((mod) => {
      if (alive && mod) setEchartsLib(() => mod);
    });
    return () => {
      alive = false;
    };
  }, [echartsLib]);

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
    const orderCounts = series.map((d) => Number(d.placed) || 0);
    let peakIdx = 0;
    for (let i = 1; i < values.length; i++) {
      if (values[i] > values[peakIdx]) peakIdx = i;
    }
    const peakVal = values[peakIdx] || 0;
    const avgVal = values.length > 0 ? Math.round(values.reduce((s, v) => s + v, 0) / values.length) : 0;

    let maxOrdersIdx = 0;
    for (let i = 1; i < orderCounts.length; i++) {
      if (orderCounts[i] > orderCounts[maxOrdersIdx]) maxOrdersIdx = i;
    }
    const peakOrders = orderCounts[maxOrdersIdx] || 0;

    const lineColor = isDark ? "#4f9bf2" : "#1390f1";
    const barColor = isDark ? "rgba(79,155,242,0.22)" : "rgba(19,144,241,0.16)";
    const fillTop = isDark ? "rgba(79,155,242,0.22)" : "rgba(19,144,241,0.18)";
    const fillBottom = isDark ? "rgba(79,155,242,0.0)" : "rgba(19,144,241,0.0)";
    const gridColor = isDark ? "rgba(255,255,255,0.055)" : "rgba(9,9,11,0.055)";
    const axisMuted = isDark ? "#9399a6" : "#71717a";
    const tooltipBg = isDark ? "#181a20" : "#ffffff";
    const tooltipBd = isDark ? "rgba(255,255,255,0.12)" : "rgba(9,9,11,0.10)";
    const tooltipText = isDark ? "#e3e6ed" : "#09090b";
    const dotBorder = isDark ? "#181a20" : "#ffffff";
    const pillBg = isDark ? "rgba(24,26,32,0.94)" : "rgba(255,255,255,0.96)";
    const pillBd = isDark ? "rgba(79,155,242,0.4)" : "rgba(19,144,241,0.32)";

    const peakLabelAlign =
      series.length <= 2
        ? "center"
        : peakIdx <= 1
          ? "left"
          : peakIdx >= values.length - 2
            ? "right"
            : "center";
    const ordersPeakAlign =
      series.length <= 2
        ? "center"
        : maxOrdersIdx <= 1
          ? "left"
          : maxOrdersIdx >= orderCounts.length - 2
            ? "right"
            : "center";

    const showOnlyOrders = mode === "orders";
    const showCombo = mode === "combo";
    const showSingleBar = series.length === 1;

    const echartsSeries = [];
    if (showCombo && !showSingleBar) {
      echartsSeries.push({
        name: "Placed orders",
        type: "bar",
        yAxisIndex: 1,
        barMaxWidth: isIntraday ? 10 : 18,
        data: orderCounts,
        itemStyle: {
          color: barColor,
          borderRadius: [4, 4, 0, 0],
        },
        emphasis: {
          itemStyle: { color: isDark ? "rgba(79,155,242,0.38)" : "rgba(19,144,241,0.28)" },
        },
        z: 1,
      });
    }

    if (showOnlyOrders) {
      echartsSeries.push({
        name: "Placed orders",
        type: "bar",
        barMaxWidth: isIntraday ? 14 : 34,
        data: orderCounts,
        itemStyle: {
          color: {
            type: "linear",
            x: 0,
            y: 0,
            x2: 0,
            y2: 1,
            colorStops: [
              { offset: 0, color: isDark ? "#38bdf8" : "#1390f1" },
              { offset: 1, color: isDark ? "rgba(56,189,248,0.35)" : "rgba(19,144,241,0.45)" },
            ],
          },
          borderRadius: [6, 6, 0, 0],
        },
        markPoint:
          peakOrders > 0
            ? {
                symbol: "circle",
                symbolSize: 8,
                label: {
                  show: true,
                  position: "top",
                  distance: 8,
                  align: ordersPeakAlign,
                  formatter: () => `Peak ${peakOrders} orders`,
                  fontSize: 10.5,
                  fontWeight: 600,
                  fontFamily: "Inter, system-ui, sans-serif",
                  color: isDark ? "#7cc4ff" : "#0b6cb8",
                  backgroundColor: pillBg,
                  borderColor: pillBd,
                  borderWidth: 1,
                  borderRadius: 999,
                  padding: [3, 8],
                },
                itemStyle: { color: lineColor, borderColor: dotBorder, borderWidth: 2 },
                data: [{ coord: [maxOrdersIdx, peakOrders] }],
              }
            : undefined,
      });
    } else {
      echartsSeries.push({
        name: "Net revenue",
        type: showSingleBar ? "bar" : "line",
        smooth: showSingleBar ? undefined : 0.38,
        barMaxWidth: showSingleBar ? 54 : undefined,
        showSymbol: series.length <= 7,
        symbol: "circle",
        symbolSize: series.length <= 7 ? 8 : 7,
        data: values,
        z: 3,
        lineStyle: showSingleBar ? undefined : { width: 2.35, color: lineColor },
        itemStyle: showSingleBar
          ? {
              color: {
                type: "linear",
                x: 0,
                y: 0,
                x2: 0,
                y2: 1,
                colorStops: [
                  { offset: 0, color: lineColor },
                  { offset: 1, color: fillTop },
                ],
              },
              borderRadius: [8, 8, 0, 0],
            }
          : {
              color: lineColor,
              borderColor: dotBorder,
              borderWidth: 2,
            },
        areaStyle: showSingleBar
          ? undefined
          : {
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
        markLine:
          !showSingleBar && series.length >= 3 && avgVal > 0
            ? {
                symbol: "none",
                silent: true,
                lineStyle: {
                  color: isDark ? "rgba(255,255,255,0.2)" : "rgba(9,9,11,0.18)",
                  type: "dashed",
                  width: 1,
                },
                label: {
                  show: true,
                  position: "insideEndTop",
                  formatter: () => `Avg ${inr(avgVal)}`,
                  fontSize: 10,
                  fontWeight: 600,
                  color: axisMuted,
                  fontFamily: "Inter, system-ui, sans-serif",
                },
                data: [{ yAxis: avgVal }],
              }
            : undefined,
        markPoint:
          peakVal > 0 && !showSingleBar
            ? {
                symbol: "circle",
                symbolSize: 9,
                label: {
                  show: true,
                  position: "top",
                  distance: 10,
                  align: peakLabelAlign,
                  formatter: () => `Peak ${inr(peakVal)}`,
                  fontSize: 10.5,
                  fontWeight: 600,
                  fontFamily: "Inter, system-ui, sans-serif",
                  color: isDark ? "#7cc4ff" : "#0b6cb8",
                  backgroundColor: pillBg,
                  borderColor: pillBd,
                  borderWidth: 1,
                  borderRadius: 999,
                  padding: [3, 8],
                },
                itemStyle: {
                  color: lineColor,
                  borderColor: dotBorder,
                  borderWidth: 2,
                },
                data: [{ coord: [peakIdx, peakVal] }],
              }
            : undefined,
      });
    }

    const yAxes = showOnlyOrders
      ? {
          type: "value",
          splitNumber: 3,
          minInterval: 1,
          max: (val) => (val.max > 0 ? Math.ceil(val.max * 1.24) : 4),
          axisLine: { show: false },
          axisTick: { show: false },
          axisLabel: { color: axisMuted, fontSize: 11, fontFamily: "Inter, system-ui, sans-serif" },
          splitLine: { lineStyle: { color: gridColor, type: "solid" } },
        }
      : [
          {
            type: "value",
            splitNumber: 3,
            max: (val) => (val.max > 0 ? Math.ceil(val.max * 1.22) : 1000),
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
          {
            type: "value",
            show: showCombo && !showSingleBar,
            minInterval: 1,
            max: (val) => (val.max > 0 ? Math.ceil(val.max * 2.2) : 5),
            axisLine: { show: false },
            axisTick: { show: false },
            axisLabel: { show: false },
            splitLine: { show: false },
          },
        ];

    return {
      animationDuration: 220,
      animationEasing: "cubicOut",
      grid: { left: 8, right: 16, top: 38, bottom: 24, containLabel: true },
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
          type: showOnlyOrders ? "shadow" : "line",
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
        boundaryGap: showSingleBar || showOnlyOrders || showCombo,
        data: labels,
        axisLine: { show: false },
        axisTick: { show: false },
        axisLabel: {
          color: axisMuted,
          fontSize: 11,
          fontFamily: "Inter, system-ui, sans-serif",
          margin: 10,
          interval: isIntraday ? 3 : series.length <= 10 ? 0 : "auto",
        },
      },
      yAxis: yAxes,
      series: echartsSeries,
    };
  }, [series, isDark, mode, isIntraday]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !option || !echartsLib) return undefined;

    let chart = chartRef.current;
    if (!chart || chart.isDisposed() || (typeof chart.getDom === "function" && chart.getDom() !== el)) {
      if (chart && !chart.isDisposed()) chart.dispose();
      chart = echartsLib.init(el, undefined, { renderer: "canvas" });
      chartRef.current = chart;
    }
    chart.setOption(option, { notMerge: true, lazyUpdate: true });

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

    let rafId = null;
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (rafId !== null) return;
            rafId = window.requestAnimationFrame(() => {
              rafId = null;
              if (chartRef.current && !chartRef.current.isDisposed()) chartRef.current.resize();
            });
          })
        : null;
    ro?.observe(el);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [option, echartsLib]);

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
      <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 text-[12.5px] text-[var(--text-muted)]">
        No daily revenue points recorded in this period.
      </div>
    );
  }

  if (!echartsLib) {
    return <SvgSplinePreview series={series} isDark={isDark} mode={mode} />;
  }

  return (
    <div
      ref={ref}
      className="h-[240px] w-full"
      role="img"
      aria-label={isIntraday ? "Hourly intraday net revenue chart" : "Daily net revenue trend chart"}
    />
  );
}

function ChannelRoseChart({ channels = [], isDark, selectedChannel, onSelectChannel }) {
  const ref = useRef(null);
  const chartRef = useRef(null);
  const onSelectRef = useRef(onSelectChannel);
  const [echartsLib, setEchartsLib] = useState(() => echartsCoreMod);
  useEffect(() => { onSelectRef.current = onSelectChannel; }, [onSelectChannel]);
  useEffect(() => {
    if (echartsLib) return undefined;
    let alive = true;
    loadEchartsCore().then((mod) => {
      if (alive && mod) setEchartsLib(() => mod);
    });
    return () => {
      alive = false;
    };
  }, [echartsLib]);

  const option = useMemo(() => {
    const active = channels.filter((c) => Number(c.netRevenue) > 0 || Number(c.placed) > 0);
    if (!active.length) return null;
    const palette = isDark
      ? ["#38bdf8", "#4f9bf2", "#34d399", "#a78bfa", "#fbbf24", "#fb7185", "#94a3b8"]
      : ["#0ea5e9", "#1390f1", "#10b981", "#7c3aed", "#f59e0b", "#e11d48", "#64748b"];
    const surface = isDark ? "#121214" : "#ffffff";
    const textMuted = isDark ? "#9399a6" : "#52525b";
    const tooltipBg = isDark ? "#181a20" : "#ffffff";
    const tooltipBd = isDark ? "rgba(255,255,255,0.12)" : "rgba(9,9,11,0.10)";
    const tooltipText = isDark ? "#e3e6ed" : "#09090b";

    return {
      tooltip: {
        trigger: "item",
        backgroundColor: tooltipBg,
        borderColor: tooltipBd,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12, fontFamily: "Inter, system-ui, sans-serif" },
        formatter: (p) => `<b>${p.name}</b><br/>${inr(p.data.rawRevenue)} · ${p.data.sharePct}% share<br/>${p.data.placed} orders`,
      },
      legend: {
        bottom: 0,
        left: "center",
        itemWidth: 8,
        itemHeight: 8,
        textStyle: { color: textMuted, fontSize: 10.5 },
      },
      series: [
        {
          name: "Channel revenue",
          type: "pie",
          roseType: "area",
          radius: ["22%", "68%"],
          center: ["50%", "42%"],
          itemStyle: { borderRadius: 6, borderColor: surface, borderWidth: 2 },
          label: { show: false },
          data: active.map((c, idx) => ({
            value: Math.max(1, Number(c.netRevenue) || 0),
            rawRevenue: Number(c.netRevenue) || 0,
            name: c.channel,
            placed: c.placed,
            sharePct: c.sharePct,
            itemStyle: {
              color: palette[idx % palette.length],
              opacity: selectedChannel && selectedChannel !== c.channel ? 0.55 : 1,
            },
          })),
        },
      ],
    };
  }, [channels, isDark, selectedChannel]);

  useEffect(() => {
    const el = ref.current;
    if (!el || !option || !echartsLib) return undefined;
    let chart = chartRef.current;
    if (!chart || chart.isDisposed() || (typeof chart.getDom === "function" && chart.getDom() !== el)) {
      if (chart && !chart.isDisposed()) chart.dispose();
      chart = echartsLib.init(el, undefined, { renderer: "canvas" });
      chartRef.current = chart;
    }
    chart.setOption(option, { notMerge: true, lazyUpdate: true });
    chart.off("click");
    chart.on("click", (params) => {
      if (params?.name) onSelectRef.current?.(params.name);
    });
    let rafId = null;
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (chartRef.current && !chartRef.current.isDisposed()) chartRef.current.resize();
      });
    }) : null;
    ro?.observe(el);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [option, echartsLib]);

  useEffect(() => () => {
    if (chartRef.current && !chartRef.current.isDisposed()) {
      chartRef.current.dispose();
      chartRef.current = null;
    }
  }, []);

  if (!option) {
    return (
      <div className="flex h-[240px] items-center justify-center text-[12px] text-[var(--text-muted)]">
        No channel revenue recorded in this window.
      </div>
    );
  }
  return <div ref={ref} className="h-[245px] w-full" role="img" aria-label="Channel revenue rose chart" />;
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
function HeroRevenueDisplay({ kpis, deltaPositive, activeChartSeries, isDark, chartMode, setChartMode, useIntraday, onInspectRevenue, periodKey }) {
  const [hoveredState, setHoveredState] = useState({ key: "", pt: null });
  const hoveredDay = hoveredState.key === periodKey ? hoveredState.pt : null;
  const handleHoverDay = useCallback(
    (pt) => {
      setHoveredState((prev) => {
        const prevPt = prev.key === periodKey ? prev.pt : null;
        if (!prevPt && !pt) return prev;
        if (prevPt && pt && prevPt.day === pt.day && prevPt.netRevenue === pt.netRevenue) return prev;
        return { key: periodKey, pt };
      });
    },
    [periodKey]
  );

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <button
          type="button"
          onClick={onInspectRevenue}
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

      {/* Inline yield pills + chart mode switcher */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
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
          {useIntraday && (
            <span className="tabular rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--accent-ink)]">
              Hourly IST
            </span>
          )}
        </div>

        <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5" role="group" aria-label="Chart series mode">
          {[
            { id: "combo", label: "Combo" },
            { id: "revenue", label: "Revenue" },
            { id: "orders", label: "Orders" },
          ].map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => startTransition(() => setChartMode(m.id))}
              className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                chartMode === m.id
                  ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex-1">
        <RevenueHeroSpline
          series={activeChartSeries}
          isDark={isDark}
          mode={chartMode}
          isIntraday={useIntraday}
          onHoverDay={handleHoverDay}
        />
      </div>
    </>
  );
}

export default function AdminOverviewTab({
  orders = [],
  catalog = [],
  daysInRange,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  onGo,
  cachedSnapshot = null,
  isLiveSynced = true,
  onSnapshotReady,
}) {
  const navigate = useNavigate();
  const { activeStoreId, setActiveStoreId, getManagerPortalUrl } = useStore();
  const { isDark } = useTheme();
  const [periodOverride, setPeriodOverride] = useState(null);
  const prevDatesRef = useRef({ dateFrom, dateTo });
  useEffect(() => {
    if (prevDatesRef.current.dateFrom !== dateFrom || prevDatesRef.current.dateTo !== dateTo) {
      prevDatesRef.current = { dateFrom, dateTo };
      Promise.resolve().then(() => setPeriodOverride(null));
    }
  }, [dateFrom, dateTo]);
  const [selected, setSelected] = useState(null);
  const [mobileInspectorOpen, setMobileInspectorOpen] = useState(false);
  const [chartMode, setChartMode] = useState("combo");
  const [channelView, setChannelView] = useState("bars");

  const activePreset = useMemo(() => {
    if (periodOverride) return periodOverride;
    if (!dateFrom || !dateTo) return "mtd";
    const today = getTodayString();
    const monthStart = getMonthStartString();
    if (dateFrom === monthStart && dateTo === today) return "mtd";
    const span = Math.max(1, dayDiffIst(dateFrom, dateTo) + 1);
    if (span === 1 && dateTo === today) return "1d";
    if (span === 3 && dateTo === today) return "3d";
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
    if (periodOverride === "1d") {
      return { periodDays: 1, customFrom: today, customTo: today };
    }
    if (periodOverride === "3d") {
      return { periodDays: 3, customFrom: shiftIstDays(today, -2), customTo: today };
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

  const data = useMemo(() => {
    if (!isLiveSynced && cachedSnapshot && periodOverride === null) return cachedSnapshot;
    return computeCanonicalAnalytics({
      orders,
      catalog,
      periodDays: analyticsArgs.periodDays,
      customFrom: analyticsArgs.customFrom,
      customTo: analyticsArgs.customTo,
      storeId: activeStoreId || "all",
      excludeTestOrders: true,
      excludeTestRiders: true,
      mode: "overview",
    });
  }, [isLiveSynced, cachedSnapshot, periodOverride, orders, catalog, analyticsArgs, activeStoreId]);

  useEffect(() => {
    if (!isLiveSynced || typeof onSnapshotReady !== "function" || !data?.kpis) return undefined;
    const run = () => onSnapshotReady(data);
    if (typeof window !== "undefined" && typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(run, { timeout: 2000 });
      return () => window.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(run, 0);
    return () => window.clearTimeout(t);
  }, [isLiveSynced, data, onSnapshotReady]);

  const { kpis, stores, channels, exceptions, dailySeries, hourlySeries = [], hourlyMeta = {}, cx, meta } = data;
  const useIntraday = meta.spanDays === 1 && Boolean(hourlyMeta?.hasTimedData);
  const activeChartSeries = useIntraday ? hourlySeries : dailySeries;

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
    startTransition(() => {
      if (presetId === "all") {
        setPeriodOverride("all");
        return;
      }
      setPeriodOverride(presetId);
      if (typeof setDateFrom === "function" && typeof setDateTo === "function") {
        if (presetId === "1d") {
          setDateFrom(today);
          setDateTo(today);
        } else if (presetId === "3d") {
          setDateFrom(shiftIstDays(today, -2));
          setDateTo(today);
        } else if (presetId === "7d") {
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
    });
  };

  const handleNavigateTarget = (target) => {
    const qs = new URLSearchParams();
    if (activePreset === "all") {
      qs.set("days", "all");
    } else if (activePreset === "mtd") {
      qs.set("days", "mtd");
    } else if (activePreset === "1d") {
      qs.set("days", "1");
    } else if (activePreset === "3d") {
      qs.set("days", "3");
    } else if (activePreset === "7d") {
      qs.set("days", "7");
    } else if (activePreset === "30d") {
      qs.set("days", "30");
    } else if (activePreset === "90d") {
      qs.set("days", "90");
    }
    const suffix = (extra = {}) => {
      const p = new URLSearchParams(qs);
      Object.entries(extra).forEach(([k, v]) => p.set(k, v));
      const str = p.toString();
      return str ? `?${str}` : "";
    };
    if (target === "issues") {
      if (typeof onGo === "function") onGo("issues");
      else navigate("/admin", { state: { initialTab: "issues" } });
      return;
    }
    if (target === "ledger-overdue") {
      navigate(`/admin/analytics${suffix({ tab: "ledger", filter: "overdue" })}`);
      return;
    }
    if (target === "ledger-unpaid") {
      navigate(`/admin/analytics${suffix({ tab: "ledger", filter: "unpaid" })}`);
      return;
    }
    if (target === "ledger") {
      navigate(`/admin/analytics${suffix({ tab: "ledger" })}`);
      return;
    }
    if (target === "zones") {
      navigate(`/admin/analytics${suffix({ tab: "riders" })}`);
      return;
    }
    if (target === "leakage") {
      navigate(`/admin/analytics${suffix({ tab: "orders" })}`);
      return;
    }
    navigate(`/admin/analytics${suffix()}`);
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
                {fmtDateRange(meta.start, meta.end)}
              </span>
            </div>

            {/* Spring-animated Period Switcher */}
            <div
              className="inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-1"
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
                    className={`relative shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {active && (
                      <span
                        className="absolute inset-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] transition-all duration-150"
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

          <HeroRevenueDisplay
            periodKey={`${activePreset}|${dateFrom || ""}|${dateTo || ""}`}
            kpis={kpis}
            deltaPositive={deltaPositive}
            activeChartSeries={activeChartSeries}
            isDark={isDark}
            chartMode={chartMode}
            setChartMode={setChartMode}
            useIntraday={useIntraday}
            onInspectRevenue={() => selectItem({ kind: "metric", id: "revenue" })}
          />
        </div>

        {/* Right 5 Cols: 2×2 Sculpted Metric Bento Grid */}
        <div className="grid grid-cols-1 gap-3.5 min-[420px]:grid-cols-2 lg:col-span-5">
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
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left xl:p-5 ${
              isSelected("metric", "orders")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex min-h-[30px] w-full items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <IconMedallion tone="blue" icon={FiShoppingBag} size={14} />
                <span className="text-[11.5px] font-semibold leading-tight text-[var(--text-secondary)] xl:text-[12px]">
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
                className="tabular inline-flex whitespace-nowrap items-center rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                style={{
                  borderColor: "var(--accent-border)",
                  backgroundColor: "var(--accent-soft)",
                  color: "var(--accent-ink)",
                }}
              >
                {kpis.deliveryRatePct}% delivered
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
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left xl:p-5 ${
              isSelected("metric", "unpaid")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex min-h-[30px] w-full items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <IconMedallion
                  tone={kpis.unpaidDeliveredCount > 0 ? "amber" : "emerald"}
                  icon={FiCreditCard}
                  size={14}
                />
                <span className="text-[11.5px] font-semibold leading-tight text-[var(--text-secondary)] xl:text-[12px]">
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
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left xl:p-5 ${
              isSelected("metric", "overdue")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex min-h-[30px] w-full items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <IconMedallion
                  tone={kpis.ordersOverdue > 0 ? "rose" : "emerald"}
                  icon={FiClock}
                  size={14}
                />
                <span className="text-[11.5px] font-semibold leading-tight text-[var(--text-secondary)] xl:text-[12px]">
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
              <p className="tabular flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
                <span>{kpis.ordersOpen} open</span>
                <span>
                  {overdueLoadPct}% overdue
                  {kpis.ordersStuckLegacy > 0 ? ` · ${kpis.ordersStuckLegacy} legacy (>3d)` : ""}
                </span>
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
            className={`console-bento console-bento-interactive flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left xl:p-5 ${
              isSelected("metric", "issues")
                ? "!border-[var(--accent-border)] shadow-[inset_0_0_0_1px_var(--accent-border),var(--shadow-card)]"
                : ""
            }`}
          >
            <div className="flex min-h-[30px] w-full items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <IconMedallion
                  tone={cx.openIssuesAllTime > 0 ? "amber" : "emerald"}
                  icon={FiMessageSquare}
                  size={14}
                />
                <span className="text-[11.5px] font-semibold leading-tight text-[var(--text-secondary)] xl:text-[12px]">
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

      {/* ── ROW 2: Balanced 9-Col Bento Workspace + Sticky 3-Col Live Inspector ── */}
      <section className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
        {/* Left 9 Cols: Balanced Facility Pulse + Priority Triage pair above Channel Yield */}
        <div className="min-w-0 space-y-4 xl:col-span-9">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Facility Pulse Card */}
            <div className="console-bento flex h-full flex-col overflow-hidden">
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
                                    {st.revPerKg ? `${inr(st.revPerKg)}/kg` : "—"}
                                  </span>
                                  <MetricFormulaEye
                                    title={`${st.shortName || st.name} Rev/kg`}
                                    formula="Store net revenue ÷ Store delivered kg"
                                    calculation={`${inr(st.revenue)} ÷ ${Number(st.weightKg || 0).toFixed(1)} kg = ${
                                      st.revPerKg ? `${inr(st.revPerKg)}/kg` : "—"
                                    }`}
                                    source="Facility-scoped revenue orders"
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
                              Launching 15 Jan
                            </span>
                          ) : (
                            <>
                              <p className="tabular text-[14.5px] font-bold text-[var(--text-primary)]">
                                {inr(st.revenue)}
                              </p>
                              <p className="tabular mt-0.5 text-[11px] text-[var(--text-muted)]">
                                {st.placed.toLocaleString("en-IN")} placed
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

            {/* Priority Triage Card */}
            <div className="console-bento flex h-full flex-col overflow-hidden">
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
                <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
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

          {/* 7-Channel Yield Card (Compact 2-Col Matrix) */}
          <div className="console-bento overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
              <div className="flex items-center gap-2.5">
                <IconMedallion tone="blue" icon={FiLayers} size={14} />
                <div className="flex items-center gap-1.5">
                  <h2 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                    Channel yield
                  </h2>
                  <MetricFormulaEye
                    title={`${visibleChannels.length}-channel yield share`}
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
              <div className="flex items-center gap-2">
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5" role="group" aria-label="Channel view mode">
                  {["bars", "chart"].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => startTransition(() => setChannelView(v))}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold capitalize transition-colors ${
                        channelView === v
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {v}
                    </button>
                  ))}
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
            </div>

            {channelView === "chart" ? (
              <div className="px-4 py-3.5 lg:px-5">
                <ChannelRoseChart
                  channels={visibleChannels}
                  isDark={isDark}
                  selectedChannel={effectiveSelection?.kind === "channel" ? effectiveSelection.id : ""}
                  onSelectChannel={(chName) => selectItem({ kind: "channel", id: chName })}
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2">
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
                      className={`flex w-full items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3 text-left transition-colors last:border-b-0 md:odd:border-r md:[&:nth-last-child(2):nth-child(odd)]:border-b-0 lg:px-5 ${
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
                              {ch.placed.toLocaleString("en-IN")} {ch.placed === 1 ? "order" : "orders"}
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
                      <span className="tabular w-[72px] shrink-0 text-right text-[12.5px] font-bold text-[var(--text-primary)]">
                        {inr(ch.netRevenue)}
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
            <div key={inspectorKey} className="animate-fade-in">
              <InspectorBody
                selection={effectiveSelection}
                data={data}
                activeStoreId={activeStoreId}
                setActiveStoreId={setActiveStoreId}
                getManagerPortalUrl={getManagerPortalUrl}
                onNavigateTarget={handleNavigateTarget}
                navigate={navigate}
              />
            </div>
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
          <div key={`drawer-${inspectorKey}`} className="animate-fade-in">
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
        </div>
      </SlideOverDrawer>
    </div>
  );
}
