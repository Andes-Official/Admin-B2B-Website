import { useMemo } from "react";
import { FiUsers, FiUserCheck, FiUserPlus, FiUserMinus, FiShoppingBag, FiActivity, FiTrendingUp, FiTrendingDown, FiMinus, FiAlertTriangle } from "react-icons/fi";
import { BiRupee } from "react-icons/bi";

// Small delta badge — green for positive, red for negative
function DeltaBadge({ current, previous }) {
  if (!previous || previous === 0) {
    if (!current || current === 0) return null;
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-black px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-700 mt-1">
        <FiTrendingUp size={8} /> New
      </span>
    );
  }
  const pct = ((current - previous) / previous) * 100;
  if (Math.abs(pct) < 0.5) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[9px] font-black px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-500 mt-1">
        <FiMinus size={8} /> 0%
      </span>
    );
  }
  const isPos = pct > 0;
  return (
    <span className={`inline-flex items-center gap-0.5 text-[9px] font-black px-1.5 py-0.5 rounded-md mt-1 ${
      isPos ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"
    }`}>
      {isPos ? <FiTrendingUp size={8} /> : <FiTrendingDown size={8} />}
      {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

export default function DashboardCards({ analytics }) {
  const prevOrdersCount = analytics.previousOrders?.length ?? 0;

  const cards = useMemo(() => [
    {
      title: "Total Orders",
      value: analytics.totalOrdersCount,
      icon: FiShoppingBag,
      color: "text-amber-600",
      bg: "bg-amber-50",
      delta: { current: analytics.totalOrdersCount, previous: prevOrdersCount },
    },
    {
      title: "Revenue",
      value: analytics.currentRevenue,
      icon: BiRupee,
      color: "text-emerald-600",
      bg: "bg-emerald-50",
      isCurrency: true,
      delta: { current: analytics.currentRevenue, previous: analytics.previousRevenue },
    },
    {
      title: "Active Users",
      value: analytics.activeUsersCount,
      icon: FiUserCheck,
      color: "text-emerald-600",
      bg: "bg-emerald-50",
    },
    {
      title: "New Users",
      value: analytics.newUsersCount,
      icon: FiUserPlus,
      color: "text-purple-600",
      bg: "bg-purple-50",
    },
    {
      title: "Retention Users",
      value: analytics.retentionUsersCount,
      icon: FiActivity,
      color: "text-indigo-600",
      bg: "bg-indigo-50",
    },
    {
      // "Unique Users" was identical to Active Users — replaced with Dormant Users
      title: "Dormant Users",
      value: analytics.dormantUsersCount,
      icon: FiAlertTriangle,
      color: "text-orange-600",
      bg: "bg-orange-50",
    },
    {
      title: "Lost Users",
      value: analytics.lostUsersCount,
      icon: FiUserMinus,
      color: "text-rose-600",
      bg: "bg-rose-50",
    },
    {
      title: "Total Users",
      value: analytics.totalUsersCount,
      icon: FiUsers,
      color: "text-blue-600",
      bg: "bg-blue-50",
    },
    {
      title: "KG Processed",
      value: analytics.currentKg.toFixed(1),
      icon: FiActivity,
      color: "text-cyan-600",
      bg: "bg-cyan-50",
      suffix: " KG",
    },
    {
      title: "Retention Rate",
      value: analytics.retentionRate.toFixed(1),
      icon: FiTrendingUp,
      color: "text-teal-600",
      bg: "bg-teal-50",
      suffix: "%",
    },
    {
      title: "Avg Order Value",
      value: analytics.aov.toFixed(2),
      icon: BiRupee,
      color: "text-blue-600",
      bg: "bg-blue-50",
      isCurrency: true,
    },
    {
      title: "Lifetime Value",
      value: analytics.clv.toFixed(0),
      icon: BiRupee,
      color: "text-violet-600",
      bg: "bg-violet-50",
      isCurrency: true,
    },
  ], [
    analytics.totalUsersCount, analytics.activeUsersCount, analytics.newUsersCount,
    analytics.retentionUsersCount, analytics.dormantUsersCount, analytics.lostUsersCount,
    analytics.totalOrdersCount, analytics.currentRevenue, analytics.currentKg,
    analytics.retentionRate, analytics.aov, analytics.clv,
    analytics.previousRevenue, prevOrdersCount,
  ]);

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4 mb-6">
      {cards.map((card, i) => (
        <div
          key={i}
          className="console-card p-4 rounded-2xl flex flex-col items-start hover:shadow-md transition-shadow"
        >
          <div className={`p-2 rounded-lg ${card.bg} ${card.color} mb-3`}>
            <card.icon size={18} />
          </div>
          <p className="text-[11px] font-black text-[var(--text-muted)] uppercase tracking-widest mb-1">{card.title}</p>
          <div className="flex items-center gap-1">
            {card.isCurrency && <BiRupee size={16} className="text-[var(--text-muted)]" />}
            <span className="text-xl font-black text-[var(--text-primary)] tracking-tight tabular">
              {typeof card.value === "number" ? card.value.toLocaleString() : card.value}
            </span>
            {card.suffix && <span className="text-[11px] font-bold text-[var(--text-muted)]">{card.suffix}</span>}
          </div>
          {card.delta && (
            <DeltaBadge current={card.delta.current} previous={card.delta.previous} />
          )}
        </div>
      ))}
    </div>
  );
}
