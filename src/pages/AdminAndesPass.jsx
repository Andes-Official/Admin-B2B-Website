import { useCallback, useEffect, useMemo, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertCircle,
  FiCheck,
  FiCheckCircle,
  FiPlus,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiTrash2,
  FiUserCheck,
  FiUsers,
  FiX,
} from "react-icons/fi";
import { useNavigate } from "react-router-dom";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { DangerZoneModal, RollingNumber, SlidingTabs, StatusPill } from "../components/ui";
import ActivationSourcePill, { formatMembershipExpiry } from "../components/Services/ActivationSourcePill";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { db, functions } from "../firebase";
import { ADMIN_CACHE_KEYS, getOrFetchCached, invalidateCache } from "../utils/adminDataCache";
import { logStaffActivity } from "../utils/staffActivityLog";

const DEFAULT_PASS_FORM = {
  label: "Andes Pass",
  subtitle: "VIP laundry perks on every order",
  promoTag: "INTRO OFFER · ₹49 ONLY",
  price: "49",
  originalPrice: "99",
  validityDays: "30",
  active: true,
  recurringEligible: true,
  freeDeliveryAbove: "149",
  regularFreeDeliveryAbove: "300",
  regularDeliveryFee: "30",
  steamIroningRate: "10",
  regularSteamIroningRate: "15",
  separateWash: true,
  freeSteamIroningUpgrade: true,
  prioritySupport: true,
  prioritySlots: true,
  ecoFriendly: true,
  guarantee120Min: true,
  comparisonRows: [
    { feature: "Membership Price & Validity", regular: "Free (pay per order)", pass: "₹49 intro offer (regular ₹99), 30 days validity" },
    { feature: "Pickup & Delivery Charges", regular: "₹30 on orders ₹149 to ₹300; free only above ₹300", pass: "Free pickup & delivery on all orders above ₹149" },
    { feature: "Wash Type", regular: "Mixed wash if load is high", pass: "100% separate wash" },
    { feature: "Steam Ironing", regular: "₹15 per cloth", pass: "Free steam ironing upgrade, ₹10 per cloth" },
    { feature: "Customer Support", regular: "Standard customer support", pass: "Priority customer support" },
    { feature: "Pickup & Delivery Slots", regular: "Fixed 6 to 10 slot only", pass: "Priority slots (preferred timing)" },
    { feature: "Issue Resolution Time", regular: "48 to 72 hours", pass: "120 minutes guaranteed issue resolution" },
  ],
};

const PERK_TOGGLES = [
  ["separateWash", "100% Separate Wash"],
  ["freeSteamIroningUpgrade", "Free Steam Ironing Upgrade"],
  ["prioritySlots", "Priority Slots"],
  ["prioritySupport", "Priority Customer Support"],
  ["ecoFriendly", "Eco-Friendly Care"],
  ["guarantee120Min", "120-Min Guaranteed Resolution"],
];

function hydratePassForm(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    label: src.label ?? DEFAULT_PASS_FORM.label,
    subtitle: src.subtitle ?? DEFAULT_PASS_FORM.subtitle,
    promoTag: src.promoTag ?? DEFAULT_PASS_FORM.promoTag,
    price: String(src.price ?? DEFAULT_PASS_FORM.price),
    originalPrice: String(src.originalPrice ?? DEFAULT_PASS_FORM.originalPrice),
    validityDays: String(src.validityDays ?? DEFAULT_PASS_FORM.validityDays),
    active: src.active !== false,
    recurringEligible: src.recurringEligible !== false,
    freeDeliveryAbove: String(src.freeDeliveryAbove ?? DEFAULT_PASS_FORM.freeDeliveryAbove),
    regularFreeDeliveryAbove: String(src.regularFreeDeliveryAbove ?? DEFAULT_PASS_FORM.regularFreeDeliveryAbove),
    regularDeliveryFee: String(src.regularDeliveryFee ?? DEFAULT_PASS_FORM.regularDeliveryFee),
    steamIroningRate: String(src.steamIroningRate ?? DEFAULT_PASS_FORM.steamIroningRate),
    regularSteamIroningRate: String(src.regularSteamIroningRate ?? DEFAULT_PASS_FORM.regularSteamIroningRate),
    separateWash: typeof src.separateWash === "boolean" ? src.separateWash : true,
    freeSteamIroningUpgrade: typeof src.freeSteamIroningUpgrade === "boolean" ? src.freeSteamIroningUpgrade : true,
    prioritySupport: typeof src.prioritySupport === "boolean" ? src.prioritySupport : true,
    prioritySlots: typeof src.prioritySlots === "boolean" ? src.prioritySlots : true,
    ecoFriendly: typeof src.ecoFriendly === "boolean" ? src.ecoFriendly : true,
    guarantee120Min: typeof src.guarantee120Min === "boolean" ? src.guarantee120Min : true,
    comparisonRows: Array.isArray(src.comparisonRows) && src.comparisonRows.length > 0
      ? src.comparisonRows.map((r) => ({
          feature: String(r?.feature || ""),
          regular: String(r?.regular || ""),
          pass: String(r?.pass || ""),
        }))
      : DEFAULT_PASS_FORM.comparisonRows.map((r) => ({ ...r })),
  };
}

function fmtDate(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export default function AdminAndesPass() {
  const navigate = useNavigate();
  const { client, logout } = useHostelAuth();
  const isViewer = client?.role === "admin_viewer" || client?.role === "finance";
  const [isMobileOpen, setIsMobileOpen] = useState(false);
  const [section, setSection] = useUrlState("section", "config"); // config | holders | manual
  const [resetModalOpen, setResetModalOpen] = useState(false);

  // Config state
  const [docExists, setDocExists] = useState(true);
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [form, setForm] = useState(DEFAULT_PASS_FORM);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Holders state
  const [holders, setHolders] = useState([]);
  const [holderStats, setHolderStats] = useState({ activeCount: 0, stackedWithSubCount: 0, expiringSoonCount: 0, legacyCount: 0, totalRevenue: 0 });
  const [loadingHolders, setLoadingHolders] = useState(false);
  const [holderScope, setHolderScope] = useState("customers"); // customers | internal | all
  const [holderSearch, setHolderSearch] = useState("");
  const [revokeTarget, setRevokeTarget] = useState(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [revoking, setRevoking] = useState(false);

  // Manual activation state
  const [custQuery, setCustQuery] = useState("");
  const [custResults, setCustResults] = useState([]);
  const [custSearching, setCustSearching] = useState(false);
  const [selectedCust, setSelectedCust] = useState(null);
  const [manualDays, setManualDays] = useState("30");
  const [manualAmount, setManualAmount] = useState("49");
  const [manualMode, setManualMode] = useState("UPI");
  const [manualNote, setManualNote] = useState("");
  const [activating, setActivating] = useState(false);

  const ensureDocFn = useMemo(() => httpsCallable(functions, "adminEnsureAndesPassDoc"), []);
  const listHoldersFn = useMemo(() => httpsCallable(functions, "adminListPassHolders"), []);
  const activateManualFn = useMemo(() => httpsCallable(functions, "adminActivateManualPass"), []);
  const revokePassFn = useMemo(() => httpsCallable(functions, "adminRevokePass"), []);
  const lookupCustFn = useMemo(() => httpsCallable(functions, "adminLookupSubscriptionCustomer"), []);

  useEffect(() => {
    const ref = doc(db, "andes_pass_plans", "andes_pass");
    const unsub = onSnapshot(
      ref,
      (snap) => {
        setDocExists(snap.exists());
        if (snap.exists()) {
          const data = snap.data() || {};
          setForm(hydratePassForm(data));
          setManualAmount(String(data.price ?? 49));
          setManualDays(String(data.validityDays ?? 30));
        }
        setLoadingDoc(false);
      },
      (err) => {
        setErrorMsg(err?.message || "Could not load Andes Pass config.");
        setLoadingDoc(false);
      }
    );
    return () => unsub();
  }, []);

  const loadHolders = useCallback(async (force = false) => {
    setLoadingHolders(true);
    setErrorMsg("");
    try {
      const holdersList = await getOrFetchCached(
        ADMIN_CACHE_KEYS.PASS_HOLDERS,
        async () => {
          const res = await listHoldersFn({});
          return res.data?.holders || [];
        },
        { ttlMs: 5 * 60 * 1000, force }
      );
      const list = Array.isArray(holdersList) ? holdersList : [];
      setHolders(list);
      const activeCount = list.filter((h) => h.status === "active" || h.pass?.active).length;
      const stackedWithSubCount = list.filter((h) => h.hasActiveSubscription || h.stackedWithSub).length;
      const soonMs = Date.now() + 7 * 86400000;
      const expiringSoonCount = list.filter((h) => {
        const exp = Number(h.expiresAtMs || h.pass?.expiresAtMs || 0);
        return exp > Date.now() && exp <= soonMs;
      }).length;
      const legacyCount = list.filter((h) => h.legacy || h.source === "legacy").length;
      const totalRevenue = list.reduce((s, h) => s + (Number(h.amountPaid ?? h.price ?? 0) || 0), 0);
      setHolderStats({ activeCount, stackedWithSubCount, expiringSoonCount, legacyCount, totalRevenue });
    } catch (err) {
      setErrorMsg(err?.message || "Could not load Andes Pass holders.");
    } finally {
      setLoadingHolders(false);
    }
  }, [listHoldersFn]);

  useEffect(() => {
    if (section === "holders") loadHolders();
  }, [section, loadHolders]);

  const handleSeedOrReset = async (forceReset = false) => {
    setSeeding(true);
    setErrorMsg("");
    setNotice("");
    try {
      await ensureDocFn({ forceReset });
      await logStaffActivity({
        action: forceReset ? "andes_pass_reset_default" : "andes_pass_seed_default",
        portal: "b2b",
        category: "money_subs",
        role: client?.role || "admin",
        details: forceReset ? "Reset Andes Pass config to Dec 2026 PDF defaults" : "Initialized Andes Pass catalog document",
      });
      setNotice(forceReset ? "Reset to Dec 2026 PDF defaults." : "Andes Pass catalog initialized live.");
    } catch (err) {
      setErrorMsg(err?.message || "Could not initialize Andes Pass.");
    } finally {
      setSeeding(false);
    }
  };

  const handleSaveConfig = async (e) => {
    e?.preventDefault?.();
    if (isViewer) return;
    setSaving(true);
    setErrorMsg("");
    setNotice("");
    const price = Math.max(1, Number(form.price) || 49);
    const originalPrice = Math.max(price, Number(form.originalPrice) || 99);
    const validityDays = Math.min(365, Math.max(1, Math.round(Number(form.validityDays) || 30)));
    const orderPerks = [
      { key: "separateWash", label: "100% separate wash", enabled: Boolean(form.separateWash) },
      { key: "freeSteamIroningUpgrade", label: `Free steam ironing upgrade (₹${Number(form.steamIroningRate) || 10}/cloth)`, enabled: Boolean(form.freeSteamIroningUpgrade) },
      { key: "prioritySlots", label: "Priority pickup & delivery slots", enabled: Boolean(form.prioritySlots) },
      { key: "prioritySupport", label: "Priority customer support", enabled: Boolean(form.prioritySupport) },
      { key: "ecoFriendly", label: "Eco-friendly care", enabled: Boolean(form.ecoFriendly) },
      { key: "guarantee120Min", label: "120-min guaranteed issue resolution", enabled: Boolean(form.guarantee120Min) },
    ];
    const payload = {
      id: "andes_pass",
      label: String(form.label || "Andes Pass").trim().slice(0, 60),
      subtitle: String(form.subtitle || "").trim().slice(0, 140),
      promoTag: String(form.promoTag || "").trim().slice(0, 60),
      price,
      originalPrice,
      validityDays,
      active: Boolean(form.active),
      recurringEligible: Boolean(form.recurringEligible),
      freeDeliveryAbove: Math.max(0, Math.round(Number(form.freeDeliveryAbove) || 0)),
      regularFreeDeliveryAbove: Math.max(0, Math.round(Number(form.regularFreeDeliveryAbove) || 300)),
      regularDeliveryFee: Math.max(0, Number(form.regularDeliveryFee) || 30),
      steamIroningRate: Math.max(0, Number(form.steamIroningRate) || 10),
      regularSteamIroningRate: Math.max(0, Number(form.regularSteamIroningRate) || 15),
      separateWash: Boolean(form.separateWash),
      freeSteamIroningUpgrade: Boolean(form.freeSteamIroningUpgrade),
      prioritySupport: Boolean(form.prioritySupport),
      prioritySlots: Boolean(form.prioritySlots),
      ecoFriendly: Boolean(form.ecoFriendly),
      guarantee120Min: Boolean(form.guarantee120Min),
      orderPerks,
      comparisonRows: form.comparisonRows
        .map((r) => ({
          feature: String(r.feature || "").trim().slice(0, 60),
          regular: String(r.regular || "").trim().slice(0, 120),
          pass: String(r.pass || "").trim().slice(0, 120),
        }))
        .filter((r) => r.feature),
      updatedAt: serverTimestamp(),
      updatedBy: client?.email || "",
    };
    try {
      await setDoc(doc(db, "andes_pass_plans", "andes_pass"), payload, { merge: true });
      await logStaffActivity({
        action: "andes_pass_config_saved",
        portal: "b2b",
        category: "money_subs",
        role: client?.role || "admin",
        details: `Updated Andes Pass (₹${price} / ₹${originalPrice}, ${validityDays}d, free delivery ≥₹${payload.freeDeliveryAbove}, steam iron ₹${payload.steamIroningRate}/cloth)`,
        metadata: { price, originalPrice, validityDays, active: payload.active },
      });
      setNotice("Andes Pass settings saved live.");
    } catch (err) {
      setErrorMsg(err?.message || "Could not save Andes Pass settings.");
    } finally {
      setSaving(false);
    }
  };

  const handleSearchCustomers = async (e) => {
    e?.preventDefault();
    const q = custQuery.trim();
    if (q.length < 2) return;
    setCustSearching(true);
    setErrorMsg("");
    try {
      const res = await lookupCustFn({ query: q });
      setCustResults(res.data?.customers || []);
    } catch (err) {
      setErrorMsg(err?.message || "Customer lookup failed.");
    } finally {
      setCustSearching(false);
    }
  };

  const handleManualActivate = async () => {
    if (!selectedCust?.uid) return;
    setActivating(true);
    setErrorMsg("");
    setNotice("");
    try {
      await activateManualFn({
        uid: selectedCust.uid,
        phone: selectedCust.phone || "",
        validityDays: Math.max(1, Math.round(Number(manualDays) || 30)),
        amountPaid: Math.max(0, Number(manualAmount) || 0),
        paymentMode: manualMode,
        note: manualNote.trim(),
      });
      await logStaffActivity({
        action: "andes_pass_manual_activate",
        portal: "b2b",
        category: "money_subs",
        role: client?.role || "admin",
        details: `Activated Andes Pass for ${selectedCust.name || selectedCust.phone || selectedCust.uid} (${manualDays}d, ₹${manualAmount})`,
        metadata: { uid: selectedCust.uid, days: manualDays, amount: manualAmount },
      });
      setNotice(`Andes Pass activated for ${selectedCust.name || selectedCust.phone || "customer"} without touching their Subscription.`);
      invalidateCache(ADMIN_CACHE_KEYS.PASS_HOLDERS);
      setManualNote("");
      setSelectedCust(null);
      setCustResults([]);
    } catch (err) {
      setErrorMsg(err?.message || "Could not activate Andes Pass.");
    } finally {
      setActivating(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget?.uid) return;
    setRevoking(true);
    setErrorMsg("");
    try {
      await revokePassFn({ uid: revokeTarget.uid, reason: revokeReason.trim() || "Revoked by admin" });
      await logStaffActivity({
        action: "andes_pass_revoked",
        portal: "b2b",
        category: "money_subs",
        role: client?.role || "admin",
        details: `Revoked Andes Pass for ${revokeTarget.name || revokeTarget.phone || revokeTarget.uid}`,
        metadata: { uid: revokeTarget.uid, reason: revokeReason.trim() },
      });
      setNotice(`Andes Pass revoked for ${revokeTarget.name || revokeTarget.phone || "customer"}. Their Subscription (if any) stayed untouched.`);
      setRevokeTarget(null);
      setRevokeReason("");
      invalidateCache(ADMIN_CACHE_KEYS.PASS_HOLDERS);
      loadHolders(true);
    } catch (err) {
      setErrorMsg(err?.message || "Could not revoke Andes Pass.");
    } finally {
      setRevoking(false);
    }
  };

  const dedupedHolders = useMemo(() => {
    const byKey = new Map();
    for (const h of holders || []) {
      const phoneDigits = String(h.phone || "").replace(/\D/g, "").slice(-10);
      const emailKey = String(h.email || "").trim().toLowerCase();
      const key = phoneDigits.length === 10
        ? `p:${phoneDigits}`
        : emailKey && !emailKey.includes("@laundry.app")
          ? `e:${emailKey}`
          : `u:${h.uid}`;
      const existing = byKey.get(key);
      if (!existing) {
        const count = Math.max(1, Number(h.linkedProfilesCount) || 1);
        byKey.set(key, { ...h, linkedProfilesCount: count, linkedProfiles: Array.isArray(h.linkedProfiles) ? h.linkedProfiles : [] });
      } else {
        const pickNew = Boolean(h.pass?.active && !existing.pass?.active);
        const merged = pickNew ? { ...h } : { ...existing };
        merged.linkedProfilesCount = Math.max(
          (existing.linkedProfilesCount || 1) + 1,
          Number(h.linkedProfilesCount) || 0
        );
        const combinedProfiles = [
          ...(Array.isArray(existing.linkedProfiles) ? existing.linkedProfiles : []),
          ...(Array.isArray(h.linkedProfiles) ? h.linkedProfiles : []),
        ];
        const seenUid = new Set();
        merged.linkedProfiles = combinedProfiles.filter((p) => {
          if (!p?.uid || seenUid.has(p.uid)) return false;
          seenUid.add(p.uid);
          return true;
        });
        byKey.set(key, merged);
      }
    }
    return Array.from(byKey.values());
  }, [holders]);

  const isPassInternal = (h) =>
    Boolean(
      h?.isInternal ||
      h?.pass?.inheritedFromEmployeeBenefit ||
      h?.activation?.channel === "tier_test" ||
      h?.activation?.channel === "employee_benefit" ||
      String(h?.email || "").toLowerCase().endsWith("@andes.co.in")
    );

  const holderScopeCounts = useMemo(() => {
    const internal = dedupedHolders.filter(isPassInternal).length;
    return { total: dedupedHolders.length, internal, customers: dedupedHolders.length - internal };
  }, [dedupedHolders]);

  const filteredHolders = useMemo(() => {
    const q = holderSearch.trim().toLowerCase();
    return dedupedHolders.filter((h) => {
      if (holderScope === "customers" && isPassInternal(h)) return false;
      if (holderScope === "internal" && !isPassInternal(h)) return false;
      if (!q) return true;
      return [h.name, h.phone, h.email, h.uid, h.subscriptionLabel, h.activation?.label, h.internalTag]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [dedupedHolders, holderScope, holderSearch]);

  const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]";

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="andesPass"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Andes Pass"
          subtitle="Manage ₹49/₹99 VIP perk pricing, benefits, comparison table, active Pass holders, and manual activations."
          hideStoreSwitcher
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            !isViewer && section === "config" ? (
              <button
                type="button"
                disabled={saving}
                onClick={handleSaveConfig}
                className="console-btn-primary h-8 px-3 text-[12px] whitespace-nowrap"
              >
                <FiCheckCircle size={13} />
                <span>{saving ? "Saving…" : "Save Changes"}</span>
              </button>
            ) : null
          }
        />

        {/* Hairline Hero Navigation Band */}
        <section className="console-band console-hero-aura mt-1 px-4 py-3.5 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SlidingTabs
              tabs={[
                { id: "subscriptions", label: "Subscriptions" },
                { id: "andesPass", label: "Andes Pass" },
              ]}
              activeId="andesPass"
              onChange={(id) => { if (id === "subscriptions") navigate("/admin/subscriptions"); }}
              layoutId="plans-cross-nav"
            />
            <SlidingTabs
              tabs={[
                { id: "config", label: "Config & Pricing" },
                { id: "holders", label: "Pass Holders" },
                { id: "manual", label: "Manual Activation" },
              ]}
              activeId={section}
              onChange={setSection}
              layoutId="andes-pass-section-tabs"
            />
          </div>
        </section>

        <div className="space-y-5 px-4 py-5 lg:px-6">
          {!docExists && !loadingDoc && (
            <div
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-4 text-[12px]"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
                color: "var(--sem-amber-fg)",
              }}
            >
              <div className="space-y-0.5">
                <p className="text-[13.5px] font-semibold">Andes Pass catalog document is not initialized yet</p>
                <p className="opacity-90">
                  Click once to seed the default Andes Pass values (₹49 intro / ₹99 regular, ₹149 free delivery, ₹10 steam ironing).
                </p>
              </div>
              {!isViewer && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => handleSeedOrReset(false)}
                  className="console-btn-primary shrink-0"
                >
                  <FiPlus size={13} /> {seeding ? "Initializing…" : "Initialize Default Andes Pass"}
                </button>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] font-semibold"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              <span className="flex items-center gap-2"><FiAlertCircle size={14} /> {errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg("")}><FiX size={14} /></button>
            </div>
          )}
          {notice && (
            <div
              className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] font-semibold"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              <span className="flex items-center gap-2"><FiCheck size={14} /> {notice}</span>
              <button type="button" onClick={() => setNotice("")}><FiX size={14} /></button>
            </div>
          )}

          {section === "config" && (
            <form onSubmit={handleSaveConfig} className="grid gap-5 lg:grid-cols-12">
              <div className="space-y-5 lg:col-span-8">
                <section className="console-card space-y-4 p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                    <div>
                      <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                        Pricing &amp; Availability
                      </h2>
                      <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        Independent VIP Pass perks stacking cleanly with Subscriptions.
                      </p>
                    </div>
                    {!isViewer && (
                      <button
                        type="button"
                        disabled={seeding}
                        onClick={() => setResetModalOpen(true)}
                        className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                      >
                        <FiRotateCcw size={11} /> Reset to Dec 2026 PDF Spec
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2.5">
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2 text-[12px] font-medium text-[var(--text-primary)]">
                      <input type="checkbox" checked={form.active} disabled={isViewer} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
                      <span>Active (visible for purchase)</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2 text-[12px] font-medium text-[var(--text-primary)]">
                      <input type="checkbox" checked={form.recurringEligible} disabled={isViewer} onChange={(e) => setForm((f) => ({ ...f, recurringEligible: e.target.checked }))} />
                      <span>Recurring-ready (monthly renewal)</span>
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Pass Label</label>
                      <input className="console-input" disabled={isViewer} value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Promo Tag</label>
                      <input className="console-input" disabled={isViewer} value={form.promoTag} onChange={(e) => setForm((f) => ({ ...f, promoTag: e.target.value }))} placeholder="INTRO OFFER · ₹49 ONLY" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Subtitle</label>
                      <input className="console-input" disabled={isViewer} value={form.subtitle} onChange={(e) => setForm((f) => ({ ...f, subtitle: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Offer / Live Price (₹)</label>
                      <input className="console-input tabular" type="number" min="1" disabled={isViewer} value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Price / Strikethrough (₹)</label>
                      <input className="console-input tabular" type="number" min="1" disabled={isViewer} value={form.originalPrice} onChange={(e) => setForm((f) => ({ ...f, originalPrice: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Validity (days)</label>
                      <input className="console-input tabular" type="number" min="1" max="365" disabled={isViewer} value={form.validityDays} onChange={(e) => setForm((f) => ({ ...f, validityDays: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Pass Free Delivery Above (₹)</label>
                      <input className="console-input tabular" type="number" min="0" disabled={isViewer} value={form.freeDeliveryAbove} onChange={(e) => setForm((f) => ({ ...f, freeDeliveryAbove: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Pass Steam Ironing Rate (₹/cloth)</label>
                      <input className="console-input tabular" type="number" min="0" disabled={isViewer} value={form.steamIroningRate} onChange={(e) => setForm((f) => ({ ...f, steamIroningRate: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Steam Ironing Rate (₹/cloth)</label>
                      <input className="console-input tabular" type="number" min="0" disabled={isViewer} value={form.regularSteamIroningRate} onChange={(e) => setForm((f) => ({ ...f, regularSteamIroningRate: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Free Delivery Above (₹)</label>
                      <input className="console-input tabular" type="number" min="0" disabled={isViewer} value={form.regularFreeDeliveryAbove} onChange={(e) => setForm((f) => ({ ...f, regularFreeDeliveryAbove: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Delivery Fee (₹)</label>
                      <input className="console-input tabular" type="number" min="0" disabled={isViewer} value={form.regularDeliveryFee} onChange={(e) => setForm((f) => ({ ...f, regularDeliveryFee: e.target.value }))} />
                    </div>
                  </div>
                </section>

                <section className="console-card space-y-3 p-5">
                  <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                    Included VIP Perks
                  </h2>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {PERK_TOGGLES.map(([key, label]) => {
                      const on = Boolean(form[key]);
                      return (
                        <label
                          key={key}
                          className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-[12px] font-semibold transition-colors ${
                            on
                              ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                              : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={isViewer}
                            checked={on}
                            onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.checked }))}
                          />
                          <span>{label}</span>
                        </label>
                      );
                    })}
                  </div>
                </section>

                <section className="console-card space-y-3 p-5">
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                    <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                      Regular Users vs Andes Pass Table
                    </h2>
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, comparisonRows: [...f.comparisonRows, { feature: "", regular: "", pass: "" }] }))}
                        className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                      >
                        <FiPlus size={11} /> Add row
                      </button>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    {form.comparisonRows.map((row, idx) => (
                      <div
                        key={idx}
                        className="grid gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 sm:grid-cols-12 sm:items-center"
                      >
                        <input
                          className="console-input bg-[var(--bg-surface)] text-[12px] sm:col-span-3"
                          placeholder="Feature"
                          disabled={isViewer}
                          value={row.feature}
                          onChange={(e) => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.map((r, i) => i === idx ? { ...r, feature: e.target.value } : r) }))}
                        />
                        <input
                          className="console-input bg-[var(--bg-surface)] text-[12px] sm:col-span-4"
                          placeholder="Regular Users"
                          disabled={isViewer}
                          value={row.regular}
                          onChange={(e) => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.map((r, i) => i === idx ? { ...r, regular: e.target.value } : r) }))}
                        />
                        <input
                          className="console-input bg-[var(--bg-surface)] text-[12px] sm:col-span-4"
                          placeholder="Andes Pass Users"
                          disabled={isViewer}
                          value={row.pass}
                          onChange={(e) => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.map((r, i) => i === idx ? { ...r, pass: e.target.value } : r) }))}
                        />
                        {!isViewer && (
                          <button
                            type="button"
                            onClick={() => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.filter((_, i) => i !== idx) }))}
                            aria-label="Remove row"
                            className="inline-flex h-8 w-8 items-center justify-center justify-self-end rounded-lg border transition-colors hover:opacity-85 sm:col-span-1"
                            style={{
                              backgroundColor: "var(--sem-rose-bg)",
                              borderColor: "var(--sem-rose-bd)",
                              color: "var(--sem-rose-fg)",
                            }}
                          >
                            <FiTrash2 size={13} />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </section>

                {!isViewer && (
                  <button
                    type="submit"
                    disabled={saving}
                    className="console-btn-primary px-5 py-2.5 text-[13px]"
                  >
                    <FiCheckCircle size={15} /> {saving ? "Saving…" : "Save Andes Pass Settings"}
                  </button>
                )}
              </div>

              {/* Customer-Facing Live Preview Card (Theme Preserved in Dark Mode) */}
              <aside className="lg:col-span-4">
                <div className="sticky top-16 space-y-2">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Customer Preview
                  </p>
                  <div
                    data-preserve-theme="true"
                    className="space-y-4 rounded-2xl border border-[#d8e1ec] border-l-4 border-l-[#0a6fd8] bg-[#fdfcfa] p-5 shadow-sm"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#0a6fd8]">
                        {form.promoTag || "ANDES PASS"}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${form.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                        {form.active ? "Active" : "Paused"}
                      </span>
                    </div>
                    <div>
                      <h3 className="text-xl font-extrabold text-[#081b33]">{form.label || "Andes Pass"}</h3>
                      <p className="mt-0.5 text-xs text-[#526071]">{form.subtitle}</p>
                    </div>
                    <div className="flex items-baseline gap-2">
                      <span className="text-3xl font-extrabold tabular-nums text-[#081b33]">₹{form.price || 49}</span>
                      {Number(form.originalPrice) > Number(form.price) && (
                        <span className="text-sm tabular-nums text-[#64748b] line-through">₹{form.originalPrice}</span>
                      )}
                      <span className="text-xs text-[#64748b]">/ {form.validityDays || 30} days</span>
                    </div>
                    <ul className="space-y-1.5 border-t border-[#e5e1d8] pt-3 text-xs text-[#081b33]">
                      <li className="flex items-center gap-2"><FiCheck size={12} className="text-[#0a6fd8]" /> Free delivery above ₹{form.freeDeliveryAbove}</li>
                      {form.separateWash && <li className="flex items-center gap-2"><FiCheck size={12} className="text-[#0a6fd8]" /> 100% separate wash</li>}
                      {form.freeSteamIroningUpgrade && <li className="flex items-center gap-2"><FiCheck size={12} className="text-[#0a6fd8]" /> Steam ironing at ₹{form.steamIroningRate}/cloth</li>}
                      {form.prioritySlots && <li className="flex items-center gap-2"><FiCheck size={12} className="text-[#0a6fd8]" /> Priority slots</li>}
                      {form.prioritySupport && <li className="flex items-center gap-2"><FiCheck size={12} className="text-[#0a6fd8]" /> Priority customer support</li>}
                      {form.guarantee120Min && <li className="flex items-center gap-2"><FiCheck size={12} className="text-[#0a6fd8]" /> 120-min guaranteed resolution</li>}
                    </ul>
                    <p className="text-[11px] text-[#64748b]">
                      {form.recurringEligible ? "Recurring-ready · " : ""}Stacks cleanly with Plus / Premium Subscriptions.
                    </p>
                  </div>
                </div>
              </aside>
            </form>
          )}

          {section === "holders" && (
            <div className="space-y-4">
              {/* Hairline KPI Strip */}
              <div className="console-card grid grid-cols-2 divide-y divide-[var(--border-hairline)] overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-y-0">
                {[
                  ["Active Pass Holders", holderStats.activeCount, "var(--sem-emerald-fg)"],
                  ["Stacked w/ Subscription", holderStats.stackedWithSubCount, "var(--accent-ink)"],
                  ["Expiring ≤ 7d", holderStats.expiringSoonCount, "var(--sem-amber-fg)"],
                  ["Legacy Pass (Migrating)", holderStats.legacyCount, "var(--text-primary)"],
                ].map(([lbl, val, color]) => (
                  <div key={lbl} className="p-4">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">{lbl}</p>
                    <p className="mt-1 font-display text-[24px] font-semibold tracking-tight" style={{ color }}>
                      <RollingNumber value={Number(val) || 0} formatINR loading={loadingHolders && holders.length === 0} skeletonWidth="3ch" />
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    ["customers", `Real Customers (${holderScopeCounts.customers})`],
                    ["internal", `Staff & Dev (${holderScopeCounts.internal})`],
                    ["all", `All (${holderScopeCounts.total})`],
                  ].map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setHolderScope(k)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors ${
                        holderScope === k
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                          : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <div className="flex min-w-[220px] max-w-md flex-1 items-center gap-2">
                  <div className="relative flex-1">
                    <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
                    <input
                      className="console-input pl-9"
                      placeholder="Search name, phone, email, or activator…"
                      value={holderSearch}
                      onChange={(e) => setHolderSearch(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => loadHolders(true)}
                    disabled={loadingHolders}
                    className="console-btn-secondary shrink-0"
                  >
                    <FiRefreshCw size={13} className={loadingHolders ? "animate-spin" : ""} /> Refresh
                  </button>
                </div>
              </div>

              <div className="console-card overflow-hidden">
                {loadingHolders ? (
                  <p className="p-8 text-center text-[12.5px] text-[var(--text-muted)]">Loading Pass holders…</p>
                ) : filteredHolders.length === 0 ? (
                  <p className="p-8 text-center text-[12.5px] text-[var(--text-muted)]">No Andes Pass holders found.</p>
                ) : (
                  <div className="console-table-wrap">
                    <table className="console-table text-[12px]">
                      <thead>
                        <tr>
                          <th>Customer</th>
                          <th>Pass Status</th>
                          <th>Also has Subscription</th>
                          <th>Valid Until</th>
                          <th className="text-right">Amount</th>
                          {!isViewer && <th className="text-right">Action</th>}
                        </tr>
                      </thead>
                      <tbody>
                        {filteredHolders.map((h) => (
                          <tr key={h.uid}>
                            <td>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="font-semibold text-[var(--text-primary)]">{h.name || "Unnamed customer"}</p>
                                {h.linkedProfilesCount > 1 && (
                                  <span
                                    className="rounded-full border border-[var(--sem-amber-bd)] bg-[var(--sem-amber-bg)] px-1.5 py-0.5 text-[9.5px] font-semibold"
                                    style={{ color: "var(--sem-amber-fg)" }}
                                    title={
                                      Array.isArray(h.linkedProfiles) && h.linkedProfiles.length > 0
                                        ? `${h.linkedProfilesCount} customer profiles share this phone/email: ${h.linkedProfiles.map((p) => p.label || p.email || p.source || p.uid).join(", ")}`
                                        : `${h.linkedProfilesCount} Firebase user profiles share this phone number or email (read-only grouping).`
                                    }
                                  >
                                    {h.linkedProfilesCount} linked logins
                                  </span>
                                )}
                              </div>
                              <p className="text-[11px] text-[var(--text-muted)]">{h.phone || (h.email && !h.email.includes("@laundry.app") ? h.email : "—")}</p>
                            </td>
                            <td>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <StatusPill
                                  tone={h.pass.active ? "emerald" : h.pass.revoked ? "rose" : "amber"}
                                  label={
                                    h.pass.active
                                      ? h.pass.legacyFromSubscription
                                        ? "Active (Legacy)"
                                        : "Active"
                                      : h.pass.revoked
                                        ? "Revoked"
                                        : "Expired"
                                  }
                                  size="xs"
                                />
                                <ActivationSourcePill row={h} kind="pass" size="xs" />
                              </div>
                            </td>
                            <td>
                              {h.hasSubscription ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  <StatusPill tone="blue" label={h.subscriptionLabel} size="xs" />
                                  {h.subAttribution && (
                                    <ActivationSourcePill row={{ activation: h.subAttribution }} kind="subscription" size="xs" />
                                  )}
                                </div>
                              ) : (
                                <span className="text-[var(--text-subtle)]">No</span>
                              )}
                            </td>
                            <td className="tabular text-[var(--text-secondary)]">
                              {formatMembershipExpiry(h.pass.expiryMs, {
                                isEmployeeBenefit: Boolean(h.pass?.inheritedFromEmployeeBenefit || h.internalTag === "Employee Benefit"),
                              })}
                            </td>
                            <td className="tabular text-right font-semibold text-[var(--text-primary)]">₹{h.pass.amount || 0}</td>
                            {!isViewer && (
                              <td className="text-right">
                                {h.pass.active && !h.pass.legacyFromSubscription && !h.pass.inheritedFromEmployeeBenefit && (
                                  <button
                                    type="button"
                                    onClick={() => setRevokeTarget(h)}
                                    className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors hover:opacity-85"
                                    style={{
                                      backgroundColor: "var(--sem-rose-bg)",
                                      borderColor: "var(--sem-rose-bd)",
                                      color: "var(--sem-rose-fg)",
                                    }}
                                  >
                                    Revoke
                                  </button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {section === "manual" && (
            <div className="console-card space-y-4 p-5">
              <div className="flex items-start gap-3 border-b border-[var(--border-hairline)] pb-4">
                <span
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <FiUserCheck size={16} />
                </span>
                <div>
                  <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                    Manual Andes Pass Activation
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    Activating Andes Pass writes strictly to the customer&apos;s independent Pass slot. Their Plus or Premium Subscription stays completely untouched.
                  </p>
                </div>
              </div>

              <form onSubmit={handleSearchCustomers} className="flex flex-wrap gap-2">
                <input
                  className="console-input max-w-md flex-1"
                  value={custQuery}
                  onChange={(e) => setCustQuery(e.target.value)}
                  placeholder="Search phone, name, email, or UID…"
                />
                <button type="submit" disabled={custSearching} className="console-btn-primary">
                  <FiSearch size={13} /> {custSearching ? "Searching…" : "Find Customer"}
                </button>
              </form>

              {custResults.length > 0 && (
                <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl border border-[var(--border-hairline)]">
                  {custResults.slice(0, 8).map((c) => {
                    const selected = selectedCust?.uid === c.uid;
                    return (
                      <button
                        key={c.uid}
                        type="button"
                        onClick={() => setSelectedCust(c)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-[12px] transition-colors ${
                          selected ? "bg-[var(--accent-soft)]" : "bg-[var(--bg-surface)] hover:bg-[var(--bg-surface-hover)]"
                        }`}
                      >
                        <div>
                          <p className="font-semibold text-[var(--text-primary)]">{c.name || "(no name)"}</p>
                          <p className="text-[11px] text-[var(--text-muted)]">{c.phone || c.email || c.uid}</p>
                        </div>
                        <StatusPill
                          tone={c.subscription?.active ? "blue" : "slate"}
                          label={`Sub: ${c.subscription?.active ? (c.subscription.planLabel || "Active") : "None"}`}
                          size="xs"
                        />
                      </button>
                    );
                  })}
                </div>
              )}

              {selectedCust && (
                <div className="space-y-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">{selectedCust.name || selectedCust.phone}</p>
                      <p className="text-[12px] text-[var(--text-secondary)]">
                        Subscription right now:{" "}
                        <strong className="text-[var(--text-primary)]">
                          {selectedCust.subscription?.active ? (selectedCust.subscription.planLabel || "Active") : "None"}
                        </strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedCust(null)}
                      className="text-[12px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Change
                    </button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className={labelCls}>Validity (days)</label>
                      <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="1" max="365" value={manualDays} onChange={(e) => setManualDays(e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Amount Paid (₹)</label>
                      <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" value={manualAmount} onChange={(e) => setManualAmount(e.target.value)} />
                    </div>
                    <div>
                      <label className={labelCls}>Payment Mode</label>
                      <select className="console-input bg-[var(--bg-surface)]" value={manualMode} onChange={(e) => setManualMode(e.target.value)}>
                        <option value="UPI">UPI</option>
                        <option value="Online">Online</option>
                        <option value="Promo">Complimentary / Promo</option>
                      </select>
                    </div>
                    <div className="sm:col-span-3">
                      <label className={labelCls}>Note / Reference</label>
                      <input className="console-input bg-[var(--bg-surface)]" value={manualNote} onChange={(e) => setManualNote(e.target.value)} placeholder="UTR, receipt #, or reason" />
                    </div>
                  </div>
                  {!isViewer && (
                    <button
                      type="button"
                      disabled={activating}
                      onClick={handleManualActivate}
                      className="console-btn-primary px-5 py-2.5 text-[13px]"
                    >
                      <FiUsers size={15} /> {activating ? "Activating…" : "Activate Andes Pass"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      <DangerZoneModal
        open={resetModalOpen}
        onClose={() => !seeding && setResetModalOpen(false)}
        title="Reset Andes Pass to Spec"
        warning="This overwrites live Andes Pass pricing, promo tag, perks, and comparison table with Dec 2026 PDF defaults."
        confirmPhrase="RESET"
        requireReason={false}
        requirePassword={false}
        confirmLabel="Reset to Spec"
        busy={seeding}
        onConfirm={async () => {
          await handleSeedOrReset(true);
          setResetModalOpen(false);
        }}
      />

      {/* 2-step Revoke Modal */}
      {revokeTarget && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-[var(--text-primary)] shadow-[var(--shadow-lg)]">
            <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">Revoke Andes Pass?</h3>
            <p className="text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              Revoking removes Andes Pass perks for <strong className="text-[var(--text-primary)]">{revokeTarget.name || revokeTarget.phone}</strong>. Any active Plus or Premium Subscription remains untouched.
            </p>
            <input
              className="console-input"
              placeholder="Reason (required)"
              value={revokeReason}
              onChange={(e) => setRevokeReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setRevokeTarget(null); setRevokeReason(""); }}
                className="console-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={revoking || revokeReason.trim().length < 3}
                onClick={handleConfirmRevoke}
                className="console-btn-danger"
              >
                {revoking ? "Revoking…" : "Confirm Revoke"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
