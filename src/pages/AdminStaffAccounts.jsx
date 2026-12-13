import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { httpsCallable } from "firebase/functions";
import {
  FiCheckCircle,
  FiEdit2,
  FiEye,
  FiEyeOff,
  FiKey,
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
import { useHostelAuth } from "../context/HostelAuthContext";
import { functions } from "../firebase";

const call = (name, data) => httpsCallable(functions, name, { timeout: 60000 })(data).then((r) => r.data);

const ROLES = [
  { value: "admin", label: "Admin (Full B2B + Manager)", color: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  { value: "manager", label: "Manager (Manager Dashboard)", color: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  { value: "ops", label: "Operations Staff (B2B + Manager)", color: "bg-blue-50 text-blue-800 border-blue-200" },
  { value: "finance", label: "Finance (Money & Reports)", color: "bg-amber-50 text-amber-800 border-amber-200" },
  { value: "admin_viewer", label: "Read-only Admin Viewer", color: "bg-slate-100 text-slate-700 border-slate-200" },
  { value: "client", label: "B2B Client / Hostel Partner", color: "bg-purple-50 text-purple-800 border-purple-200" },
];

const roleMeta = (r) => ROLES.find((x) => x.value === r) || { value: r, label: r || "Staff", color: "bg-slate-100 text-slate-700 border-slate-200" };

const btn =
  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40";
const field =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:border-emerald-600";

function fmtDateTime(iso) {
  if (!iso) return "Never";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function genStrongPassword() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#!";
  let out = "Andes";
  for (let i = 0; i < 7; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

export default function AdminStaffAccounts() {
  const { client, logout } = useHostelAuth();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [staff, setStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [toast, setToast] = useState(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [cName, setCName] = useState("");
  const [cEmail, setCEmail] = useState("");
  const [cPassword, setCPassword] = useState("");
  const [cShowPw, setCShowPw] = useState(true);
  const [cRole, setCRole] = useState("manager");
  const [cPortals, setCPortals] = useState(["manager"]);
  const [cBusy, setCBusy] = useState(false);
  const [cErr, setCErr] = useState("");

  // Edit / Password modal
  const [editing, setEditing] = useState(null);
  const [eName, setEName] = useState("");
  const [eRole, setERole] = useState("manager");
  const [ePortals, setEPortals] = useState(["manager"]);
  const [eNewPw, setENewPw] = useState("");
  const [eBusy, setEBusy] = useState(false);
  const [eErr, setEErr] = useState("");

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const load = useCallback(async () => {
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

  useEffect(() => {
    load();
  }, [load]);

  const onSidebar = (key) => {
    if (key === "staff") return;
    navigate("/admin", { state: { tab: key } });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.filter((s) => {
      if (roleFilter !== "all" && s.role !== roleFilter) return false;
      if (!q) return true;
      return [s.name, s.email, s.role, s.uid, ...(s.portals || [])].join(" ").toLowerCase().includes(q);
    });
  }, [staff, search, roleFilter]);

  const stats = useMemo(() => {
    const active = staff.filter((s) => !s.disabled).length;
    const managerCount = staff.filter((s) => (s.portals || []).includes("manager") || s.role === "manager" || s.role === "admin").length;
    const adminCount = staff.filter((s) => s.role === "admin").length;
    return { total: staff.length, active, disabled: staff.length - active, managerCount, adminCount };
  }, [staff]);

  const togglePortal = (list, setList, p) => {
    setList((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));
  };

  const handleRolePreset = (nextRole, setRoleFn, setPortalsFn) => {
    setRoleFn(nextRole);
    if (nextRole === "admin" || nextRole === "ops") setPortalsFn(["b2b", "manager"]);
    else if (nextRole === "manager") setPortalsFn(["manager"]);
    else setPortalsFn(["b2b"]);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setCErr("");
    if (!cName.trim() || !cEmail.trim() || cPassword.length < 6) {
      setCErr("Enter name, valid email, and password (at least 6 characters).");
      return;
    }
    if (!cPortals.length) {
      setCErr("Select at least one portal (B2B Portal or Manager Dashboard).");
      return;
    }
    setCBusy(true);
    try {
      await call("adminCreateStaff", {
        name: cName.trim(),
        email: cEmail.trim().toLowerCase(),
        password: cPassword,
        role: cRole,
        portals: cPortals,
      });
      showToast("success", `Created account for ${cName.trim()} (${cEmail.trim().toLowerCase()}).`);
      setCreateOpen(false);
      setCName("");
      setCEmail("");
      setCPassword("");
      load();
    } catch (err) {
      setCErr(err?.message || "Could not create staff account.");
    }
    setCBusy(false);
  };

  const openEdit = (s) => {
    setEditing(s);
    setEName(s.name || "");
    setERole(s.role || "client");
    setEPortals(Array.isArray(s.portals) && s.portals.length ? s.portals : ["b2b"]);
    setENewPw("");
    setEErr("");
  };

  const handleUpdate = async (e) => {
    e.preventDefault();
    if (!editing) return;
    setEErr("");
    if (eNewPw && eNewPw.length < 6) {
      setEErr("New password must be at least 6 characters.");
      return;
    }
    setEBusy(true);
    try {
      await call("adminUpdateStaff", {
        uid: editing.uid,
        name: eName.trim(),
        role: eRole,
        portals: ePortals,
        ...(eNewPw ? { newPassword: eNewPw } : {}),
      });
      showToast("success", `Updated ${eName.trim() || editing.email}${eNewPw ? " & reset password" : ""}.`);
      setEditing(null);
      load();
    } catch (err) {
      setEErr(err?.message || "Could not update account.");
    }
    setEBusy(false);
  };

  const handleToggleDisable = async (s) => {
    const nextDisabled = !s.disabled;
    if (!window.confirm(`${nextDisabled ? "Disable" : "Re-enable"} login for ${s.name || s.email}?`)) return;
    try {
      await call("adminUpdateStaff", { uid: s.uid, disabled: nextDisabled });
      showToast("success", `${nextDisabled ? "Disabled" : "Enabled"} ${s.name || s.email}.`);
      load();
    } catch (err) {
      showToast("error", err?.message || "Could not update status.");
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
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
                Create individual logins with separate passwords for B2B Portal &amp; Manager Dashboard so every edit, wallet action, and deletion is tracked by person.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button type="button" disabled={loading} onClick={load} className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}>
              <FiRefreshCw className={loading ? "animate-spin" : ""} size={13} /> Refresh
            </button>
            <button
              type="button"
              onClick={() => {
                setCPassword(genStrongPassword());
                setCErr("");
                setCreateOpen(true);
              }}
              className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}
            >
              <FiPlus size={14} /> Add Staff Account
            </button>
          </div>
        </header>

        <div className="mx-auto w-full max-w-7xl space-y-5 p-6">
          {error && <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs font-semibold text-red-700">{error}</div>}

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
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Manager Portal Access</div>
              <div className="mt-1 text-2xl font-black text-indigo-700">{stats.managerCount}</div>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Disabled</div>
              <div className="mt-1 text-2xl font-black text-slate-500">{stats.disabled}</div>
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
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-500">No matching staff accounts.</td></tr>
                ) : filtered.map((s) => {
                  const rm = roleMeta(s.role);
                  return (
                    <tr key={s.uid} className={`hover:bg-slate-50/70 ${s.disabled ? "opacity-55" : ""}`}>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{s.name || "Unnamed"}</div>
                        <div className="text-[11px] text-slate-500">{s.email}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${rm.color}`}>
                          {rm.value}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap gap-1">
                          {(s.portals || []).includes("b2b") && <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">B2B Portal</span>}
                          {(s.portals || []).includes("manager") && <span className="rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-700">Manager Dashboard</span>}
                        </div>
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
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </main>

      {/* Create Staff Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={() => !cBusy && setCreateOpen(false)}>
          <form onSubmit={handleCreate} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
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
              <select className={field} value={cRole} onChange={(e) => handleRolePreset(e.target.value, setCRole, setCPortals)}>
                {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Portal Access</label>
              <div className="flex gap-3 text-xs font-semibold text-slate-700">
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={cPortals.includes("b2b")} onChange={() => togglePortal(cPortals, setCPortals, "b2b")} />
                  B2B Portal
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={cPortals.includes("manager")} onChange={() => togglePortal(cPortals, setCPortals, "manager")} />
                  Manager Dashboard
                </label>
              </div>
            </div>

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
          <form onSubmit={handleUpdate} className="w-full max-w-md space-y-4 rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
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
              <select className={field} value={eRole} onChange={(e) => handleRolePreset(e.target.value, setERole, setEPortals)}>
                {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-slate-500">Portal Access</label>
              <div className="flex gap-3 text-xs font-semibold text-slate-700">
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={ePortals.includes("b2b")} onChange={() => togglePortal(ePortals, setEPortals, "b2b")} />
                  B2B Portal
                </label>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-2">
                  <input type="checkbox" checked={ePortals.includes("manager")} onChange={() => togglePortal(ePortals, setEPortals, "manager")} />
                  Manager Dashboard
                </label>
              </div>
            </div>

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
    </div>
  );
}
