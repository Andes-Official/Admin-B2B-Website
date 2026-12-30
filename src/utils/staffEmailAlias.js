import { httpsCallable } from "firebase/functions";
import { functions } from "../firebase";

export const MAX_STAFF_EMAIL_ALIASES = 10;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeAliasEmail(raw) {
  const clean = String(raw ?? "").trim().toLowerCase();
  if (!clean) return "";
  if (!EMAIL_RE.test(clean)) {
    throw new Error(`Invalid email address: "${clean}".`);
  }
  if (clean.endsWith("@laundry.app")) {
    throw new Error(`Synthetic @laundry.app email is not allowed: "${clean}".`);
  }
  return clean;
}

export function normalizeEmailAliasList(rawInput, primaryEmail = "", max = MAX_STAFF_EMAIL_ALIASES) {
  const primary = String(primaryEmail ?? "").trim().toLowerCase();
  const items = Array.isArray(rawInput)
    ? rawInput
    : typeof rawInput === "string"
      ? rawInput.split(/[,\n;]+/)
      : [];

  const seen = new Set();
  const out = [];

  for (const item of items) {
    const clean = normalizeAliasEmail(item);
    if (!clean) continue;
    if (primary && clean === primary) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }

  if (out.length > max) {
    throw new Error(`A staff account can have at most ${max} secondary email aliases.`);
  }
  return out;
}

/**
 * Resolves a staff secondary login alias (e.g. aryan@andes.co.in -> ceo@andes.co.in)
 * via Cloud Function, falling back safely to the entered email on any error.
 */
export async function resolveStaffLoginEmail(rawEmail) {
  const clean = String(rawEmail ?? "").trim().toLowerCase();
  if (!clean || !EMAIL_RE.test(clean) || clean.endsWith("@laundry.app")) {
    return { resolvedEmail: clean, isAlias: false };
  }
  try {
    const res = await httpsCallable(functions, "resolveStaffLoginEmail", { timeout: 10000 })({
      email: clean,
    });
    const resolvedEmail = String(res?.data?.resolvedEmail || clean).trim().toLowerCase();
    const isAlias = Boolean(res?.data?.isAlias && resolvedEmail && resolvedEmail !== clean);
    return { resolvedEmail: resolvedEmail || clean, isAlias };
  } catch {
    return { resolvedEmail: clean, isAlias: false };
  }
}
