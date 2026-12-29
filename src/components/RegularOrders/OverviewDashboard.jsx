import { useMemo } from "react";
import UserOrderCards from "./UserOrderCards";
import GraphsTrends from "./GraphsTrends";
import { RollingNumber, MetricFormulaEye } from "../ui";

function deltaPct(curr, prev) {
  const c = Number(curr) || 0;
  const p = Number(prev) || 0;
  if (p <= 0) return null;
  return ((c - p) / p) * 100;
}

export default function OverviewDashboard({ analytics, registeredUserIds, totalRegisteredUsers = null }) {
  const kpis = useMemo(() => {
    if (!analytics) return [];
    const revDelta = deltaPct(analytics.currentRevenue, analytics.previousRevenue);
    const ordDelta = deltaPct(analytics.totalOrdersCount, analytics.previousOrdersCount);
    const kgDelta = deltaPct(analytics.currentKg, analytics.previousKg);
    const currRev = Number(analytics.currentRevenue) || 0;
    const prevRev = Number(analytics.previousRevenue) || 0;
    const totalOrd = Number(analytics.totalOrdersCount) || 0;
    const compOrd = Number(analytics.completedOrdersCount) || 0;
    const compRate = totalOrd > 0 ? (compOrd / totalOrd) * 100 : 0;
    const currKg = Number(analytics.currentKg) || 0;
    const aovVal = Number(analytics.aov) || 0;
    const arpuVal = Number(analytics.arpu) || 0;
    const revPerKgVal = Number(analytics.revenuePerKg) || 0;
    const activeUsers = Number(analytics.activeUsersCount) || 0;
    const newUsers = Number(analytics.newUsersCount) || 0;
    const returningUsers = Number(analytics.returningUsersCount) || 0;
    const retainedUsers = Number(analytics.retentionUsersCount) || 0;
    const retentionVal = Number(analytics.retentionRate) || 0;
    const repeatVal = Number(analytics.repeatPurchaseRate) || 0;
    const inrFmt = (n) => `₹${Math.round(n).toLocaleString("en-IN")}`;

    return [
      {
        label: "Period Revenue",
        value: currRev,
        prefix: "₹",
        formatINR: true,
        decimals: 0,
        delta: revDelta,
        hint: "Gross B2C billings",
        accent: true,
        formula: {
          title: "B2C Period Revenue",
          formula: "Σ amount for non-cancelled regular orders in window",
          calculation: `${inrFmt(currRev)} across ${totalOrd.toLocaleString("en-IN")} orders${prevRev > 0 ? ` (prior: ${inrFmt(prevRev)})` : ""}`,
          source: "Source: Regular Orders analytics (excludes cancelled & abandoned).",
        },
      },
      {
        label: "Orders",
        value: totalOrd,
        decimals: 0,
        delta: ordDelta,
        hint: `${compOrd} completed · ${compRate.toFixed(0)}%`,
        formula: {
          title: "Orders & Completion Rate",
          formula: "Completion % = (Delivered + Pickup Done) ÷ Total Active Orders × 100",
          calculation: `${compOrd.toLocaleString("en-IN")} ÷ ${totalOrd.toLocaleString("en-IN")} = ${compRate.toFixed(1)}% completed`,
          source: "Source: Non-cancelled B2C orders placed in selected date range.",
        },
      },
      {
        label: "Avg Order Value",
        value: aovVal,
        prefix: "₹",
        formatINR: true,
        decimals: 0,
        hint: `${inrFmt(arpuVal)} ARPU`,
        formula: {
          title: "Average Order Value (AOV)",
          formula: "AOV = Period Revenue ÷ Orders  |  ARPU = Revenue ÷ Active Customers",
          calculation: `${inrFmt(currRev)} ÷ ${totalOrd.toLocaleString("en-IN")} = ${inrFmt(aovVal)}  |  ARPU: ${inrFmt(arpuVal)}`,
          source: "Source: Active B2C orders in selected date range.",
        },
      },
      {
        label: "Volume (KG)",
        value: currKg,
        suffix: " kg",
        decimals: 1,
        delta: kgDelta,
        hint: `${inrFmt(revPerKgVal)}/kg`,
        formula: {
          title: "Volume & Revenue per kg",
          formula: "Rev/kg = Period Revenue ÷ Total Weight (kg)",
          calculation: `${inrFmt(currRev)} ÷ ${currKg.toFixed(1)} kg = ${inrFmt(revPerKgVal)}/kg`,
          source: "Source: Order weights recorded on non-cancelled B2C orders.",
        },
      },
      {
        label: "Active Customers",
        value: activeUsers,
        decimals: 0,
        hint: `${newUsers} new · ${returningUsers} returning`,
        formula: {
          title: "Active B2C Customers",
          formula: "Distinct customers with ≥ 1 non-cancelled order in window",
          calculation: `${activeUsers.toLocaleString("en-IN")} total (${newUsers.toLocaleString("en-IN")} new + ${returningUsers.toLocaleString("en-IN")} returning)`,
          source: "Deduplicated by customer phone / user ID.",
        },
      },
      {
        label: "Retention Rate",
        value: retentionVal,
        suffix: "%",
        decimals: 1,
        hint: `${repeatVal.toFixed(1)}% repeat`,
        formula: {
          title: "Retention & Repeat Rate",
          formula: "Retention % = Retained Prior Users ÷ Prior Users × 100 | Repeat % = Returning ÷ Active × 100",
          calculation: `${retainedUsers.toLocaleString("en-IN")} prior-period users returned (${retentionVal.toFixed(1)}%) · ${returningUsers}/${activeUsers} repeat (${repeatVal.toFixed(1)}%)`,
          source: "Compares selected window against the immediately preceding window of equal length.",
        },
      },
    ];
  }, [analytics]);

  if (!analytics) return null;

  return (
    <div className="animate-fade-in space-y-5 console-font">
      {/* Sculpted Bento KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {kpis.map((item) => {
          const hasDelta = typeof item.delta === "number" && Number.isFinite(item.delta);
          const up = hasDelta && item.delta >= 0;
          return (
            <div
              key={item.label}
              className="console-bento console-hero-aura flex min-w-0 flex-col justify-between p-4"
            >
              <div className="flex items-start justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span
                    className="truncate text-[11px] font-medium tracking-[0.01em]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {item.label}
                  </span>
                  {item.formula && <MetricFormulaEye {...item.formula} />}
                </div>
                {hasDelta && (
                  <span
                    className="tabular shrink-0 rounded-full px-1.5 py-[1px] text-[10px] font-semibold"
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
                className="font-display mt-2 text-[20px] font-bold leading-none tracking-[-0.025em] sm:text-[21px]"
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

      <UserOrderCards analytics={analytics} registeredUserIds={registeredUserIds} totalRegisteredUsers={totalRegisteredUsers} />
      <GraphsTrends analytics={analytics} />
    </div>
  );
}
