import { useEffect, useMemo, useRef, useState } from "react";

function prefersReducedMotion() {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function formatNumber(val, decimals, formatINR) {
  const num = Number.isFinite(val) ? val : 0;
  const fixedDecimals = Math.max(0, Number(decimals) || 0);
  if (formatINR) {
    return new Intl.NumberFormat("en-IN", {
      minimumFractionDigits: fixedDecimals,
      maximumFractionDigits: fixedDecimals,
    }).format(num);
  }
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: fixedDecimals,
    maximumFractionDigits: fixedDecimals,
  }).format(num);
}

export default function RollingNumber({
  value,
  prefix = "",
  suffix = "",
  decimals = 0,
  formatINR = false,
  className = "",
}) {
  const target = Number(value);
  const safeTarget = Number.isFinite(target) ? target : 0;
  const [displayValue, setDisplayValue] = useState(safeTarget);
  const prevTargetRef = useRef(safeTarget);
  const hasHydratedRef = useRef(safeTarget > 0);
  const rafRef = useRef(null);

  useEffect(() => {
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

    if (prefersReducedMotion() || startVal === safeTarget || isInitialHydration) {
      setDisplayValue(safeTarget);
      return undefined;
    }

    const duration = 260;
    const startTime = performance.now();

    const step = (now) => {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      // Fast ease-out cubic-bezier-like feel
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayValue(startVal + (safeTarget - startVal) * eased);
      if (t < 1) {
        rafRef.current = window.requestAnimationFrame(step);
      } else {
        setDisplayValue(safeTarget);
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
  }, [safeTarget]);

  const formatted = useMemo(
    () => formatNumber(displayValue, decimals, formatINR),
    [displayValue, decimals, formatINR]
  );

  return (
    <span className={`tabular inline-block ${className}`}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}
