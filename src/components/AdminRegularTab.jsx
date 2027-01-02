import { Suspense, useMemo, useState } from "react";
import { FiCheck } from "react-icons/fi";

// Analytics Components
import RegularDateFilter from "./RegularOrders/RegularDateFilter";
import OverviewDashboard from "./RegularOrders/OverviewDashboard";
import ExportReports from "./RegularOrders/ExportReports";
import CartDetailsExport from "./RegularOrders/CartDetailsExport";
import ConsoleSkeleton from "./ui/ConsoleSkeleton";
import { lazyWithRetry } from "../utils/lazyWithRetry";

const CustomersDashboard = lazyWithRetry(() => import("./RegularOrders/CustomersDashboard"));
const AnalyticsDashboard = lazyWithRetry(() => import("./RegularOrders/AnalyticsDashboard"));
const TransactionsLogDashboard = lazyWithRetry(() => import("./RegularOrders/TransactionsLogDashboard"));
const RegularOrderFormModal = lazyWithRetry(() => import("./RegularOrders/RegularOrderFormModal"));

import { useRegularAnalytics } from "../hooks/useRegularAnalytics";
import { getTodayString, getMonthStartString } from "../utils/dateUtils";
import { isWalkInOrder } from "../utils/orderPricing";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";

const SUB_TABS = ["Overview", "Customers", "Analytics", "Placed Orders", "Walk-Ins"];

export default function AdminRegularTab({ orders, registeredUserIds, totalRegisteredUsers = null, onAddOrder, onEditOrder, onDeleteOrder }) {
  const { permissions } = useHostelAuth();
  const canExport = Boolean(permissions?.canExportData);
  const [activeSubTab, setActiveSubTab] = useUrlState("sub", "Overview");
  const [localDateFrom, setLocalDateFrom] = useUrlState("from", () => getMonthStartString());
  const [localDateTo, setLocalDateTo] = useUrlState("to", () => getTodayString());

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState(null);
  const [toast, setToast] = useState("");

  // Compute B2C Overview/Analytics metrics over ALL non-test regular B2C orders (delivery + walk-in)
  // so December B2C revenue matches Overview, Analytics, Investor, and Manager identically.
  const { walkInOrders } = useMemo(() => {
    const wi = [];
    for (const o of orders || []) {
      if (isWalkInOrder(o)) wi.push(o);
    }
    return { walkInOrders: wi };
  }, [orders]);

  const analytics = useRegularAnalytics(orders || [], localDateFrom, localDateTo);
  const walkInAnalytics = useRegularAnalytics(walkInOrders, localDateFrom, localDateTo);

  const handleOpenEditModal = (order) => {
    setEditingOrder(order);
    setIsModalOpen(true);
  };

  const handleOpenAddModal = () => {
    setEditingOrder(null);
    setIsModalOpen(true);
  };

  const handleFormSubmit = async (finalOrder, isEdit) => {
    try {
      if (isEdit) {
        await onEditOrder?.(finalOrder);
        setToast("Order updated successfully!");
      } else {
        await onAddOrder?.(finalOrder);
        setToast("Order added successfully!");
      }
      setIsModalOpen(false);
    } catch (err) {
      setToast(`Failed to save order: ${err?.message || "Permission or network error"}`);
    }
    setTimeout(() => setToast(""), 3500);
  };

  const handleRangeChange = (from, to) => {
    setLocalDateFrom(from);
    setLocalDateTo(to);
  };

  return (
    <div className="space-y-5 console-font">
      {toast && (
        <div
          className="fixed top-5 right-5 z-[100] flex items-center gap-2.5 rounded-xl border px-4 py-3 backdrop-blur-md animate-slide-left"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--border-strong)",
            color: "var(--text-primary)",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full"
            style={{
              backgroundColor: "var(--sem-emerald-bg)",
              color: "var(--sem-emerald-fg)",
              border: "1px solid var(--sem-emerald-bd)",
            }}
          >
            <FiCheck size={12} />
          </span>
          <span className="text-[12.5px] font-semibold tracking-tight">{toast}</span>
        </div>
      )}

      {/* Hairline Sub-tab Underline Bar + Date Filter + Export Controls */}
      <div
        className="flex flex-col gap-3 border-b sm:flex-row sm:items-end sm:justify-between"
        style={{ borderColor: "var(--border-hairline)" }}
      >
        <div
          className="flex items-center gap-1 overflow-x-auto console-scroll -mb-px"
          role="tablist"
          aria-label="Regular order sections"
        >
          {SUB_TABS.map((tab) => {
            const active = activeSubTab === tab;
            const countBadge = tab === "Walk-Ins" ? (walkInAnalytics.totalOrdersCount ?? 0) : null;
            return (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveSubTab(tab)}
                className={`relative shrink-0 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-[13px] transition-colors ${
                  active
                    ? "border-[var(--accent)] font-semibold text-[var(--text-primary)]"
                    : "border-transparent font-medium text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                }`}
              >
                {tab}
                {countBadge !== null && countBadge > 0 && (
                  <span className="ml-1.5 inline-flex items-center rounded-full bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] font-semibold tabular text-[var(--text-secondary)]">
                    {countBadge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pb-2.5 sm:pb-2">
          <RegularDateFilter
            dateFrom={localDateFrom}
            dateTo={localDateTo}
            setDateFrom={setLocalDateFrom}
            setDateTo={setLocalDateTo}
            onRangeChange={handleRangeChange}
            compact
          />
          {canExport && <CartDetailsExport defaultFrom={localDateFrom} defaultTo={localDateTo} />}
          {canExport && <ExportReports analytics={analytics} />}
        </div>
      </div>

      {/* Tab Contents */}
      {activeSubTab === "Overview" && (
        <OverviewDashboard
          analytics={analytics}
          registeredUserIds={registeredUserIds}
          totalRegisteredUsers={totalRegisteredUsers}
        />
      )}
      {activeSubTab === "Customers" && (
        <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
          <CustomersDashboard analytics={analytics} lookbackLabel={analytics.lookbackLabel} />
        </Suspense>
      )}
      {activeSubTab === "Analytics" && (
        <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
          <AnalyticsDashboard analytics={analytics} />
        </Suspense>
      )}

      {activeSubTab === "Placed Orders" && (
        <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
          <TransactionsLogDashboard
            currentOrders={analytics.currentOrders}
            onAddOrder={onAddOrder ? handleOpenAddModal : undefined}
            onEditOrder={onEditOrder ? handleOpenEditModal : undefined}
            onDeleteOrder={onDeleteOrder}
          />
        </Suspense>
      )}

      {activeSubTab === "Walk-Ins" && (
        <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
          <TransactionsLogDashboard
            currentOrders={walkInAnalytics.currentOrders}
            onAddOrder={onAddOrder ? handleOpenAddModal : undefined}
            onEditOrder={onEditOrder ? handleOpenEditModal : undefined}
            onDeleteOrder={onDeleteOrder}
          />
        </Suspense>
      )}

      {/* Form Modal for Creating/Editing Orders */}
      {isModalOpen && (
        <Suspense fallback={null}>
          <RegularOrderFormModal
            isOpen={isModalOpen}
            onClose={() => setIsModalOpen(false)}
            initialOrder={editingOrder}
            onSubmit={handleFormSubmit}
          />
        </Suspense>
      )}
    </div>
  );
}
