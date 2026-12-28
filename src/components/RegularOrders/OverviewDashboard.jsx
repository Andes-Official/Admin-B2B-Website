import { useMemo } from "react";
import UserOrderCards from "./UserOrderCards";
import GraphsTrends from "./GraphsTrends";
import { RollingNumber } from "../ui";

function deltaPct(curr, prev) {
  const c = Number(curr) || 0;
  const p = Number(prev) || 0;
  if (p <= 0) return null;
  return ((c - p) / p) * 100;
}

export default function OverviewDashboard({ analytics, registeredUserIds }) {
  const kpis = useMemo(() => {
    if (!analytics) return [];
    const revDelta = deltaPct(analytics.currentRevenue, analytics.previousRevenue);
    const ordDelta = deltaPct(analytics.totalOrdersCount, analytics.previousOrdersCount);
    const kgDelta = deltaPct(analytics.currentKg, analytics.previousKg);

    return [
      {
        label: "Period Revenue",
        value: Number(analytics.currentRevenue) || 0,
        prefix: "₹",
        formatINR: true,
        decimals: 0,
        delta: revDelta,
        hint: "Gross B2C billings",
        accent: true,
      },
      {
        label: "Orders",
        value: Number(analytics.totalOrdersCount) || 0,
        decimals: 0,
        delta: ordDelta,
        hint: `${Number(analytics.completedOrdersCount) || 0} completed`,
      },
      {
        label: "Avg Order Value",
        value: Number(analytics.aov) || 0,
        prefix: "₹",
        formatINR: true,
        decimals: 0,
        hint: `₹${Math.round(Number(analytics.arpu) || 0).toLocaleString("en-IN")} ARPU`,
      },
      {
        label: "Volume (KG)",
        value: Number(analytics.currentKg) || 0,
        suffix: " kg",
        decimals: 1,
        delta: kgDelta,
        hint: `₹${Math.round(Number(analytics.revenuePerKg) || 0).toLocaleString("en-IN")}/kg`,
      },
      {
        label: "Active Customers",
        value: Number(analytics.activeUsersCount) || 0,
        decimals: 0,
        hint: `${Number(analytics.newUsersCount) || 0} new`,
      },
      {
        label: "Retention Rate",
        value: Number(analytics.retentionRate) || 0,
        suffix: "%",
        decimals: 1,
        hint: `${(Number(analytics.repeatPurchaseRate) || 0).toFixed(1)}% repeat`,
      },
    ];
  }, [analytics]);

  if (!analytics) return null;

  return (
    <div className="animate-fade-in space-y-5 console-font">
      {/* Hairline KPI Strip (Revolut-style editorial band) */}
      <div
        className="console-hero-aura console-surface-sheen grid grid-cols-2 overflow-hidden rounded-xl border sm:grid-cols-3 lg:grid-cols-6"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        {kpis.map((item, idx) => {
          const hasDelta = typeof item.delta === "number" && Number.isFinite(item.delta);
          const up = hasDelta && item.delta >= 0;
          return (
            <div
              key={item.label}
              className={`flex flex-col justify-between px-4 py-3.5 ${
                idx > 0 ? "lg:border-l" : ""
              } ${idx % 2 === 1 ? "border-l sm:border-l-0" : ""} ${
                idx >= 2 ? "border-t sm:border-t-0" : ""
              } ${idx % 3 !== 0 ? "sm:border-l" : ""} ${
                idx >= 3 ? "sm:border-t lg:border-t-0" : ""
              }`}
              style={{ borderColor: "var(--border-hairline)" }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[11px] font-medium tracking-[0.01em]"
                  style={{ color: "var(--text-muted)" }}
                >
                  {item.label}
                </span>
                {hasDelta && (
                  <span
                    className="tabular rounded-full px-1.5 py-[1px] text-[10px] font-semibold"
                    style={
                      up
                        ? { backgroundColor: "var(--sem-emerald-bg)", color: "var(--sem-emerald-fg)" }
                        : { backgroundColor: "var(--sem-rose-bg)", color: "var(--sem-rose-fg)" }
                    }
                  >
                    {up ? "+" : ""}{item.delta.toFixed(0)}%
                  </span>
                )}
              </div>

              <div
                className="font-display mt-1.5 text-[20px] font-bold leading-none tracking-[-0.025em] sm:text-[21px]"
                style={{ color: item.accent ? "var(--accent-ink)" : "var(--text-primary)" }}
              >
                <RollingNumber
                  value={item.value}
                  prefix={item.prefix || ""}
                  suffix={item.suffix || ""}
                  decimals={item.decimals}
                  formatINR={Boolean(item.formatINR)}
                />
              </div>

              <span
                className="mt-1.5 truncate text-[11px] font-medium"
                style={{ color: "var(--text-subtle)" }}
              >
                {item.hint}
              </span>
            </div>
          );
        })}
      </div>

      <UserOrderCards analytics={analytics} registeredUserIds={registeredUserIds} />
      <GraphsTrends analytics={analytics} />
    </div>
  );
}
