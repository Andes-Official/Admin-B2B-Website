import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FiEye } from "react-icons/fi";
import { useConsolePreferences } from "../../context/ConsolePreferencesContext";

/**
 * Refined 20px eye button revealing how a metric is calculated.
 * Portaled to document.body with viewport clamping so it never clips
 * inside overflow-hidden cards or horizontally scrolled tables.
 * Controlled per browser session via ConsolePreferencesContext.
 */
export default function MetricFormulaEye({
  title = "Calculation",
  formula = "",
  calculation = "",
  source = "",
  note = "",
  className = "",
}) {
  const { showMetricFormulas } = useConsolePreferences();
  const triggerRef = useRef(null);
  const popoverRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, placement: "bottom" });

  const updatePosition = useCallback(() => {
    const el = triggerRef.current;
    if (!el || typeof window === "undefined") return;
    const rect = el.getBoundingClientRect();
    const cardW = 304;
    const estH = 175;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 12;

    let left = rect.left + rect.width / 2 - cardW / 2;
    if (left < pad) left = pad;
    if (left + cardW > vw - pad) left = Math.max(pad, vw - cardW - pad);

    const spaceBelow = vh - rect.bottom;
    const placement = spaceBelow < estH && rect.top > estH ? "top" : "bottom";
    const top = placement === "bottom" ? rect.bottom + 8 : Math.max(pad, rect.top - 8);

    setCoords({ top, left, placement });
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    updatePosition();
    const onResizeOrScroll = () => updatePosition();
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        setPinned(false);
      }
    };
    const onOutsidePointer = (e) => {
      if (
        triggerRef.current?.contains(e.target) ||
        popoverRef.current?.contains(e.target)
      ) {
        return;
      }
      setOpen(false);
      setPinned(false);
    };
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onOutsidePointer);
    document.addEventListener("touchstart", onOutsidePointer, { passive: true });
    return () => {
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onOutsidePointer);
      document.removeEventListener("touchstart", onOutsidePointer);
    };
  }, [open, updatePosition]);

  if (!showMetricFormulas) return null;

  const stop = (e) => {
    e.stopPropagation();
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`How ${title} is calculated`}
        aria-expanded={open}
        onClick={(e) => {
          stop(e);
          setPinned((prev) => {
            const next = !prev;
            setOpen(next);
            return next;
          });
        }}
        onMouseEnter={() => {
          updatePosition();
          setOpen(true);
        }}
        onMouseLeave={() => {
          if (!pinned) setOpen(false);
        }}
        onFocus={() => {
          updatePosition();
          setOpen(true);
        }}
        onBlur={() => {
          if (!pinned) setOpen(false);
        }}
        className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors focus:outline-none ${
          open
            ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
            : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:border-[var(--accent-border)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent-ink)]"
        } ${className}`}
      >
        <FiEye size={11} aria-hidden="true" />
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            role="tooltip"
            onClick={stop}
            onMouseEnter={() => setOpen(true)}
            onMouseLeave={() => {
              if (!pinned) setOpen(false);
            }}
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              width: "min(304px, calc(100vw - 24px))",
              transform: coords.placement === "top" ? "translateY(-100%)" : "none",
              zIndex: 250,
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-strong)",
              color: "var(--text-primary)",
              boxShadow: "var(--shadow-lg)",
            }}
            className="console-font rounded-2xl border p-3.5 text-left"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <span
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <FiEye size={11} />
                </span>
                <span className="truncate text-[12px] font-semibold text-[var(--text-primary)]">
                  {title}
                </span>
              </div>
              <span className="shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                Formula
              </span>
            </div>

            {formula && (
              <div
                className="mt-2.5 rounded-lg border px-2.5 py-2 font-mono text-[11px] leading-relaxed text-[var(--text-primary)]"
                style={{
                  backgroundColor: "var(--bg-surface-2)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                {formula}
              </div>
            )}

            {calculation && (
              <div className="mt-2.5">
                <p className="text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Live numbers
                </p>
                <p className="tabular mt-0.5 text-[12px] font-medium leading-snug text-[var(--text-primary)]">
                  {calculation}
                </p>
              </div>
            )}

            {(source || note) && (
              <div className="mt-2.5 border-t border-[var(--border-hairline)] pt-2 text-[10.5px] leading-relaxed text-[var(--text-muted)]">
                {source && <p>{source}</p>}
                {note && <p className="mt-0.5">{note}</p>}
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
