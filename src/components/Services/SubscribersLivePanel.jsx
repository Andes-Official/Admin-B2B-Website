import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { addDoc, collection, doc, getDoc, getDocs, limit, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FiAlertTriangle, FiCalendar, FiClock, FiDownload, FiInfo, FiRefreshCw, FiSearch, FiSlash, FiUsers, FiX } from "react-icons/fi";
import { auth, db, functions } from "../../firebase";
import { useSearchHistory } from "../../hooks/useSearchHistory";
import { useHostelAuth, useHostelOrders } from "../../context/HostelAuthContext";
import { computeSubscriptionUsageEconomics, matchesCustomerDeepLink } from "../../utils/subscriptionEconomics";
import {
  looksLikeFirebaseUid,
  readCustomerDeepLinkParam,
  resolveSubscriberDrawerState,
  stripCustomerDeepLinkParam,
} from "../../utils/subscriberDeepLink";
import SubscriberDetailDrawer from "./SubscriberDetailDrawer";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { useUrlState } from "../../hooks/useUrlState";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { logStaffActivity } from "../../utils/staffActivityLog";
import { ADMIN_CACHE_KEYS, getOrFetchCached, invalidateCache } from "../../utils/adminDataCache";
import { downloadCsvFile, downloadExcelFile } from "../../utils/walletExport";
import { ConsoleSkeleton, RollingNumber, StatusPill } from "../ui";
import ActivationSourcePill, { formatMembershipExpiry } from "./ActivationSourcePill";

const SUBS_CACHE_KEY = "andes_b2b_subscribers_cache_v3";
const SUBS_CACHE_TTL_MS = 5 * 60 * 1000;
const DEACTIVATE_REASON_CHIPS = [
  "Customer requested cancellation",
  "Refund / payment reversal",
  "Duplicate account",
  "Policy violation",
];
const MIN_DEACTIVATE_REASON = 5;
const MAX_DEACTIVATE_REASON = 240;

const inr = (n) => `₹${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("en-IN")}`;
const fmtDate = (ms) => (ms
  ? new Date(ms).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })
  : "—");
const fmtIST = (ms) => (ms
  ? `${new Date(ms).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    })} IST`
  : "—");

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

function clearSubsCache() {
  try { window.sessionStorage.removeItem(SUBS_CACHE_KEY); } catch { /* ignore */ }
  try { window.localStorage.removeItem(SUBS_CACHE_KEY); } catch { /* ignore */ }
}

function isDeactivatedRow(s) {
  if (!s) return false;
  if (s.subscriptionRevoked === true || s.deactivated === true) return true;
  if (s.subscriptionActive === false && Boolean(s.subscriptionRevokedAtMs || s.subscriptionRevokedReason || s.deactivationAudit)) {
    return true;
  }
  return false;
}

function deactivationMetaOf(s) {
  const audit = s?.deactivationAudit || null;
  const reason = String(audit?.reason || s?.subscriptionRevokedReason || "").trim();
  const actor = String(audit?.byEmail || s?.subscriptionRevokedBy || audit?.byUid || "").trim();
  const actorRole = String(audit?.byRole || "").trim();
  const atMs = audit?.atMs || s?.subscriptionRevokedAtMs || null;
  return { reason, actor, actorRole, atMs, hasDetails: Boolean(reason || actor || atMs) };
}

function mapUserDocToRow(uid, u) {
  const p = u.subscriptionPlan || {};
  const rawEmail = String(u.primaryEmail || u.email || "").trim();
  const email = rawEmail.toLowerCase().endsWith("@laundry.app") ? "" : rawEmail;
  const expiryMs = toMs(u.subscriptionExpiryDate || u.subscriptionExpiry || p.expiresAt || u.subscriptionExpiresAt);
  const planId = u.subscriptionPlanId || p.planId || p.id || "";
  const revoked = u.subscriptionRevoked === true;
  const revokedAtMs = toMs(u.subscriptionRevokedAt);
  const active = !revoked && u.subscriptionActive === true && (!expiryMs || expiryMs > Date.now());
  return {
    uid,
    name: String(u.name || u.fullName || u.userName || u.displayName || "").trim(),
    phone: String(u.mobile || u.phone || u.phoneNumber || "").trim(),
    email,
    studentEmail: String(u.studentEmail || "").trim(),
    planId,
    planLabel: p.label || u.subscriptionPlanLabel || "",
    planKg: Number(p.kg || u.subscriptionPlanKg || 0),
    planPieces: p.pieces || null,
    planKind: p.kind || "kg",
    amount: Number(u.subscriptionAmount ?? p.price ?? 0),
    active,
    subscriptionActive: u.subscriptionActive,
    subscriptionRevoked: revoked,
    subscriptionRevokedAtMs: revokedAtMs,
    subscriptionRevokedBy: String(u.subscriptionRevokedBy || "").trim(),
    subscriptionRevokedReason: String(u.subscriptionRevokedReason || "").trim(),
    startMs: toMs(u.subscriptionStartDate || p.startedAt),
    expiryMs,
    ordersCount: Number(u.subscriptionOrdersCount || 0),
    usedKg: Number(u.subscriptionUsedKg || 0),
    society: u.society || "",
    room: u.room || "",
    address: u.address || "",
  };
}

function mergeSubscribersAndAudits(baseList, revokedDocs = [], auditList = []) {
  const latestAuditByUid = new Map();
  const sortedAudits = [...(auditList || [])].sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
  for (const rec of sortedAudits) {
    if (rec?.targetUid && !latestAuditByUid.has(rec.targetUid)) {
      latestAuditByUid.set(rec.targetUid, rec);
    }
  }

  const byUid = new Map();
  for (const row of baseList || []) {
    if (!row?.uid) continue;
    const revoked = row.subscriptionRevoked === true || row.deactivated === true;
    const revokedAtMs = row.subscriptionRevokedAtMs || toMs(row.subscriptionRevokedAt);
    byUid.set(row.uid, {
      ...row,
      active: revoked || row.subscriptionActive === false ? false : Boolean(row.active),
      subscriptionRevoked: revoked,
      subscriptionRevokedAtMs: revokedAtMs,
    });
  }

  for (const rev of revokedDocs || []) {
    if (!rev?.uid) continue;
    const existing = byUid.get(rev.uid);
    if (existing) {
      byUid.set(rev.uid, {
        ...existing,
        active: false,
        subscriptionActive: false,
        subscriptionRevoked: true,
        subscriptionRevokedAtMs: rev.subscriptionRevokedAtMs || existing.subscriptionRevokedAtMs || null,
        subscriptionRevokedBy: rev.subscriptionRevokedBy || existing.subscriptionRevokedBy || "",
        subscriptionRevokedReason: rev.subscriptionRevokedReason || existing.subscriptionRevokedReason || "",
      });
    } else {
      byUid.set(rev.uid, rev);
    }
  }

  for (const [uid, row] of byUid.entries()) {
    const audit = latestAuditByUid.get(uid);
    if (!audit) continue;
    const isRevoked = row.subscriptionRevoked === true || row.subscriptionActive === false;
    const inactiveAfterAudit = !row.active && (!row.startMs || (audit.atMs && audit.atMs >= row.startMs));
    if (isRevoked || inactiveAfterAudit) {
      byUid.set(uid, {
        ...row,
        active: false,
        subscriptionRevoked: row.subscriptionRevoked === true || isRevoked,
        deactivationAudit: audit,
        subscriptionRevokedReason: row.subscriptionRevokedReason || audit.reason,
        subscriptionRevokedBy: row.subscriptionRevokedBy || audit.byEmail || audit.byUid,
        subscriptionRevokedAtMs: row.subscriptionRevokedAtMs || audit.atMs,
      });
    }
  }

  for (const [uid, audit] of latestAuditByUid.entries()) {
    if (byUid.has(uid)) continue;
    byUid.set(uid, {
      uid,
      name: audit.targetName || "",
      phone: audit.targetPhone || "",
      email: "",
      studentEmail: "",
      planId: "",
      planLabel: audit.planName || "Plan",
      planKg: 0,
      planPieces: null,
      planKind: "kg",
      amount: 0,
      active: false,
      subscriptionActive: false,
      subscriptionRevoked: true,
      subscriptionRevokedAtMs: audit.atMs || null,
      subscriptionRevokedBy: audit.byEmail || audit.byUid || "",
      subscriptionRevokedReason: audit.reason || "",
      deactivationAudit: audit,
      startMs: null,
      expiryMs: null,
      ordersCount: 0,
      usedKg: 0,
      society: "",
      room: "",
      address: "",
    });
  }

  return Array.from(byUid.values());
}

function readSubsCache() {
  try {
    const raw = window.sessionStorage.getItem(SUBS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.subscribers)) return null;
    if (parsed.savedAt && Date.now() - parsed.savedAt > SUBS_CACHE_TTL_MS) {
      window.sessionStorage.removeItem(SUBS_CACHE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeSubsCache(subscribers, serverStats = null) {
  try {
    window.sessionStorage.setItem(SUBS_CACHE_KEY, JSON.stringify({ subscribers, serverStats, savedAt: Date.now() }));
  } catch {
    // ignore quota errors
  }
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
  if (s.planKind === "piece" && s.planPieces && typeof s.planPieces === "object") {
    const total = Object.values(s.planPieces).reduce((sum, n) => sum + (Number(n) || 0), 0);
    if (total > 0) return `${total} pieces plan`;
  }
  if (s.planKind === "pieces" && s.planPieces) return `${s.planPieces} pieces plan`;
  if (s.planKg) return `${s.planKg} kg plan`;
  return "Plan";
}

function generationOf(s) {
  if (s.generation) return s.generation;
  const pid = String(s.planId || "").toLowerCase();
  if (pid === "soc_employee_benefit" || pid.startsWith("emp_")) return "employee";
  if (s.planKind === "perks") return "legacy_pass";
  if (pid === "plan_plus_sub_499" || pid === "plan_premium_sub_999") return "dec2026";
  return "legacy";
}

function isInternalRow(s) {
  if (!s) return false;
  if (typeof s.isInternal === "boolean") return s.isInternal;
  if (generationOf(s) === "employee") return true;
  if (/\[Dev Tier Test\]/i.test(String(s.note || ""))) return true;
  const email = String(s.email || "").trim().toLowerCase();
  if (email.endsWith("@andes.co.in") || email.startsWith("andesrider")) return true;
  const name = String(s.name || "").trim();
  if (/^(andes\s*test|testing|test\b|koii)$/i.test(name)) return true;
  return Number(s.amount) === 1;
}

function internalTagOf(s) {
  if (s?.internalTag) return s.internalTag;
  if (generationOf(s) === "employee") return "Employee Benefit";
  if (/\[Dev Tier Test\]/i.test(String(s?.note || ""))) return "Dev Tier Test";
  const email = String(s?.email || "").trim().toLowerCase();
  if (email.endsWith("@andes.co.in") || email.startsWith("andesrider")) return "Staff Account";
  return "Test Account";
}

function generationBadge(gen) {
  if (gen === "employee") return { label: "Employee", tone: "slate" };
  if (gen === "dec2026") return { label: "Dec 2026", tone: "blue" };
  if (gen === "legacy_pass") return { label: "Previous Pass", tone: "violet" };
  return { label: "Previous Plan", tone: "amber" };
}

function daysLeftOf(expiryMs) {
  if (!expiryMs) return null;
  return Math.ceil((expiryMs - Date.now()) / 86400000);
}

function countdownLabel(s) {
  if (isDeactivatedRow(s)) {
    return { text: "Revoked", color: "var(--sem-rose-fg)" };
  }
  if (generationOf(s) === "employee" && s.active) {
    return { text: "Ongoing", color: "var(--accent-ink)" };
  }
  const dLeft = daysLeftOf(s.expiryMs);
  const isExpired = Boolean(s.expiryMs && s.expiryMs <= Date.now());
  if (dLeft === null) return { text: s.active ? "No expiry set" : "Ended", color: "var(--text-subtle)" };
  if (isExpired) {
    const ago = Math.max(0, Math.floor((Date.now() - s.expiryMs) / 86400000));
    return { text: ago === 0 ? "Expired today" : `Ended ${ago}d ago`, color: "var(--text-muted)" };
  }
  if (dLeft > 0) {
    return {
      text: `${dLeft}d left`,
      color: dLeft <= 5 ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)",
    };
  }
  return { text: "Ends today", color: "var(--sem-amber-fg)" };
}

function DeactivationBadge({ row, isOpen, onToggle, onClose, variant = "desktop" }) {
  const meta = deactivationMetaOf(row);
  const hoverText = [
    meta.reason ? `Reason: ${meta.reason}` : "",
    meta.actor ? `By: ${meta.actor}${meta.actorRole ? ` (${meta.actorRole})` : ""}` : "",
    meta.atMs ? `At: ${fmtIST(meta.atMs)}` : "",
  ].filter(Boolean).join("\n");

  if (variant === "mobile") {
    return (
      <div className="flex flex-col items-end gap-1">
        <StatusPill tone="rose" label="Deactivated" size="xs" />
        {meta.hasDetails && (
          <button
            type="button"
            title={hoverText}
            onClick={onToggle}
            className="inline-flex max-w-[160px] items-center gap-1 text-[10.5px] font-medium hover:underline"
            style={{ color: "var(--sem-rose-fg)" }}
          >
            <FiInfo size={11} className="shrink-0" />
            <span className="truncate">{meta.reason || "View details"}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="relative inline-flex flex-col items-center gap-1" data-deactivation-popover>
      <StatusPill tone="rose" label="Deactivated" size="xs" />
      {meta.hasDetails && (
        <button
          type="button"
          onClick={onToggle}
          title={hoverText}
          className="inline-flex max-w-[155px] items-center gap-1 text-[10.5px] font-medium hover:underline"
          style={{ color: "var(--sem-rose-fg)" }}
        >
          <FiInfo size={11} className="shrink-0" />
          <span className="truncate">{meta.reason || "Details"}</span>
        </button>
      )}
      {isOpen && meta.hasDetails && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-[2px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={onClose}
        >
          <div
            className="console-bento w-full max-w-sm rounded-2xl p-4 text-left text-[12px] shadow-[var(--shadow-lg)]"
            style={{ borderColor: "var(--sem-rose-bd)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5">
              <div>
                <span className="font-display text-[13.5px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
                  Subscription deactivated
                </span>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {row.name || row.phone || "Unnamed subscriber"} · {planLabelOf(row)}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close details"
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
              >
                <FiX size={14} />
              </button>
            </div>
            <div className="mt-3 space-y-2">
              {meta.reason && (
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5">
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">
                    Reason
                  </span>
                  <p className="mt-0.5 whitespace-pre-wrap text-[var(--text-primary)]">{meta.reason}</p>
                </div>
              )}
              <div className="grid grid-cols-1 gap-1 pt-0.5 text-[11.5px] text-[var(--text-muted)]">
                {meta.actor && (
                  <div>
                    By: <span className="font-medium text-[var(--text-secondary)]">{meta.actor}</span>
                    {meta.actorRole && (
                      <span className="ml-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[9.5px] font-semibold uppercase text-[var(--text-secondary)]">
                        {meta.actorRole}
                      </span>
                    )}
                  </div>
                )}
                {meta.atMs && (
                  <div className="tabular">
                    When: <span className="font-medium text-[var(--text-secondary)]">{fmtIST(meta.atMs)}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DeactivateSubscriptionModal({ target, actorEmail, actorRole, onClose, onDeactivated }) {
  const { notify } = useConsoleNotice();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setReason("");
    setBusy(false);
    setError("");
  }, [target?.uid]);

  if (!target) return null;

  const trimmed = reason.trim();
  const trimmedLen = trimmed.length;
  const planName = planLabelOf(target);

  const handleConfirm = async () => {
    if (trimmedLen < MIN_DEACTIVATE_REASON || trimmedLen > MAX_DEACTIVATE_REASON) {
      const msg = `Enter a clear deactivation reason (${MIN_DEACTIVATE_REASON}–${MAX_DEACTIVATE_REASON} characters).`;
      setError(msg);
      notify.warn("Reason required", { code: "ANDES-SUB-422", message: msg });
      return;
    }

    setBusy(true);
    setError("");
    const uid = target.uid;
    const actorUid = auth.currentUser?.uid || "";
    const resolvedActor = actorEmail || actorUid;

    try {
      await updateDoc(doc(db, "users", uid), {
        subscriptionActive: false,
        subscriptionRevoked: true,
        subscriptionRevokedAt: serverTimestamp(),
        subscriptionRevokedBy: resolvedActor,
        subscriptionRevokedReason: trimmed,
        subscriptionUpdatedAt: serverTimestamp(),
      });
    } catch (err) {
      const isPerm = String(err?.code || "").toLowerCase().includes("permission");
      setError(
        isPerm
          ? "Permission denied: your account cannot revoke customer subscriptions."
          : err?.message || "Could not deactivate this subscription."
      );
      notify.error(err, {
        code: isPerm ? "ANDES-SUB-403" : "ANDES-FS-500",
        title: "Could not deactivate subscription",
        action: "subscription_deactivate",
      });
      setBusy(false);
      return;
    }

    let auditFailed = false;
    try {
      await addDoc(collection(db, "admin_settings_audit"), {
        kind: "subscription_deactivate",
        targetUid: uid,
        targetName: target.name || target.customerName || "",
        targetPhone: target.phone || "",
        planName: planName || target.planName || target.tier || "",
        reason: trimmed,
        byUid: actorUid,
        byEmail: actorEmail,
        byRole: actorRole,
        at: serverTimestamp(),
      });
    } catch (auditErr) {
      auditFailed = true;
      console.warn("subscription_deactivate audit write failed:", auditErr?.message || auditErr);
    }

    await logStaffActivity({
      action: "subscription_deactivated",
      details: `Deactivated ${planName} for ${target.name || target.phone || uid}: ${trimmed}`,
      metadata: { uid, reason: trimmed },
    });

    clearSubsCache();
    const nowMs = Date.now();
    const auditRecord = {
      id: `local_${nowMs}`,
      targetUid: uid,
      targetName: target.name || target.customerName || "",
      targetPhone: target.phone || "",
      planName,
      reason: trimmed,
      byUid: actorUid,
      byEmail: actorEmail,
      byRole: actorRole,
      atMs: nowMs,
    };

    onDeactivated(uid, auditRecord);

    notify.success("Subscription deactivated", {
      message: `${target.name || target.phone || uid}'s ${planName} was revoked immediately.`,
    });
    if (auditFailed) {
      notify.warn("Audit log write warning", {
        code: "ANDES-FS-500",
        message: "The subscription was revoked, but writing the secondary audit entry failed. Check Firestore permissions.",
      });
    }
    setBusy(false);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={() => !busy && onClose()}
    >
      <div
        className="console-bento w-full max-w-lg overflow-hidden p-0 shadow-[var(--shadow-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
          }}
        >
          <div className="flex items-start gap-3">
            <span
              className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
              style={{
                backgroundColor: "var(--bg-surface)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              <FiSlash size={16} />
            </span>
            <div>
              <h3 className="font-display text-[15.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                Deactivate subscription
              </h3>
              <p className="mt-0.5 text-[12px] text-[var(--text-secondary)]">
                Mandatory audit reason required · Recorded in <span className="font-mono">admin_settings_audit</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <FiX size={16} />
          </button>
        </div>

        <div className="space-y-4 p-5 text-[12.5px]">
          <div
            className="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-[12px] leading-relaxed"
            style={{
              backgroundColor: "var(--sem-amber-bg)",
              borderColor: "var(--sem-amber-bd)",
              color: "var(--sem-amber-fg)",
            }}
          >
            <FiAlertTriangle size={15} className="mt-0.5 shrink-0" />
            <p className="font-medium">
              <strong className="font-semibold">Real production change</strong> — revokes this customer&apos;s live subscription immediately. Use Tier Testing if you only want to test tiers.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
            <div className="min-w-0">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">
                Customer
              </span>
              <p className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                {target.name || "(no name)"}
              </p>
              <p className="tabular truncate text-[11px] text-[var(--text-muted)]">
                {target.phone || target.email || target.uid}
              </p>
            </div>
            <div className="min-w-0 text-right">
              <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">
                Active Plan
              </span>
              <p className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                {planName}
              </p>
              <p className="tabular text-[11px] text-[var(--text-muted)]">
                {inr(target.amount)} · Ends {fmtDate(target.expiryMs)}
              </p>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Quick-fill reason
            </span>
            <div className="flex flex-wrap gap-1.5">
              {DEACTIVATE_REASON_CHIPS.map((chip) => {
                const active = trimmed === chip;
                return (
                  <button
                    key={chip}
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setReason(chip);
                      setError("");
                    }}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="deactivate-sub-reason"
                className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]"
              >
                Reason for deactivation *
              </label>
              <span
                className="tabular text-[11px] font-semibold"
                style={{
                  color: trimmedLen >= MIN_DEACTIVATE_REASON && trimmedLen <= MAX_DEACTIVATE_REASON
                    ? "var(--sem-emerald-fg)"
                    : "var(--text-subtle)",
                }}
              >
                {trimmedLen}/{MAX_DEACTIVATE_REASON}
              </span>
            </div>
            <textarea
              id="deactivate-sub-reason"
              rows={3}
              maxLength={MAX_DEACTIVATE_REASON}
              disabled={busy}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (error) setError("");
              }}
              placeholder="Explain why this subscription is being revoked (min 5 characters)…"
              className="console-input resize-none text-[12.5px]"
            />
          </div>

          {error && (
            <p
              className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-4">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="console-btn-secondary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirm}
              className="console-btn-danger"
            >
              <FiSlash size={13} />
              <span>{busy ? "Deactivating…" : "Deactivate subscription"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SubscribersLivePanel() {
  const { permissions, client, isViewer, isDeveloper, isSuperAdmin, hasAdminPermissions } = useHostelAuth();
  const { orders: b2cOrders } = useHostelOrders();
  const { notify } = useConsoleNotice();
  const canExportSubs = Boolean(permissions?.canExportData);
  const canDeactivate = !isViewer && Boolean(
    isSuperAdmin ||
    isDeveloper ||
    hasAdminPermissions ||
    client?.role === "admin" ||
    client?.role === "dashboardAdmin" ||
    client?.role === "developer"
  );
  const actorEmail = String(client?.email || auth.currentUser?.email || "").trim();
  const actorRole = String(client?.role || (isDeveloper ? "developer" : isSuperAdmin ? "admin" : "")).trim();

  const initial = useMemo(() => readSubsCache(), []);
  const [subs, setSubs] = useState(() => initial?.subscribers || null);
  const [serverStats, setServerStats] = useState(() => initial?.serverStats || null);
  const [cachedAt, setCachedAt] = useState(() => initial?.savedAt || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [openAuditUid, setOpenAuditUid] = useState(null);
  const initialCustomerQ = useMemo(
    () => readCustomerDeepLinkParam(typeof window !== "undefined" ? window.location.search : ""),
    []
  );
  const [selectedMember, setSelectedMember] = useState(null);
  const [directMember, setDirectMember] = useState(null);
  const [directLoading, setDirectLoading] = useState(Boolean(initialCustomerQ));
  const [deepLinkDismissed, setDeepLinkDismissed] = useState(false);
  const [deepLinkHandled, setDeepLinkHandled] = useState(false);

  const isDesktop = useMediaQuery("(min-width: 768px)", true);
  const [visibleLimit, setVisibleLimit] = useState(100);
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef(null);
  const { history, addHistory, removeHistory, clearHistory } = useSearchHistory("andes_b2b_subs_search_history_v1", search);

  const [scopeFilter, setScopeFilter] = useUrlState("subScope", "customers"); // customers | internal | all
  const [statusFilter, setStatusFilter] = useUrlState("subStatus", "all"); // all | active | deactivated | expired
  const [genFilter, setGenFilter] = useUrlState("subGen", "all"); // all | legacy | dec2026 | employee
  const [planFilter, setPlanFilter] = useUrlState("subPlan", "all");
  const [profileFilter, setProfileFilter] = useUrlState("subProfile", "all");
  const [sortBy, setSortBy] = useUrlState("subSort", "expiry_asc");

  useEffect(() => {
    const onDown = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) setSearchFocused(false);
      if (!e.target?.closest?.("[data-deactivation-popover]")) setOpenAuditUid(null);
    };
    const onKey = (e) => {
      if (e.key === "Escape") setOpenAuditUid(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const fetchDeactivationAudits = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, "admin_settings_audit"), where("kind", "==", "subscription_deactivate"), limit(200))
      );
      return snap.docs
        .map((d) => {
          const data = d.data() || {};
          return {
            id: d.id,
            targetUid: String(data.targetUid || "").trim(),
            targetName: String(data.targetName || "").trim(),
            targetPhone: String(data.targetPhone || "").trim(),
            planName: String(data.planName || "").trim(),
            reason: String(data.reason || "").trim(),
            byUid: String(data.byUid || "").trim(),
            byEmail: String(data.byEmail || data.by || "").trim(),
            byRole: String(data.byRole || "").trim(),
            atMs: toMs(data.at || data.atMs || data.createdAt),
          };
        })
        .filter((r) => r.targetUid)
        .sort((a, b) => (b.atMs || 0) - (a.atMs || 0));
    } catch (auditErr) {
      console.warn("Could not load subscription_deactivate audit logs:", auditErr?.message || auditErr);
      return [];
    }
  }, []);

  const fetchRevokedUsers = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(collection(db, "users"), where("subscriptionRevoked", "==", true), limit(200))
      );
      return snap.docs.map((d) => mapUserDocToRow(d.id, d.data() || {}));
    } catch (revErr) {
      console.warn("Could not load revoked users:", revErr?.message || revErr);
      return [];
    }
  }, []);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    setError("");
    try {
      const auditsPromise = getOrFetchCached(
        ADMIN_CACHE_KEYS.DEACTIVATION_AUDITS,
        fetchDeactivationAudits,
        { ttlMs: 5 * 60 * 1000, force }
      );
      const revokedPromise = getOrFetchCached(
        ADMIN_CACHE_KEYS.REVOKED_USERS,
        fetchRevokedUsers,
        { ttlMs: 5 * 60 * 1000, force }
      );
      let list = [];
      let sStats = null;
      try {
        const res = await httpsCallable(functions, "adminListLegacyAndCurrentSubscribers", { timeout: 60000 })({});
        list = res.data?.subscribers || [];
        sStats = res.data?.stats || null;
      } catch (newErr) {
        console.warn("adminListLegacyAndCurrentSubscribers fallback:", newErr?.message || newErr);
        try {
          const res = await httpsCallable(functions, "managerSubscribers", { timeout: 60000 })({ light: false });
          list = res.data?.subscribers || [];
        } catch (fnErr) {
          console.warn("managerSubscribers callable fallback:", fnErr?.message || fnErr);
          const snap = await getDocs(query(collection(db, "users"), where("subscriptionActive", "==", true)));
          list = snap.docs.map((d) => mapUserDocToRow(d.id, d.data() || {}));
        }
      }
      const [revokedDocs, auditList] = await Promise.all([revokedPromise, auditsPromise]);
      const merged = mergeSubscribersAndAudits(list, revokedDocs, auditList);
      setSubs(merged);
      setServerStats(sStats);
      setCachedAt(Date.now());
      writeSubsCache(merged, sStats);
    } catch (e) {
      const msg = e.message || "Could not load subscribers.";
      setError(msg);
      notify.error(e, { title: "Could not load subscribers", action: "load_subscribers" });
    }
    setLoading(false);
  }, [fetchDeactivationAudits, fetchRevokedUsers, notify]);

  useEffect(() => {
    if (subs === null) {
      load();
      return;
    }
    // Cached subscriber list is already fresh — only fetch revoked/audits if their TTL expired
    let cancelled = false;
    Promise.all([
      getOrFetchCached(ADMIN_CACHE_KEYS.REVOKED_USERS, fetchRevokedUsers, { ttlMs: 5 * 60 * 1000 }),
      getOrFetchCached(ADMIN_CACHE_KEYS.DEACTIVATION_AUDITS, fetchDeactivationAudits, { ttlMs: 5 * 60 * 1000 }),
    ]).then(([revokedDocs, auditList]) => {
      if (cancelled || (!revokedDocs.length && !auditList.length)) return;
      setSubs((prev) => {
        if (!Array.isArray(prev)) return prev;
        const merged = mergeSubscribersAndAudits(prev, revokedDocs, auditList);
        writeSubsCache(merged, serverStats);
        return merged;
      });
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDeactivated = useCallback((uid, auditRecord) => {
    invalidateCache(ADMIN_CACHE_KEYS.REVOKED_USERS);
    invalidateCache(ADMIN_CACHE_KEYS.DEACTIVATION_AUDITS);
    invalidateCache(ADMIN_CACHE_KEYS.SUBSCRIBERS);
    setSubs((prev) => {
      const list = Array.isArray(prev) ? prev : [];
      const next = list.map((row) =>
        row.uid === uid
          ? {
              ...row,
              active: false,
              subscriptionActive: false,
              subscriptionRevoked: true,
              subscriptionRevokedAtMs: auditRecord.atMs,
              subscriptionRevokedBy: auditRecord.byEmail || auditRecord.byUid,
              subscriptionRevokedReason: auditRecord.reason,
              deactivationAudit: auditRecord,
            }
          : row
      );
      return next;
    });
    setServerStats(null);
    setCachedAt(Date.now());
    setOpenAuditUid(uid);
  }, []);

  const stats = useMemo(() => {
    const all = subs || [];
    const realSubs = all.filter((s) => !isInternalRow(s));
    const internalSubs = all.filter((s) => isInternalRow(s));
    const active = realSubs.filter((s) => s.active && !isDeactivatedRow(s)).length;
    const deactivated = realSubs.filter((s) => isDeactivatedRow(s)).length;
    const expired = realSubs.length - active - deactivated;
    const revenue = realSubs.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
    const orders = realSubs.reduce((sum, s) => sum + (Number(s.ordersCount) || 0), 0);
    const legacyAll = realSubs.filter((s) => {
      const g = generationOf(s);
      return g === "legacy" || g === "legacy_pass";
    });
    const activeLegacy = legacyAll.filter((s) => s.active);
    const decAll = realSubs.filter((s) => generationOf(s) === "dec2026");
    const empAll = all.filter((s) => generationOf(s) === "employee");
    const legacyExpiries = activeLegacy
      .map((s) => s.expiryMs)
      .filter((x) => typeof x === "number" && x > 0);
    const useServerStats = Boolean(serverStats && typeof serverStats.internalExcludedCount === "number");
    return {
      allTotal: all.length,
      internalTotal: useServerStats ? serverStats.internalExcludedCount : internalSubs.length,
      internalActive: useServerStats ? (serverStats.internalActiveCount ?? internalSubs.filter((s) => s.active).length) : internalSubs.filter((s) => s.active).length,
      total: realSubs.length,
      active,
      deactivated,
      expired,
      revenue,
      orders,
      legacyTotal: legacyAll.length,
      activeLegacyCount: useServerStats ? (serverStats.activeLegacyCount ?? activeLegacy.length) : activeLegacy.length,
      dec2026Count: decAll.length,
      activeNewCount: useServerStats ? (serverStats.activeNewCount ?? decAll.filter((s) => s.active).length) : decAll.filter((s) => s.active).length,
      employeeCount: empAll.length,
      earliestLegacyExpiryMs: useServerStats ? (serverStats.earliestLegacyExpiryMs ?? (legacyExpiries.length ? Math.min(...legacyExpiries) : null)) : (legacyExpiries.length ? Math.min(...legacyExpiries) : null),
      latestLegacyExpiryMs: useServerStats ? (serverStats.latestLegacyExpiryMs ?? (legacyExpiries.length ? Math.max(...legacyExpiries) : null)) : (legacyExpiries.length ? Math.max(...legacyExpiries) : null),
    };
  }, [subs, serverStats]);

  const scopedSubs = useMemo(() => {
    const all = subs || [];
    if (scopeFilter === "customers") return all.filter((s) => !isInternalRow(s));
    if (scopeFilter === "internal") return all.filter((s) => isInternalRow(s));
    return all;
  }, [subs, scopeFilter]);

  const scopedCounts = useMemo(() => {
    const active = scopedSubs.filter((s) => s.active && !isDeactivatedRow(s)).length;
    const deactivated = scopedSubs.filter((s) => isDeactivatedRow(s)).length;
    const expired = scopedSubs.length - active - deactivated;
    const legacy = scopedSubs.filter((s) => {
      const g = generationOf(s);
      return g === "legacy" || g === "legacy_pass";
    }).length;
    const dec = scopedSubs.filter((s) => generationOf(s) === "dec2026").length;
    return { total: scopedSubs.length, active, deactivated, expired, legacy, dec };
  }, [scopedSubs]);

  const planBuckets = useMemo(() => {
    const map = new Map();
    for (const s of scopedSubs) {
      const label = planLabelOf(s);
      const cur = map.get(label) || { label, total: 0, active: 0, revenue: 0 };
      cur.total += 1;
      if (s.active) cur.active += 1;
      cur.revenue += Number(s.amount) || 0;
      map.set(label, cur);
    }
    return [...map.values()].sort((a, b) => b.active - a.active || b.total - a.total);
  }, [scopedSubs]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const list = scopedSubs.filter((s) => {
      const revoked = isDeactivatedRow(s);
      if (statusFilter === "active" && (!s.active || revoked)) return false;
      if (statusFilter === "deactivated" && !revoked) return false;
      if (statusFilter === "expired" && (s.active || revoked)) return false;
      const g = generationOf(s);
      if (genFilter === "legacy" && g !== "legacy" && g !== "legacy_pass") return false;
      if (genFilter === "dec2026" && g !== "dec2026") return false;
      if (genFilter === "employee" && g !== "employee") return false;
      if (planFilter !== "all" && planLabelOf(s) !== planFilter) return false;
      if (profileFilter !== "all") {
        const gotPhone = String(s.phone || "").replace(/\D/g, "").length >= 7;
        const em = String(s.email || "").trim().toLowerCase();
        const gotEmail = Boolean(em && em.includes("@") && !em.endsWith("@laundry.app"));
        const nm = String(s.name || "").trim().toLowerCase();
        const gotName = Boolean(nm && nm !== "unnamed" && nm !== "unknown" && nm !== "andes customer" && nm !== "—");
        if (profileFilter === "no_phone_no_email" && (gotPhone || gotEmail)) return false;
        if (profileFilter === "no_name" && gotName) return false;
        if (profileFilter === "no_phone" && gotPhone) return false;
        if (profileFilter === "no_email" && gotEmail) return false;
      }
      if (!tokens.length) return true;
      const hay = [
        s.name, s.phone, String(s.phone || "").replace(/\D/g, ""),
        s.email, s.studentEmail, s.uid, planLabelOf(s), s.planId,
        s.society, s.room, s.area, s.address, s.note, s.internalTag,
        s.subscriptionRevokedReason, s.deactivationAudit?.reason, s.deactivationAudit?.byEmail,
      ].filter(Boolean).join("\0").toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case "expiry_asc":
          if (a.active !== b.active) return a.active ? -1 : 1;
          return (a.expiryMs || Number.MAX_SAFE_INTEGER) - (b.expiryMs || Number.MAX_SAFE_INTEGER);
        case "expiry_desc":
          return (b.expiryMs || 0) - (a.expiryMs || 0);
        case "orders_desc":
          return (Number(b.ordersCount) || 0) - (Number(a.ordersCount) || 0);
        case "amount_desc":
          return (Number(b.amount) || 0) - (Number(a.amount) || 0);
        case "name_asc":
          return String(a.name || "~").localeCompare(String(b.name || "~"));
        case "start_desc":
        default:
          return (b.startMs || 0) - (a.startMs || 0);
      }
    });
    return sorted;
  }, [scopedSubs, deferredSearch, statusFilter, genFilter, planFilter, profileFilter, sortBy]);

  const economics = useMemo(
    () =>
      computeSubscriptionUsageEconomics({
        subscribers: subs || [],
        passHolders: [],
        orders: b2cOrders || [],
        scope: scopeFilter,
      }),
    [subs, b2cOrders, scopeFilter]
  );

  const allEconomics = useMemo(
    () =>
      computeSubscriptionUsageEconomics({
        subscribers: subs || [],
        passHolders: [],
        orders: b2cOrders || [],
        scope: "all",
      }),
    [subs, b2cOrders]
  );

  // Fast single-user lookup for ?customer=<uid> deep links so the drawer
  // populates in ~300-600ms instead of waiting for the full subscribers list.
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
          const row = mapUserDocToRow(initialCustomerQ, userSnap.data() || {});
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
      .catch(() => {
        // Fall through silently to the full subscribers list lookup.
      })
      .finally(() => {
        if (!cancelled) setDirectLoading(false);
      });
    return () => { cancelled = true; };
  }, [initialCustomerQ, deepLinkDismissed]);

  useEffect(() => {
    if (deepLinkHandled || deepLinkDismissed || !subs || typeof window === "undefined") return;
    if (!initialCustomerQ) {
      setDeepLinkHandled(true);
      return;
    }
    const match = allEconomics.members.find((m) => matchesCustomerDeepLink(m, initialCustomerQ));
    if (match) {
      if (match.isInternal) setScopeFilter("all");
      setSearch(match.name || match.phone || initialCustomerQ);
      setSelectedMember(match);
    }
    setDeepLinkHandled(true);
  }, [deepLinkHandled, deepLinkDismissed, initialCustomerQ, subs, allEconomics.members, setScopeFilter]);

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
      loading: directLoading || (loading && !subs),
    }),
    [drawerMember, initialCustomerQ, deepLinkDismissed, directLoading, loading, subs]
  );

  const handleCloseDrawer = useCallback(() => {
    setSelectedMember(null);
    setDirectMember(null);
    setDeepLinkDismissed(true);
    stripCustomerDeepLinkParam();
  }, []);

  const openMemberDetail = useCallback(
    (s) => {
      if (!s) return;
      const ph = String(s.phone || "").replace(/\D/g, "").slice(-10);
      const found =
        (s.uid && allEconomics.byUid[s.uid])
        || (ph && allEconomics.byPhone[ph])
        || null;
      if (found) {
        setDeepLinkDismissed(false);
        setSelectedMember(found);
      }
    },
    [allEconomics.byUid, allEconomics.byPhone]
  );

  const exportRows = () => {
    const head = [
      "Customer ID", "Account Type", "Name", "Phone", "Email", "Plan Generation", "Plan", "Status",
      "Amount (INR)", "Orders", "Used KG", "Start Date", "End Date", "Days Remaining", "Society / Room",
      "Deactivation Reason", "Deactivated By", "Deactivated At (IST)",
    ];
    const body = filtered.map((s) => {
      const gen = generationOf(s);
      const dLeft = daysLeftOf(s.expiryMs);
      const revoked = isDeactivatedRow(s);
      const meta = deactivationMetaOf(s);
      return [
        s.uid || "",
        isInternalRow(s) ? internalTagOf(s) : "Customer",
        s.name || "",
        s.phone || "",
        s.email || s.studentEmail || "",
        generationBadge(gen).label,
        planLabelOf(s),
        revoked ? "Deactivated" : s.active ? "Active" : "Expired",
        Number(s.amount) || 0,
        Number(s.ordersCount) || 0,
        Number(s.usedKg) || 0,
        fmtDate(s.startMs),
        fmtDate(s.expiryMs),
        dLeft === null ? "" : dLeft,
        [s.society, s.room, s.address].filter(Boolean).join(", "),
        revoked ? meta.reason : "",
        revoked ? meta.actor : "",
        revoked && meta.atMs ? fmtIST(meta.atMs) : "",
      ];
    });
    return [head, ...body];
  };

  return (
    <div className="space-y-4">
      <DeactivateSubscriptionModal
        target={deactivateTarget}
        actorEmail={actorEmail}
        actorRole={actorRole}
        onClose={() => setDeactivateTarget(null)}
        onDeactivated={handleDeactivated}
      />
      <SubscriberDetailDrawer
        member={drawerState.mode === "ready" ? drawerMember : null}
        loading={drawerState.mode === "loading"}
        notFound={drawerState.mode === "not_found"}
        customerHint={initialCustomerQ}
        onClose={handleCloseDrawer}
      />

      {/* Compact Usage & Spend Economics Strip */}
      {subs && subs.length > 0 && (
        <div className="console-bento flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[12px]">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
            <span>
              <span className="text-[var(--text-muted)]">Plan fees: </span>
              <strong className="tabular text-[var(--text-primary)]">{inr(economics.summary.totalPlanRevenue)}</strong>
            </span>
            <span>
              <span className="text-[var(--text-muted)]">Plan value consumed: </span>
              <strong className="tabular" style={{ color: "var(--sem-violet-fg)" }}>
                {inr(economics.summary.totalCoveredValue)} ({economics.summary.valueUtilizationRatioPct}%)
              </strong>
            </span>
            <span>
              <span className="text-[var(--text-muted)]">Extra normal spend: </span>
              <strong className="tabular" style={{ color: "var(--sem-emerald-fg)" }}>
                {inr(economics.summary.totalExtraNormalSpend)}
              </strong>
            </span>
            <span className="tabular text-[var(--text-muted)]">
              {economics.summary.totalClothesUsed} pcs · {economics.summary.subscribersWithZeroUsageCount} active with 0 orders
            </span>
          </div>
          <a
            href="/admin/analytics?tab=memberships"
            className="text-[11.5px] font-semibold text-[var(--accent-ink)] hover:underline"
          >
            Full economics &amp; charts →
          </a>
        </div>
      )}

      {/* Hairline KPI Strip */}
      <div className="console-bento grid grid-cols-2 divide-y divide-[var(--border-hairline)] overflow-hidden lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Active Subscribers
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--sem-emerald-fg)" }}>
            <RollingNumber value={stats.active} formatINR loading={loading && !subs} skeletonWidth="3ch" />
          </div>
          <div className="tabular mt-1 text-[11.5px] text-[var(--text-subtle)]">
            {loading && !subs ? <span className="console-skeleton inline-block h-3 w-28 rounded" /> : `${stats.total} total (${stats.expired} expired${stats.deactivated > 0 ? ` · ${stats.deactivated} deactivated` : ""})`}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--sem-amber-fg)" }}>
            Active Previous Plans
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--sem-amber-fg)" }}>
            <RollingNumber value={stats.activeLegacyCount} formatINR loading={loading && !subs} skeletonWidth="3ch" />
          </div>
          <div className="tabular mt-1 text-[11.5px] text-[var(--text-muted)]">
            {loading && !subs ? <span className="console-skeleton inline-block h-3 w-24 rounded" /> : stats.latestLegacyExpiryMs ? `Last ends ${fmtDate(stats.latestLegacyExpiryMs)}` : "None active"}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--accent-ink)" }}>
            Dec 2026 Plans
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--accent-ink)" }}>
            <RollingNumber value={stats.activeNewCount} formatINR loading={loading && !subs} skeletonWidth="3ch" />
          </div>
          <div className="tabular mt-1 text-[11.5px] text-[var(--text-muted)]">
            {loading && !subs ? <span className="console-skeleton inline-block h-3 w-24 rounded" /> : `${stats.dec2026Count} total on ₹499/₹999`}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Plan Revenue
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">
            <RollingNumber value={Math.round(stats.revenue)} prefix="₹" formatINR loading={loading && !subs} skeletonWidth="5ch" />
          </div>
          <div className="tabular mt-1 text-[11.5px] text-[var(--text-subtle)]">
            {loading && !subs ? <span className="console-skeleton inline-block h-3 w-20 rounded" /> : (cachedAt ? `Updated ${fmtDate(cachedAt)}` : "Live data")}
          </div>
        </div>
      </div>

      {/* Grandfathered Migration Summary Strip */}
      {stats.activeLegacyCount > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[12px]"
          style={{
            backgroundColor: "var(--sem-amber-bg)",
            borderColor: "var(--sem-amber-bd)",
            color: "var(--sem-amber-fg)",
          }}
        >
          <div className="flex items-start gap-2.5">
            <FiCalendar size={15} className="mt-0.5 shrink-0" />
            <p className="leading-relaxed">
              <b>{stats.activeLegacyCount}</b> active customer{stats.activeLegacyCount === 1 ? "" : "s"} are currently on <b>previous plans</b>.
              {stats.earliestLegacyExpiryMs && (
                <> Next ending: <b>{fmtDate(stats.earliestLegacyExpiryMs)}</b>.</>
              )}
              {stats.latestLegacyExpiryMs && (
                <> Final grandfathered plan ends: <b>{fmtDate(stats.latestLegacyExpiryMs)}</b>.</>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setScopeFilter("customers");
              setGenFilter("legacy");
              setStatusFilter("active");
              setSortBy("expiry_asc");
            }}
            className="console-btn-secondary shrink-0 px-3 py-1.5 text-[11.5px]"
          >
            Sort: Expiring soonest
          </button>
        </div>
      )}

      {/* Customer Scope Toggle */}
      <div className="console-card flex flex-wrap items-center justify-between gap-2 p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            ["customers", subs ? `Real Customers Only (${stats.total})` : "Real Customers Only"],
            ["internal", subs ? `Staff / Dev / Test (${stats.internalTotal} · ${stats.internalActive} active)` : "Staff / Dev / Test"],
            ["all", subs ? `All (${stats.allTotal})` : "All"],
          ].map(([k, lbl]) => {
            const active = scopeFilter === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setScopeFilter(k);
                  setPlanFilter("all");
                  if (k === "customers" && genFilter === "employee") setGenFilter("all");
                }}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "border-transparent bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {lbl}
              </button>
            );
          })}
        </div>
        {scopeFilter === "customers" && stats.internalTotal > 0 && (
          <span className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">
            Excluded {stats.internalTotal} staff/dev/test account{stats.internalTotal === 1 ? "" : "s"} from customer totals
          </span>
        )}
      </div>

      {/* Generation Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          ["all", subs ? `All (${scopedCounts.total})` : "All"],
          ["legacy", subs ? `Previous / Legacy Plans (${scopedCounts.legacy})` : "Previous / Legacy Plans"],
          ["dec2026", subs ? `Dec 2026 Plans (${scopedCounts.dec})` : "Dec 2026 Plans"],
          ["employee", subs ? `Employee Benefit (${stats.employeeCount})` : "Employee Benefit"],
        ].map(([k, lbl]) => {
          const active = genFilter === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => {
                setGenFilter(k);
                if (k === "employee" && scopeFilter === "customers") setScopeFilter("all");
              }}
              className={`rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors ${
                active
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              {lbl}
            </button>
          );
        })}
      </div>

      {/* Plan breakdown pills */}
      {planBuckets.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPlanFilter("all")}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              planFilter === "all"
                ? "border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
            }`}
          >
            All plan names
          </button>
          {planBuckets.map((b) => {
            const active = planFilter === b.label;
            return (
              <button
                key={b.label}
                type="button"
                onClick={() => setPlanFilter((cur) => (cur === b.label ? "all" : b.label))}
                className={`tabular rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                }`}
              >
                {b.label}:{" "}
                <span style={{ color: active ? "#ffffff" : "var(--sem-emerald-fg)" }}>{b.active}</span>
                <span className="ml-0.5 opacity-60">/{b.total}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Search & Controls */}
      <div className="console-card flex flex-wrap items-center gap-2 p-3.5">
        <div ref={searchWrapRef} className="relative min-w-[220px] flex-1">
          <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
          <input
            type="text"
            value={search}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && search.trim()) { addHistory(search); setSearchFocused(false); }
              if (e.key === "Escape") setSearchFocused(false);
            }}
            placeholder="Search name, phone, email, plan, society, or UID…"
            className="console-input pl-9 pr-8 text-[12px]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
            >
              <FiX size={13} />
            </button>
          )}
          {searchFocused && history.length > 0 && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                <span>Recent searches</span>
                <button type="button" onClick={clearHistory} className="hover:underline" style={{ color: "var(--sem-rose-fg)" }}>
                  Clear
                </button>
              </div>
              <div className="max-h-44 divide-y divide-[var(--border-hairline)] overflow-y-auto">
                {history
                  .filter((item) => !search.trim() || item.toLowerCase().includes(search.trim().toLowerCase()))
                  .map((item) => (
                    <div
                      key={item}
                      onClick={() => { setSearch(item); addHistory(item); setSearchFocused(false); }}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <FiClock size={12} className="text-[var(--text-subtle)]" />
                        {item}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); removeHistory(item); }}
                        className="text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
                      >
                        <FiX size={12} />
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="console-input w-auto text-[12px]">
          <option value="all">{subs ? `All (${scopedCounts.total})` : "All"}</option>
          <option value="active">{subs ? `Active (${scopedCounts.active})` : "Active"}</option>
          <option value="deactivated">{subs ? `Deactivated (${scopedCounts.deactivated})` : "Deactivated"}</option>
          <option value="expired">{subs ? `Expired (${scopedCounts.expired})` : "Expired"}</option>
        </select>

        <select
          value={profileFilter}
          onChange={(e) => setProfileFilter(e.target.value)}
          className="console-input w-auto text-[12px]"
          style={
            profileFilter !== "all"
              ? { borderColor: "var(--sem-amber-bd)", backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }
              : undefined
          }
          aria-label="Filter by missing account details"
        >
          <option value="all">Account info: All</option>
          <option value="no_phone_no_email">No phone &amp; no email</option>
          <option value="no_name">No name</option>
          <option value="no_phone">No phone number</option>
          <option value="no_email">No email</option>
        </select>

        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="console-input w-auto text-[12px]">
          <option value="expiry_asc">Expiring soonest</option>
          <option value="expiry_desc">Expiring latest</option>
          <option value="start_desc">Newest started</option>
          <option value="orders_desc">Most orders</option>
          <option value="amount_desc">Plan amount: High → Low</option>
          <option value="name_asc">Name: A → Z</option>
        </select>

        {canExportSubs && (
          <>
            <button
              type="button"
              onClick={() => downloadCsvFile(`andes_subscribers_${Date.now()}.csv`, exportRows())}
              disabled={!filtered.length}
              className="console-btn-secondary px-3 py-2 text-[12px]"
            >
              <FiDownload size={13} /> CSV
            </button>
            <button
              type="button"
              onClick={() => downloadExcelFile(`andes_subscribers_${Date.now()}.xlsx`, [{ name: "Subscribers", rows: exportRows() }])}
              disabled={!filtered.length}
              className="console-btn-secondary px-3 py-2 text-[12px]"
            >
              <FiDownload size={13} /> Excel
            </button>
          </>
        )}
        <button type="button" onClick={() => load(true)} disabled={loading} className="console-btn-primary px-3.5 py-2 text-[12px]">
          <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && (
        <p
          className="rounded-xl border px-3.5 py-2.5 text-[12px] font-semibold"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          {error}
        </p>
      )}

      {loading && !subs ? (
        <ConsoleSkeleton variant="table" rows={6} />
      ) : filtered.length === 0 ? (
        <div className="console-card p-10 text-center text-[13px] text-[var(--text-muted)]">
          <FiUsers className="mx-auto mb-2 text-[var(--text-subtle)]" size={26} />
          No subscribers match these filters.
        </div>
      ) : (
        <>
          {/* Mobile card list (mounted only on mobile to avoid 2x DOM bloat) */}
          {!isDesktop && (
          <div className="space-y-2.5">
            {filtered.slice(0, visibleLimit).map((s) => {
              const gen = generationOf(s);
              const badge = generationBadge(gen);
              const cd = countdownLabel(s);
              const revoked = isDeactivatedRow(s);
              const meta = deactivationMetaOf(s);
              const showAudit = openAuditUid === s.uid;
              return (
                <div
                  key={s.uid}
                  onClick={() => openMemberDetail(s)}
                  className="console-bento cursor-pointer space-y-2.5 p-4 text-[12px] active:bg-[var(--bg-surface-2)]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {s.name || "(no name)"}
                      </p>
                      <p className="text-[11.5px] text-[var(--text-muted)]">
                        {s.phone || s.email || s.studentEmail || "—"}
                      </p>
                    </div>
                    {revoked ? (
                      <DeactivationBadge
                        row={s}
                        variant="mobile"
                        isOpen={showAudit}
                        onToggle={() => setOpenAuditUid((cur) => (cur === s.uid ? null : s.uid))}
                        onClose={() => setOpenAuditUid(null)}
                      />
                    ) : (
                      <div className="flex flex-col items-end gap-1">
                        <StatusPill tone={s.active ? "emerald" : "slate"} label={s.active ? "Active" : "Expired"} size="xs" />
                        <ActivationSourcePill row={s} kind="subscription" size="xs" />
                      </div>
                    )}
                  </div>

                  {revoked && showAudit && meta.hasDetails && (
                    <div
                      className="space-y-1 rounded-xl border p-3 text-[11.5px]"
                      data-deactivation-popover
                      style={{
                        backgroundColor: "var(--sem-rose-bg)",
                        borderColor: "var(--sem-rose-bd)",
                      }}
                    >
                      {meta.reason && (
                        <p className="font-medium text-[var(--text-primary)]">{meta.reason}</p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-[var(--text-secondary)]">
                        {meta.actor && (
                          <span>
                            By <b>{meta.actor}</b>{meta.actorRole ? ` (${meta.actorRole})` : ""}
                          </span>
                        )}
                        {meta.atMs && <span className="tabular">{fmtIST(meta.atMs)}</span>}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5">
                    {isInternalRow(s) && <StatusPill tone="slate" label={internalTagOf(s)} size="xs" />}
                    <StatusPill tone={badge.tone} label={badge.label} size="xs" />
                    <span
                      className="tabular rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: "var(--sem-violet-bg)",
                        borderColor: "var(--sem-violet-bd)",
                        color: "var(--sem-violet-fg)",
                      }}
                    >
                      {planLabelOf(s)} · {inr(s.amount)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5">
                    <div>
                      <span className="block text-[9.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-subtle)]">Start</span>
                      <span className="tabular font-medium text-[var(--text-primary)]">{fmtDate(s.startMs)}</span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-subtle)]">End Date</span>
                      <span className="tabular font-semibold text-[var(--text-primary)]">
                        {formatMembershipExpiry(s.expiryMs, { isEmployeeBenefit: gen === "employee" })}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[9.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-subtle)]">Status</span>
                      <span className="tabular font-semibold" style={{ color: cd.color }}>{cd.text}</span>
                    </div>
                  </div>

                  {canDeactivate && s.active && !revoked && (
                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => setDeactivateTarget(s)}
                        className="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
                        style={{
                          backgroundColor: "var(--sem-rose-bg)",
                          borderColor: "var(--sem-rose-bd)",
                          color: "var(--sem-rose-fg)",
                        }}
                      >
                        <FiSlash size={11} />
                        Deactivate
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          )}

          {/* Desktop hairline table (mounted only on desktop to avoid 2x DOM bloat) */}
          {isDesktop && (
          <div className="console-bento overflow-hidden">
            <div className="console-table-wrap">
              <table className="console-table text-[12px]">
                <thead>
                  <tr>
                    <th>Subscriber</th>
                    <th>Phone</th>
                    <th>Plan &amp; Generation</th>
                    <th className="text-center">Status</th>
                    <th>Start Date</th>
                    <th>End Date</th>
                    <th className="text-right">Usage</th>
                    <th className="hidden xl:table-cell">Society / Address</th>
                    {canDeactivate && <th className="text-right">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {filtered.slice(0, visibleLimit).map((s) => {
                    const gen = generationOf(s);
                    const badge = generationBadge(gen);
                    const cd = countdownLabel(s);
                    const revoked = isDeactivatedRow(s);
                    return (
                      <tr
                        key={s.uid}
                        onClick={() => openMemberDetail(s)}
                        className="cursor-pointer hover:bg-[var(--bg-surface-2)]"
                        title="Click to view purchase, clothes used, plan value, and order history"
                      >
                        <td>
                          <div className="font-semibold text-[var(--text-primary)]">
                            {s.name || <span className="font-normal text-[var(--text-subtle)]">(no name)</span>}
                          </div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">
                            {s.email || s.studentEmail || "—"}
                          </div>
                        </td>
                        <td className="tabular whitespace-nowrap text-[var(--text-secondary)]">
                          {s.phone ? (
                            <a href={`tel:${s.phone}`} className="hover:text-[#1390f1] hover:underline">
                              {s.phone}
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isInternalRow(s) && <StatusPill tone="slate" label={internalTagOf(s)} size="xs" />}
                            <StatusPill tone={badge.tone} label={badge.label} size="xs" />
                            <span
                              className="inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: "var(--sem-violet-bg)",
                                borderColor: "var(--sem-violet-bd)",
                                color: "var(--sem-violet-fg)",
                              }}
                            >
                              {planLabelOf(s)}
                            </span>
                          </div>
                          <div className="tabular mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                            {inr(s.amount)}
                          </div>
                        </td>
                        <td className="text-center">
                          {revoked ? (
                            <DeactivationBadge
                              row={s}
                              variant="desktop"
                              isOpen={openAuditUid === s.uid}
                              onToggle={() => setOpenAuditUid((cur) => (cur === s.uid ? null : s.uid))}
                              onClose={() => setOpenAuditUid(null)}
                            />
                          ) : (
                            <div className="inline-flex flex-col items-center gap-1">
                              <StatusPill tone={s.active ? "emerald" : "slate"} label={s.active ? "Active" : "Expired"} size="xs" />
                              <ActivationSourcePill row={s} kind="subscription" size="xs" />
                            </div>
                          )}
                        </td>
                        <td className="tabular whitespace-nowrap text-[var(--text-secondary)]">
                          {fmtDate(s.startMs)}
                        </td>
                        <td className="whitespace-nowrap">
                          <div className="tabular font-semibold text-[var(--text-primary)]">
                            {formatMembershipExpiry(s.expiryMs, { isEmployeeBenefit: gen === "employee" })}
                          </div>
                          <div className="tabular text-[11px] font-medium" style={{ color: cd.color }}>{cd.text}</div>
                        </td>
                        <td className="tabular whitespace-nowrap text-right">
                          <div className="font-semibold text-[var(--text-primary)]">
                            {allEconomics.byUid[s.uid]?.ordersCount ?? s.ordersCount ?? 0} orders
                          </div>
                          {allEconomics.byUid[s.uid]?.planCoveredRetailValue > 0 ? (
                            <div className="text-[10.5px] font-semibold" style={{ color: "var(--sem-violet-fg)" }}>
                              {inr(allEconomics.byUid[s.uid].planCoveredRetailValue)} used
                            </div>
                          ) : Number(s.usedKg) > 0 ? (
                            <div className="text-[10.5px] text-[var(--text-muted)]">{s.usedKg} kg used</div>
                          ) : null}
                          {allEconomics.byUid[s.uid]?.extraNormalSpend > 0 && (
                            <div className="text-[10.5px]" style={{ color: "var(--sem-emerald-fg)" }}>
                              +{inr(allEconomics.byUid[s.uid].extraNormalSpend)} extra
                            </div>
                          )}
                        </td>
                        <td
                          className="hidden max-w-[200px] truncate text-[var(--text-muted)] xl:table-cell"
                          title={[s.society, s.room, s.address].filter(Boolean).join(", ")}
                        >
                          {[s.society, s.room].filter(Boolean).join(" · ") || s.address || "—"}
                        </td>
                        {canDeactivate && (
                          <td className="whitespace-nowrap text-right">
                            {s.active && !revoked ? (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setDeactivateTarget(s); }}
                                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85"
                                style={{
                                  backgroundColor: "var(--sem-rose-bg)",
                                  borderColor: "var(--sem-rose-bd)",
                                  color: "var(--sem-rose-fg)",
                                }}
                              >
                                <FiSlash size={11} />
                                Deactivate
                              </button>
                            ) : (
                              <span className="text-[11px] text-[var(--text-subtle)]">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          )}

          {filtered.length > visibleLimit && (
            <div className="flex items-center justify-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-4 py-2.5 text-[12px]">
              <span className="text-[var(--text-muted)]">
                Showing {Math.min(visibleLimit, filtered.length)} of {filtered.length} subscribers
              </span>
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 100)}
                className="console-btn-secondary px-3 py-1 text-[11.5px] font-semibold"
              >
                Show 100 more
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(filtered.length)}
                className="console-btn-secondary px-3 py-1 text-[11.5px]"
              >
                Show all ({filtered.length})
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
