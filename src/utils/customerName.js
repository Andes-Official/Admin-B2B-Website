/**
 * Shared customer name validation and resolution helpers.
 * Rejects synthetic emails (@laundry.app), phone-only strings, and placeholder labels.
 */

const PLACEHOLDER_NAMES = new Set([
  "unnamed",
  "unnamed customer",
  "unnamed user",
  "unknown",
  "unknown customer",
  "unknown user",
  "customer",
  "andes customer",
  "guest",
  "guest user",
  "user",
  "n/a",
  "na",
  "none",
  "null",
  "undefined",
  "-",
  "—",
  "test",
  "walk-in",
  "walkin",
  "store walk-in",
  "no name",
]);

export function isPlaceholderCustomerName(raw) {
  if (raw === null || raw === undefined) return true;
  const s = String(raw).trim();
  if (!s) return true;
  const lower = s.toLowerCase().replace(/\s+/g, " ");
  if (PLACEHOLDER_NAMES.has(lower)) return true;
  if (lower.includes("@laundry.app")) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return true;
  // Reject pure phone/digit/punctuation strings
  if (!/[a-zA-Z\u0900-\u097F]/.test(s)) return true;
  const letters = s.replace(/[^a-zA-Z\u0900-\u097F]/g, "");
  if (letters.length < 2) return true;
  return false;
}

export function isValidCustomerName(raw) {
  return !isPlaceholderCustomerName(raw);
}

export function resolveCustomerName(obj) {
  if (!obj || typeof obj !== "object") return "";
  const candidates = [
    obj.customerName,
    obj.userName,
    obj.name,
    obj.studentName,
    obj.billingName,
    obj.fullName,
    obj.displayName,
    obj.customer?.name,
    obj.customer?.fullName,
    obj.user?.name,
    obj.user?.displayName,
    obj.contactName,
    obj.recipientName,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && isValidCustomerName(c)) {
      return c.trim();
    }
  }
  return "";
}
