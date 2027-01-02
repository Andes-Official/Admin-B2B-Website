import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useUrlState } from "../hooks/useUrlState";
import { ADMIN_CACHE_KEYS, getOrFetchCached, invalidateCache } from "../utils/adminDataCache";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiClock,
  FiCode,
  FiDownload,
  FiEdit2,
  FiEye,
  FiEyeOff,
  FiKey,
  FiLock,
  FiLogIn,
  FiLogOut,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiUserCheck,
  FiUserX,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { ConsoleSkeleton, RollingNumber, SlidingTabs, StatusPill } from "../components/ui";
import {
  ALL_GRANULAR_TABS,
  defaultPermissionsForRole,
  defaultTabsForRole,
  isDeveloperWithAdminAccess,
  normalizePermissionsObject,
  STAFF_PERMISSION_GROUPS,
} from "../config/adminTabs";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useStore } from "../context/StoreContext";
import { functions } from "../firebase";
import { fetchStaffActivityLog, formatActivityAction, formatBucketLabel } from "../utils/staffActivityLog";
import { downloadCsvFile, downloadExcelFile } from "../utils/walletExport";
import { MAX_STAFF_EMAIL_ALIASES, normalizeEmailAliasList } from "../utils/staffEmailAlias";

const call = (name, data) => httpsCallable(functions, name, { timeout: 60000 })(data).then((r) => r.data);

const ROLES = [
  { value: "admin", label: "Admin (Full B2B + Manager + All Roles)", tone: "emerald" },
  { value: "developer", label: "Developer (Almost all access + can create Dev & lower roles)", tone: "violet" },
  { value: "manager", label: "Manager (Manager Dashboard)", tone: "blue" },
  { value: "ops", label: "Operations Staff (B2B + Manager)", tone: "blue" },
  { value: "finance", label: "Finance (Money & Reports)", tone: "amber" },
  { value: "admin_viewer", label: "Read-only Admin Viewer", tone: "slate" },
  { value: "client", label: "B2B Client / Hostel Partner", tone: "violet" },
];

const DEV_ALLOWED_ROLES = new Set(["developer", "manager", "ops", "finance", "admin_viewer", "client"]);

const ADMIN_LEVEL_PERM_KEYS = new Set([
  "canDelete",
  "canResetWorkerPins",
  "canGlobalAutoAssign",
  "canMassReassign",
  "canViewRiderPasswords",
  "canEditSecuritySettings",
  "canEditApiKeys",
  "canManageWallets",
  "canManageStaff",
]);

function hasManagerElevatedPerms(role, perms = {}) {
  if (role !== "manager") return [];
  return Array.from(ADMIN_LEVEL_PERM_KEYS).filter((k) => Boolean(perms?.[k]));
}

const roleMeta = (r) => ROLES.find((x) => x.value === r) || { value: r, label: r || "Staff", tone: "slate" };

const ACTION_META = {
  login: { label: "Login", group: "auth", tone: "emerald" },
  logout: { label: "Logout", group: "auth", tone: "slate" },
  create_staff: { label: "Created Account", group: "staff", tone: "blue" },
  update_staff: { label: "Updated Role / Access", group: "staff", tone: "violet" },
  password_reset: { label: "Password Reset", group: "staff", tone: "amber" },
  password_changed_self: { label: "Changed Own Password", group: "auth", tone: "amber" },
  password_change_blocked: { label: "Blocked Password Change", group: "destructive", tone: "rose" },
  disable_staff: { label: "Disabled Account", group: "staff", tone: "rose" },
  enable_staff: { label: "Re-enabled Account", group: "staff", tone: "emerald" },
  primary_email_changed: { label: "Primary Email Changed", group: "auth", tone: "amber" },
  wallet_clear: { label: "Wallet Cleared", group: "destructive", tone: "rose" },
  wallet_deduct: { label: "Wallet Deducted", group: "destructive", tone: "amber" },
  deletion_report: { label: "Record Deleted", group: "destructive", tone: "rose" },
  security_alert: { label: "Security Alert", group: "destructive", tone: "rose" },
  dark_store_manual_override: { label: "Dark Store Override", group: "staff", tone: "blue" },
  dark_store_bag_swapped: { label: "Swapped Bag", group: "staff", tone: "blue" },
  dark_store_bag_split_added: { label: "Added Split Bag", group: "staff", tone: "emerald" },
  dark_store_queue_policy: { label: "Queue / Quiet Policy", group: "staff", tone: "amber" },
};

const labelCls = "mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]";

function fmtDateTime(val) {
  if (!val) return "Never";
  const d = typeof val === "number" ? new Date(val) : new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function genStrongPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#!";
  let out = "Andes";
  for (let i = 0; i < 7; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function summarizeAuditEntry(e) {
  if (e.details) return e.details;
  if (e.action === "security_alert") {
    const target = e.by || e.targetEmail || e.email || "";
    return e.details || (target ? `Security alert: 4-digit PIN attempted on manager/store account (${target})` : "Security alert");
  }
  if (e.action === "create_staff") {
    return `Created ${e.targetName || e.targetEmail} (${e.targetEmail}) as ${e.role || "staff"}${e.adminPermissions ? " + Admin permissions" : ""}${e.portals?.length ? ` · Portals: ${e.portals.join(", ")}` : ""}`;
  }
  if (e.action === "password_reset") {
    return `Reset password & signed out all sessions for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "password_changed_self") {
    return `${e.targetName || e.targetEmail || e.by || e.targetUid} changed their password & signed out all sessions`;
  }
  if (e.action === "password_change_blocked") {
    const why = e.blockReason === "admin_daily_limit"
      ? "daily 2-admin limit reached"
      : "24h post-password-change cooldown active";
    return `Blocked password change for ${e.targetName || e.targetEmail || e.targetUid || "account"} (${why})`;
  }
  if (e.action === "disable_staff") {
    return `Disabled login for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "enable_staff") {
    return `Re-enabled login for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "primary_email_changed") {
    const ch = e.changes || {};
    const prev = ch.previousEmail || e.previousEmail || "previous email";
    const next = ch.newEmail || e.targetEmail || "new email";
    return `Changed primary login email for ${e.targetName || e.targetUid}: ${prev} → ${next}${ch.keptOldEmailAsAlias ? " (kept previous email as alias)" : ""} & signed out all sessions`;
  }
  if (e.action === "update_staff") {
    const parts = [];
    if (e.previousRole && e.role && e.previousRole !== e.role) parts.push(`Role: ${e.previousRole} → ${e.role}`);
    else if (e.role) parts.push(`Role: ${e.role}`);
    if (e.adminPermissions === true) parts.push("Granted Admin permissions");
    if (e.adminPermissions === false) parts.push("Removed Admin permissions");
    if (e.portals?.length) parts.push(`Portals: ${e.portals.join(", ")}`);
    const ch = e.changes || {};
    if (Array.isArray(ch.emailAliasesAdded) && ch.emailAliasesAdded.length) {
      parts.push(`Added aliases: ${ch.emailAliasesAdded.join(", ")}`);
    }
    if (Array.isArray(ch.emailAliasesRemoved) && ch.emailAliasesRemoved.length) {
      parts.push(`Removed aliases: ${ch.emailAliasesRemoved.join(", ")}`);
    }
    return `Updated ${e.targetName || e.targetEmail || e.targetUid}${parts.length ? ` (${parts.join(" · ")})` : ""}`;
  }
  return formatActivityAction(e.action);
}

export default function AdminStaffAccounts() {
  const { client, logout, isDeveloper, hasAdminPermissions, permissions } = useHostelAuth();
  const { stores } = useStore();
  const navigate = useNavigate();

  const canManageStaff = Boolean(permissions?.canManageStaff || hasAdminPermissions);
  const canChangePrimaryEmail = isDeveloperWithAdminAccess(client);
  const canMonitorPasswordGuard = isDeveloperWithAdminAccess(client);
  const canExportAudit = Boolean(permissions?.canExportData);

  const canViewAuditTab =
    canManageStaff && (client?.role === "admin" || client?.role === "developer");
  const assignableRoles = useMemo(
    () => (hasAdminPermissions ? ROLES : ROLES.filter((r) => DEV_ALLOWED_ROLES.has(r.value))),
    [hasAdminPermissions],
  );

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeTab, setActiveTab] = useUrlState("tab", "directory"); // directory | clients | investors | audit

  const [staff, setStaff] = useState([]);
  const [myPasswordGuard, setMyPasswordGuard] = useState(null);
  const [passwordGuardMonitor, setPasswordGuardMonitor] = useState(null);
  const [guardNowMs, setGuardNowMs] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [toast, setToast] = useState(null);

  // Audit Log state
  const [auditEntries, setAuditEntries] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditSearch, setAuditSearch] = useState("");
  const [auditGroup, setAuditGroup] = useState("all"); // all | auth | staff | developer | destructive
  const [auditPortal, setAuditPortal] = useState("all");

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [cName, setCName] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cAliases, setCAliases] = useState([]);
  const [cAliasInput, setCAliasInput] = useState("");
  const [cAliasErr, setCAliasErr] = useState("");
  const [cPassword, setCPassword] = useState("");
  const [cShowPw, setCShowPw] = useState(true);
  const [cRole, setCRole] = useState("developer");
  const [cAdminPerm, setCAdminPerm] = useState(false);
  const [cPortals, setCPortals] = useState(["b2b", "manager", "store_app"]);
  const [cAllowedTabs, setCAllowedTabs] = useState(() => defaultTabsForRole("developer"));
  const [cPerms, setCPerms] = useState(() => defaultPermissionsForRole("developer"));
  const [cStoreId, setCStoreId] = useState("kothrud-dark-store");
  const [cBusy, setCBusy] = useState(false);
  const [cErr, setCErr] = useState("");

  // Edit / Password modal
  const [editing, setEditing] = useState(null);
  const [eName, setEName] = useState("");
  const [ePrimaryEmail, setEPrimaryEmail] = useState("");
  const [eKeepOldAsAlias, setEKeepOldAsAlias] = useState(true);
  const [eAliases, setEAliases] = useState([]);
  const [eAliasInput, setEAliasInput] = useState("");
  const [eAliasErr, setEAliasErr] = useState("");
  const [eRole, setERole] = useState("manager");
  const [eAdminPerm, setEAdminPerm] = useState(false);
  const [ePortals, setEPortals] = useState(["manager"]);
  const [eAllowedTabs, setEAllowedTabs] = useState(() => defaultTabsForRole("manager"));
  const [ePerms, setEPerms] = useState(() => defaultPermissionsForRole("manager"));
  const [eStoreId, setEStoreId] = useState("kothrud-dark-store");
  const [eNewPw, setENewPw] = useState("");
  const [eBusy, setEBusy] = useState(false);
  const [eErr, setEErr] = useState("");
  const [confirmPwResetOpen, setConfirmPwResetOpen] = useState(false);
  const [confirmEmailChangeOpen, setConfirmEmailChangeOpen] = useState(false);
  const [confirmToggleStaff, setConfirmToggleStaff] = useState(null);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const loadStaff = useCallback(async (force = false) => {
    setLoading(true);
    setError("");
    try {
      const res = await getOrFetchCached(
        ADMIN_CACHE_KEYS.STAFF_LIST,
        () => call("adminListStaff", {}),
        { ttlMs: 3 * 60 * 1000, force }
      );
      setStaff(res.staff || []);
      setMyPasswordGuard(res.myPasswordGuard || null);
      setPasswordGuardMonitor(res.passwordGuardMonitor || null);
      setGuardNowMs(Date.now());
    } catch (err) {
      setError(err?.message || "Could not load staff accounts.");
    }
    setLoading(false);
  }, []);

  const loadAudit = useCallback(async (force = false) => {
    if (!canViewAuditTab) return;
    setAuditLoading(true);
    try {
      const [cfRes, actRes] = await Promise.all([
        getOrFetchCached(
          ADMIN_CACHE_KEYS.STAFF_AUDIT,
          () => call("adminListStaffAudit", {}),
          { ttlMs: 60 * 1000, force }
        ).catch(() => ({ entries: [] })),
        fetchStaffActivityLog({ force }),
      ]);
      const rawMerged = [
        ...(actRes || []).map((e) => ({ ...e, _source: "activity" })),
        ...(cfRes.entries || []).map((e) => ({ ...e, _source: "staff_audit" })),
      ].sort((a, b) => (Number(b.atMs) || 0) - (Number(a.atMs) || 0));

      const seenAlerts = [];
      const merged = rawMerged.filter((e) => {
        if (e.action !== "security_alert") return true;
        const actor = String(e.by || e.byName || e.targetEmail || e.email || "").toLowerCase();
        const t = Number(e.atMs) || 0;
        const isDup = seenAlerts.some((s) => Math.abs(s.t - t) <= 10000 && (!actor || !s.actor || s.actor === actor));
        if (isDup) return false;
        seenAlerts.push({ t, actor });
        return true;
      });
      setAuditEntries(merged);
    } catch (err) {
      showToast("error", err?.message || "Could not load activity log.");
    }
    setAuditLoading(false);
  }, [canViewAuditTab, showToast]);

  useEffect(() => {
    loadStaff();
  }, [loadStaff]);

  useEffect(() => {
    if (activeTab === "audit" && auditEntries.length === 0) {
      loadAudit(false);
    }
  }, [activeTab, auditEntries.length, loadAudit]);

  const onSidebar = (key) => {
    if (key === "staff") return;
    navigate("/admin", { state: { initialTab: key } });
  };

  const isClientAccount = (s) => String(s?.role || "").toLowerCase() === "client";
  const isInvestorAccount = (s) => {
    const r = String(s?.role || "").toLowerCase();
    return r === "admin_viewer" || r === "investor";
  };

  const tabBuckets = useMemo(() => {
    const staffOnly = [];
    const b2bClients = [];
    const investors = [];
    for (const s of staff) {
      if (isClientAccount(s)) b2bClients.push(s);
      else if (isInvestorAccount(s)) investors.push(s);
      else staffOnly.push(s);
    }
    return { staffOnly, b2bClients, investors };
  }, [staff]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    const base =
      activeTab === "clients"
        ? tabBuckets.b2bClients
        : activeTab === "investors"
          ? tabBuckets.investors
          : tabBuckets.staffOnly;
    return base.filter((s) => {
      if (roleFilter !== "all" && s.role !== roleFilter) return false;
      if (!q) return true;
      return [s.name, s.email, ...(s.emailAliases || []), s.role, s.uid, s.storeId, ...(s.portals || [])].join(" ").toLowerCase().includes(q);
    });
  }, [tabBuckets, activeTab, search, roleFilter]);

  const filteredAudit = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditEntries.filter((e) => {
      const meta = ACTION_META[e.action] || { group: "staff" };
      if (auditGroup === "developer") {
        if (e.byRole !== "developer" && e.role !== "developer") return false;
      } else if (auditGroup !== "all" && meta.group !== auditGroup) {
        return false;
      }
      if (auditPortal !== "all" && (e.portal || "b2b") !== auditPortal) return false;
      if (!q) return true;
      const hay = [
        e.action,
        e.by,
        e.byName,
        e.byRole,
        e.targetEmail,
        e.targetName,
        e.role,
        e.device,
        summarizeAuditEntry(e),
      ].join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [auditEntries, auditSearch, auditGroup, auditPortal]);

  const stats = useMemo(() => {
    const active = staff.filter((s) => !s.disabled).length;
    const devCount = staff.filter((s) => s.role === "developer").length;
    const managerCount = staff.filter((s) => (s.portals || []).includes("manager") || s.role === "manager" || s.role === "admin" || s.role === "developer").length;
    return { total: staff.length, active, disabled: staff.length - active, devCount, managerCount };
  }, [staff]);

  const guardedStaffRows = useMemo(() => {
    if (!canMonitorPasswordGuard) return [];
    return staff
      .filter((s) => s.passwordGuard && (s.passwordGuard.cooldownActive || s.passwordGuard.adminResetsUsed24h > 0))
      .sort((a, b) => {
        const aScore = (a.passwordGuard.cooldownActive ? 10 : 0) + (a.passwordGuard.limitReached ? 5 : 0) + a.passwordGuard.adminResetsUsed24h;
        const bScore = (b.passwordGuard.cooldownActive ? 10 : 0) + (b.passwordGuard.limitReached ? 5 : 0) + b.passwordGuard.adminResetsUsed24h;
        return bScore - aScore || String(a.name || a.email).localeCompare(String(b.name || b.email));
      });
  }, [canMonitorPasswordGuard, staff]);

  const editingGuardState = useMemo(() => {
    if (!editing || editing.uid === client?.uid) {
      return { blocked: false, reason: "", message: "", resetsUsed: 0, targetIsAdmin: false, isSelf: true, isExempt: Boolean(canMonitorPasswordGuard) };
    }
    const targetIsAdmin = editing.role === "admin" || Boolean(editing.adminPermissions) || eRole === "admin" || Boolean(eAdminPerm);
    if (canMonitorPasswordGuard || myPasswordGuard?.isExempt) {
      return { blocked: false, reason: "", message: "", resetsUsed: myPasswordGuard?.adminResetsUsed24h || 0, targetIsAdmin, isSelf: false, isExempt: true };
    }
    const cdUntil = Number(myPasswordGuard?.cooldownUntilMs || 0);
    if (myPasswordGuard?.cooldownActive && cdUntil > guardNowMs) {
      return {
        blocked: true,
        reason: "post_password_change_cooldown",
        message: `Security cooldown active: your password was changed in the last 24 hours. You cannot change other accounts' passwords until ${fmtDateTime(cdUntil)} IST.`,
        resetsUsed: myPasswordGuard?.adminResetsUsed24h || 0,
        targetIsAdmin,
        isSelf: false,
        isExempt: false,
      };
    }
    const recentTargets = Array.isArray(myPasswordGuard?.recentAdminTargets) ? myPasswordGuard.recentAdminTargets : [];
    const alreadyResetThisTarget = recentTargets.some((t) => t.targetUid === editing.uid);
    const nextSlot = Number(myPasswordGuard?.nextSlotAtMs || 0);
    if (targetIsAdmin && !alreadyResetThisTarget && myPasswordGuard?.limitReached && nextSlot > guardNowMs) {
      return {
        blocked: true,
        reason: "admin_daily_limit",
        message: `Daily limit reached: you already changed passwords for 2 other admin accounts in the last 24 hours. Next slot unlocks at ${fmtDateTime(nextSlot)} IST.`,
        resetsUsed: myPasswordGuard?.adminResetsUsed24h || 2,
        targetIsAdmin,
        isSelf: false,
        isExempt: false,
      };
    }
    return {
      blocked: false,
      reason: "",
      message: "",
      resetsUsed: myPasswordGuard?.adminResetsUsed24h || 0,
      targetIsAdmin,
      isSelf: false,
      isExempt: false,
    };
  }, [editing, client?.uid, eRole, eAdminPerm, canMonitorPasswordGuard, myPasswordGuard, guardNowMs]);

  const togglePortal = (list, setList, p) => {
    setList((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  };

  const toggleTab = (list, setList, tabKey) => {
    setList((cur) => (cur.includes(tabKey) ? cur.filter((x) => x !== tabKey) : [...cur, tabKey]));
  };

  const handleRolePreset = (nextRole, setRoleFn, setPortalsFn, setAdminPermFn, setTabsFn, setPermsFn) => {
    setRoleFn(nextRole);
    if (nextRole === "admin" || nextRole === "developer" || nextRole === "ops") setPortalsFn(["b2b", "manager", "store_app"]);
    else if (nextRole === "manager") setPortalsFn(["manager", "store_app"]);
    else setPortalsFn(["b2b"]);
    if (nextRole !== "developer") setAdminPermFn(nextRole === "admin");
    if (setTabsFn) setTabsFn(defaultTabsForRole(nextRole));
    if (setPermsFn) setPermsFn(defaultPermissionsForRole(nextRole));
  };

  const addAliasesFromInput = (rawText, currentList, setList, setInput, setErrFn, primaryEmail) => {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) return currentList;
    try {
      const merged = normalizeEmailAliasList([...currentList, trimmed], primaryEmail, MAX_STAFF_EMAIL_ALIASES);
      setList(merged);
      setInput("");
      setErrFn("");
      return merged;
    } catch (err) {
      setErrFn(err?.message || "Invalid email alias.");
      return null;
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setCErr("");
    setCAliasErr("");
    if (!cName.trim() || !cEmail.trim() || cPassword.length < 6) {
      setCErr("Enter name, valid email, and password (at least 6 characters).");
      return;
    }
    if (!cPortals.length) {
      setCErr("Select at least one portal (Admin Portal, Manager Dashboard, or Store App).");
      return;
    }
    const finalAliases = addAliasesFromInput(cAliasInput, cAliases, setCAliases, setCAliasInput, setCAliasErr, cEmail);
    if (finalAliases === null) return;
    setCBusy(true);
    try {
      const selectedStore = stores.find((st) => st.id === cStoreId) || stores[0];
      await call("adminCreateStaff", {
        name: cName.trim(),
        email: cEmail.trim().toLowerCase(),
        emailAliases: finalAliases,
        password: cPassword,
        role: cRole,
        adminPermissions: cRole === "developer" ? cAdminPerm : cRole === "admin",
        portals: cPortals,
        allowedTabs: cRole === "client" ? [] : cAllowedTabs,
        permissions: cPerms,
        storeId: selectedStore?.id || cStoreId || "kothrud-dark-store",
        storeType: selectedStore?.type || "dark_store",
      });
      showToast("success", `Created ${cRole} account for ${cName.trim()} (${cEmail.trim().toLowerCase()}).`);
      setCreateOpen(false);
      setCName("");
      setCEmail("");
      setCAliases([]);
      setCAliasInput("");
      setCAliasErr("");
      setCPassword("");
      setCAdminPerm(false);
      invalidateCache(ADMIN_CACHE_KEYS.STAFF_LIST);
      loadStaff(true);
      if (activeTab === "audit") loadAudit(true);
    } catch (err) {
      setCErr(err?.message || "Could not create staff account.");
    }
    setCBusy(false);
  };

  const openEdit = (s) => {
    setEditing(s);
    setEName(s.name || "");
    setEPrimaryEmail(String(s.email || "").trim().toLowerCase());
    setEKeepOldAsAlias(true);
    setEAliases(Array.isArray(s.emailAliases) ? s.emailAliases : []);
    setEAliasInput("");
    setEAliasErr("");
    const r = s.role || "client";
    setERole(r);
    setEAdminPerm(Boolean(s.adminPermissions));
    const defaultPortals = r === "manager" ? ["manager", "store_app"] : (r === "admin" || r === "developer" || r === "ops") ? ["b2b", "manager", "store_app"] : ["b2b"];
    setEPortals(Array.isArray(s.portals) && s.portals.length ? s.portals : defaultPortals);
    setEAllowedTabs(Array.isArray(s.allowedTabs) && s.allowedTabs.length ? s.allowedTabs : defaultTabsForRole(r));
    setEPerms(normalizePermissionsObject(r, s.permissions, Boolean(s.adminPermissions)));
    setEStoreId(s.storeId || "kothrud-dark-store");
    setENewPw("");
    setEErr("");
    setConfirmPwResetOpen(false);
    setConfirmEmailChangeOpen(false);
  };

  const executeUpdate = async () => {
    if (!editing) return;
    setEErr("");
    setEAliasErr("");
    const normalizedCurrentPrimary = String(editing.email || "").trim().toLowerCase();
    const normalizedRequestedPrimary = String(ePrimaryEmail || "").trim().toLowerCase();
    const emailChanged = canChangePrimaryEmail && Boolean(normalizedRequestedPrimary) && normalizedRequestedPrimary !== normalizedCurrentPrimary;
    const targetPrimaryForAliasCheck = emailChanged ? normalizedRequestedPrimary : normalizedCurrentPrimary;
    const finalAliases = addAliasesFromInput(eAliasInput, eAliases, setEAliases, setEAliasInput, setEAliasErr, targetPrimaryForAliasCheck);
    if (finalAliases === null) return;
    setEBusy(true);
    try {
      const selectedStore = stores.find((st) => st.id === eStoreId) || stores[0];
      const payload = {
        uid: editing.uid,
        name: eName.trim(),
        emailAliases: finalAliases,
        role: eRole,
        adminPermissions: eRole === "developer" ? eAdminPerm : eRole === "admin",
        portals: ePortals,
        allowedTabs: eRole === "client" ? [] : eAllowedTabs,
        permissions: ePerms,
        storeId: selectedStore?.id || eStoreId || "kothrud-dark-store",
        storeType: selectedStore?.type || "dark_store",
        ...(eNewPw ? { newPassword: eNewPw } : {}),
        ...(emailChanged ? { newEmail: normalizedRequestedPrimary, keepOldEmailAsAlias: eKeepOldAsAlias } : {}),
      };
      await call("adminUpdateStaff", payload);
      if ((eNewPw || emailChanged) && editing.uid === client?.uid) {
        setEditing(null);
        setConfirmPwResetOpen(false);
        setConfirmEmailChangeOpen(false);
        await logout();
        return;
      }
      const notes = [];
      if (emailChanged) notes.push(`primary email changed to ${normalizedRequestedPrimary}${eKeepOldAsAlias ? " (previous kept as alias)" : ""}`);
      if (eNewPw) notes.push("password reset");
      if (emailChanged || eNewPw) notes.push("all active sessions signed out");
      showToast(
        "success",
        `Updated ${eName.trim() || editing.email}${notes.length ? ` — ${notes.join(", ")}` : ""}.`,
      );
      setEditing(null);
      setConfirmEmailChangeOpen(false);
      invalidateCache(ADMIN_CACHE_KEYS.STAFF_LIST);
      loadStaff(true);
      if (activeTab === "audit") loadAudit(true);
    } catch (err) {
      setEErr(err?.message || "Could not update account.");
      if (confirmPwResetOpen || confirmEmailChangeOpen) throw err;
    } finally {
      setEBusy(false);
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editing) return;
    setEErr("");
    if (eRole !== "client" && (!ePortals || ePortals.length === 0)) {
      setEErr("Select at least one portal (Admin Portal, Manager Dashboard, or Store App).");
      return;
    }
    if (eNewPw && eNewPw.length < 6) {
      setEErr("New password must be at least 6 characters.");
      return;
    }
    if (eNewPw && editingGuardState.blocked) {
      setEErr(editingGuardState.message || "Blocked by 24-hour password security guard.");
      return;
    }
    const normalizedCurrentPrimary = String(editing.email || "").trim().toLowerCase();
    const normalizedRequestedPrimary = String(ePrimaryEmail || "").trim().toLowerCase();
    const emailChanged = canChangePrimaryEmail && Boolean(normalizedRequestedPrimary) && normalizedRequestedPrimary !== normalizedCurrentPrimary;
    if (emailChanged) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedRequestedPrimary)) {
        setEErr("Enter a valid primary login email address.");
        return;
      }
      setConfirmEmailChangeOpen(true);
      return;
    }
    if (eNewPw) {
      setConfirmPwResetOpen(true);
      return;
    }
    await executeUpdate();
  };

  const handleToggleDisable = (s) => {
    setConfirmToggleStaff(s);
  };

  const executeToggleDisable = async () => {
    if (!confirmToggleStaff) return;
    const s = confirmToggleStaff;
    const nextDisabled = !s.disabled;
    await call("adminUpdateStaff", { uid: s.uid, disabled: nextDisabled });
    showToast("success", `${nextDisabled ? "Disabled" : "Enabled"} ${s.name || s.email}.`);
    invalidateCache(ADMIN_CACHE_KEYS.STAFF_LIST);
    loadStaff(true);
    if (activeTab === "audit") loadAudit(true);
  };

  const exportAudit = async (format) => {
    const headers = ["Date & Time (IST)", "Event", "Actor", "Actor Role", "Portal", "Device", "Details"];
    const rows = filteredAudit.map((e) => [
      fmtDateTime(e.atMs),
      ACTION_META[e.action]?.label || e.action,
      e.by || e.byName || "",
      e.byRole || "",
      e.portal === "manager" ? "Manager Dashboard" : e.portal === "store_app" ? "Store App" : "Admin Portal",
      e.device || "",
      summarizeAuditEntry(e),
    ]);
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "csv") {
      downloadCsvFile(`andes_staff_activity_log_${stamp}.csv`, [headers, ...rows]);
    } else {
      await downloadExcelFile(`andes_staff_activity_log_${stamp}.xlsx`, [{ name: "Staff Activity Log", rows: [headers, ...rows] }]);
    }
    showToast("success", `Exported ${rows.length} audit entries as ${format.toUpperCase()}.`);
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      {toast && (
        <div
          className="fixed bottom-6 right-6 z-[60] flex items-center gap-3 rounded-xl border px-4 py-3 text-[13px] font-semibold"
          style={{
            backgroundColor: toast.type === "error" ? "var(--sem-rose-bg)" : "var(--bg-surface)",
            borderColor: toast.type === "error" ? "var(--sem-rose-bd)" : "var(--border-hairline)",
            color: toast.type === "error" ? "var(--sem-rose-fg)" : "var(--text-primary)",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          <FiCheckCircle
            size={16}
            style={{ color: toast.type === "error" ? "var(--sem-rose-fg)" : "var(--sem-emerald-fg)" }}
          />
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="ml-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <FiX size={15} />
          </button>
        </div>
      )}

      <AdminSidebar
        activeTab="staff"
        setActiveTab={onSidebar}
        issuesCount={0}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Staff Accounts"
          subtitle={
            <span>
              Manage Admin, Developer, Manager, Operations &amp; Client dashboard logins with fine-tuned permissions. Separate from{" "}
              <button type="button" onClick={() => navigate("/admin/dark-store")} className="font-semibold text-[var(--accent-ink)] hover:underline">
                Dark Store Workers
              </button>
              {" · "}
              <button type="button" onClick={() => navigate("/admin/riders")} className="font-semibold text-[var(--accent-ink)] hover:underline">
                Delivery Riders
              </button>
              {" · "}
              <button type="button" onClick={() => navigate("/admin/staffs")} className="font-semibold text-[var(--accent-ink)] hover:underline">
                Staff
              </button>
              {" · "}
              <button type="button" onClick={() => navigate("/admin/salaries")} className="font-semibold text-[var(--accent-ink)] hover:underline">
                Salaries
              </button>
            </span>
          }
          hideStoreSwitcher
          onMenuClick={() => setMobileOpen(true)}
          actions={
            canManageStaff ? (
              <button
                type="button"
                onClick={() => {
                  setCPassword(genStrongPassword());
                  const initRole = hasAdminPermissions ? "developer" : "manager";
                  setCRole(initRole);
                  setCPortals(hasAdminPermissions ? ["b2b", "manager", "store_app"] : ["manager", "store_app"]);
                  setCAllowedTabs(defaultTabsForRole(initRole));
                  setCPerms(defaultPermissionsForRole(initRole));
                  setCAdminPerm(false);
                  setCAliases([]);
                  setCAliasInput("");
                  setCAliasErr("");
                  setCErr("");
                  setCreateOpen(true);
                }}
                className="console-btn-primary h-8 whitespace-nowrap px-3 text-[12px]"
              >
                <FiPlus size={13.5} />
                <span className="hidden sm:inline">Add Staff Account</span>
              </button>
            ) : null
          }
        />

        {/* Hairline KPI Band */}
        <section className="console-band console-hero-aura hairline-t">
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] lg:grid-cols-4 lg:divide-y-0">
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Total Accounts</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={stats.total} loading={loading && staff.length === 0} skeletonWidth="3ch" />
              </p>
            </div>
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--sem-emerald-fg)" }}>Active Logins</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={stats.active} loading={loading && staff.length === 0} skeletonWidth="3ch" />
              </p>
            </div>
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--sem-violet-fg)" }}>Developers</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={stats.devCount} loading={loading && staff.length === 0} skeletonWidth="3ch" />
              </p>
            </div>
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-ink)]">Manager Portal Access</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={stats.managerCount} loading={loading && staff.length === 0} skeletonWidth="3ch" />
              </p>
            </div>
          </div>
        </section>

        {/* Sub-nav Hairline Sliding Tabs */}
        <section className="console-band flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 lg:px-6">
          <SlidingTabs
            tabs={[
              { id: "directory", label: "Staff", count: tabBuckets.staffOnly.length },
              { id: "clients", label: "B2B Clients", count: tabBuckets.b2bClients.length },
              { id: "investors", label: "Investors", count: tabBuckets.investors.length },
              ...(canViewAuditTab ? [{ id: "audit", label: "Audit Log" }] : []),
            ]}
            activeId={activeTab}
            onChange={setActiveTab}
            layoutId="staff-accounts-tabs"
          />

          <button
            type="button"
            disabled={activeTab === "audit" ? auditLoading : loading}
            onClick={() => (activeTab === "audit" ? loadAudit(true) : loadStaff(true))}
            className="console-btn-secondary h-8 px-2.5 text-[12px]"
          >
            <FiRefreshCw className={(activeTab === "audit" ? auditLoading : loading) ? "animate-spin" : ""} size={12.5} />
            Refresh
          </button>
        </section>

        <div className="flex-1 space-y-4 px-4 py-4 lg:px-6 lg:py-5">
          {error && (
            <div
              className="rounded-xl border px-4 py-3 text-[12.5px] font-medium"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              {error}
            </div>
          )}

          {activeTab !== "audit" ? (
            <>
              {isDeveloper && !hasAdminPermissions && (
                <div
                  className="flex items-center gap-2.5 rounded-xl border px-4 py-2.5 text-[12px]"
                  style={{
                    backgroundColor: "var(--sem-violet-bg)",
                    borderColor: "var(--sem-violet-bd)",
                    color: "var(--sem-violet-fg)",
                  }}
                >
                  <FiCode size={14} className="shrink-0" />
                  <span>
                    Signed in as <b>Developer</b>. You can create and manage <b>Developer</b> and lower roles (Manager, Ops, Finance, Viewer, Client). Admin accounts are locked to Admins, and all actions are recorded in the Audit Log.
                  </span>
                </div>
              )}

              {canMonitorPasswordGuard && passwordGuardMonitor && (
                <div className="console-card overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-lg border"
                        style={{
                          backgroundColor: "var(--sem-violet-bg)",
                          borderColor: "var(--sem-violet-bd)",
                          color: "var(--sem-violet-fg)",
                        }}
                      >
                        <FiShield size={15} />
                      </span>
                      <div>
                        <h3 className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                          Password Security Guard
                        </h3>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Dev + Admin monitor · Non-dev admins capped at 2 other admin resets / 24h · 24h cooldown after password change
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate("/admin/activity-log?cat=security")}
                      className="console-btn-secondary h-7 px-2.5 text-[11.5px]"
                    >
                      Security Logs &rarr;
                    </button>
                  </div>

                  <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] lg:grid-cols-4 lg:divide-y-0">
                    <div className="px-4 py-3">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Active 24h Cooldowns</p>
                      <p className="tabular mt-1 text-[20px] font-semibold" style={{ color: passwordGuardMonitor.activeCooldownsCount > 0 ? "var(--sem-rose-fg)" : "var(--text-primary)" }}>
                        {passwordGuardMonitor.activeCooldownsCount}
                      </p>
                    </div>
                    <div className="px-4 py-3">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">At 2/2 Admin Limit</p>
                      <p className="tabular mt-1 text-[20px] font-semibold" style={{ color: passwordGuardMonitor.limitReachedCount > 0 ? "var(--sem-amber-fg)" : "var(--text-primary)" }}>
                        {passwordGuardMonitor.limitReachedCount}
                      </p>
                    </div>
                    <div className="px-4 py-3">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Password Resets (24h)</p>
                      <p className="tabular mt-1 text-[20px] font-semibold text-[var(--text-primary)]">
                        {passwordGuardMonitor.resetsLast24hCount}
                      </p>
                    </div>
                    <div className="px-4 py-3">
                      <p className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Blocked Attempts (24h)</p>
                      <p className="tabular mt-1 text-[20px] font-semibold" style={{ color: passwordGuardMonitor.blockedLast24hCount > 0 ? "var(--sem-rose-fg)" : "var(--text-primary)" }}>
                        {passwordGuardMonitor.blockedLast24hCount}
                      </p>
                    </div>
                  </div>

                  {guardedStaffRows.length > 0 && (
                    <div className="console-table-wrap border-b border-[var(--border-hairline)]">
                      <table className="console-table">
                        <thead>
                          <tr>
                            <th>Account</th>
                            <th>Guard Status</th>
                            <th>Admin Resets (24h)</th>
                            <th>Unlock Time (IST)</th>
                            <th>Targets Changed (24h)</th>
                          </tr>
                        </thead>
                        <tbody>
                          {guardedStaffRows.map((gs) => {
                            const g = gs.passwordGuard;
                            const targets = (g.recentAdminTargets || []).map((t) => t.targetEmail || t.targetName || t.targetUid).join(", ");
                            return (
                              <tr key={`guard-${gs.uid}`}>
                                <td>
                                  <div className="font-semibold text-[var(--text-primary)]">{gs.name || gs.email}</div>
                                  <div className="text-[11px] text-[var(--text-muted)]">{gs.email} · {gs.role}</div>
                                </td>
                                <td>
                                  <div className="flex flex-wrap gap-1">
                                    {g.cooldownActive && <StatusPill tone="rose" label="24h Cooldown" size="xs" />}
                                    {g.limitReached && <StatusPill tone="amber" label="2/2 Limit Hit" size="xs" />}
                                    {!g.cooldownActive && !g.limitReached && <StatusPill tone="blue" label="Active Tracking" size="xs" />}
                                  </div>
                                </td>
                                <td className="tabular font-semibold text-[var(--text-primary)]">
                                  {g.adminResetsUsed24h} / {g.adminResetsLimit}
                                </td>
                                <td className="tabular whitespace-nowrap text-[11.5px] text-[var(--text-muted)]">
                                  {g.cooldownActive && g.cooldownUntilMs
                                    ? fmtDateTime(g.cooldownUntilMs)
                                    : g.nextSlotAtMs
                                      ? fmtDateTime(g.nextSlotAtMs)
                                      : "—"}
                                </td>
                                <td className="max-w-[260px] truncate text-[11.5px] text-[var(--text-secondary)]" title={targets}>
                                  {targets || "—"}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="px-4 py-3">
                    <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Recent Password Guard Events
                    </p>
                    {(passwordGuardMonitor.recentEvents || []).length === 0 ? (
                      <p className="text-[12px] text-[var(--text-muted)]">No password changes or blocked attempts recorded yet.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {passwordGuardMonitor.recentEvents.slice(0, 6).map((ev) => {
                          const meta = ACTION_META[ev.action] || { label: ev.action, tone: "slate" };
                          return (
                            <div
                              key={`pgev-${ev.id}`}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2 text-[11.5px]"
                            >
                              <div className="flex min-w-0 flex-wrap items-center gap-2">
                                <StatusPill tone={meta.tone} label={meta.label} size="xs" />
                                <span className="font-semibold text-[var(--text-primary)]">{ev.by || "—"}</span>
                                <span className="truncate text-[var(--text-secondary)]">{summarizeAuditEntry(ev)}</span>
                              </div>
                              <span className="tabular shrink-0 text-[10.5px] text-[var(--text-muted)]">{fmtDateTime(ev.atMs)}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
                  <FiSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={13.5} />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name, email, role, or UID…"
                    className="console-input py-1.5 pl-8 text-[12.5px]"
                  />
                </div>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="console-input w-auto py-1.5 px-2.5 text-[12px]"
                >
                  <option value="all">All roles</option>
                  {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
              </div>

              {/* Staff Table */}
              {loading && staff.length === 0 ? (
                <ConsoleSkeleton variant="table" rows={6} />
              ) : (
                <div className="console-card overflow-hidden">
                  <div className="console-table-wrap">
                    <table className="console-table">
                      <thead>
                        <tr>
                          <th>Staff Member</th>
                          <th>Role</th>
                          <th>Portals &amp; Scope</th>
                          <th>Status</th>
                          <th>Last Sign-In</th>
                          <th className="text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredStaff.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-12 text-center text-[var(--text-muted)]">
                              No matching staff accounts.
                            </td>
                          </tr>
                        ) : filteredStaff.map((s) => {
                          const rm = roleMeta(s.role);
                          const lockedForMe =
                            !canManageStaff ||
                            (!hasAdminPermissions &&
                              (s.role === "admin" || (s.role === "developer" && Boolean(s.adminPermissions))));
                          return (
                            <tr key={s.uid} className={s.disabled ? "opacity-55" : ""}>
                              <td>
                                <div className="font-semibold text-[var(--text-primary)]">{s.name || "Unnamed"}</div>
                                <div className="text-[11.5px] text-[var(--text-muted)]">{s.email}</div>
                                {Array.isArray(s.emailAliases) && s.emailAliases.length > 0 && (
                                  <div className="mt-1 flex flex-wrap gap-1">
                                    {s.emailAliases.map((alias) => (
                                      <span
                                        key={alias}
                                        className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]"
                                        title={`Secondary login alias for ${s.email}`}
                                      >
                                        alias: {alias}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </td>
                              <td>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <StatusPill tone={rm.tone} label={rm.value} size="xs" />
                                  {s.role === "developer" && s.adminPermissions && (
                                    <StatusPill tone="emerald" label="+ Admin" size="xs" />
                                  )}
                                  {canMonitorPasswordGuard && s.passwordGuard?.cooldownActive && (
                                    <StatusPill tone="rose" label="24h Cooldown" size="xs" />
                                  )}
                                  {canMonitorPasswordGuard && s.passwordGuard?.adminResetsUsed24h > 0 && (
                                    <StatusPill
                                      tone={s.passwordGuard.limitReached ? "rose" : "amber"}
                                      label={`${s.passwordGuard.adminResetsUsed24h}/${s.passwordGuard.adminResetsLimit} admin resets`}
                                      size="xs"
                                    />
                                  )}
                                </div>
                              </td>
                              <td>
                                <div className="flex flex-wrap gap-1">
                                  {(s.portals || []).includes("b2b") && <StatusPill tone="emerald" label="Admin Portal" size="xs" />}
                                  {(s.portals || []).includes("manager") && <StatusPill tone="blue" label="Manager" size="xs" />}
                                  {(s.portals || []).includes("store_app") && <StatusPill tone="amber" label="Store App" size="xs" />}
                                  {s.storeId && (
                                    <StatusPill tone="slate" label={s.storeId} size="xs" />
                                  )}
                                </div>
                                {s.role !== "client" && (() => {
                                  const np = normalizePermissionsObject(s.role, s.permissions, Boolean(s.adminPermissions));
                                  const granted = Object.values(np).filter(Boolean).length;
                                  const total = Object.keys(np).length;
                                  return (
                                    <div className="tabular mt-1 text-[10.5px] font-medium text-[var(--text-muted)]">
                                      {granted}/{total} capabilities
                                      {np.canManageQueuePolicy ? " · Queue Policy" : ""}
                                      {np.canEditFloorLayout ? " · Floor Layout" : ""}
                                    </div>
                                  );
                                })()}
                              </td>
                              <td>
                                {s.disabled ? (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                                    style={{
                                      backgroundColor: "var(--sem-rose-bg)",
                                      borderColor: "var(--sem-rose-bd)",
                                      color: "var(--sem-rose-fg)",
                                    }}
                                  >
                                    <FiUserX size={11} /> Disabled
                                  </span>
                                ) : (
                                  <span
                                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold"
                                    style={{
                                      backgroundColor: "var(--sem-emerald-bg)",
                                      borderColor: "var(--sem-emerald-bd)",
                                      color: "var(--sem-emerald-fg)",
                                    }}
                                  >
                                    <FiUserCheck size={11} /> Active
                                  </span>
                                )}
                              </td>
                              <td className="tabular whitespace-nowrap text-[var(--text-muted)]">
                                {fmtDateTime(s.lastSignInTime)}
                              </td>
                              <td className="whitespace-nowrap text-right">
                                {lockedForMe ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-subtle)]">
                                    <FiLock size={11} /> Admin only
                                  </span>
                                ) : (
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => openEdit(s)}
                                      className="console-btn-secondary h-7 px-2.5 text-[11.5px]"
                                    >
                                      <FiEdit2 size={11.5} /> Edit / Password
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleToggleDisable(s)}
                                      className="rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
                                      style={
                                        s.disabled
                                          ? {
                                              backgroundColor: "var(--sem-emerald-bg)",
                                              borderColor: "var(--sem-emerald-bd)",
                                              color: "var(--sem-emerald-fg)",
                                            }
                                          : {
                                              backgroundColor: "var(--sem-rose-bg)",
                                              borderColor: "var(--sem-rose-bd)",
                                              color: "var(--sem-rose-fg)",
                                            }
                                      }
                                    >
                                      {s.disabled ? "Enable" : "Disable"}
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Audit Log Filter Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-1 flex-wrap items-center gap-2">
                  <div className="relative min-w-[220px] flex-1 sm:max-w-sm">
                    <FiSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={13.5} />
                    <input
                      type="text"
                      value={auditSearch}
                      onChange={(e) => setAuditSearch(e.target.value)}
                      placeholder="Search by staff email, developer, role change, login, or action…"
                      className="console-input py-1.5 pl-8 text-[12.5px]"
                    />
                  </div>
                  <select
                    value={auditGroup}
                    onChange={(e) => setAuditGroup(e.target.value)}
                    className="console-input w-auto py-1.5 px-2.5 text-[12px]"
                  >
                    <option value="all">All events ({auditEntries.length})</option>
                    <option value="auth">Logins &amp; Logouts</option>
                    <option value="staff">Role &amp; Account Changes</option>
                    <option value="developer">Developer Actions</option>
                    <option value="destructive">Deletions &amp; Wallet Actions</option>
                  </select>
                  <select
                    value={auditPortal}
                    onChange={(e) => setAuditPortal(e.target.value)}
                    className="console-input w-auto py-1.5 px-2.5 text-[12px]"
                  >
                    <option value="all">All portals</option>
                    <option value="b2b">Admin Portal</option>
                    <option value="manager">Manager Dashboard</option>
                    <option value="store_app">Store App</option>
                    <option value="rider_app">Rider App</option>
                    <option value="system">System / Functions</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {canExportAudit && (
                    <>
                      <button
                        type="button"
                        disabled={!filteredAudit.length}
                        onClick={() => exportAudit("csv")}
                        className="console-btn-secondary h-8 px-2.5 text-[12px]"
                      >
                        <FiDownload size={12.5} /> CSV
                      </button>
                      <button
                        type="button"
                        disabled={!filteredAudit.length}
                        onClick={() => exportAudit("xlsx")}
                        className="console-btn-secondary h-8 px-2.5 text-[12px]"
                      >
                        <FiDownload size={12.5} /> Excel
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => navigate("/admin/activity-log")}
                    className="console-btn-primary h-8 px-3 text-[12px]"
                  >
                    Open Full Activity Log &rarr;
                  </button>
                </div>
              </div>

              {auditLoading && auditEntries.length === 0 ? (
                <ConsoleSkeleton variant="table" rows={6} />
              ) : (
                <div className="console-card overflow-hidden">
                  <div className="console-table-wrap">
                    <table className="console-table">
                      <thead>
                        <tr>
                          <th>Time (IST)</th>
                          <th>Event</th>
                          <th>Who</th>
                          <th>Portal</th>
                          <th>What Happened</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAudit.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-12 text-center text-[var(--text-muted)]">
                              No activity recorded yet for these filters.
                            </td>
                          </tr>
                        ) : filteredAudit.map((e) => {
                          const meta = ACTION_META[e.action] || { label: formatActivityAction(e.action), tone: "slate" };
                          const portalKey = String(e.portal || "b2b").toLowerCase();
                          const portalTone =
                            portalKey === "manager" || portalKey === "manager_dashboard"
                              ? "blue"
                              : portalKey === "store_app"
                                ? "amber"
                                : portalKey === "rider_app"
                                  ? "slate"
                                  : portalKey === "admin_functions" || portalKey === "system"
                                    ? "violet"
                                    : "emerald";
                          return (
                            <tr key={e.id}>
                              <td className="tabular whitespace-nowrap text-[var(--text-muted)]">
                                <span className="inline-flex items-center gap-1"><FiClock size={11} /> {fmtDateTime(e.atMs)}</span>
                              </td>
                              <td className="whitespace-nowrap">
                                <StatusPill
                                  tone={meta.tone}
                                  label={
                                    <span className="inline-flex items-center gap-1">
                                      {e.action === "login" && <FiLogIn size={10} />}
                                      {e.action === "logout" && <FiLogOut size={10} />}
                                      {meta.label}
                                    </span>
                                  }
                                  size="xs"
                                />
                              </td>
                              <td>
                                <div className="font-semibold text-[var(--text-primary)]">
                                  {e.by || e.byName || e.targetEmail || e.email || "—"}
                                </div>
                                <div className="flex items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]">
                                  {e.byRole && (
                                    <span className="font-semibold uppercase" style={{ color: "var(--sem-violet-fg)" }}>
                                      {e.byRole}
                                    </span>
                                  )}
                                  {e.device && <span>· {e.device}</span>}
                                </div>
                              </td>
                              <td className="whitespace-nowrap">
                                <StatusPill
                                  tone={portalTone}
                                  label={formatBucketLabel(e.portal || "b2b")}
                                  size="xs"
                                />
                              </td>
                              <td className="text-[var(--text-secondary)]">{summarizeAuditEntry(e)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      {/* Create Staff Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !cBusy && setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreate}
            className="console-scroll console-surface-sheen max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border p-6"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
              boxShadow: "var(--shadow-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="flex h-8 w-8 items-center justify-center rounded-lg border"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <FiShield size={16} />
                </span>
                <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">Create Staff Account</h2>
              </div>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
              >
                <FiX size={16} />
              </button>
            </div>

            <div>
              <label className={labelCls}>Full Name</label>
              <input className="console-input" required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="e.g. Rahul Sharma" />
            </div>

            <div>
              <label className={labelCls}>Login Email</label>
              <input className="console-input" type="email" required value={cEmail} onChange={(e) => setCEmail(e.target.value)} placeholder="rahul@andes.co.in" />
            </div>

            <div className="space-y-1.5">
              <label className={labelCls}>Secondary Login Emails (Aliases, optional)</label>
              <div className="flex gap-2">
                <input
                  className="console-input flex-1 text-[12.5px]"
                  type="text"
                  value={cAliasInput}
                  onChange={(e) => { setCAliasInput(e.target.value); if (cAliasErr) setCAliasErr(""); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addAliasesFromInput(cAliasInput, cAliases, setCAliases, setCAliasInput, setCAliasErr, cEmail);
                    }
                  }}
                  placeholder="e.g. aryan@andes.co.in"
                />
                <button
                  type="button"
                  onClick={() => addAliasesFromInput(cAliasInput, cAliases, setCAliases, setCAliasInput, setCAliasErr, cEmail)}
                  className="console-btn-secondary shrink-0 px-3 text-[12px]"
                >
                  Add
                </button>
              </div>
              {cAliases.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {cAliases.map((alias) => (
                    <span
                      key={alias}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-ink)]"
                    >
                      <span>{alias}</span>
                      <button
                        type="button"
                        aria-label={`Remove alias ${alias}`}
                        onClick={() => setCAliases((list) => list.filter((x) => x !== alias))}
                        className="opacity-75 hover:opacity-100"
                      >
                        <FiX size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {cAliasErr && <p className="text-[11px] font-medium" style={{ color: "var(--sem-rose-fg)" }}>{cAliasErr}</p>}
              <p className="text-[11px] text-[var(--text-muted)]">
                Up to {MAX_STAFF_EMAIL_ALIASES} extra emails that sign into this same account with the same password across every website.
              </p>
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Individual Password</label>
                <button type="button" onClick={() => setCPassword(genStrongPassword())} className="text-[11px] font-semibold text-[var(--accent-ink)] hover:underline">
                  Generate strong password
                </button>
              </div>
              <div className="relative">
                <input
                  className="console-input pr-9 font-mono"
                  type={cShowPw ? "text" : "password"}
                  required
                  minLength={6}
                  value={cPassword}
                  onChange={(e) => setCPassword(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setCShowPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  {cShowPw ? <FiEyeOff size={14} /> : <FiEye size={14} />}
                </button>
              </div>
            </div>

            <div>
              <label className={labelCls}>Role</label>
              <select
                className="console-input"
                value={cRole}
                onChange={(e) => handleRolePreset(e.target.value, setCRole, setCPortals, setCAdminPerm, setCAllowedTabs, setCPerms)}
              >
                {assignableRoles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>

            <div>
              <label className={labelCls}>Assigned Store</label>
              <select className="console-input" value={cStoreId} onChange={(e) => setCStoreId(e.target.value)}>
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>{st.name} ({st.type === "dark_store" ? "Dark Store" : "Outlet"})</option>
                ))}
              </select>
            </div>

            {hasManagerElevatedPerms(cRole, cPerms).length > 0 && (
              <div
                className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] font-medium"
                style={{
                  backgroundColor: "var(--sem-amber-bg)",
                  borderColor: "var(--sem-amber-bd)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <FiAlertTriangle className="mt-0.5 shrink-0" size={14} />
                <span>
                  Admin-level capability selected on a <strong>manager</strong> role ({hasManagerElevatedPerms(cRole, cPerms).join(", ")}). Normalization automatically locks these OFF for managers.
                </span>
              </div>
            )}

            {cRole === "developer" && hasAdminPermissions && (
              <label
                className="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-[12px]"
                style={{
                  backgroundColor: "var(--sem-violet-bg)",
                  borderColor: "var(--sem-violet-bd)",
                  color: "var(--sem-violet-fg)",
                }}
              >
                <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={cAdminPerm} onChange={(e) => setCAdminPerm(e.target.checked)} />
                <span>
                  <b>Also grant full Admin permissions</b>
                  <span className="block text-[11px] opacity-85">Allows wallet adjustments/clears and managing Admin-level accounts.</span>
                </span>
              </label>
            )}

            <div>
              <label className={labelCls}>Portal Access</label>
              <div className="flex flex-wrap gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2">
                  <input type="checkbox" className="accent-[var(--accent)]" checked={cPortals.includes("b2b")} onChange={() => togglePortal(cPortals, setCPortals, "b2b")} />
                  Admin Portal
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2">
                  <input type="checkbox" className="accent-[var(--accent)]" checked={cPortals.includes("manager")} onChange={() => togglePortal(cPortals, setCPortals, "manager")} />
                  Manager Dashboard
                </label>
                <label
                  className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <input type="checkbox" className="accent-[var(--accent)]" checked={cPortals.includes("store_app")} onChange={() => togglePortal(cPortals, setCPortals, "store_app")} />
                  Store App
                </label>
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                Store App controls staff/manager login on the Android Store App. Floor Workers remain under Dark Store &rarr; Workers; Riders stay separate.
              </p>
            </div>

            {cRole !== "client" && (
              <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    Fine-Tuned Tab Access ({cAllowedTabs.length}/{ALL_GRANULAR_TABS.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setCAllowedTabs(defaultTabsForRole(cRole));
                      setCPerms(defaultPermissionsForRole(cRole));
                    }}
                    className="text-[11px] font-semibold text-[var(--accent-ink)] hover:underline"
                  >
                    Reset to role default
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11.5px] font-medium text-[var(--text-primary)]">
                  {ALL_GRANULAR_TABS.map((t) => (
                    <label key={t.key} className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5">
                      <input
                        type="checkbox"
                        className="accent-[var(--accent)]"
                        checked={cAllowedTabs.includes(t.key)}
                        onChange={() => toggleTab(cAllowedTabs, setCAllowedTabs, t.key)}
                      />
                      <span className="truncate">{t.label}</span>
                    </label>
                  ))}
                </div>
                <div className="space-y-2 border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Uniform Granular Permissions</div>
                  {STAFF_PERMISSION_GROUPS.map((grp) => (
                    <div key={grp.group} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
                      <div className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">{grp.group}</div>
                      <div className="grid grid-cols-1 gap-1.5 text-[11.5px] font-medium text-[var(--text-primary)] sm:grid-cols-2">
                        {grp.items.map(({ key, label }) => (
                          <label key={key} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              className="accent-[var(--accent)]"
                              checked={Boolean(cPerms[key])}
                              onChange={(e) => setCPerms((p) => ({ ...p, [key]: e.target.checked }))}
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {cErr && (
              <p
                className="rounded-lg border px-3 py-2 text-[12px] font-medium"
                style={{
                  backgroundColor: "var(--sem-rose-bg)",
                  borderColor: "var(--sem-rose-bd)",
                  color: "var(--sem-rose-fg)",
                }}
              >
                {cErr}
              </p>
            )}

            <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
              <button type="button" disabled={cBusy} onClick={() => setCreateOpen(false)} className="console-btn-secondary">Cancel</button>
              <button type="submit" disabled={cBusy} className="console-btn-primary">
                {cBusy ? "Creating…" : "Create Account"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Staff Modal */}
      {editing && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !eBusy && setEditing(null)}
        >
          <form
            onSubmit={handleUpdate}
            className="console-scroll console-surface-sheen max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border p-6"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
              boxShadow: "var(--shadow-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <div>
                <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">Edit Staff Account</h2>
                <p className="text-[12px] text-[var(--text-muted)]">{editing.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
              >
                <FiX size={16} />
              </button>
            </div>

            <div>
              <label className={labelCls}>Full Name</label>
              <input className="console-input" required value={eName} onChange={(e) => setEName(e.target.value)} />
            </div>

            {canChangePrimaryEmail && (
              <div className="space-y-1.5 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)]/35 p-3">
                <div className="flex items-center justify-between gap-2">
                  <label className={labelCls + " !mb-0"}>Primary Login Email</label>
                  <span className="rounded-full border border-[var(--sem-violet-bd)] bg-[var(--sem-violet-bg)] px-2 py-0.5 text-[9.5px] font-semibold uppercase" style={{ color: "var(--sem-violet-fg)" }}>
                    Dev + Admin only
                  </span>
                </div>
                <input
                  className="console-input bg-[var(--bg-surface)]"
                  type="email"
                  required
                  value={ePrimaryEmail}
                  onChange={(e) => setEPrimaryEmail(e.target.value)}
                  placeholder="primary@andes.co.in"
                />
                {String(ePrimaryEmail || "").trim().toLowerCase() !== String(editing.email || "").trim().toLowerCase() && (
                  <>
                    <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-[11.5px] font-medium text-[var(--text-primary)]">
                      <input
                        type="checkbox"
                        className="accent-[var(--accent)]"
                        checked={eKeepOldAsAlias}
                        onChange={(e) => setEKeepOldAsAlias(e.target.checked)}
                      />
                      <span>Keep previous email ({editing.email}) as a secondary alias</span>
                    </label>
                    <p className="text-[11px] font-medium" style={{ color: "var(--sem-amber-fg)" }}>
                      Warning: changing the primary email signs out all active sessions for this account immediately.
                    </p>
                  </>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <label className={labelCls}>Secondary Login Emails (Aliases)</label>
              <div className="flex gap-2">
                <input
                  className="console-input flex-1 text-[12.5px]"
                  type="text"
                  value={eAliasInput}
                  onChange={(e) => { setEAliasInput(e.target.value); if (eAliasErr) setEAliasErr(""); }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      addAliasesFromInput(eAliasInput, eAliases, setEAliases, setEAliasInput, setEAliasErr, editing.email);
                    }
                  }}
                  placeholder="e.g. aryan@andes.co.in"
                />
                <button
                  type="button"
                  onClick={() => addAliasesFromInput(eAliasInput, eAliases, setEAliases, setEAliasInput, setEAliasErr, editing.email)}
                  className="console-btn-secondary shrink-0 px-3 text-[12px]"
                >
                  Add
                </button>
              </div>
              {eAliases.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {eAliases.map((alias) => (
                    <span
                      key={alias}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--accent-ink)]"
                    >
                      <span>{alias}</span>
                      <button
                        type="button"
                        aria-label={`Remove alias ${alias}`}
                        onClick={() => setEAliases((list) => list.filter((x) => x !== alias))}
                        className="opacity-75 hover:opacity-100"
                      >
                        <FiX size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {eAliasErr && <p className="text-[11px] font-medium" style={{ color: "var(--sem-rose-fg)" }}>{eAliasErr}</p>}
              <p className="text-[11px] text-[var(--text-muted)]">
                Up to {MAX_STAFF_EMAIL_ALIASES} extra emails that sign into <b className="text-[var(--text-secondary)]">{editing.email}</b> with the same password across every website.
              </p>
            </div>

            <div>
              <label className={labelCls}>Role</label>
              <select
                className="console-input"
                value={eRole}
                onChange={(e) => handleRolePreset(e.target.value, setERole, setEPortals, setEAdminPerm, setEAllowedTabs, setEPerms)}
              >
                {assignableRoles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>

            <div>
              <label className={labelCls}>Assigned Store</label>
              <select className="console-input" value={eStoreId} onChange={(e) => setEStoreId(e.target.value)}>
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>{st.name} ({st.type === "dark_store" ? "Dark Store" : "Outlet"})</option>
                ))}
              </select>
            </div>

            {hasManagerElevatedPerms(eRole, ePerms).length > 0 && (
              <div
                className="flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] font-medium"
                style={{
                  backgroundColor: "var(--sem-amber-bg)",
                  borderColor: "var(--sem-amber-bd)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <FiAlertTriangle className="mt-0.5 shrink-0" size={14} />
                <span>
                  Admin-level capability selected on a <strong>manager</strong> role ({hasManagerElevatedPerms(eRole, ePerms).join(", ")}). Normalization automatically locks these OFF for managers.
                </span>
              </div>
            )}

            {eRole === "developer" && hasAdminPermissions && (
              <label
                className="flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-[12px]"
                style={{
                  backgroundColor: "var(--sem-violet-bg)",
                  borderColor: "var(--sem-violet-bd)",
                  color: "var(--sem-violet-fg)",
                }}
              >
                <input type="checkbox" className="mt-0.5 accent-[var(--accent)]" checked={eAdminPerm} onChange={(e) => setEAdminPerm(e.target.checked)} />
                <span>
                  <b>Also grant full Admin permissions</b>
                  <span className="block text-[11px] opacity-85">Allows wallet adjustments/clears and managing Admin-level accounts.</span>
                </span>
              </label>
            )}

            <div>
              <label className={labelCls}>Portal Access</label>
              <div className="flex flex-wrap gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2">
                  <input type="checkbox" className="accent-[var(--accent)]" checked={ePortals.includes("b2b")} onChange={() => togglePortal(ePortals, setEPortals, "b2b")} />
                  Admin Portal
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2">
                  <input type="checkbox" className="accent-[var(--accent)]" checked={ePortals.includes("manager")} onChange={() => togglePortal(ePortals, setEPortals, "manager")} />
                  Manager Dashboard
                </label>
                <label
                  className="flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <input type="checkbox" className="accent-[var(--accent)]" checked={ePortals.includes("store_app")} onChange={() => togglePortal(ePortals, setEPortals, "store_app")} />
                  Store App
                </label>
              </div>
              <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">
                Store App controls staff/manager login on the Android Store App. Floor Workers remain under Dark Store &rarr; Workers; Riders stay separate.
              </p>
            </div>

            {eRole !== "client" && (
              <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
                <div className="flex items-center justify-between">
                  <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    Fine-Tuned Tab Access ({eAllowedTabs.length}/{ALL_GRANULAR_TABS.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setEAllowedTabs(defaultTabsForRole(eRole));
                      setEPerms(defaultPermissionsForRole(eRole));
                    }}
                    className="text-[11px] font-semibold text-[var(--accent-ink)] hover:underline"
                  >
                    Reset to role default
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11.5px] font-medium text-[var(--text-primary)]">
                  {ALL_GRANULAR_TABS.map((t) => {
                    const selfLockedStaff =
                      t.key === "staff" &&
                      (editing.uid === client?.uid ||
                        ["ceo@andes.co.in", "andesnow1604@gmail.com"].includes(String(editing.email || "").toLowerCase()));
                    return (
                      <label
                        key={t.key}
                        className={`flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 ${
                          selfLockedStaff ? "opacity-70" : ""
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="accent-[var(--accent)]"
                          disabled={selfLockedStaff}
                          checked={eAllowedTabs.includes(t.key)}
                          onChange={() => !selfLockedStaff && toggleTab(eAllowedTabs, setEAllowedTabs, t.key)}
                        />
                        <span className="truncate">{t.label}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="space-y-2 border-t border-[var(--border-hairline)] pt-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Uniform Granular Permissions</div>
                  {STAFF_PERMISSION_GROUPS.map((grp) => (
                    <div key={grp.group} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
                      <div className="mb-1.5 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">{grp.group}</div>
                      <div className="grid grid-cols-1 gap-1.5 text-[11.5px] font-medium text-[var(--text-primary)] sm:grid-cols-2">
                        {grp.items.map(({ key, label }) => (
                          <label key={key} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
                              className="accent-[var(--accent)]"
                              checked={Boolean(ePerms[key])}
                              onChange={(e) => setEPerms((p) => ({ ...p, [key]: e.target.checked }))}
                            />
                            <span>{label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  <FiKey className="mr-1 inline" size={11} /> Reset Password (optional)
                </label>
                <button
                  type="button"
                  disabled={editingGuardState.blocked}
                  onClick={() => setENewPw(genStrongPassword())}
                  className="text-[11px] font-semibold text-[var(--accent-ink)] hover:underline disabled:opacity-40"
                >
                  Generate
                </button>
              </div>
              {editingGuardState.isExempt && !editingGuardState.isSelf && (
                <p className="mb-2 text-[11px] font-medium" style={{ color: "var(--sem-violet-fg)" }}>
                  Developer + Admin is exempt from 24h limits. Resetting a non-developer account starts its own 24-hour cooldown.
                </p>
              )}
              {!editingGuardState.isExempt && !editingGuardState.isSelf && !editingGuardState.blocked && editingGuardState.targetIsAdmin && (
                <p className="mb-2 text-[11px] text-[var(--text-muted)]">
                  Admin password resets used (24h): <b className="tabular text-[var(--text-primary)]">{editingGuardState.resetsUsed} / 2</b>
                </p>
              )}
              {editingGuardState.blocked && (
                <div
                  className="mb-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] font-medium"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <FiAlertTriangle className="mt-0.5 shrink-0" size={14} />
                  <span>{editingGuardState.message}</span>
                </div>
              )}
              <input
                className="console-input font-mono disabled:opacity-50"
                disabled={editingGuardState.blocked}
                value={eNewPw}
                onChange={(e) => setENewPw(e.target.value)}
                placeholder={editingGuardState.blocked ? "Locked by 24h security guard" : "Leave blank to keep current password"}
              />
              {eNewPw.length > 0 && !editingGuardState.blocked && (
                <div
                  className="mt-2 flex items-start gap-2 rounded-lg border px-3 py-2 text-[11.5px] font-medium"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <FiAlertTriangle className="mt-0.5 shrink-0" size={14} />
                  <span>
                    Warning: resetting this password immediately signs out all active sessions for this user across Admin Portal, Manager Dashboard, and connected devices, and blocks them (unless Developer + Admin) from changing other people&apos;s passwords for 24 hours.
                  </span>
                </div>
              )}
            </div>

            {eErr && (
              <p
                className="rounded-lg border px-3 py-2 text-[12px] font-medium"
                style={{
                  backgroundColor: "var(--sem-rose-bg)",
                  borderColor: "var(--sem-rose-bd)",
                  color: "var(--sem-rose-fg)",
                }}
              >
                {eErr}
              </p>
            )}

            <div className="flex justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
              <button type="button" disabled={eBusy} onClick={() => setEditing(null)} className="console-btn-secondary">Cancel</button>
              <button type="submit" disabled={eBusy} className="console-btn-primary">
                {eBusy ? "Saving…" : "Save Changes"}
              </button>
            </div>
          </form>
        </div>
      )}

      <DestructiveConfirmModal
        open={Boolean(confirmToggleStaff)}
        tone={confirmToggleStaff?.disabled ? "warning" : "danger"}
        confirmKeyword={confirmToggleStaff?.disabled ? "" : "DISABLE"}
        title={confirmToggleStaff?.disabled ? "Re-enable Staff Login?" : "Disable Staff Login?"}
        subtitle="Account access change (logged in audit trail)"
        targetLabel={confirmToggleStaff ? `${confirmToggleStaff.name || confirmToggleStaff.email} (${confirmToggleStaff.role})` : ""}
        consequences={
          confirmToggleStaff?.disabled
            ? [
                "Restores Firebase Authentication sign-in for this account.",
                "Access applies according to their configured portals and fine-tuned tab rules.",
              ]
            : [
                "Immediately blocks this person from logging into Admin Portal, Manager Dashboard, and Store App.",
                "Their Firestore data and historical audit entries remain preserved.",
              ]
        }
        confirmLabel={confirmToggleStaff?.disabled ? "Re-enable Login" : "Disable Account"}
        onConfirm={executeToggleDisable}
        onClose={() => setConfirmToggleStaff(null)}
      />

      <DestructiveConfirmModal
        open={confirmPwResetOpen}
        tone="warning"
        confirmKeyword=""
        title={editing?.uid === client?.uid ? "Reset Your Own Password?" : "Reset Password & Sign Out All Sessions?"}
        subtitle="Security change (logged in audit trail)"
        targetLabel={editing ? `${eName.trim() || editing.name || editing.email} (${editing.email})` : ""}
        consequences={[
          "Immediately updates the Firebase Authentication password for this account.",
          "Revokes all active sessions everywhere so every open Admin Portal, Manager Dashboard, and connected app signs out immediately with a warning.",
          "Starts a 24-hour security cooldown blocking this account (unless Developer + Admin) from changing other people's passwords.",
          ...(editing?.uid === client?.uid
            ? ["Because this is your own account, your current browser session will also sign out immediately."]
            : []),
        ]}
        confirmLabel="Reset Password & Sign Out All Sessions"
        onConfirm={executeUpdate}
        onClose={() => setConfirmPwResetOpen(false)}
      />

      <DestructiveConfirmModal
        open={confirmEmailChangeOpen}
        tone="warning"
        confirmKeyword=""
        title={editing?.uid === client?.uid ? "Change Your Own Primary Email?" : "Change Primary Login Email?"}
        subtitle="Developer + Admin security action (logged in audit trail)"
        targetLabel={editing ? `${editing.email} → ${String(ePrimaryEmail || "").trim().toLowerCase()}` : ""}
        consequences={[
          "Immediately updates the Firebase Authentication sign-in email for this account.",
          eKeepOldAsAlias
            ? `Keeps ${editing?.email || "the previous email"} as a secondary login alias so they can still sign in with either address.`
            : `Removes ${editing?.email || "the previous email"} from signing into this account.`,
          "Revokes all active sessions everywhere so every open Admin Portal, Manager Dashboard, and Store App signs out immediately with a warning.",
          ...(eNewPw ? ["Also applies the new password you entered."] : []),
          ...(editing?.uid === client?.uid
            ? ["Because this is your own account, your current session will sign out right away."]
            : []),
        ]}
        confirmLabel="Change Email & Sign Out All Sessions"
        onConfirm={executeUpdate}
        onClose={() => setConfirmEmailChangeOpen(false)}
      />
    </div>
  );
}
