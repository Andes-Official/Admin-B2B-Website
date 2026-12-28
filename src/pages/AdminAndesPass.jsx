import { useCallback, useEffect, useMemo, useState } from "react";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertCircle,
  FiCheck,
  FiCheckCircle,
  FiMenu,
  FiPlus,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiStar,
  FiTrash2,
  FiUserCheck,
  FiUsers,
  FiX,
} from "react-icons/fi";
import { Link, useNavigate } from "react-router-dom";
import AdminSidebar from "../components/Layout/AdminSidebar";
import { DangerZoneModal, SlidingTabs } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { db, functions } from "../firebase";
import { logStaffActivity } from "../utils/staffActivityLog";

const DEFAULT_PASS_FORM = {
  label: "Andes Pass",
  subtitle: "VIP laundry perks on every order",
  promoTag: "CHRISTMAS WEEK · ₹49 ONLY",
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
    { feature: "Membership Price & Validity", regular: "Free (pay per order)", pass: "₹49 during Christmas Week (regular ₹99), 30 days validity" },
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

  const loadHolders = useCallback(async () => {
    setLoadingHolders(true);
    setErrorMsg("");
    try {
      const res = await listHoldersFn({});
      setHolders(res.data?.holders || []);
      setHolderStats(res.data?.stats || { activeCount: 0, stackedWithSubCount: 0, expiringSoonCount: 0, legacyCount: 0, totalRevenue: 0 });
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
    e.preventDefault();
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
      loadHolders();
    } catch (err) {
      setErrorMsg(err?.message || "Could not revoke Andes Pass.");
    } finally {
      setRevoking(false);
    }
  };

  const filteredHolders = useMemo(() => {
    const q = holderSearch.trim().toLowerCase();
    if (!q) return holders;
    return holders.filter((h) =>
      [h.name, h.phone, h.email, h.uid, h.subscriptionLabel].filter(Boolean).join(" ").toLowerCase().includes(q)
    );
  }, [holders, holderSearch]);

  const inputCls = "w-full rounded-xl border border-[#d6e0d9] bg-white px-3 py-2 text-sm text-[#112d25] outline-none focus:border-[#112d25]";
  const labelCls = "mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#557066]";

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      <AdminSidebar
        activeTab="andesPass"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      {/* Sticky mobile header */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[#dde6df] bg-[#f3f6f2]/95 px-4 py-3 backdrop-blur-md lg:hidden">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setIsMobileOpen(true)}
            aria-label="Open menu"
            className="grid h-9 w-9 place-items-center rounded-xl border border-[#d6e0d9] bg-white text-[#112d25]"
          >
            <FiMenu size={18} />
          </button>
          <h1 className="text-[16px] font-bold tracking-tight">Andes Pass</h1>
        </div>
        <Link to="/admin/subscriptions" className="text-xs font-semibold text-[#1d5137] hover:underline">
          Subscriptions →
        </Link>
      </header>

      <main className="px-4 pb-24 pt-5 sm:px-6 lg:pl-[calc(var(--admin-rail-w,212px)+24px)] lg:pr-8 lg:pb-14 lg:pt-9">
        <div className="mx-auto max-w-6xl space-y-5">
          {/* Shared Cross-Link Nav */}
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
            <span className="text-[12px] text-[var(--text-muted)]">
              Independent VIP Pass perks stacking cleanly with Subscriptions.
            </span>
          </div>

          {/* Header */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="space-y-1">
              <div className="hidden items-center gap-2 lg:flex">
                <h1 className="flex items-center gap-2 font-display text-[26px] font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                  <FiStar className="text-[var(--accent)]" size={22} /> Andes Pass
                </h1>
              </div>
              <p className="text-sm text-[var(--text-muted)]">
                Manage ₹49/₹99 VIP perk pricing, benefits, active Pass holders, and manual activations.
              </p>
            </div>
          </div>

          {!docExists && !loadingDoc && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
              <div className="space-y-0.5">
                <p className="font-bold text-sm">Andes Pass catalog document is not initialized yet</p>
                <p className="opacity-85">Click once to seed the Dec 2026 PDF defaults (₹49 Christmas Week / ₹99 regular, ₹149 free delivery, ₹10 steam ironing).</p>
              </div>
              {!isViewer && (
                <button
                  type="button"
                  disabled={seeding}
                  onClick={() => handleSeedOrReset(false)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-900 px-4 py-2 text-xs font-bold text-white hover:bg-amber-950 disabled:opacity-50"
                >
                  <FiPlus size={13} /> {seeding ? "Initializing…" : "Initialize Default Andes Pass"}
                </button>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              <span className="flex items-center gap-2"><FiAlertCircle size={14} /> {errorMsg}</span>
              <button type="button" onClick={() => setErrorMsg("")}><FiX size={14} /></button>
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2 rounded-xl border border-[#cde0d3] bg-white px-3.5 py-2.5 text-xs font-medium text-[#1b4a36]">
              <FiCheck size={14} className="text-emerald-600" /> {notice}
            </div>
          )}

          {/* Section Switcher */}
          <div className="inline-flex flex-wrap rounded-xl border border-[#dfe8e2] bg-white p-1 shadow-2xs">
            {[
              ["config", "Config & Pricing"],
              ["holders", "Pass Holders"],
              ["manual", "Manual Activation"],
            ].map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSection(k)}
                className={`rounded-lg px-4 py-2 text-xs font-bold transition sm:text-sm ${
                  section === k ? "bg-[#112d25] text-white" : "text-[#546e64] hover:bg-[#f3f6f2]"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {section === "config" && (
            <form onSubmit={handleSaveConfig} className="grid gap-5 lg:grid-cols-12">
              <div className="space-y-5 lg:col-span-8">
                <section className="rounded-2xl border border-[#dfe8e2] bg-white p-5 space-y-4 shadow-2xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-sm font-bold text-[#112d25]">Pricing &amp; Availability</h2>
                    {!isViewer && (
                      <button
                        type="button"
                        disabled={seeding}
                        onClick={() => setResetModalOpen(true)}
                        className="console-btn-secondary py-1 px-2.5 text-[11px]"
                      >
                        <FiRotateCcw size={11} /> Reset to Dec 2026 PDF Spec
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <label className="inline-flex items-center gap-2 rounded-xl border border-[#dfe8e2] bg-[#f8faf8] px-3 py-2 text-xs font-semibold">
                      <input type="checkbox" checked={form.active} disabled={isViewer} onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))} />
                      <span>Active (visible for purchase)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 rounded-xl border border-[#dfe8e2] bg-[#f8faf8] px-3 py-2 text-xs font-semibold">
                      <input type="checkbox" checked={form.recurringEligible} disabled={isViewer} onChange={(e) => setForm((f) => ({ ...f, recurringEligible: e.target.checked }))} />
                      <span>Recurring-ready (monthly renewal)</span>
                    </label>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Pass Label</label>
                      <input className={inputCls} disabled={isViewer} value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Promo Tag</label>
                      <input className={inputCls} disabled={isViewer} value={form.promoTag} onChange={(e) => setForm((f) => ({ ...f, promoTag: e.target.value }))} placeholder="CHRISTMAS WEEK · ₹49 ONLY" />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Subtitle</label>
                      <input className={inputCls} disabled={isViewer} value={form.subtitle} onChange={(e) => setForm((f) => ({ ...f, subtitle: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Offer / Live Price (₹)</label>
                      <input className={inputCls} type="number" min="1" disabled={isViewer} value={form.price} onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Price / Strikethrough (₹)</label>
                      <input className={inputCls} type="number" min="1" disabled={isViewer} value={form.originalPrice} onChange={(e) => setForm((f) => ({ ...f, originalPrice: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Validity (days)</label>
                      <input className={inputCls} type="number" min="1" max="365" disabled={isViewer} value={form.validityDays} onChange={(e) => setForm((f) => ({ ...f, validityDays: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Pass Free Delivery Above (₹)</label>
                      <input className={inputCls} type="number" min="0" disabled={isViewer} value={form.freeDeliveryAbove} onChange={(e) => setForm((f) => ({ ...f, freeDeliveryAbove: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Pass Steam Ironing Rate (₹/cloth)</label>
                      <input className={inputCls} type="number" min="0" disabled={isViewer} value={form.steamIroningRate} onChange={(e) => setForm((f) => ({ ...f, steamIroningRate: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Steam Ironing Rate (₹/cloth)</label>
                      <input className={inputCls} type="number" min="0" disabled={isViewer} value={form.regularSteamIroningRate} onChange={(e) => setForm((f) => ({ ...f, regularSteamIroningRate: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Free Delivery Above (₹)</label>
                      <input className={inputCls} type="number" min="0" disabled={isViewer} value={form.regularFreeDeliveryAbove} onChange={(e) => setForm((f) => ({ ...f, regularFreeDeliveryAbove: e.target.value }))} />
                    </div>
                    <div>
                      <label className={labelCls}>Regular Delivery Fee (₹)</label>
                      <input className={inputCls} type="number" min="0" disabled={isViewer} value={form.regularDeliveryFee} onChange={(e) => setForm((f) => ({ ...f, regularDeliveryFee: e.target.value }))} />
                    </div>
                  </div>
                </section>

                <section className="rounded-2xl border border-[#dfe8e2] bg-white p-5 space-y-3 shadow-2xs">
                  <h2 className="text-sm font-bold text-[#112d25]">Included VIP Perks</h2>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {PERK_TOGGLES.map(([key, label]) => (
                      <label key={key} className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-semibold cursor-pointer ${form[key] ? "border-[#112d25] bg-[#eef5ef] text-[#112d25]" : "border-[#dfe8e2] bg-white text-[#546e64]"}`}>
                        <input type="checkbox" disabled={isViewer} checked={Boolean(form[key])} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.checked }))} />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </section>

                <section className="rounded-2xl border border-[#dfe8e2] bg-white p-5 space-y-3 shadow-2xs">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold text-[#112d25]">Regular Users vs Andes Pass Table</h2>
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, comparisonRows: [...f.comparisonRows, { feature: "", regular: "", pass: "" }] }))}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#d6e0d9] px-2.5 py-1 text-[11px] font-bold hover:border-[#112d25]"
                      >
                        <FiPlus size={11} /> Add row
                      </button>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    {form.comparisonRows.map((row, idx) => (
                      <div key={idx} className="grid gap-2 rounded-xl border border-[#edf2ee] bg-[#fafcfa] p-2.5 sm:grid-cols-12 sm:items-center">
                        <input className={`${inputCls} sm:col-span-3 text-xs`} placeholder="Feature" disabled={isViewer} value={row.feature} onChange={(e) => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.map((r, i) => i === idx ? { ...r, feature: e.target.value } : r) }))} />
                        <input className={`${inputCls} sm:col-span-4 text-xs`} placeholder="Regular Users" disabled={isViewer} value={row.regular} onChange={(e) => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.map((r, i) => i === idx ? { ...r, regular: e.target.value } : r) }))} />
                        <input className={`${inputCls} sm:col-span-4 text-xs`} placeholder="Andes Pass Users" disabled={isViewer} value={row.pass} onChange={(e) => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.map((r, i) => i === idx ? { ...r, pass: e.target.value } : r) }))} />
                        {!isViewer && (
                          <button type="button" onClick={() => setForm((f) => ({ ...f, comparisonRows: f.comparisonRows.filter((_, i) => i !== idx) }))} className="grid h-8 w-8 place-items-center rounded-lg text-rose-600 hover:bg-rose-50 sm:col-span-1">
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
                    className="inline-flex items-center gap-2 rounded-xl bg-[#112d25] px-5 py-2.5 text-sm font-bold text-white hover:bg-[#1a4337] disabled:opacity-50"
                  >
                    <FiCheckCircle size={15} /> {saving ? "Saving…" : "Save Andes Pass Settings"}
                  </button>
                )}
              </div>

              {/* Clean Live Preview */}
              <aside className="lg:col-span-4">
                <div className="sticky top-24 rounded-2xl border border-[#dfe8e2] bg-[#fdfcfa] p-5 space-y-4 border-l-4 border-l-[#0a6fd8] shadow-2xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-[0.14em] text-[#0a6fd8]">{form.promoTag || "ANDES PASS"}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${form.active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                      {form.active ? "Active" : "Paused"}
                    </span>
                  </div>
                  <div>
                    <h3 className="text-xl font-extrabold text-[#081b33]">{form.label || "Andes Pass"}</h3>
                    <p className="text-xs text-[#526071] mt-0.5">{form.subtitle}</p>
                  </div>
                  <div className="flex items-baseline gap-2">
                    <span className="text-3xl font-extrabold text-[#081b33]">₹{form.price || 49}</span>
                    {Number(form.originalPrice) > Number(form.price) && (
                      <span className="text-sm text-[#64748b] line-through">₹{form.originalPrice}</span>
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
              </aside>
            </form>
          )}

          {section === "holders" && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ["Active Pass Holders", holderStats.activeCount],
                  ["Stacked w/ Subscription", holderStats.stackedWithSubCount],
                  ["Expiring ≤ 7d", holderStats.expiringSoonCount],
                  ["Legacy Pass (Migrating)", holderStats.legacyCount],
                ].map(([lbl, val]) => (
                  <div key={lbl} className="rounded-2xl border border-[#dfe8e2] bg-white p-4">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#557066]">{lbl}</p>
                    <p className="mt-1 text-2xl font-extrabold text-[#112d25] tabular-nums">{val}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="relative flex-1 min-w-[220px] max-w-md">
                  <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#6a8178]" />
                  <input className={`${inputCls} pl-9`} placeholder="Search name, phone, email, or UID…" value={holderSearch} onChange={(e) => setHolderSearch(e.target.value)} />
                </div>
                <button type="button" onClick={loadHolders} disabled={loadingHolders} className="inline-flex items-center gap-1.5 rounded-xl border border-[#d6e0d9] bg-white px-3.5 py-2 text-xs font-semibold hover:border-[#112d25]">
                  <FiRefreshCw size={13} className={loadingHolders ? "animate-spin" : ""} /> Refresh
                </button>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#dfe8e2] bg-white shadow-2xs">
                {loadingHolders ? (
                  <p className="p-8 text-center text-xs text-[#657f75]">Loading Pass holders…</p>
                ) : filteredHolders.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#657f75]">No Andes Pass holders found.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#edf2ee] bg-[#f8faf8] text-[10.5px] uppercase tracking-wider text-[#557066]">
                        <tr>
                          <th className="px-4 py-3">Customer</th>
                          <th className="px-4 py-3">Pass Status</th>
                          <th className="px-4 py-3">Also has Subscription</th>
                          <th className="px-4 py-3">Valid Until</th>
                          <th className="px-4 py-3 text-right">Amount</th>
                          {!isViewer && <th className="px-4 py-3 text-right">Action</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#edf2ee]">
                        {filteredHolders.map((h) => (
                          <tr key={h.uid} className="hover:bg-[#f8faf8]">
                            <td className="px-4 py-3">
                              <p className="font-semibold text-[#112d25]">{h.name || "(no name)"}</p>
                              <p className="text-[11px] text-[#657f75]">{h.phone || h.email || h.uid}</p>
                            </td>
                            <td className="px-4 py-3">
                              <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${h.pass.active ? "bg-emerald-50 text-emerald-700" : h.pass.revoked ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-800"}`}>
                                {h.pass.active ? (h.pass.legacyFromSubscription ? "Active (Legacy)" : "Active") : h.pass.revoked ? "Revoked" : "Expired"}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              {h.hasSubscription ? (
                                <span className="rounded-full bg-[#0c253d] px-2 py-0.5 text-[10px] font-bold text-[#cbe5ff]">{h.subscriptionLabel}</span>
                              ) : (
                                <span className="text-[#94a3b8]">No</span>
                              )}
                            </td>
                            <td className="px-4 py-3">{fmtDate(h.pass.expiryMs)}</td>
                            <td className="px-4 py-3 text-right font-semibold tabular-nums">₹{h.pass.amount || 0}</td>
                            {!isViewer && (
                              <td className="px-4 py-3 text-right">
                                {h.pass.active && !h.pass.legacyFromSubscription && !h.pass.inheritedFromEmployeeBenefit && (
                                  <button type="button" onClick={() => setRevokeTarget(h)} className="rounded-lg border border-rose-200 px-2.5 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50">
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
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#dfe8e2] bg-white p-5 space-y-4 shadow-2xs">
                <div className="flex items-start gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eef7eb] text-[#112d25]"><FiUserCheck size={16} /></span>
                  <div>
                    <h2 className="text-sm font-bold text-[#112d25]">Manual Andes Pass Activation</h2>
                    <p className="text-xs text-[#546e64]">Activating Andes Pass writes strictly to the customer&apos;s independent Pass slot. Their Plus or Premium Subscription stays completely untouched.</p>
                  </div>
                </div>

                <form onSubmit={handleSearchCustomers} className="flex flex-wrap gap-2">
                  <input className={`${inputCls} max-w-md`} value={custQuery} onChange={(e) => setCustQuery(e.target.value)} placeholder="Search phone, name, email, or UID…" />
                  <button type="submit" disabled={custSearching} className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337]">
                    <FiSearch size={13} /> {custSearching ? "Searching…" : "Find Customer"}
                  </button>
                </form>

                {custResults.length > 0 && (
                  <div className="divide-y divide-[#edf2ee] overflow-hidden rounded-xl border border-[#dfe8e2]">
                    {custResults.slice(0, 8).map((c) => (
                      <button
                        key={c.uid}
                        type="button"
                        onClick={() => setSelectedCust(c)}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-xs ${selectedCust?.uid === c.uid ? "bg-[#eef5ef]" : "hover:bg-[#f8faf8]"}`}
                      >
                        <div>
                          <p className="font-semibold text-[#112d25]">{c.name || "(no name)"}</p>
                          <p className="text-[11px] text-[#657f75]">{c.phone || c.email || c.uid}</p>
                        </div>
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[10.5px] font-bold text-slate-700">
                          Sub: {c.subscription?.active ? (c.subscription.planLabel || "Active") : "None"}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                {selectedCust && (
                  <div className="space-y-4 rounded-xl border border-[#cde0d3] bg-[#f8faf8] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-sm text-[#112d25]">{selectedCust.name || selectedCust.phone}</p>
                        <p className="text-xs text-[#546e64]">Subscription right now: <strong>{selectedCust.subscription?.active ? (selectedCust.subscription.planLabel || "Active") : "None"}</strong></p>
                      </div>
                      <button type="button" onClick={() => setSelectedCust(null)} className="text-xs text-[#546e64] hover:text-[#112d25]">Change</button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <div>
                        <label className={labelCls}>Validity (days)</label>
                        <input className={inputCls} type="number" min="1" max="365" value={manualDays} onChange={(e) => setManualDays(e.target.value)} />
                      </div>
                      <div>
                        <label className={labelCls}>Amount Paid (₹)</label>
                        <input className={inputCls} type="number" min="0" value={manualAmount} onChange={(e) => setManualAmount(e.target.value)} />
                      </div>
                      <div>
                        <label className={labelCls}>Payment Mode</label>
                        <select className={inputCls} value={manualMode} onChange={(e) => setManualMode(e.target.value)}>
                          <option value="UPI">UPI</option>
                          <option value="Cash">Cash</option>
                          <option value="Online">Online</option>
                          <option value="Promo">Complimentary / Promo</option>
                        </select>
                      </div>
                      <div className="sm:col-span-3">
                        <label className={labelCls}>Note / Reference</label>
                        <input className={inputCls} value={manualNote} onChange={(e) => setManualNote(e.target.value)} placeholder="UTR, receipt #, or reason" />
                      </div>
                    </div>
                    {!isViewer && (
                      <button type="button" disabled={activating} onClick={handleManualActivate} className="inline-flex items-center gap-2 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
                        <FiUsers size={15} /> {activating ? "Activating…" : "Activate Andes Pass"}
                      </button>
                    )}
                  </div>
                )}
              </div>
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
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl space-y-4">
            <h3 className="text-base font-extrabold text-slate-900">Revoke Andes Pass?</h3>
            <p className="text-xs text-slate-600">
              Revoking removes Andes Pass perks for <strong>{revokeTarget.name || revokeTarget.phone}</strong>. Any active Plus or Premium Subscription remains untouched.
            </p>
            <input className={inputCls} placeholder="Reason (required)" value={revokeReason} onChange={(e) => setRevokeReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setRevokeTarget(null); setRevokeReason(""); }} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold">Cancel</button>
              <button type="button" disabled={revoking || revokeReason.trim().length < 3} onClick={handleConfirmRevoke} className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white hover:bg-rose-700 disabled:opacity-50">
                {revoking ? "Revoking…" : "Confirm Revoke"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
