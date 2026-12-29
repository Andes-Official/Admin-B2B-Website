import { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";

function readIsDark() {
  if (typeof document === "undefined") return false;
  const root = document.documentElement;
  return root.classList.contains("dark") || root.getAttribute("data-theme") === "dark";
}

function mergeAxisDefaults(axis, themeColors) {
  if (!axis) return axis;
  const applyOne = (ax) => {
    if (!ax || typeof ax !== "object") return ax;
    return {
      ...ax,
      axisLine: {
        ...(ax.axisLine || {}),
        lineStyle: { color: themeColors.border, ...(ax.axisLine?.lineStyle || {}) },
      },
      axisTick: { show: false, ...(ax.axisTick || {}) },
      axisLabel: {
        color: themeColors.muted,
        fontFamily: "Inter, system-ui, sans-serif",
        fontSize: 11,
        ...(ax.axisLabel || {}),
      },
      splitLine: {
        ...(ax.splitLine || {}),
        lineStyle: {
          color: themeColors.gridLine,
          type: "dashed",
          ...(ax.splitLine?.lineStyle || {}),
        },
      },
    };
  };
  return Array.isArray(axis) ? axis.map(applyOne) : applyOne(axis);
}

function applyThemeToOption(option, isDark) {
  if (!option || typeof option !== "object") return null;
  const themeColors = isDark
    ? {
        text: "#e3e6ed",
        muted: "#9399a6",
        border: "rgba(255,255,255,0.08)",
        gridLine: "rgba(255,255,255,0.055)",
        tooltipBg: "#181a20",
        tooltipBorder: "rgba(255,255,255,0.12)",
        tooltipText: "#e3e6ed",
      }
    : {
        text: "#09090b",
        muted: "#71717a",
        border: "rgba(9,9,11,0.10)",
        gridLine: "rgba(9,9,11,0.05)",
        tooltipBg: "#ffffff",
        tooltipBorder: "rgba(9,9,11,0.10)",
        tooltipText: "#09090b",
      };

  const merged = {
    ...option,
    backgroundColor: "transparent",
    textStyle: {
      fontFamily: "Inter, Plus Jakarta Sans, system-ui, sans-serif",
      ...(option.textStyle || {}),
      color: option.textStyle?.color || themeColors.text,
    },
    tooltip: {
      ...(option.tooltip || {}),
      backgroundColor: option.tooltip?.backgroundColor || themeColors.tooltipBg,
      borderColor: option.tooltip?.borderColor || themeColors.tooltipBorder,
      borderWidth: option.tooltip?.borderWidth ?? 1,
      textStyle: {
        fontSize: 12,
        fontFamily: "Inter, system-ui, sans-serif",
        ...(option.tooltip?.textStyle || {}),
        color: option.tooltip?.textStyle?.color || themeColors.tooltipText,
      },
      extraCssText:
        option.tooltip?.extraCssText ||
        (isDark
          ? "border-radius: 10px; box-shadow: 0 12px 32px rgba(0,0,0,0.45);"
          : "border-radius: 10px; box-shadow: 0 10px 28px rgba(15,23,42,0.12);"),
    },
    legend: option.legend
      ? {
          ...(option.legend || {}),
          textStyle: {
            fontSize: 11.5,
            fontFamily: "Inter, system-ui, sans-serif",
            ...(option.legend?.textStyle || {}),
            color: option.legend?.textStyle?.color || themeColors.muted,
          },
        }
      : undefined,
    grid: option.grid
      ? option.grid
      : option.xAxis || option.yAxis
        ? { left: 10, right: 14, top: 24, bottom: 8, containLabel: true }
        : undefined,
  };

  if (option.xAxis) merged.xAxis = mergeAxisDefaults(option.xAxis, themeColors);
  if (option.yAxis) merged.yAxis = mergeAxisDefaults(option.yAxis, themeColors);

  return merged;
}

export default function EChartCard({
  title,
  subtitle,
  question,
  takeaway,
  option,
  height = 280,
  loading = false,
  empty = false,
  emptyText = "No data for this period",
  actions = null,
  ariaLabel,
  className = "",
  onChartClick = null,
}) {
  const containerRef = useRef(null);
  const chartRef = useRef(null);
  const onChartClickRef = useRef(onChartClick);
  useEffect(() => {
    onChartClickRef.current = onChartClick;
  }, [onChartClick]);
  const [isDark, setIsDark] = useState(() => readIsDark());

  // Observe html.dark / data-theme mutations so ECharts adapts instantly
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return undefined;
    const observer = new MutationObserver(() => {
      setIsDark(readIsDark());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class", "data-theme"],
    });
    return () => observer.disconnect();
  }, []);

  const themedOption = useMemo(() => applyThemeToOption(option, isDark), [option, isDark]);

  // Mount & dispose ECharts cleanly
  useEffect(() => {
    const el = containerRef.current;
    if (!el || loading || empty || !themedOption) {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
        chartRef.current = null;
      }
      return undefined;
    }

    let chart = chartRef.current;
    if (!chart || chart.isDisposed() || (typeof chart.getDom === "function" && chart.getDom() !== el)) {
      if (chart && !chart.isDisposed()) chart.dispose();
      chart = echarts.init(el, undefined, { renderer: "canvas" });
      chartRef.current = chart;
    }

    chart.setOption(themedOption, { notMerge: true, lazyUpdate: false });
    if (typeof chart.off === "function") chart.off("click");
    if (typeof chart.on === "function") {
      chart.on("click", (params) => {
        onChartClickRef.current?.(params);
      });
    }
    return undefined;
  }, [themedOption, loading, empty]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || loading || empty || typeof ResizeObserver === "undefined") return undefined;
    const ro = new ResizeObserver(() => {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.resize();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading, empty]);

  // Always dispose on unmount or when switching to empty/loading
  useEffect(() => {
    if (loading || empty) {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
        chartRef.current = null;
      }
    }
  }, [loading, empty]);

  useEffect(() => {
    return () => {
      if (chartRef.current && !chartRef.current.isDisposed()) {
        chartRef.current.dispose();
        chartRef.current = null;
      }
    };
  }, []);

  const hasHeader = title || subtitle || question || actions;

  return (
    <section
      className={`console-card flex flex-col p-4 sm:p-5 ${className}`}
      aria-label={ariaLabel || (typeof title === "string" ? title : "Chart")}
    >
      {hasHeader && (
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            {question && (
              <p className="mb-0.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-ink)]">
                {question}
              </p>
            )}
            {title && (
              <h3 className="truncate font-display text-[15px] font-bold tracking-[-0.01em] text-[var(--text-primary)]">
                {title}
              </h3>
            )}
            {subtitle && (
              <p className="mt-0.5 text-[12px] font-medium text-[var(--text-muted)]">
                {subtitle}
              </p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}

      {loading ? (
        <div className="flex flex-col justify-end gap-3" style={{ height }}>
          <div className="flex h-full items-end gap-2 px-2 pb-2">
            {[42, 68, 55, 84, 62, 76, 49, 90, 58, 72].map((pct, i) => (
              <div
                key={i}
                className="console-skeleton flex-1"
                style={{ height: `${pct}%` }}
              />
            ))}
          </div>
        </div>
      ) : empty || !themedOption ? (
        <div
          className="flex items-center justify-center rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 px-4 text-center text-[12.5px] font-medium text-[var(--text-muted)]"
          style={{ height }}
        >
          {emptyText}
        </div>
      ) : (
        <div
          ref={containerRef}
          className="w-full"
          style={{ height, minHeight: Math.min(height, 180) }}
          role="img"
          aria-label={ariaLabel || (typeof title === "string" ? title : "Interactive chart")}
        />
      )}

      {takeaway && !loading && (
        <p className="mt-3 border-t border-[var(--border-hairline)] pt-2.5 text-[12px] font-medium leading-relaxed text-[var(--text-secondary)]">
          {takeaway}
        </p>
      )}
    </section>
  );
}
