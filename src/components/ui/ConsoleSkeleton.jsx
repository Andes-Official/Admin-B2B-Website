export default function ConsoleSkeleton({ variant = "page", rows = 6, className = "" }) {
  const safeRows = Math.max(1, Math.min(20, Number(rows) || 6));

  if (variant === "kpis") {
    return (
      <div className={`grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4 ${className}`} aria-busy="true" aria-label="Loading metrics">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="console-card p-4 sm:p-5">
            <div className="console-skeleton h-3 w-24" />
            <div className="console-skeleton mt-3 h-7 w-32" />
            <div className="console-skeleton mt-3 h-2.5 w-20" />
          </div>
        ))}
      </div>
    );
  }

  if (variant === "cards") {
    return (
      <div className={`grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 ${className}`} aria-busy="true" aria-label="Loading cards">
        {Array.from({ length: safeRows }).map((_, i) => (
          <div key={i} className="console-card p-5">
            <div className="flex items-center justify-between gap-3">
              <div className="console-skeleton h-4 w-36" />
              <div className="console-skeleton h-5 w-16 rounded-full" />
            </div>
            <div className="console-skeleton mt-3 h-3 w-3/4" />
            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="console-skeleton h-10 w-full" />
              <div className="console-skeleton h-10 w-full" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (variant === "table") {
    return (
      <div className={`console-card overflow-hidden ${className}`} aria-busy="true" aria-label="Loading table">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="console-skeleton h-4 w-36" />
          <div className="console-skeleton h-7 w-24" />
        </div>
        <div className="divide-y divide-[var(--border-hairline)]">
          {Array.from({ length: safeRows }).map((_, i) => (
            <div key={i} className="grid grid-cols-12 items-center gap-3 px-4 py-3.5">
              <div className="console-skeleton col-span-3 h-3.5" />
              <div className="console-skeleton col-span-3 h-3.5" />
              <div className="console-skeleton col-span-2 h-3.5" />
              <div className="console-skeleton col-span-2 h-5 rounded-full" />
              <div className="console-skeleton col-span-2 h-3.5 justify-self-end w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  // Default: full page layout skeleton
  return (
    <div className={`space-y-5 p-4 sm:p-6 lg:p-8 ${className}`} aria-busy="true" aria-label="Loading workspace">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-2">
          <div className="console-skeleton h-3 w-28" />
          <div className="console-skeleton h-7 w-56" />
        </div>
        <div className="flex items-center gap-2">
          <div className="console-skeleton h-9 w-28" />
          <div className="console-skeleton h-9 w-24" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="console-card p-5">
            <div className="console-skeleton h-3 w-20" />
            <div className="console-skeleton mt-3 h-7 w-28" />
            <div className="console-skeleton mt-2.5 h-2.5 w-24" />
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="console-card p-5 lg:col-span-2">
          <div className="console-skeleton h-4 w-40" />
          <div className="console-skeleton mt-4 h-56 w-full" />
        </div>
        <div className="console-card p-5">
          <div className="console-skeleton h-4 w-32" />
          <div className="mt-4 space-y-3">
            {Array.from({ length: Math.min(safeRows, 5) }).map((_, i) => (
              <div key={i} className="console-skeleton h-9 w-full" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
