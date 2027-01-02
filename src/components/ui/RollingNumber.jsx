import { memo, useEffect, useMemo, useRef } from "react";

let cachedReducedMotion = null;
function prefersReducedMotion() {
  if (cachedReducedMotion !== null) return cachedReducedMotion;
  if (typeof window === "undefined" || !window.matchMedia) return false;
  cachedReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return cachedReducedMotion;
}

const FORMATTER_CACHE = new Map();
function getNumberFormatter(decimals, formatINR) {
  const fixedDecimals = Math.max(0, Number(decimals) || 0);
  const key = `${formatINR ? "IN" : "US"}:${fixedDecimals}`;
  let fmt = FORMATTER_CACHE.get(key);
  if (!fmt) {
    fmt = new Intl.NumberFormat(formatINR ? "en-IN" : "en-US", {
      minimumFractionDigits: fixedDecimals,
      maximumFractionDigits: fixedDecimals,
    });
    FORMATTER_CACHE.set(key, fmt);
  }
  return fmt;
}

function formatNumber(val, decimals, formatINR) {
  const num = Number.isFinite(val) ? val : 0;
  return getNumberFormatter(decimals, formatINR).format(num);
}

function RollingNumber({
  value,
  prefix = "",
  suffix = "",
  decimals = 0,
  formatINR = false,
  className = "",
  loading = false,
  skeletonWidth = "3.8ch",
}) {
  const target = Number(value);
  const safeTarget = Number.isFinite(target) ? target : 0;
  const spanRef = useRef(null);
  const prevTargetRef = useRef(safeTarget);
  const hasHydratedRef = useRef(!loading && safeTarget > 0);
  const rafRef = useRef(null);

  const initialText = useMemo(
    () => `${prefix}${formatNumber(safeTarget, decimals, formatINR)}${suffix}`,
    [safeTarget, prefix, suffix, decimals, formatINR]
  );

  // Animate textContent directly inside rAF — zero React re-renders per frame!
  useEffect(() => {
    if (loading) return undefined;

    const startVal = prevTargetRef.current;
    prevTargetRef.current = safeTarget;

    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    const isInitialHydration = !hasHydratedRef.current && startVal === 0 && safeTarget > 0;
    if (safeTarget > 0) {
      hasHydratedRef.current = true;
    }

    const el = spanRef.current;
    if (!el || prefersReducedMotion() || startVal === safeTarget || isInitialHydration) {
      if (el) el.textContent = `${prefix}${formatNumber(safeTarget, decimals, formatINR)}${suffix}`;
      return undefined;
    }

    const formatter = getNumberFormatter(decimals, formatINR);
    const duration = 260;
    const startTime = performance.now();

    const step = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = startVal + (safeTarget - startVal) * eased;
      if (spanRef.current) {
        spanRef.current.textContent = `${prefix}${formatter.format(current)}${suffix}`;
      }
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        if (spanRef.current) {
          spanRef.current.textContent = `${prefix}${formatter.format(safeTarget)}${suffix}`;
        }
        rafRef.current = null;
      }
    };

    rafRef.current = window.requestAnimationFrame(step);
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [loading, safeTarget, prefix, suffix, decimals, formatINR]);

  if (loading) {
    return (
      <span
        className={`console-skeleton inline-block align-[-0.12em] rounded-md ${className}`}
        style={{ width: skeletonWidth, height: "0.9em", minWidth: "2.4ch" }}
        aria-busy="true"
        aria-label="Loading"
      />
    );
  }

  return (
    <span ref={spanRef} className={`tabular inline-block ${className}`}>
      {initialText}
    </span>
  );
}

export default memo(RollingNumber);
