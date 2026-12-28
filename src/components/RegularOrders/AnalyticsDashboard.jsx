import { BiRupee } from "react-icons/bi";
import { RollingNumber } from "../ui";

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

  return (
    <div className="space-y-5 console-font">
      {/* Revenue & Order Stats */}
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="console-card p-5">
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
              <span
                className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--sem-emerald-fg)" }}
              >
                Total Revenue
              </span>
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
              <span
                className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--text-muted)" }}
              >
                Average Order Value
              </span>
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
              <span
                className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--text-muted)" }}
              >
                Avg Revenue Per User
              </span>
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
              <span
                className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--text-muted)" }}
              >
                Revenue Per KG
              </span>
              <div
                className="font-display flex items-center text-[20px] font-bold tracking-[-0.02em]"
                style={{ color: "var(--text-primary)" }}
              >
                <RollingNumber value={analytics.revenuePerKg} prefix="₹" formatINR decimals={0} />
              </div>
            </div>
          </div>
        </div>

        <div className="console-card p-5">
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
              <span
                className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: "var(--sem-emerald-fg)" }}
              >
                Completed
              </span>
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
      <div className="console-card overflow-hidden">
        <div className="border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
          <h3
            className="font-display text-[14.5px] font-semibold tracking-[-0.015em]"
            style={{ color: "var(--text-primary)" }}
          >
            Customer Retention
          </h3>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x" style={{ borderColor: "var(--border-hairline)" }}>
          <div className="flex flex-col items-center justify-center px-5 py-6 text-center" style={{ borderColor: "var(--border-hairline)" }}>
            <span
              className="font-display tabular text-[30px] font-bold tracking-[-0.03em]"
              style={{ color: "var(--accent-ink)" }}
            >
              {analytics.retentionRate.toFixed(1)}%
            </span>
            <span
              className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.05em]"
              style={{ color: "var(--text-muted)" }}
            >
              Retention Rate
            </span>
          </div>
          <div className="flex flex-col items-center justify-center px-5 py-6 text-center" style={{ borderColor: "var(--border-hairline)" }}>
            <span
              className="font-display tabular text-[30px] font-bold tracking-[-0.03em]"
              style={{ color: "var(--sem-violet-fg)" }}
            >
              {analytics.repeatPurchaseRate.toFixed(1)}%
            </span>
            <span
              className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.05em]"
              style={{ color: "var(--text-muted)" }}
            >
              Repeat Purchase %
            </span>
          </div>
          <div className="flex flex-col items-center justify-center px-5 py-6 text-center" style={{ borderColor: "var(--border-hairline)" }}>
            <div
              className="font-display tabular flex items-center text-[30px] font-bold tracking-[-0.03em]"
              style={{ color: "var(--sem-emerald-fg)" }}
            >
              <BiRupee size={24} />
              {analytics.clv.toFixed(0)}
            </div>
            <span
              className="mt-1 text-[10.5px] font-semibold uppercase tracking-[0.05em]"
              style={{ color: "var(--text-muted)" }}
            >
              Customer LTV
            </span>
          </div>
        </div>
      </div>

      {/* Channel-Wise Analytics */}
      <div className="console-card overflow-hidden">
        <div className="border-b px-5 py-3.5" style={{ borderColor: "var(--border-hairline)" }}>
          <h3
            className="font-display text-[14.5px] font-semibold tracking-[-0.015em]"
            style={{ color: "var(--text-primary)" }}
          >
            Channel-Wise Performance
          </h3>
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
                activeChannels.map((c) => {
                  const pct = Math.max(2, Math.round(((Number(c.revenue) || 0) / maxChannelRevenue) * 100));
                  return (
                    <tr key={c.channel}>
                      <td className="font-semibold" style={{ color: "var(--text-primary)" }}>
                        {c.channel}
                      </td>
                      <td className="w-[180px]">
                        <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ backgroundColor: "var(--bg-surface-2)" }}>
                          <div
                            className="h-full rounded-full transition-all duration-300"
                            style={{ width: `${pct}%`, backgroundColor: "var(--accent)" }}
                          />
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
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
