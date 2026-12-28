import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, doc, getDoc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertCircle,
  FiBookmark,
  FiCheck,
  FiChevronDown,
  FiChevronUp,
  FiClock,
  FiLayers,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiShield,
  FiSliders,
  FiUser,
  FiUsers,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { SlidingTabs, StatusPill } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db, functions } from "../firebase";
import { logStaffActivity } from "../utils/staffActivityLog";

const SUBS_CACHE_KEY = "andes_b2b_subscribers_cache_v1";

const TIER_BADGE = {
  none: { label: "Free", pill: "bg-slate-100 text-slate-600 border-slate-200", code: "NO PLAN" },
  pass: { label: "Andes Pass", pill: "bg-[#eaf4ff] text-[#0a4e9b] border-[#b7d6f7]", code: "PASS" },
  starter: { label: "Starter", pill: "bg-[#eef5fc] text-[#084a94] border-[#c9ddf3]", code: "STARTER" },
  student: { label: "Student", pill: "bg-[#edf2fa] text-[#1d3e73] border-[#c5d3ea]", code: "EDU" },
  plus: { label: "Plus", pill: "bg-[#0c253d] text-[#cbe5ff] border-[#214566]", code: "PLUS" },
  premium: { label: "Premium", pill: "bg-[#0a1324] text-[#e6cfa0] border-[#c7a664]/45", code: "PREMIUM" },
  employee: { label: "Employee Benefit", pill: "bg-[#0d0f13] text-[#e7d4aa] border-[#d6be8a]/45", code: "ATELIER" },
};

const STATE_PRESETS = [
  { key: "active", label: "Active (Default)" },
  { key: "expiring_soon", label: "Expiring Soon (2d)" },
  { key: "expired", label: "Expired" },
];

function tierMetaOf(subOrTier) {
  const key =
    typeof subOrTier === "string"
      ? subOrTier.toLowerCase()
      : subOrTier?.employeeBenefit || subOrTier?.unlimited
        ? "employee"
        : subOrTier?.active || subOrTier?.expired
          ? String(subOrTier?.tier || "starter").toLowerCase()
          : "none";
  return TIER_BADGE[key] || TIER_BADGE.starter;
}

function planTierKey(p, collectionName) {
  if (collectionName === "student_plans" || String(p?.id || "").startsWith("stu_")) return "student";
  const explicit = String(p?.tier || "").trim().toLowerCase();
  if (["pass", "starter", "plus", "premium", "student"].includes(explicit)) return explicit;
  if (p?.kind === "perks") return "pass";
  const hay = `${p?.id || ""} ${p?.label || ""}`.toLowerCase();
  if (/premium|andes[_ ]pass/.test(hay)) return "premium";
  if (/\bplus\b|plus_pass|essential/.test(hay)) return "plus";
  if (/starter/.test(hay)) return "starter";
  return "";
}

function formatPlanAllowance(p) {
  if (!p) return "";
  if (p.kind === "perks") {
    const bits = [];
    if (p.freeDeliveryAbove !== null && p.freeDeliveryAbove !== undefined && p.freeDeliveryAbove !== "") {
      bits.push(Number(p.freeDeliveryAbove) <= 0 ? "Free delivery" : `Free del ≥₹${p.freeDeliveryAbove}`);
    }
    if (p.separateWash) bits.push("Separate wash");
    if (p.freeSteamIroningUpgrade) bits.push("Free steam iron");
    return bits.length > 0 ? `VIP Pass · ${bits.join(", ")}` : "VIP Benefits Pass";
  }
  const parts = [];
  const kind = ["kg", "piece", "both"].includes(p.kind) ? p.kind : "kg";
  if (kind !== "piece" && Number(p.kg) > 0) {
    parts.push(`${p.kg} kg ${p.kgService === "wash_fold" ? "W&F" : "W&I"}`);
  }
  if (kind !== "kg" && p.pieces) {
    if (Number(p.pieces.iron) > 0) parts.push(`${p.pieces.iron} Iron`);
    if (Number(p.pieces.dry_cleaning) > 0) parts.push(`${p.pieces.dry_cleaning} DC`);
    if (Number(p.pieces.shoe_cleaning) > 0) parts.push(`${p.pieces.shoe_cleaning} Shoes`);
  }
  return parts.join(" + ") || "Plan";
}

function formatSubSummary(sub) {
  if (!sub) return "No customer profile";
  if (sub.employeeBenefit || sub.unlimited) return "Unlimited • ₹0 on all orders";
  if (!sub.active && !sub.expired) return "No active subscription";
  const parts = [];
  if (sub.planLabel) parts.push(sub.planLabel);
  if (Number(sub.kg) > 0 && sub.kind !== "piece") parts.push(`${sub.kg} kg`);
  if (sub.expired) parts.push("Expired");
  return parts.join(" · ") || "Active subscription";
}

function formatIst(ms, includeDate = true) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    ...(includeDate ? { day: "2-digit", month: "short" } : {}),
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function TierPill({ tier, expired = false, small = false }) {
  const meta = tierMetaOf(tier);
  return (
    <span
      data-preserve-theme="true"
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-semibold ${
        small ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-[11px]"
      } ${expired ? "border-amber-300 bg-amber-50 text-amber-800" : meta.pill}`}
    >
      <span>{meta.label}</span>
      {expired && <span>(Exp)</span>}
    </span>
  );
}

function normalizeSelectedFromStaff(s) {
  if (!s || !s.uid) return null;
  return {
    uid: s.uid,
    name: s.name || s.portalEmail || s.customerPhone || s.uid,
    phone: s.customerPhone || s.staffPhone || "",
    email: s.personalEmail || s.portalEmail || "",
    kind: s.isSelf ? "self" : "staff",
    staffId: s.staffId || "",
    designation: s.designation || s.role || "",
    subscription: s.subscription || { active: false, expired: false, tier: "none" },
    pass: s.pass || { active: false, expired: false, revoked: false },
  };
}

function normalizeSelectedFromCustomer(c, selfUid) {
  if (!c || !c.uid) return null;
  const isSelf = Boolean(selfUid && c.uid === selfUid);
  const isStaff = Boolean(c.staffMatch);
  return {
    uid: c.uid,
    name: c.name || c.phone || c.email || c.uid,
    phone: c.phone || "",
    email: c.email || "",
    kind: isSelf ? "self" : isStaff ? "staff" : "customer",
    staffId: c.staffMatch?.staffId || "",
    designation: c.staffMatch?.designation || "",
    subscription: c.subscription || { active: false, expired: false, tier: "none" },
    pass: c.pass || { active: false, expired: false, revoked: false },
  };
}

function PassBadge({ pass, small = false }) {
  if (!pass?.active && !pass?.expired) {
    return (
      <span
        className={`inline-flex shrink-0 items-center rounded-full border font-semibold ${
          small ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-[11px]"
        }`}
        style={{
          backgroundColor: "var(--sem-slate-bg)",
          borderColor: "var(--sem-slate-bd)",
          color: "var(--sem-slate-fg)",
        }}
      >
        No Pass
      </span>
    );
  }
  const cls = pass.inheritedFromEmployeeBenefit
    ? "border-[#d6be8a]/50 bg-[#0d0f13] text-[#e7d4aa]"
    : pass.expired
      ? "border-amber-300 bg-amber-50 text-amber-800"
      : "border-[#b7d6f7] bg-[#eaf4ff] text-[#0a4e9b]";
  const lbl = pass.inheritedFromEmployeeBenefit
    ? "Pass (Included)"
    : pass.legacyFromSubscription
      ? "Pass (Legacy)"
      : pass.expired
        ? "Pass (Exp)"
        : "Andes Pass";
  return (
    <span
      data-preserve-theme="true"
      className={`inline-flex shrink-0 items-center rounded-full border font-semibold ${
        small ? "px-2 py-0.5 text-[10px]" : "px-2.5 py-0.5 text-[11px]"
      } ${cls}`}
    >
      {lbl}
    </span>
  );
}

export default function AdminTierTesting() {
  const { client, logout } = useHostelAuth();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  // Plans loaded live from Firestore
  const [regPlans, setRegPlans] = useState([]);
  const [stuPlans, setStuPlans] = useState([]);
  const [socPlans, setSocPlans] = useState([]);

  // Overview state
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [selfPinnedUid, setSelfPinnedUid] = useState("");
  const [selfEntry, setSelfEntry] = useState(null);
  const [staffList, setStaffList] = useState([]);
  const [recentSwitches, setRecentSwitches] = useState([]);

  // Picker state
  const [pickerTab, setPickerTab] = useState("staff"); // staff | search
  const [staffFilter, setStaffFilter] = useState("");
  const [showUnlinkedStaff, setShowUnlinkedStaff] = useState(false);

  // Customer search state (shared for Search tab + inline self-pin search)
  const [custQuery, setCustQuery] = useState("");
  const [custResults, setCustResults] = useState([]);
  const [custSearching, setCustSearching] = useState(false);
  const [selfSearchQuery, setSelfSearchQuery] = useState("");
  const [selfSearchResults, setSelfSearchResults] = useState([]);
  const [selfSearching, setSelfSearching] = useState(false);
  const searchSeqRef = useRef(0);
  const selfSearchSeqRef = useRef(0);

  // Selected target + switch controls
  const [selected, setSelected] = useState(null);
  const [customPlanKey, setCustomPlanKey] = useState("");
  const [statePreset, setStatePreset] = useState("active");
  const [pendingCustomerAction, setPendingCustomerAction] = useState(null);

  // Feedback
  const [switchingKey, setSwitchingKey] = useState("");
  const [pinningUid, setPinningUid] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const didAutoSelectRef = useRef(false);

  const lookupFn = useMemo(
    () => httpsCallable(functions, "devTierSandboxLookup", { timeout: 60000 }),
    []
  );
  const setTierFn = useMemo(
    () => httpsCallable(functions, "devSetSubscriptionTier", { timeout: 60000 }),
    []
  );
  const setPassFn = useMemo(
    () => httpsCallable(functions, "devSetPassState", { timeout: 60000 }),
    []
  );
  const [passSwitchingKey, setPassSwitchingKey] = useState("");

  // Live catalog listeners
  useEffect(() => {
    const cleanDocs = (snap, colName) =>
      snap.docs
        .map((d) => ({ id: d.id, _col: colName, ...d.data() }))
        .filter((p) => p.deleted !== true && !p.movedTo)
        .sort((a, b) => (Number(a.sortOrder) || 999) - (Number(b.sortOrder) || 999) || Number(a.price || 0) - Number(b.price || 0));

    const u1 = onSnapshot(collection(db, "subscription_plans"), (s) => setRegPlans(cleanDocs(s, "subscription_plans")), () => {});
    const u2 = onSnapshot(collection(db, "student_plans"), (s) => setStuPlans(cleanDocs(s, "student_plans")), () => {});
    const u3 = onSnapshot(collection(db, "society_plans"), (s) => setSocPlans(cleanDocs(s, "society_plans")), () => {});
    return () => {
      u1();
      u2();
      u3();
    };
  }, []);

  const allCatalogPlans = useMemo(() => {
    const list = [
      ...regPlans.filter((p) => p.kind !== "perks").map((p) => ({ ...p, _group: "Regular" })),
      ...stuPlans.filter((p) => p.kind !== "perks").map((p) => ({ ...p, _group: "Student" })),
      ...socPlans.filter((p) => p.kind !== "perks").map((p) => ({ ...p, _group: "Society" })),
    ];
    return list;
  }, [regPlans, stuPlans, socPlans]);

  useEffect(() => {
    if (!customPlanKey && allCatalogPlans.length > 0) {
      const firstActive = allCatalogPlans.find((p) => p.active !== false && p.isActive !== false) || allCatalogPlans[0];
      if (firstActive) setCustomPlanKey(`${firstActive._col}:${firstActive.id}`);
    }
  }, [allCatalogPlans, customPlanKey]);

  const quickTierPlans = useMemo(() => {
    const activeReg = regPlans.filter((p) => p.active !== false && p.isActive !== false);
    const activeStu = stuPlans.filter((p) => p.active !== false && p.isActive !== false);
    const byPriceAsc = [...activeReg].sort((a, b) => Number(a.price || 0) - Number(b.price || 0));

    const pass = activeReg.find((p) => planTierKey(p, "subscription_plans") === "pass") || null;
    const regularNonPass = activeReg.filter((p) => p.kind !== "perks");
    const byNonPassAsc = [...regularNonPass].sort((a, b) => Number(a.price || 0) - Number(b.price || 0));
    const starter =
      activeReg.find((p) => planTierKey(p, "subscription_plans") === "starter") ||
      byNonPassAsc[0] ||
      byPriceAsc[0] ||
      null;
    const student = activeStu[0] || null;
    const plus =
      activeReg.find((p) => planTierKey(p, "subscription_plans") === "plus") ||
      (byNonPassAsc.length >= 3 ? byNonPassAsc[1] : null);
    const premium =
      activeReg.find((p) => planTierKey(p, "subscription_plans") === "premium") ||
      (byNonPassAsc.length >= 2 ? byNonPassAsc[byNonPassAsc.length - 1] : null);

    return { pass, starter, student, plus, premium };
  }, [regPlans, stuPlans]);

  const loadOverview = useCallback(
    async ({ overrideSelfUid } = {}) => {
      setLoadingOverview(true);
      setErrorMsg("");
      try {
        let prefSelfUid = overrideSelfUid;
        if (prefSelfUid === undefined && client?.uid) {
          const prefSnap = await getDoc(doc(db, "staff_preferences", client.uid)).catch(() => null);
          prefSelfUid = prefSnap && prefSnap.exists() ? String(prefSnap.data()?.devSandboxSelfUid || "") : "";
        }
        if (prefSelfUid) setSelfPinnedUid(prefSelfUid);

        const res = await lookupFn({
          mode: "staff_overview",
          ...(prefSelfUid ? { selfUid: prefSelfUid } : {}),
        });
        const data = res.data || {};
        const nextSelf = data.self || null;
        const nextStaff = Array.isArray(data.staff) ? data.staff : [];
        const nextRecent = Array.isArray(data.recentSwitches) ? data.recentSwitches : [];

        setSelfEntry(nextSelf);
        setStaffList(nextStaff);
        setRecentSwitches(nextRecent);

        setSelected((prev) => {
          if (prev) {
            if (nextSelf?.uid === prev.uid) {
              return {
                ...prev,
                subscription: nextSelf.subscription || prev.subscription,
                pass: nextSelf.pass || prev.pass,
              };
            }
            const hit = nextStaff.find((s) => s.uid === prev.uid);
            if (hit) {
              return {
                ...prev,
                subscription: hit.subscription || prev.subscription,
                pass: hit.pass || prev.pass,
              };
            }
            return prev;
          }
          if (!didAutoSelectRef.current && nextSelf?.uid) {
            didAutoSelectRef.current = true;
            return normalizeSelectedFromStaff(nextSelf);
          }
          return null;
        });
      } catch (err) {
        console.error("devTierSandboxLookup overview error:", err);
        setErrorMsg(err?.message || "Could not load team & subscription overview.");
      } finally {
        setLoadingOverview(false);
      }
    },
    [client?.uid, lookupFn]
  );

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = window.setTimeout(() => setNotice(""), 3500);
    return () => window.clearTimeout(t);
  }, [notice]);

  const runCustomerSearch = useCallback(
    async (queryStr, isSelfBox = false) => {
      const q = String(queryStr || "").trim();
      const seqRef = isSelfBox ? selfSearchSeqRef : searchSeqRef;
      const setBusy = isSelfBox ? setSelfSearching : setCustSearching;
      const setRes = isSelfBox ? setSelfSearchResults : setCustResults;

      if (q.length < 2) {
        setRes([]);
        return;
      }
      const seq = ++seqRef.current;
      setBusy(true);
      try {
        const res = await lookupFn({ mode: "search", query: q });
        if (seq !== seqRef.current) return;
        setRes(Array.isArray(res.data?.customers) ? res.data.customers : []);
      } catch (err) {
        if (seq !== seqRef.current) return;
        setErrorMsg(err?.message || "Customer search failed.");
        setRes([]);
      } finally {
        if (seq === seqRef.current) setBusy(false);
      }
    },
    [lookupFn]
  );

  useEffect(() => {
    const q = custQuery.trim();
    if (q.length < 2) {
      setCustResults([]);
      return undefined;
    }
    const t = window.setTimeout(() => runCustomerSearch(q, false), 350);
    return () => window.clearTimeout(t);
  }, [custQuery, runCustomerSearch]);

  useEffect(() => {
    const q = selfSearchQuery.trim();
    if (q.length < 3) {
      setSelfSearchResults([]);
      return undefined;
    }
    const t = window.setTimeout(() => runCustomerSearch(q, true), 350);
    return () => window.clearTimeout(t);
  }, [selfSearchQuery, runCustomerSearch]);

  const pinAsSelf = async (customerObj) => {
    if (!client?.uid || !customerObj?.uid) return;
    setPinningUid(customerObj.uid);
    setErrorMsg("");
    try {
      await setDoc(
        doc(db, "staff_preferences", client.uid),
        { devSandboxSelfUid: customerObj.uid, updatedAt: serverTimestamp() },
        { merge: true }
      );
      setSelfPinnedUid(customerObj.uid);
      setSelfSearchQuery("");
      setSelfSearchResults([]);
      setSelected(normalizeSelectedFromCustomer(customerObj, customerObj.uid));
      setNotice(`Pinned ${customerObj.name || customerObj.phone || customerObj.uid} as your account.`);
      await loadOverview({ overrideSelfUid: customerObj.uid });
    } catch (err) {
      setErrorMsg(err?.message || "Could not pin your account.");
    } finally {
      setPinningUid("");
    }
  };

  const inspectAndSelectUid = async (uid) => {
    if (!uid) return;
    setPendingCustomerAction(null);
    setErrorMsg("");
    try {
      const res = await lookupFn({ mode: "inspect_uid", uid });
      const c = res.data?.customer;
      if (c) setSelected(normalizeSelectedFromCustomer(c, selfEntry?.uid || selfPinnedUid));
    } catch (err) {
      setErrorMsg(err?.message || "Could not load that account.");
    }
  };

  const executeSwitch = async ({ mode, planId = "", planCollection = "", tierHint = "", preset = "active", target = selected }) => {
    if (!target?.uid || switchingKey) return;
    const key = mode === "plan" ? `${planCollection}:${planId}` : mode;
    setSwitchingKey(key);
    setErrorMsg("");
    setPendingCustomerAction(null);

    try {
      const res = await setTierFn({
        targetUid: target.uid,
        targetName: target.name,
        staffId: target.staffId || undefined,
        isStaffTarget: target.kind === "self" || target.kind === "staff",
        mode,
        ...(mode === "plan"
          ? { planId, planCollection, tierHint, statePreset: preset }
          : {}),
      });
      const updatedSub = res.data?.subscription || null;
      if (updatedSub) {
        setSelected((prev) => (prev && prev.uid === target.uid ? { ...prev, subscription: updatedSub } : prev));
        setCustResults((prev) =>
          prev.map((c) => (c.uid === target.uid ? { ...c, subscription: updatedSub } : c))
        );
        if (selfEntry?.uid === target.uid) {
          setSelfEntry((prev) => (prev ? { ...prev, subscription: updatedSub, sandboxActive: updatedSub.sandboxActive, hasBackup: updatedSub.hasBackup, backupSummary: updatedSub.backupLabel } : prev));
        }
      }

      try {
        window.sessionStorage.removeItem(SUBS_CACHE_KEY);
      } catch {
        // ignore
      }

      const label =
        mode === "restore"
          ? `Restored original plan (${updatedSub?.employeeBenefit ? "Employee Benefit" : updatedSub?.planLabel || "No Subscription"})`
          : mode === "none"
            ? "Switched to No Subscription (Free)"
            : mode === "employee"
              ? "Switched to Employee Benefit (₹0 Unlimited)"
              : `Switched to ${updatedSub?.planLabel || planId}${preset !== "active" ? ` (${preset.replace("_", " ")})` : ""}`;

      await logStaffActivity({
        action: mode === "restore" ? "dev_tier_sandbox_restore" : "dev_tier_sandbox_switch",
        portal: "b2b",
        category: "money_subs",
        role: client?.role || "developer",
        details: `${label} for ${target.name || target.phone || target.uid}`,
        metadata: {
          targetUid: target.uid,
          mode,
          planId: planId || updatedSub?.planId || "",
          tier: updatedSub?.tier || "",
          statePreset: preset,
          isStaffTarget: target.kind !== "customer",
        },
      });

      setNotice(`${label} for ${target.name || target.phone || "account"}.`);
      loadOverview({ overrideSelfUid: selfPinnedUid || undefined });
    } catch (err) {
      console.error("devSetSubscriptionTier failed:", err);
      setErrorMsg(err?.message || "Could not switch subscription tier.");
    } finally {
      setSwitchingKey("");
    }
  };

  const requestSwitch = (action) => {
    if (!selected?.uid || switchingKey) return;
    if (selected.kind === "customer" && action.mode !== "restore") {
      setPendingCustomerAction(action);
      return;
    }
    executeSwitch(action);
  };

  const filteredStaff = useMemo(() => {
    const q = staffFilter.trim().toLowerCase();
    return staffList.filter((s) => {
      if (!q) return true;
      return [s.name, s.designation, s.department, s.role, s.customerPhone, s.staffPhone, s.portalEmail, s.personalEmail]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [staffList, staffFilter]);

  const linkedStaff = useMemo(() => filteredStaff.filter((s) => Boolean(s.uid)), [filteredStaff]);
  const unlinkedStaff = useMemo(() => filteredStaff.filter((s) => !s.uid), [filteredStaff]);

  const executePassSwitch = async ({ mode, preset = "active", label }) => {
    if (!selected?.uid || passSwitchingKey) return;
    setPassSwitchingKey(mode === "pass" ? `pass:${preset}` : mode);
    setErrorMsg("");
    setNotice("");
    try {
      const res = await setPassFn({
        targetUid: selected.uid,
        phone: selected.phone || undefined,
        mode,
        statePreset: preset,
      });
      const updatedPass = res.data?.pass;
      setSelected((prev) => (prev && prev.uid === selected.uid ? { ...prev, pass: updatedPass } : prev));
      await logStaffActivity({
        action: `dev_pass_sandbox_${mode}`,
        details: `[Pass Test] ${selected.name || selected.phone || selected.uid}: ${label}`,
        metadata: { targetUid: selected.uid, mode, statePreset: preset },
      });
      setNotice(`${label} for ${selected.name || selected.phone || "account"} (Subscription untouched).`);
      loadOverview({ overrideSelfUid: selfPinnedUid || undefined });
    } catch (err) {
      setErrorMsg(err?.message || "Could not switch Andes Pass state.");
    } finally {
      setPassSwitchingKey("");
    }
  };

  const selectedSub = selected?.subscription || null;
  const selectedPass = selected?.pass || null;
  const activeTierKey = selectedSub?.employeeBenefit || selectedSub?.unlimited
    ? "employee"
    : selectedSub?.active || selectedSub?.expired
      ? String(selectedSub?.tier || "starter").toLowerCase()
      : "none";

  const quickCards = [
    {
      key: "none",
      tierKey: "none",
      title: "No Subscription",
      code: "FREE",
      desc: "Standard pay-per-order view",
      action: { mode: "none" },
      disabled: false,
      active: activeTierKey === "none",
    },
    {
      key: "starter",
      tierKey: "starter",
      title: quickTierPlans.starter?.label || "Starter",
      code: "TIER 01",
      desc: quickTierPlans.starter
        ? `₹${quickTierPlans.starter.price} · ${formatPlanAllowance(quickTierPlans.starter)}`
        : "No active Starter plan",
      action: quickTierPlans.starter
        ? {
            mode: "plan",
            planId: quickTierPlans.starter.id,
            planCollection: "subscription_plans",
            tierHint: "starter",
            preset: "active",
          }
        : null,
      disabled: !quickTierPlans.starter,
      active: selectedSub?.active && activeTierKey === "starter",
    },
    {
      key: "student",
      tierKey: "student",
      title: quickTierPlans.student?.label || "Student",
      code: "EDU",
      desc: quickTierPlans.student
        ? `₹${quickTierPlans.student.price} · ${formatPlanAllowance(quickTierPlans.student)}`
        : "No active Student plan",
      action: quickTierPlans.student
        ? {
            mode: "plan",
            planId: quickTierPlans.student.id,
            planCollection: "student_plans",
            tierHint: "student",
            preset: "active",
          }
        : null,
      disabled: !quickTierPlans.student,
      active: selectedSub?.active && activeTierKey === "student",
    },
    {
      key: "plus",
      tierKey: "plus",
      title: quickTierPlans.plus?.label || "Plus",
      code: "TIER 02",
      desc: quickTierPlans.plus
        ? `₹${quickTierPlans.plus.price} · ${formatPlanAllowance(quickTierPlans.plus)}`
        : "No active Plus plan",
      action: quickTierPlans.plus
        ? {
            mode: "plan",
            planId: quickTierPlans.plus.id,
            planCollection: "subscription_plans",
            tierHint: "plus",
            preset: "active",
          }
        : null,
      disabled: !quickTierPlans.plus,
      active: selectedSub?.active && activeTierKey === "plus",
    },
    {
      key: "premium",
      tierKey: "premium",
      title: quickTierPlans.premium?.label || "Premium",
      code: "TIER 03",
      desc: quickTierPlans.premium
        ? `₹${quickTierPlans.premium.price} · ${formatPlanAllowance(quickTierPlans.premium)}`
        : "No active Premium plan",
      action: quickTierPlans.premium
        ? {
            mode: "plan",
            planId: quickTierPlans.premium.id,
            planCollection: "subscription_plans",
            tierHint: "premium",
            preset: "active",
          }
        : null,
      disabled: !quickTierPlans.premium,
      active: selectedSub?.active && activeTierKey === "premium",
    },
    {
      key: "employee",
      tierKey: "employee",
      title: "Employee Benefit",
      code: "ATELIER",
      desc: "₹0 unlimited across all services",
      action: { mode: "employee" },
      disabled: false,
      active: selectedSub?.active && activeTierKey === "employee",
    },
  ];

  const handleApplyCustomPlan = () => {
    if (!customPlanKey || !selected?.uid) return;
    const [col, id] = customPlanKey.split(":");
    const planObj = allCatalogPlans.find((p) => p._col === col && p.id === id);
    requestSwitch({
      mode: "plan",
      planId: id,
      planCollection: col,
      tierHint: planTierKey(planObj, col),
      preset: statePreset,
      label: planObj?.label || id,
    });
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="devTierTesting"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-24 lg:pb-12 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Tier Testing"
          subtitle="Switch yourself, staff, or a searched customer between subscription tiers for live testing. Original plans are backed up for 1-click restore."
          hideStoreSwitcher
          onMenuClick={() => setIsMobileOpen(true)}
          actions={
            <div className="flex items-center gap-1.5">
              <span className="hidden sm:inline-flex">
                <StatusPill
                  tone="violet"
                  label={<span className="inline-flex items-center gap-1"><FiShield size={11} /> Dev + Admin only</span>}
                  size="xs"
                />
              </span>
              <button
                type="button"
                onClick={() => loadOverview()}
                disabled={loadingOverview}
                className="console-btn-secondary h-8 px-2.5 text-[12px]"
              >
                <FiRefreshCw size={12.5} className={loadingOverview ? "animate-spin" : ""} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          }
        />

        {/* Pinned "Your Account" Hero Band */}
        <section className="console-band console-hero-aura hairline-t">
          <div className="mx-auto max-w-6xl px-4 py-4 lg:px-6">
            {selfEntry?.uid ? (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl border"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent-border)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <FiUser size={16} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Your Account
                      </span>
                      <StatusPill tone="blue" label="You" size="xs" />
                      {selfEntry.subscription?.sandboxActive && (
                        <StatusPill tone="amber" label="Test override" size="xs" />
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[14px] font-semibold text-[var(--text-primary)]">
                      <span className="truncate">{selfEntry.name || client?.name || client?.email}</span>
                      {selfEntry.customerPhone && (
                        <span className="tabular text-[12px] font-medium text-[var(--text-muted)]">{selfEntry.customerPhone}</span>
                      )}
                      <TierPill tier={selfEntry.subscription} expired={selfEntry.subscription?.expired} small />
                      <PassBadge pass={selfEntry.pass} small />
                    </div>
                    <p className="tabular mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      {formatSubSummary(selfEntry.subscription)}
                      {selfEntry.subscription?.expiryMs && !selfEntry.subscription?.employeeBenefit
                        ? ` · Expires ${formatIst(selfEntry.subscription.expiryMs)}`
                        : ""}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {selfEntry.subscription?.sandboxActive && selfEntry.subscription?.hasBackup && (
                    <button
                      type="button"
                      disabled={Boolean(switchingKey)}
                      onClick={() => executeSwitch({ mode: "restore", target: normalizeSelectedFromStaff(selfEntry) })}
                      className="rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition disabled:opacity-50"
                      style={{
                        backgroundColor: "var(--sem-amber-bg)",
                        borderColor: "var(--sem-amber-bd)",
                        color: "var(--sem-amber-fg)",
                      }}
                    >
                      <FiRotateCcw size={12} className="mr-1.5 inline" />
                      Restore {selfEntry.subscription.backupLabel || "Original"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setPendingCustomerAction(null);
                      setSelected(normalizeSelectedFromStaff(selfEntry));
                    }}
                    className={
                      selected?.uid === selfEntry.uid
                        ? "console-btn-primary h-8 px-3 text-[12px]"
                        : "console-btn-secondary h-8 px-3 text-[12px]"
                    }
                  >
                    <FiSliders size={12} />
                    {selected?.uid === selfEntry.uid ? "Selected" : "Select to Switch"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Pin Your Personal Account
                  </p>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Link your personal Andes customer phone once so you can switch your own tier in one tap.
                  </p>
                </div>
                <div className="relative max-w-md">
                  <FiSearch size={13.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
                  <input
                    type="text"
                    value={selfSearchQuery}
                    onChange={(e) => setSelfSearchQuery(e.target.value)}
                    placeholder="Search your 10-digit phone or email…"
                    className="console-input pl-8 text-[12.5px]"
                  />
                </div>
                {selfSearching && <p className="text-[11.5px] text-[var(--text-muted)]">Searching…</p>}
                {selfSearchResults.length > 0 && (
                  <div className="console-card max-w-xl divide-y divide-[var(--border-hairline)] overflow-hidden">
                    {selfSearchResults.slice(0, 5).map((c) => (
                      <div key={c.uid} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-[12px]">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[var(--text-primary)]">
                            {c.name || "(no name)"} <span className="tabular font-normal text-[var(--text-muted)]">{c.phone}</span>
                          </p>
                          <p className="truncate text-[11px] text-[var(--text-muted)]">{c.email || c.uid}</p>
                        </div>
                        <button
                          type="button"
                          disabled={pinningUid === c.uid}
                          onClick={() => pinAsSelf(c)}
                          className="console-btn-primary h-7 shrink-0 px-2.5 text-[11px]"
                        >
                          <FiBookmark size={11} />
                          {pinningUid === c.uid ? "Pinning…" : "Pin as Mine"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-5 lg:px-6">
          {/* Feedback */}
          {errorMsg && (
            <div
              className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] font-medium"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              <span className="flex items-center gap-2">
                <FiAlertCircle size={14} className="shrink-0" />
                {errorMsg}
              </span>
              <button type="button" onClick={() => setErrorMsg("")} className="opacity-75 hover:opacity-100">
                <FiX size={14} />
              </button>
            </div>
          )}
          {notice && (
            <div
              className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] font-medium"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              <FiCheck size={14} className="shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {/* Two-column Workspace */}
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left: Account Picker */}
            <section className="console-card overflow-hidden lg:col-span-5">
              <div className="space-y-3 border-b border-[var(--border-hairline)] p-3">
                <SlidingTabs
                  layoutId="tier-picker-tabs"
                  activeId={pickerTab}
                  onChange={setPickerTab}
                  className="grid w-full grid-cols-2"
                  tabs={[
                    { id: "staff", label: "Team & Staff", icon: FiUsers },
                    { id: "search", label: "Search Customer", icon: FiSearch },
                  ]}
                />

                <div className="relative">
                  <FiSearch size={13.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
                  {pickerTab === "staff" ? (
                    <input
                      type="text"
                      value={staffFilter}
                      onChange={(e) => setStaffFilter(e.target.value)}
                      placeholder="Filter team by name, role, or phone…"
                      className="console-input pl-8 text-[12.5px]"
                    />
                  ) : (
                    <input
                      type="text"
                      value={custQuery}
                      onChange={(e) => setCustQuery(e.target.value)}
                      placeholder="Search by phone, name, email, or UID…"
                      className="console-input pl-8 text-[12.5px]"
                    />
                  )}
                </div>
              </div>

              {pickerTab === "staff" ? (
                <div className="console-scroll max-h-[520px] divide-y divide-[var(--border-hairline)] overflow-y-auto">
                  {loadingOverview && staffList.length === 0 ? (
                    <div className="px-4 py-10 text-center text-[12px] text-[var(--text-muted)]">Loading staff directory…</div>
                  ) : linkedStaff.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[12px] text-[var(--text-muted)]">
                      No linked staff accounts match that filter.
                    </div>
                  ) : (
                    linkedStaff.map((s) => {
                      const isSel = selected?.uid === s.uid;
                      return (
                        <button
                          key={s.staffId || s.uid}
                          type="button"
                          onClick={() => {
                            setPendingCustomerAction(null);
                            setSelected(normalizeSelectedFromStaff(s));
                          }}
                          className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${
                            isSel ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--bg-surface-hover)]"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              {s.sandboxActive && (
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full bg-amber-500"
                                  title="Test tier override active"
                                />
                              )}
                              <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                {s.name || s.customerPhone}
                              </p>
                              {s.isSelf && <StatusPill tone="blue" label="You" size="xs" />}
                            </div>
                            <p className="tabular mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                              {[s.designation || s.role, s.customerPhone].filter(Boolean).join(" · ") || s.uid}
                            </p>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <TierPill tier={s.subscription} expired={s.subscription?.expired} small />
                            {s.pass?.active && <PassBadge pass={s.pass} small />}
                          </div>
                        </button>
                      );
                    })
                  )}

                  {unlinkedStaff.length > 0 && (
                    <div className="bg-[var(--bg-surface-2)]">
                      <button
                        type="button"
                        onClick={() => setShowUnlinkedStaff((v) => !v)}
                        className="flex w-full items-center justify-between px-4 py-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        <span>No customer account linked ({unlinkedStaff.length})</span>
                        {showUnlinkedStaff ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                      </button>
                      {showUnlinkedStaff && (
                        <div className="divide-y divide-[var(--border-hairline)] border-t border-[var(--border-hairline)]">
                          {unlinkedStaff.map((s) => (
                            <div
                              key={s.staffId}
                              className="flex items-center justify-between gap-2 px-4 py-2.5 text-[12px]"
                            >
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-[var(--text-primary)]">{s.name}</p>
                                <p className="truncate text-[11px] text-[var(--text-muted)]">
                                  {s.designation || s.role || "Staff"}
                                  {s.staffPhone ? ` · ${s.staffPhone}` : ""}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setPickerTab("search");
                                  setCustQuery(s.staffPhone || s.name || "");
                                }}
                                className="console-btn-secondary h-7 shrink-0 px-2 text-[11px]"
                              >
                                Find
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="console-scroll max-h-[520px] divide-y divide-[var(--border-hairline)] overflow-y-auto">
                  {custSearching ? (
                    <div className="px-4 py-10 text-center text-[12px] text-[var(--text-muted)]">Searching customers…</div>
                  ) : custQuery.trim().length < 2 ? (
                    <div className="px-4 py-10 text-center text-[12px] text-[var(--text-muted)]">
                      Type at least 2 characters (phone, name, email, or UID).
                    </div>
                  ) : custResults.length === 0 ? (
                    <div className="px-4 py-10 text-center text-[12px] text-[var(--text-muted)]">No matching customer accounts found.</div>
                  ) : (
                    custResults.map((c) => {
                      const isSel = selected?.uid === c.uid;
                      return (
                        <div
                          key={c.uid}
                          className={`space-y-2 px-4 py-3 ${isSel ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--bg-surface-hover)]"}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                                  {c.name || "(no name)"}
                                </p>
                                {c.staffMatch && <StatusPill tone="violet" label="Staff" size="xs" />}
                              </div>
                              <p className="tabular mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                                {[c.phone, c.email].filter(Boolean).join(" · ") || c.uid}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <TierPill tier={c.subscription} expired={c.subscription?.expired} small />
                              {c.pass?.active && <PassBadge pass={c.pass} small />}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setPendingCustomerAction(null);
                                setSelected(normalizeSelectedFromCustomer(c, selfEntry?.uid || selfPinnedUid));
                              }}
                              className={isSel ? "console-btn-primary h-7 px-2.5 text-[11px]" : "console-btn-secondary h-7 px-2.5 text-[11px]"}
                            >
                              {isSel ? "Selected" : "Select"}
                            </button>
                            <button
                              type="button"
                              disabled={pinningUid === c.uid}
                              onClick={() => pinAsSelf(c)}
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] disabled:opacity-50"
                            >
                              <FiBookmark size={11} />
                              {selfEntry?.uid === c.uid ? "Pinned" : "Pin as Mine"}
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </section>

            {/* Right: Tier Switcher Panel */}
            <section className="space-y-4 lg:col-span-7">
              {!selected ? (
                <div className="console-card flex min-h-[300px] flex-col items-center justify-center border-dashed p-8 text-center">
                  <span className="mb-3 grid h-11 w-11 place-items-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-muted)]">
                    <FiLayers size={20} />
                  </span>
                  <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">Select an account to test tiers</h2>
                  <p className="mt-1 max-w-sm text-[12px] text-[var(--text-muted)]">
                    Choose yourself, any staff member, or search for a customer on the left to switch their live subscription tier.
                  </p>
                </div>
              ) : (
                <>
                  {/* Selected Account Header Card */}
                  <div className="console-card p-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="font-display text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                            {selected.name}
                          </h2>
                          <StatusPill
                            tone={selected.kind === "self" ? "blue" : selected.kind === "staff" ? "violet" : "amber"}
                            label={selected.kind === "self" ? "You" : selected.kind === "staff" ? "Staff" : "Customer"}
                            size="xs"
                          />
                        </div>
                        <p className="tabular mt-0.5 text-[12px] text-[var(--text-secondary)]">
                          {[selected.designation, selected.phone, selected.email].filter(Boolean).join(" · ")}
                        </p>
                        <p className="mt-1 font-mono text-[10.5px] text-[var(--text-muted)]">UID: {selected.uid}</p>
                      </div>
                      <div className="space-y-1 text-right">
                        <div className="flex flex-wrap justify-end gap-1.5">
                          <TierPill tier={selectedSub} expired={selectedSub?.expired} />
                          <PassBadge pass={selectedPass} />
                        </div>
                        <p className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                          {formatSubSummary(selectedSub)}
                        </p>
                        {selectedSub?.expiryMs && !selectedSub?.employeeBenefit && (
                          <p className="tabular text-[10.5px] text-[var(--text-muted)]">
                            {selectedSub.expired ? "Expired" : "Expires"} {formatIst(selectedSub.expiryMs)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Active Backup / Restore Banner */}
                    {selectedSub?.sandboxActive && selectedSub?.hasBackup && (
                      <div
                        className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                        style={{
                          backgroundColor: "var(--sem-amber-bg)",
                          borderColor: "var(--sem-amber-bd)",
                          color: "var(--sem-amber-fg)",
                        }}
                      >
                        <div className="text-[12px]">
                          <span className="font-semibold">Test override active.</span>{" "}
                          Original plan: <span className="font-semibold">{selectedSub.backupLabel || "Previous Plan"}</span>
                          {selectedSub.sandbox?.switchedAtMs
                            ? ` · switched ${formatIst(selectedSub.sandbox.switchedAtMs)}`
                            : ""}
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(switchingKey)}
                          onClick={() => executeSwitch({ mode: "restore", target: selected })}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-[11px] font-semibold text-white transition hover:bg-amber-800 disabled:opacity-50"
                        >
                          <FiRotateCcw size={11} />
                          {switchingKey === "restore" ? "Restoring…" : "Restore Original Plan"}
                        </button>
                      </div>
                    )}

                    {/* Inline Confirmation Bar for Non-Staff Customers */}
                    {pendingCustomerAction && (
                      <div
                        className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5"
                        style={{
                          backgroundColor: "var(--sem-rose-bg)",
                          borderColor: "var(--sem-rose-bd)",
                          color: "var(--sem-rose-fg)",
                        }}
                      >
                        <p className="text-[12px] font-medium">
                          Confirm changing <span className="font-semibold">{selected.name}</span> (customer account) to{" "}
                          <span className="font-semibold">
                            {pendingCustomerAction.mode === "none"
                              ? "No Subscription (Free)"
                              : pendingCustomerAction.mode === "employee"
                                ? "Employee Benefit"
                                : pendingCustomerAction.label || pendingCustomerAction.planId}
                          </span>
                          ? Their original plan will be backed up for 1-click restore.
                        </p>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPendingCustomerAction(null)}
                            className="console-btn-secondary h-7 px-2.5 text-[11px]"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(switchingKey)}
                            onClick={() => executeSwitch({ ...pendingCustomerAction, target: selected })}
                            className="console-btn-danger h-7 px-3 text-[11px]"
                          >
                            {switchingKey ? "Applying…" : "Confirm Switch"}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Independent Andes Pass Sandbox Controls */}
                  <div
                    className="console-card space-y-3 p-5"
                    style={{ borderColor: "var(--accent-border)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--accent-ink)]">
                          Independent Andes Pass Sandbox
                        </h3>
                        <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                          Tests the separate <code className="font-mono text-[10.5px]">pass*</code> slot without touching this account&apos;s Subscription.
                        </p>
                      </div>
                      <PassBadge pass={selectedPass} />
                    </div>

                    {selectedPass?.inheritedFromEmployeeBenefit ? (
                      <p
                        data-preserve-theme="true"
                        className="rounded-xl border border-[#d6be8a]/40 bg-[#0d0f13] px-3.5 py-2.5 text-[12px] text-[#e7d4aa]"
                      >
                        Employee Benefit automatically inherits all Andes Pass perks at ₹0. Switch off Employee Benefit to test standalone Pass states.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={Boolean(passSwitchingKey)}
                          onClick={() => executePassSwitch({ mode: "pass", preset: "active", label: "Activate Andes Pass (30d)" })}
                          className="console-btn-primary h-8 px-3 text-[12px]"
                        >
                          {passSwitchingKey === "pass:active" ? "Applying…" : "Activate Andes Pass (30d)"}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(passSwitchingKey)}
                          onClick={() => executePassSwitch({ mode: "pass", preset: "expiring_soon", label: "Andes Pass Expiring (2d)" })}
                          className="console-btn-secondary h-8 px-3 text-[12px]"
                        >
                          Expiring (2d)
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(passSwitchingKey)}
                          onClick={() => executePassSwitch({ mode: "pass", preset: "expired", label: "Andes Pass Expired" })}
                          className="rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition disabled:opacity-50"
                          style={{
                            backgroundColor: "var(--sem-amber-bg)",
                            borderColor: "var(--sem-amber-bd)",
                            color: "var(--sem-amber-fg)",
                          }}
                        >
                          Expired
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(passSwitchingKey)}
                          onClick={() => executePassSwitch({ mode: "none", label: "Remove Andes Pass" })}
                          className="console-btn-secondary h-8 px-3 text-[12px]"
                        >
                          Remove Pass
                        </button>
                        {selectedPass?.sandboxActive && selectedPass?.hasBackup && (
                          <button
                            type="button"
                            disabled={Boolean(passSwitchingKey)}
                            onClick={() => executePassSwitch({ mode: "restore", label: "Restore Original Pass" })}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-amber-700 px-3 py-1.5 text-[12px] font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                          >
                            <FiRotateCcw size={11} /> Restore Original Pass
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Quick Tier Switcher Grid (keep intentional tier badge colors meaningful) */}
                  <div className="console-card p-5">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                        Quick Tier Switcher
                      </h3>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {selected.kind === "customer" ? "Asks confirmation before applying" : "Switches instantly"}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {quickCards.map((card) => {
                        const isDarkTier = ["plus", "premium", "employee"].includes(card.tierKey);
                        const isBusy =
                          switchingKey === card.key ||
                          (card.action?.mode === "plan" &&
                            switchingKey === `${card.action.planCollection}:${card.action.planId}`);
                        return (
                          <button
                            key={card.key}
                            type="button"
                            data-preserve-theme={isDarkTier ? "true" : undefined}
                            disabled={card.disabled || Boolean(switchingKey)}
                            onClick={() =>
                              card.action &&
                              requestSwitch({ ...card.action, label: card.title })
                            }
                            className={`relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
                              isDarkTier
                                ? card.tierKey === "employee"
                                  ? "border-[#d6be8a]/40 bg-[#0d0f13] text-[#f7f5f0] hover:border-[#d6be8a]"
                                  : card.tierKey === "premium"
                                    ? "border-[#c7a664]/45 bg-[#0a1324] text-[#faf8f3] hover:border-[#c7a664]"
                                    : "border-[#214566] bg-[#0c253d] text-[#f8fafc] hover:border-[#7cc4ff]"
                                : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                            } ${card.active ? "ring-2 ring-emerald-500 ring-offset-1 ring-offset-[var(--bg-surface)]" : ""}`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[9.5px] font-bold tracking-[0.12em] ${
                                  isDarkTier
                                    ? card.tierKey === "plus"
                                      ? "text-[#89c8ff]"
                                      : "text-[#e6cfa0]"
                                    : "text-[var(--text-muted)]"
                                }`}
                              >
                                {card.code}
                              </span>
                              {card.active && (
                                <span className="grid h-4 w-4 place-items-center rounded-full bg-emerald-500 text-white">
                                  <FiCheck size={10} />
                                </span>
                              )}
                            </div>
                            <div className="mt-2">
                              <p className="text-[13px] font-semibold leading-snug">{isBusy ? "Switching…" : card.title}</p>
                              <p
                                className={`mt-0.5 text-[10.5px] leading-snug ${
                                  isDarkTier ? "text-white/75" : "text-[var(--text-muted)]"
                                }`}
                              >
                                {card.desc}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* All Catalog Plans & Test State */}
                  <div className="console-card space-y-4 p-5">
                    <h3 className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                      All Catalog Plans &amp; Test State
                    </h3>

                    <div className="grid gap-3 sm:grid-cols-12 sm:items-end">
                      <div className="sm:col-span-7">
                        <label className="mb-1.5 block text-[11px] font-semibold text-[var(--text-secondary)]">
                          Specific plan (Regular, Student, Society)
                        </label>
                        <select
                          value={customPlanKey}
                          onChange={(e) => setCustomPlanKey(e.target.value)}
                          className="console-input text-[12px]"
                        >
                          {allCatalogPlans.map((p) => (
                            <option key={`${p._col}:${p.id}`} value={`${p._col}:${p.id}`}>
                              [{p._group}] {p.label || p.id} · ₹{p.price}
                              {p.active === false || p.isActive === false ? " (Hidden)" : ""}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-5">
                        <button
                          type="button"
                          disabled={!customPlanKey || Boolean(switchingKey)}
                          onClick={handleApplyCustomPlan}
                          className="console-btn-primary w-full py-2"
                        >
                          <FiSliders size={13} />
                          Apply Selected Plan
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-semibold text-[var(--text-muted)]">State:</span>
                      <div className="inline-flex flex-wrap gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-1">
                        {STATE_PRESETS.map((st) => (
                          <button
                            key={st.key}
                            type="button"
                            onClick={() => setStatePreset(st.key)}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                              statePreset === st.key
                                ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)]"
                                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {st.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <p className="border-t border-[var(--border-hairline)] pt-3 text-[11.5px] text-[var(--text-muted)]">
                      Changes apply live on andes.co.in, preview.andes.co.in, and the mobile apps (reload or reopen to refresh). Never modifies billing or manual activation records.
                    </p>
                  </div>
                </>
              )}
            </section>
          </div>

          {/* Recent Tier Switches */}
          <section className="console-card overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-3">
              <h2 className="flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                <FiClock size={13} /> Recent Tier Switches
              </h2>
              <span className="tabular text-[11px] text-[var(--text-muted)]">{recentSwitches.length} logged</span>
            </div>
            {recentSwitches.length === 0 ? (
              <div className="px-5 py-6 text-[12px] text-[var(--text-muted)]">
                No tier test switches recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {recentSwitches.slice(0, 12).map((sw) => (
                  <div
                    key={sw.id}
                    className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-[12px] hover:bg-[var(--bg-surface-hover)]"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="truncate font-semibold text-[var(--text-primary)]">
                        {sw.targetName || sw.targetPhone || sw.targetUid}
                        <span className="ml-2 font-normal text-[var(--text-secondary)]">
                          {sw.beforeLabel} &rarr; {sw.afterLabel}
                        </span>
                      </p>
                      <p className="tabular text-[11px] text-[var(--text-muted)]">
                        {formatIst(sw.atMs)} · by {sw.byName || sw.byEmail || "Developer"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => inspectAndSelectUid(sw.targetUid)}
                      className="console-btn-secondary h-7 shrink-0 px-2.5 text-[11px]"
                    >
                      Select
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
