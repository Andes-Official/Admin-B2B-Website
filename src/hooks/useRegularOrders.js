import { useMemo } from "react";
import { humanizeServiceLabel } from "../utils/formatUtils";
import { isTestOrder as isCanonicalTestOrder } from "../utils/canonicalAnalytics";

export const REGULAR_CHANNELS = ["All", "App", "Website", "WhatsApp", "Outlet", "Call", "Student"];
export const REGULAR_SERVICE_TYPES = ["Wash & Fold", "Wash & Iron", "Wash & Fold + Iron", "Dry Clean", "Other"];
export const REGULAR_RATE_MAP = {
  "Wash & Fold": 55,
  "Wash & Iron": 90,
  "Wash & Fold + Iron": 120,
  "Dry Clean": 150,
  Other: 0,
};
export const REGULAR_STATUS_OPTIONS = ["Confirmed", "Pickup Done", "In Progress", "Delivered", "Pending"];

const generateServiceLineId = () => `svc-line-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function createRegularServiceLine(overrides = {}) {
  return {
    id: generateServiceLineId(),
    serviceType: REGULAR_SERVICE_TYPES[0],
    weight: "",
    quantity: "",
    amount: "",
    ...overrides,
  };
}

export function createEmptyRegularOrderForm() {
  return {
    customerName: "",
    phone: "",
    address: "",
    channel: "App",
    amount: "",
    pickupDate: "",
    deliveryDate: "",
    notes: "",
    status: "Confirmed",
    id: null,
    serviceBreakdown: [createRegularServiceLine()],
    originalOrder: null,
  };
}

export function getServiceLabel(service = "") {
  const [label] = String(service).split(/\s(?:—|-)\s/u);
  return humanizeServiceLabel(label || "Wash & Fold");
}

export function useRegularOrders(orders, channelFilter, searchQuery = "") {
  const regularOrders = useMemo(
    () => orders.filter((order) => order.type === "regular"),
    [orders]
  );

  const filteredOrders = useMemo(() => {
    let scopedOrders;
    const isCancelled = (order) => order.status === "Cancelled" || order.status === "Abandoned" || order.type === "abandoned";

    if (channelFilter === "All") {
      scopedOrders = regularOrders.filter((order) => !isCancelled(order));
    } else if (channelFilter === "Cancelled") {
      scopedOrders = regularOrders.filter((order) => isCancelled(order));
    } else {
      scopedOrders = regularOrders.filter((order) => order.channel === channelFilter && !isCancelled(order));
    }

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
    return [...scopedOrders].sort((left, right) => toTs(right) - toTs(left) || String(right.date || "").localeCompare(String(left.date || "")));
  }, [channelFilter, regularOrders]);

  // Search filter — runs after channel filter so it operates on the smallest dataset
  // Single-string comparison: 1 toLowerCase + 1 includes per order instead of 3 each
  const searchedOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return filteredOrders;
    const tokens = q.split(/\s+/).filter(Boolean);
    return filteredOrders.filter((order) => {
      const hay = `${order.customerName || ""}\0${order.customerNumber || ""}\0${order.address || ""}\0${order.riderName || ""}\0${order.pickupRiderName || ""}\0${order.id || ""}\0${order.globalOrderNumber || ""}\0${order.paymentId || ""}\0${order.paymentMethodLabel || ""}\0${order.userId || ""}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });
  }, [filteredOrders, searchQuery]);

  const channelStats = useMemo(() => {
    const stats = Object.fromEntries(
      REGULAR_CHANNELS.filter((channel) => channel !== "All").map((channel) => [channel, { count: 0, revenue: 0 }])
    );

    for (const order of regularOrders) {
      if (isCanonicalTestOrder(order)) continue;
      const isCancelled = order.status === "Cancelled" || order.status === "Abandoned" || order.type === "abandoned";
      const bucket = stats[isCancelled ? "Cancelled" : order.channel];
      if (bucket) {
        bucket.count += 1;
        bucket.revenue += Number(order.amount) || 0;
      }
    }

    for (const bucket of Object.values(stats)) {
      bucket.revenue = Math.round(bucket.revenue);
    }

    return stats;
  }, [regularOrders]);

  return {
    channelStats,
    filteredOrders,
    searchedOrders,
  };
}
