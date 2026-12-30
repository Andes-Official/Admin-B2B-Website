/**
 * Shared formatting utilities for Andes B2B Partner Portal.
 */

/**
 * Formats a numeric value as Indian currency (₹) with proper locale string and decimal precision.
 */
export function formatCurrency(value, options = {}) {
  const num = Number(value) || 0;
  const minDecimals = options.minDecimals !== undefined ? options.minDecimals : 0;
  const maxDecimals = options.maxDecimals !== undefined ? options.maxDecimals : 2;
  return `₹${num.toLocaleString("en-IN", { minimumFractionDigits: minDecimals, maximumFractionDigits: maxDecimals })}`;
}

/**
 * Humanizes raw service codes and fallback strings into clean title-case labels.
 * Examples:
 *   IRON_IRON -> Ironing
 *   Shirts_instant -> Shirts (Instant)
 *   WASH_FOLD -> Wash & Fold
 *   standard standard -> Standard
 */
export function humanizeServiceLabel(key) {
  if (!key) return "Standard";
  const str = String(key).trim();
  const lower = str.toLowerCase();
  
  if (lower === "iron_iron" || lower === "iron") return "Ironing";
  if (lower === "shirts_instant" || lower === "shirts instant") return "Shirts (Instant)";
  if (lower === "wash_fold" || lower === "washfold") return "Wash & Fold";
  if (lower === "wash_iron" || lower === "washiron") return "Wash & Iron";
  if (lower === "dry_clean" || lower === "dryclean") return "Dry Clean";
  if (lower === "standard standard" || lower === "standard") return "Standard";
  
  return str
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\w\S*/g, (txt) => txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase());
}

/**
 * Formats a timestamp, Date object, or raw time slot string into a clean 12-hour time representation.
 * Properly handles 12:00 noon as PM and 00:00 midnight as AM, and replaces "standard standard" fallbacks.
 */
export function formatTimeSlot(raw) {
  if (raw === null || raw === undefined || raw === "" || raw === "—") return raw === "—" ? "—" : "";
  
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.toLowerCase() === "standard standard" || trimmed.toLowerCase() === "standard") {
      return "Scheduled";
    }
    if (trimmed.startsWith("Timestamp(") || trimmed.includes("seconds=")) {
      const match = trimmed.match(/seconds=(\d+)/);
      if (match && match[1]) {
        const sec = parseInt(match[1], 10);
        if (!isNaN(sec)) {
          const d = new Date(sec * 1000);
          if (!isNaN(d.getTime())) {
            const hours = String(d.getHours()).padStart(2, "0");
            const minutes = String(d.getMinutes()).padStart(2, "0");
            return `${hours}:${minutes}`;
          }
        }
      }
      return "—";
    }
    if (trimmed === "[object Object]" || trimmed === "undefined" || trimmed === "null") {
      return "—";
    }
    // Date-only strings (e.g. "2026-12-28") must NEVER pass through new Date()
    // because UTC midnight shifts to 05:30 IST.
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const dmyOnly = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (dmyOnly) {
      return `${dmyOnly[3]}-${dmyOnly[2].padStart(2, "0")}-${dmyOnly[1].padStart(2, "0")}`;
    }
    // Time-slot ranges like "18:00 - 22:00" or "6 PM - 10 PM" should stay readable
    if (/\d\s*[-–]\s*\d/.test(trimmed) && !/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
      return trimmed;
    }
  }

  let d = null;
  if (typeof raw === "object" && raw !== null) {
    if (typeof raw.toDate === "function") {
      try {
        d = raw.toDate();
      } catch (e) {
        return "—";
      }
    } else if (raw instanceof Date) {
      d = raw;
    } else if (typeof raw.seconds === "number" || typeof raw._seconds === "number") {
      const sec = raw.seconds ?? raw._seconds;
      d = new Date(sec * 1000);
    } else {
      return "—";
    }
  } else if (typeof raw === "number") {
    d = new Date(raw < 100000000000 ? raw * 1000 : raw);
  } else if (typeof raw === "string" && !isNaN(Date.parse(raw))) {
    const parsed = new Date(raw);
    if (!isNaN(parsed.getTime())) d = parsed;
  }

  if (d && !isNaN(d.getTime())) {
    const hours = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, "0");
    const seconds = d.getSeconds();
    if (hours === 0 && minutes === "00" && seconds === 0) {
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
    return `${String(hours).padStart(2, "0")}:${minutes}`;
  }

  if (typeof raw === "string") {
    const trimmed = raw.trim();
    const timeMatch = trimmed.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (timeMatch) {
      let h = parseInt(timeMatch[1], 10);
      const m = timeMatch[2];
      const ap = timeMatch[4] ? timeMatch[4].toUpperCase() : "";
      if (ap === "PM" && h < 12) h += 12;
      if (ap === "AM" && h === 12) h = 0;
      return `${String(h).padStart(2, "0")}:${m}`;
    }
    return trimmed;
  }

  return "—";
}

const RAW_ORDER_STATUS_LABELS = {
  pending: "Pending",
  "order placed": "Order Placed",
  order_placed: "Order Placed",
  placed: "Order Placed",
  confirmed: "Confirmed",
  assigned: "Assigned",
  "pickup partner on the way": "Pickup on the Way",
  pickup_partner_on_the_way: "Pickup on the Way",
  "out for pickup": "Out for Pickup",
  out_for_pickup: "Out for Pickup",
  "order picked up": "Picked Up",
  order_picked_up: "Picked Up",
  "reached laundry facility": "At Store",
  reached_laundry_facility: "At Store",
  reached_laundry: "At Store",
  reached_store: "At Store",
  at_store: "At Store",
  in_store: "At Store",
  processing: "Processing",
  "in progress": "In Progress",
  in_progress: "In Progress",
  "ready for delivery": "Ready for Delivery",
  ready_for_delivery: "Ready for Delivery",
  "order ready": "Order Ready",
  order_ready: "Order Ready",
  "delivery partner on the way": "Out for Delivery",
  delivery_partner_on_the_way: "Out for Delivery",
  "out for delivery": "Out for Delivery",
  out_for_delivery: "Out for Delivery",
  "partial delivery": "Partially Delivered",
  partial_delivery: "Partially Delivered",
  "part delivered": "Partially Delivered",
  delivered: "Delivered",
  completed: "Completed",
  cancelled: "Cancelled",
  canceled: "Cancelled",
  abandoned: "Abandoned",
  resolved: "Resolved",
};

export function humanizeOrderStatus(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return "Pending";
  const key = s.toLowerCase().replace(/\s+/g, " ");
  if (RAW_ORDER_STATUS_LABELS[key]) return RAW_ORDER_STATUS_LABELS[key];
  const snakeKey = key.replace(/_/g, " ");
  if (RAW_ORDER_STATUS_LABELS[snakeKey]) return RAW_ORDER_STATUS_LABELS[snakeKey];
  if (s === s.toLowerCase() || s === s.toUpperCase() || s.includes("_")) {
    return snakeKey
      .split(" ")
      .filter(Boolean)
      .map((w) => (["on", "for", "at", "in", "of", "the", "to"].includes(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(" ")
      .replace(/^./, (c) => c.toUpperCase());
  }
  return s;
}
