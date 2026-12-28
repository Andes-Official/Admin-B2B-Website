import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useUrlState } from "../hooks/useUrlState";
import { httpsCallable } from "firebase/functions";
import {
  FiActivity,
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
  FiMenu,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiUserCheck,
  FiUserX,
  FiUsers,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { SlidingTabs } from "../components/ui";
import {
  ALL_GRANULAR_TABS,
  defaultPermissionsForRole,
  defaultTabsForRole,
  normalizePermissionsObject,
  STAFF_PERMISSION_GROUPS,
} from "../config/adminTabs";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useStore } from "../context/StoreContext";
import { functions } from "../firebase";
import { fetchStaffActivityLog } from "../utils/staffActivityLog";
import { downloadCsvFile, downloadExcelFile } from "../utils/walletExport";

const call = (name, data) => httpsCallable(functions, name, { timeout: 60000 })(data).then((r) => r.data);

const ROLES = [
  { value: "admin", label: "Admin (Full B2B + Manager + All Roles)", color: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  { value: "developer", label: "Developer (Almost all access + can create Dev & lower roles)", color: "bg-violet-50 text-violet-800 border-violet-200" },
  { value: "manager", label: "Manager (Manager Dashboard)", color: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  { value: "ops", label: "Operations Staff (B2B + Manager)", color: "bg-blue-50 text-blue-800 border-blue-200" },
  { value: "finance", label: "Finance (Money & Reports)", color: "bg-amber-50 text-amber-800 border-amber-200" },
  { value: "admin_viewer", label: "Read-only Admin Viewer", color: "bg-slate-100 text-slate-700 border-slate-200" },
  { value: "client", label: "B2B Client / Hostel Partner", color: "bg-purple-50 text-purple-800 border-purple-200" },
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

const roleMeta = (r) => ROLES.find((x) => x.value === r) || { value: r, label: r || "Staff", color: "bg-slate-100 text-slate-700 border-slate-200" };

const ACTION_META = {
  login: { label: "Login", group: "auth", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  logout: { label: "Logout", group: "auth", color: "bg-slate-100 text-slate-600 border-slate-200" },
  create_staff: { label: "Created Account", group: "staff", color: "bg-blue-50 text-blue-700 border-blue-200" },
  update_staff: { label: "Updated Role / Access", group: "staff", color: "bg-violet-50 text-violet-700 border-violet-200" },
  password_reset: { label: "Password Reset", group: "staff", color: "bg-amber-50 text-amber-800 border-amber-200" },
  password_changed_self: { label: "Changed Own Password", group: "auth", color: "bg-amber-50 text-amber-800 border-amber-200" },
  disable_staff: { label: "Disabled Account", group: "staff", color: "bg-red-50 text-red-700 border-red-200" },
  enable_staff: { label: "Re-enabled Account", group: "staff", color: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  wallet_clear: { label: "Wallet Cleared", group: "destructive", color: "bg-red-50 text-red-700 border-red-200" },
  wallet_deduct: { label: "Wallet Deducted", group: "destructive", color: "bg-amber-50 text-amber-800 border-amber-200" },
  deletion_report: { label: "Record Deleted", group: "destructive", color: "bg-rose-50 text-rose-700 border-rose-200" },
  security_alert: { label: "Security Alert", group: "destructive", color: "bg-red-100 text-red-800 border-red-300" },
  dark_store_manual_override: { label: "Dark Store Override", group: "staff", color: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  dark_store_bag_swapped: { label: "Swapped Bag", group: "staff", color: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  dark_store_bag_split_added: { label: "Added Split Bag", group: "staff", color: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  dark_store_queue_policy: { label: "Queue / Quiet Policy", group: "staff", color: "bg-amber-50 text-amber-800 border-amber-200" },
};

const btn =
  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40";
const field =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:border-emerald-600";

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
  if (e.action === "disable_staff") {
    return `Disabled login for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "enable_staff") {
    return `Re-enabled login for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "update_staff") {
    const parts = [];
    if (e.previousRole && e.role && e.previousRole !== e.role) parts.push(`Role: ${e.previousRole} → ${e.role}`);
    else if (e.role) parts.push(`Role: ${e.role}`);
    if (e.adminPermissions === true) parts.push("Granted Admin permissions");
    if (e.adminPermissions === false) parts.push("Removed Admin permissions");
    if (e.portals?.length) parts.push(`Portals: ${e.portals.join(", ")}`);
    return `Updated ${e.targetName || e.targetEmail || e.targetUid}${parts.length ? ` (${parts.join(" · ")})` : ""}`;
  }
  return e.action;
}

export default function AdminStaffAccounts() {
  const { client, logout, isDeveloper, hasAdminPermissions, permissions } = useHostelAuth();
  const { stores } = useStore();
  const navigate = useNavigate();

  const canManageStaff = Boolean(permissions?.canManageStaff || hasAdminPermissions);
  const canExportAudit = Boolean(permissions?.canExportData);

  const canViewAuditTab =
    canManageStaff && (client?.role === "admin" || client?.role === "developer");
  const assignableRoles = useMemo(
    () => (hasAdminPermissions ? ROLES : ROLES.filter((r) => DEV_ALLOWED_ROLES.has(r.value))),
    [hasAdminPermissions],
  );

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [activeTab, setActiveTab] = useUrlState("tab", "directory"); // directory | audit

  const [staff, setStaff] = useState([]);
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
  const [confirmToggleStaff, setConfirmToggleStaff] = useState(null);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const loadStaff = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await call("adminListStaff", {});
      setStaff(res.staff || []);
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
        call("adminListStaffAudit", {}).catch(() => ({ entries: [] })),
        fetchStaffActivityLog({ force }),
      ]);
      const rawMerged = [
        ...(actRes || []).map((e) => ({ ...e, _source: "activity" })),
        ...(cfRes.entries || []).map((e) => ({ ...e, _source: "staff_audit" })),
      ].sort((a, b) => (Number(b.atMs) || 0) - (Number(a.atMs) || 0));

      // Historical security_alert events were mirrored to both staff_admin_audit and __staff_activity;
      // collapse matching pairs within 10s so each alert shows once with the full actor/details.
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
      return [s.name, s.email, s.role, s.uid, s.storeId, ...(s.portals || [])].join(" ").toLowerCase().includes(q);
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
    if (setPermsFn) {
      setPermsFn(defaultPermissionsForRole(nextRole));
    }
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setCErr("");
    if (!cName.trim() || !cEmail.trim() || cPassword.length < 6) {
      setCErr("Enter name, valid email, and password (at least 6 characters).");
      return;
    }
    if (!cPortals.length) {
      setCErr("Select at least one portal (B2B Portal, Manager Dashboard, or Store App).");
      return;
    }
    setCBusy(true);
    try {
      const selectedStore = stores.find((st) => st.id === cStoreId) || stores[0];
      await call("adminCreateStaff", {
        name: cName.trim(),
        email: cEmail.trim().toLowerCase(),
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
      setCPassword("");
      setCAdminPerm(false);
      loadStaff();
      if (activeTab === "audit") loadAudit(true);
    } catch (err) {
      setCErr(err?.message || "Could not create staff account.");
    }
    setCBusy(false);
  };

  const openEdit = (s) => {
    setEditing(s);
    setEName(s.name || "");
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
  };

  const executeUpdate = async () => {
    if (!editing) return;
    setEErr("");
    setEBusy(true);
    try {
      const selectedStore = stores.find((st) => st.id === eStoreId) || stores[0];
      await call("adminUpdateStaff", {
        uid: editing.uid,
        name: eName.trim(),
        role: eRole,
        adminPermissions: eRole === "developer" ? eAdminPerm : eRole === "admin",
        portals: ePortals,
        allowedTabs: eRole === "client" ? [] : eAllowedTabs,
        permissions: ePerms,
        storeId: selectedStore?.id || eStoreId || "kothrud-dark-store",
        storeType: selectedStore?.type || "dark_store",
        ...(eNewPw ? { newPassword: eNewPw } : {}),
      });
      if (eNewPw && editing.uid === client?.uid) {
        setEditing(null);
        setConfirmPwResetOpen(false);
        await logout();
        return;
      }
      showToast(
        "success",
        `Updated ${eName.trim() || editing.email}${eNewPw ? " — password reset and all active sessions signed out" : ""}.`,
      );
      setEditing(null);
      loadStaff();
      if (activeTab === "audit") loadAudit(true);
    } catch (err) {
      setEErr(err?.message || "Could not update account.");
      if (confirmPwResetOpen) throw err;
    } finally {
      setEBusy(false);
    }
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editing) return;
    setEErr("");
    if (eRole !== "client" && (!ePortals || ePortals.length === 0)) {
      setEErr("Select at least one portal (B2B Portal, Manager Dashboard, or Store App).");
      return;
    }
    if (eNewPw && eNewPw.length < 6) {
      setEErr("New password must be at least 6 characters.");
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
    loadStaff();
    if (activeTab === "audit") loadAudit(true);
  };

  const exportAudit = async (format) => {
    const headers = ["Date & Time (IST)", "Event", "Actor", "Actor Role", "Portal", "Device", "Details"];
    const rows = filteredAudit.map((e) => [
      fmtDateTime(e.atMs),
      (ACTION_META[e.action]?.label || e.action),
      e.by || e.byName || "",
      e.byRole || "",
      e.portal === "manager"
        ? "Manager Dashboard"
        : e.portal === "store_app"
          ? "Store App"
          : "B2B Portal",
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
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-[60] flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm font-semibold shadow-2xl ${
            toast.type === "error" ? "bg-red-600 text-white" : "bg-slate-900 text-white"
          }`}
        >
          <FiCheckCircle size={18} className={toast.type === "error" ? "text-white" : "text-emerald-400"} />
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="ml-2 text-white/70 hover:text-white">
            <FiX size={16} />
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

      <main className={`flex min-w-0 flex-1 flex-col transition-all duration-300 ${collapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"}`}>
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-6 py-4 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} className="rounded-xl p-2 text-slate-600 hover:bg-slate-100 lg:hidden">
              <FiMenu size={22} />
            </button>
            <span className="rounded-xl bg-emerald-50 p-2 text-emerald-700"><FiUsers size={20} /></span>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Staff Accounts</h1>
              <p className="mt-0.5 text-xs text-slate-500">
                Manage Admin, Developer, Manager, Operations &amp; Client dashboard logins with fine-tuned permissions. Store Floor Workers &amp; Riders are separate:
                {" "}
                <button type="button" onClick={() => navigate("/admin/dark-store")} className="font-bold text-emerald-700 hover:underline">
                  Dark Store Workers
                </button>
                {" · "}
                <button type="button" onClick={() => navigate("/admin/riders")} className="font-bold text-emerald-700 hover:underline">
                  Delivery Riders
                </button>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SlidingTabs
              tabs={[
                { id: "directory", label: "Staff & RBAC", count: tabBuckets.staffOnly.length },
                { id: "clients", label: "B2B Client Logins", count: tabBuckets.b2bClients.length },
                { id: "investors", label: "Investor Viewers", count: tabBuckets.investors.length },
                ...(canViewAuditTab ? [{ id: "audit", label: "Audit Log" }] : []),
              ]}
              activeId={activeTab}
              onChange={setActiveTab}
              layoutId="staff-accounts-tabs"
            />

            {canManageStaff && (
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
                  setCErr("");
                  setCreateOpen(true);
                }}
                className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}
              >
                <FiPlus size={14} /> Add Staff Account
              </button>
            )}
          </div>
        </header>

        <div className="mx-auto w-full max-w-7xl space-y-5 p-6">
          {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700">{error}</div>}

          {activeTab !== "audit" ? (
            <>
              {isDeveloper && !hasAdminPermissions && (
                <div className="flex items-center gap-2 rounded-xl border border-violet-200 bg-violet-50 px-4 py-2.5 text-xs text-violet-900">
                  <FiCode size={15} className="shrink-0" />
                  <span>
                    Signed in as <b>Developer</b>. You can create and manage <b>Developer</b> and lower roles (Manager, Ops, Finance, Viewer, Client). Admin accounts are locked to Admins, and all actions are recorded in the Audit Log.
                  </span>
                </div>
              )}

              {/* KPIs */}
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Accounts</div>
                  <div className="mt-1 text-2xl font-black text-slate-900">{stats.total}</div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active Logins</div>
                  <div className="mt-1 text-2xl font-black text-emerald-700">{stats.active}</div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Developers</div>
                  <div className="mt-1 text-2xl font-black text-violet-700">{stats.devCount}</div>
                </div>
                <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Manager Portal Access</div>
                  <div className="mt-1 text-2xl font-black text-indigo-700">{stats.managerCount}</div>
                </div>
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-4">
                <div className="relative min-w-[220px] flex-1">
                  <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search by name, email, role, or UID…"
                    className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-xs outline-none focus:border-emerald-600"
                  />
                </div>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                >
                  <option value="all">All roles</option>
                  {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </select>
                <button type="button" disabled={loading} onClick={loadStaff} className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}>
                  <FiRefreshCw className={loading ? "animate-spin" : ""} size={13} /> Refresh
                </button>
              </div>

              {/* Staff Table */}
              <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Staff Member</th>
                      <th className="px-4 py-3">Role</th>
                      <th className="px-4 py-3">Portals</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Last Sign-In</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loading && staff.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">Loading staff accounts…</td></tr>
                    ) : filteredStaff.length === 0 ? (
                      <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">No matching staff accounts.</td></tr>
                    ) : filteredStaff.map((s) => {
                      const rm = roleMeta(s.role);
                      const lockedForMe =
                        !canManageStaff ||
                        (!hasAdminPermissions &&
                          (s.role === "admin" || (s.role === "developer" && Boolean(s.adminPermissions))));
                      return (
                        <tr key={s.uid} className={`hover:bg-slate-50/70 ${s.disabled ? "opacity-55" : ""}`}>
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-900">{s.name || "Unnamed"}</div>
                            <div className="text-[11px] text-slate-500">{s.email}</div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${rm.color}`}>
                                {rm.value}
                              </span>
                              {s.role === "developer" && s.adminPermissions && (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                                  <FiShield size={10} /> + Admin
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1">
                              {(s.portals || []).includes("b2b") && <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">B2B Portal</span>}
                              {(s.portals || []).includes("manager") && <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">Manager Dashboard</span>}
                              {(s.portals || []).includes("store_app") && <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Store App</span>}
                            </div>
                            {s.role !== "client" && (() => {
                              const np = normalizePermissionsObject(s.role, s.permissions, Boolean(s.adminPermissions));
                              const granted = Object.values(np).filter(Boolean).length;
                              const total = Object.keys(np).length;
                              return (
                                <div className="mt-1 text-[10px] font-semibold text-slate-500">
                                  {granted}/{total} capabilities
                                  {np.canManageQueuePolicy ? " · Queue Policy" : ""}
                                  {np.canEditFloorLayout ? " · Floor Layout" : ""}
                                </div>
                              );
                            })()}
                          </td>
                          <td className="px-4 py-3">
                            {s.disabled ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[10px] font-bold text-red-700"><FiUserX size={11} /> Disabled</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700"><FiUserCheck size={11} /> Active</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-slate-500">{fmtDateTime(s.lastSignInTime)}</td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {lockedForMe ? (
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400">
                                <FiLock size={11} /> Admin only
                              </span>
                            ) : (
                              <>
                                <button type="button" onClick={() => openEdit(s)} className="rounded-lg px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-100">
                                  <FiEdit2 className="mr-1 inline" size={12} /> Edit / Password
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleDisable(s)}
                                  className={`ml-1 rounded-lg px-2.5 py-1 font-bold ${s.disabled ? "text-emerald-700 hover:bg-emerald-50" : "text-red-600 hover:bg-red-50"}`}
                                >
                                  {s.disabled ? "Enable" : "Disable"}
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            /* Hidden Admin & Developer Activity & Audit Log Tab */
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/80 bg-white p-4">
                <div className="relative min-w-[220px] flex-1">
                  <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Search by staff email, developer, role change, login, or action…"
                    className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-xs outline-none focus:border-emerald-600"
                  />
                </div>
                <select
                  value={auditGroup}
                  onChange={(e) => setAuditGroup(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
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
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
                >
                  <option value="all">All portals</option>
                  <option value="b2b">B2B Portal</option>
                  <option value="manager">Manager Dashboard</option>
                  <option value="store_app">Store App</option>
                </select>
                {canExportAudit && (
                  <>
                    <button type="button" disabled={!filteredAudit.length} onClick={() => exportAudit("csv")} className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}>
                      <FiDownload size={13} /> CSV
                    </button>
                    <button type="button" disabled={!filteredAudit.length} onClick={() => exportAudit("xlsx")} className={`${btn} border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}>
                      <FiDownload size={13} /> Excel
                    </button>
                  </>
                )}
                <button type="button" disabled={auditLoading} onClick={() => loadAudit(true)} className={`${btn} bg-slate-900 text-white hover:bg-slate-800`}>
                  <FiRefreshCw className={auditLoading ? "animate-spin" : ""} size={13} /> Refresh
                </button>
                <button
                  type="button"
                  onClick={() => navigate("/admin/activity-log")}
                  className={`${btn} border border-[#112d25] bg-[#112d25] text-[#bceb90] hover:bg-[#1a3e34]`}
                >
                  Open Full Activity Log &rarr;
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    <tr>
                      <th className="px-4 py-3">Time (IST)</th>
                      <th className="px-4 py-3">Event</th>
                      <th className="px-4 py-3">Who</th>
                      <th className="px-4 py-3">Portal</th>
                      <th className="px-4 py-3">What Happened</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLoading && auditEntries.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">Loading activity &amp; audit log…</td></tr>
                    ) : filteredAudit.length === 0 ? (
                      <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">No activity recorded yet for these filters.</td></tr>
                    ) : filteredAudit.map((e) => {
                      const meta = ACTION_META[e.action] || { label: e.action, color: "bg-slate-100 text-slate-700 border-slate-200" };
                      return (
                        <tr key={e.id} className="hover:bg-slate-50/70">
                          <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                            <span className="inline-flex items-center gap-1"><FiClock size={11} /> {fmtDateTime(e.atMs)}</span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${meta.color}`}>
                              {e.action === "login" && <FiLogIn size={10} />}
                              {e.action === "logout" && <FiLogOut size={10} />}
                              {meta.label}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-bold text-slate-900">{e.by || e.byName || e.targetEmail || e.email || "—"}</div>
                            <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                              {e.byRole && <span className="font-bold uppercase text-violet-700">{e.byRole}</span>}
                              {e.device && <span>· {e.device}</span>}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-3">
                            <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                              e.portal === "manager"
                                ? "bg-indigo-50 text-indigo-700"
                                : e.portal === "store_app"
                                  ? "bg-amber-50 text-amber-800"
                                  : "bg-emerald-50 text-emerald-700"
                            }`}>
                              {e.portal === "manager" ? "Manager Dashboard" : e.portal === "store_app" ? "Store App" : "B2B Portal"}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-slate-700">{summarizeAuditEntry(e)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </main>

      {/* Create Staff Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={() => !cBusy && setCreateOpen(false)}>
          <form onSubmit={handleCreate} className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="rounded-lg bg-emerald-50 p-1.5 text-emerald-700"><FiShield size={18} /></span>
                <h2 className="text-base font-extrabold text-slate-900">Create Staff Account</h2>
              </div>
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><FiX size={18} /></button>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Full Name</label>
              <input className={field} required value={cName} onChange={(e) => setCName(e.target.value)} placeholder="e.g. Rahul Sharma" />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Login Email</label>
              <input className={field} type="email" required value={cEmail} onChange={(e) => setCEmail(e.target.value)} placeholder="rahul@andes.co.in" />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Individual Password</label>
                <button type="button" onClick={() => setCPassword(genStrongPassword())} className="text-[11px] font-bold text-emerald-700 hover:underline">
                  Generate strong password
                </button>
              </div>
              <div className="relative">
                <input
                  className={`${field} pr-10 font-mono`}
                  type={cShowPw ? "text" : "password"}
                  required
                  minLength={6}
                  value={cPassword}
                  onChange={(e) => setCPassword(e.target.value)}
                />
                <button type="button" onClick={() => setCShowPw((v) => !v)} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
                  {cShowPw ? <FiEyeOff size={15} /> : <FiEye size={15} />}
                </button>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Role</label>
              <select className={field} value={cRole} onChange={(e) => handleRolePreset(e.target.value, setCRole, setCPortals, setCAdminPerm, setCAllowedTabs, setCPerms)}>
                {assignableRoles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Assigned Store</label>
              <select className={field} value={cStoreId} onChange={(e) => setCStoreId(e.target.value)}>
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>{st.name} ({st.type === "dark_store" ? "Dark Store" : "Outlet"})</option>
                ))}
              </select>
            </div>

            {hasManagerElevatedPerms(cRole, cPerms).length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11.5px] font-semibold text-amber-950">
                <FiAlertTriangle className="mt-0.5 shrink-0 text-amber-600" size={14} />
                <span>
                  Admin-level capability selected on a <strong>manager</strong> role ({hasManagerElevatedPerms(cRole, cPerms).join(", ")}). Normalization automatically locks these OFF for managers.
                </span>
              </div>
            )}

            {cRole === "developer" && hasAdminPermissions && (
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-violet-200 bg-violet-50/70 p-3 text-xs text-violet-900">
                <input type="checkbox" className="mt-0.5" checked={cAdminPerm} onChange={(e) => setCAdminPerm(e.target.checked)} />
                <span>
                  <b>Also grant full Admin permissions</b>
                  <span className="block text-[11px] opacity-80">Allows wallet adjustments/clears and managing Admin-level accounts.</span>
                </span>
              </label>
            )}

            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Portal Access</label>
              <div className="flex flex-wrap gap-2 text-xs font-semibold text-slate-700">
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={cPortals.includes("b2b")} onChange={() => togglePortal(cPortals, setCPortals, "b2b")} />
                  B2B Portal
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={cPortals.includes("manager")} onChange={() => togglePortal(cPortals, setCPortals, "manager")} />
                  Manager Dashboard
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2 text-amber-900">
                  <input type="checkbox" checked={cPortals.includes("store_app")} onChange={() => togglePortal(cPortals, setCPortals, "store_app")} />
                  Store App
                </label>
              </div>
              <p className="mt-1 text-[10.5px] text-slate-400">
                Store App controls staff/manager login on the Android Store App. Floor Workers remain under Dark Store &rarr; Workers; Riders stay separate.
              </p>
            </div>

            {cRole !== "client" && (
              <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Fine-Tuned Tab Access ({cAllowedTabs.length}/{ALL_GRANULAR_TABS.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setCAllowedTabs(defaultTabsForRole(cRole));
                      setCPerms(defaultPermissionsForRole(cRole));
                    }}
                    className="text-[10px] font-bold text-emerald-700 hover:underline"
                  >
                    Reset to role default
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold text-slate-700">
                  {ALL_GRANULAR_TABS.map((t) => (
                    <label key={t.key} className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-white px-2 py-1.5 border border-slate-200/80">
                      <input
                        type="checkbox"
                        checked={cAllowedTabs.includes(t.key)}
                        onChange={() => toggleTab(cAllowedTabs, setCAllowedTabs, t.key)}
                      />
                      <span className="truncate">{t.label}</span>
                    </label>
                  ))}
                </div>
                <div className="border-t border-slate-200 pt-2 space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Uniform Granular Permissions</div>
                  {STAFF_PERMISSION_GROUPS.map((grp) => (
                    <div key={grp.group} className="rounded-lg border border-slate-200/80 bg-white p-2">
                      <div className="mb-1 text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400">{grp.group}</div>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-[11px] font-semibold text-slate-700">
                        {grp.items.map(({ key, label }) => (
                          <label key={key} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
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

            {cErr && <p className="rounded-lg bg-red-50 p-2.5 text-xs font-semibold text-red-700">{cErr}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" disabled={cBusy} onClick={() => setCreateOpen(false)} className={`${btn} border border-slate-200 text-slate-600`}>Cancel</button>
              <button type="submit" disabled={cBusy} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}>
                {cBusy ? "Creating…" : "Create Account"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Staff Modal */}
      {editing && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={() => !eBusy && setEditing(null)}>
          <form onSubmit={handleUpdate} className="max-h-[90vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-extrabold text-slate-900">Edit Staff Account</h2>
                <p className="text-xs text-slate-500">{editing.email}</p>
              </div>
              <button type="button" onClick={() => setEditing(null)} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><FiX size={18} /></button>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Full Name</label>
              <input className={field} required value={eName} onChange={(e) => setEName(e.target.value)} />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Role</label>
              <select className={field} value={eRole} onChange={(e) => handleRolePreset(e.target.value, setERole, setEPortals, setEAdminPerm, setEAllowedTabs, setEPerms)}>
                {assignableRoles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Assigned Store</label>
              <select className={field} value={eStoreId} onChange={(e) => setEStoreId(e.target.value)}>
                {stores.map((st) => (
                  <option key={st.id} value={st.id}>{st.name} ({st.type === "dark_store" ? "Dark Store" : "Outlet"})</option>
                ))}
              </select>
            </div>

            {hasManagerElevatedPerms(eRole, ePerms).length > 0 && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11.5px] font-semibold text-amber-950">
                <FiAlertTriangle className="mt-0.5 shrink-0 text-amber-600" size={14} />
                <span>
                  Admin-level capability selected on a <strong>manager</strong> role ({hasManagerElevatedPerms(eRole, ePerms).join(", ")}). Normalization automatically locks these OFF for managers.
                </span>
              </div>
            )}

            {eRole === "developer" && hasAdminPermissions && (
              <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-violet-200 bg-violet-50/70 p-3 text-xs text-violet-900">
                <input type="checkbox" className="mt-0.5" checked={eAdminPerm} onChange={(e) => setEAdminPerm(e.target.checked)} />
                <span>
                  <b>Also grant full Admin permissions</b>
                  <span className="block text-[11px] opacity-80">Allows wallet adjustments/clears and managing Admin-level accounts.</span>
                </span>
              </label>
            )}

            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Portal Access</label>
              <div className="flex flex-wrap gap-2 text-xs font-semibold text-slate-700">
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={ePortals.includes("b2b")} onChange={() => togglePortal(ePortals, setEPortals, "b2b")} />
                  B2B Portal
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={ePortals.includes("manager")} onChange={() => togglePortal(ePortals, setEPortals, "manager")} />
                  Manager Dashboard
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2 text-amber-900">
                  <input type="checkbox" checked={ePortals.includes("store_app")} onChange={() => togglePortal(ePortals, setEPortals, "store_app")} />
                  Store App
                </label>
              </div>
              <p className="mt-1 text-[10.5px] text-slate-400">
                Store App controls staff/manager login on the Android Store App. Floor Workers remain under Dark Store &rarr; Workers; Riders stay separate.
              </p>
            </div>

            {eRole !== "client" && (
              <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                    Fine-Tuned Tab Access ({eAllowedTabs.length}/{ALL_GRANULAR_TABS.length})
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setEAllowedTabs(defaultTabsForRole(eRole));
                      setEPerms(defaultPermissionsForRole(eRole));
                    }}
                    className="text-[10px] font-bold text-emerald-700 hover:underline"
                  >
                    Reset to role default
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold text-slate-700">
                  {ALL_GRANULAR_TABS.map((t) => {
                    const selfLockedStaff =
                      t.key === "staff" &&
                      (editing.uid === client?.uid ||
                        ["ceo@andes.co.in", "andesnow1604@gmail.com"].includes(String(editing.email || "").toLowerCase()));
                    return (
                      <label key={t.key} className={`flex cursor-pointer items-center gap-1.5 rounded-lg bg-white px-2 py-1.5 border border-slate-200/80 ${selfLockedStaff ? "opacity-75" : ""}`}>
                        <input
                          type="checkbox"
                          disabled={selfLockedStaff}
                          checked={eAllowedTabs.includes(t.key)}
                          onChange={() => !selfLockedStaff && toggleTab(eAllowedTabs, setEAllowedTabs, t.key)}
                        />
                        <span className="truncate">{t.label}</span>
                      </label>
                    );
                  })}
                </div>
                <div className="border-t border-slate-200 pt-2 space-y-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Uniform Granular Permissions</div>
                  {STAFF_PERMISSION_GROUPS.map((grp) => (
                    <div key={grp.group} className="rounded-lg border border-slate-200/80 bg-white p-2">
                      <div className="mb-1 text-[9.5px] font-extrabold uppercase tracking-wider text-slate-400">{grp.group}</div>
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 text-[11px] font-semibold text-slate-700">
                        {grp.items.map(({ key, label }) => (
                          <label key={key} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="checkbox"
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
              <div className="mb-1 flex items-center justify-between">
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <FiKey className="mr-1 inline" size={11} /> Reset Password (optional)
                </label>
                <button type="button" onClick={() => setENewPw(genStrongPassword())} className="text-[11px] font-bold text-emerald-700 hover:underline">
                  Generate
                </button>
              </div>
              <input className={`${field} font-mono`} value={eNewPw} onChange={(e) => setENewPw(e.target.value)} placeholder="Leave blank to keep current password" />
              {eNewPw.length > 0 && (
                <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] font-medium text-amber-950">
                  <FiAlertTriangle className="mt-0.5 shrink-0 text-amber-600" size={14} />
                  <span>
                    Warning: resetting this password will immediately sign out all active sessions for this user across Admin Portal, Manager Dashboard, and connected devices.
                  </span>
                </div>
              )}
            </div>

            {eErr && <p className="rounded-lg bg-red-50 p-2.5 text-xs font-semibold text-red-700">{eErr}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" disabled={eBusy} onClick={() => setEditing(null)} className={`${btn} border border-slate-200 text-slate-600`}>Cancel</button>
              <button type="submit" disabled={eBusy} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}>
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
                "Immediately blocks this person from logging into B2B Portal, Manager Dashboard, and Store App.",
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
          ...(editing?.uid === client?.uid
            ? ["Because this is your own account, your current browser session will also sign out immediately."]
            : []),
        ]}
        confirmLabel="Reset Password & Sign Out All Sessions"
        onConfirm={executeUpdate}
        onClose={() => setConfirmPwResetOpen(false)}
      />
    </div>
  );
}
