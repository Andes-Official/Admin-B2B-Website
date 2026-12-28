import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, deleteField, doc, limit, onSnapshot, orderBy, query, serverTimestamp, writeBatch } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FiArrowDown, FiArrowUp, FiCheckCircle, FiClock, FiEdit2, FiEye, FiMenu, FiPlus, FiRepeat, FiTrash2, FiX } from "react-icons/fi";
import { auth, db, functions } from "../firebase";
import AdminSidebar from "../components/Layout/AdminSidebar";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import ManualSubscriptionActivationPanel from "../components/Services/ManualSubscriptionActivationPanel";
import DeliveryFeeSettingsPanel from "../components/Services/DeliveryFeeSettingsPanel";
import PlanLivePreview from "../components/Services/PlanLivePreview";
import StallCodesPanel from "../components/Services/StallCodesPanel";
import SubscriptionCouponsPanel from "../components/Services/SubscriptionCouponsPanel";
import SubscriptionHeroImage from "../components/Services/SubscriptionHeroImage";
import SubscribersLivePanel from "../components/Services/SubscribersLivePanel";
import { SlidingTabs } from "../components/ui";
import { isStrictAdminUser } from "../config/adminTabs";
import { serviceStatusOf, uploadServiceImage } from "../utils/serviceCatalog";

export function validateSubscriptionDiscount(planPrice, couponPrice) {
  const base = Number(planPrice);
  const discounted = Number(couponPrice);
  if (!Number.isFinite(base) || base <= 0) {
    return { ok: false, requiresOverride: false, discountPct: 0, error: "Invalid plan base price." };
  }
  if (!Number.isFinite(discounted) || discounted < 0) {
    return { ok: false, requiresOverride: false, discountPct: 0, error: "Coupon price must be a valid non-negative number." };
  }
  if (discounted >= base) {
    return { ok: false, requiresOverride: false, discountPct: 0, error: `Coupon price must be lower than the plan price (₹${base}).` };
  }
  const discountPct = Math.round(((base - discounted) / base) * 1000) / 10;
  if (discountPct > 50) {
    return {
      ok: false,
      requiresOverride: true,
      discountPct,
      error: `Discount of ${discountPct}% exceeds the 50% cap. Admin override with a ≥15-character audit reason is required.`,
    };
  }
  return { ok: true, requiresOverride: false, discountPct };
}

function GuardedSubscriptionCouponsPanel({ isViewer, plans, canOverride, actorEmail, actorRole }) {
  const [coupons, setCoupons] = useState(null);
  const [form, setForm] = useState({ code: "", planId: "", price: "" });
  const [overrideAck, setOverrideAck] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(
    () =>
      onSnapshot(
        collection(db, "subscription_coupons"),
        (snap) => setCoupons(snap.docs.map((d) => ({ code: d.id, ...d.data() })).sort((a, b) => a.code.localeCompare(b.code))),
        (e) => { setCoupons([]); setError(e.message); }
      ),
    []
  );

  const planById = useMemo(() => Object.fromEntries((plans || []).map((p) => [p.id, p])), [plans]);
  const selectedPlan = planById[form.planId];
  const discountCheck = selectedPlan && form.price !== ""
    ? validateSubscriptionDiscount(selectedPlan.price, form.price)
    : null;

  const save = async () => {
    const code = form.code.trim().toUpperCase();
    const price = Number(form.price);
    if (!/^[A-Z0-9]{4,30}$/.test(code)) return setError("The code is 4 to 30 letters or numbers, no spaces.");
    if (!selectedPlan) return setError("Pick the plan this code is for.");
    if (!(price >= 49)) return setError("The price must be at least ₹49.");
    const check = validateSubscriptionDiscount(selectedPlan.price, price);
    if (!check.ok) {
      if (!check.requiresOverride || !canOverride) {
        return setError(check.error);
      }
      if (!overrideAck || overrideReason.trim().length < 15) {
        return setError("To save a >50% subscription discount, check the Admin Override box and enter a reason (≥15 chars).");
      }
    }
    setBusy(true);
    setError("");
    try {
      const existing = coupons?.find((c) => c.code === code);
      const data = { planId: selectedPlan.id, price, active: true, label: selectedPlan.label || "", updatedAt: serverTimestamp() };
      const batch = writeBatch(db);
      if (existing) batch.update(doc(db, "subscription_coupons", code), data);
      else batch.set(doc(db, "subscription_coupons", code), { ...data, createdAt: serverTimestamp() });
      batch.set(doc(collection(db, "admin_settings_audit")), {
        kind: "subscription_coupon",
        target: `subscription_coupons/${code}`,
        action: existing ? "update" : "create",
        before: existing || null,
        after: { planId: selectedPlan.id, price, active: true, discountPct: check.discountPct, overrideUsed: check.requiresOverride, overrideReason: check.requiresOverride ? overrideReason.trim() : "" },
        by: actorEmail || auth.currentUser?.email || null,
        byUid: auth.currentUser?.uid || null,
        at: serverTimestamp(),
      });
      await batch.commit();
      await logStaffActivity({
        action: check.requiresOverride ? "subscription_coupon_over_cap_override" : "subscription_coupon_saved",
        portal: "b2b",
        category: "money_subs",
        role: actorRole || "admin",
        details: `${existing ? "Updated" : "Created"} subscription coupon ${code} (${selectedPlan.label || selectedPlan.id}: ₹${selectedPlan.price} → ₹${price}, ${check.discountPct}% off)${check.requiresOverride ? ` · Override Reason: ${overrideReason.trim()}` : ""}`,
        metadata: { code, planId: selectedPlan.id, price, planPrice: selectedPlan.price, discountPct: check.discountPct, override: check.requiresOverride },
      });
      setForm({ code: "", planId: "", price: "" });
      setOverrideAck(false);
      setOverrideReason("");
    } catch (e) {
      setError(e?.message || "Couldn't save subscription coupon.");
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (c) => {
    setBusy(true);
    setError("");
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "subscription_coupons", c.code), { active: !(c.active === true), updatedAt: serverTimestamp() });
      batch.set(doc(collection(db, "admin_settings_audit")), {
        kind: "subscription_coupon",
        target: `subscription_coupons/${c.code}`,
        action: c.active ? "turn_off" : "turn_on",
        before: { active: c.active === true },
        after: { active: !(c.active === true) },
        by: actorEmail || auth.currentUser?.email || null,
        byUid: auth.currentUser?.uid || null,
        at: serverTimestamp(),
      });
      await batch.commit();
    } catch (e) {
      setError(e?.message || "Couldn't update the coupon.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="console-card p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-bold text-[var(--text-primary)]">First-purchase coupons (≤ 50% cap)</h2>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Discounts above 50% are blocked unless an Admin checks the 2-step override and provides a ≥15-character audit reason.
          </p>
        </div>
      </div>

      {!isViewer && (
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-4">
            <input className="console-input uppercase font-mono" placeholder="Code (e.g. FIRST40)" value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} maxLength={30} />
            <select className="console-input" value={form.planId} onChange={(e) => setForm((f) => ({ ...f, planId: e.target.value }))}>
              <option value="">Plan…</option>
              {(plans || []).map((p) => <option key={p.id} value={p.id}>{p.label || p.id} (₹{Number(p.price).toLocaleString("en-IN")})</option>)}
            </select>
            <input className="console-input tabular" type="number" min="0" placeholder="First purchase price (₹)" value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} />
            <button type="button" onClick={save} disabled={busy} className="console-btn-primary">Save coupon</button>
          </div>

          {discountCheck?.requiresOverride && (
            <div
              className="space-y-2 rounded-xl border px-3.5 py-3 text-[12px]"
              style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
            >
              <p className="font-semibold">
                {discountCheck.discountPct}% discount exceeds the 50% cap.
                {!canOverride && " Only strict Admins can override this cap."}
              </p>
              {canOverride && (
                <>
                  <label className="flex cursor-pointer items-center gap-2 font-semibold">
                    <input type="checkbox" checked={overrideAck} onChange={(e) => setOverrideAck(e.target.checked)} />
                    <span>Admin Override: I authorize a {discountCheck.discountPct}% first-purchase discount</span>
                  </label>
                  <input
                    className="console-input"
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder="Mandatory audit reason (minimum 15 characters)…"
                  />
                </>
              )}
            </div>
          )}
        </div>
      )}

      {error && (
        <p className="rounded-xl border px-3 py-2 text-[12px] font-semibold" style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}>
          {error}
        </p>
      )}

      <div className="console-table-wrap">
        <table className="console-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Plan</th>
              <th>Regular Price</th>
              <th>First Purchase</th>
              <th>Discount</th>
              <th>Status</th>
              <th className="text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {coupons === null && <tr><td colSpan={7} className="py-4 text-[var(--text-muted)]">Loading…</td></tr>}
            {coupons && coupons.length === 0 && <tr><td colSpan={7} className="py-4 text-[var(--text-muted)]">No coupons yet.</td></tr>}
            {(coupons || []).map((c) => {
              const plan = planById[c.planId];
              const pct = plan && Number(plan.price) > 0 ? Math.round(((Number(plan.price) - Number(c.price)) / Number(plan.price)) * 100) : null;
              return (
                <tr key={c.code}>
                  <td className="font-mono font-bold tracking-wider">{c.code}</td>
                  <td>{plan?.label || c.label || c.planId}</td>
                  <td className="tabular text-[var(--text-muted)]">{plan ? `₹${Number(plan.price).toLocaleString("en-IN")}` : "—"}</td>
                  <td className="tabular font-bold text-emerald-600 dark:text-emerald-400">₹{Number(c.price).toLocaleString("en-IN")}</td>
                  <td className="tabular">{pct !== null ? `${pct}%` : "—"}</td>
                  <td>{c.active ? "On" : "Off"}</td>
                  <td className="text-right">
                    {!isViewer && (
                      <button type="button" onClick={() => toggle(c)} disabled={busy} className="text-[12px] font-semibold text-[var(--accent)] hover:underline">
                        {c.active ? "Turn off" : "Turn on"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { logStaffActivity } from "../utils/staffActivityLog";

// Plans the user app offers (`subscription_plans`). The app reads active plans;
// the activateSubscription function checks the amount paid against `price`.
// The on/off switch hides a plan from the app (active: false), and payments
// already made for it still activate. Delete goes through the server
// (requestPlanDeletionOtp, then confirmPlanDeletion): an approver from the
// owner's list gets a WhatsApp code, the plan is marked deleted (kept so
// in-flight payments still activate) and subscription_plan_deletions keeps
// who, why, who told them, who approved and the full plan.

const READ_ONLY_SUB_CALLS = new Set(["adminLookupSubscriptionCustomer", "adminListSubscribers"]);
const callFn = (name, data) => httpsCallable(functions, name)(data).then((r) => {
  if (!READ_ONLY_SUB_CALLS.has(name)) {
    logStaffActivity({
      action: `subscription_${name.replace(/^admin/, "").replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, "")}`,
      details: `${name}${data?.planId ? ` · Plan ${data.planId}` : ""}${data?.phone ? ` · ${data.phone}` : ""}`,
      metadata: { fn: name, planId: data?.planId || "", uid: data?.uid || "" },
    });
  }
  return r.data;
});
const tsText = (t) => {
  const d = t?.toDate ? t.toDate() : null;
  return d ? d.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";
};

// Same limits as firestore.rules and activateSubscription.
const MIN_PRICE = 49;
const MIN_PRICE_PER_KG = 30;
const MIN_PRICE_PER_PIECE = 5;
const MAX_KG = 100;
const MAX_PIECES = 200;

export const PLAN_KINDS = [
  { value: "kg", label: "Kg services", hint: "Laundry by weight" },
  { value: "piece", label: "Piece services", hint: "Iron, dry cleaning, shoes" },
  { value: "both", label: "Both", hint: "Kg + pieces in one plan" },
  { value: "perks", label: "Benefits Pass", hint: "VIP perks pass (e.g. Andes Pass)" },
];
const PASS_ICON_OPTIONS = [
  ["truck", "Delivery Truck"],
  ["shield", "Hygiene Shield"],
  ["sparkles", "Sparkles / Steam"],
  ["bolt", "Priority Bolt"],
  ["leaf", "Eco Leaf"],
  ["headset", "24x7 Support"],
  ["clock", "Clock / Guarantee"],
  ["check", "Checkmark"],
  ["gift", "Gift / Bonus"],
  ["crown", "Crown / VIP"],
];
const PASS_THEME_SWATCHES = [
  { name: "Andes Navy", heroBgStart: "#14253D", heroBgEnd: "#0B1626", accentColor: "#C5B089" },
  { name: "Royal Blue", heroBgStart: "#0A3A82", heroBgEnd: "#061D42", accentColor: "#F5C542" },
  { name: "Emerald", heroBgStart: "#065F46", heroBgEnd: "#022C22", accentColor: "#FCD34D" },
  { name: "Obsidian", heroBgStart: "#111827", heroBgEnd: "#030712", accentColor: "#D6BE8A" },
];
const PASS_CARD_SIZES = [
  { value: "compact", label: "Compact", hint: "Slim bar · expandable perks" },
  { value: "standard", label: "Standard", hint: "Balanced spotlight (recommended)" },
  { value: "expanded", label: "Large", hint: "Full perk descriptions" },
];
const LEGACY_ORDER_PERKS = [
  { key: "separateWash", label: "100% Separate Washing & Drying" },
  { key: "freeSteamIroningUpgrade", label: "FREE Steam Ironing Upgrade" },
  { key: "prioritySlots", label: "Priority Slots" },
  { key: "ecoFriendly", label: "Eco-Friendly Only" },
  { key: "support24x7", label: "24×7 Support" },
  { key: "guarantee120Min", label: "120-Min Guarantee" },
];
const hydrateOrderPerks = (plan) => {
  if (Array.isArray(plan?.orderPerks) && plan.orderPerks.length > 0) {
    return plan.orderPerks.map((p) => ({
      key: String(p?.key || "").trim(),
      label: String(p?.label || "").trim(),
      enabled: p?.enabled !== false,
    }));
  }
  return LEGACY_ORDER_PERKS
    .filter((item) => plan?.[item.key] === true)
    .map((item) => ({ ...item, enabled: true }));
};
const PLUS_SUB_DEC2026_PRESET = {
  kind: "piece",
  tier: "plus",
  label: "Plus Subscription",
  subtitle: "Regular care for a busy month, without the laundry load.",
  price: "499",
  societyPrice: "499",
  originalPrice: "649",
  validityDays: "30",
  pieces: { iron: "15", dry_cleaning: "2", shoe_cleaning: "0" },
  pickupCount: "3",
  pickupPer: "month",
  pickupTotal: "3",
  pickupSummary: "3 free pickups & deliveries · any day",
  turnaroundHours: "48",
  walletCashbackPercent: "5",
  walletCashbackMinOrder: "300",
  cardLines: "Dry cleaning includes footwear & household items\n3 free pickups & deliveries, ₹30 each after\nOrder on any day\n48-hour turnaround\n5% wallet cashback on orders above ₹300",
  terms: "Up to 2 dry cleaning items (any item, including footwear and household).\n15 ironing clothes included.\nOrder on any day, limited to 3 pickups & deliveries; ₹30 each after.\nTurnaround time: 48 hours.\n5% wallet cashback on paid orders above ₹300.",
};
const PREMIUM_SUB_DEC2026_PRESET = {
  kind: "piece",
  tier: "premium",
  label: "Premium Subscription",
  subtitle: "Your all-in-one monthly subscription for everyday and special clothes.",
  price: "999",
  societyPrice: "999",
  originalPrice: "1499",
  validityDays: "30",
  pieces: { iron: "30", dry_cleaning: "5", shoe_cleaning: "0" },
  pickupCount: "5",
  pickupPer: "month",
  pickupTotal: "5",
  pickupSummary: "5 free pickups & deliveries · any day",
  turnaroundHours: "48",
  walletCashbackPercent: "20",
  walletCashbackMinOrder: "300",
  cardLines: "Dry cleaning includes footwear & household items\n5 free pickups & deliveries, ₹30 each after\nOrder on any day\n48-hour turnaround\n20% wallet cashback on orders above ₹300",
  terms: "Up to 5 dry cleaning items (any item, including footwear and household).\n30 ironing clothes included.\nOrder on any day, up to 5 pickups & deliveries; ₹30 each after.\nTurnaround time: 48 hours.\n20% wallet cashback on paid orders above ₹300.",
};
const ANDES_PASS_PRESET = {
  kind: "perks",
  tier: "pass",
  webCardSize: "standard",
  label: "Andes Pass",
  subtitle: "Exclusive VIP laundry perks on every order",
  price: "49",
  originalPrice: "99",
  validityDays: "30",
  badge: "50% OFF",
  eyebrowText: "INTRODUCING",
  passPillText: "pass",
  validityStripText: "",
  promoTag: "CHRISTMAS WEEK · 50% OFF",
  featuredSectionTitle: "EXCLUSIVE BENEFITS",
  calloutText: "Pays for itself in 1 order",
  vipSectionTitle: "PLUS 4 MORE VIP PERKS",
  vipRightLabel: "All included in ₹49",
  trustBadges: ["Instant Activation", "Save up to ₹500/mo"],
  trustRightTag: "Limited Time Offer",
  offerLabel: "Limited Christmas Offer",
  savingsText: "Save up to ₹500/mo",
  ctaLabel: "Unlock Pass Now",
  heroBgStart: "#0A3A82",
  heroBgEnd: "#061D42",
  accentColor: "#F5C542",
  freeDeliveryAbove: "149",
  freeSteamIroningUpgrade: true,
  separateWash: true,
  prioritySlots: true,
  ecoFriendly: true,
  support24x7: true,
  guarantee120Min: true,
  orderPerks: LEGACY_ORDER_PERKS.map((item) => ({ ...item, enabled: true })),
  featuredBenefits: [
    { icon: "truck", title: "FREE Pickup & Delivery Above ₹149", subtitle: "Zero delivery fees on every order. Instant savings from order #1." },
    { icon: "shield", title: "100% Separate Washing & Drying", subtitle: "Your clothes never mix with anyone else's. Complete hygiene." },
    { icon: "sparkles", title: "FREE Steam Ironing Upgrade", subtitle: "Crisp, wrinkle-free steam finish on your clothes at ₹0 extra." },
  ],
  vipPerks: [
    { icon: "bolt", title: "Priority Slots", subtitle: "Skip the line. Get first access to fastest pickup & delivery." },
    { icon: "leaf", title: "Eco-Friendly Only", subtitle: "Gentle, skin-safe eco chemicals used exclusively for you." },
    { icon: "headset", title: "24×7 Support", subtitle: "Dedicated support team ready whenever you need help." },
    { icon: "clock", title: "120-Min Guarantee", subtitle: "Any issue resolved in 120 minutes flat, guaranteed." },
  ],
};
export const KG_SERVICES = [
  { value: "wash_iron", label: "Wash & Iron" },
  { value: "wash_fold", label: "Wash & Fold" },
];
export const PIECE_SERVICES = [
  { value: "iron", label: "Iron", unit: "pieces" },
  { value: "dry_cleaning", label: "Dry Cleaning", unit: "pieces" },
  { value: "shoe_cleaning", label: "Shoe Cleaning", unit: "pairs" },
];
const KG_LABEL = Object.fromEntries(KG_SERVICES.map((s) => [s.value, s.label]));
// Discounts can cover every service, whole categories, or chosen services.
// The services come from the live catalog (`prices`); Premium is left out
// because plans never include it.
const catKey = (s) => String(s?.category || "general").trim().toLowerCase() || "general";
const catLabel = (k) => String(k).split(/[\s_]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");
const CAT_ORDER = ["general", "dry cleaning", "dry_cleaning", "footwear", "household"];

/** Active catalog services grouped by category: [{ key, label, services: [{ id, name }] }]. */
function groupCatalog(list) {
  const groups = {};
  for (const s of list || []) {
    if (serviceStatusOf(s) !== "active") continue;
    const key = catKey(s);
    if (key === "premium") continue;
    const base = String(s.serviceName || "").trim();
    if (!base) continue;
    const subs = (Array.isArray(s.subServices) ? s.subServices : []).filter((x) => serviceStatusOf(x) === "active" && String(x.name || "").trim());
    const items = subs.length
      ? subs.map((x) => ({ id: x.serviceId || `${s.id}_${x.name}`, name: `${base} – ${String(x.name).trim()}`, order: Number(s.displayOrder) || 999 }))
      : [{ id: s.serviceId || s.id, name: base, order: Number(s.displayOrder) || 999 }];
    (groups[key] ||= []).push(...items);
  }
  const rank = (k) => (CAT_ORDER.includes(k) ? CAT_ORDER.indexOf(k) : 99);
  return Object.keys(groups)
    .sort((x, y) => rank(x) - rank(y) || x.localeCompare(y))
    .map((key) => ({
      key, label: catLabel(key),
      services: groups[key].sort((x, y) => x.order - y.order || x.name.localeCompare(y.name)),
    }));
}

/** "10% off all services", "15% off Dry Cleaning, Footwear", or "" when none. */
export function discountText(p) {
  const pct = Number(p?.discountPercent) || 0;
  if (pct <= 0) return "";
  const names = p.discountScope === "categories" ? p.discountCategoryNames
    : p.discountScope === "services" ? p.discountServiceNames : [];
  return `${pct}% off ${names?.length ? names.join(", ") : "all services"}`;
}

const PLAN_FIELDS = ["label", "subtitle", "kind", "tier", "kg", "kgService", "pieces", "pickups", "pickupSummary", "maxKgPerPickup", "turnaroundHours",
  "highlights", "cardLines", "terms", "price", "societyPrice", "originalPrice", "validityDays", "badge", "sortOrder", "active", "imageUrl",
  "bonusText", "discountPercent", "discountScope", "discountCategories", "discountCategoryNames",
  "discountServices", "discountServiceNames", "walletCashbackPercent", "walletCashbackMinOrder", "walletCashbackCap", "extraPickupFee",
  "freeDeliveryAbove", "freeSteamIroningUpgrade", "separateWash", "prioritySlots", "ecoFriendly", "support24x7", "guarantee120Min",
  "orderPerks", "eyebrowText", "passPillText", "validityStripText", "featuredSectionTitle", "vipSectionTitle", "vipRightLabel",
  "trustBadges", "trustRightTag", "heroBgStart", "heroBgEnd", "accentColor",
  "promoTag", "offerLabel", "calloutText", "savingsText", "ctaLabel", "featuredBenefits", "vipPerks", "webCardSize"];
const pick = (p) => (p ? Object.fromEntries(PLAN_FIELDS.filter((k) => p[k] !== undefined).map((k) => [k, p[k]])) : null);

/** Audit record written in the same batch as the plan change. */
function auditEntry(planId, action, before, after, coll = "subscription_plans") {
  const kind = coll === "society_plans" ? "society_plan" : coll === "student_plans" ? "student_plan" : "subscription_plan";
  return {
    kind, target: `${coll}/${planId}`, action,
    before: pick(before), after: pick(after),
    by: auth.currentUser?.email || null, byUid: auth.currentUser?.uid || null, at: serverTimestamp(),
  };
}

const slug = (s) => String(s).toLowerCase().trim().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
const num = (v) => (v === "" || v == null ? NaN : Number(v));
const fmt = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
const kindOf = (p) => (["kg", "piece", "both", "perks"].includes(p?.kind) ? p.kind : "kg");

/** "10 kg Wash & Iron", "20 Iron pieces + 2 Dry Cleaning": what the plan includes. */
export function planIncludes(p) {
  const kind = kindOf(p);
  const parts = [];
  if (kind === "perks") {
    if (p.freeDeliveryAbove !== null && p.freeDeliveryAbove !== undefined && p.freeDeliveryAbove !== "") {
      const thresh = Number(p.freeDeliveryAbove);
      parts.push(thresh <= 0 ? "FREE Delivery (all orders)" : `FREE Delivery ≥₹${thresh}`);
    }
    if (Array.isArray(p.orderPerks) && p.orderPerks.length > 0) {
      p.orderPerks.filter((x) => x && x.enabled !== false && x.label).forEach((x) => parts.push(x.label));
    } else {
      if (p.separateWash) parts.push("Separate Wash");
      if (p.freeSteamIroningUpgrade) parts.push("Free Steam Ironing");
      if (p.prioritySlots) parts.push("Priority Slots");
      if (p.ecoFriendly) parts.push("Eco-Friendly");
      if (p.support24x7) parts.push("24×7 Support");
      if (p.guarantee120Min) parts.push("120-Min Guarantee");
    }
    if (parts.length === 0 && Array.isArray(p.featuredBenefits)) {
      p.featuredBenefits.slice(0, 3).forEach((b) => { if (b?.title) parts.push(b.title); });
    }
    return parts.length > 0 ? parts : ["VIP Benefits Pass"];
  }
  if (kind !== "piece" && Number(p.kg) > 0) parts.push(`${p.kg} kg ${KG_LABEL[p.kgService] || "Wash & Iron"}`);
  if (kind !== "kg") {
    for (const s of PIECE_SERVICES) {
      const n = Number(p.pieces?.[s.value]) || 0;
      if (n > 0) parts.push(`${n} ${s.label} ${n === 1 ? s.unit.replace(/s$/, "") : s.unit}`);
    }
  }
  return parts;
}

/** "2 pickups a week", "1 pickup a week (max 4 total)", or "Unlimited pickups". */
export function pickupText(p) {
  const n = Number(p?.pickups?.count) || 0;
  const total = Number(p?.pickups?.total) || 0;
  if (!n && !total) return "Unlimited pickups";
  const per = p?.pickups?.per === "week" ? "week" : "month";
  if (!n && total > 0) return `${total} pickup${total === 1 ? "" : "s"} total`;
  const base = `${n} pickup${n === 1 ? "" : "s"} a ${per}`;
  if (total > 0 && total !== n) return `${base} (max ${total} total)`;
  return base;
}

/** The rules every customer is shown, worked out from the plan's own fields. */
export function planRules(p) {
  const days = Number(p.validityDays) || 30;
  const rules = [
    `Valid for ${days} days from the day you buy it.`,
    `${pickupText(p)}${Number(p?.pickups?.count) ? ` (${p.pickups.per === "week" ? "Monday to Sunday" : "calendar month"}).` : "."}`,
  ];
  if (Number(p.maxKgPerPickup) > 0) rules.push(`Up to ${p.maxKgPerPickup} kg per pickup.`);
  if (Number(p.turnaroundHours) > 0) rules.push(`Clothes back within ${p.turnaroundHours} hours of pickup.`);
  rules.push("Anything beyond the plan, or a service it doesn't include, is billed at the normal price.");
  rules.push("Instant (express) and Premium services aren't included.");
  rules.push("Unused kg, pieces and pickups don't carry over to the next plan.");
  return rules;
}

const minPriceFor = (kind, kg, pieces) => {
  if (kind === "perks") return MIN_PRICE;
  const totalPieces = kind === "kg" ? 0 : Object.values(pieces).reduce((s, n) => s + (Number(n) || 0), 0);
  return Math.max(MIN_PRICE, MIN_PRICE_PER_KG * (kind === "piece" ? 0 : kg) + MIN_PRICE_PER_PIECE * totalPieces);
};

const EMPTY = {
  label: "", subtitle: "", kind: "kg", tier: "", kg: "", kgService: "wash_iron",
  pieces: { iron: "", dry_cleaning: "", shoe_cleaning: "" },
  pickupCount: "", pickupPer: "month", pickupTotal: "", pickupSummary: "", maxKgPerPickup: "", turnaroundHours: "",
  highlights: "", cardLines: "", terms: "",
  price: "", societyPrice: "", originalPrice: "", validityDays: "30", badge: "", sortOrder: "", active: true,
  bonusText: "", discountPercent: "", discountScope: "all", discountCategories: [], discountServices: [],
  walletCashbackPercent: "", walletCashbackMinOrder: "", walletCashbackCap: "", extraPickupFee: "",
  freeDeliveryAbove: "", freeSteamIroningUpgrade: false, separateWash: false, prioritySlots: false,
  ecoFriendly: false, support24x7: false, guarantee120Min: false,
  orderPerks: [],
  eyebrowText: "", passPillText: "", validityStripText: "",
  featuredSectionTitle: "", vipSectionTitle: "", vipRightLabel: "",
  trustBadges: [], trustRightTag: "",
  heroBgStart: "#0A3A82", heroBgEnd: "#061D42", accentColor: "#F5C542",
  promoTag: "", offerLabel: "", calloutText: "", savingsText: "", ctaLabel: "",
  featuredBenefits: [], vipPerks: [], webCardSize: "standard",
};

function PlanModal({ plan, nextOrder, onClose, onSaved, collectionName = "subscription_plans" }) {
  const isSociety = collectionName === "society_plans";
  const isStudent = collectionName === "student_plans";
  const isNew = !plan;
  const [form, setForm] = useState(() => plan
    ? {
        label: plan.label ?? "", subtitle: plan.subtitle ?? "", kind: kindOf(plan),
        tier: plan.tier ?? "",
        kg: plan.kg ?? "", kgService: plan.kgService === "wash_fold" ? "wash_fold" : "wash_iron",
        pieces: Object.fromEntries(PIECE_SERVICES.map((s) => [s.value, plan.pieces?.[s.value] ?? ""])),
        pickupCount: plan.pickups?.count ?? "", pickupPer: plan.pickups?.per === "week" ? "week" : "month",
        pickupTotal: plan.pickups?.total ?? "",
        pickupSummary: plan.pickupSummary ?? "",
        maxKgPerPickup: plan.maxKgPerPickup ?? "", turnaroundHours: plan.turnaroundHours ?? "",
        highlights: Array.isArray(plan.highlights) ? plan.highlights.join("\n") : "",
        cardLines: Array.isArray(plan.cardLines) ? plan.cardLines.join("\n") : "",
        terms: Array.isArray(plan.terms) ? plan.terms.join("\n") : "",
        imageUrl: plan.imageUrl ?? "",
        price: plan.price ?? "", societyPrice: plan.societyPrice ?? "", originalPrice: plan.originalPrice ?? "", validityDays: plan.validityDays ?? 30,
        badge: plan.badge ?? "", sortOrder: plan.sortOrder ?? "", active: plan.active !== false && plan.isActive !== false,
        bonusText: plan.bonusText ?? "", discountPercent: plan.discountPercent || "",
        discountScope: ["categories", "services"].includes(plan.discountScope) ? plan.discountScope : "all",
        discountCategories: Array.isArray(plan.discountCategories) ? plan.discountCategories : [],
        discountServices: Array.isArray(plan.discountServices) ? plan.discountServices : [],
        walletCashbackPercent: plan.walletCashbackPercent ?? "",
        walletCashbackMinOrder: plan.walletCashbackMinOrder ?? "",
        walletCashbackCap: plan.walletCashbackCap ?? "",
        extraPickupFee: plan.extraPickupFee ?? "",
        freeDeliveryAbove: plan.freeDeliveryAbove ?? "",
        freeSteamIroningUpgrade: plan.freeSteamIroningUpgrade === true,
        separateWash: plan.separateWash === true,
        prioritySlots: plan.prioritySlots === true,
        ecoFriendly: plan.ecoFriendly === true,
        support24x7: plan.support24x7 === true,
        guarantee120Min: plan.guarantee120Min === true,
        orderPerks: hydrateOrderPerks(plan),
        eyebrowText: plan.eyebrowText ?? "",
        passPillText: plan.passPillText ?? "",
        validityStripText: plan.validityStripText ?? "",
        featuredSectionTitle: plan.featuredSectionTitle ?? "",
        vipSectionTitle: plan.vipSectionTitle ?? "",
        vipRightLabel: plan.vipRightLabel ?? "",
        trustBadges: Array.isArray(plan.trustBadges) ? plan.trustBadges.map((s) => String(s || "")) : (plan.savingsText ? [String(plan.savingsText)] : []),
        trustRightTag: plan.trustRightTag ?? "",
        heroBgStart: plan.heroBgStart || "#0A3A82",
        heroBgEnd: plan.heroBgEnd || "#061D42",
        accentColor: plan.accentColor || "#F5C542",
        promoTag: plan.promoTag ?? "",
        offerLabel: plan.offerLabel ?? "",
        calloutText: plan.calloutText ?? "",
        savingsText: plan.savingsText ?? "",
        ctaLabel: plan.ctaLabel ?? "",
        featuredBenefits: Array.isArray(plan.featuredBenefits) ? plan.featuredBenefits.map((b) => ({ icon: b?.icon || "check", title: b?.title || "", subtitle: b?.subtitle || "" })) : [],
        vipPerks: Array.isArray(plan.vipPerks) ? plan.vipPerks.map((b) => ({ icon: b?.icon || "bolt", title: b?.title || "", subtitle: b?.subtitle || "" })) : [],
        webCardSize: ["compact", "standard", "expanded"].includes(String(plan.webCardSize || "").toLowerCase()) ? String(plan.webCardSize).toLowerCase() : "standard",
      }
    : { ...EMPTY, sortOrder: String(nextOrder) });
  const [mobileView, setMobileView] = useState("edit");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [imageFile, setImageFile] = useState(null);
  const [catalog, setCatalog] = useState(null);
  useEffect(() => onSnapshot(collection(db, "prices"),
    (snap) => setCatalog(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    () => setCatalog([])), []);
  const groups = useMemo(() => groupCatalog(catalog), [catalog]);
  const [objectPreviewUrl, setObjectPreviewUrl] = useState("");
  useEffect(() => {
    if (!imageFile) {
      setObjectPreviewUrl("");
      return undefined;
    }
    const url = URL.createObjectURL(imageFile);
    setObjectPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imageFile]);
  const imagePreview = objectPreviewUrl || form.imageUrl || "";
  const pickImage = (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!/^image\//.test(f.type)) return setError("Choose an image file (PNG with a transparent background looks best).");
    if (f.size > 8 * 1024 * 1024) return setError("That image is too large. Use one under 8 MB.");
    setError(""); setImageFile(f);
  };
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));
  const setPiece = (k) => (e) => setForm((f) => ({ ...f, pieces: { ...f.pieces, [k]: e.target.value } }));
  const toggleIn = (key, v) => setForm((f) => ({
    ...f, [key]: f[key].includes(v) ? f[key].filter((x) => x !== v) : [...f[key], v],
  }));
  const toggleGroup = (ids, on) => setForm((f) => ({
    ...f, discountServices: on ? [...new Set([...f.discountServices, ...ids])] : f.discountServices.filter((x) => !ids.includes(x)),
  }));

  const kind = form.kind;
  const isPerksPass = kind === "perks";
  const usesKg = kind === "kg" || kind === "both";
  const usesPieces = kind === "piece" || kind === "both";
  const piecesNum = Object.fromEntries(PIECE_SERVICES.map((s) => [s.value, usesPieces ? Math.floor(Number(form.pieces[s.value]) || 0) : 0]));
  const kgNum = usesKg ? num(form.kg) : 0;
  const floor = minPriceFor(kind, Number(kgNum) || 0, piecesNum);
  const updatePerkCard = (key, idx, fieldName, val) => setForm((f) => ({
    ...f,
    [key]: f[key].map((item, i) => (i === idx ? { ...item, [fieldName]: val } : item)),
  }));
  const addPerkCard = (key, defaultIcon) => setForm((f) => ({
    ...f,
    [key]: [...f[key], { icon: defaultIcon, title: "", subtitle: "" }],
  }));
  const removePerkCard = (key, idx) => setForm((f) => ({
    ...f,
    [key]: f[key].filter((_, i) => i !== idx),
  }));
  const movePerkCard = (key, idx, dir) => setForm((f) => {
    const arr = [...f[key]];
    const next = idx + dir;
    if (next < 0 || next >= arr.length) return f;
    [arr[idx], arr[next]] = [arr[next], arr[idx]];
    return { ...f, [key]: arr };
  });
  const addOrderPerk = () => setForm((f) => ({
    ...f,
    orderPerks: [...f.orderPerks, { key: "", label: "", enabled: true }],
  }));
  const updateOrderPerk = (idx, fieldName, val) => setForm((f) => ({
    ...f,
    orderPerks: f.orderPerks.map((item, i) => (i === idx ? { ...item, [fieldName]: val } : item)),
  }));
  const removeOrderPerk = (idx) => setForm((f) => ({
    ...f,
    orderPerks: f.orderPerks.filter((_, i) => i !== idx),
  }));
  const addTrustBadge = () => setForm((f) => ({
    ...f,
    trustBadges: [...f.trustBadges, ""],
  }));
  const updateTrustBadge = (idx, val) => setForm((f) => ({
    ...f,
    trustBadges: f.trustBadges.map((item, i) => (i === idx ? val : item)),
  }));
  const removeTrustBadge = (idx) => setForm((f) => ({
    ...f,
    trustBadges: f.trustBadges.filter((_, i) => i !== idx),
  }));
  const preview = {
    kind, kg: kgNum, kgService: form.kgService, pieces: piecesNum,
    pickups: (Number(form.pickupCount) > 0 || Number(form.pickupTotal) > 0)
      ? {
          count: Number(form.pickupCount) > 0 ? Number(form.pickupCount) : Number(form.pickupTotal),
          per: form.pickupPer,
          ...(Number(form.pickupTotal) > 0 ? { total: Number(form.pickupTotal) } : {}),
        }
      : null,
    maxKgPerPickup: num(form.maxKgPerPickup), turnaroundHours: num(form.turnaroundHours), validityDays: num(form.validityDays),
    freeDeliveryAbove: form.freeDeliveryAbove, freeSteamIroningUpgrade: form.freeSteamIroningUpgrade,
    separateWash: form.separateWash, prioritySlots: form.prioritySlots, ecoFriendly: form.ecoFriendly,
    support24x7: form.support24x7, guarantee120Min: form.guarantee120Min,
    orderPerks: form.orderPerks,
    featuredBenefits: form.featuredBenefits, vipPerks: form.vipPerks,
    webCardSize: form.webCardSize,
  };

  const save = async () => {
    const price = num(form.price), validityDays = num(form.validityDays), original = num(form.originalPrice);
    const societyPrice = form.societyPrice === "" || form.societyPrice == null ? null : num(form.societyPrice);
    const pickupCount = form.pickupCount === "" ? 0 : num(form.pickupCount);
    const pickupTotal = form.pickupTotal === "" ? 0 : num(form.pickupTotal);
    const maxKg = form.maxKgPerPickup === "" ? null : num(form.maxKgPerPickup);
    const turnaround = form.turnaroundHours === "" ? null : num(form.turnaroundHours);
    const cleanCards = (arr, max) => (Array.isArray(arr) ? arr : [])
      .map((x) => ({ icon: String(x?.icon || "check").trim().slice(0, 24), title: String(x?.title || "").trim().slice(0, 80), subtitle: String(x?.subtitle || "").trim().slice(0, 160) }))
      .filter((x) => x.title)
      .slice(0, max);
    const cleanFeatured = cleanCards(form.featuredBenefits, 10);
    const cleanVip = cleanCards(form.vipPerks, 12);
    const cleanOrderPerksList = (Array.isArray(form.orderPerks) ? form.orderPerks : [])
      .map((item) => {
        const label = String(item?.label || "").trim().slice(0, 80);
        const rawKey = String(item?.key || label || "").trim().replace(/[^a-zA-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
        return label && rawKey ? { key: rawKey, label, enabled: item?.enabled !== false } : null;
      })
      .filter(Boolean)
      .slice(0, 12);
    const cleanTrustBadges = (Array.isArray(form.trustBadges) ? form.trustBadges : [])
      .map((s) => String(s || "").trim().slice(0, 50))
      .filter(Boolean)
      .slice(0, 6);
    const cleanHexOrEmpty = (v) => (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(v || "").trim()) ? String(v).trim() : "");
    const hasPerkKey = (k) => cleanOrderPerksList.some((p) => p.enabled && p.key.toLowerCase() === k.toLowerCase());
    let highlights = String(form.highlights).split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 6).map((s) => s.slice(0, 80));
    const cardLines = String(form.cardLines || "").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10).map((s) => s.slice(0, 100));
    const terms = String(form.terms || "").split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10).map((s) => s.slice(0, 140));
    if (isPerksPass && highlights.length === 0) {
      highlights = [...cleanFeatured, ...cleanVip].map((x) => x.title).slice(0, 6);
    }
    const totalPieces = Object.values(piecesNum).reduce((s, n) => s + n, 0);
    const hasFunctionalPerk =
      (form.freeDeliveryAbove !== "" && form.freeDeliveryAbove !== null && form.freeDeliveryAbove !== undefined) ||
      cleanOrderPerksList.some((p) => p.enabled);

    if (usesKg && !(kgNum > 0)) return setError("Enter the kg included in the plan.");
    if (usesKg && kgNum > MAX_KG) return setError(`A plan can include at most ${MAX_KG} kg.`);
    if (usesPieces && totalPieces === 0) return setError("Enter how many pieces of at least one piece service the plan includes.");
    if (isPerksPass && !hasFunctionalPerk && cleanFeatured.length === 0 && cleanVip.length === 0 && highlights.length === 0) {
      return setError("Add at least one benefit toggle, free delivery threshold, or perk card for this Benefits Pass.");
    }
    if (Object.values(piecesNum).some((n) => n < 0 || n > MAX_PIECES)) return setError(`Each piece service can include 0 to ${MAX_PIECES} pieces.`);
    if (!(validityDays >= 1 && validityDays <= 365)) return setError("Validity must be 1 to 365 days.");
    if (!(pickupCount >= 0 && pickupCount <= 60 && Number.isInteger(pickupCount))) return setError("Pickups must be a whole number from 0 (no limit) to 60.");
    if (!(pickupTotal >= 0 && pickupTotal <= 60 && Number.isInteger(pickupTotal))) return setError("Total pickups cap must be a whole number from 0 (no cap) to 60.");
    if (maxKg !== null && !(maxKg > 0 && maxKg <= 100)) return setError("Max kg per pickup must be between 1 and 100, or empty.");
    if (turnaround !== null && !(turnaround >= 6 && turnaround <= 240)) return setError("Turnaround must be 6 to 240 hours, or empty.");
    if (!(price > 0)) return setError("Enter a price above 0.");
    if (price < floor) return setError(`Price must be at least ₹${floor} for what this plan includes.`);
    if (!isSociety && societyPrice !== null && !(societyPrice >= floor)) {
      return setError(`Society price must be at least ₹${floor} (or leave blank to match the regular price).`);
    }
    if (!isNaN(original) && original < price) return setError("Original price can't be lower than the price (leave it empty for no strike-through).");
    const discountPct = form.discountPercent === "" ? 0 : num(form.discountPercent);
    if (!(discountPct >= 0 && discountPct <= 100)) return setError("Discount must be between 0 and 100%.");
    if (discountPct > 0 && form.discountScope === "categories" && form.discountCategories.length === 0)
      return setError("Pick at least one category for the discount, or choose All services.");
    if (discountPct > 0 && form.discountScope === "services" && form.discountServices.length === 0)
      return setError("Pick at least one service for the discount, or choose All services.");
    if (!isNew && Number(plan.price) > 0 && price < Number(plan.price) * 0.7 &&
      !window.confirm(`This cuts the price from ₹${plan.price} to ₹${price} (more than 30% off). Customers pay the new price straight away. Continue?`)) return;

    setSaving(true);
    setError("");
    try {
      const includes = planIncludes({ ...preview, kg: kgNum });
      const discountScope = discountPct > 0 ? form.discountScope : "all";
      const serviceNameById = Object.fromEntries(groups.flatMap((g) => g.services).map((x) => [x.id, x.name]));
      let imageUrl = form.imageUrl || "";
      if (imageFile) imageUrl = await uploadServiceImage(imageFile, `plan-${slug(String(form.label)) || kind}`);
      const freeDelVal = form.freeDeliveryAbove === "" || form.freeDeliveryAbove === null || form.freeDeliveryAbove === undefined
        ? null
        : Math.max(0, Math.min(10000, Number(form.freeDeliveryAbove) || 0));
      const cashbackPct = form.walletCashbackPercent === "" ? 0 : Math.max(0, Math.min(50, Math.trunc(Number(form.walletCashbackPercent) || 0)));
      const cashbackMin = form.walletCashbackMinOrder === "" ? 0 : Math.max(0, Number(form.walletCashbackMinOrder) || 0);
      const cashbackCap = form.walletCashbackCap === "" ? 0 : Math.max(0, Math.trunc(Number(form.walletCashbackCap) || 0));
      const extraFee = form.extraPickupFee === "" ? 30 : Math.max(0, Math.min(500, Number(form.extraPickupFee) || 0));
      const data = {
        label: String(form.label).trim() || (isPerksPass ? "Andes Pass" : includes[0] || "Subscription plan"),
        subtitle: String(form.subtitle).trim() || (isPerksPass ? "Exclusive VIP laundry perks on every order" : includes.join(" + ")),
        kind,
        tier: String(form.tier || (isPerksPass ? "pass" : "")).trim().toLowerCase(),
        kg: usesKg ? kgNum : 0,
        kgService: form.kgService,
        pieces: isPerksPass ? { iron: 0, dry_cleaning: 0, shoe_cleaning: 0 } : piecesNum,
        pickups: (pickupCount > 0 || pickupTotal > 0)
          ? {
              count: pickupCount > 0 ? pickupCount : pickupTotal,
              per: form.pickupPer,
              ...(pickupTotal > 0 ? { total: pickupTotal } : {}),
            }
          : null,
        pickupSummary: String(form.pickupSummary || "").trim().slice(0, 80),
        maxKgPerPickup: usesKg ? maxKg : null,
        turnaroundHours: turnaround,
        highlights,
        cardLines,
        terms,
        imageUrl,
        price, validityDays: Math.round(validityDays),
        societyPrice: !isSociety && societyPrice !== null && societyPrice >= MIN_PRICE ? societyPrice : null,
        originalPrice: isNaN(original) ? price : original,
        badge: String(form.badge).trim(),
        bonusText: String(form.bonusText).trim().slice(0, 80),
        discountPercent: discountPct > 0 ? Math.round(discountPct) : 0,
        discountScope,
        discountCategories: discountScope === "categories" ? form.discountCategories : [],
        discountCategoryNames: discountScope === "categories" ? form.discountCategories.map(catLabel) : [],
        discountServices: discountScope === "services" ? form.discountServices : [],
        discountServiceNames: discountScope === "services"
          ? form.discountServices.map((id) => serviceNameById[id]).filter(Boolean) : [],
        walletCashbackPercent: cashbackPct,
        walletCashbackMinOrder: cashbackMin,
        walletCashbackCap: cashbackCap,
        extraPickupFee: extraFee,
        freeDeliveryAbove: freeDelVal,
        freeSteamIroningUpgrade: hasPerkKey("freeSteamIroningUpgrade"),
        separateWash: hasPerkKey("separateWash"),
        prioritySlots: hasPerkKey("prioritySlots"),
        ecoFriendly: hasPerkKey("ecoFriendly"),
        support24x7: hasPerkKey("support24x7"),
        guarantee120Min: hasPerkKey("guarantee120Min"),
        orderPerks: cleanOrderPerksList,
        eyebrowText: String(form.eyebrowText || "").trim().slice(0, 40),
        passPillText: String(form.passPillText || "").trim().slice(0, 24),
        validityStripText: String(form.validityStripText || "").trim().slice(0, 100),
        featuredSectionTitle: String(form.featuredSectionTitle || "").trim().slice(0, 50),
        vipSectionTitle: String(form.vipSectionTitle || "").trim().slice(0, 60),
        vipRightLabel: String(form.vipRightLabel || "").trim().slice(0, 50),
        trustBadges: cleanTrustBadges,
        trustRightTag: String(form.trustRightTag || "").trim().slice(0, 50),
        heroBgStart: cleanHexOrEmpty(form.heroBgStart),
        heroBgEnd: cleanHexOrEmpty(form.heroBgEnd),
        accentColor: cleanHexOrEmpty(form.accentColor),
        promoTag: String(form.promoTag || "").trim().slice(0, 60),
        offerLabel: String(form.offerLabel || "").trim().slice(0, 60),
        calloutText: String(form.calloutText || "").trim().slice(0, 60),
        savingsText: String(form.savingsText || "").trim().slice(0, 60),
        ctaLabel: String(form.ctaLabel || "").trim().slice(0, 40),
        featuredBenefits: cleanFeatured,
        vipPerks: cleanVip,
        webCardSize: ["compact", "standard", "expanded"].includes(String(form.webCardSize || "").toLowerCase()) ? String(form.webCardSize).toLowerCase() : "standard",
        sortOrder: isNaN(num(form.sortOrder)) ? nextOrder : num(form.sortOrder),
        active: !!form.active,
        updatedAt: serverTimestamp(),
      };
      const id = isNew ? `${isSociety ? "soc" : isStudent ? "stu" : "plan"}_${slug(data.label) || kind}_${Date.now().toString(36)}` : plan.id;
      const batch = writeBatch(db);
      if (isNew) batch.set(doc(db, collectionName, id), { ...data, createdAt: serverTimestamp() });
      else batch.update(doc(db, collectionName, id), data);
      batch.set(doc(collection(db, "admin_settings_audit")), auditEntry(id, isNew ? "create" : "update", plan, data, collectionName));
      await batch.commit();
      onSaved();
    } catch (err) {
      setError(err?.code === "permission-denied"
        ? "Couldn't save: either your account isn't an admin, or the plan breaks a limit (price floor, kg or piece counts)."
        : err?.message || "Could not save the plan.");
      setSaving(false);
    }
  };

  const field = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-500 bg-white";
  const lab = "mb-1 block text-xs font-bold uppercase tracking-wide text-slate-500";
  const section = "mt-5 border-t border-slate-100 pt-4";
  const chip = (on) => `rounded-xl border px-3 py-2 text-left text-sm ${on ? "border-blue-500 bg-blue-50 text-blue-800" : "border-slate-200 text-slate-600 hover:bg-slate-50"}`;
  const includes = planIncludes(preview);
  const rules = planRules(preview);
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-2 sm:p-4">
      <div className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 sm:px-6">
          <h2 className="text-base font-extrabold text-slate-900 sm:text-lg">{isNew ? (isSociety ? "New society plan" : isStudent ? "New student plan" : "New subscription plan") : (isSociety ? "Edit society plan" : isStudent ? "Edit student plan" : "Edit plan")}</h2>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs font-bold lg:hidden">
              <button
                type="button"
                onClick={() => setMobileView("edit")}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 ${mobileView === "edit" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
              >
                <FiEdit2 size={12} />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileView("preview")}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 ${mobileView === "preview" ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
              >
                <FiEye size={12} />
                <span>Preview</span>
              </button>
            </div>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"><FiX size={20} /></button>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-12">
          <div className={`${mobileView === "preview" ? "hidden lg:block" : "block"} min-h-0 overflow-y-auto p-4 sm:p-6 lg:col-span-7`}>

        {!isSociety && !isStudent && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">Dec 2026 Spec Quick-Fill</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, ...PLUS_SUB_DEC2026_PRESET }))}
                className="rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-bold text-blue-800 hover:bg-blue-50"
              >
                Load Plus Subscription (₹499)
              </button>
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, ...PREMIUM_SUB_DEC2026_PRESET }))}
                className="rounded-lg border border-slate-900 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:bg-slate-800"
              >
                Load Premium Subscription (₹999)
              </button>
            </div>
          </div>
        )}

        <label className={lab}>What the plan covers</label>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {PLAN_KINDS.map((k) => (
            <button key={k.value} type="button" className={chip(kind === k.value)} onClick={() => setForm((f) => ({ ...f, kind: k.value }))}>
              <span className="block font-bold">{k.label}</span>
              <span className="block text-[11px] opacity-70">{k.hint}</span>
            </button>
          ))}
        </div>

        {isPerksPass && (
          <div className="mt-4 space-y-5 rounded-2xl border border-blue-200 bg-blue-50/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold uppercase tracking-wider text-blue-900">Benefits Pass Builder</p>
                <p className="text-[11px] text-blue-800/80">Every label, color, perk, and card below is fully editable. Leave any text blank to hide it.</p>
              </div>
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, ...ANDES_PASS_PRESET }))}
                className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-700"
              >
                Load Andes Pass (₹49) preset
              </button>
            </div>

            <div className="space-y-2">
              <label className={lab}>Website Card Size</label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {PASS_CARD_SIZES.map((sz) => {
                  const active = (form.webCardSize || "standard") === sz.value;
                  return (
                    <button
                      key={sz.value}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, webCardSize: sz.value }))}
                      className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                        active
                          ? "border-blue-600 bg-white text-blue-900 shadow-sm ring-1 ring-blue-500/30"
                          : "border-slate-200 bg-white/70 text-slate-600 hover:border-blue-300"
                      }`}
                    >
                      <span className="block text-xs font-extrabold">{sz.label}</span>
                      <span className="block text-[10.5px] opacity-75">{sz.hint}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className={lab}>Theme &amp; Colors</label>
              <div className="flex flex-wrap gap-1.5">
                {PASS_THEME_SWATCHES.map((sw) => (
                  <button
                    key={sw.name}
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, heroBgStart: sw.heroBgStart, heroBgEnd: sw.heroBgEnd, accentColor: sw.accentColor }))}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:border-blue-400"
                  >
                    <span className="h-3 w-3 rounded-full" style={{ background: `linear-gradient(135deg, ${sw.heroBgStart}, ${sw.heroBgEnd})` }} />
                    <span>{sw.name}</span>
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {[
                  ["heroBgStart", "Hero Start"],
                  ["heroBgEnd", "Hero End"],
                  ["accentColor", "Accent / Pill"],
                ].map(([key, lbl]) => (
                  <div key={key} className="rounded-xl border border-slate-200 bg-white p-2">
                    <span className="mb-1 block text-[10px] font-bold uppercase text-slate-500">{lbl}</span>
                    <div className="flex items-center gap-2">
                      <input type="color" value={/^#([0-9a-fA-F]{6})$/.test(form[key]) ? form[key] : "#0A3A82"} onChange={set(key)} className="h-8 w-9 shrink-0 cursor-pointer rounded border border-slate-200 bg-white p-0.5" />
                      <input className="w-full rounded-lg border border-slate-200 px-2 py-1 font-mono text-xs outline-none focus:border-blue-500" value={form[key]} onChange={set(key)} placeholder="#0A3A82" />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className={lab}>Header &amp; Section Copy</label>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Free pickup &amp; delivery above (₹)</span>
                  <input className={field} type="number" min="0" max="10000" value={form.freeDeliveryAbove} onChange={set("freeDeliveryAbove")} placeholder="blank = default, 0 = always free" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Eyebrow text</span>
                  <input className={field} maxLength={40} value={form.eyebrowText} onChange={set("eyebrowText")} placeholder="e.g. INTRODUCING (blank hides)" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Pass pill text</span>
                  <input className={field} maxLength={24} value={form.passPillText} onChange={set("passPillText")} placeholder="e.g. pass (blank hides)" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Promo ribbon</span>
                  <input className={field} maxLength={60} value={form.promoTag} onChange={set("promoTag")} placeholder="e.g. CHRISTMAS WEEK · 50% OFF" />
                </div>
                <div className="sm:col-span-2">
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Custom validity strip (optional, blank = auto)</span>
                  <input className={field} maxLength={100} value={form.validityStripText} onChange={set("validityStripText")} placeholder="Validity: 30 Days | 50% OFF on ₹99 | Get at ₹49" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Exclusive section badge</span>
                  <input className={field} maxLength={50} value={form.featuredSectionTitle} onChange={set("featuredSectionTitle")} placeholder="e.g. EXCLUSIVE BENEFITS" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Callout text (right of badge)</span>
                  <input className={field} maxLength={60} value={form.calloutText} onChange={set("calloutText")} placeholder="e.g. Pays for itself in 1 order" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">VIP section heading</span>
                  <input className={field} maxLength={60} value={form.vipSectionTitle} onChange={set("vipSectionTitle")} placeholder="e.g. PLUS 4 MORE VIP PERKS" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">VIP right label</span>
                  <input className={field} maxLength={50} value={form.vipRightLabel} onChange={set("vipRightLabel")} placeholder="e.g. All included in ₹49" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Trust strip right pill</span>
                  <input className={field} maxLength={50} value={form.trustRightTag} onChange={set("trustRightTag")} placeholder="e.g. Limited Time Offer" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Footer offer caption</span>
                  <input className={field} maxLength={60} value={form.offerLabel} onChange={set("offerLabel")} placeholder="e.g. Limited Christmas Offer" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">Savings highlight</span>
                  <input className={field} maxLength={60} value={form.savingsText} onChange={set("savingsText")} placeholder="e.g. Save up to ₹500/mo" />
                </div>
                <div>
                  <span className="mb-1 block text-[11px] font-semibold text-slate-600">CTA button text</span>
                  <input className={field} maxLength={40} value={form.ctaLabel} onChange={set("ctaLabel")} placeholder="e.g. Unlock Pass Now" />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className={lab}>Trust Strip Items (max 6)</label>
                <button type="button" disabled={form.trustBadges.length >= 6} onClick={addTrustBadge} className="text-xs font-bold text-blue-700 hover:underline disabled:opacity-40">+ Add item</button>
              </div>
              {form.trustBadges.length === 0 ? (
                <p className="text-[11px] italic text-slate-500">Empty. Click + Add item to show checkmark highlights above the price bar.</p>
              ) : (
                <div className="space-y-2">
                  {form.trustBadges.map((item, idx) => (
                    <div key={`tb-${idx}`} className="flex items-center gap-2">
                      <input className={field} maxLength={50} value={item} onChange={(e) => updateTrustBadge(idx, e.target.value)} placeholder="e.g. Instant Activation" />
                      <button type="button" onClick={() => removeTrustBadge(idx)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-200 bg-white text-red-600 hover:bg-red-50" aria-label="Remove"><FiX size={14} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className={lab}>Functional / Order Perks (max 12)</label>
                <button type="button" disabled={form.orderPerks.length >= 12} onClick={addOrderPerk} className="text-xs font-bold text-blue-700 hover:underline disabled:opacity-40">+ Add perk</button>
              </div>
              <p className="text-[11px] text-slate-500">Saved onto customer orders &amp; checkout banners. Edit labels/keys freely or delete any row.</p>
              {form.orderPerks.length === 0 ? (
                <p className="text-[11px] italic text-slate-500">No order perks added yet.</p>
              ) : (
                <div className="space-y-2">
                  {form.orderPerks.map((item, idx) => (
                    <div key={`op-${idx}`} className="grid grid-cols-1 gap-2 rounded-xl border border-slate-200 bg-white p-2.5 sm:grid-cols-12 sm:items-center">
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 sm:col-span-2">
                        <input type="checkbox" checked={item.enabled !== false} onChange={(e) => updateOrderPerk(idx, "enabled", e.target.checked)} />
                        <span>On</span>
                      </label>
                      <input className={`${field} sm:col-span-5`} maxLength={80} value={item.label} onChange={(e) => updateOrderPerk(idx, "label", e.target.value)} placeholder="Perk label shown on orders" />
                      <input className={`${field} font-mono text-xs sm:col-span-4`} maxLength={40} value={item.key} onChange={(e) => updateOrderPerk(idx, "key", e.target.value)} placeholder="key (e.g. separateWash)" />
                      <button type="button" onClick={() => removeOrderPerk(idx)} className="flex h-9 items-center justify-center rounded-lg border border-red-200 px-2 text-red-600 hover:bg-red-50 sm:col-span-1" aria-label="Remove"><FiX size={14} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className={lab}>Exclusive Benefits Cards (max 10)</label>
                <button type="button" disabled={form.featuredBenefits.length >= 10} onClick={() => addPerkCard("featuredBenefits", "truck")} className="text-xs font-bold text-blue-700 hover:underline disabled:opacity-40">+ Add benefit</button>
              </div>
              {form.featuredBenefits.map((item, idx) => (
                <div key={`fb-${idx}`} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <select className={`${field} sm:w-44`} value={item.icon} onChange={(e) => updatePerkCard("featuredBenefits", idx, "icon", e.target.value)}>
                      {PASS_ICON_OPTIONS.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
                    </select>
                    <input className={`${field} flex-1`} maxLength={80} value={item.title} onChange={(e) => updatePerkCard("featuredBenefits", idx, "title", e.target.value)} placeholder="Card title" />
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" disabled={idx === 0} onClick={() => movePerkCard("featuredBenefits", idx, -1)} className="flex h-9 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35" aria-label="Move up"><FiArrowUp size={13} /></button>
                      <button type="button" disabled={idx === form.featuredBenefits.length - 1} onClick={() => movePerkCard("featuredBenefits", idx, 1)} className="flex h-9 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35" aria-label="Move down"><FiArrowDown size={13} /></button>
                      <button type="button" onClick={() => removePerkCard("featuredBenefits", idx)} className="flex h-9 w-8 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50" aria-label="Remove"><FiX size={14} /></button>
                    </div>
                  </div>
                  <input className={field} maxLength={160} value={item.subtitle} onChange={(e) => updatePerkCard("featuredBenefits", idx, "subtitle", e.target.value)} placeholder="Full description / subtitle" />
                </div>
              ))}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className={lab}>VIP Perks Grid Cards (max 12)</label>
                <button type="button" disabled={form.vipPerks.length >= 12} onClick={() => addPerkCard("vipPerks", "bolt")} className="text-xs font-bold text-blue-700 hover:underline disabled:opacity-40">+ Add VIP perk</button>
              </div>
              {form.vipPerks.map((item, idx) => (
                <div key={`vp-${idx}`} className="space-y-2 rounded-xl border border-slate-200 bg-white p-3">
                  <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <select className={`${field} sm:w-44`} value={item.icon} onChange={(e) => updatePerkCard("vipPerks", idx, "icon", e.target.value)}>
                      {PASS_ICON_OPTIONS.map(([val, lbl]) => <option key={val} value={val}>{lbl}</option>)}
                    </select>
                    <input className={`${field} flex-1`} maxLength={80} value={item.title} onChange={(e) => updatePerkCard("vipPerks", idx, "title", e.target.value)} placeholder="Perk title" />
                    <div className="flex shrink-0 items-center gap-1">
                      <button type="button" disabled={idx === 0} onClick={() => movePerkCard("vipPerks", idx, -1)} className="flex h-9 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35" aria-label="Move up"><FiArrowUp size={13} /></button>
                      <button type="button" disabled={idx === form.vipPerks.length - 1} onClick={() => movePerkCard("vipPerks", idx, 1)} className="flex h-9 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-35" aria-label="Move down"><FiArrowDown size={13} /></button>
                      <button type="button" onClick={() => removePerkCard("vipPerks", idx)} className="flex h-9 w-8 items-center justify-center rounded-lg border border-red-200 text-red-600 hover:bg-red-50" aria-label="Remove"><FiX size={14} /></button>
                    </div>
                  </div>
                  <input className={field} maxLength={160} value={item.subtitle} onChange={(e) => updatePerkCard("vipPerks", idx, "subtitle", e.target.value)} placeholder="Full description / subtitle" />
                </div>
              ))}
            </div>
          </div>
        )}

        {usesKg && (
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className={lab}>Kg service</label>
              <div className="grid grid-cols-2 gap-2">
                {KG_SERVICES.map((s) => (
                  <button key={s.value} type="button" className={chip(form.kgService === s.value)} onClick={() => setForm((f) => ({ ...f, kgService: s.value }))}>
                    <span className="font-bold">{s.label}</span>
                  </button>
                ))}
              </div>
            </div>
            <div><label className={lab}>Kg included</label><input className={field} type="number" min="0" step="0.5" value={form.kg} onChange={set("kg")} /></div>
            <div><label className={lab}>Max kg per pickup</label><input className={field} type="number" min="0" step="0.5" value={form.maxKgPerPickup} onChange={set("maxKgPerPickup")} placeholder="no limit" /></div>
          </div>
        )}

        {usesPieces && (
          <div className="mt-4">
            <label className={lab}>Pieces included per service (0 = not included)</label>
            <div className="grid grid-cols-3 gap-3">
              {PIECE_SERVICES.map((s) => (
                <div key={s.value}>
                  <span className="mb-1 block text-xs font-semibold text-slate-600">{s.label} ({s.unit})</span>
                  <input className={field} type="number" min="0" max={MAX_PIECES} step="1" value={form.pieces[s.value]} onChange={setPiece(s.value)} placeholder="0" />
                </div>
              ))}
            </div>
          </div>
        )}

        <div className={section}>
          <label className={lab}>Pickups &amp; Turnaround</label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-slate-500">Per period</span>
              <input className={field} type="number" min="0" max="60" step="1" value={form.pickupCount} onChange={set("pickupCount")} placeholder="0 = unlimited" />
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-slate-500">Period</span>
              <select className={field} value={form.pickupPer} onChange={set("pickupPer")}>
                <option value="week">per week</option>
                <option value="month">per month</option>
              </select>
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-slate-500">Total pickups cap</span>
              <input className={field} type="number" min="0" max="60" step="1" value={form.pickupTotal} onChange={set("pickupTotal")} placeholder="0 = no cap" />
            </div>
            <div>
              <span className="mb-1 block text-[11px] font-semibold text-slate-500">Turnaround (hrs)</span>
              <input className={field} type="number" min="6" max="240" step="1" value={form.turnaroundHours} onChange={set("turnaroundHours")} placeholder="Default (48)" />
            </div>
          </div>
        </div>

        <div className={`${section} grid grid-cols-2 gap-3`}>
          <div className="col-span-2"><label className={lab}>Plan name</label><input className={field} value={form.label} onChange={set("label")} placeholder={includes[0] || "e.g. 10 kg Plan"} /></div>
          <div className="col-span-2"><label className={lab}>Subtitle</label><input className={field} value={form.subtitle} onChange={set("subtitle")} placeholder={includes.join(" + ") || "Wash & Iron"} /></div>
          <div><label className={lab}>{isSociety ? "Society price (₹)" : "Regular price (₹)"}</label><input className={field} type="number" min="0" value={form.price} onChange={set("price")} /><span className="mt-1 block text-[11px] text-slate-400">At least ₹{floor}</span></div>
          {!isSociety && (
            <div><label className={lab}>Society price (₹, optional)</label><input className={field} type="number" min="0" value={form.societyPrice} onChange={set("societyPrice")} placeholder="Blank = same as regular" /><span className="mt-1 block text-[11px] text-slate-400">Shown to stall-code customers</span></div>
          )}
          <div><label className={lab}>Original price (₹)</label><input className={field} type="number" min="0" value={form.originalPrice} onChange={set("originalPrice")} placeholder="optional" /></div>
          <div><label className={lab}>Validity (days)</label><input className={field} type="number" min="1" max="365" value={form.validityDays} onChange={set("validityDays")} /></div>
          <div><label className={lab}>Badge</label><input className={field} value={form.badge} onChange={set("badge")} placeholder="e.g. Best value" /></div>
          <div><label className={lab}>Sort order</label><input className={field} type="number" value={form.sortOrder} onChange={set("sortOrder")} /></div>
          <div>
            <label className={lab}>Card theme tier</label>
            <select className={field} value={form.tier} onChange={set("tier")}>
              <option value="">Auto</option>
              <option value="pass">Andes Pass</option>
              <option value="starter">Starter</option>
              <option value="plus">Plus</option>
              <option value="premium">Premium</option>
            </select>
          </div>
          <div><label className={lab}>Wallet cashback % (optional)</label><input className={field} type="number" min="0" max="50" step="1" value={form.walletCashbackPercent} onChange={set("walletCashbackPercent")} placeholder="e.g. 5 or 20" /></div>
          <div><label className={lab}>Cashback min order (₹)</label><input className={field} type="number" min="0" value={form.walletCashbackMinOrder} onChange={set("walletCashbackMinOrder")} placeholder="e.g. 149" /></div>
          <div><label className={lab}>Cashback cap (₹, 0 = default)</label><input className={field} type="number" min="0" value={form.walletCashbackCap} onChange={set("walletCashbackCap")} placeholder="0 = global cap" /></div>
          <div><label className={lab}>Extra pickup fee (₹)</label><input className={field} type="number" min="0" max="500" value={form.extraPickupFee} onChange={set("extraPickupFee")} placeholder="default 30" /></div>
          <div className="col-span-2"><label className={lab}>Pickup summary override (optional)</label><input className={field} maxLength={80} value={form.pickupSummary} onChange={set("pickupSummary")} placeholder="e.g. 5 free pickups, ₹30 each after" /></div>
          <div className="col-span-2">
            <label className={lab}>Card picture (optional)</label>
            <div className="flex items-center gap-3">
              <div className="flex h-20 w-20 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50">
                {imagePreview ? <img src={imagePreview} alt="" className="h-full w-full object-contain" /> : <span className="px-1 text-center text-[10px] text-slate-400">App default</span>}
              </div>
              <div className="space-y-1">
                <label className="inline-block cursor-pointer rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-50">
                  {imagePreview ? "Change picture" : "Upload picture"}
                  <input type="file" accept="image/*" className="hidden" onChange={pickImage} />
                </label>
                {imagePreview && (
                  <button type="button" onClick={() => { setImageFile(null); setForm((f) => ({ ...f, imageUrl: "" })); }}
                    className="ml-2 text-xs font-bold text-slate-500 hover:text-red-600">Use app default</button>
                )}
                <p className="text-[11px] text-slate-400">Shown on the right of this plan's card in the app. A PNG with a transparent background looks best. Leave it empty to use the app's picture.</p>
              </div>
            </div>
          </div>
          <div className="col-span-2 rounded-xl border border-amber-200 bg-amber-50/50 p-3">
            <label className={lab}>Bonus (optional)</label>
            <input className={field} maxLength={80} value={form.bonusText} onChange={set("bonusText")}
              placeholder="e.g. 2 kg extra free, or 1 free shoe cleaning" />
            <label className={`${lab} mt-3`}>Discount (optional)</label>
            <div className="grid grid-cols-3 gap-3">
              <input className={field} type="number" min="0" max="100" step="1" value={form.discountPercent}
                onChange={set("discountPercent")} placeholder="% off" />
              <select className={`${field} col-span-2`} value={form.discountScope} onChange={set("discountScope")}>
                <option value="all">On all services</option>
                <option value="categories">On whole categories</option>
                <option value="services">On specific services</option>
              </select>
            </div>
            {form.discountScope !== "all" && catalog === null && <p className="mt-2 text-xs text-slate-500">Loading services…</p>}
            {form.discountScope !== "all" && catalog !== null && groups.length === 0 && (
              <p className="mt-2 text-xs text-red-600">No active services found in the catalog.</p>
            )}
            {form.discountScope === "categories" && (
              <div className="mt-2 flex flex-wrap gap-2">
                {groups.map((g) => (
                  <button key={g.key} type="button" onClick={() => toggleIn("discountCategories", g.key)}
                    className={chip(form.discountCategories.includes(g.key))}>
                    {g.label} <span className="text-[11px] opacity-60">({g.services.length})</span>
                  </button>
                ))}
              </div>
            )}
            {form.discountScope === "services" && groups.map((g) => {
              const ids = g.services.map((x) => x.id);
              const allOn = ids.every((id) => form.discountServices.includes(id));
              return (
                <div key={g.key} className="mt-3">
                  <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-600">
                    <input type="checkbox" checked={allOn} onChange={(e) => toggleGroup(ids, e.target.checked)} />
                    {g.label} <span className="font-normal normal-case text-slate-400">({ids.length})</span>
                  </label>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {g.services.map((x) => (
                      <button key={x.id} type="button" onClick={() => toggleIn("discountServices", x.id)}
                        className={chip(form.discountServices.includes(x.id))}>{x.name}</button>
                    ))}
                  </div>
                </div>
              );
            })}
            <p className="mt-2 text-[11px] text-slate-400">Leave both empty and nothing is shown to customers.</p>
          </div>
          <div className="col-span-2">
            <label className={lab}>Extra highlights (one per line, up to 6)</label>
            <textarea className={field} rows={3} value={form.highlights} onChange={set("highlights")} placeholder={"Free pickup and delivery\nPriority handling"} />
          </div>
          <div className="col-span-2">
            <label className={lab}>Card bullet lines override (optional, one per line)</label>
            <textarea className={field} rows={3} value={form.cardLines} onChange={set("cardLines")} placeholder={"Blank uses automatic kg/piece bullets"} />
          </div>
          <div className="col-span-2">
            <label className={lab}>Short card terms (optional, one per line)</label>
            <textarea className={field} rows={2} value={form.terms} onChange={set("terms")} placeholder={"e.g. Valid on regular orders only"} />
          </div>
        </div>

        <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-slate-700">
          <input type="checkbox" checked={form.active} onChange={set("active")} /> Shown in the app
        </label>
        {isSociety ? (
          <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">
            Society plans are shown only to customers who signed up with a society stall code and haven't bought a plan yet.
            Set the original price to the regular plan's price so they see the saving. After this first plan they renew on the regular plans.
          </p>
        ) : null}
        {isStudent ? (
          <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-800">
            Student plans are shown on their own "Student plans" tab in the customer app, next to the regular plans. Any customer can open the tab
            and buy one, so set the price you want students to pay. Only apps updated with the Student tab show them.
          </p>
        ) : null}
        <p className={`mt-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-800 ${isSociety || isStudent ? "hidden" : ""}`}>
          The current app only knows kg plans: it shows piece and "both" plans properly after the next app update. Raising the price of
          one of the 3 built-in plans makes payment activation fail on older apps, so raise those only once the new app is out.
        </p>
          </div>

          <div className={`${mobileView === "edit" ? "hidden lg:block" : "block"} min-h-0 overflow-y-auto border-t border-slate-200 bg-slate-50/70 p-4 sm:p-5 lg:col-span-5 lg:border-l lg:border-t-0`}>
            <PlanLivePreview
              form={form}
              includes={includes}
              rules={rules}
              imagePreview={imagePreview}
              groups={groups}
              isPerksPass={isPerksPass}
              discountTextFn={discountText}
              catLabelFn={catLabel}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div className="min-w-0 flex-1">
            {error && <p className="text-xs font-semibold text-red-600 sm:text-sm">{error}</p>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-bold text-slate-600">Cancel</button>
            <button type="button" disabled={saving} onClick={save} className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
              {saving ? "Saving…" : "Save plan"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Master switch for selling subscriptions: store_settings/config
 * subscriptions_enabled, the field the user app reads. Off hides the Subscribe
 * screen's buy button and the Profile tile for customers without a plan;
 * customers with an active plan keep it and can still book pickups.
 * The app also honours subscriptions_paused_until (a timed pause), so the
 * state shown here matches what the app does.
 */
function SubscriptionsMasterSwitch({ isViewer }) {
  const [cfg, setCfg] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmFlipNext, setConfirmFlipNext] = useState(null);

  useEffect(() => onSnapshot(doc(db, "store_settings", "config"), (snap) => {
    const d = snap.data() || {};
    const until = d.subscriptions_paused_until?.toDate ? d.subscriptions_paused_until.toDate() : null;
    setCfg({ enabled: d.subscriptions_enabled === true, until });
  }, (e) => setError(e.message)), []);

  if (!cfg) return error ? <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p> : null;

  const pauseOver = !cfg.enabled && cfg.until && cfg.until <= new Date();
  const on = cfg.enabled || pauseOver;
  const status = on
    ? "On: customers can see and buy plans."
    : cfg.until
      ? `Paused until ${cfg.until.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}. It turns back on by itself then.`
      : "Off: customers can't see or buy plans. Customers who already have a plan keep it.";

  const flip = () => {
    setConfirmFlipNext(!on);
  };

  const executeFlip = async () => {
    const next = Boolean(confirmFlipNext);
    setSaving(true); setError("");
    try {
      const batch = writeBatch(db);
      // Clearing the pause date makes the switch the only thing that decides.
      batch.set(doc(db, "store_settings", "config"),
        { subscriptions_enabled: next, subscriptions_paused_until: deleteField(), updatedAt: serverTimestamp() }, { merge: true });
      batch.set(doc(collection(db, "admin_settings_audit")), {
        kind: "subscriptions_switch", target: "store_settings/config", action: next ? "turn_on" : "turn_off",
        before: { subscriptions_enabled: cfg.enabled, subscriptions_paused_until: cfg.until ? cfg.until.toISOString() : null },
        after: { subscriptions_enabled: next, subscriptions_paused_until: null },
        by: auth.currentUser?.email || null, byUid: auth.currentUser?.uid || null, at: serverTimestamp(),
      });
      await batch.commit();
    } catch (e) {
      setError(e?.code === "permission-denied"
        ? "Your account can't change store settings. Only the owner accounts can turn subscriptions on or off."
        : e?.message || "Couldn't save.");
      throw e;
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-5 shadow-sm ${on ? "border-emerald-200 bg-emerald-50/60" : "border-slate-200 bg-white"}`}>
      <div className="min-w-0">
        <h2 className="text-base font-extrabold text-slate-900">Subscriptions in the app</h2>
        <p className="text-sm text-slate-600">{status}</p>
        {error && <p className="mt-1 text-sm font-semibold text-red-700">{error}</p>}
      </div>
      <div className="flex items-center gap-2">
        <span className={`text-sm font-bold ${on ? "text-emerald-700" : "text-slate-500"}`}>{on ? "On" : "Off"}</span>
        <button
          type="button" role="switch" aria-checked={on} aria-label={on ? "Turn subscriptions off" : "Turn subscriptions on"}
          disabled={isViewer || saving} onClick={flip}
          className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${on ? "bg-emerald-500" : "bg-slate-300"}`}
        >
          <span className={`inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform ${on ? "translate-x-7" : "translate-x-0.5"}`} />
        </button>
      </div>
      <DestructiveConfirmModal
        open={confirmFlipNext !== null}
        tone="warning"
        confirmKeyword=""
        title={confirmFlipNext ? "Turn Subscriptions ON?" : "Turn Subscriptions OFF?"}
        targetLabel="store_settings/config (subscriptions_enabled)"
        consequences={
          confirmFlipNext
            ? [
                "Customers on the latest app will immediately see and be able to buy subscription plans.",
              ]
            : [
                "Removes the Subscribe screen and Profile tile for customers without an active plan.",
                "Existing subscribers keep their plans and can still book pickups.",
              ]
        }
        confirmLabel={confirmFlipNext ? "Turn Subscriptions ON" : "Turn Subscriptions OFF"}
        onConfirm={executeFlip}
        onClose={() => setConfirmFlipNext(null)}
      />
    </div>
  );
}

/**
 * Global wallet cashback & standard turnaround defaults stored in
 * `store_settings/config`. Only saves when the admin explicitly clicks Save
 * defaults — never mutates live values on load.
 */
function GlobalPlanDefaultsCard({ isViewer }) {
  const [loaded, setLoaded] = useState(null);
  const [form, setForm] = useState({
    enabled: true,
    percent: "2",
    minOrder: "149",
    cap: "100",
    turnaroundHours: "48",
  });
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  useEffect(() => onSnapshot(doc(db, "store_settings", "config"), (snap) => {
    const d = snap.data() || {};
    const cb = d.cashback && typeof d.cashback === "object" ? d.cashback : {};
    const next = {
      enabled: cb.enabled !== false,
      percent: String(cb.percent ?? 2),
      minOrder: String(cb.minOrder ?? 149),
      cap: String(cb.cap ?? 100),
      turnaroundHours: String(d.standard_turnaround_hours ?? d.standardTurnaroundHours ?? 48),
    };
    setLoaded(next);
    setForm((prev) => (dirty ? prev : next));
  }, (e) => setError(e.message)), [dirty]);

  const set = (k) => (e) => {
    setDirty(true);
    setMsg("");
    setError("");
    const val = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [k]: val }));
  };

  const save = async () => {
    const percent = Number(form.percent);
    const minOrder = Number(form.minOrder);
    const cap = Number(form.cap);
    const turnaroundHours = Number(form.turnaroundHours);
    if (!Number.isFinite(percent) || percent < 0 || percent > 50) return setError("Cashback % must be 0 to 50.");
    if (!Number.isFinite(minOrder) || minOrder < 0) return setError("Cashback min order must be 0 or higher.");
    if (!Number.isFinite(cap) || cap < 0) return setError("Cashback cap must be 0 (no cap) or higher.");
    if (!Number.isFinite(turnaroundHours) || turnaroundHours < 6 || turnaroundHours > 240) {
      return setError("Standard turnaround must be between 6 and 240 hours.");
    }
    setSaving(true);
    setError("");
    setMsg("");
    try {
      const nextCashback = {
        enabled: Boolean(form.enabled),
        percent: Math.round(percent * 100) / 100,
        minOrder: Math.round(minOrder),
        cap: Math.round(cap),
      };
      const nextTurnaround = Math.round(turnaroundHours);
      const batch = writeBatch(db);
      batch.set(
        doc(db, "store_settings", "config"),
        { cashback: nextCashback, standard_turnaround_hours: nextTurnaround, updatedAt: serverTimestamp() },
        { merge: true },
      );
      batch.set(doc(collection(db, "admin_settings_audit")), {
        kind: "global_plan_defaults",
        target: "store_settings/config",
        action: "update",
        before: loaded,
        after: { ...nextCashback, turnaroundHours: nextTurnaround },
        by: auth.currentUser?.email || null,
        byUid: auth.currentUser?.uid || null,
        at: serverTimestamp(),
      });
      await batch.commit();
      setDirty(false);
      setMsg("Saved across website & mobile apps.");
    } catch (e) {
      setError(
        e?.code === "permission-denied"
          ? "Your account can't change store settings. Only admin accounts can edit global defaults."
          : e?.message || "Couldn't save global defaults.",
      );
    } finally {
      setSaving(false);
    }
  };

  if (!loaded && !error) return null;
  const inputCls = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 disabled:bg-slate-50";
  const labelCls = "mb-1 block text-[11px] font-bold uppercase tracking-wide text-slate-500";

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">Global Cashback &amp; Turnaround Defaults</h2>
          <p className="text-xs text-slate-500">
            Applies across website &amp; mobile when a plan doesn&apos;t set its own override. Per-plan price, Society price, dry cleaning/ironing counts, pickup limits, cashback %, min order, and turnaround stay editable inside each plan.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700">
          <input type="checkbox" checked={form.enabled} disabled={isViewer || saving} onChange={set("enabled")} />
          <span>Cashback active</span>
        </label>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <label className={labelCls}>Default cashback (%)</label>
          <input className={inputCls} type="number" min="0" max="50" step="0.5" disabled={isViewer || saving} value={form.percent} onChange={set("percent")} />
        </div>
        <div>
          <label className={labelCls}>Cashback min. order (₹)</label>
          <input className={inputCls} type="number" min="0" step="1" disabled={isViewer || saving} value={form.minOrder} onChange={set("minOrder")} />
        </div>
        <div>
          <label className={labelCls}>Cashback cap (₹, 0=none)</label>
          <input className={inputCls} type="number" min="0" step="1" disabled={isViewer || saving} value={form.cap} onChange={set("cap")} />
        </div>
        <div>
          <label className={labelCls}>Standard turnaround (hrs)</label>
          <input className={inputCls} type="number" min="6" max="240" step="1" disabled={isViewer || saving} value={form.turnaroundHours} onChange={set("turnaroundHours")} />
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs">
          {error && <span className="font-semibold text-red-700">{error}</span>}
          {msg && <span className="font-semibold text-emerald-700">{msg}</span>}
          {!error && !msg && dirty && <span className="font-semibold text-amber-700">Unsaved changes</span>}
        </div>
        {!isViewer && (
          <div className="flex items-center gap-2">
            {dirty && (
              <button
                type="button"
                disabled={saving}
                onClick={() => { setForm(loaded); setDirty(false); setError(""); setMsg(""); }}
                className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
              >
                Reset
              </button>
            )}
            <button
              type="button"
              disabled={saving || !dirty}
              onClick={save}
              className="rounded-xl bg-blue-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-45"
            >
              {saving ? "Saving…" : "Save defaults"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Who / why / who told you / approver, then the approver's WhatsApp code. */
function DeleteModal({ plan, defaultName, onClose }) {
  const [step, setStep] = useState("details"); // details → code → done
  const [approvers, setApprovers] = useState(null);
  const [form, setForm] = useState({ deletedByName: defaultName || "", reason: "", authorizedBy: "", approverIndex: "" });
  const [request, setRequest] = useState(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const name = plan.label || `${plan.kg} kg plan`;

  useEffect(() => {
    callFn("getPlanDeletionApprovers", {})
      .then((r) => setApprovers(r.approvers || []))
      .catch((e) => { setApprovers([]); setError(e?.message || "Couldn't load approvers."); });
  }, []);

  const sendCode = async () => {
    if (form.deletedByName.trim().length < 2) return setError("Enter your name.");
    if (form.reason.trim().length < 5) return setError("Enter why this plan is being deleted.");
    if (form.authorizedBy.trim().length < 2) return setError("Enter who told you to delete it.");
    if (form.approverIndex === "") return setError("Pick who should approve this.");
    setBusy(true); setError("");
    try {
      const r = await callFn("requestPlanDeletionOtp", {
        planId: plan.id, deletedByName: form.deletedByName, reason: form.reason,
        authorizedBy: form.authorizedBy, approverIndex: Number(form.approverIndex),
      });
      setRequest(r); setStep("code");
    } catch (e) { setError(e?.message || "Couldn't send the code."); }
    finally { setBusy(false); }
  };

  const confirm = async () => {
    if (!/^\d{6}$/.test(code.trim())) return setError("Enter the 6-digit code.");
    setBusy(true); setError("");
    try {
      const r = await callFn("confirmPlanDeletion", { requestId: request.requestId, code: code.trim() });
      setResult(r); setStep("done");
    } catch (e) { setError(e?.message || "Couldn't delete the plan."); }
    finally { setBusy(false); }
  };

  const input = "mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-red-400 focus:outline-none";
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">Delete plan</h2>
            <p className="text-sm text-slate-500">{name} · {fmt(plan.price)} · {plan.id}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><FiX size={18} /></button>
        </div>

        {step === "details" && (
          <div className="mt-4 space-y-3">
            <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-800">
              The plan leaves this page and the app for good and can't be turned back on. Customers who already have it keep it until it runs out.
            </p>
            <label className="block text-xs font-bold text-slate-600">Your name
              <input className={input} value={form.deletedByName} onChange={set("deletedByName")} maxLength={80} />
            </label>
            <label className="block text-xs font-bold text-slate-600">Why are you deleting it?
              <textarea className={input} rows={3} value={form.reason} onChange={set("reason")} maxLength={500} />
            </label>
            <label className="block text-xs font-bold text-slate-600">Who told you to delete it?
              <input className={input} value={form.authorizedBy} onChange={set("authorizedBy")} maxLength={80} />
            </label>
            <label className="block text-xs font-bold text-slate-600">Send the approval code to
              <select className={input} value={form.approverIndex} onChange={set("approverIndex")} disabled={!approvers}>
                <option value="">{approvers === null ? "Loading…" : approvers.length ? "Pick an approver" : "No approvers set up"}</option>
                {(approvers || []).map((a) => <option key={a.index} value={a.index}>{a.name} ({a.phone})</option>)}
              </select>
            </label>
          </div>
        )}

        {step === "code" && (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-slate-700">
              A 6-digit code was sent on WhatsApp to <b>{request.approverName}</b> ({request.approverPhone}). Ask them for it. It works for 10 minutes.
            </p>
            <input className={`${input} text-center text-lg tracking-[0.4em]`} inputMode="numeric" maxLength={6}
              value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="••••••" autoFocus />
          </div>
        )}

        {step === "done" && (
          <div className="mt-4 space-y-2 text-sm text-slate-700">
            <p className="font-bold text-emerald-700">"{name}" is deleted.</p>
            {result?.activeSubscribers > 0 && (
              <p>{result.activeSubscribers} customer{result.activeSubscribers === 1 ? " has" : "s have"} this plan and keep{result.activeSubscribers === 1 ? "s" : ""} it until it runs out.</p>
            )}
            <p className="text-xs text-slate-500">It's recorded in Deletion history below.</p>
          </div>
        )}

        {error && <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm font-semibold text-red-700">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          {step !== "done" && (
            <button type="button" onClick={onClose} className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">Cancel</button>
          )}
          {step === "details" && (
            <button type="button" onClick={sendCode} disabled={busy || !approvers?.length}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">
              {busy ? "Sending…" : "Send code"}
            </button>
          )}
          {step === "code" && (
            <button type="button" onClick={confirm} disabled={busy}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-50">
              {busy ? "Deleting…" : "Delete plan"}
            </button>
          )}
          {step === "done" && (
            <button type="button" onClick={onClose} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white">Close</button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function AdminSubscriptions({ defaultSection = "regular" }) {
  const { client, logout, isViewer, permissions } = useHostelAuth();
  const canDeletePlans = !isViewer && Boolean(permissions?.canDelete);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const navigate = useNavigate();
  // Leaving this page from the sidebar: tabs with their own page go there,
  // the rest open on the main dashboard (same as the Wallets page).
  const onSidebar = useCallback((tab) => {
    setIsMobileMenuOpen(false);
    const routes = {
      services: "/admin/services", b2b: "/admin/b2b-orders", regular: "/admin/regular-orders", investors: "/admin/investors",
      expenses: "/admin/expenses", salaries: "/admin/salaries", calculator: "/admin/calculator", dailyReport: "/admin/daily-report",
      metaleads: "/admin/meta-leads", coupons: "/admin/coupons", dataExport: "/admin/data-export", wallets: "/admin/wallets",
      andesPass: "/admin/andes-pass", devTierTesting: "/admin/tier-testing", websiteEnhancements: "/admin/website-enhancements",
    };
    if (tab === "subscriptions") return;
    if (routes[tab]) { navigate(routes[tab]); return; }
    navigate("/admin", { state: { initialTab: tab } });
  }, [navigate]);
  const [plans, setPlans] = useState(null);
  const [societyPlans, setSocietyPlans] = useState(null);
  const [studentPlans, setStudentPlans] = useState(null);
  const [section, setSection] = useUrlState("section", defaultSection); // regular | society | student | subscribers | manual
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [editing, setEditing] = useState(undefined); // undefined: closed, null: new
  const [busyId, setBusyId] = useState(null);
  const [confirmPlanModal, setConfirmPlanModal] = useState(null); // { kind: "toggle" | "move", plan } // plan whose on/off switch is saving
  const [deleting, setDeleting] = useState(null); // plan in the delete dialog
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [cutoverOpen, setCutoverOpen] = useState(false);
  const [cutoverBusy, setCutoverBusy] = useState(false);
  const [cutoverNotice, setCutoverNotice] = useState("");

  useEffect(() => onSnapshot(
    query(collection(db, "subscription_plan_deletions"), orderBy("deletedAt", "desc"), limit(50)),
    (snap) => setHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => setHistoryError(err.message),
  ), []);

  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth < 1024;
      setIsSidebarCollapsed(mobile);
      if (!mobile) setIsMobileMenuOpen(false);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => onSnapshot(
    collection(db, "subscription_plans"),
    (snap) => setPlans(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => setLoadError(err.message),
  ), []);

  useEffect(() => onSnapshot(
    collection(db, "society_plans"),
    (snap) => setSocietyPlans(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => setLoadError(err.message),
  ), []);

  useEffect(() => onSnapshot(
    collection(db, "student_plans"),
    (snap) => setStudentPlans(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
    (err) => setLoadError(err.message),
  ), []);

  const isSocietySection = section === "society";
  const isStudentSection = section === "student";
  const coll = isSocietySection ? "society_plans" : isStudentSection ? "student_plans" : "subscription_plans";
  // Deleted plans stay in Firestore (for in-flight payments) but not on this page.
  const byOrder = (list) => (list || []).filter((p) => p.deleted !== true && !p.movedTo).sort(
    (a, b) => (Number(a.sortOrder) || 999) - (Number(b.sortOrder) || 999) || Number(a.kg) - Number(b.kg));
  const regularSorted = useMemo(() => byOrder(plans), [plans]);
  const societySorted = useMemo(() => byOrder(societyPlans), [societyPlans]);
  const studentSorted = useMemo(() => byOrder(studentPlans), [studentPlans]);
  const sorted = isSocietySection ? societySorted : isStudentSection ? studentSorted : regularSorted;
  const nextOrder = sorted.reduce((m, p) => Math.max(m, Number(p.sortOrder) || 0), 0) + 1;
  const isActive = (p) => p.active !== false && p.isActive !== false;

  const cutoverStatus = useMemo(() => {
    const regList = plans || [];
    const hasPlus499 = regList.some((p) => p.id === "plan_plus_sub_499" && isActive(p));
    const hasPrem999 = regList.some((p) => p.id === "plan_premium_sub_999" && isActive(p));
    const activeLegacy = regList.filter(
      (p) =>
        p.deleted !== true &&
        !p.movedTo &&
        isActive(p) &&
        kindOf(p) !== "perks" &&
        p.generation !== "dec2026" &&
        p.id !== "plan_plus_sub_499" &&
        p.id !== "plan_premium_sub_999"
    );
    const activeLegacySoc = (societyPlans || []).filter((p) => p.deleted !== true && !p.movedTo && isActive(p));
    return {
      isLive: hasPlus499 && hasPrem999 && activeLegacy.length === 0 && activeLegacySoc.length === 0,
      hasPlus499,
      hasPrem999,
      activeLegacyCount: activeLegacy.length + activeLegacySoc.length,
    };
  }, [plans, societyPlans]);

  const executeCutover = async () => {
    setCutoverBusy(true);
    setActionError("");
    setCutoverNotice("");
    try {
      const r = await callFn("adminCutoverDec2026Plans", { dryRun: false });
      try {
        window.sessionStorage.removeItem("andes_b2b_subscribers_cache_v1");
        window.sessionStorage.removeItem("andes_b2b_subscribers_cache_v2");
        window.sessionStorage.removeItem("andes_b2b_subscribers_cache_v3");
      } catch {
        // ignore
      }
      const legCount = r?.stats?.activeLegacyCount ?? 0;
      setCutoverNotice(
        `Dec 2026 plans are live (₹499 Plus & ₹999 Premium). ${legCount} active previous-plan subscriber${legCount === 1 ? "" : "s"} kept their exact benefits untouched until expiry.`
      );
      setCutoverOpen(false);
    } catch (err) {
      setActionError(err?.message || "Could not switch to Dec 2026 plans.");
      throw err;
    } finally {
      setCutoverBusy(false);
    }
  };

  const executeToggle = async (p) => {
    const hiding = isActive(p);
    setActionError("");
    setBusyId(p.id);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, coll, p.id), { active: !hiding, updatedAt: serverTimestamp() });
      batch.set(doc(collection(db, "admin_settings_audit")),
        auditEntry(p.id, hiding ? "turn_off" : "turn_on", p, { ...pick(p), active: !hiding }, coll));
      await batch.commit();
    }
    catch (err) { setActionError(err?.message || "Could not update the plan."); }
    finally { setBusyId(null); }
  };

  const toggle = (p) => {
    const hiding = isActive(p);
    if (hiding) {
      setConfirmPlanModal({ kind: "toggle", plan: p });
      return;
    }
    executeToggle(p);
  };

  // Moves a plan to the other section: a copy goes into the other collection
  // (society plans need a soc_ id, which is how the server tells them apart)
  // and the original is switched off and hidden. Customers who already hold
  // the plan keep it, and payments already started for it still activate.
  const movePlan = (p) => {
    setConfirmPlanModal({ kind: "move", plan: p });
  };

  const executeMovePlan = async (p) => {
    const toSociety = !isSocietySection;
    const dest = toSociety ? "society_plans" : "subscription_plans";
    setActionError("");
    setBusyId(p.id);
    try {
      const newId = `${toSociety ? "soc" : "plan"}_${slug(p.label || "") || kindOf(p)}_${Date.now().toString(36)}`;
      const copy = { ...pick(p), movedFrom: p.id, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
      const batch = writeBatch(db);
      batch.set(doc(db, dest, newId), copy);
      batch.update(doc(db, coll, p.id), { active: false, movedTo: newId, updatedAt: serverTimestamp() });
      batch.set(doc(collection(db, "admin_settings_audit")), auditEntry(p.id, `move_to_${toSociety ? "society" : "regular"}`, p, { ...pick(p), movedTo: newId }, coll));
      await batch.commit();
      setSection(toSociety ? "society" : "regular");
    } catch (err) {
      setActionError(err?.code === "permission-denied"
        ? "Couldn't move the plan: your account isn't an admin, or the plan breaks a limit."
        : err?.message || "Could not move the plan.");
    } finally { setBusyId(null); }
  };

  return (
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      <AdminSidebar
        activeTab="subscriptions" setActiveTab={onSidebar} user={client} onLogout={logout}
        isCollapsed={isSidebarCollapsed} setIsCollapsed={setIsSidebarCollapsed}
        isMobileOpen={isMobileMenuOpen} setIsMobileOpen={setIsMobileMenuOpen}
      />
      {editing !== undefined && (
        <PlanModal plan={editing} nextOrder={nextOrder} collectionName={coll} onClose={() => setEditing(undefined)} onSaved={() => setEditing(undefined)} />
      )}
      {deleting && (
        <DeleteModal plan={deleting} defaultName={client?.name || auth.currentUser?.displayName || ""} onClose={() => setDeleting(null)} />
      )}
      <DestructiveConfirmModal
        open={cutoverOpen}
        tone="warning"
        confirmKeyword=""
        title="Switch to Dec 2026 Plans?"
        targetLabel="subscription_plans (Plus ₹499 & Premium ₹999)"
        consequences={[
          "Creates/activates Plus Subscription (₹499: 2 DC, 15 iron, 3 pickups, 5% cashback >₹300) and Premium Subscription (₹999: 5 DC, 30 iron, 5 pickups, 20% cashback >₹300).",
          "Turns OFF Starter and older subscription plans for NEW signups ONLY without changing any fields on those old docs.",
          "Existing subscribers keep every benefit untouched until their expiry date. Legacy Andes Pass bridge stays ON for production/mobile.",
          "Keeps global cashback min order at ₹149 and sets standard turnaround to 48 hours.",
        ]}
        confirmLabel={cutoverBusy ? "Switching…" : "Switch to Dec 2026 Plans"}
        onConfirm={executeCutover}
        onClose={() => setCutoverOpen(false)}
      />
      <DestructiveConfirmModal
        open={Boolean(confirmPlanModal)}
        tone="warning"
        confirmKeyword=""
        title={
          confirmPlanModal?.kind === "toggle"
            ? "Hide Subscription Plan?"
            : `Move Plan to ${isSocietySection ? "Regular" : "Society"}?`
        }
        targetLabel={confirmPlanModal?.plan ? (confirmPlanModal.plan.label || `${confirmPlanModal.plan.kg} kg plan`) : ""}
        consequences={
          confirmPlanModal?.kind === "toggle"
            ? [
                "Customers in the app will stop seeing this plan immediately.",
                "Existing subscribers keep their active plan and in-flight payments still activate.",
              ]
            : isSocietySection
              ? [
                  "Moves this plan to Regular plans visible to all regular customers.",
                  "Society customers see it when they renew.",
                ]
              : [
                  "Moves this plan to Society plans (only visible to customers who signed up with a stall code and haven't bought yet).",
                  "Regular customers stop seeing it and coupons on the original ID stop applying.",
                ]
        }
        confirmLabel={confirmPlanModal?.kind === "toggle" ? "Turn Off Plan" : "Move Plan"}
        onConfirm={() =>
          confirmPlanModal?.kind === "toggle"
            ? executeToggle(confirmPlanModal.plan)
            : executeMovePlan(confirmPlanModal.plan)
        }
        onClose={() => setConfirmPlanModal(null)}
      />
      <main className={`flex min-h-screen flex-1 flex-col transition-all duration-300 ${isSidebarCollapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"} ml-0`}>
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/95 shadow-sm backdrop-blur">
          <div className="flex items-center justify-between gap-4 px-4 py-4 lg:px-8">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setIsMobileMenuOpen(true)} aria-label="Open sidebar"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 shadow-sm lg:hidden">
                <FiMenu size={20} />
              </button>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-slate-400">Admin Portal</p>
                <h1 className="flex items-center gap-2 text-xl font-extrabold tracking-tight text-slate-950">
                  <FiRepeat size={20} className="text-blue-500" /> Subscriptions
                </h1>
              </div>
            </div>
            {!isViewer && section !== "subscribers" && section !== "manual" && section !== "delivery" && (
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setSection("manual")}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-sm font-bold text-white shadow hover:bg-emerald-700">
                  <FiCheckCircle size={15} /> Manual Activate
                </button>
                <button type="button" onClick={() => setEditing(null)}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2 text-sm font-bold text-white shadow hover:bg-blue-700">
                  <FiPlus size={16} /> {isSocietySection ? "New society plan" : isStudentSection ? "New student plan" : "New plan"}
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="space-y-4 p-4 lg:p-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SlidingTabs
              tabs={[
                { id: "subscriptions", label: "Subscriptions" },
                { id: "andesPass", label: "Andes Pass" },
              ]}
              activeId="subscriptions"
              onChange={(id) => { if (id === "andesPass") navigate("/admin/andes-pass"); }}
              layoutId="plans-cross-nav"
            />
            <span className="text-[12px] text-[var(--text-muted)]">
              Manage recurring laundry plans and VIP Andes Pass independently.
            </span>
          </div>
          {cutoverNotice && (
            <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900">
              <span>{cutoverNotice}</span>
              <button type="button" onClick={() => setCutoverNotice("")}><FiX size={14} /></button>
            </div>
          )}
          <div className={`flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-4 py-3.5 text-xs shadow-sm ${
            cutoverStatus.isLive
              ? "border-emerald-200 bg-emerald-50/70 text-emerald-950"
              : "border-amber-200 bg-amber-50/80 text-amber-950"
          }`}>
            <div className="space-y-0.5 max-w-2xl">
              <p className="text-sm font-extrabold">
                {cutoverStatus.isLive
                  ? "Dec 2026 Plans Live (₹499 Plus & ₹999 Premium)"
                  : "Dec 2026 Plan Cutover Ready (Grandfather-Safe)"}
              </p>
              <p className="opacity-90">
                {cutoverStatus.isLive
                  ? "Previous plans are switched off for new signups and preserved untouched so existing subscribers keep their benefits until their end date."
                  : "Switch future buyers to ₹499 Plus and ₹999 Premium while turning off Starter and older plans without touching current subscribers."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate("/admin/subscriptions?section=subscribers&subGen=legacy&subSort=expiry_asc")}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50"
              >
                View Previous Subscribers &amp; End Dates →
              </button>
              {!isViewer && !cutoverStatus.isLive && (
                <button
                  type="button"
                  disabled={cutoverBusy}
                  onClick={() => setCutoverOpen(true)}
                  className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  Switch to Dec 2026 Plans
                </button>
              )}
            </div>
          </div>
          <SubscriptionsMasterSwitch isViewer={isViewer} />
          <GlobalPlanDefaultsCard isViewer={isViewer} />
          <SubscriptionHeroImage isViewer={isViewer} />
          <div className="inline-flex flex-wrap rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
            {[
              ["regular", "Regular plans"],
              ["society", "Society plans"],
              ["student", "Student plans"],
              ["delivery", "Delivery & Min Order"],
              ["subscribers", "Subscribers (Live)"],
              ["manual", "Manual Activation"],
            ].map(([k, label]) => (
              <button key={k} type="button" onClick={() => setSection(k)}
                className={`rounded-lg px-4 py-2 text-sm font-bold ${section === k ? (k === "manual" ? "bg-emerald-600 text-white" : "bg-blue-600 text-white") : "text-slate-600 hover:bg-slate-50"}`}>
                {label}
              </button>
            ))}
          </div>
          {section === "delivery" ? (
            <DeliveryFeeSettingsPanel isViewer={isViewer} />
          ) : section === "manual" ? (
            <ManualSubscriptionActivationPanel
              isViewer={isViewer}
              plans={plans || []}
              societyPlans={societyPlans || []}
              studentPlans={studentPlans || []}
            />
          ) : section === "subscribers" ? (
            <SubscribersLivePanel />
          ) : (
            <>
          <p className="text-xs text-slate-500">
            {isSocietySection
              ? "For customers who signed up at a society stall with a stall code: a special price on their first plan. Regular customers never see these. After the first plan they renew on the regular plans."
              : isStudentSection
                ? "Plans for students, shown on a separate \"Student plans\" tab in the customer app. Any customer can open the tab and buy one. Only apps updated with the Student tab show them."
                : "For everyone else (and for society customers when they renew). First-purchase coupons below give a regular customer a lower price on their first plan only."}
          </p>
          {isSocietySection && <StallCodesPanel isViewer={isViewer} />}
          {!isSocietySection && !isStudentSection && (
            <GuardedSubscriptionCouponsPanel
              isViewer={isViewer}
              plans={regularSorted}
              canOverride={isStrictAdminUser(client)}
              actorEmail={client?.email || ""}
              actorRole={client?.role || ""}
            />
          )}
          {loadError && <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">Could not load plans: {loadError}</p>}
          {actionError && <p className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-700">{actionError}</p>}
          {((isSocietySection ? societyPlans : isStudentSection ? studentPlans : plans) || null) && sorted.length === 0 && !loadError && (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
              {isSocietySection
                ? "No society plans yet. Add the plans stall customers should see for their first purchase."
                : isStudentSection
                  ? "No student plans yet. Add the plans students should see; the Student tab appears in the app once at least one plan is on."
                  : "No plans yet, so the app shows its built-in plans (5, 10 and 20 kg). Once any plan is saved here, the app shows only the plans listed on this page."}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {sorted.map((p) => {
              const active = isActive(p);
              const discounted = Number(p.originalPrice) > Number(p.price);
              return (
                <div key={p.id} className={`rounded-2xl border border-slate-200 bg-white p-5 shadow-sm ${active ? "" : "opacity-60"}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="text-base font-extrabold text-slate-900">{p.label || `${p.kg} kg Plan`}</h3>
                        {kindOf(p) === "perks" && (
                          <span className="rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-amber-900">
                            Legacy Bridge · Manage in Andes Pass tab
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500">{p.subtitle || (kindOf(p) === "perks" ? "VIP Benefits Pass" : "Wash & Iron")}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className={`text-xs font-bold ${active ? "text-emerald-700" : "text-slate-500"}`}>
                        {active ? "On" : "Off"}
                      </span>
                      <button
                        type="button" role="switch" aria-checked={active}
                        aria-label={`${active ? "Turn off" : "Turn on"} ${p.label || `${p.kg} kg plan`}`}
                        disabled={isViewer || busyId === p.id}
                        onClick={() => toggle(p)}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${active ? "bg-emerald-500" : "bg-slate-300"}`}
                      >
                        <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${active ? "translate-x-5" : "translate-x-0.5"}`} />
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap items-baseline gap-2">
                    <span className="text-2xl font-black text-slate-900">{fmt(p.price)}</span>
                    {discounted && <span className="text-sm text-slate-400 line-through">{fmt(p.originalPrice)}</span>}
                    {!isSocietySection && Number(p.societyPrice) >= MIN_PRICE && (
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700">
                        Society {fmt(p.societyPrice)}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-sm font-semibold text-slate-700">{planIncludes(p).join(" + ") || "—"}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {p.validityDays || 30} days · {pickupText(p)}
                    {Number(p.maxKgPerPickup) > 0 ? ` · max ${p.maxKgPerPickup} kg/pickup` : ""}
                    {Number(p.turnaroundHours) > 0 ? ` · ${p.turnaroundHours}h turnaround` : ""}
                  </p>
                  {p.promoTag ? <p className="mt-2 mr-1 inline-block rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-bold text-amber-900">{p.promoTag}</p> : null}
                  {p.badge ? <p className="mt-2 inline-block rounded-md bg-blue-50 px-2 py-0.5 text-xs font-bold text-blue-700">{p.badge}</p> : null}
                  {p.bonusText ? <p className="mt-1 text-xs font-bold text-amber-700">Bonus: {p.bonusText}</p> : null}
                  {discountText(p) ? <p className="mt-1 text-xs font-bold text-emerald-700">{discountText(p)}</p> : null}
                  <p className="mt-2 text-[11px] text-slate-400">Order {p.sortOrder ?? "—"} · {p.id}</p>
                  {!isViewer && (
                    <div className="mt-4 flex gap-2">
                      <button type="button" onClick={() => setEditing(p)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50">
                        <FiEdit2 size={13} /> Edit
                      </button>
                      {!isStudentSection && (
                        <button type="button" onClick={() => movePlan(p)} disabled={busyId === p.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-50 disabled:opacity-50">
                          <FiRepeat size={13} /> {isSocietySection ? "Move to Regular" : "Move to Society"}
                        </button>
                      )}
                      {!isSocietySection && !isStudentSection && canDeletePlans && (
                        <button type="button" onClick={() => setDeleting(p)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 px-3 py-1.5 text-xs font-bold text-red-600 hover:bg-red-50">
                          <FiTrash2 size={13} /> Delete
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!isSocietySection && !isStudentSection && <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <FiClock size={16} className="text-slate-400" /> Deletion history
            </h2>
            {historyError && <p className="mt-2 text-sm text-red-700">Could not load history: {historyError}</p>}
            {history && history.length === 0 && <p className="mt-2 text-sm text-slate-500">No plans have been deleted.</p>}
            {history && history.length > 0 && (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-slate-400">
                    <tr>
                      <th className="py-2 pr-3">When</th><th className="py-2 pr-3">Plan</th><th className="py-2 pr-3">Deleted by</th>
                      <th className="py-2 pr-3">Why</th><th className="py-2 pr-3">Told by</th><th className="py-2 pr-3">Approved by</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 align-top">
                    {history.map((h) => (
                      <tr key={h.id}>
                        <td className="py-2 pr-3 whitespace-nowrap text-slate-600">{tsText(h.deletedAt)}</td>
                        <td className="py-2 pr-3">
                          <p className="font-bold text-slate-900">{h.planLabel}</p>
                          <p className="text-xs text-slate-500">
                            {h.price != null ? fmt(h.price) : "—"} · {h.plan ? planIncludes(h.plan).join(" + ") : ""}
                            {h.plan?.validityDays ? ` · ${h.plan.validityDays} days` : ""}
                          </p>
                          <p className="text-[11px] text-slate-400">
                            {h.planId} · was {h.wasActive ? "on" : "off"}
                            {h.activeSubscribers != null ? ` · ${h.activeSubscribers} active customer${h.activeSubscribers === 1 ? "" : "s"}` : ""}
                          </p>
                        </td>
                        <td className="py-2 pr-3">
                          <p className="font-semibold text-slate-800">{h.deletedByName}</p>
                          <p className="text-xs text-slate-500">{h.deletedByEmail || h.deletedByUid}</p>
                        </td>
                        <td className="py-2 pr-3 text-slate-700 whitespace-pre-wrap">{h.reason}</td>
                        <td className="py-2 pr-3 text-slate-700">{h.authorizedBy}</td>
                        <td className="py-2 pr-3 text-slate-700">{h.approverName} <span className="text-xs text-slate-400">({h.approverPhone})</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
