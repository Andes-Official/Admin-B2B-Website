import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { FiArrowRight, FiArrowUpRight, FiAlertCircle } from "react-icons/fi";
import { useStore } from "../../context/StoreContext";
import { useTheme } from "../../context/ThemeContext";
import { EChartCard, RollingNumber, StatusPill } from "../ui";
import { computeCanonicalAnalytics, dayDiffIst } from "../../utils/canonicalAnalytics";

const inr = (n) =>
  `₹${Math.round(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-IN")}`;

/**
 * Verdict-first Executive Overview powered by `canonicalAnalytics.js`
 * so totals, Rev/kg, and counts reconcile 100% with the 6-tab Analytics workspace.
 *
 * Keeps props compatibility with existing AdminDashboard callers:
 * `{ orders, daysInRange, dateFrom, setDateFrom, dateTo, setDateTo, onGo }`.
 */
export default function AdminOverviewTab({
  orders = [],
  catalog = [],
  daysInRange,
  dateFrom,
  dateTo,
  onGo,
}) {
  const navigate = useNavigate();
  const { activeStoreId, getManagerPortalUrl } = useStore();
  const { isDark } = useTheme();

  const effectivePeriodDays = useMemo(() => {
    if (dateFrom && dateTo && dateFrom <= dateTo) {
      return Math.max(1, dayDiffIst(dateFrom, dateTo) + 1);
    }
    return Number(daysInRange) > 0 ? Number(daysInRange) : 30;
  }, [dateFrom, dateTo, daysInRange]);

  const data = useMemo(
    () =>
      computeCanonicalAnalytics({
        orders,
        catalog,
        periodDays: effectivePeriodDays,
        customFrom: dateFrom && dateTo && dateFrom <= dateTo ? dateFrom : null,
        customTo: dateFrom && dateTo && dateFrom <= dateTo ? dateTo : null,
        storeId: activeStoreId || "all",
        excludeTestOrders: true,
        excludeTestRiders: true,
      }),
    [orders, catalog, effectivePeriodDays, dateFrom, dateTo, activeStoreId]
  );

  const { kpis, stores, channels, exceptions, cx } = data;

  const channelChartOption = useMemo(() => {
    const active = [...channels].sort((a, b) => a.netRevenue - b.netRevenue || a.placed - b.placed);
    if (!active.some((c) => c.netRevenue > 0 || c.placed > 0)) return null;
    const barColor = isDark ? "#38bdf8" : "#0ea5e9";
    return {
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const row = active[idx];
          return `${row.channel}<br/>Revenue: <b>${inr(row.netRevenue)}</b><br/>Orders: ${row.placed} placed (${row.delivered} delivered)`;
        },
      },
      grid: { left: 10, right: 24, top: 10, bottom: 10, containLabel: true },
      xAxis: {
        type: "value",
        axisLabel: {
          formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`),
        },
      },
      yAxis: {
        type: "category",
        data: active.map((c) => c.channel),
      },
      series: [
        {
          name: "Net revenue",
          type: "bar",
          barMaxWidth: 18,
          data: active.map((c) => c.netRevenue),
          itemStyle: { color: barColor, borderRadius: [0, 4, 4, 0] },
        },
      ],
    };
  }, [channels, isDark]);

  const handleExceptionClick = (target) => {
    if (target === "issues") {
      if (typeof onGo === "function") onGo("issues");
      else navigate("/admin", { state: { initialTab: "issues" } });
      return;
    }
    if (target === "ledger-overdue") {
      navigate("/admin/analytics?tab=ledger&filter=overdue");
      return;
    }
    if (target === "ledger-unpaid") {
      navigate("/admin/analytics?tab=ledger&filter=unpaid");
      return;
    }
    if (target === "zones") {
      navigate("/admin/analytics?tab=riders");
      return;
    }
    if (target === "leakage") {
      navigate("/admin/analytics?tab=orders");
      return;
    }
    navigate("/admin/analytics");
  };

  return (
    <div className="min-w-0 space-y-5 console-font">
      {/* 4 RollingNumber KPI Tiles */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="console-card p-4 sm:p-5">
          <p className="text-[12px] font-medium text-[var(--text-muted)]">Net revenue</p>
          <div className="mt-2 font-display text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)] sm:text-[28px]">
            <RollingNumber value={kpis.netRevenue} prefix="₹" formatINR />
          </div>
          <p className="tabular mt-2 text-[12px] font-medium text-[var(--text-secondary)]">
            {inr(kpis.revPerKg)}/kg · {kpis.deliveredWeightKg.toFixed(1)} kg delivered
          </p>
        </div>

        <div className="console-card p-4 sm:p-5">
          <p className="text-[12px] font-medium text-[var(--text-muted)]">Orders placed</p>
          <div className="mt-2 font-display text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)] sm:text-[28px]">
            <RollingNumber value={kpis.ordersPlaced} formatINR />
          </div>
          <p className="tabular mt-2 text-[12px] font-medium text-[var(--text-secondary)]">
            {kpis.ordersDeltaPct !== null ? (
              <>
                <span className={kpis.ordersDeltaPct >= 0 ? "text-[var(--sem-emerald-fg)]" : "text-[var(--sem-rose-fg)]"}>
                  {kpis.ordersDeltaPct >= 0 ? "+" : ""}
                  {kpis.ordersDeltaPct.toFixed(1)}%
                </span>{" "}
                vs prior · {kpis.deliveryRatePct}% delivered
              </>
            ) : (
              `${kpis.ordersDelivered} delivered · ${kpis.ordersCancelled} cancelled`
            )}
          </p>
        </div>

        <div className="console-card p-4 sm:p-5">
          <p className="text-[12px] font-medium text-[var(--text-muted)]">Overdue / in-flight</p>
          <div className="mt-2 font-display text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)] sm:text-[28px]">
            <RollingNumber value={kpis.ordersOverdue} formatINR />
          </div>
          <p className="tabular mt-2 text-[12px] font-medium text-[var(--text-secondary)]">
            {kpis.ordersOpen} open order{kpis.ordersOpen === 1 ? "" : "s"} active
          </p>
        </div>

        <div className="console-card p-4 sm:p-5">
          <p className="text-[12px] font-medium text-[var(--text-muted)]">Open issues</p>
          <div className="mt-2 font-display text-[26px] font-bold leading-none tracking-[-0.025em] text-[var(--text-primary)] sm:text-[28px]">
            <RollingNumber value={cx.openIssuesAllTime} formatINR />
          </div>
          <p className="tabular mt-2 text-[12px] font-medium text-[var(--text-secondary)]">
            {cx.totalIssues} logged in period · {cx.rewashCount} rewash
          </p>
        </div>
      </div>

      {/* Side-by-side Store Health Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {stores.map((st) => {
          const isDarkStore = st.type === "dark_store";
          return (
            <section key={st.id} className="console-card flex flex-col justify-between p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-display text-[15.5px] font-bold text-[var(--text-primary)]">
                    {st.name}
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    {data.meta.start} to {data.meta.end} (IST)
                  </p>
                </div>
                <a
                  href={getManagerPortalUrl({
                    tab: isDarkStore ? "floor" : "counter",
                    storeId: st.id,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="console-btn-secondary shrink-0 !px-3 !py-1.5 !text-[12px]"
                >
                  {isDarkStore ? "Open Floor Blueprint" : "Open Outlet Counter"}
                  <FiArrowUpRight size={13} />
                </a>
              </div>

              <div className="mt-5 grid grid-cols-2 gap-4 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-4">
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">Net rev</p>
                  <p className="tabular mt-1 text-[16px] font-bold text-[var(--text-primary)]">{inr(st.revenue)}</p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">Rev/kg</p>
                  <p className="tabular mt-1 text-[16px] font-bold text-[var(--text-primary)]">
                    {st.revPerKg ? inr(st.revPerKg) : "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">Open</p>
                  <p className="tabular mt-1 text-[16px] font-bold text-[var(--text-primary)]">{st.open}</p>
                </div>
                <div>
                  <p className="text-[11px] font-medium text-[var(--text-muted)]">Paid share</p>
                  <p className="tabular mt-1 text-[16px] font-bold text-[var(--text-primary)]">
                    {st.delivered > 0 ? `${st.paidSharePct.toFixed(0)}%` : "—"}
                  </p>
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {/* Priority Exception Queue + 7-Channel Revenue Chart */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="console-card flex min-w-0 flex-col lg:col-span-5">
          <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
            <h2 className="font-display text-[15px] font-bold text-[var(--text-primary)]">
              Priority exception queue
            </h2>
            {exceptions.length > 0 && (
              <StatusPill label={`${exceptions.length} active`} tone={exceptions.some((e) => e.severity === "critical") ? "rose" : "amber"} size="xs" />
            )}
          </div>
          {exceptions.length === 0 ? (
            <div className="flex flex-1 items-center justify-center px-5 py-10 text-center text-[13px] text-[var(--text-muted)]">
              No live exceptions detected for this period.
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border-hairline)]">
              {exceptions.map((exc) => (
                <li key={exc.id}>
                  <button
                    type="button"
                    onClick={() => handleExceptionClick(exc.target)}
                    className="flex w-full items-start justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <FiAlertCircle
                          size={14}
                          className={
                            exc.severity === "critical"
                              ? "shrink-0 text-[var(--sem-rose-fg)]"
                              : exc.severity === "warning"
                                ? "shrink-0 text-[var(--sem-amber-fg)]"
                                : "shrink-0 text-[var(--accent-ink)]"
                          }
                        />
                        <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                          {exc.title}
                        </span>
                      </div>
                      <p className="mt-1 pl-[22px] text-[12px] text-[var(--text-muted)]">
                        {exc.detail}
                      </p>
                    </div>
                    <span className="shrink-0 self-center text-[12px] font-semibold text-[var(--accent-ink)]">
                      {exc.actionLabel}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <div className="min-w-0 lg:col-span-7">
          <EChartCard
            title="7-channel net revenue"
            subtitle={`Reconciled with Analytics · ${data.meta.start} to ${data.meta.end}`}
            option={channelChartOption}
            height={285}
            empty={!channelChartOption}
            emptyText="No delivered revenue recorded in this period."
            actions={
              <button
                type="button"
                onClick={() => navigate("/admin/analytics")}
                className="console-btn-primary !px-3 !py-1.5 !text-[12px]"
              >
                Open 6-Tab Analytics
                <FiArrowRight size={13} />
              </button>
            }
          />
        </div>
      </div>
    </div>
  );
}
