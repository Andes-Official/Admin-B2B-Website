import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  onSnapshot,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiCheck,
  FiCheckCircle,
  FiCopy,
  FiEdit2,
  FiGift,
  FiLink2,
  FiMail,
  FiMenu,
  FiPause,
  FiPhone,
  FiPlay,
  FiPlus,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiSlash,
  FiTrash2,
  FiTruck,
  FiUser,
  FiUserCheck,
  FiUsers,
  FiX,
  FiZap,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { db, functions } from "../firebase";
import { logStaffActivity } from "../utils/staffActivityLog";

const LOGGED_STAFF_CALLS = new Set([
  "adminUpsertStaffDirectory",
  "adminGenerateStaffBenefitCoupon",
  "adminManageStaffBenefit",
  "adminRemoveStaffDirectory",
]);
const call = (name, data) =>
  httpsCallable(functions, name, { timeout: 60000 })(data).then((r) => {
    if (LOGGED_STAFF_CALLS.has(name)) {
      logStaffActivity({
        action: name.replace(/^admin/, "").replace(/([A-Z])/g, "_$1").toLowerCase().replace(/^_/, ""),
        details: `${name}: ${data?.name || data?.staffId || data?.customerPhone || ""} ${data?.action ? `(${data.action})` : ""}`.trim(),
        metadata: { fn: name, staffId: data?.staffId || r.data?.staffId || "", action: data?.action || "", code: r.data?.code || "" },
      });
    }
    return r.data;
  });

const fieldCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-800 outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-100";
const labelCls = "mb-1 block text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500";
const btnCls =
  "inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40";

function normName(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/\b(kanojiya|kumar|upadhya|birajdar|gorli|singh|gupta|nayak)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function normFirstWord(s) {
  return String(s || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, "")
    .split(/\s+/)[0] || "";
}

function phone10(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  return d.length >= 10 ? d.slice(-10) : "";
}

function fmtDate(val) {
  if (!val) return "—";
  const d = typeof val?.toDate === "function" ? val.toDate() : new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function isEmployeePortalAccount(u) {
  if (!u) return false;
  const r = String(u.role || "").trim().toLowerCase();
  if (!r) return false; // skips partner-only docs like Ankit@andes.co.in (partnernames, no role)
  if (r === "client" || r === "admin_viewer") return false;
  return true;
}

const BENEFIT_META = {
  active: { label: "Active · ₹0 Unlimited", cls: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  coupon_issued: { label: "Coupon Issued", cls: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  paused: { label: "Paused", cls: "bg-amber-50 text-amber-800 border-amber-200" },
  revoked: { label: "Revoked", cls: "bg-rose-50 text-rose-700 border-rose-200" },
  none: { label: "Not Assigned", cls: "bg-slate-100 text-slate-600 border-slate-200" },
};

const ROLE_COLORS = {
  admin: "bg-emerald-50 text-emerald-800 border-emerald-200",
  developer: "bg-violet-50 text-violet-800 border-violet-200",
  manager: "bg-indigo-50 text-indigo-800 border-indigo-200",
  ops: "bg-blue-50 text-blue-800 border-blue-200",
  finance: "bg-amber-50 text-amber-800 border-amber-200",
};

const EMPTY_FORM = {
  staffId: "",
  name: "",
  designation: "",
  department: "",
  staffPhone: "",
  personalEmail: "",
  notes: "",
  linkedStaffAccountUid: "",
  linkedWorkerId: "",
  linkedRiderIds: [],
  customerPhone: "",
  customerUid: "",
  customerName: "",
  customerEmail: "",
  status: "active",
};

export default function AdminStaffs() {
  const { client, logout, hasAdminPermissions, permissions } = useHostelAuth();
  const navigate = useNavigate();

  const canDelete = Boolean(
    hasAdminPermissions ||
      client?.role === "admin" ||
      client?.role === "developer" ||
      permissions?.canDelete
  );

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [filter, setFilter] = useUrlState("filter", "all");
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState(null);
  const [copiedKey, setCopiedKey] = useState("");

  // Live collections
  const [directoryDocs, setDirectoryDocs] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [riders, setRiders] = useState([]);
  const [coupons, setCoupons] = useState([]);
  const [portalStaff, setPortalStaff] = useState([]);
  const [loading, setLoading] = useState(true);
  const [autoLinking, setAutoLinking] = useState(false);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState("");
  const [showArchivedRiders, setShowArchivedRiders] = useState(false);

  // Customer lookup & coupon state inside modal
  const [custLookupBusy, setCustLookupBusy] = useState(false);
  const [custLookupResult, setCustLookupResult] = useState(null);
  const [customCode, setCustomCode] = useState("");
  const [couponNote, setCouponNote] = useState("");
  const [benefitBusy, setBenefitBusy] = useState(false);

  // Confirmations
  const [removeTarget, setRemoveTarget] = useState(null);
  const [revokeBenefitTarget, setRevokeBenefitTarget] = useState(null);
  const [directActivateTarget, setDirectActivateTarget] = useState(null);
  const [revokeOnRemove, setRevokeOnRemove] = useState(true);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4500);
  }, []);

  const copyText = useCallback((key, text, label = "Copied") => {
    if (!text) return;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    showToast("success", label);
    setTimeout(() => setCopiedKey(""), 2000);
  }, [showToast]);

  const loadPortalStaff = useCallback(async () => {
    try {
      const res = await call("adminListStaff", {});
      setPortalStaff((res?.staff || []).filter(isEmployeePortalAccount));
    } catch (err) {
      console.warn("adminListStaff warning:", err?.message || err);
    }
  }, []);

  useEffect(() => {
    loadPortalStaff();
    let readyCount = 0;
    const markReady = () => {
      readyCount += 1;
      if (readyCount >= 3) setLoading(false);
    };
    const u1 = onSnapshot(
      collection(db, "staff_directory"),
      (snap) => {
        setDirectoryDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        markReady();
      },
      () => markReady()
    );
    const u2 = onSnapshot(
      collection(db, "salary_workers"),
      (snap) => {
        setWorkers(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        markReady();
      },
      () => markReady()
    );
    const u3 = onSnapshot(
      collection(db, "riders"),
      (snap) => {
        setRiders(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        markReady();
      },
      () => markReady()
    );
    const u4 = onSnapshot(
      collection(db, "employee_benefit_coupons"),
      (snap) => {
        setCoupons(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      () => {}
    );
    return () => {
      u1();
      u2();
      u3();
      u4();
    };
  }, [loadPortalStaff]);

  const portalByUid = useMemo(
    () => new Map(portalStaff.map((p) => [p.uid || p.id, p])),
    [portalStaff]
  );
  const workerById = useMemo(
    () => new Map(workers.map((w) => [w.id, w])),
    [workers]
  );
  const riderById = useMemo(
    () => new Map(riders.map((r) => [r.id, r])),
    [riders]
  );
  const couponsByStaffId = useMemo(() => {
    const m = new Map();
    for (const c of coupons) {
      const sid = c.staffId;
      if (!sid) continue;
      if (!m.has(sid)) m.set(sid, []);
      m.get(sid).push(c);
    }
    for (const [, list] of m.entries()) {
      list.sort((a, b) => {
        const at = a.createdAt?.toMillis?.() || 0;
        const bt = b.createdAt?.toMillis?.() || 0;
        return bt - at;
      });
    }
    return m;
  }, [coupons]);

  // Build unified employee list: all non-removed staff_directory records + any unlinked portal staff, dark store workers, or active riders
  const unifiedStaff = useMemo(() => {
    const activeDir = directoryDocs.filter((d) => !d.removed && d.status !== "removed");
    const removedPortalUids = new Set(
      directoryDocs.filter((d) => d.removed && d.linkedStaffAccountUid).map((d) => d.linkedStaffAccountUid)
    );
    const removedWorkerIds = new Set(
      directoryDocs.filter((d) => d.removed && d.linkedWorkerId).map((d) => d.linkedWorkerId)
    );
    const removedRiderIds = new Set(
      directoryDocs.flatMap((d) => (d.removed && Array.isArray(d.linkedRiderIds) ? d.linkedRiderIds : []))
    );

    const claimedPortal = new Set();
    const claimedWorkers = new Set();
    const claimedRiders = new Set();

    const rows = activeDir.map((d) => {
      if (d.linkedStaffAccountUid) claimedPortal.add(d.linkedStaffAccountUid);
      if (d.linkedWorkerId) claimedWorkers.add(d.linkedWorkerId);
      const rIds = Array.isArray(d.linkedRiderIds) ? d.linkedRiderIds.filter(Boolean) : [];
      rIds.forEach((rid) => claimedRiders.add(rid));
      const portal = d.linkedStaffAccountUid ? portalByUid.get(d.linkedStaffAccountUid) || null : null;
      const worker = d.linkedWorkerId ? workerById.get(d.linkedWorkerId) || null : null;
      const linkedRiders = rIds.map((rid) => riderById.get(rid)).filter(Boolean);
      const staffCoupons = couponsByStaffId.get(d.staffId || d.id) || [];
      return {
        staffId: d.staffId || d.id,
        persisted: true,
        ...d,
        linkedRiderIds: rIds,
        portal,
        worker,
        linkedRiders,
        staffCoupons,
        benefitStatus: d.benefitStatus || "none",
      };
    });

    // Surface unlinked portal staff accounts (non-client, non-admin_viewer)
    for (const p of portalStaff) {
      const uid = p.uid || p.id;
      if (!uid || claimedPortal.has(uid) || removedPortalUids.has(uid)) continue;
      rows.push({
        staffId: "",
        persisted: false,
        name: p.name || p.email || uid,
        designation: p.role ? p.role.charAt(0).toUpperCase() + p.role.slice(1) : "Staff",
        department: "Admin / Portal",
        staffPhone: "",
        personalEmail: "",
        linkedStaffAccountUid: uid,
        linkedWorkerId: p.linkedWorkerId || "",
        linkedRiderIds: [],
        customerPhone: "",
        portal: p,
        worker: p.linkedWorkerId ? workerById.get(p.linkedWorkerId) || null : null,
        linkedRiders: [],
        staffCoupons: [],
        benefitStatus: "none",
      });
      if (p.linkedWorkerId) claimedWorkers.add(p.linkedWorkerId);
    }

    // Surface unlinked dark store workers
    for (const w of workers) {
      if (claimedWorkers.has(w.id) || removedWorkerIds.has(w.id)) continue;
      rows.push({
        staffId: "",
        persisted: false,
        name: w.name || w.id,
        designation: w.role || "Store Worker",
        department: "Dark Store",
        staffPhone: w.phone || "",
        personalEmail: "",
        linkedStaffAccountUid: "",
        linkedWorkerId: w.id,
        linkedRiderIds: [],
        customerPhone: "",
        portal: null,
        worker: w,
        linkedRiders: [],
        staffCoupons: [],
        benefitStatus: "none",
      });
    }

    // Surface unlinked active real riders (exclude generic test/manager placeholders)
    for (const r of riders) {
      if (r.removedAt || r.isActive === false || claimedRiders.has(r.id) || removedRiderIds.has(r.id)) continue;
      const email = String(r.email || "").toLowerCase();
      if (email === "rider@andes.co.in" || email === "andesrider1@gmail.com" || email === "testing@andes.co.in") continue;
      rows.push({
        staffId: "",
        persisted: false,
        name: r.name || r.email || r.id,
        designation: "Delivery Rider",
        department: "Fleet",
        staffPhone: r.phone || r.mobile || "",
        personalEmail: "",
        linkedStaffAccountUid: "",
        linkedWorkerId: r.linkedWorkerId || "",
        linkedRiderIds: [r.id],
        customerPhone: "",
        portal: null,
        worker: r.linkedWorkerId ? workerById.get(r.linkedWorkerId) || null : null,
        linkedRiders: [r],
        staffCoupons: [],
        benefitStatus: "none",
      });
    }

    rows.sort((a, b) => {
      const rank = (x) =>
        x.benefitStatus === "active" ? 0 : x.benefitStatus === "coupon_issued" ? 1 : x.persisted ? 2 : 3;
      return rank(a) - rank(b) || String(a.name || "").localeCompare(String(b.name || ""));
    });
    return rows;
  }, [directoryDocs, portalStaff, workers, riders, portalByUid, workerById, riderById, couponsByStaffId]);

  const unlinkedCount = useMemo(
    () => unifiedStaff.filter((s) => !s.persisted).length,
    [unifiedStaff]
  );

  const kpis = useMemo(() => {
    const total = unifiedStaff.length;
    const multiRole = unifiedStaff.filter((s) => {
      const count = (s.linkedStaffAccountUid ? 1 : 0) + (s.linkedWorkerId ? 1 : 0) + (s.linkedRiderIds?.length ? 1 : 0);
      return count >= 2;
    }).length;
    const activeBenefits = unifiedStaff.filter((s) => s.benefitStatus === "active").length;
    const issuedCoupons = coupons.filter((c) => c.status === "issued").length;
    return { total, multiRole, activeBenefits, issuedCoupons };
  }, [unifiedStaff, coupons]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedStaff.filter((s) => {
      if (filter === "active_benefit" && s.benefitStatus !== "active") return false;
      if (filter === "coupon_issued" && s.benefitStatus !== "coupon_issued") return false;
      if (filter === "paused_revoked" && !["paused", "revoked"].includes(s.benefitStatus)) return false;
      if (filter === "portal" && !s.linkedStaffAccountUid) return false;
      if (filter === "worker" && !s.linkedWorkerId) return false;
      if (filter === "rider" && !(s.linkedRiderIds?.length > 0)) return false;
      if (filter === "unlinked" && s.persisted) return false;
      if (!q) return true;
      const hay = [
        s.name,
        s.designation,
        s.department,
        s.staffPhone,
        s.personalEmail,
        s.customerPhone,
        s.customerName,
        s.benefitCouponCode,
        s.portal?.email,
        s.portal?.role,
        s.worker?.name,
        s.worker?.role,
        ...(s.linkedRiders || []).map((r) => `${r.name || ""} ${r.email || ""} ${r.phone || ""}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [unifiedStaff, filter, search]);

  const openAddModal = () => {
    setForm(EMPTY_FORM);
    setCustLookupResult(null);
    setCustomCode("");
    setCouponNote("");
    setFormErr("");
    setModalOpen(true);
  };

  const openEditModal = (row) => {
    setForm({
      staffId: row.staffId || "",
      name: row.name || "",
      designation: row.designation || "",
      department: row.department || "",
      staffPhone: row.staffPhone || "",
      personalEmail: row.personalEmail || "",
      notes: row.notes || "",
      linkedStaffAccountUid: row.linkedStaffAccountUid || "",
      linkedWorkerId: row.linkedWorkerId || "",
      linkedRiderIds: Array.isArray(row.linkedRiderIds) ? [...row.linkedRiderIds] : [],
      customerPhone: row.customerPhone || "",
      customerUid: row.customerUid || "",
      customerName: row.customerName || "",
      customerEmail: row.customerEmail || "",
      status: row.status || "active",
    });
    setCustLookupResult(null);
    setCustomCode("");
    setCouponNote("");
    setFormErr("");
    setModalOpen(true);
  };

  const activeModalRow = useMemo(() => {
    if (!form.staffId) return null;
    return unifiedStaff.find((s) => s.staffId === form.staffId) || null;
  }, [form.staffId, unifiedStaff]);

  const handleSaveStaff = async (e) => {
    e?.preventDefault?.();
    if (!form.name.trim()) {
      setFormErr("Staff name is required.");
      return;
    }
    setSaving(true);
    setFormErr("");
    try {
      const res = await call("adminUpsertStaffDirectory", {
        ...form,
        linkedRiderIds: form.linkedRiderIds || [],
      });
      if (res?.staffId) {
        setForm((prev) => ({ ...prev, staffId: res.staffId }));
      }
      showToast("success", `Saved ${form.name.trim()} and synced account links.`);
      if (!form.staffId) {
        // Keep modal open so admin can immediately generate coupon for the newly saved staff
      }
    } catch (err) {
      setFormErr(err?.message || "Could not save staff member.");
    } finally {
      setSaving(false);
    }
  };

  const handleAutoLinkAll = async () => {
    const unlinked = unifiedStaff.filter((s) => !s.persisted);
    if (unlinked.length === 0) {
      showToast("info", "Every staff account is already in the directory.");
      return;
    }
    setAutoLinking(true);
    let saved = 0;
    try {
      const activeRidersList = riders.filter((r) => !r.removedAt && r.isActive !== false);
      // Track already-claimed workers & riders so auto-linking never collides or double-links
      const claimedWorkerIds = new Set(
        directoryDocs.filter((d) => !d.removed && d.linkedWorkerId).map((d) => d.linkedWorkerId)
      );
      const claimedRiderIds = new Set(
        directoryDocs.flatMap((d) => (!d.removed && Array.isArray(d.linkedRiderIds) ? d.linkedRiderIds : []))
      );
      for (const row of unlinked) {
        if (row.linkedWorkerId) claimedWorkerIds.add(row.linkedWorkerId);
        (row.linkedRiderIds || []).forEach((id) => claimedRiderIds.add(id));
      }

      const normFull = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
      const workerFirstWordCounts = new Map();
      workers.forEach((w) => {
        const wf = normFirstWord(w.name);
        if (wf && wf.length >= 4) workerFirstWordCounts.set(wf, (workerFirstWordCounts.get(wf) || 0) + 1);
      });
      const riderFirstWordCounts = new Map();
      activeRidersList.forEach((r) => {
        const rf = normFirstWord(r.name);
        if (rf && rf.length >= 4) riderFirstWordCounts.set(rf, (riderFirstWordCounts.get(rf) || 0) + 1);
      });

      for (const row of unlinked) {
        let matchedWorkerId = row.linkedWorkerId || "";
        let matchedRiderIds = [...(row.linkedRiderIds || [])];
        const full = normFull(row.name);
        const first = normFirstWord(row.name);
        const rPhone = phone10(row.staffPhone);

        if (!matchedWorkerId && (rPhone || full)) {
          const wHit =
            (rPhone && workers.find((w) => !claimedWorkerIds.has(w.id) && phone10(w.phone) === rPhone)) ||
            (full && workers.find((w) => !claimedWorkerIds.has(w.id) && normFull(w.name) === full)) ||
            (first && first.length >= 4 && workerFirstWordCounts.get(first) === 1
              ? workers.find((w) => !claimedWorkerIds.has(w.id) && normFirstWord(w.name) === first)
              : null);
          if (wHit) {
            matchedWorkerId = wHit.id;
            claimedWorkerIds.add(wHit.id);
          }
        }
        if (matchedRiderIds.length === 0 && (rPhone || full)) {
          const rHit =
            (rPhone && activeRidersList.find((r) => !claimedRiderIds.has(r.id) && phone10(r.phone || r.mobile) === rPhone)) ||
            (full && activeRidersList.find((r) => !claimedRiderIds.has(r.id) && normFull(r.name) === full)) ||
            (first && first.length >= 4 && riderFirstWordCounts.get(first) === 1
              ? activeRidersList.find((r) => !claimedRiderIds.has(r.id) && normFirstWord(r.name) === first)
              : null);
          if (rHit && !matchedRiderIds.includes(rHit.id)) {
            matchedRiderIds.push(rHit.id);
            claimedRiderIds.add(rHit.id);
          }
        }

        await call("adminUpsertStaffDirectory", {
          name: row.name,
          designation: row.designation || "",
          department: row.department || "",
          staffPhone: row.staffPhone || "",
          personalEmail: row.personalEmail || "",
          linkedStaffAccountUid: row.linkedStaffAccountUid || "",
          linkedWorkerId: matchedWorkerId,
          linkedRiderIds: matchedRiderIds,
        });
        saved += 1;
      }
      showToast("success", `Auto-linked and saved ${saved} staff member(s).`);
    } catch (err) {
      showToast("error", err?.message || "Auto-link ran into an issue.");
    } finally {
      setAutoLinking(false);
    }
  };

  const handleLookupCustomer = async () => {
    const raw = form.customerPhone.trim();
    if (phone10(raw).length !== 10) {
      setFormErr("Enter a valid 10-digit personal customer phone number to look up.");
      return;
    }
    setCustLookupBusy(true);
    setFormErr("");
    setCustLookupResult(null);
    try {
      const res = await call("adminLookupSubscriptionCustomer", { query: raw });
      const hits = Array.isArray(res?.customers)
        ? res.customers
        : Array.isArray(res?.matches)
          ? res.matches
          : [];
      if (hits.length > 0) {
        const hit =
          hits.find((c) => c.hasAuthAccount && c.subscription?.active) ||
          hits.find((c) => c.hasAuthAccount) ||
          hits[0];
        setCustLookupResult({ found: true, customer: hit, matches: hits });
        setForm((prev) => ({
          ...prev,
          customerUid: hit.uid || "",
          customerName: hit.name || prev.customerName,
          customerEmail: hit.email || prev.customerEmail,
          customerPhone: hit.phone || prev.customerPhone,
        }));
      } else {
        setCustLookupResult({ found: false, matches: [] });
        setForm((prev) => ({ ...prev, customerUid: "" }));
      }
    } catch (err) {
      setFormErr(err?.message || "Could not look up customer.");
    } finally {
      setCustLookupBusy(false);
    }
  };

  const ensurePersistedStaffId = async () => {
    if (form.staffId) return form.staffId;
    if (!form.name.trim()) throw new Error("Enter the staff member's name first.");
    const res = await call("adminUpsertStaffDirectory", {
      ...form,
      linkedRiderIds: form.linkedRiderIds || [],
    });
    if (!res?.staffId) throw new Error("Could not save staff record.");
    setForm((prev) => ({ ...prev, staffId: res.staffId }));
    return res.staffId;
  };

  const handleGenerateCoupon = async () => {
    if (phone10(form.customerPhone).length !== 10) {
      setFormErr("Enter a valid 10-digit personal customer phone number (kept separate from staff/rider phone).");
      return;
    }
    setBenefitBusy(true);
    setFormErr("");
    try {
      const sid = await ensurePersistedStaffId();
      const res = await call("adminGenerateStaffBenefitCoupon", {
        staffId: sid,
        customerPhone: form.customerPhone.trim(),
        customerUid: form.customerUid || undefined,
        customCode: customCode.trim() || undefined,
        note: couponNote.trim() || undefined,
      });
      setCustomCode("");
      setCouponNote("");
      showToast("success", `Generated one-time coupon ${res.code} locked to ${res.allowedPhone}`);
    } catch (err) {
      setFormErr(err?.message || "Could not generate benefit coupon.");
    } finally {
      setBenefitBusy(false);
    }
  };

  const handleBenefitAction = async (staffId, action, reason = "", explicitCustomer = null) => {
    setBenefitBusy(true);
    setFormErr("");
    try {
      const payload = { staffId, action, reason };
      // Only send customer phone/uid when explicitly provided (e.g. direct_activate from modal)
      // so quick Pause/Resume/Revoke from table/mobile rows never send stale modal form values.
      if (explicitCustomer) {
        if (explicitCustomer.phone) payload.customerPhone = explicitCustomer.phone;
        if (explicitCustomer.uid) payload.customerUid = explicitCustomer.uid;
      }
      await call("adminManageStaffBenefit", payload);
      const labels = {
        pause: "Employee Benefit paused.",
        resume: "Employee Benefit resumed.",
        revoke: "Employee Benefit & coupons revoked.",
        direct_activate: "Employee Benefit activated (₹0 unlimited).",
      };
      showToast("success", labels[action] || "Benefit updated.");
    } catch (err) {
      const msg = err?.message || "Could not update Employee Benefit.";
      setFormErr(msg);
      showToast("error", msg);
      throw err;
    } finally {
      setBenefitBusy(false);
    }
  };

  const handleRemoveConfirm = async (reason) => {
    if (!removeTarget) return;
    await call("adminRemoveStaffDirectory", {
      staffId: removeTarget.staffId,
      reason,
      revokeBenefit: revokeOnRemove,
    });
    showToast("success", `Removed ${removeTarget.name} from Staffs directory.`);
    setRemoveTarget(null);
    if (modalOpen && form.staffId === removeTarget.staffId) {
      setModalOpen(false);
    }
  };

  const toggleRiderLink = (riderId) => {
    setForm((prev) => {
      const list = Array.isArray(prev.linkedRiderIds) ? prev.linkedRiderIds : [];
      return {
        ...prev,
        linkedRiderIds: list.includes(riderId)
          ? list.filter((id) => id !== riderId)
          : [...list, riderId],
      };
    });
  };

  const whatsappShareText = (name, code, phone) =>
    `Hi ${name}, your Andes Employee Benefit code is ${code}.\n\nOpen https://andes.co.in/dashboard/subscriptions, sign in with ${phone}, and enter ${code} in "Have an Employee Benefit code?" to activate unlimited ₹0 laundry & dry cleaning orders.\n\n(If using the Andes mobile app, tapping Apply activates it right away, no need to tap Pay, just reopen the screen.)`;

  const availableRiders = useMemo(() => {
    const list = riders.filter((r) => {
      if (showArchivedRiders) return true;
      if (form.linkedRiderIds?.includes(r.id)) return true;
      return !r.removedAt && r.isActive !== false;
    });
    return [...list].sort((a, b) => {
      const actA = a.isActive !== false && !a.removedAt ? 0 : 1;
      const actB = b.isActive !== false && !b.removedAt ? 0 : 1;
      return actA - actB || String(a.name || "").localeCompare(String(b.name || ""));
    });
  }, [riders, showArchivedRiders, form.linkedRiderIds]);

  const onSidebar = (key) => {
    if (key === "staffs") return;
    navigate("/admin", { state: { initialTab: key } });
  };

  const filterChips = [
    ["all", `All (${kpis.total})`],
    ["active_benefit", `Active Benefit (${kpis.activeBenefits})`],
    ["coupon_issued", `Coupon Issued`],
    ["paused_revoked", `Paused / Revoked`],
    ["portal", "Portal Staff"],
    ["worker", "Dark Store"],
    ["rider", "Riders"],
    ...(unlinkedCount > 0 ? [["unlinked", `Unsaved (${unlinkedCount})`]] : []),
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      <AdminSidebar
        activeTab="staffs"
        setActiveTab={onSidebar}
        user={client}
        onLogout={logout}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className={`min-h-screen pb-24 transition-all lg:pb-8 ${collapsed ? "lg:pl-16" : "lg:pl-[218px]"}`}>
        {/* Sticky Header */}
        <header className="sticky top-0 z-30 border-b border-[var(--border-hairline)] bg-[var(--bg-topbar)] px-4 py-3.5 backdrop-blur-md sm:px-6">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2 text-[var(--text-primary)] hover:bg-[var(--bg-surface-2)] lg:hidden"
                aria-label="Open menu"
              >
                <FiMenu size={18} />
              </button>
              <div>
                <h1 className="font-display text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
                  Staffs &amp; Employee Benefits
                </h1>
                <p className="text-xs font-medium text-[var(--text-muted)]">
                  Unified employee directory linking Portal, Dark Store &amp; Rider accounts with one-time ₹0 unlimited benefit coupons
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {unlinkedCount > 0 && (
                <button
                  type="button"
                  disabled={autoLinking}
                  onClick={handleAutoLinkAll}
                  className={`${btnCls} border border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100`}
                >
                  <FiLink2 size={14} /> {autoLinking ? "Linking..." : `Auto-Link (${unlinkedCount})`}
                </button>
              )}
              <button
                type="button"
                onClick={loadPortalStaff}
                className={`${btnCls} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
              >
                <FiRefreshCw size={13} /> Refresh
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className={`${btnCls} bg-[#112d25] text-[#bceb90] hover:bg-[#1b463a]`}
              >
                <FiPlus size={14} /> Add Staff
              </button>
            </div>
          </div>
        </header>

        <div className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total Staff</p>
              <p className="mt-1 text-2xl font-black text-slate-900">{kpis.total}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">Clients &amp; viewers excluded</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Linked Multi-Role</p>
              <p className="mt-1 text-2xl font-black text-indigo-700">{kpis.multiRole}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">Portal + Worker / Rider</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active Benefits</p>
              <p className="mt-1 text-2xl font-black text-emerald-700">{kpis.activeBenefits}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">Unlimited ₹0 active now</p>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Unused Coupons</p>
              <p className="mt-1 text-2xl font-black text-amber-700">{kpis.issuedCoupons}</p>
              <p className="mt-0.5 text-[11px] text-slate-500">Phone-locked &amp; ready</p>
            </div>
          </div>

          {/* Search & Filter Bar */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="relative">
              <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by staff name, phone, personal email, rider/worker account, or coupon code..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs font-medium text-slate-800 outline-none focus:border-emerald-600 focus:bg-white"
              />
            </div>
            <div className="flex flex-wrap gap-1.5">
              {filterChips.map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-full px-3 py-1 text-[11.5px] font-bold transition ${
                    filter === key
                      ? "bg-[#112d25] text-[#bceb90]"
                      : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Desktop Table (lg+) */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:block">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Staff Member</th>
                  <th className="px-4 py-3">Linked Accounts</th>
                  <th className="px-4 py-3">Work Phone / Personal Email</th>
                  <th className="px-4 py-3">Customer Account (Separate)</th>
                  <th className="px-4 py-3">Employee Benefit</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center font-semibold text-slate-400">
                      Loading staff directory...
                    </td>
                  </tr>
                ) : filteredStaff.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center font-semibold text-slate-400">
                      No staff match this filter.
                    </td>
                  </tr>
                ) : (
                  filteredStaff.map((row) => {
                    const bm = BENEFIT_META[row.benefitStatus] || BENEFIT_META.none;
                    return (
                      <tr key={row.staffId || `${row.linkedStaffAccountUid}_${row.linkedWorkerId}_${row.linkedRiderIds?.join("_")}`} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-slate-900">{row.name}</span>
                            {!row.persisted && (
                              <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">
                                Unsaved
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] font-medium text-slate-500">
                            {[row.designation, row.department].filter(Boolean).join(" · ") || "Team Member"}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-wrap gap-1">
                            {row.portal && (
                              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-bold ${ROLE_COLORS[row.portal.role] || "bg-slate-100 text-slate-700 border-slate-200"}`}>
                                <FiShield size={10} /> {row.portal.role}
                              </span>
                            )}
                            {row.worker && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10.5px] font-bold text-teal-800">
                                <FiUserCheck size={10} /> Store: {row.worker.name}
                              </span>
                            )}
                            {(row.linkedRiders || []).map((r) => (
                              <span key={r.id} className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10.5px] font-bold text-sky-800">
                                <FiTruck size={10} /> Rider: {r.name || r.email}
                              </span>
                            ))}
                            {!row.portal && !row.worker && !(row.linkedRiders?.length > 0) && (
                              <span className="text-[11px] text-slate-400">No linked logins</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="space-y-0.5 text-[11.5px]">
                            <div className="flex items-center gap-1.5 font-semibold text-slate-700">
                              <FiPhone size={11} className="text-slate-400" />
                              <span>{row.staffPhone || "—"}</span>
                            </div>
                            <div className="flex items-center gap-1.5 text-slate-600">
                              <FiMail size={11} className="text-slate-400" />
                              <span className="truncate max-w-[180px]">{row.personalEmail || "—"}</span>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          {row.customerPhone ? (
                            <div>
                              <div className="font-mono text-[11.5px] font-bold text-slate-800">{row.customerPhone}</div>
                              {row.customerName && (
                                <div className="text-[10.5px] text-slate-500">{row.customerName}</div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">Not set yet</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-col items-start gap-1">
                            <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold ${bm.cls}`}>
                              {row.benefitStatus === "active" && <FiCheckCircle size={10} />}
                              {row.benefitStatus === "coupon_issued" && <FiGift size={10} />}
                              {row.benefitStatus === "paused" && <FiPause size={10} />}
                              {row.benefitStatus === "revoked" && <FiSlash size={10} />}
                              {bm.label}
                            </span>
                            {row.benefitCouponCode && (
                              <button
                                type="button"
                                onClick={() => copyText(row.benefitCouponCode, row.benefitCouponCode, `Copied ${row.benefitCouponCode}`)}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-[10.5px] font-bold text-slate-800 hover:bg-slate-200"
                              >
                                {row.benefitCouponCode}
                                {copiedKey === row.benefitCouponCode ? <FiCheck size={10} className="text-emerald-600" /> : <FiCopy size={10} />}
                              </button>
                            )}
                            {row.benefitStatus === "paused" && (row.benefitPausedReason || row.benefitPausedAt) && (
                              <div className="text-[10px] text-amber-800">
                                Paused{row.benefitPausedAt ? ` ${fmtDate(row.benefitPausedAt)}` : ""}{row.benefitPausedReason ? ` · ${row.benefitPausedReason}` : ""}
                              </div>
                            )}
                            {row.benefitStatus === "revoked" && (row.benefitRevokedReason || row.benefitRevokedAt) && (
                              <div className="text-[10px] text-rose-700">
                                Revoked{row.benefitRevokedAt ? ` ${fmtDate(row.benefitRevokedAt)}` : ""}{row.benefitRevokedReason ? ` · ${row.benefitRevokedReason}` : ""}
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3.5 text-right align-top">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditModal(row)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#112d25] px-2.5 py-1.5 text-[11px] font-bold text-[#bceb90] hover:bg-[#1b463a]"
                            >
                              <FiEdit2 size={11} /> Manage
                            </button>
                            {row.persisted && row.benefitStatus === "active" && (
                              <button
                                type="button"
                                disabled={benefitBusy}
                                onClick={() => handleBenefitAction(row.staffId, "pause")}
                                className="rounded-lg border border-amber-200 bg-amber-50 p-1.5 text-amber-800 hover:bg-amber-100"
                                title="Pause Employee Benefit"
                              >
                                <FiPause size={13} />
                              </button>
                            )}
                            {row.persisted && row.benefitStatus === "paused" && (
                              <button
                                type="button"
                                disabled={benefitBusy}
                                onClick={() => handleBenefitAction(row.staffId, "resume")}
                                className="rounded-lg border border-emerald-200 bg-emerald-50 p-1.5 text-emerald-700 hover:bg-emerald-100"
                                title="Resume Employee Benefit"
                              >
                                <FiPlay size={13} />
                              </button>
                            )}
                            {row.persisted && canDelete && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRevokeOnRemove(true);
                                  setRemoveTarget(row);
                                }}
                                className="rounded-lg border border-rose-200 bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                                title="Remove staff member"
                              >
                                <FiTrash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile Cards (< lg) */}
          <div className="space-y-3 lg:hidden">
            {loading ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs font-semibold text-slate-400">
                Loading staff directory...
              </div>
            ) : filteredStaff.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs font-semibold text-slate-400">
                No staff match this filter.
              </div>
            ) : (
              filteredStaff.map((row) => {
                const bm = BENEFIT_META[row.benefitStatus] || BENEFIT_META.none;
                return (
                  <div
                    key={row.staffId || `${row.linkedStaffAccountUid}_${row.linkedWorkerId}_${row.linkedRiderIds?.join("_")}`}
                    className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-extrabold text-slate-900">{row.name}</h3>
                          {!row.persisted && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">
                              Unsaved
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] font-medium text-slate-500">
                          {[row.designation, row.department].filter(Boolean).join(" · ") || "Team Member"}
                        </p>
                      </div>
                      <span className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${bm.cls}`}>
                        {bm.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1">
                      {row.portal && (
                        <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${ROLE_COLORS[row.portal.role] || "bg-slate-100 text-slate-700 border-slate-200"}`}>
                          <FiShield size={10} /> {row.portal.role}
                        </span>
                      )}
                      {row.worker && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                          <FiUserCheck size={10} /> {row.worker.name}
                        </span>
                      )}
                      {(row.linkedRiders || []).map((r) => (
                        <span key={r.id} className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[10px] font-bold text-sky-800">
                          <FiTruck size={10} /> {r.name || r.email}
                        </span>
                      ))}
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-2.5 text-[11px]">
                      <div>
                        <span className="block text-[9.5px] font-bold uppercase text-slate-400">Work Phone</span>
                        <span className="font-semibold text-slate-800">{row.staffPhone || "—"}</span>
                      </div>
                      <div>
                        <span className="block text-[9.5px] font-bold uppercase text-slate-400">Customer Phone</span>
                        <span className="font-mono font-bold text-slate-800">{row.customerPhone || "Not set"}</span>
                      </div>
                      {row.personalEmail && (
                        <div className="col-span-2">
                          <span className="block text-[9.5px] font-bold uppercase text-slate-400">Personal Email</span>
                          <span className="truncate block font-medium text-slate-700">{row.personalEmail}</span>
                        </div>
                      )}
                    </div>

                    {row.benefitCouponCode && (
                      <button
                        type="button"
                        onClick={() => copyText(row.benefitCouponCode, row.benefitCouponCode, `Copied ${row.benefitCouponCode}`)}
                        className="flex w-full items-center justify-between rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-2 font-mono text-xs font-extrabold text-indigo-900"
                      >
                        <span>Coupon: {row.benefitCouponCode}</span>
                        <FiCopy size={13} />
                      </button>
                    )}

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => openEditModal(row)}
                        className={`${btnCls} flex-1 bg-[#112d25] text-[#bceb90]`}
                      >
                        <FiEdit2 size={12} /> Manage &amp; Benefit
                      </button>
                      {row.persisted && row.benefitStatus === "active" && (
                        <button
                          type="button"
                          onClick={() => handleBenefitAction(row.staffId, "pause")}
                          className="rounded-xl border border-amber-200 bg-amber-50 p-2 text-amber-800"
                          aria-label="Pause benefit"
                        >
                          <FiPause size={14} />
                        </button>
                      )}
                      {row.persisted && row.benefitStatus === "paused" && (
                        <button
                          type="button"
                          onClick={() => handleBenefitAction(row.staffId, "resume")}
                          className="rounded-xl border border-emerald-200 bg-emerald-50 p-2 text-emerald-700"
                          aria-label="Resume benefit"
                        >
                          <FiPlay size={14} />
                        </button>
                      )}
                      {row.persisted && canDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            setRevokeOnRemove(true);
                            setRemoveTarget(row);
                          }}
                          className="rounded-xl border border-rose-200 bg-rose-50 p-2 text-rose-700"
                          aria-label="Remove staff"
                        >
                          <FiTrash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </main>

      {/* Edit / Add / Link / Benefit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => !saving && !benefitBusy && setModalOpen(false)}
        >
          <div
            className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl sm:rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-[#112d25] px-5 py-4 text-white">
              <div>
                <h2 className="text-sm font-extrabold">
                  {form.staffId ? `Manage Staff · ${form.name}` : "Add / Link Staff Member"}
                </h2>
                <p className="text-[11px] text-[#bceb90]/90">
                  Link logins, save personal email, and issue a one-time phone-locked ₹0 unlimited coupon
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-lg p-1.5 text-white/70 hover:bg-white/10 hover:text-white"
              >
                <FiX size={18} />
              </button>
            </div>

            <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
              {formErr && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 font-semibold text-rose-700">
                  {formErr}
                </div>
              )}

              {/* Section 1: Staff Details */}
              <form id="staff-dir-form" onSubmit={handleSaveStaff} className="space-y-4">
                <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    <FiUser size={13} /> 1. Staff Details
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Full Name *</label>
                      <input
                        className={fieldCls}
                        value={form.name}
                        onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                        placeholder="e.g. Rahul Sharma"
                        required
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Designation / Role</label>
                      <input
                        className={fieldCls}
                        value={form.designation}
                        onChange={(e) => setForm((p) => ({ ...p, designation: e.target.value }))}
                        placeholder="e.g. Store Manager / Rider / Developer"
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Department</label>
                      <input
                        className={fieldCls}
                        value={form.department}
                        onChange={(e) => setForm((p) => ({ ...p, department: e.target.value }))}
                        placeholder="e.g. Dark Store, Fleet, Tech, Admin"
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Staff Phone Number (Work)</label>
                      <input
                        className={fieldCls}
                        value={form.staffPhone}
                        onChange={(e) => setForm((p) => ({ ...p, staffPhone: e.target.value }))}
                        placeholder="+91 98765 43210"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Personal Email</label>
                      <input
                        type="email"
                        className={fieldCls}
                        value={form.personalEmail}
                        onChange={(e) => setForm((p) => ({ ...p, personalEmail: e.target.value }))}
                        placeholder="personal@gmail.com (kept separate from work login email)"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Notes</label>
                      <textarea
                        rows={2}
                        className={fieldCls}
                        value={form.notes}
                        onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                        placeholder="Optional internal note..."
                      />
                    </div>
                  </div>
                </div>

                {/* Section 2: Linked Company Accounts */}
                <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                  <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
                    <FiLink2 size={13} /> 2. Linked Company Accounts
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Portal Staff Account (no clients/viewers)</label>
                      <select
                        className={fieldCls}
                        value={form.linkedStaffAccountUid}
                        onChange={(e) => setForm((p) => ({ ...p, linkedStaffAccountUid: e.target.value }))}
                      >
                        <option value="">None linked</option>
                        {portalStaff.map((p) => (
                          <option key={p.uid || p.id} value={p.uid || p.id}>
                            {p.name || p.email} ({p.role})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Dark Store Worker Account</label>
                      <select
                        className={fieldCls}
                        value={form.linkedWorkerId}
                        onChange={(e) => setForm((p) => ({ ...p, linkedWorkerId: e.target.value }))}
                      >
                        <option value="">None linked</option>
                        {workers.map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.name} ({w.role || "Worker"})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
                        Rider Account(s) Linked ({form.linkedRiderIds?.length || 0})
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                        <input
                          type="checkbox"
                          checked={showArchivedRiders}
                          onChange={(e) => setShowArchivedRiders(e.target.checked)}
                          className="accent-[#112d25]"
                        />
                        Show inactive/archived
                      </label>
                    </div>
                    <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2.5">
                      {availableRiders.map((r) => {
                        const selected = form.linkedRiderIds?.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => toggleRiderLink(r.id)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-bold transition ${
                              selected
                                ? "border-[#112d25] bg-[#112d25] text-[#bceb90]"
                                : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                            }`}
                          >
                            <FiTruck size={10} />
                            {r.name || r.email}
                            {r.isActive === false || r.removedAt ? " (off)" : ""}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={saving}
                    className={`${btnCls} bg-[#112d25] text-[#bceb90] hover:bg-[#1b463a]`}
                  >
                    <FiCheck size={14} /> {saving ? "Saving..." : form.staffId ? "Save Staff & Links" : "Create Staff Record"}
                  </button>
                </div>
              </form>

              {/* Section 3: Separate Andes Customer Account & Employee Benefit */}
              <div className="space-y-3 rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-950">
                    <FiGift size={14} className="text-emerald-700" /> 3. Employee Benefit (Unlimited ₹0)
                  </h3>
                  {activeModalRow && (
                    <span className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold ${(BENEFIT_META[activeModalRow.benefitStatus] || BENEFIT_META.none).cls}`}>
                      {(BENEFIT_META[activeModalRow.benefitStatus] || BENEFIT_META.none).label}
                    </span>
                  )}
                </div>

                <p className="rounded-xl border border-emerald-200 bg-white/80 px-3 py-2 text-[11px] font-medium text-emerald-900">
                  <strong>Kept separate from work/rider phone.</strong> Enter the staff member&apos;s personal Andes customer phone number below. The generated coupon works <strong>once</strong>, only on that phone number, and unlocks unlimited <strong>₹0</strong> orders (all items, fees waived).
                </p>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Personal Andes Customer Phone *</label>
                    <input
                      className={fieldCls}
                      value={form.customerPhone}
                      onChange={(e) => {
                        setForm((p) => ({ ...p, customerPhone: e.target.value, customerUid: "" }));
                        setCustLookupResult(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleLookupCustomer();
                        }
                      }}
                      placeholder="+91 98765 43210"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="button"
                      disabled={custLookupBusy}
                      onClick={handleLookupCustomer}
                      className={`${btnCls} w-full border border-slate-300 bg-white text-slate-800 hover:bg-slate-50`}
                    >
                      <FiSearch size={13} /> {custLookupBusy ? "Checking..." : "Lookup Customer"}
                    </button>
                  </div>
                </div>

                {custLookupResult && (
                  <div className={`rounded-xl border px-3 py-2 text-[11px] ${custLookupResult.found ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
                    {custLookupResult.found ? (
                      <div>
                        <strong>Found Andes account:</strong> {custLookupResult.customer.name || "Unnamed"} · {custLookupResult.customer.phone || custLookupResult.customer.email}
                        {custLookupResult.customer.subscription?.active && (
                          <span className="ml-1.5 rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                            Has active plan: {custLookupResult.customer.subscription.planLabel || "Pass"}
                          </span>
                        )}
                      </div>
                    ) : (
                      <span>No customer account found yet for this phone. You can still issue the phone-locked coupon — it will redeem once they sign in with this phone.</span>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className={labelCls}>Custom Code (Optional)</label>
                    <input
                      className={`${fieldCls} font-mono uppercase`}
                      value={customCode}
                      onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                      placeholder="Auto: EMP-NAME-XXXX"
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Note (Optional)</label>
                    <input
                      className={fieldCls}
                      value={couponNote}
                      onChange={(e) => setCouponNote(e.target.value)}
                      placeholder="e.g. Verified on call"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={benefitBusy}
                    onClick={handleGenerateCoupon}
                    className={`${btnCls} bg-emerald-700 text-white hover:bg-emerald-800`}
                  >
                    <FiGift size={13} /> {benefitBusy ? "Working..." : "Create One-Time Benefit Coupon"}
                  </button>
                  <button
                    type="button"
                    disabled={benefitBusy}
                    onClick={() => {
                      if (phone10(form.customerPhone).length !== 10) {
                        setFormErr("Enter a valid 10-digit personal customer phone number first.");
                        return;
                      }
                      setDirectActivateTarget({
                        name: form.name,
                        phone: form.customerPhone,
                      });
                    }}
                    className={`${btnCls} border border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-50`}
                  >
                    <FiZap size={13} /> Activate Directly (No Code)
                  </button>
                </div>

                {/* Current Coupon Share Card */}
                {activeModalRow?.benefitCouponCode && (
                  <div className="rounded-xl border border-indigo-200 bg-white p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Latest Coupon Code</span>
                        <div className="font-mono text-base font-black tracking-wide text-indigo-900">
                          {activeModalRow.benefitCouponCode}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyText("modal_code", activeModalRow.benefitCouponCode, `Copied ${activeModalRow.benefitCouponCode}`)}
                          className={`${btnCls} border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-slate-800 hover:bg-slate-100`}
                        >
                          <FiCopy size={12} /> Copy Code
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              "modal_wa",
                              whatsappShareText(activeModalRow.name, activeModalRow.benefitCouponCode, activeModalRow.customerPhone || form.customerPhone),
                              "Copied WhatsApp message"
                            )
                          }
                          className={`${btnCls} bg-emerald-600 px-2.5 py-1.5 text-white hover:bg-emerald-700`}
                        >
                          <FiCopy size={12} /> Copy WhatsApp Msg
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Pause / Resume / Revoke Controls */}
                {activeModalRow?.persisted && activeModalRow.benefitStatus !== "none" && (
                  <div className="flex flex-wrap gap-2 border-t border-emerald-200 pt-3">
                    {activeModalRow.benefitStatus === "active" && (
                      <button
                        type="button"
                        disabled={benefitBusy}
                        onClick={() => handleBenefitAction(activeModalRow.staffId, "pause")}
                        className={`${btnCls} border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100`}
                      >
                        <FiPause size={13} /> Pause Benefit
                      </button>
                    )}
                    {activeModalRow.benefitStatus === "paused" && (
                      <button
                        type="button"
                        disabled={benefitBusy}
                        onClick={() => handleBenefitAction(activeModalRow.staffId, "resume")}
                        className={`${btnCls} border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100`}
                      >
                        <FiPlay size={13} /> Resume Benefit
                      </button>
                    )}
                    {activeModalRow.benefitStatus !== "revoked" && (
                      <button
                        type="button"
                        disabled={benefitBusy}
                        onClick={() => setRevokeBenefitTarget(activeModalRow)}
                        className={`${btnCls} border border-rose-300 bg-rose-50 text-rose-800 hover:bg-rose-100`}
                      >
                        <FiSlash size={13} /> Revoke Benefit
                      </button>
                    )}
                  </div>
                )}

                {/* Coupon History */}
                {activeModalRow?.staffCoupons?.length > 0 && (
                  <div className="border-t border-emerald-200 pt-3">
                    <p className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
                      Coupon History ({activeModalRow.staffCoupons.length})
                    </p>
                    <div className="space-y-1.5">
                      {activeModalRow.staffCoupons.map((c) => (
                        <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px]">
                          <div>
                            <span className="font-mono font-bold text-slate-900">{c.code}</span>
                            <span className="ml-2 text-slate-500">{c.allowedPhone}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="text-[10px] text-slate-400">{fmtDate(c.createdAt)}</span>
                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              c.status === "redeemed"
                                ? "bg-emerald-100 text-emerald-800"
                                : c.status === "issued"
                                  ? "bg-indigo-100 text-indigo-800"
                                  : c.status === "paused"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-rose-100 text-rose-700"
                            }`}>
                              {c.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Direct Activate Confirmation */}
      <DestructiveConfirmModal
        open={Boolean(directActivateTarget)}
        tone="warning"
        title="Activate Employee Benefit Directly?"
        subtitle="Unlimited ₹0 orders without a coupon code"
        targetLabel={directActivateTarget ? `${directActivateTarget.name} (${directActivateTarget.phone})` : ""}
        consequences={[
          "Immediately activates the unlimited ₹0 Employee Benefit subscription on this personal customer phone number.",
          "If they do not have an Andes customer login yet, one is created for this phone.",
          "Every order placed from this account will be billed ₹0 (all services and fees waived).",
        ]}
        confirmLabel="Activate Benefit"
        confirmKeyword=""
        showReasonInput={false}
        onConfirm={async () => {
          const sid = await ensurePersistedStaffId();
          await handleBenefitAction(sid, "direct_activate", "", {
            phone: form.customerPhone.trim(),
            uid: form.customerUid || undefined,
          });
          setDirectActivateTarget(null);
        }}
        onClose={() => setDirectActivateTarget(null)}
      />

      {/* Revoke Benefit Confirmation */}
      <DestructiveConfirmModal
        open={Boolean(revokeBenefitTarget)}
        title="Revoke Employee Benefit?"
        subtitle="Ends ₹0 unlimited access immediately"
        targetLabel={revokeBenefitTarget ? `${revokeBenefitTarget.name} (${revokeBenefitTarget.customerPhone || "—"})` : ""}
        consequences={[
          "Deactivates the Employee Benefit subscription on their personal customer account right away.",
          "Revokes all issued and redeemed coupons tied to this staff member.",
          "Future orders from their account will be charged normal customer prices.",
        ]}
        confirmLabel="Revoke Benefit"
        confirmKeyword="REVOKE"
        requireReason
        reasonPlaceholder="e.g. Left the company / policy change"
        onConfirm={(reason) => handleBenefitAction(revokeBenefitTarget.staffId, "revoke", reason)}
        onClose={() => setRevokeBenefitTarget(null)}
      />

      {/* Remove Staff Confirmation (2-step + DELETE + Deletion Report) */}
      <DestructiveConfirmModal
        open={Boolean(removeTarget)}
        title="Remove Staff Member?"
        subtitle="Logs to Deletion Reports"
        targetLabel={removeTarget?.name || ""}
        consequences={[
          "Removes this employee from the Staffs directory (does not delete historical orders or salary records).",
          revokeOnRemove
            ? "Also revokes their Employee Benefit subscription and any active/issued benefit coupons."
            : "Keeps their current benefit status unchanged.",
          "An entry is permanently saved in Deletion Reports for audit history.",
        ]}
        confirmLabel="Remove Staff"
        confirmKeyword="DELETE"
        requireReason
        reasonPlaceholder="e.g. Left company on 22 Dec"
        onConfirm={handleRemoveConfirm}
        onClose={() => setRemoveTarget(null)}
      />

      {/* Toast */}
      {toast && (
        <div
          className={`fixed bottom-20 left-1/2 z-[100] -translate-x-1/2 rounded-xl px-4 py-2.5 text-xs font-bold shadow-lg lg:bottom-6 ${
            toast.type === "error"
              ? "bg-rose-700 text-white"
              : toast.type === "info"
                ? "bg-slate-800 text-white"
                : "bg-[#112d25] text-[#bceb90]"
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
