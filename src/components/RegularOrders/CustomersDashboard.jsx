import { useDeferredValue, useState, useMemo, useEffect } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { BiRupee } from "react-icons/bi";
import {
  FiUsers,
  FiInfo,
  FiSearch,
  FiX,
  FiDatabase,
  FiCalendar,
  FiPackage,
  FiChevronRight,
  FiChevronDown,
  FiMapPin,
  FiClock,
  FiFileText,
  FiChevronLeft,
  FiSmartphone,
  FiGlobe,
  FiHelpCircle,
} from "react-icons/fi";
import {
  FaWhatsapp,
  FaGoogle,
  FaInstagram,
  FaBullhorn,
  FaStore,
} from "react-icons/fa6";
import EmptyState from "../Shared/EmptyState";
import { StatusPill } from "../ui";
import {
  ACQUISITION_SOURCES,
  ACQUISITION_SOURCE_LIST,
  subscribeCustomerSources,
  saveCustomerAcquisitionSource,
} from "../../api/customerAcquisitionApi";

function SourceIcon({ source, size = 13 }) {
  switch (source) {
    case ACQUISITION_SOURCES.WHATSAPP:
      return <FaWhatsapp size={size} className="text-[#25D366]" />;
    case ACQUISITION_SOURCES.APP:
      return <FiSmartphone size={size} style={{ color: "var(--accent)" }} />;
    case ACQUISITION_SOURCES.WORD_OF_MOUTH:
      return <FiUsers size={size} className="text-[#A855F7]" />;
    case ACQUISITION_SOURCES.GOOGLE_SEARCH:
      return <FaGoogle size={size} className="text-[#EA4335]" />;
    case ACQUISITION_SOURCES.GOOGLE_MAPS:
      return <FiMapPin size={size} className="text-[#10B981]" />;
    case ACQUISITION_SOURCES.INSTAGRAM:
      return <FaInstagram size={size} className="text-[#E1306C]" />;
    case ACQUISITION_SOURCES.WEBSITE:
      return <FiGlobe size={size} className="text-[#06B6D4]" />;
    case ACQUISITION_SOURCES.WALK_IN:
      return <FaStore size={size} className="text-[#F59E0B]" />;
    case ACQUISITION_SOURCES.PAID_ADS:
      return <FaBullhorn size={size} className="text-[#EC4899]" />;
    default:
      return <FiHelpCircle size={size} style={{ color: "var(--text-muted)" }} />;
  }
}

function customerTypeTone(userType) {
  if (userType === "New") return "emerald";
  if (userType === "Reactivated") return "violet";
  return "amber";
}

function orderStatusTone(status) {
  if (status === "Delivered" || status === "Pickup Done") return "emerald";
  if (status === "Cancelled") return "rose";
  return "amber";
}

/* ──────────────────────────────────────────────────────────────────────────────
 * CustomerHistoryModal
 * ────────────────────────────────────────────────────────────────────────────── */
function CustomerHistoryModal({ user, initialSource, onClose, onSourceUpdated }) {
  const [expandedOrderId, setExpandedOrderId] = useState(null);
  const [currentSource, setCurrentSource] = useState(initialSource || user?.acquisitionSource || "Other / Unknown");
  const [isSavingSource, setIsSavingSource] = useState(false);
  const [sourceSavedMessage, setSourceSavedMessage] = useState(false);

  useEffect(() => {
    if (initialSource) setCurrentSource(initialSource);
  }, [initialSource]);

  const handleSourceChange = async (e) => {
    const newSource = e.target.value;
    setCurrentSource(newSource);
    setIsSavingSource(true);
    try {
      await saveCustomerAcquisitionSource(user.phone || user.id, newSource, {
        customerName: user.name,
      });
      onSourceUpdated?.(user.phone || user.id, newSource);
      setSourceSavedMessage(true);
      setTimeout(() => setSourceSavedMessage(false), 2000);
    } catch (err) {
      console.error("Failed to update acquisition source:", err);
    } finally {
      setIsSavingSource(false);
    }
  };

  // Sort orders newest → oldest by full timestamp ms so same-day orders stay ordered accurately
  const sortedOrders = useMemo(() => {
    if (!user?.orders) return [];
    const toTs = (o) => {
      const raw = o.createdAtRaw || o.orderTimestamp || o.createdAt || o.date;
      if (!raw) return 0;
      if (typeof raw === "number") return raw < 1e12 ? raw * 1000 : raw;
      if (typeof raw?.toMillis === "function") return raw.toMillis();
      if (typeof raw?.toDate === "function") return raw.toDate().getTime();
      if (typeof raw === "object" && Number.isFinite(raw.seconds)) return raw.seconds * 1000;
      const ms = Date.parse(String(raw));
      return Number.isNaN(ms) ? 0 : ms;
    };
    return [...user.orders].sort((a, b) => toTs(b) - toTs(a) || String(b.date || "").localeCompare(String(a.date || "")));
  }, [user?.orders]);

  // Group by month for visual separation (e.g., "August 2026", "July 2026")
  const groupedByMonth = useMemo(() => {
    const groups = {};
    sortedOrders.forEach((order) => {
      const d = order.date ? new Date(order.date) : null;
      const key =
        d && !isNaN(d)
          ? d.toLocaleString("en-US", { month: "long", year: "numeric" })
          : "Unknown Date";
      if (!groups[key]) groups[key] = [];
      groups[key].push(order);
    });
    return Object.entries(groups);
  }, [sortedOrders]);

  if (!user) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 console-font" onClick={onClose}>
      <div
        className="absolute inset-0 backdrop-blur-sm"
        style={{ backgroundColor: "var(--bg-overlay)" }}
      />
      <div
        className="relative flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border animate-slide-up"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="flex-shrink-0 border-b p-5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2
                className="font-display truncate text-[17px] font-semibold tracking-[-0.02em]"
                style={{ color: "var(--text-primary)" }}
              >
                {user.name}
              </h2>
              <p className="tabular mt-0.5 text-[12.5px] font-medium" style={{ color: "var(--text-muted)" }}>
                {user.phone}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close modal"
              className="console-btn-secondary h-8 w-8 shrink-0 p-0"
            >
              <FiX size={16} />
            </button>
          </div>

          {/* Summary KPIs */}
          <div
            className="mt-4 grid grid-cols-3 overflow-hidden rounded-xl border"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: "var(--bg-surface-2)",
            }}
          >
            <div className="flex items-center gap-1.5 px-3 py-2.5 border-r" style={{ borderColor: "var(--border-hairline)" }}>
              <FiPackage size={13} style={{ color: "var(--accent)" }} className="shrink-0" />
              <span className="tabular text-[12px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {user.totalOrders} orders
              </span>
            </div>
            <div className="flex items-center gap-0.5 px-3 py-2.5 border-r" style={{ borderColor: "var(--border-hairline)" }}>
              <BiRupee size={13} style={{ color: "var(--sem-emerald-fg)" }} className="shrink-0" />
              <span className="tabular text-[12px] font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                {(user.totalRevenue || 0).toLocaleString("en-IN")}
              </span>
            </div>
            <div className="flex items-center gap-1.5 px-3 py-2.5 min-w-0">
              <FiCalendar size={12} style={{ color: "var(--text-muted)" }} className="shrink-0" />
              <span className="tabular truncate text-[11px] font-medium" style={{ color: "var(--text-secondary)" }}>
                {user.firstOrderDate || "—"}
              </span>
            </div>
          </div>

          {/* Customer Profile Attributes: Type & Acquisition Source */}
          <div
            className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3.5 text-xs"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-center gap-2">
              <span
                className="text-[10.5px] font-semibold uppercase tracking-[0.04em]"
                style={{ color: "var(--text-muted)" }}
              >
                Type
              </span>
              <StatusPill tone={customerTypeTone(user.customerType || "Existing")} label={user.customerType || "Existing"} size="xs" />
            </div>

            <div className="flex items-center gap-2">
              <span
                className="text-[10.5px] font-semibold uppercase tracking-[0.04em]"
                style={{ color: "var(--text-muted)" }}
              >
                Acquisition
              </span>
              <select
                value={currentSource}
                onChange={handleSourceChange}
                disabled={isSavingSource}
                className="console-input w-auto py-1 pl-2.5 pr-7 text-[11.5px]"
              >
                {ACQUISITION_SOURCE_LIST.map((src) => (
                  <option key={src} value={src}>{src}</option>
                ))}
              </select>
              {sourceSavedMessage && (
                <span className="text-[11px] font-semibold animate-fade-in" style={{ color: "var(--sem-emerald-fg)" }}>
                  Saved
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Order Timeline — scrollable */}
        <div className="flex-1 overflow-y-auto p-5 console-scroll">
          {groupedByMonth.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12" style={{ color: "var(--text-subtle)" }}>
              <FiPackage size={28} />
              <p className="mt-3 text-[12.5px] font-medium">No orders found</p>
            </div>
          ) : (
            <div className="space-y-5">
              {groupedByMonth.map(([monthLabel, orders]) => (
                <div key={monthLabel}>
                  <h4
                    className="mb-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {monthLabel}
                  </h4>
                  <div className="space-y-2">
                    {orders.map((order, idx) => {
                      const orderKey = order.id || idx;
                      const isExpanded = expandedOrderId === orderKey;

                      return (
                        <div
                          key={orderKey}
                          className="overflow-hidden rounded-xl border transition-colors"
                          style={{
                            backgroundColor: "var(--bg-surface-2)",
                            borderColor: isExpanded ? "var(--accent-border)" : "var(--border-hairline)",
                          }}
                        >
                          <div
                            onClick={() => setExpandedOrderId(isExpanded ? null : orderKey)}
                            className="flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-surface-hover)]"
                          >
                            <div className="flex min-w-0 items-center gap-3">
                              <div
                                className="h-2 w-2 shrink-0 rounded-full"
                                style={{ backgroundColor: "var(--accent)" }}
                              />
                              <div className="min-w-0">
                                <p className="tabular text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                                  {order.date || "No date"}
                                </p>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                  <span
                                    className="rounded border px-1.5 py-[1px] text-[10px] font-medium"
                                    style={{
                                      backgroundColor: "var(--accent-soft)",
                                      borderColor: "var(--accent-border)",
                                      color: "var(--accent-ink)",
                                    }}
                                  >
                                    {order.orderChannel || order.channel || "App"}
                                  </span>
                                  <span
                                    className="rounded border px-1.5 py-[1px] text-[10px] font-medium"
                                    style={{
                                      backgroundColor: "var(--bg-surface)",
                                      borderColor: "var(--border-hairline)",
                                      color: "var(--text-secondary)",
                                    }}
                                  >
                                    {currentSource}
                                  </span>
                                  {order.status && (
                                    <StatusPill tone={orderStatusTone(order.status)} label={order.status} size="xs" />
                                  )}
                                  {order.weight > 0 && (
                                    <span className="tabular text-[10px] font-medium" style={{ color: "var(--text-muted)" }}>
                                      {order.weight} kg
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-2.5">
                              <span
                                className="tabular inline-flex items-center text-[13px] font-semibold"
                                style={{ color: "var(--text-primary)" }}
                              >
                                <BiRupee size={13} />
                                {(order.amount || 0).toLocaleString("en-IN")}
                              </span>
                              <FiChevronDown
                                size={15}
                                className={`transition-transform duration-150 ${isExpanded ? "rotate-180" : ""}`}
                                style={{ color: isExpanded ? "var(--accent)" : "var(--text-muted)" }}
                              />
                            </div>
                          </div>

                          {isExpanded && (
                            <div
                              className="space-y-3 border-t px-3.5 py-3 text-[12px]"
                              style={{
                                borderColor: "var(--border-hairline)",
                                backgroundColor: "var(--bg-surface)",
                              }}
                            >
                              {order.address && (
                                <div className="flex gap-2" style={{ color: "var(--text-secondary)" }}>
                                  <FiMapPin size={13} className="mt-0.5 shrink-0" style={{ color: "var(--text-muted)" }} />
                                  <span>{order.address}</span>
                                </div>
                              )}

                              <div className="grid grid-cols-2 gap-3">
                                {(order.pickupDate || order.deliveryDate) && (
                                  <div className="flex gap-2" style={{ color: "var(--text-secondary)" }}>
                                    <FiClock size={13} className="mt-0.5 shrink-0" style={{ color: "var(--text-muted)" }} />
                                    <div>
                                      {order.pickupDate && (
                                        <p className="tabular">
                                          <span style={{ color: "var(--text-muted)" }}>Pickup:</span> {order.pickupDate}
                                        </p>
                                      )}
                                      {order.deliveryDate && (
                                        <p className="tabular">
                                          <span style={{ color: "var(--text-muted)" }}>Delivery:</span> {order.deliveryDate}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                )}

                                {order.service && (
                                  <div className="flex gap-2" style={{ color: "var(--text-secondary)" }}>
                                    <FiFileText size={13} className="mt-0.5 shrink-0" style={{ color: "var(--text-muted)" }} />
                                    <div>
                                      <p className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>Service / Items</p>
                                      <p className="font-medium" style={{ color: "var(--text-primary)" }}>{order.service}</p>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {order.details && order.details.length > 0 && (
                                <div
                                  className="border-t border-dashed pt-2.5"
                                  style={{ borderColor: "var(--border-hairline)" }}
                                >
                                  <p
                                    className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.05em]"
                                    style={{ color: "var(--text-muted)" }}
                                  >
                                    Breakdown
                                  </p>
                                  <div className="space-y-1">
                                    {order.details.map((item, i) => (
                                      <div key={i} className="flex justify-between gap-2" style={{ color: "var(--text-secondary)" }}>
                                        <span>
                                          {item.name} {item.quantity ? `(x${item.quantity})` : ""} {item.weight ? `(${item.weight}kg)` : ""}
                                        </span>
                                        <span className="tabular font-medium" style={{ color: "var(--text-primary)" }}>₹{item.amount}</span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}

                              <div
                                className="flex items-center justify-between border-t pt-2.5 text-[10.5px]"
                                style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}
                              >
                                <span className="font-mono">ID: {order.id || "N/A"}</span>
                                {order.category && <span>{order.category}</span>}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ──────────────────────────────────────────────────────────────────────────────
 * CustomersDashboard
 * ────────────────────────────────────────────────────────────────────────────── */
export default function CustomersDashboard({ analytics, lookbackLabel }) {
  const [activeSubTab, setActiveSubTab] = useState("New");
  const isDesktop = useMediaQuery("(min-width: 768px)", true);
  const [searchQuery, setSearchQuery] = useState("");
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [selectedUser, setSelectedUser] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [customerSourcesMap, setCustomerSourcesMap] = useState(new Map());
  const itemsPerPage = 50;

  useEffect(() => {
    const unsub = subscribeCustomerSources(setCustomerSourcesMap);
    return () => unsub?.();
  }, []);

  const tabs = useMemo(
    () => [
      { id: "New", label: `New Users`, count: analytics.newUsersCount },
      { id: "Active", label: `Active Users`, count: analytics.activeUsersCount },
      { id: "Retention", label: `Retention`, count: analytics.retentionUsersCount },
      { id: "Lost", label: `Lost Users`, count: analytics.lostUsersCount },
      { id: "AllDB", label: `All Database`, count: analytics.allTimeUsersList?.length || analytics.totalUsersCount || 0 },
    ],
    [analytics.newUsersCount, analytics.activeUsersCount, analytics.retentionUsersCount, analytics.lostUsersCount, analytics.allTimeUsersList, analytics.totalUsersCount]
  );

  const rawData = useMemo(() => {
    switch (activeSubTab) {
      case "New":       return analytics.newUsers;
      case "Active":    return analytics.activeUsersList;
      case "Retention": return analytics.retentionUsers;
      case "Lost":      return analytics.lostUsers;
      case "AllDB":     return analytics.allTimeUsersList || [];
      default:          return [];
    }
  }, [activeSubTab, analytics.newUsers, analytics.activeUsersList, analytics.retentionUsers, analytics.lostUsers, analytics.allTimeUsersList]);

  const data = useMemo(() => {
    if (!deferredSearchQuery.trim()) return rawData;
    const q = deferredSearchQuery.toLowerCase().trim();
    return rawData.filter(
      (user) =>
        (user.name || "").toLowerCase().includes(q) ||
        (user.phone || "").toLowerCase().includes(q)
    );
  }, [rawData, deferredSearchQuery]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, activeSubTab]);

  const totalPages = Math.ceil(data.length / itemsPerPage);
  const paginatedData = useMemo(() => {
    const startIndex = (currentPage - 1) * itemsPerPage;
    return data.slice(startIndex, startIndex + itemsPerPage);
  }, [data, currentPage]);

  const handleTabChange = (tabId) => {
    setActiveSubTab(tabId);
    setSearchQuery("");
    setCurrentPage(1);
  };

  const bannerConfig = {
    Lost: {
      bg: "var(--sem-amber-bg)",
      bd: "var(--sem-amber-bd)",
      fg: "var(--sem-amber-fg)",
      icon: FiInfo,
      content: (
        <>
          <strong className="font-semibold">Lost customers</strong> ordered within the{" "}
          <strong className="font-semibold">{lookbackLabel || "recent lookback window"}</strong> before this period,
          but placed no orders during the selected period. Adjust the date range to see a different cohort.
        </>
      ),
    },
    New: {
      bg: "var(--accent-soft)",
      bd: "var(--accent-border)",
      fg: "var(--accent-ink)",
      icon: FiInfo,
      content: (
        <>
          <strong className="font-semibold">New customers</strong> placed their first ever order during the selected period.
        </>
      ),
    },
    Retention: {
      bg: "var(--sem-emerald-bg)",
      bd: "var(--sem-emerald-bd)",
      fg: "var(--sem-emerald-fg)",
      icon: FiInfo,
      content: (
        <>
          <strong className="font-semibold">Retention customers</strong> ordered in both the previous period and the current period — they came back.
        </>
      ),
    },
    AllDB: {
      bg: "var(--sem-violet-bg)",
      bd: "var(--sem-violet-bd)",
      fg: "var(--sem-violet-fg)",
      icon: FiDatabase,
      content: (
        <>
          <strong className="font-semibold">All Database</strong> — Every customer who has ever placed an order, regardless of date filter. Click any customer to inspect full order history.
        </>
      ),
    },
  };

  const activeBanner = bannerConfig[activeSubTab];

  return (
    <div className="console-card mb-6 overflow-hidden console-font">
      <div className="border-b px-4 pt-4 pb-3 sm:px-5 sm:pt-5" style={{ borderColor: "var(--border-hairline)" }}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3
              className="font-display text-[15px] font-semibold tracking-[-0.015em]"
              style={{ color: "var(--text-primary)" }}
            >
              Customer Database
            </h3>
            <p className="mt-0.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              Click any row to open order timeline and update acquisition channel.
            </p>
          </div>

          <div className="relative w-full sm:w-64">
            <FiSearch
              size={13}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
              style={{ color: "var(--text-muted)" }}
            />
            <input
              type="text"
              placeholder="Search name or phone…"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              className="console-input py-1.5 pl-8 pr-8 text-[12.5px]"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  setSearchQuery("");
                  setCurrentPage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2"
                style={{ color: "var(--text-muted)" }}
              >
                <FiX size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Hairline cohort tabs */}
        <div
          className="mt-4 -mb-3 flex items-center gap-1 overflow-x-auto border-t pt-1 console-scroll"
          style={{ borderColor: "var(--border-hairline)" }}
          role="tablist"
        >
          {tabs.map((tab) => {
            const isActive = activeSubTab === tab.id;
            const accentColor = tab.id === "AllDB" ? "var(--sem-violet-fg)" : "var(--accent)";
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleTabChange(tab.id)}
                className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-3 py-2 text-[12.5px] transition-colors"
                style={{
                  borderBottomColor: isActive ? accentColor : "transparent",
                  color: isActive ? "var(--text-primary)" : "var(--text-muted)",
                  fontWeight: isActive ? 600 : 500,
                }}
              >
                {tab.id === "AllDB" && <FiDatabase size={12} />}
                <span>{tab.label}</span>
                <span
                  className="tabular rounded px-1.5 py-[1px] text-[10.5px] font-semibold"
                  style={
                    isActive
                      ? { backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }
                      : { backgroundColor: "var(--bg-surface-2)", color: "var(--text-muted)" }
                  }
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Contextual banner & search count */}
      {(activeBanner || searchQuery) && (
        <div className="space-y-2 px-4 pt-3.5 sm:px-5">
          {activeBanner && (
            <div
              className="flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-[12px] leading-relaxed"
              style={{
                backgroundColor: activeBanner.bg,
                borderColor: activeBanner.bd,
                color: activeBanner.fg,
              }}
            >
              <activeBanner.icon size={14} className="mt-0.5 shrink-0" />
              <p>{activeBanner.content}</p>
            </div>
          )}
          {searchQuery && (
            <p className="tabular text-[11.5px] font-medium" style={{ color: "var(--text-muted)" }}>
              {data.length} result{data.length !== 1 ? "s" : ""} for “{searchQuery}”
            </p>
          )}
        </div>
      )}

      {/* Desktop Table (mounted only on desktop to avoid 2x DOM bloat) */}
      {isDesktop && (
      <div className="console-table-wrap mt-2">
        <table className="console-table min-w-[920px]">
          <thead>
            <tr>
              <th>Customer</th>
              <th>Contact</th>
              <th>Type</th>
              <th>Acquisition Source</th>
              <th className="!text-right">Orders</th>
              <th className="!text-right">Revenue</th>
              <th className="!text-right">First Order</th>
              <th className="!text-right">Last Order</th>
              {activeSubTab === "Lost" && <th className="!text-right">Days Since</th>}
            </tr>
          </thead>
          <tbody>
            {data.length === 0 ? (
              <tr>
                <td colSpan={activeSubTab === "Lost" ? 9 : 8} className="py-12">
                  <EmptyState
                    icon={FiUsers}
                    title={searchQuery ? `No results for "${searchQuery}"` : `No ${activeSubTab === "AllDB" ? "" : activeSubTab} Users Found`}
                    message={
                      searchQuery
                        ? "Try a different name or phone number."
                        : activeSubTab === "Lost"
                          ? `No customers who ordered in the ${lookbackLabel || "lookback window"} were absent this period. Great retention!`
                          : activeSubTab === "AllDB"
                            ? "No customers in the database yet."
                            : "Try adjusting the date range."
                    }
                  />
                </td>
              </tr>
            ) : (
              paginatedData.map((user, i) => {
                const userSource = customerSourcesMap.get(user.phone) || customerSourcesMap.get(user.id) || user.acquisitionSource || "Other / Unknown";
                const userType = user.customerType || (user.totalOrders <= 1 ? "New" : "Existing");

                return (
                  <tr
                    key={user.id || i}
                    onClick={() => setSelectedUser({ ...user, acquisitionSource: userSource, customerType: userType })}
                    className="group cursor-pointer"
                  >
                    <td>
                      <p className="text-[13px] font-semibold tracking-tight transition-colors group-hover:text-[var(--accent)]" style={{ color: "var(--text-primary)" }}>
                        {user.name}
                      </p>
                      {user.address && (
                        <p className="mt-0.5 max-w-[220px] truncate text-[11px]" style={{ color: "var(--text-muted)" }}>
                          {user.address}
                        </p>
                      )}
                    </td>
                    <td className="tabular text-[12.5px] font-medium" style={{ color: "var(--text-secondary)" }}>
                      {user.phone}
                    </td>
                    <td>
                      <StatusPill tone={customerTypeTone(userType)} label={userType} size="xs" />
                    </td>
                    <td>
                      <span
                        className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-medium"
                        style={{
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        <SourceIcon source={userSource} size={12} />
                        <span>{userSource}</span>
                      </span>
                    </td>
                    <td className="text-right">
                      <span
                        className="tabular inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[12px] font-semibold"
                        style={{
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--accent-border)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        {user.totalOrders}
                        <FiChevronRight size={11} />
                      </span>
                    </td>
                    <td className="text-right">
                      <span
                        className="tabular inline-flex items-center justify-end text-[13px] font-semibold"
                        style={{ color: "var(--sem-emerald-fg)" }}
                      >
                        <BiRupee size={13} />
                        {(user.totalRevenue || 0).toLocaleString("en-IN")}
                      </span>
                    </td>
                    <td className="tabular text-right text-[12px]" style={{ color: "var(--text-muted)" }}>
                      {user.firstOrderDate || "—"}
                    </td>
                    <td className="tabular text-right text-[12px]" style={{ color: "var(--text-muted)" }}>
                      {user.lastOrderDate || "—"}
                    </td>
                    {activeSubTab === "Lost" && (
                      <td className="text-right">
                        <StatusPill
                          tone={user.daysSinceLastOrder > 60 ? "rose" : "amber"}
                          label={`${user.daysSinceLastOrder} days`}
                          size="xs"
                        />
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      )}

      {/* Mobile Card List (mounted only on mobile to avoid 2x DOM bloat) */}
      {!isDesktop && (
      <div className="mt-2 divide-y" style={{ borderColor: "var(--border-hairline)" }}>
        {data.length === 0 ? (
          <div className="px-4 py-10">
            <EmptyState
              icon={FiUsers}
              title={searchQuery ? `No results for "${searchQuery}"` : `No ${activeSubTab === "AllDB" ? "" : activeSubTab} Users`}
              message={searchQuery ? "Try a different name or phone number." : "Try adjusting the date range."}
            />
          </div>
        ) : (
          paginatedData.map((user, i) => {
            const userSource = customerSourcesMap.get(user.phone) || customerSourcesMap.get(user.id) || user.acquisitionSource || "Other / Unknown";
            const userType = user.customerType || (user.totalOrders <= 1 ? "New" : "Existing");
            return (
              <div
                key={user.id || i}
                onClick={() => setSelectedUser({ ...user, acquisitionSource: userSource, customerType: userType })}
                className="cursor-pointer px-4 py-3.5 transition-colors active:bg-[var(--bg-surface-hover)]"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                        {user.name}
                      </span>
                      <StatusPill tone={customerTypeTone(userType)} label={userType} size="xs" />
                    </div>
                    <p className="tabular mt-0.5 text-[12px]" style={{ color: "var(--text-muted)" }}>
                      {user.phone}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="tabular inline-flex items-center text-[13.5px] font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                      <BiRupee size={13} />
                      {(user.totalRevenue || 0).toLocaleString("en-IN")}
                    </div>
                    <div className="tabular mt-0.5 text-[11px] font-medium" style={{ color: "var(--accent-ink)" }}>
                      {user.totalOrders} orders ›
                    </div>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: "var(--text-muted)" }}>
                  <span
                    className="inline-flex items-center gap-1 rounded border px-1.5 py-[1px]"
                    style={{
                      backgroundColor: "var(--bg-surface-2)",
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <SourceIcon source={userSource} size={11} />
                    <span>{userSource}</span>
                  </span>
                  <span className="tabular">Last: {user.lastOrderDate || "—"}</span>
                </div>
              </div>
            );
          })
        )}
      </div>
      )}

      {/* Pagination Controls */}
      {totalPages > 1 && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-5"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <p className="tabular text-[12px]" style={{ color: "var(--text-muted)" }}>
            Showing <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{(currentPage - 1) * itemsPerPage + 1}</span>–
            <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{Math.min(currentPage * itemsPerPage, data.length)}</span> of{" "}
            <span style={{ color: "var(--text-primary)", fontWeight: 600 }}>{data.length}</span>
          </p>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="console-btn-secondary h-8 w-8 p-0"
              aria-label="Previous page"
            >
              <FiChevronLeft size={15} />
            </button>
            <div className="flex items-center gap-1">
              {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                let pageNum = currentPage;
                if (totalPages <= 5) pageNum = i + 1;
                else if (currentPage <= 3) pageNum = i + 1;
                else if (currentPage >= totalPages - 2) pageNum = totalPages - 4 + i;
                else pageNum = currentPage - 2 + i;

                const active = currentPage === pageNum;
                return (
                  <button
                    key={pageNum}
                    type="button"
                    onClick={() => setCurrentPage(pageNum)}
                    className={`tabular h-8 w-8 rounded-lg border text-[12px] font-semibold transition-colors ${
                      active ? "" : "hover:bg-[var(--bg-hover)]"
                    }`}
                    style={
                      active
                        ? {
                            backgroundColor: "var(--accent)",
                            borderColor: "transparent",
                            color: "#ffffff",
                          }
                        : {
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--border-hairline)",
                            color: "var(--text-secondary)",
                          }
                    }
                  >
                    {pageNum}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              className="console-btn-secondary h-8 w-8 p-0"
              aria-label="Next page"
            >
              <FiChevronRight size={15} />
            </button>
          </div>
        </div>
      )}

      {selectedUser && (
        <CustomerHistoryModal
          user={selectedUser}
          initialSource={
            customerSourcesMap.get(selectedUser.phone) ||
            customerSourcesMap.get(selectedUser.id) ||
            selectedUser.acquisitionSource ||
            "Other / Unknown"
          }
          onClose={() => setSelectedUser(null)}
          onSourceUpdated={(phone, newSource) => {
            setCustomerSourcesMap((prev) => {
              const updated = new Map(prev);
              updated.set(phone, newSource);
              return updated;
            });
          }}
        />
      )}
    </div>
  );
}
