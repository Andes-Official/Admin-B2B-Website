import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";

const DRAWER_EASE = [0.22, 0.8, 0.2, 1];

export default function SlideOverDrawer({
  open,
  onClose,
  title,
  subtitle,
  headerActions = null,
  widthClass = "max-w-[560px]",
  children,
  footer = null,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[80] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={typeof title === "string" ? title : "Detail panel"}
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: DRAWER_EASE }}
            onClick={() => onClose?.()}
            className="fixed inset-0 bg-[var(--bg-overlay)] backdrop-blur-[3px]"
            aria-hidden="true"
          />

          {/* Panel */}
          <motion.div
            initial={{ x: "100%" }}
            animate={{ x: 0 }}
            exit={{ x: "100%" }}
            transition={{ duration: 0.22, ease: DRAWER_EASE }}
            className={`relative z-10 flex h-full w-full ${widthClass} flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)]`}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
              <div className="min-w-0 flex-1">
                {title && (
                  <h2 className="truncate font-display text-[16px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                    {title}
                  </h2>
                )}
                {subtitle && (
                  <p className="mt-0.5 truncate text-[12.5px] font-medium text-[var(--text-muted)]">
                    {subtitle}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {headerActions}
                <button
                  type="button"
                  onClick={() => onClose?.()}
                  aria-label="Close panel"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="console-scroll flex-1 overflow-y-auto px-5 py-4">
              {children}
            </div>

            {/* Footer */}
            {footer && (
              <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
