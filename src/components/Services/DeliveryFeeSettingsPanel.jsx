import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, serverTimestamp, writeBatch } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FiCheck, FiPlus, FiRefreshCw, FiSearch, FiTrash2, FiTruck, FiUser, FiX } from "react-icons/fi";
import { auth, db, functions } from "../../firebase";
import { useStoreConfig } from "../../hooks/useStoreConfig";
import { ADMIN_CACHE_KEYS, getOrFetchCached, invalidateCache } from "../../utils/adminDataCache";
import { logStaffActivity } from "../../utils/staffActivityLog";
import { StatusPill } from "../ui";
import ManualEditConfirmModal from "../Shared/ManualEditConfirmModal";
import { analyzeDeliveryOverrideConsequences } from "../../utils/manualEditConsequences";

const DEFAULT_POLICY = {
  version: 1,
  mode: "threshold",
  minOrderValue: 149,
  deliveryFee: 30,
  freeDeliveryAbove: 300,
  strikeDeliveryFee: 30,
  slabs: [
    { minOrder: 0, fee: 30 },
    { minOrder: 300, fee: 0 },
  ],
  subscriberMinOrderValue: 0,
  passFreeDeliveryAbove: 149,
  passDeliveryFee: 30,
  passPlanOrderFreeDelivery: true,
  instantFollowsPolicy: true,
  instantDeliveryFee: 30,
  instantFreeDeliveryAbove: 300,
};

function toNum(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function hydratePolicy(cfgData, feeData) {
  const raw = cfgData?.delivery_fee_policy;
  const hasStoredPolicy = Boolean(raw && typeof raw === "object");
  const baseMov = toNum(cfgData?.minimum_order_value, DEFAULT_POLICY.minOrderValue);
  const baseFee = toNum(feeData?.deliveryFee, DEFAULT_POLICY.deliveryFee);
  const rawStrike = feeData?.showStrikethroughWhenDeliveryFee;

  if (!hasStoredPolicy) {
    return {
      hasStoredPolicy: false,
      policy: {
        ...DEFAULT_POLICY,
        minOrderValue: baseMov,
        deliveryFee: baseFee,
        freeDeliveryAbove: DEFAULT_POLICY.freeDeliveryAbove,
        strikeDeliveryFee: rawStrike != null && Number.isFinite(Number(rawStrike)) ? Number(rawStrike) : baseFee,
        slabs: [
          { minOrder: 0, fee: baseFee },
          { minOrder: DEFAULT_POLICY.freeDeliveryAbove, fee: 0 },
        ],
        passDeliveryFee: baseFee,
        instantDeliveryFee: baseFee,
      },
    };
  }

  const deliveryFee = toNum(raw.deliveryFee, baseFee);
  const freeDeliveryAbove = toNum(raw.freeDeliveryAbove, DEFAULT_POLICY.freeDeliveryAbove);
  const slabs = Array.isArray(raw.slabs) && raw.slabs.length > 0
    ? raw.slabs
        .map((s) => ({ minOrder: toNum(s?.minOrder, 0), fee: toNum(s?.fee, 0) }))
        .sort((a, b) => a.minOrder - b.minOrder)
        .slice(0, 10)
    : [
        { minOrder: 0, fee: deliveryFee },
        { minOrder: freeDeliveryAbove, fee: 0 },
      ];

  return {
    hasStoredPolicy: true,
    policy: {
      version: 1,
      mode: ["threshold", "slabs", "always_free"].includes(raw.mode) ? raw.mode : "threshold",
      minOrderValue: toNum(raw.minOrderValue, baseMov),
      deliveryFee,
      freeDeliveryAbove,
      strikeDeliveryFee:
        raw.strikeDeliveryFee != null && Number.isFinite(Number(raw.strikeDeliveryFee))
          ? Number(raw.strikeDeliveryFee)
          : rawStrike != null && Number.isFinite(Number(rawStrike))
            ? Number(rawStrike)
            : deliveryFee,
      slabs,
      subscriberMinOrderValue: toNum(raw.subscriberMinOrderValue, 0),
      passFreeDeliveryAbove: toNum(raw.passFreeDeliveryAbove, DEFAULT_POLICY.passFreeDeliveryAbove),
      passDeliveryFee: toNum(raw.passDeliveryFee, deliveryFee),
      passPlanOrderFreeDelivery: raw.passPlanOrderFreeDelivery !== false,
      instantFollowsPolicy: raw.instantFollowsPolicy !== false,
      instantDeliveryFee: toNum(raw.instantDeliveryFee, deliveryFee),
      instantFreeDeliveryAbove: toNum(raw.instantFreeDeliveryAbove, freeDeliveryAbove),
    },
  };
}

function simulateDelivery(policy, total, isPass) {
  const amt = Math.max(0, toNum(total, 0));
  if (isPass) {
    const mov = toNum(policy.subscriberMinOrderValue, 0);
    if (amt < mov) return { blocked: true, fee: 0, note: `Below pass MOV (₹${mov})` };
    if (policy.mode === "always_free") return { blocked: false, fee: 0, note: "Always free delivery" };
    const thresh = Math.min(toNum(policy.freeDeliveryAbove, 300), toNum(policy.passFreeDeliveryAbove, 149));
    return amt >= thresh
      ? { blocked: false, fee: 0, note: `Free with pass (≥₹${thresh})` }
      : { blocked: false, fee: toNum(policy.passDeliveryFee, 30), note: `Free above ₹${thresh} with pass` };
  }
  const mov = toNum(policy.minOrderValue, 149);
  if (amt < mov) return { blocked: true, fee: 0, note: `Blocked: below MOV (₹${mov})` };
  if (policy.mode === "always_free") return { blocked: false, fee: 0, note: "Always free delivery" };
  if (policy.mode === "slabs") {
    const sorted = [...(policy.slabs || [])]
      .map((s) => ({ minOrder: toNum(s.minOrder, 0), fee: toNum(s.fee, 0) }))
      .sort((a, b) => a.minOrder - b.minOrder);
    let matched = sorted[0] || { minOrder: 0, fee: 0 };
    for (const s of sorted) {
      if (amt >= s.minOrder) matched = s;
    }
    return matched.fee <= 0
      ? { blocked: false, fee: 0, note: `Free slab (≥₹${matched.minOrder})` }
      : { blocked: false, fee: matched.fee, note: `Slab ≥₹${matched.minOrder}` };
  }
  const thresh = toNum(policy.freeDeliveryAbove, 300);
  return amt >= thresh
    ? { blocked: false, fee: 0, note: `Free for everyone (≥₹${thresh})` }
    : { blocked: false, fee: toNum(policy.deliveryFee, 30), note: `Below ₹${thresh}` };
}

function overrideLabel(ov) {
  if (!ov || ov.enabled !== true) return "Default";
  if (ov.mode === "free") return ov.minOrderValue != null ? `Always Free · MOV ₹${ov.minOrderValue}` : "Always Free (₹0)";
  if (ov.mode === "custom_flat") {
    return `Flat ₹${ov.fee ?? 0}${ov.freeAbove != null ? ` (Free ≥₹${ov.freeAbove})` : ""}`;
  }
  if (ov.mode === "custom_threshold") {
    return `₹${ov.fee ?? 30} below ₹${ov.freeAbove ?? 300}`;
  }
  return "Custom";
}

export default function DeliveryFeeSettingsPanel({ isViewer = false }) {
  const [cfgData, setCfgData] = useState(null);
  const [feeData, setFeeData] = useState(null);
  const [hasStoredPolicy, setHasStoredPolicy] = useState(true);
  const [form, setForm] = useState(DEFAULT_POLICY);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState("");
  const [saveErr, setSaveErr] = useState("");
  const [simTotal, setSimTotal] = useState("199");

  // Per-user overrides state
  const [searchQ, setSearchQ] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [selectedUser, setSelectedUser] = useState(null);
  const [ovForm, setOvForm] = useState({ mode: "free", fee: "0", freeAbove: "", minOrderValue: "", note: "" });
  const [ovSaving, setOvSaving] = useState(false);
  const [ovMsg, setOvMsg] = useState("");
  const [ovErr, setOvErr] = useState("");
  const [activeOverrides, setActiveOverrides] = useState([]);
  const [loadingOverrides, setLoadingOverrides] = useState(false);

  const { config: sharedStoreCfg, loaded: sharedStoreCfgLoaded, error: sharedStoreCfgErr } = useStoreConfig();

  useEffect(() => {
    if (!sharedStoreCfgLoaded) return;
    if (sharedStoreCfgErr) {
      setSaveErr(sharedStoreCfgErr?.message || "Could not load store settings.");
      return;
    }
    setCfgData(sharedStoreCfg || {});
  }, [sharedStoreCfg, sharedStoreCfgLoaded, sharedStoreCfgErr]);

  useEffect(() => {
    const unsubFee = onSnapshot(
      doc(db, "fee_config", "default"),
      (snap) => setFeeData(snap.data() || {}),
      () => setFeeData({})
    );
    return () => {
      unsubFee();
    };
  }, []);

  useEffect(() => {
    if (cfgData === null || feeData === null) return;
    const hydrated = hydratePolicy(cfgData, feeData);
    setHasStoredPolicy(hydrated.hasStoredPolicy);
    if (!dirty) {
      setForm(hydrated.policy);
    }
  }, [cfgData, feeData, dirty]);

  const loadActiveOverrides = useCallback(async (force = false) => {
    setLoadingOverrides(true);
    try {
      const overrides = await getOrFetchCached(
        ADMIN_CACHE_KEYS.DELIVERY_OVERRIDES,
        async () => {
          const fn = httpsCallable(functions, "adminListDeliveryOverrides");
          const res = await fn({});
          return Array.isArray(res?.data?.overrides) ? res.data.overrides : [];
        },
        { ttlMs: 3 * 60 * 1000, force }
      );
      setActiveOverrides(overrides);
    } catch (e) {
      // Quietly handle if function not yet deployed
      setOvErr(e?.message || "");
    } finally {
      setLoadingOverrides(false);
    }
  }, []);

  useEffect(() => {
    loadActiveOverrides();
  }, [loadActiveOverrides]);

  const setField = (k) => (e) => {
    setDirty(true);
    setSaveMsg("");
    setSaveErr("");
    const val = e.target.type === "checkbox" ? e.target.checked : e.target.value;
    setForm((prev) => ({ ...prev, [k]: val }));
  };

  const updateSlab = (idx, key, val) => {
    setDirty(true);
    setSaveMsg("");
    setForm((prev) => ({
      ...prev,
      slabs: prev.slabs.map((s, i) => (i === idx ? { ...s, [key]: val } : s)),
    }));
  };

  const addSlab = () => {
    setDirty(true);
    setForm((prev) => ({
      ...prev,
      slabs: [...(prev.slabs || []), { minOrder: 200, fee: 15 }].slice(0, 10),
    }));
  };

  const removeSlab = (idx) => {
    setDirty(true);
    setForm((prev) => ({
      ...prev,
      slabs: prev.slabs.filter((_, i) => i !== idx),
    }));
  };

  const savePolicy = async () => {
    const minOrderValue = Math.max(0, Math.min(10000, Math.round(toNum(form.minOrderValue, 149))));
    const deliveryFee = Math.max(0, Math.min(500, toNum(form.deliveryFee, 30)));
    const freeDeliveryAbove = Math.max(0, Math.min(50000, Math.round(toNum(form.freeDeliveryAbove, 300))));
    const strikeDeliveryFee =
      form.strikeDeliveryFee === "" || form.strikeDeliveryFee == null
        ? deliveryFee
        : Math.max(0, Math.min(500, toNum(form.strikeDeliveryFee, deliveryFee)));
    const subscriberMinOrderValue = Math.max(0, Math.min(10000, Math.round(toNum(form.subscriberMinOrderValue, 0))));
    const passFreeDeliveryAbove = Math.max(0, Math.min(50000, Math.round(toNum(form.passFreeDeliveryAbove, 149))));
    const passDeliveryFee = Math.max(0, Math.min(500, toNum(form.passDeliveryFee, deliveryFee)));
    const instantDeliveryFee = Math.max(0, Math.min(500, toNum(form.instantDeliveryFee, deliveryFee)));
    const instantFreeDeliveryAbove = Math.max(0, Math.min(50000, Math.round(toNum(form.instantFreeDeliveryAbove, freeDeliveryAbove))));
    const slabs = (Array.isArray(form.slabs) ? form.slabs : [])
      .map((s) => ({
        minOrder: Math.max(0, Math.min(50000, Math.round(toNum(s?.minOrder, 0)))),
        fee: Math.max(0, Math.min(500, Math.round(toNum(s?.fee, 0) * 100) / 100)),
      }))
      .sort((a, b) => a.minOrder - b.minOrder || a.fee - b.fee)
      .slice(0, 10);

    const payload = {
      version: 1,
      mode: ["threshold", "slabs", "always_free"].includes(form.mode) ? form.mode : "threshold",
      minOrderValue,
      deliveryFee,
      freeDeliveryAbove,
      strikeDeliveryFee,
      slabs: slabs.length > 0 ? slabs : [{ minOrder: 0, fee: deliveryFee }, { minOrder: freeDeliveryAbove, fee: 0 }],
      subscriberMinOrderValue,
      passFreeDeliveryAbove,
      passDeliveryFee,
      passPlanOrderFreeDelivery: form.passPlanOrderFreeDelivery !== false,
      instantFollowsPolicy: form.instantFollowsPolicy !== false,
      instantDeliveryFee,
      instantFreeDeliveryAbove,
    };

    setSaving(true);
    setSaveMsg("");
    setSaveErr("");
    try {
      const batch = writeBatch(db);
      batch.set(
        doc(db, "store_settings", "config"),
        {
          minimum_order_value: minOrderValue,
          free_delivery_threshold: payload.mode === "always_free" ? 0 : freeDeliveryAbove,
          delivery_fee_policy: payload,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      batch.set(
        doc(db, "fee_config", "default"),
        {
          deliveryFee: payload.mode === "always_free" ? 0 : deliveryFee,
          showStrikethroughWhenDeliveryFee: strikeDeliveryFee,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      batch.set(doc(collection(db, "admin_settings_audit")), {
        kind: "delivery_fee_policy",
        target: "store_settings/config",
        action: "update",
        before: cfgData?.delivery_fee_policy || {
          minimum_order_value: cfgData?.minimum_order_value ?? null,
          free_delivery_threshold: cfgData?.free_delivery_threshold ?? null,
          deliveryFee: feeData?.deliveryFee ?? null,
        },
        after: payload,
        by: auth.currentUser?.email || null,
        byUid: auth.currentUser?.uid || null,
        at: serverTimestamp(),
      });
      await batch.commit();
      logStaffActivity({
        action: "delivery_fee_policy_updated",
        details: `Mode: ${payload.mode} · MOV ₹${minOrderValue} · Fee ₹${deliveryFee} · Free ≥₹${freeDeliveryAbove} · Pass Free ≥₹${passFreeDeliveryAbove}`,
        metadata: payload,
      });
      setDirty(false);
      setHasStoredPolicy(true);
      setSaveMsg("Saved live across website, backend billing, and mobile apps.");
    } catch (e) {
      setSaveErr(
        e?.code === "permission-denied"
          ? "Your account can't update delivery fee settings. Admin access is required."
          : e?.message || "Could not save delivery fee policy."
      );
    } finally {
      setSaving(false);
    }
  };

  const runSearch = async (e) => {
    e?.preventDefault?.();
    const q = searchQ.trim();
    if (q.length < 2) {
      setSearchErr("Enter at least 2 characters (phone, name, email, or UID).");
      return;
    }
    setSearching(true);
    setSearchErr("");
    try {
      const fn = httpsCallable(functions, "adminLookupSubscriptionCustomer");
      const res = await fn({ query: q });
      const list = Array.isArray(res?.data?.customers) ? res.data.customers : [];
      setSearchResults(list);
      if (list.length === 0) setSearchErr("No customer matched that search.");
    } catch (err) {
      setSearchErr(err?.message || "Customer search failed.");
    } finally {
      setSearching(false);
    }
  };

  const pickCustomer = (cust) => {
    setSelectedUser(cust);
    setOvMsg("");
    setOvErr("");
    const ov = cust?.deliveryFeeOverride;
    if (ov && ov.enabled === true) {
      setOvForm({
        mode: ["free", "custom_flat", "custom_threshold"].includes(ov.mode) ? ov.mode : "free",
        fee: ov.fee != null ? String(ov.fee) : "0",
        freeAbove: ov.freeAbove != null ? String(ov.freeAbove) : "",
        minOrderValue: ov.minOrderValue != null ? String(ov.minOrderValue) : "",
        note: String(ov.note || ""),
      });
    } else {
      setOvForm({ mode: "free", fee: "0", freeAbove: "", minOrderValue: "", note: "" });
    }
  };

  const [pendingOverride, setPendingOverride] = useState(null);

  const requestSaveOverride = (resetToDefault = false) => {
    if (!selectedUser?.uid) return;
    const mode = resetToDefault ? "default" : ovForm.mode === "free" ? "always_free" : ovForm.mode;
    const impact = analyzeDeliveryOverrideConsequences({
      customerName: selectedUser.name || selectedUser.phone || selectedUser.uid,
      mode,
      threshold: ovForm.freeAbove === "" ? null : Number(ovForm.freeAbove),
      fee: ovForm.fee === "" ? null : Number(ovForm.fee),
    });
    setPendingOverride({ resetToDefault, impact });
  };

  const saveOverride = async (resetToDefault = false) => {
    if (!selectedUser?.uid) return;
    setOvSaving(true);
    setOvMsg("");
    setOvErr("");
    try {
      const fn = httpsCallable(functions, "adminSetUserDeliveryOverride");
      const override = resetToDefault
        ? { enabled: false }
        : {
            enabled: true,
            mode: ovForm.mode,
            fee: ovForm.mode === "free" ? 0 : (ovForm.fee === "" ? null : Number(ovForm.fee)),
            freeAbove: ovForm.mode === "free" || ovForm.freeAbove === "" ? null : Number(ovForm.freeAbove),
            minOrderValue: ovForm.minOrderValue === "" ? null : Number(ovForm.minOrderValue),
            note: String(ovForm.note || "").trim(),
          };
      await fn({ uid: selectedUser.uid, override });
      logStaffActivity({
        action: resetToDefault ? "user_delivery_override_cleared" : "user_delivery_override_set",
        details: `${selectedUser.name || selectedUser.phone || selectedUser.uid} · ${resetToDefault ? "Reset to global policy" : overrideLabel(override)}`,
        metadata: { uid: selectedUser.uid, override },
      });
      setSelectedUser((prev) => (prev ? { ...prev, deliveryFeeOverride: resetToDefault ? null : override } : prev));
      setSearchResults((prev) =>
        prev.map((c) => (c.uid === selectedUser.uid ? { ...c, deliveryFeeOverride: resetToDefault ? null : override } : c))
      );
      setOvMsg(resetToDefault ? "Reset to global delivery policy." : "Account delivery fee override saved.");
      invalidateCache(ADMIN_CACHE_KEYS.DELIVERY_OVERRIDES);
      loadActiveOverrides(true);
    } catch (err) {
      setOvErr(err?.message || "Could not update user override.");
    } finally {
      setOvSaving(false);
    }
  };

  const normalSim = useMemo(() => simulateDelivery(form, simTotal, false), [form, simTotal]);
  const passSim = useMemo(() => simulateDelivery(form, simTotal, true), [form, simTotal]);

  const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]";

  return (
    <div className="space-y-5">
      {/* SECTION A — Global & Dynamic Delivery Fee Policy */}
      <section className="console-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
              <FiTruck size={16} className="text-[var(--accent)]" />
              Dynamic Delivery Fee &amp; Minimum Order Policy
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              Controls MOV, delivery fee, free-delivery thresholds, slab tiers, and pass-holder overrides across web, backend checkout, and mobile apps.
            </p>
          </div>
          {!isViewer && (
            <button
              type="button"
              disabled={saving}
              onClick={savePolicy}
              className="console-btn-primary"
            >
              <FiCheck size={14} /> {saving ? "Saving…" : "Save Policy"}
            </button>
          )}
        </div>

        {!hasStoredPolicy && (
          <div
            className="mt-3 rounded-xl border px-3.5 py-2.5 text-[12px] font-medium"
            style={{
              backgroundColor: "var(--sem-amber-bg)",
              borderColor: "var(--sem-amber-bd)",
              color: "var(--sem-amber-fg)",
            }}
          >
            New policy defaults prefilled (MOV ₹149, ₹30 delivery ₹149–₹299, Free ₹300+, Pass Free ₹149+). Click Save Policy to apply across all mobile &amp; web devices.
          </div>
        )}

        {/* Pricing Mode Switcher */}
        <div className="mt-4">
          <label className={labelCls}>Pricing Mode</label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {[
              { id: "threshold", title: "Threshold-Based", desc: "Flat fee below threshold, free above" },
              { id: "slabs", title: "Order-Value Slabs", desc: "Tiered fee by cart total" },
              { id: "always_free", title: "Always Free Delivery", desc: "Waive fee with optional strike" },
            ].map((m) => {
              const active = form.mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={isViewer}
                  onClick={() => { setDirty(true); setSaveMsg(""); setForm((f) => ({ ...f, mode: m.id })); }}
                  className={`rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span className="block text-[13px] font-semibold">{m.title}</span>
                  <span className="block text-[11px] opacity-80">{m.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Normal Users */}
        <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
          <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Normal Users (No Pass)
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className={labelCls}>Min. Order Value (₹)</label>
              <input className="console-input tabular" type="number" min="0" max="10000" disabled={isViewer} value={form.minOrderValue} onChange={setField("minOrderValue")} />
            </div>
            <div>
              <label className={labelCls}>Delivery Fee (₹)</label>
              <input className="console-input tabular" type="number" min="0" max="500" disabled={isViewer} value={form.deliveryFee} onChange={setField("deliveryFee")} />
            </div>
            <div>
              <label className={labelCls}>Free Delivery Above (₹)</label>
              <input className="console-input tabular" type="number" min="0" max="50000" disabled={isViewer} value={form.freeDeliveryAbove} onChange={setField("freeDeliveryAbove")} />
            </div>
            <div>
              <label className={labelCls}>Strikethrough Display (₹)</label>
              <input className="console-input tabular" type="number" min="0" max="500" disabled={isViewer} value={form.strikeDeliveryFee} onChange={setField("strikeDeliveryFee")} />
            </div>
          </div>
        </div>

        {/* Slabs Editor */}
        {form.mode === "slabs" && (
          <div
            className="mt-4 rounded-xl border p-3.5"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--accent-border)",
            }}
          >
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--accent-ink)" }}>
                Order-Value Slabs
              </p>
              {!isViewer && (
                <button
                  type="button"
                  onClick={addSlab}
                  disabled={(form.slabs || []).length >= 10}
                  className="console-btn-primary px-2.5 py-1 text-[11px]"
                >
                  <FiPlus size={12} /> Add slab
                </button>
              )}
            </div>
            <div className="space-y-2">
              {(form.slabs || []).map((slab, idx) => (
                <div
                  key={`slab-${idx}`}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 sm:flex-nowrap"
                >
                  <span className="text-[12px] font-medium text-[var(--text-muted)]">Cart ≥ ₹</span>
                  <input
                    className="console-input tabular w-28 py-1.5"
                    type="number"
                    min="0"
                    max="50000"
                    disabled={isViewer}
                    value={slab.minOrder}
                    onChange={(e) => updateSlab(idx, "minOrder", e.target.value)}
                  />
                  <span className="text-[12px] font-medium text-[var(--text-muted)]">→ Delivery ₹</span>
                  <input
                    className="console-input tabular w-28 py-1.5"
                    type="number"
                    min="0"
                    max="500"
                    disabled={isViewer}
                    value={slab.fee}
                    onChange={(e) => updateSlab(idx, "fee", e.target.value)}
                  />
                  {!isViewer && (form.slabs || []).length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeSlab(idx)}
                      className="ml-auto inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors hover:opacity-85"
                      style={{
                        backgroundColor: "var(--sem-rose-bg)",
                        borderColor: "var(--sem-rose-bd)",
                        color: "var(--sem-rose-fg)",
                      }}
                      aria-label="Remove slab"
                    >
                      <FiTrash2 size={13} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Pass / Subscription Holders */}
        <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
          <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Pass &amp; Subscription Holders
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={labelCls}>Subscriber Min. Order Value (₹)</label>
              <input className="console-input tabular" type="number" min="0" max="10000" disabled={isViewer} value={form.subscriberMinOrderValue} onChange={setField("subscriberMinOrderValue")} />
            </div>
            <div>
              <label className={labelCls}>Pass Free Delivery Above (₹)</label>
              <input className="console-input tabular" type="number" min="0" max="50000" disabled={isViewer} value={form.passFreeDeliveryAbove} onChange={setField("passFreeDeliveryAbove")} />
              <span className="mt-1 block text-[11px] text-[var(--text-subtle)]">Individual plan overrides still apply when lower</span>
            </div>
            <div>
              <label className={labelCls}>Pass Fee Below Threshold (₹)</label>
              <input className="console-input tabular" type="number" min="0" max="500" disabled={isViewer} value={form.passDeliveryFee} onChange={setField("passDeliveryFee")} />
            </div>
          </div>
        </div>

        {/* Instant Orders */}
        <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
          <label className="inline-flex cursor-pointer items-center gap-2 text-[12.5px] font-medium text-[var(--text-primary)]">
            <input type="checkbox" disabled={isViewer} checked={form.instantFollowsPolicy !== false} onChange={setField("instantFollowsPolicy")} />
            <span>Instant (4h) orders follow the same delivery rules</span>
          </label>
          {form.instantFollowsPolicy === false && (
            <div className="mt-3 grid grid-cols-2 gap-3 sm:max-w-md">
              <div>
                <label className={labelCls}>Instant Delivery Fee (₹)</label>
                <input className="console-input tabular" type="number" min="0" max="500" disabled={isViewer} value={form.instantDeliveryFee} onChange={setField("instantDeliveryFee")} />
              </div>
              <div>
                <label className={labelCls}>Instant Free Above (₹)</label>
                <input className="console-input tabular" type="number" min="0" max="50000" disabled={isViewer} value={form.instantFreeDeliveryAbove} onChange={setField("instantFreeDeliveryAbove")} />
              </div>
            </div>
          )}
        </div>

        {/* Live Rule Simulator */}
        <div className="mt-5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
              Live Rule Simulator
            </p>
            <div className="flex items-center gap-2">
              <span className="text-[12px] font-medium text-[var(--text-muted)]">Test cart total (₹)</span>
              <input
                className="console-input tabular w-28 bg-[var(--bg-surface)] py-1 font-semibold"
                type="number"
                min="0"
                value={simTotal}
                onChange={(e) => setSimTotal(e.target.value)}
              />
            </div>
          </div>
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div
              className="rounded-xl border p-3"
              style={
                normalSim.blocked
                  ? {
                      backgroundColor: "var(--sem-amber-bg)",
                      borderColor: "var(--sem-amber-bd)",
                    }
                  : {
                      backgroundColor: "var(--bg-surface)",
                      borderColor: "var(--border-hairline)",
                    }
              }
            >
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                Normal User (No Pass)
              </p>
              <p className="tabular mt-0.5 text-[18px] font-bold text-[var(--text-primary)]">
                {normalSim.blocked ? "Blocked" : normalSim.fee === 0 ? "Free (₹0)" : `₹${normalSim.fee}`}
              </p>
              <p className="text-[12px] text-[var(--text-secondary)]">{normalSim.note}</p>
            </div>
            <div
              className="rounded-xl border p-3"
              style={
                passSim.blocked
                  ? {
                      backgroundColor: "var(--sem-amber-bg)",
                      borderColor: "var(--sem-amber-bd)",
                    }
                  : {
                      backgroundColor: "var(--sem-emerald-bg)",
                      borderColor: "var(--sem-emerald-bd)",
                    }
              }
            >
              <p
                className="text-[10.5px] font-semibold uppercase tracking-[0.05em]"
                style={{ color: passSim.blocked ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)" }}
              >
                Pass Holder
              </p>
              <p
                className="tabular mt-0.5 text-[18px] font-bold"
                style={{ color: passSim.blocked ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)" }}
              >
                {passSim.blocked ? "Blocked" : passSim.fee === 0 ? "Free (₹0)" : `₹${passSim.fee}`}
              </p>
              <p
                className="text-[12px] opacity-90"
                style={{ color: passSim.blocked ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)" }}
              >
                {passSim.note}
              </p>
            </div>
          </div>
        </div>

        {(saveErr || saveMsg || dirty) && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div>
              {saveErr && <span className="font-semibold" style={{ color: "var(--sem-rose-fg)" }}>{saveErr}</span>}
              {saveMsg && <span className="font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>{saveMsg}</span>}
              {!saveErr && !saveMsg && dirty && <span className="font-semibold" style={{ color: "var(--sem-amber-fg)" }}>Unsaved changes</span>}
            </div>
            {dirty && !isViewer && (
              <button
                type="button"
                onClick={() => {
                  const hydrated = hydratePolicy(cfgData || {}, feeData || {});
                  setForm(hydrated.policy);
                  setDirty(false);
                  setSaveErr("");
                  setSaveMsg("");
                }}
                className="console-btn-secondary px-3 py-1 text-[11.5px]"
              >
                Reset changes
              </button>
            )}
          </div>
        )}
      </section>

      {/* SECTION B — Per-User Account Delivery Fee Overrides */}
      <section className="console-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
              <FiUser size={16} className="text-[var(--accent)]" />
              Per-User Delivery Fee Overrides
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              Override delivery fee, free-delivery threshold, or MOV for any individual customer account (takes priority over global &amp; pass rules).
            </p>
          </div>
          <button
            type="button"
            onClick={loadActiveOverrides}
            disabled={loadingOverrides}
            className="console-btn-secondary px-3 py-1.5 text-[12px]"
          >
            <FiRefreshCw size={12} className={loadingOverrides ? "animate-spin" : ""} /> Refresh
          </button>
        </div>

        <form onSubmit={runSearch} className="mt-4 flex flex-wrap gap-2">
          <div className="relative min-w-[220px] flex-1">
            <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
            <input
              className="console-input pl-9"
              placeholder="Search customer by phone, name, email, or UID…"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
          </div>
          <button type="submit" disabled={searching} className="console-btn-primary">
            {searching ? "Searching…" : "Search customer"}
          </button>
        </form>

        {searchErr && (
          <p className="mt-2 text-[12px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
            {searchErr}
          </p>
        )}

        {searchResults.length > 0 && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {searchResults.map((c) => {
              const active = selectedUser?.uid === c.uid;
              return (
                <button
                  key={c.uid}
                  type="button"
                  onClick={() => pickCustomer(c)}
                  className={`flex flex-col gap-1 rounded-xl border p-3 text-left transition-colors ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">{c.name || "Customer"}</span>
                    {c.deliveryFeeOverride?.enabled && (
                      <StatusPill tone="blue" label={overrideLabel(c.deliveryFeeOverride)} size="xs" />
                    )}
                  </div>
                  <p className="truncate text-[11.5px] text-[var(--text-muted)]">
                    {[c.phone, c.email].filter(Boolean).join(" · ") || c.uid}
                  </p>
                </button>
              );
            })}
          </div>
        )}

        {selectedUser && (
          <div
            className="mt-4 rounded-xl border p-4"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--accent-border)",
            }}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">{selectedUser.name || "Customer"}</p>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {[selectedUser.phone, selectedUser.email].filter(Boolean).join(" · ") || selectedUser.uid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                className="rounded-lg p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <FiX size={16} />
              </button>
            </div>

            <div className="mt-3 flex flex-wrap gap-1.5">
              {[
                { id: "default", label: "Default (Policy)" },
                { id: "free", label: "Always Free (₹0)" },
                { id: "custom_flat", label: "Custom Flat Fee" },
                { id: "custom_threshold", label: "Custom Fee & Free-Above" },
              ].map((m) => {
                const isSelected = m.id === "default" ? false : ovForm.mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    disabled={isViewer || ovSaving}
                    onClick={() => {
                      if (m.id === "default") {
                        requestSaveOverride(true);
                        return;
                      }
                      setOvForm((f) => ({ ...f, mode: m.id }));
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                      isSelected
                        ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
              {ovForm.mode !== "free" && (
                <div>
                  <label className={labelCls}>Custom Delivery Fee (₹)</label>
                  <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" max="500" disabled={isViewer} value={ovForm.fee} onChange={(e) => setOvForm((f) => ({ ...f, fee: e.target.value }))} />
                </div>
              )}
              {ovForm.mode !== "free" && (
                <div>
                  <label className={labelCls}>Free Delivery Above (₹, optional)</label>
                  <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" max="50000" disabled={isViewer} placeholder="blank = none / policy" value={ovForm.freeAbove} onChange={(e) => setOvForm((f) => ({ ...f, freeAbove: e.target.value }))} />
                </div>
              )}
              <div>
                <label className={labelCls}>Custom MOV (₹, optional)</label>
                <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" max="10000" disabled={isViewer} placeholder="blank = policy MOV" value={ovForm.minOrderValue} onChange={(e) => setOvForm((f) => ({ ...f, minOrderValue: e.target.value }))} />
              </div>
            </div>
            <div className="mt-3">
              <label className={labelCls}>Reason / Note</label>
              <input className="console-input bg-[var(--bg-surface)]" maxLength={160} disabled={isViewer} placeholder="e.g. Society launch VIP waiver" value={ovForm.note} onChange={(e) => setOvForm((f) => ({ ...f, note: e.target.value }))} />
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-[12px]">
                {ovErr && <span className="font-semibold" style={{ color: "var(--sem-rose-fg)" }}>{ovErr}</span>}
                {ovMsg && <span className="font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>{ovMsg}</span>}
              </div>
              {!isViewer && (
                <div className="flex items-center gap-2">
                  {selectedUser.deliveryFeeOverride?.enabled && (
                    <button
                      type="button"
                      disabled={ovSaving}
                      onClick={() => requestSaveOverride(true)}
                      className="console-btn-secondary px-3 py-1.5 text-[12px]"
                      style={{ color: "var(--sem-rose-fg)", borderColor: "var(--sem-rose-bd)" }}
                    >
                      Reset to Default
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={ovSaving}
                    onClick={() => requestSaveOverride(false)}
                    className="console-btn-primary"
                  >
                    {ovSaving ? "Saving…" : "Save Override"}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Active User Overrides Table */}
        <div className="mt-5 border-t border-[var(--border-hairline)] pt-4">
          <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Active User Overrides ({activeOverrides.length})
          </p>
          {activeOverrides.length === 0 ? (
            <p className="text-[12px] text-[var(--text-muted)]">No per-user delivery fee overrides active right now.</p>
          ) : (
            <div className="console-table-wrap rounded-xl border border-[var(--border-hairline)]">
              <table className="console-table min-w-[600px]">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Override Rule</th>
                    <th>Note</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {activeOverrides.map((row) => (
                    <tr key={row.uid}>
                      <td>
                        <p className="font-semibold text-[var(--text-primary)]">{row.name || "Customer"}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {[row.phone, row.email].filter(Boolean).join(" · ") || row.uid}
                        </p>
                      </td>
                      <td>
                        <StatusPill tone="blue" label={overrideLabel(row.deliveryFeeOverride)} size="xs" />
                      </td>
                      <td className="text-[var(--text-secondary)]">{row.deliveryFeeOverride?.note || "—"}</td>
                      <td className="text-right">
                        {!isViewer && (
                          <button
                            type="button"
                            onClick={() => pickCustomer(row)}
                            className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                          >
                            Edit / Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
      <ManualEditConfirmModal
        open={Boolean(pendingOverride?.impact)}
        impact={pendingOverride?.impact}
        saving={ovSaving}
        onCancel={() => setPendingOverride(null)}
        onConfirm={() => {
          const resetFlag = Boolean(pendingOverride?.resetToDefault);
          setPendingOverride(null);
          saveOverride(resetFlag);
        }}
      />
    </div>
  );
}
