import { useCallback, useEffect, useMemo, useState } from "react";
import { collection, doc, getDoc, getDocs, limit, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FiRefreshCw, FiSearch, FiX } from "react-icons/fi";
import { db, functions } from "../../firebase";
import { ADMIN_CACHE_KEYS, ADMIN_SESSION_KEYS, getOrFetchCached } from "../../utils/adminDataCache";
import { computeSubscriptionUsageEconomics, matchesCustomerDeepLink } from "../../utils/subscriptionEconomics";
import {
  looksLikeFirebaseUid,
  readCustomerDeepLinkParam,
  resolveSubscriberDrawerState,
  stripCustomerDeepLinkParam,
} from "../../utils/subscriberDeepLink";
import SubscriberDetailDrawer from "../Services/SubscriberDetailDrawer";
import EChartCard from "../ui/EChartCard";
import {
  ConsoleSkeleton,
  MetricFormulaEye,
  RollingNumber,
  StatusPill,
} from "../ui";
import ActivationSourcePill, {
  formatMembershipExpiry,
  resolveClientActivationMeta,
} from "../Services/ActivationSourcePill";

const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedMembershipData = null;
let cachedMembershipAt = 0;

const inr = (n) =>
  `₹${Math.round(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-IN")}`;

function palette(isDark) {
  return {
    accent: isDark ? "#2ea0ff" : "#1390f1",
    accentSoft: isDark ? "rgba(46,160,255,0.22)" : "rgba(19,144,241,0.16)",
    emerald: isDark ? "#34d399" : "#10b981",
    emeraldSoft: isDark ? "rgba(52,211,153,0.18)" : "rgba(16,185,129,0.14)",
    amber: isDark ? "#fbbf24" : "#f59e0b",
    rose: isDark ? "#fb7185" : "#e11d48",
    violet: isDark ? "#a78bfa" : "#7c3aed",
    cyan: isDark ? "#22d3ee" : "#0891b2",
    slate: isDark ? "#a1a1aa" : "#71717a",
    border: isDark ? "rgba(255,255,255,0.10)" : "rgba(9,9,11,0.10)",
    text: isDark ? "#ffffff" : "#09090b",
    muted: isDark ? "#a1a1aa" : "#71717a",
    surface: isDark ? "#121214" : "#ffffff",
  };
}

function toMs(val) {
  if (!val) return null;
  if (typeof val === "number") return Number.isFinite(val) ? val : null;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (typeof val === "object" && Number.isFinite(val.seconds)) return val.seconds * 1000;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

function istMonthKey(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(d);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  return y && m ? `${y}-${m}` : "";
}

function monthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || "";
  const d = new Date(`${ym}-15T12:00:00+05:30`);
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    month: "short",
    year: "2-digit",
  });
}

function fmtDate(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function planLabelOf(s) {
  if (s.planLabel) return s.planLabel;
  if (s.planId) {
    const cleaned = String(s.planId)
      .replace(/^(plan_|soc_|stu_)/i, "")
      .replace(/_m[a-z0-9]{7,}$/i, "")
      .replace(/_/g, " ")
      .trim();
    if (cleaned) return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (s.planKg) return `${s.planKg} kg plan`;
  return "Subscription";
}

function isEmployeeBenefitSub(s) {
  const pid = String(s?.planId || "").toLowerCase();
  return (
    s?.generation === "employee" ||
    pid === "soc_employee_benefit" ||
    pid.startsWith("emp_") ||
    String(s?.internalTag || "").toLowerCase() === "employee benefit"
  );
}

function isInternalSub(s) {
  if (typeof s?.isInternal === "boolean") return s.isInternal;
  if (isEmployeeBenefitSub(s)) return true;
  if (/\[dev tier test\]/i.test(String(s?.note || ""))) return true;
  const email = String(s?.email || "").trim().toLowerCase();
  if (email.endsWith("@andes.co.in") || email.startsWith("andesrider")) return true;
  return Number(s?.amount) === 1;
}

function isInternalPass(h) {
  return Boolean(
    h?.isInternal ||
      h?.pass?.inheritedFromEmployeeBenefit ||
      h?.activation?.channel === "tier_test" ||
      h?.activation?.channel === "employee_benefit" ||
      String(h?.email || "").toLowerCase().endsWith("@andes.co.in")
  );
}

function isPermanentExpiry(expiryMs, isEmp) {
  if (!expiryMs) return Boolean(isEmp);
  const d = new Date(expiryMs);
  return !Number.isNaN(d.getTime()) && (d.getUTCFullYear() >= 2090 || (isEmp && d.getUTCFullYear() >= 2040));
}

function normalizeRecords(subscribers = [], passHolders = []) {
  const now = Date.now();
  const rows = [];
  const activeSubKeys = new Set();
  const activePassKeys = new Set();

  const personKey = (obj) => {
    const digits = String(obj?.phone || "").replace(/\D/g, "").slice(-10);
    if (digits.length === 10) return `p:${digits}`;
    const email = String(obj?.email || "").trim().toLowerCase();
    if (email && !email.endsWith("@laundry.app")) return `e:${email}`;
    return `u:${obj?.uid || ""}`;
  };

  for (const s of subscribers || []) {
    if (!s?.uid) continue;
    const isEmp = isEmployeeBenefitSub(s);
    const revoked = Boolean(s.subscriptionRevoked || s.deactivated);
    const startMs = toMs(s.startMs);
    const expiryMs = toMs(s.expiryMs);
    const permanent = isPermanentExpiry(expiryMs, isEmp);
    const active = !revoked && Boolean(s.active) && (!expiryMs || permanent || expiryMs > now);
    const daysLeft = permanent ? null : expiryMs ? Math.ceil((expiryMs - now) / 86400000) : null;
    const expSoon = active && !permanent && daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;
    const key = personKey(s);
    if (active) activeSubKeys.add(key);

    const pLabel = planLabelOf(s);
    const pid = String(s.planId || "").toLowerCase();
    const tierBucket = isEmp
      ? "Employee Benefit"
      : pid === "plan_premium_sub_999" || /premium/i.test(pLabel)
        ? "Premium ₹999"
        : pid === "plan_plus_sub_499" || /plus/i.test(pLabel)
          ? "Plus ₹499"
          : "Legacy Plans";
    const meta = resolveClientActivationMeta(s, { kind: "subscription" });

    rows.push({
      id: `sub:${s.uid}`,
      personKey: key,
      product: isEmp ? "employee" : "subscription",
      productLabel: isEmp ? "Employee Benefit" : "Subscription",
      planLabel: pLabel,
      tierBucket,
      name: s.name || "Unnamed member",
      phone: s.phone || "",
      email: s.email && !String(s.email).endsWith("@laundry.app") ? s.email : "",
      amount: Number(s.amount) || 0,
      startMs,
      expiryMs,
      permanent,
      daysLeft,
      active,
      revoked,
      expSoon,
      isInternal: isInternalSub(s),
      isEmployeeBenefit: isEmp,
      status: revoked ? "Revoked" : active ? (expSoon ? "Expiring Soon" : "Active") : "Expired",
      activationRow: s,
      channel: meta?.channel || (Number(s.amount) > 0 ? "paid" : "other"),
      actor: meta?.by || "",
    });
  }

  // Dedupe pass holders by phone/email just like AdminAndesPass
  const seenPass = new Map();
  for (const h of passHolders || []) {
    if (!h?.uid) continue;
    const k = personKey(h);
    const existing = seenPass.get(k);
    if (!existing || (h.pass?.active && !existing.pass?.active)) {
      seenPass.set(k, h);
    }
  }

  for (const h of seenPass.values()) {
    const p = h.pass || {};
    const isEmp = Boolean(p.inheritedFromEmployeeBenefit || h.internalTag === "Employee Benefit");
    const revoked = Boolean(p.revoked);
    const startMs = toMs(p.startMs || p.startedAt);
    const expiryMs = toMs(p.expiryMs);
    const permanent = isPermanentExpiry(expiryMs, isEmp);
    const active = !revoked && Boolean(p.active) && (!expiryMs || permanent || expiryMs > now);
    const daysLeft = permanent ? null : expiryMs ? Math.ceil((expiryMs - now) / 86400000) : null;
    const expSoon = active && !permanent && daysLeft !== null && daysLeft >= 0 && daysLeft <= 7;
    const key = personKey(h);
    if (active) activePassKeys.add(key);

    const meta = resolveClientActivationMeta(h, { kind: "pass" });
    rows.push({
      id: `pass:${h.uid}`,
      personKey: key,
      product: "pass",
      productLabel: "Andes Pass",
      planLabel: p.legacyFromSubscription ? "Andes Pass (Legacy)" : "Andes Pass",
      tierBucket: isEmp ? "Employee Pass" : "Andes Pass",
      name: h.name || "Unnamed member",
      phone: h.phone || "",
      email: h.email && !String(h.email).endsWith("@laundry.app") ? h.email : "",
      amount: Number(p.amount) || 0,
      startMs,
      expiryMs,
      permanent,
      daysLeft,
      active,
      revoked,
      expSoon,
      isInternal: isInternalPass(h),
      isEmployeeBenefit: isEmp,
      status: revoked ? "Revoked" : active ? (expSoon ? "Expiring Soon" : "Active") : "Expired",
      activationRow: h,
      channel: meta?.channel || (Number(p.amount) > 0 ? "paid" : "other"),
      actor: meta?.by || "",
    });
  }

  let stackedCount = 0;
  for (const k of activeSubKeys) {
    if (activePassKeys.has(k)) stackedCount += 1;
  }

  rows.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    if (a.expSoon !== b.expSoon) return a.expSoon ? -1 : 1;
    return (a.expiryMs || Number.MAX_SAFE_INTEGER) - (b.expiryMs || Number.MAX_SAFE_INTEGER);
  });

  return { rows, stackedCount };
}

function MembershipKpi({ label, value, prefix = "", formatINR = false, sub, formula, loading = false }) {
  return (
    <div className="console-bento console-hero-aura flex min-w-0 flex-col justify-between p-4 sm:p-5">
      <div className="flex items-start justify-between gap-1.5">
        <p className="text-[11.5px] font-medium text-[var(--text-muted)]">{label}</p>
        {formula && <MetricFormulaEye {...formula} />}
      </div>
      <div className="mt-2.5 font-display text-[clamp(24px,2.4vw,30px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
        <RollingNumber value={value} prefix={prefix} formatINR={formatINR} loading={loading} skeletonWidth={prefix ? "5ch" : "3ch"} />
      </div>
      {loading ? (
        <div className="console-skeleton mt-2 h-3 w-24 rounded" />
      ) : sub ? (
        <div className="mt-2 text-[11.5px] font-medium text-[var(--text-secondary)]">{sub}</div>
      ) : null}
    </div>
  );
}

export default function SubscriptionsPassTab({ isDark = false, orders = [] }) {
  const pal = palette(isDark);
  const [payload, setPayload] = useState(() =>
    cachedMembershipData && Date.now() - cachedMembershipAt < CACHE_TTL_MS
      ? cachedMembershipData
      : null
  );
  const [loading, setLoading] = useState(!payload);
  const [error, setError] = useState("");
  const [scope, setScope] = useState("customers"); // customers | internal | all
  const [kindFilter, setKindFilter] = useState("all"); // all | subscription | pass | employee | expiring | special
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const initialCustomerQ = useMemo(
    () => readCustomerDeepLinkParam(typeof window !== "undefined" ? window.location.search : ""),
    []
  );
  const [selectedMember, setSelectedMember] = useState(null);
  const [directMember, setDirectMember] = useState(null);
  const [directLoading, setDirectLoading] = useState(Boolean(initialCustomerQ));
  const [deepLinkDismissed, setDeepLinkDismissed] = useState(false);
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);

  const loadData = useCallback(async (force = false) => {
    if (!force && cachedMembershipData && Date.now() - cachedMembershipAt < CACHE_TTL_MS) {
      setPayload(cachedMembershipData);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [subscribers, passHolders] = await Promise.all([
        getOrFetchCached(
          ADMIN_CACHE_KEYS.SUBSCRIBERS,
          async () => {
            const res = await httpsCallable(functions, "adminListLegacyAndCurrentSubscribers", { timeout: 60000 })({});
            return Array.isArray(res?.data?.subscribers) ? res.data.subscribers : [];
          },
          { ttlMs: CACHE_TTL_MS, force, persistSession: true, sessionKey: ADMIN_SESSION_KEYS.SUBSCRIBERS }
        ).catch(() => null),
        getOrFetchCached(
          ADMIN_CACHE_KEYS.PASS_HOLDERS,
          async () => {
            const res = await httpsCallable(functions, "adminListPassHolders", { timeout: 60000 })({});
            return Array.isArray(res?.data?.holders) ? res.data.holders : [];
          },
          { ttlMs: CACHE_TTL_MS, force }
        ).catch(() => null),
      ]);
      const next = {
        subscribers: Array.isArray(subscribers) ? subscribers : [],
        passHolders: Array.isArray(passHolders) ? passHolders : [],
        fetchedAt: Date.now(),
      };
      if (!subscribers && !passHolders) {
        setError("Could not load live subscription and pass data right now.");
      }
      cachedMembershipData = next;
      cachedMembershipAt = Date.now();
      setPayload(next);
    } catch (err) {
      setError(err?.message || "Could not load subscription analytics.");
      setPayload((cur) => cur || { subscribers: [], passHolders: [], fetchedAt: Date.now() });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const normalized = useMemo(
    () => normalizeRecords(payload?.subscribers || [], payload?.passHolders || []),
    [payload]
  );

  const economics = useMemo(
    () =>
      computeSubscriptionUsageEconomics({
        subscribers: payload?.subscribers || [],
        passHolders: payload?.passHolders || [],
        orders,
        scope,
      }),
    [payload?.subscribers, payload?.passHolders, orders, scope]
  );

  const allEconomics = useMemo(
    () =>
      computeSubscriptionUsageEconomics({
        subscribers: payload?.subscribers || [],
        passHolders: payload?.passHolders || [],
        orders,
        scope: "all",
      }),
    [payload?.subscribers, payload?.passHolders, orders]
  );

  useEffect(() => {
    if (!initialCustomerQ || deepLinkDismissed) {
      setDirectLoading(false);
      return undefined;
    }
    if (!looksLikeFirebaseUid(initialCustomerQ)) {
      setDirectLoading(false);
      return undefined;
    }
    let cancelled = false;
    setDirectLoading(true);
    Promise.all([
      getDoc(doc(db, "users", initialCustomerQ)),
      getDocs(query(collection(db, "cartdetails"), where("userId", "==", initialCustomerQ), limit(100))).catch(() => null),
    ])
      .then(([userSnap, ordersSnap]) => {
        if (cancelled) return;
        if (userSnap?.exists()) {
          const u = userSnap.data() || {};
          const p = u.subscriptionPlan || {};
          const rawEmail = String(u.primaryEmail || u.email || "").trim();
          const email = rawEmail.toLowerCase().endsWith("@laundry.app") ? "" : rawEmail;
          const expiryMs = toMs(u.subscriptionExpiryDate || u.subscriptionExpiry || p.expiresAt || u.subscriptionExpiresAt);
          const row = {
            uid: initialCustomerQ,
            name: String(u.name || u.fullName || u.userName || u.displayName || "").trim(),
            phone: String(u.mobile || u.phone || u.phoneNumber || "").trim(),
            email,
            planId: u.subscriptionPlanId || p.planId || p.id || "",
            planLabel: p.label || u.subscriptionPlanLabel || "",
            planKg: Number(p.kg || u.subscriptionPlanKg || 0),
            planPieces: p.pieces || null,
            planKind: p.kind || "kg",
            amount: Number(u.subscriptionAmount ?? p.price ?? 0),
            active: u.subscriptionRevoked !== true && u.subscriptionActive === true && (!expiryMs || expiryMs > Date.now()),
            startMs: toMs(u.subscriptionStartDate || p.startedAt),
            expiryMs,
          };
          const orderDocs = ordersSnap?.docs
            ? ordersSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))
            : [];
          const single = computeSubscriptionUsageEconomics({
            subscribers: [row],
            passHolders: [],
            orders: orderDocs,
            scope: "all",
          });
          if (single.members[0]) setDirectMember(single.members[0]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setDirectLoading(false);
      });
    return () => { cancelled = true; };
  }, [initialCustomerQ, deepLinkDismissed]);

  useEffect(() => {
    if (deepLinkHandled || deepLinkDismissed || !payload || typeof window === "undefined") return;
    if (!initialCustomerQ) {
      setDeepLinkHandled(true);
      return;
    }
    const match = allEconomics.members.find((m) => matchesCustomerDeepLink(m, initialCustomerQ));
    if (match) {
      if (match.isInternal) setScope("all");
      setSearch(match.name || match.phone || initialCustomerQ);
      setSelectedMember(match);
    }
    setDeepLinkHandled(true);
  }, [deepLinkHandled, deepLinkDismissed, initialCustomerQ, payload, allEconomics.members]);

  const economicsChartOption = useMemo(() => {
    const { totalPlanRevenue, totalCoveredValue, totalExtraNormalSpend } = economics.summary;
    if (totalPlanRevenue <= 0 && totalCoveredValue <= 0 && totalExtraNormalSpend <= 0) return null;
    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" }, valueFormatter: (v) => inr(v) },
      grid: { left: 16, right: 24, top: 20, bottom: 26, containLabel: true },
      xAxis: { type: "category", data: ["Plan Fees Collected", "Plan Value Consumed", "Extra Normal Spend"] },
      yAxis: { type: "value", axisLabel: { formatter: (v) => `₹${v}` } },
      series: [
        {
          type: "bar",
          barMaxWidth: 46,
          data: [
            { value: totalPlanRevenue, itemStyle: { color: pal.accent, borderRadius: [6, 6, 0, 0] } },
            { value: totalCoveredValue, itemStyle: { color: pal.violet, borderRadius: [6, 6, 0, 0] } },
            { value: totalExtraNormalSpend, itemStyle: { color: pal.emerald, borderRadius: [6, 6, 0, 0] } },
          ],
          label: { show: true, position: "top", formatter: (p) => inr(p.value), color: pal.text, fontSize: 11, fontWeight: 600 },
        },
      ],
    };
  }, [economics.summary, pal]);

  const activeSelectedMember = useMemo(() => {
    if (!selectedMember) return null;
    return (
      (selectedMember.uid && allEconomics.byUid[selectedMember.uid])
      || (selectedMember.phone10 && allEconomics.byPhone[selectedMember.phone10])
      || selectedMember
    );
  }, [selectedMember, allEconomics.byUid, allEconomics.byPhone]);

  const drawerMember = activeSelectedMember || (!deepLinkDismissed ? directMember : null);
  const drawerState = useMemo(
    () => resolveSubscriberDrawerState({
      member: drawerMember,
      deepLinkCustomer: initialCustomerQ,
      deepLinkDismissed,
      loading: directLoading || (loading && !payload),
    }),
    [drawerMember, initialCustomerQ, deepLinkDismissed, directLoading, loading, payload]
  );

  const handleCloseDrawer = useCallback(() => {
    setSelectedMember(null);
    setDirectMember(null);
    setDeepLinkDismissed(true);
    stripCustomerDeepLinkParam();
  }, []);

  const findEconForRow = useCallback(
    (r) => {
      const uid = String(r?.uid || r?.activationRow?.uid || "").trim();
      const ph = String(r?.phone || "").replace(/\D/g, "").slice(-10);
      return (uid && economics.byUid[uid]) || (ph && economics.byPhone[ph]) || (uid && allEconomics.byUid[uid]) || (ph && allEconomics.byPhone[ph]) || null;
    },
    [economics.byUid, economics.byPhone, allEconomics.byUid, allEconomics.byPhone]
  );

  const scopedRows = useMemo(() => {
    if (scope === "customers") return normalized.rows.filter((r) => !r.isInternal);
    if (scope === "internal") return normalized.rows.filter((r) => r.isInternal);
    return normalized.rows;
  }, [normalized.rows, scope]);

  const kpis = useMemo(() => {
    const allSubs = scopedRows.filter((r) => r.product === "subscription");
    const activeSubs = allSubs.filter((r) => r.active);
    const decSubs = activeSubs.filter((r) => /plus|premium/i.test(r.tierBucket));
    const legacySubs = activeSubs.length - decSubs.length;
    const allPass = scopedRows.filter((r) => r.product === "pass");
    const activePass = allPass.filter((r) => r.active);
    const empAll = normalized.rows.filter((r) => r.product === "employee" && r.active);
    const subRevenue = allSubs.reduce((s, r) => s + r.amount, 0);
    const passRevenue = allPass.reduce((s, r) => s + r.amount, 0);
    const expiring7d = scopedRows.filter((r) => r.expSoon).length;

    const activeSubKeys = new Set(activeSubs.map((r) => r.personKey));
    const activePassKeys = new Set(activePass.map((r) => r.personKey));
    let stacked = 0;
    for (const k of activeSubKeys) if (activePassKeys.has(k)) stacked += 1;

    return {
      activeSubs: activeSubs.length,
      decSubs: decSubs.length,
      legacySubs,
      activePass: activePass.length,
      passRevenue,
      subRevenue,
      totalRevenue: subRevenue + passRevenue,
      activeEmployee: empAll.length,
      expiring7d,
      stacked,
    };
  }, [scopedRows, normalized.rows]);

  // Chart 1: Starts vs Expiries dual timeline by IST month
  const timelineOption = useMemo(() => {
    const bucket = new Map();
    const bump = (ym, key) => {
      if (!ym) return;
      if (!bucket.has(ym)) bucket.set(ym, { subStarts: 0, passStarts: 0, expiries: 0 });
      bucket.get(ym)[key] += 1;
    };
    const nowYear = new Date().getUTCFullYear();
    for (const r of scopedRows) {
      if (r.startMs) {
        const ym = istMonthKey(r.startMs);
        bump(ym, r.product === "pass" ? "passStarts" : "subStarts");
      }
      if (r.expiryMs && !r.permanent) {
        const ey = new Date(r.expiryMs).getUTCFullYear();
        if (ey <= nowYear + 2) bump(istMonthKey(r.expiryMs), "expiries");
      }
    }
    const keys = Array.from(bucket.keys()).sort();
    if (!keys.length) return null;
    const labels = keys.map(monthLabel);
    return {
      tooltip: { trigger: "axis" },
      legend: { bottom: keys.length > 10 ? 22 : 0, itemWidth: 10, itemHeight: 8 },
      grid: { left: 10, right: 16, top: 24, bottom: keys.length > 10 ? 52 : 34, containLabel: true },
      ...(keys.length > 10
        ? {
            dataZoom: [
              { type: "inside", throttle: 40 },
              {
                type: "slider",
                height: 14,
                bottom: 4,
                borderColor: pal.border,
                fillerColor: pal.accentSoft,
                handleSize: 12,
                textStyle: { color: pal.muted, fontSize: 10 },
              },
            ],
          }
        : {}),
      xAxis: { type: "category", data: labels, axisLabel: { color: pal.muted, fontSize: 11 } },
      yAxis: { type: "value", minInterval: 1, axisLabel: { color: pal.muted, fontSize: 11 } },
      series: [
        {
          name: "Subscription Starts",
          type: "bar",
          stack: "starts",
          barMaxWidth: 26,
          data: keys.map((k) => bucket.get(k).subStarts),
          itemStyle: { color: pal.accent, borderRadius: [0, 0, 2, 2] },
        },
        {
          name: "Andes Pass Starts",
          type: "bar",
          stack: "starts",
          barMaxWidth: 26,
          data: keys.map((k) => bucket.get(k).passStarts),
          itemStyle: { color: pal.cyan, borderRadius: [4, 4, 0, 0] },
        },
        {
          name: "Expiries",
          type: "line",
          smooth: 0.25,
          symbolSize: 7,
          data: keys.map((k) => bucket.get(k).expiries),
          lineStyle: { width: 2.5, color: pal.rose },
          itemStyle: { color: pal.rose },
          areaStyle: { color: isDark ? "rgba(251,113,133,0.12)" : "rgba(225,29,72,0.08)" },
        },
      ],
    };
  }, [scopedRows, pal, isDark]);

  // Chart 2: Nested dual-ring product & tier donut
  const tierMixOption = useMemo(() => {
    const activeRows = scopedRows.filter((r) => r.active);
    const source = activeRows.length > 0 ? activeRows : scopedRows;
    if (!source.length) return null;

    const innerMap = new Map();
    const outerMap = new Map();
    for (const r of source) {
      const pName = r.productLabel;
      innerMap.set(pName, (innerMap.get(pName) || 0) + 1);
      outerMap.set(r.tierBucket, (outerMap.get(r.tierBucket) || 0) + 1);
    }

    const innerColors = {
      Subscription: pal.accent,
      "Andes Pass": pal.cyan,
      "Employee Benefit": pal.violet,
    };
    const outerColors = {
      "Plus ₹499": pal.accent,
      "Premium ₹999": pal.emerald,
      "Legacy Plans": pal.amber,
      "Andes Pass": pal.cyan,
      "Employee Benefit": pal.violet,
      "Employee Pass": "#8b5cf6",
    };

    return {
      tooltip: { trigger: "item", formatter: "{b}: <b>{c}</b> ({d}%)" },
      legend: { bottom: 0, textStyle: { color: pal.muted, fontSize: 10.5 } },
      series: [
        {
          name: "Product",
          type: "pie",
          radius: ["0%", "42%"],
          center: ["50%", "44%"],
          label: { show: false },
          itemStyle: { borderColor: pal.surface, borderWidth: 2 },
          data: Array.from(innerMap.entries()).map(([name, value]) => ({
            name,
            value,
            itemStyle: { color: innerColors[name] || pal.slate },
          })),
        },
        {
          name: "Tier",
          type: "pie",
          radius: ["52%", "74%"],
          center: ["50%", "44%"],
          label: { color: pal.text, fontSize: 10.5, formatter: "{b}\n{c}" },
          itemStyle: { borderColor: pal.surface, borderWidth: 2, borderRadius: 4 },
          data: Array.from(outerMap.entries()).map(([name, value]) => ({
            name,
            value,
            itemStyle: { color: outerColors[name] || pal.slate },
          })),
        },
      ],
    };
  }, [scopedRows, pal]);

  // Chart 3: Expiry Runway stacked horizontal bar
  const runwayOption = useMemo(() => {
    const labels = ["Expired", "≤ 3d", "4–7d", "8–14d", "15–30d", "30d+", "Ongoing"];
    const subCounts = Array(labels.length).fill(0);
    const passCounts = Array(labels.length).fill(0);

    for (const r of scopedRows) {
      if (r.revoked) continue;
      let idx = 0;
      if (r.permanent && r.active) idx = 6;
      else if (!r.active || (r.daysLeft !== null && r.daysLeft < 0)) idx = 0;
      else if (r.daysLeft !== null && r.daysLeft <= 3) idx = 1;
      else if (r.daysLeft !== null && r.daysLeft <= 7) idx = 2;
      else if (r.daysLeft !== null && r.daysLeft <= 14) idx = 3;
      else if (r.daysLeft !== null && r.daysLeft <= 30) idx = 4;
      else idx = 5;
      if (r.product === "pass") passCounts[idx] += 1;
      else subCounts[idx] += 1;
    }

    if (subCounts.every((v) => v === 0) && passCounts.every((v) => v === 0)) return null;

    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 8 },
      grid: { left: 10, right: 20, top: 16, bottom: 32, containLabel: true },
      xAxis: { type: "value", minInterval: 1, axisLabel: { color: pal.muted, fontSize: 11 } },
      yAxis: { type: "category", data: labels, axisLabel: { color: pal.text, fontSize: 11 } },
      series: [
        {
          name: "Subscriptions & Emp",
          type: "bar",
          stack: "total",
          barMaxWidth: 20,
          data: subCounts,
          itemStyle: { color: pal.accent, borderRadius: [0, 2, 2, 0] },
        },
        {
          name: "Andes Pass",
          type: "bar",
          stack: "total",
          barMaxWidth: 20,
          data: passCounts,
          itemStyle: { color: pal.amber, borderRadius: [0, 4, 4, 0] },
        },
      ],
    };
  }, [scopedRows, pal]);

  // Chart 4: Activation Channel & Activator Attribution
  const attributionOption = useMemo(() => {
    const counts = new Map();
    for (const r of scopedRows) {
      let label = "Paid Online";
      if (r.channel === "tier_test") label = r.actor ? `Tier Test (${r.actor})` : "Tier Test (Dev)";
      else if (r.channel === "manual") label = r.actor ? `Manual (${r.actor})` : "Manual Activation";
      else if (r.channel === "employee_benefit") label = "Employee Benefit";
      else if (r.channel !== "paid") label = "Legacy / Other";
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    const entries = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 10).reverse();
    if (!entries.length) return null;

    const colorFor = (lbl) => {
      if (lbl.startsWith("Tier Test")) return pal.violet;
      if (lbl.startsWith("Manual")) return pal.amber;
      if (lbl === "Employee Benefit") return pal.cyan;
      if (lbl === "Paid Online") return pal.emerald;
      return pal.slate;
    };

    return {
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      grid: { left: 10, right: 24, top: 14, bottom: 16, containLabel: true },
      xAxis: { type: "value", minInterval: 1, axisLabel: { color: pal.muted, fontSize: 11 } },
      yAxis: { type: "category", data: entries.map(([k]) => k), axisLabel: { color: pal.text, fontSize: 10.5 } },
      series: [
        {
          name: "Memberships",
          type: "bar",
          barMaxWidth: 22,
          data: entries.map(([k, v]) => ({ value: v, itemStyle: { color: colorFor(k), borderRadius: [0, 4, 4, 0] } })),
          label: { show: true, position: "right", color: pal.text, fontSize: 11, fontWeight: 600 },
        },
      ],
    };
  }, [scopedRows, pal]);

  const tableRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedRows.filter((r) => {
      if (kindFilter === "subscription" && r.product !== "subscription") return false;
      if (kindFilter === "pass" && r.product !== "pass") return false;
      if (kindFilter === "employee" && r.product !== "employee" && !r.isEmployeeBenefit) return false;
      if (kindFilter === "expiring" && !r.expSoon) return false;
      if (kindFilter === "special" && r.channel !== "tier_test" && r.channel !== "manual") return false;
      if (statusFilter !== "all" && r.status.toLowerCase() !== statusFilter.toLowerCase()) return false;
      if (!q) return true;
      return [r.name, r.phone, r.email, r.planLabel, r.productLabel, r.actor, r.channel]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [scopedRows, kindFilter, statusFilter, search]);

  return (
    <div className="space-y-5">
      {/* Scope & Refresh Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            ["customers", "Real Customers"],
            ["internal", "Staff, Dev & Employee"],
            ["all", "All Accounts"],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setScope(k)}
              className={`rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                scope === k
                  ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={() => loadData(true)}
          className="console-btn-secondary h-8 px-3 text-[12px]"
        >
          <FiRefreshCw size={12.5} className={loading ? "animate-spin" : ""} />
          Refresh live data
        </button>
      </div>

      {error && (
        <div
          className="rounded-xl border px-4 py-3 text-[12px] font-semibold"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          {error}
        </div>
      )}

      {/* 6 KPI Bento Tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <MembershipKpi
          loading={loading && !payload}
          label="Active Subscriptions"
          value={kpis.activeSubs}
          sub={`${kpis.decSubs} Dec 2026 · ${kpis.legacySubs} legacy`}
          formula={{
            title: "Active Subscriptions",
            formula: "Count of non-revoked active monthly plans in current scope",
            calculation: `${kpis.decSubs} Plus/Premium + ${kpis.legacySubs} legacy = ${kpis.activeSubs}`,
            source: "Live subscribers catalog (excl. Employee Benefit unless in Staff/All)",
          }}
        />
        <MembershipKpi
          loading={loading && !payload}
          label="Active Andes Pass"
          value={kpis.activePass}
          sub={`Pass revenue: ${inr(kpis.passRevenue)}`}
        />
        <MembershipKpi
          loading={loading && !payload}
          label="Employee Benefits"
          value={kpis.activeEmployee}
          sub="Active staff perks (ongoing)"
        />
        <MembershipKpi
          loading={loading && !payload}
          label="Total Membership Rev"
          value={Math.round(kpis.totalRevenue)}
          prefix="₹"
          formatINR
          sub={`Subs ${inr(kpis.subRevenue)} · Pass ${inr(kpis.passRevenue)}`}
        />
        <MembershipKpi
          loading={loading && !payload}
          label="Expiring ≤ 7d"
          value={kpis.expiring7d}
          sub="Urgent renewals (Subs + Pass)"
        />
        <MembershipKpi
          loading={loading && !payload}
          label="Stacked Sub + Pass"
          value={kpis.stacked}
          sub="Hold BOTH active right now"
        />
      </div>

      {loading && !payload ? (
        <ConsoleSkeleton variant="page" />
      ) : (
        <>
          {/* Subscription Usage & Spend Economics */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <MembershipKpi
              loading={loading && !payload}
              label="Plan Fees Collected"
              value={economics.summary.totalPlanRevenue}
              prefix="₹"
              formatINR
              sub={`${economics.summary.totalMembers} memberships in scope`}
              formula={{
                title: "Plan Fees Collected",
                formula: "Sum of recorded subscription & Andes Pass fees paid",
                calculation: `${inr(economics.summary.totalPlanRevenue)} (excl. Employee Benefit)`,
              }}
            />
            <MembershipKpi
              loading={loading && !payload}
              label="Plan Value Consumed"
              value={economics.summary.totalCoveredValue}
              prefix="₹"
              formatINR
              sub={`${economics.summary.valueUtilizationRatioPct}% of fees · ${economics.summary.subscribersUsingPlanCount} using plan`}
              formula={{
                title: "Retail Value Consumed Under Plans",
                formula: "Sum of catalog service value covered by plan discounts",
                calculation: `${inr(economics.summary.totalCoveredValue)} ÷ ${inr(economics.summary.totalPlanRevenue)} = ${economics.summary.valueUtilizationRatioPct}% utilization`,
              }}
            />
            <MembershipKpi
              loading={loading && !payload}
              label="Extra Normal Spend"
              value={economics.summary.totalExtraNormalSpend}
              prefix="₹"
              formatINR
              sub={`${economics.summary.subscribersUsingNormalServicesCount} member(s) buying outside plan`}
              formula={{
                title: "Extra Out-of-Plan Spend",
                formula: "Sum of paid/due charges on regular or uncovered orders by subscribers",
                calculation: `Combined member LTV: ${inr(economics.summary.combinedSubscriberLtv)}`,
              }}
            />
            <MembershipKpi
              loading={loading && !payload}
              label="Zero-Usage Active"
              value={economics.summary.subscribersWithZeroUsageCount}
              sub={`${economics.summary.totalClothesUsed} pcs · ${economics.summary.totalKgUsed} kg used overall`}
            />
          </div>

          <EChartCard
            title="Plan Fees vs Value Consumed vs Extra Normal Spend"
            subtitle="Shows whether subscribers are redeeming their plans, leaving value unused, or spending extra on normal services"
            option={economicsChartOption}
            height={230}
            empty={!economicsChartOption}
            emptyText="No subscription or order economics data yet."
          />

          {/* 4 Rich ECharts Cards */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="min-w-0 lg:col-span-7">
              <EChartCard
                title="Starts vs Expiries timeline"
                subtitle="Monthly Subscription & Andes Pass activations compared against expiry wave"
                option={timelineOption}
                height={320}
                empty={!timelineOption}
                emptyText="No start or expiry dates available in this scope."
              />
            </div>
            <div className="min-w-0 lg:col-span-5">
              <EChartCard
                title="Tier & Product mix"
                subtitle="Inner ring: product · Outer ring: tier / plan breakdown"
                option={tierMixOption}
                height={320}
                empty={!tierMixOption}
                emptyText="No memberships found for this scope."
              />
            </div>
            <div className="min-w-0 lg:col-span-6">
              <EChartCard
                title="Expiry runway"
                subtitle="Memberships grouped by remaining validity window"
                option={runwayOption}
                height={290}
                empty={!runwayOption}
                emptyText="No expiry buckets to show."
              />
            </div>
            <div className="min-w-0 lg:col-span-6">
              <EChartCard
                title="Activation channel & activator"
                subtitle="Who or what turned on each Subscription and Andes Pass"
                option={attributionOption}
                height={290}
                empty={!attributionOption}
                emptyText="No activation source records yet."
              />
            </div>
          </div>

          {/* Interactive Member Schedule Table */}
          <section className="console-card overflow-hidden">
            <div className="space-y-3 border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-[15px] font-bold text-[var(--text-primary)]">
                    Membership schedule &amp; attribution
                  </h3>
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    Every subscription, Andes Pass, and employee benefit with start date, expiry, and activation source.
                  </p>
                </div>
                <span className="tabular text-[11.5px] font-semibold text-[var(--text-muted)]">
                  {tableRows.length} shown
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative min-w-[200px] flex-1 sm:max-w-xs">
                  <FiSearch size={13.5} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
                  <input
                    className="console-input py-1.5 pl-8 pr-8 text-[12px]"
                    placeholder="Search member, plan, activator…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => setSearch("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
                    >
                      <FiX size={12.5} />
                    </button>
                  )}
                </div>

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="console-input w-auto py-1.5 px-2.5 text-[12px]"
                >
                  <option value="all">All statuses</option>
                  <option value="Active">Active</option>
                  <option value="Expiring Soon">Expiring ≤ 7d</option>
                  <option value="Expired">Expired</option>
                  <option value="Revoked">Revoked</option>
                </select>

                <div className="flex flex-wrap items-center gap-1">
                  {[
                    ["all", "All"],
                    ["subscription", "Subscriptions"],
                    ["pass", "Andes Pass"],
                    ["employee", "Employee Benefit"],
                    ["expiring", "Expiring ≤ 7d"],
                    ["special", "Tier Test / Manual"],
                  ].map(([id, lbl]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setKindFilter(id)}
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        kindFilter === id
                          ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                          : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {tableRows.length === 0 ? (
              <p className="py-12 text-center text-[12.5px] text-[var(--text-muted)]">
                No memberships match these filters.
              </p>
            ) : (
              <>
                <div className="console-table-wrap hidden md:block">
                  <table className="console-table text-[12px]">
                    <thead>
                      <tr>
                        <th>Member</th>
                        <th>Product &amp; Plan</th>
                        <th>Status &amp; Source</th>
                        <th>Start Date</th>
                        <th>End Date</th>
                        <th className="text-right">Days Left</th>
                        <th className="text-right">Clothes / Orders</th>
                        <th className="text-right">Plan Value Used</th>
                        <th className="text-right">Extra Spend</th>
                        <th className="text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tableRows.map((r) => {
                        const econ = findEconForRow(r);
                        return (
                        <tr
                          key={r.id}
                          onClick={() => econ && setSelectedMember(econ)}
                          className={econ ? "cursor-pointer hover:bg-[var(--bg-surface-2)]" : undefined}
                        >
                          <td>
                            <div className="font-semibold text-[var(--text-primary)]">{r.name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">
                              {r.phone || r.email || "—"}
                            </div>
                          </td>
                          <td>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusPill
                                tone={r.product === "pass" ? "blue" : r.product === "employee" ? "violet" : "slate"}
                                label={r.productLabel}
                                size="xs"
                              />
                              <span className="font-medium text-[var(--text-primary)]">{r.planLabel}</span>
                            </div>
                          </td>
                          <td>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <StatusPill
                                tone={
                                  r.status === "Active"
                                    ? "emerald"
                                    : r.status === "Expiring Soon"
                                      ? "amber"
                                      : r.status === "Revoked"
                                        ? "rose"
                                        : "slate"
                                }
                                label={r.status}
                                size="xs"
                              />
                              <ActivationSourcePill
                                row={r.activationRow}
                                kind={r.product === "pass" ? "pass" : "subscription"}
                                size="xs"
                              />
                            </div>
                          </td>
                          <td className="tabular whitespace-nowrap text-[var(--text-secondary)]">
                            {fmtDate(r.startMs)}
                          </td>
                          <td className="tabular whitespace-nowrap font-medium text-[var(--text-primary)]">
                            {formatMembershipExpiry(r.expiryMs, { isEmployeeBenefit: r.isEmployeeBenefit })}
                          </td>
                          <td className="tabular whitespace-nowrap text-right font-semibold">
                            {r.permanent && r.active
                              ? <span style={{ color: "var(--accent-ink)" }}>Ongoing</span>
                              : r.revoked
                                ? <span style={{ color: "var(--sem-rose-fg)" }}>Revoked</span>
                                : r.daysLeft === null
                                  ? "—"
                                  : r.daysLeft < 0
                                    ? <span className="text-[var(--text-muted)]">{Math.abs(r.daysLeft)}d ago</span>
                                    : <span style={{ color: r.daysLeft <= 7 ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)" }}>{r.daysLeft}d</span>}
                          </td>
                          <td className="tabular whitespace-nowrap text-right text-[var(--text-secondary)]">
                            {econ ? `${econ.totalClothesUsed} pcs · ${econ.ordersCount} ord` : "—"}
                          </td>
                          <td className="tabular whitespace-nowrap text-right font-semibold" style={{ color: "var(--sem-violet-fg)" }}>
                            {econ && econ.planCoveredRetailValue > 0 ? inr(econ.planCoveredRetailValue) : "—"}
                          </td>
                          <td className="tabular whitespace-nowrap text-right font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                            {econ && econ.extraNormalSpend > 0 ? inr(econ.extraNormalSpend) : "—"}
                          </td>
                          <td className="tabular whitespace-nowrap text-right font-semibold text-[var(--text-primary)]">
                            {inr(r.amount)}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="divide-y divide-[var(--border-hairline)] md:hidden">
                  {tableRows.map((r) => {
                    const econ = findEconForRow(r);
                    return (
                    <div
                      key={r.id}
                      onClick={() => econ && setSelectedMember(econ)}
                      className={`space-y-2 p-4 text-[12px] ${econ ? "cursor-pointer active:bg-[var(--bg-surface-2)]" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-[var(--text-primary)]">{r.name}</p>
                          <p className="text-[11px] text-[var(--text-muted)]">{r.phone || r.email || "—"}</p>
                        </div>
                        <span className="tabular shrink-0 font-semibold text-[var(--text-primary)]">{inr(r.amount)}</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StatusPill
                          tone={r.product === "pass" ? "blue" : r.product === "employee" ? "violet" : "slate"}
                          label={r.planLabel}
                          size="xs"
                        />
                        <StatusPill
                          tone={
                            r.status === "Active"
                              ? "emerald"
                              : r.status === "Expiring Soon"
                                ? "amber"
                                : r.status === "Revoked"
                                  ? "rose"
                                  : "slate"
                          }
                          label={r.status}
                          size="xs"
                        />
                        <ActivationSourcePill
                          row={r.activationRow}
                          kind={r.product === "pass" ? "pass" : "subscription"}
                          size="xs"
                        />
                      </div>
                      {econ && (econ.ordersCount > 0 || econ.planCoveredRetailValue > 0 || econ.extraNormalSpend > 0) && (
                        <div className="tabular flex flex-wrap gap-3 text-[11px]">
                          <span className="text-[var(--text-secondary)]">{econ.totalClothesUsed} pcs · {econ.ordersCount} ord</span>
                          {econ.planCoveredRetailValue > 0 && (
                            <span className="font-semibold" style={{ color: "var(--sem-violet-fg)" }}>{inr(econ.planCoveredRetailValue)} used</span>
                          )}
                          {econ.extraNormalSpend > 0 && (
                            <span className="font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>+{inr(econ.extraNormalSpend)} extra</span>
                          )}
                        </div>
                      )}
                      <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                        <span className="tabular">Start: {fmtDate(r.startMs)}</span>
                        <span className="tabular font-medium text-[var(--text-secondary)]">
                          End: {formatMembershipExpiry(r.expiryMs, { isEmployeeBenefit: r.isEmployeeBenefit })}
                        </span>
                      </div>
                    </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        </>
      )}
      <SubscriberDetailDrawer
        member={drawerState.mode === "ready" ? drawerMember : null}
        loading={drawerState.mode === "loading"}
        notFound={drawerState.mode === "not_found"}
        customerHint={initialCustomerQ}
        onClose={handleCloseDrawer}
      />
    </div>
  );
}
