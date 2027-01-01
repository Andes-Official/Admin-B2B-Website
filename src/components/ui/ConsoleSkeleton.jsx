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

  if (variant === "overview") {
    return (
      <div
        className={`min-w-0 space-y-4 p-4 lg:p-5 ${className}`}
        aria-busy="true"
        aria-label="Loading overview"
        data-skeleton-variant="overview"
      >
        {/* Row 1: 7-col Hero Revenue Bento + 5-col 2x2 KPI Bento */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="console-bento flex min-w-0 flex-col p-5 lg:col-span-7 lg:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <div className="console-skeleton h-4 w-24" />
                <div className="console-skeleton h-5 w-36 rounded-full" />
              </div>
              <div className="console-skeleton h-8 w-56 rounded-xl" />
            </div>
            <div className="mt-4 flex items-center gap-3">
              <div className="console-skeleton h-12 w-36 rounded-lg" />
              <div className="console-skeleton h-6 w-24 rounded-full" />
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <div className="console-skeleton h-6 w-24 rounded-full" />
                <div className="console-skeleton h-6 w-28 rounded-full" />
                <div className="console-skeleton h-6 w-24 rounded-full" />
              </div>
              <div className="console-skeleton h-7 w-32 rounded-lg" />
            </div>
            <div className="console-skeleton mt-4 h-[205px] w-full rounded-xl" />
          </div>

          <div className="grid grid-cols-1 gap-3.5 min-[420px]:grid-cols-2 lg:col-span-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="console-bento flex min-w-0 flex-col justify-between p-4 xl:p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="console-skeleton h-6 w-6 rounded-lg" />
                    <div className="console-skeleton h-3.5 w-24" />
                  </div>
                  <div className="console-skeleton h-4 w-4 rounded-full" />
                </div>
                <div className="console-skeleton mt-5 h-8 w-20 rounded-md" />
                <div className="console-skeleton mt-4 h-4 w-full rounded-full" />
              </div>
            ))}
          </div>
        </div>

        {/* Row 2: 9-col Workspace (Facility pulse + Priority triage above Channel yield) + 3-col Inspector */}
        <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-12">
          <div className="min-w-0 space-y-4 xl:col-span-9">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {Array.from({ length: 2 }).map((_, i) => (
                <div key={i} className="console-bento overflow-hidden">
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
                    <div className="flex items-center gap-2">
                      <div className="console-skeleton h-6 w-6 rounded-lg" />
                      <div className="console-skeleton h-3.5 w-28" />
                    </div>
                    <div className="console-skeleton h-5 w-16 rounded-full" />
                  </div>
                  <div className="space-y-3 p-4 lg:p-5">
                    <div className="console-skeleton h-12 w-full rounded-xl" />
                    <div className="console-skeleton h-12 w-full rounded-xl" />
                  </div>
                </div>
              ))}
            </div>

            <div className="console-bento overflow-hidden">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
                <div className="flex items-center gap-2">
                  <div className="console-skeleton h-6 w-6 rounded-lg" />
                  <div className="console-skeleton h-3.5 w-28" />
                </div>
                <div className="console-skeleton h-6 w-36 rounded-lg" />
              </div>
              <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2 lg:p-5">
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="console-skeleton h-11 w-full rounded-lg" />
                ))}
              </div>
            </div>
          </div>

          <div className="hidden xl:col-span-3 xl:block">
            <div className="console-bento space-y-4 p-5">
              <div className="console-skeleton h-4 w-28" />
              <div className="console-skeleton h-6 w-40" />
              <div className="console-skeleton h-3 w-full" />
              <div className="grid grid-cols-2 gap-3">
                <div className="console-skeleton h-16 w-full rounded-xl" />
                <div className="console-skeleton h-16 w-full rounded-xl" />
              </div>
              <div className="console-skeleton h-20 w-full rounded-xl" />
              <div className="console-skeleton h-9 w-full rounded-xl" />
            </div>
          </div>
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
