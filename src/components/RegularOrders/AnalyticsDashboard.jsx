import { BiRupee } from "react-icons/bi";
import { MetricFormulaEye, RollingNumber } from "../ui";

export default function AnalyticsDashboard({ analytics }) {
  const { channelData = [] } = analytics || {};
  // Fix #8 — show "—" when no TAT data is available (most orders lack createdAtRaw+updatedAtRaw)
  const tatDisplay = analytics.avgTatHours > 0
    ? `${analytics.avgTatHours.toFixed(1)}h`
    : "—";

  const activeChannels = channelData
    .filter((c) => c.orders > 0)
    .sort((a, b) => b.revenue - a.revenue);
  const maxChannelRevenue = activeChannels.reduce((m, c) => Math.max(m, Number(c.revenue) || 0), 0) || 1;
  const totalChannelRevenue = activeChannels.reduce((s, c) => s + (Number(c.revenue) || 0), 0);
  const currRev = Number(analytics.currentRevenue) || 0;
  const totalOrd = Number(analytics.totalOrdersCount) || 0;
  const compOrd = Number(analytics.completedOrdersCount) || 0;
  const activeUsers = Number(analytics.activeUsersCount) || 0;
  const returningUsers = Number(analytics.returningUsersCount) || 0;
  const retainedUsers = Number(analytics.retentionUsersCount) || 0;
  const totalUsersAll = Number(analytics.totalUsersCount) || 0;
  const currKg = Number(analytics.currentKg) || 0;
  const compPct = totalOrd > 0 ? (compOrd / totalOrd) * 100 : 0;
  const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;

  return (
    <div className="space-y-5 console-font">
      {/* Revenue & Order Stats */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="console-bento console-hero-aura p-5">
          <h3
            className="font-display mb-4 text-[14.5px] font-semibold tracking-[-0.015em]"
            style={{ color: "var(--text-primary)" }}
          >
            Revenue Analytics
          </h3>
          <div className="grid grid-cols-2 gap-3">
            <div
              className="rounded-xl border p-4"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-1.5">
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                  style={{ color: "var(--sem-emerald-fg)" }}
                >
                  Total Revenue
                </span>
                <MetricFormulaEye
                  title="Total Revenue"
                  formula="Σ amount for non-cancelled B2C orders in period"
                  calculation={`${inr(currRev)} from ${totalOrd.toLocaleString("en-IN")} orders`}
                  source="Excludes cancelled & abandoned orders."
                />
              </div>
              <div
                className="font-display flex items-center text-[20px] font-bold tracking-[-0.02em]"
                style={{ color: "var(--sem-emerald-fg)" }}
              >
                <RollingNumber value={analytics.currentRevenue} prefix="₹" formatINR decimals={0} />
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-1.5">
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Average Order Value
                </span>
                <MetricFormulaEye
                  title="Average Order Value (AOV)"
                  formula="Total Revenue ÷ Total Orders"
                  calculation={`${inr(currRev)} ÷ ${totalOrd.toLocaleString("en-IN")} = ₹${(Number(analytics.aov) || 0).toFixed(2)}`}
                  source="Computed over non-cancelled orders in selected period."
                />
              </div>
              <div
                className="font-display flex items-center text-[20px] font-bold tracking-[-0.02em]"
                style={{ color: "var(--text-primary)" }}
              >
                <RollingNumber value={analytics.aov} prefix="₹" formatINR decimals={2} />
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-1.5">
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Avg Revenue Per User
                </span>
                <MetricFormulaEye
                  title="Avg Revenue Per User (ARPU)"
                  formula="Total Revenue ÷ Active Customers"
                  calculation={`${inr(currRev)} ÷ ${activeUsers.toLocaleString("en-IN")} = ${inr(analytics.arpu)}`}
                  source="Distinct customers with ≥ 1 order in selected period."
                />
              </div>
              <div
                className="font-display flex items-center text-[20px] font-bold tracking-[-0.02em]"
                style={{ color: "var(--text-primary)" }}
              >
                <RollingNumber value={analytics.arpu} prefix="₹" formatINR decimals={0} />
              </div>
            </div>

            <div
              className="rounded-xl border p-4"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <div className="mb-1.5 flex items-center justify-between gap-1.5">
                <span
                  className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Revenue Per KG
                </span>
                <MetricFormulaEye
                  title="Revenue Per KG"
                  formula="Total Revenue ÷ Total Weight (kg)"
                  calculation={`${inr(currRev)} ÷ ${currKg.toFixed(1)} kg = ${inr(analytics.revenuePerKg)}/kg`}
                  source="Summed weight across non-cancelled B2C orders."
                />
              </div>
              <div
                className="font-display flex items-center text-[20px] font-bold tracking-[-0.02em]"
                style={{ color: "var(--text-primary)" }}
              >
                <RollingNumber value={analytics.revenuePerKg} prefix="₹" formatINR decimals={0} />
              </div>
            </div>
          </div>
        </div>

        <div className="console-bento console-hero-aura p-5">
          <h3
            className="font-display mb-4 text-[14.5px] font-semibold tracking-[-0.015em]"
            style={{ color: "var(--text-primary)" }}
          >
            Order Analytics
          </h3>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div
              className="rounded-xl border p-3.5"
              style={{
                backgroundColor: "var(--accent-soft)",
                borderColor: "var(--accent-border)",
              }}
            >
              <span
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--accent-ink)" }}
              >
                Total
              </span>
              <span
                className="font-display tabular text-[20px] font-bold"
                style={{ color: "var(--accent-ink)" }}
              >
                {analytics.totalOrdersCount}
              </span>
            </div>

            <div
              className="rounded-xl border p-3.5"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
              }}
            >
              <div className="mb-1 flex items-center justify-between gap-1">
                <span
                  className="text-[10px] font-semibold uppercase tracking-[0.05em]"
                  style={{ color: "var(--sem-emerald-fg)" }}
                >
                  Completed
                </span>
                <MetricFormulaEye
                  title="Completion Rate"
                  formula="(Delivered + Pickup Done) ÷ Total Orders × 100"
                  calculation={`${compOrd.toLocaleString("en-IN")} ÷ ${totalOrd.toLocaleString("en-IN")} = ${compPct.toFixed(1)}%`}
                />
              </div>
              <span
                className="font-display tabular text-[20px] font-bold"
                style={{ color: "var(--sem-emerald-fg)" }}
              >
                {analytics.completedOrdersCount}
              </span>
            </div>

            <div
              className="rounded-xl border p-3.5 col-span-2 sm:col-span-1"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
              }}
            >
              <span
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--sem-rose-fg)" }}
              >
                Cancelled / Failed
              </span>
              <span
                className="font-display tabular text-[20px] font-bold"
                style={{ color: "var(--sem-rose-fg)" }}
              >
                {analytics.cancelledOrdersCount + analytics.failedOrdersCount}
              </span>
            </div>

            <div
              className="rounded-xl border p-3.5"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <span
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--text-muted)" }}
              >
                Avg per Cust.
              </span>
              <span className="tabular text-[17px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {analytics.avgOrdersPerUser.toFixed(1)}
              </span>
            </div>

            <div
              className="rounded-xl border p-3.5"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <span
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--text-muted)" }}
              >
                Total KG
              </span>
              <span className="tabular text-[17px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {analytics.currentKg.toFixed(1)}
              </span>
            </div>

            <div
              className="rounded-xl border p-3.5 col-span-2 sm:col-span-1"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
              }}
            >
              <span
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--text-muted)" }}
              >
                Avg Process Time
              </span>
              <span className="tabular text-[17px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {tatDisplay}
              </span>
              {analytics.avgTatHours === 0 && (
                <span className="mt-0.5 block text-[10px]" style={{ color: "var(--text-subtle)" }}>
                  No TAT data
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Retention Dashboard */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
        <div className="console-bento console-hero-aura flex flex-col items-center justify-center px-5 py-6 text-center">
          <span
            className="font-display tabular text-[30px] font-bold tracking-[-0.03em]"
            style={{ color: "var(--accent-ink)" }}
          >
            {analytics.retentionRate.toFixed(1)}%
          </span>
          <div className="mt-1.5 flex items-center justify-center gap-1.5">
            <span
              className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
              style={{ color: "var(--text-muted)" }}
            >
              Retention Rate
            </span>
            <MetricFormulaEye
              title="Retention Rate"
              formula="Retained Prior-Period Customers ÷ Prior-Period Customers × 100"
              calculation={`${retainedUsers.toLocaleString("en-IN")} customers retained → ${analytics.retentionRate.toFixed(1)}%`}
              source="Customers active in the prior equal-length window who ordered again in this window."
            />
          </div>
        </div>
        <div className="console-bento console-hero-aura flex flex-col items-center justify-center px-5 py-6 text-center">
          <span
            className="font-display tabular text-[30px] font-bold tracking-[-0.03em]"
            style={{ color: "var(--sem-violet-fg)" }}
          >
            {analytics.repeatPurchaseRate.toFixed(1)}%
          </span>
          <div className="mt-1.5 flex items-center justify-center gap-1.5">
            <span
              className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
              style={{ color: "var(--text-muted)" }}
            >
              Repeat Purchase %
            </span>
            <MetricFormulaEye
              title="Repeat Purchase %"
              formula="Returning Customers ÷ Active Customers × 100"
              calculation={`${returningUsers.toLocaleString("en-IN")} ÷ ${activeUsers.toLocaleString("en-IN")} = ${analytics.repeatPurchaseRate.toFixed(1)}%`}
              source="Share of active customers in this window with prior order history."
            />
          </div>
        </div>
        <div className="console-bento console-hero-aura flex flex-col items-center justify-center px-5 py-6 text-center">
          <div
            className="font-display tabular flex items-center text-[30px] font-bold tracking-[-0.03em]"
            style={{ color: "var(--sem-emerald-fg)" }}
          >
            <BiRupee size={24} />
            {analytics.clv.toFixed(0)}
          </div>
          <div className="mt-1.5 flex items-center justify-center gap-1.5">
            <span
              className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
              style={{ color: "var(--text-muted)" }}
            >
              Customer LTV
            </span>
            <MetricFormulaEye
              title="Customer Lifetime Value (LTV)"
              formula="All-Time B2C Revenue ÷ Total Unique Customers"
              calculation={`Across ${totalUsersAll.toLocaleString("en-IN")} total customers → ${inr(analytics.clv)} avg LTV`}
              source="Historical cumulative spend per distinct B2C customer."
            />
          </div>
        </div>
      </div>

      {/* Channel-Wise Analytics */}
      <div className="console-bento overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
          <h3
            className="font-display text-[14.5px] font-semibold tracking-[-0.015em]"
            style={{ color: "var(--text-primary)" }}
          >
            Channel-Wise Performance
          </h3>
          <MetricFormulaEye
            title="Channel Revenue Share"
            formula="Channel Share % = Channel Revenue ÷ Total B2C Revenue × 100"
            calculation={`${activeChannels.length} active channels · ${inr(totalChannelRevenue)} total`}
            source="Bars scale relative to the highest-revenue channel. Channel AOV = Channel Revenue ÷ Channel Orders."
          />
        </div>
        <div className="console-table-wrap">
          <table className="console-table min-w-[740px]">
            <thead>
              <tr>
                <th>Channel</th>
                <th>Revenue Share</th>
                <th className="!text-right">Orders</th>
                <th className="!text-right">Revenue</th>
                <th className="!text-right">Unique Users</th>
                <th className="!text-right">New / Returning</th>
                <th className="!text-right">AOV</th>
              </tr>
            </thead>
            <tbody>
              {activeChannels.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[13px] italic" style={{ color: "var(--text-muted)" }}>
                    No channel data available
                  </td>
                </tr>
              ) : (
                (() => {
                  const rawShares = activeChannels.map((c) =>
                    totalChannelRevenue > 0 ? (Math.max(0, Number(c.revenue) || 0) / totalChannelRevenue) * 100 : 0
                  );
                  const floored = rawShares.map((v) => Math.floor(v));
                  let rem = totalChannelRevenue > 0 ? 100 - floored.reduce((s, v) => s + v, 0) : 0;
                  const order = rawShares.map((v, idx) => ({ idx, frac: v - floored[idx] })).sort((a, b) => b.frac - a.frac);
                  for (let k = 0; rem > 0 && k < order.length; k++) {
                    if ((Number(activeChannels[order[k].idx].revenue) || 0) > 0) {
                      floored[order[k].idx] += 1;
                      rem -= 1;
                    }
                  }
                  return activeChannels.map((c, idx) => {
                  const pct = Math.max(2, Math.round(((Number(c.revenue) || 0) / maxChannelRevenue) * 100));
                  const sharePct = floored[idx];
                  return (
                    <tr key={c.channel}>
                      <td className="font-semibold" style={{ color: "var(--text-primary)" }}>
                        {c.channel}
                      </td>
                      <td className="w-[180px]">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ backgroundColor: "var(--bg-surface-2)" }}>
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{ width: `${pct}%`, backgroundColor: "var(--accent)" }}
                            />
                          </div>
                          <span className="tabular w-9 text-right text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                            {sharePct}%
                          </span>
                        </div>
                      </td>
                      <td className="tabular text-right font-medium" style={{ color: "var(--text-secondary)" }}>
                        {c.orders}
                      </td>
                      <td className="text-right">
                        <span
                          className="tabular inline-flex items-center justify-end font-semibold"
                          style={{ color: "var(--sem-emerald-fg)" }}
                        >
                          <BiRupee size={13} />
                          {c.revenue.toLocaleString("en-IN")}
                        </span>
                      </td>
                      <td className="tabular text-right font-medium" style={{ color: "var(--text-secondary)" }}>
                        {c.uniqueUsers}
                      </td>
                      <td className="tabular text-right">
                        <span className="font-semibold" style={{ color: "var(--sem-violet-fg)" }}>{c.newUsers}</span>
                        <span className="mx-1" style={{ color: "var(--text-subtle)" }}>/</span>
                        <span className="font-semibold" style={{ color: "var(--accent-ink)" }}>{c.returningUsers}</span>
                      </td>
                      <td className="text-right">
                        <span className="tabular inline-flex items-center justify-end font-medium" style={{ color: "var(--text-secondary)" }}>
                          <BiRupee size={12} style={{ color: "var(--text-muted)" }} />
                          {c.aov.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      </td>
                    </tr>
                  );
                });
                })()
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
