import React from "react";

/**
 * A sleek skeleton loader with shimmer sweep animation.
 * Mimics the layout of KPI hero cards and the property table.
 */

function ShimmerBlock({ className = "", style }) {
  return <div className={`console-skeleton rounded ${className}`} style={style} />;
}

export default function DashboardSkeleton() {
  return (
    <div className="space-y-8 p-2" aria-busy="true" aria-label="Loading dashboard">
      {/* Date Toggle Skeleton */}
      <div className="flex justify-end mb-6">
        <ShimmerBlock className="h-10 w-48 rounded-xl" />
      </div>

      {/* Hero KPI Cards Skeleton */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="console-card rounded-2xl p-6 h-40 relative overflow-hidden">
            <div className="flex justify-between items-start mb-4 mt-2">
              <ShimmerBlock className="h-3.5 w-24 rounded-md" />
              <ShimmerBlock className="h-8 w-8 rounded-full" />
            </div>
            <ShimmerBlock className="h-8 w-32 rounded-lg mb-3" />
            <ShimmerBlock className="h-3 w-40 rounded-md" />
          </div>
        ))}
      </div>

      {/* Main Content Area Grid Skeleton */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-8">
        {/* Large Chart Area */}
        <div className="lg:col-span-2 console-card rounded-2xl p-8 h-[400px] overflow-hidden">
          <div className="flex justify-between items-center mb-10">
            <div className="space-y-2">
              <ShimmerBlock className="h-5 w-32 rounded-md" />
              <ShimmerBlock className="h-3 w-48 rounded-md" />
            </div>
            <ShimmerBlock className="h-8 w-8 rounded-full" />
          </div>
          {/* Bar chart skeleton */}
          <div className="w-full h-52 flex items-end justify-between gap-2 px-2">
            {[65, 40, 80, 55, 90, 45, 70, 35, 60, 75].map((h, idx) => (
              <ShimmerBlock
                key={idx}
                className="flex-1 rounded-t-md"
                style={{ height: `${h}%` }}
              />
            ))}
          </div>
        </div>

        {/* Side Stats */}
        <div className="console-card rounded-2xl p-8 h-[400px]">
          <ShimmerBlock className="h-5 w-32 rounded-md mb-8" />
          <div className="space-y-6">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="flex items-center gap-4">
                <ShimmerBlock className="h-10 w-10 rounded-xl flex-shrink-0" />
                <div className="flex-1 space-y-2">
                  <ShimmerBlock className="h-4 w-full rounded-md" />
                  <ShimmerBlock className="h-3 w-2/3 rounded-md" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Table Skeleton */}
      <div className="console-card rounded-2xl p-8">
        <ShimmerBlock className="h-5 w-48 rounded-md mb-8" />
        <div className="space-y-3">
          {/* Table header */}
          <div className="flex gap-4 pb-3 border-b border-[var(--border-hairline)]">
            {[120, 80, 100, 80, 60].map((w, i) => (
              <ShimmerBlock key={i} className="h-3 rounded-md" style={{ width: w }} />
            ))}
          </div>
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex gap-4 py-3">
              {[120, 80, 100, 80, 60].map((w, j) => (
                <ShimmerBlock key={j} className="h-4 rounded-md" style={{ width: w, opacity: 1 - i * 0.12 }} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
