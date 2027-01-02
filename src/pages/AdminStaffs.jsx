import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, onSnapshot } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiCheck,
  FiCheckCircle,
  FiCopy,
  FiEdit2,
  FiGift,
  FiLink2,
  FiMail,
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
  FiX,
  FiZap,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { ConsoleSkeleton, RollingNumber, StatusPill } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { ADMIN_CACHE_KEYS, getOrFetchCached } from "../utils/adminDataCache";
import { useSharedRiders, useSharedSalaryWorkers } from "../utils/sharedFirestoreCollections";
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

const labelCls = "mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]";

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
  if (!r) return false;
  if (r === "client" || r === "admin_viewer") return false;
  return true;
}

const BENEFIT_META = {
  active: { label: "Active · ₹0 Unlimited", tone: "emerald" },
  coupon_issued: { label: "Coupon Issued", tone: "blue" },
  paused: { label: "Paused", tone: "amber" },
  revoked: { label: "Revoked", tone: "rose" },
  none: { label: "Not Assigned", tone: "slate" },
};

const ROLE_TONES = {
  admin: "emerald",
  developer: "violet",
  manager: "blue",
  ops: "blue",
  finance: "amber",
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

  const loadPortalStaff = useCallback(async (force = false) => {
    try {
      const res = await getOrFetchCached(
        ADMIN_CACHE_KEYS.STAFF_LIST,
        () => call("adminListStaff", {}),
        { ttlMs: 3 * 60 * 1000, force }
      );
      setPortalStaff((res?.staff || []).filter(isEmployeePortalAccount));
    } catch (err) {
      console.warn("adminListStaff warning:", err?.message || err);
    }
  }, []);

  const { items: sharedWorkersList, loaded: sharedWorkersLoaded } = useSharedSalaryWorkers();
  const { items: sharedRidersList, loaded: sharedRidersLoaded } = useSharedRiders();

  useEffect(() => {
    setWorkers(sharedWorkersList || []);
  }, [sharedWorkersList]);

  useEffect(() => {
    setRiders(sharedRidersList || []);
  }, [sharedRidersList]);

  useEffect(() => {
    if (sharedWorkersLoaded && sharedRidersLoaded) setLoading(false);
  }, [sharedWorkersLoaded, sharedRidersLoaded]);

  useEffect(() => {
    loadPortalStaff();
    const u1 = onSnapshot(
      collection(db, "staff_directory"),
      (snap) => {
        setDirectoryDocs(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
      },
      () => setLoading(false)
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

    const portalByEmail = new Map();
    const portalByPhone = new Map();
    const portalByName = new Map();
    for (const p of portalStaff) {
      const em = String(p.email || "").trim().toLowerCase();
      if (em) portalByEmail.set(em, p);
      if (Array.isArray(p.emailAliases)) {
        for (const al of p.emailAliases) {
          const cleanAl = String(al || "").trim().toLowerCase();
          if (cleanAl) portalByEmail.set(cleanAl, p);
        }
      }
      const ph = phone10(p.phone || p.mobile);
      if (ph) portalByPhone.set(ph, p);
      const nk = normName(p.name);
      if (nk && nk.length >= 4 && !portalByName.has(nk)) portalByName.set(nk, p);
    }

    const rows = activeDir.map((d) => {
      const worker = d.linkedWorkerId ? workerById.get(d.linkedWorkerId) || null : null;
      const candidateUid = d.linkedStaffAccountUid || worker?.linked_staff_uid || "";
      let portal = candidateUid ? portalByUid.get(candidateUid) || null : null;
      if (!portal) {
        const emailCandidates = [d.linkedStaffEmail, d.personalEmail, d.customerEmail, worker?.linked_staff_email, d.email]
          .map((x) => String(x || "").trim().toLowerCase())
          .filter(Boolean);
        for (const em of emailCandidates) {
          if (portalByEmail.has(em)) {
            portal = portalByEmail.get(em);
            break;
          }
        }
      }
      if (!portal) {
        const phoneCandidates = [d.staffPhone, d.customerPhone, worker?.phone].map(phone10).filter(Boolean);
        for (const ph of phoneCandidates) {
          if (portalByPhone.has(ph)) {
            portal = portalByPhone.get(ph);
            break;
          }
        }
      }
      if (!portal) {
        const nk = normName(d.name);
        if (nk && nk.length >= 4 && portalByName.has(nk)) {
          portal = portalByName.get(nk);
        }
      }
      if (portal?.uid) claimedPortal.add(portal.uid);
      else if (d.linkedStaffAccountUid) claimedPortal.add(d.linkedStaffAccountUid);
      if (d.linkedWorkerId) claimedWorkers.add(d.linkedWorkerId);
      const rIds = Array.isArray(d.linkedRiderIds) ? d.linkedRiderIds.filter(Boolean) : [];
      rIds.forEach((rid) => claimedRiders.add(rid));
      const linkedRiders = rIds.map((rid) => riderById.get(rid)).filter(Boolean);
      const staffCoupons = couponsByStaffId.get(d.staffId || d.id) || [];
      return {
        staffId: d.staffId || d.id,
        persisted: true,
        ...d,
        linkedStaffAccountUid: portal?.uid || d.linkedStaffAccountUid || "",
        linkedRiderIds: rIds,
        portal,
        worker,
        linkedRiders,
        staffCoupons,
        benefitStatus: d.benefitStatus || "none",
      };
    });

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

    for (const w of workers) {
      if (claimedWorkers.has(w.id) || removedWorkerIds.has(w.id)) continue;
      const wPhone = phone10(w.phone);
      const wName = normName(w.name);
      const existingMatch = rows.find((row) =>
        !row.worker && (
          (wPhone && (phone10(row.staffPhone) === wPhone || phone10(row.customerPhone) === wPhone)) ||
          (wName && wName.length >= 4 && normName(row.name) === wName && normFirstWord(row.name) === normFirstWord(w.name))
        )
      );
      if (existingMatch) {
        existingMatch.worker = w;
        existingMatch.linkedWorkerId = existingMatch.linkedWorkerId || w.id;
        claimedWorkers.add(w.id);
        continue;
      }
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

    for (const r of riders) {
      if (r.removedAt || r.isActive === false || claimedRiders.has(r.id) || removedRiderIds.has(r.id)) continue;
      const email = String(r.email || "").toLowerCase();
      if (email === "rider@andes.co.in" || email === "andesrider1@gmail.com" || email === "testing@andes.co.in") continue;
      const rPhone = phone10(r.phone || r.mobile);
      const rName = normName(r.name);
      const existingMatch = rows.find((row) =>
        (rPhone && (phone10(row.staffPhone) === rPhone || phone10(row.customerPhone) === rPhone)) ||
        (rName && rName.length >= 4 && normName(row.name) === rName && normFirstWord(row.name) === normFirstWord(r.name))
      );
      if (existingMatch) {
        if (!existingMatch.linkedRiderIds.includes(r.id)) {
          existingMatch.linkedRiderIds = [...existingMatch.linkedRiderIds, r.id];
          existingMatch.linkedRiders = [...existingMatch.linkedRiders, r];
        }
        claimedRiders.add(r.id);
        continue;
      }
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
    showToast("success", `Removed ${removeTarget.name} from Staff directory.`);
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
    ["coupon_issued", "Coupon Issued"],
    ["paused_revoked", "Paused / Revoked"],
    ["portal", "Portal Staff"],
    ["worker", "Dark Store"],
    ["rider", "Riders"],
    ...(unlinkedCount > 0 ? [["unlinked", `Unsaved (${unlinkedCount})`]] : []),
  ];

  // Retain reference to normName so nothing is flagged if re-used externally
  void normName;

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="staffs"
        setActiveTab={onSidebar}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-24 lg:pb-8 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Staff & Employee Benefits"
          subtitle="Unified employee directory linking Portal, Dark Store & Rider accounts with one-time ₹0 unlimited benefit coupons. Separate from Staff Accounts & Salaries."
          hideStoreSwitcher
          onMenuClick={() => setMobileOpen(true)}
          actions={
            <div className="flex items-center gap-1.5">
              {unlinkedCount > 0 && (
                <button
                  type="button"
                  disabled={autoLinking}
                  onClick={handleAutoLinkAll}
                  className="console-btn-secondary h-8 whitespace-nowrap px-2.5 text-[12px]"
                >
                  <FiLink2 size={13} />
                  <span className="hidden sm:inline">{autoLinking ? "Linking..." : `Auto-Link (${unlinkedCount})`}</span>
                </button>
              )}
              <button
                type="button"
                onClick={loadPortalStaff}
                className="console-btn-secondary h-8 px-2.5 text-[12px]"
              >
                <FiRefreshCw size={12.5} />
                <span className="hidden md:inline">Refresh</span>
              </button>
              <button
                type="button"
                onClick={openAddModal}
                className="console-btn-primary h-8 whitespace-nowrap px-3 text-[12px]"
              >
                <FiPlus size={13.5} />
                <span className="hidden sm:inline">Add Staff</span>
              </button>
            </div>
          }
        />

        {/* Hairline KPI Band */}
        <section className="console-band console-hero-aura hairline-t">
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] lg:grid-cols-4 lg:divide-y-0">
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Total Staff</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={kpis.total} loading={loading} skeletonWidth="3ch" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Clients &amp; viewers excluded</p>
            </div>
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-ink)]">Linked Multi-Role</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={kpis.multiRole} loading={loading} skeletonWidth="3ch" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Portal + Worker / Rider</p>
            </div>
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--sem-emerald-fg)" }}>Active Benefits</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={kpis.activeBenefits} loading={loading} skeletonWidth="3ch" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Unlimited ₹0 active now</p>
            </div>
            <div className="px-4 py-4 lg:px-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--sem-amber-fg)" }}>Unused Coupons</p>
              <p className="mt-1.5 font-display text-[26px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={kpis.issuedCoupons} loading={loading} skeletonWidth="3ch" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Phone-locked &amp; ready</p>
            </div>
          </div>
        </section>

        {/* Search & Filter Bar */}
        <section className="console-band space-y-2.5 px-4 py-3 lg:px-6">
          <div className="relative max-w-xl">
            <FiSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={13.5} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by staff name, phone, personal email, rider/worker account, or coupon code..."
              className="console-input py-1.5 pl-8 text-[12.5px]"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {filterChips.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium transition-colors ${
                  filter === key
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </section>

        <div className="flex-1 px-4 py-4 lg:px-6 lg:py-5">
          {loading ? (
            <ConsoleSkeleton variant="table" rows={6} />
          ) : (
            <>
              {/* Desktop Table (lg+) */}
              <div className="console-card hidden overflow-hidden lg:block">
                <div className="console-table-wrap">
                  <table className="console-table">
                    <thead>
                      <tr>
                        <th>Staff Member</th>
                        <th>Linked Accounts</th>
                        <th>Work Phone / Personal Email</th>
                        <th>Customer Account (Separate)</th>
                        <th>Employee Benefit</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredStaff.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-12 text-center text-[var(--text-muted)]">
                            No staff match this filter.
                          </td>
                        </tr>
                      ) : (
                        filteredStaff.map((row) => {
                          const bm = BENEFIT_META[row.benefitStatus] || BENEFIT_META.none;
                          return (
                            <tr key={row.staffId || `${row.linkedStaffAccountUid}_${row.linkedWorkerId}_${row.linkedRiderIds?.join("_")}`}>
                              <td className="align-top">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-[var(--text-primary)]">{row.name}</span>
                                  {!row.persisted && (
                                    <StatusPill tone="amber" label="Unsaved" size="xs" />
                                  )}
                                </div>
                                <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                                  {[row.designation, row.department].filter(Boolean).join(" · ") || "Team Member"}
                                </div>
                              </td>
                              <td className="align-top">
                                <div className="flex flex-wrap gap-1">
                                  {row.portal && (
                                    <StatusPill
                                      tone={ROLE_TONES[row.portal.role] || "slate"}
                                      label={<span className="inline-flex items-center gap-1"><FiShield size={10} /> {row.portal.role}</span>}
                                      size="xs"
                                    />
                                  )}
                                  {row.worker && (
                                    <StatusPill
                                      tone="emerald"
                                      label={<span className="inline-flex items-center gap-1"><FiUserCheck size={10} /> Store: {row.worker.name}</span>}
                                      size="xs"
                                    />
                                  )}
                                  {(row.linkedRiders || []).map((r) => (
                                    <StatusPill
                                      key={r.id}
                                      tone="blue"
                                      label={<span className="inline-flex items-center gap-1"><FiTruck size={10} /> Rider: {r.name || r.email}</span>}
                                      size="xs"
                                    />
                                  ))}
                                  {!row.portal && !row.worker && !(row.linkedRiders?.length > 0) && (
                                    <span className="text-[11.5px] text-[var(--text-subtle)]">No linked logins</span>
                                  )}
                                </div>
                              </td>
                              <td className="align-top">
                                <div className="space-y-0.5 text-[12px]">
                                  <div className="tabular flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                                    <FiPhone size={11} className="text-[var(--text-subtle)]" />
                                    <span>{row.staffPhone || "—"}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[var(--text-muted)]">
                                    <FiMail size={11} className="text-[var(--text-subtle)]" />
                                    <span className="max-w-[180px] truncate">{row.personalEmail || "—"}</span>
                                  </div>
                                </div>
                              </td>
                              <td className="align-top">
                                {row.customerPhone ? (
                                  <div>
                                    <div className="tabular font-mono text-[12px] font-semibold text-[var(--text-primary)]">{row.customerPhone}</div>
                                    {row.customerName && (
                                      <div className="text-[11px] text-[var(--text-muted)]">{row.customerName}</div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[11.5px] text-[var(--text-subtle)]">Not set yet</span>
                                )}
                              </td>
                              <td className="align-top">
                                <div className="flex flex-col items-start gap-1">
                                  <StatusPill
                                    tone={bm.tone}
                                    label={
                                      <span className="inline-flex items-center gap-1">
                                        {row.benefitStatus === "active" && <FiCheckCircle size={10} />}
                                        {row.benefitStatus === "coupon_issued" && <FiGift size={10} />}
                                        {row.benefitStatus === "paused" && <FiPause size={10} />}
                                        {row.benefitStatus === "revoked" && <FiSlash size={10} />}
                                        {bm.label}
                                      </span>
                                    }
                                    size="xs"
                                  />
                                  {row.benefitCouponCode && (
                                    <button
                                      type="button"
                                      onClick={() => copyText(row.benefitCouponCode, row.benefitCouponCode, `Copied ${row.benefitCouponCode}`)}
                                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                                    >
                                      {row.benefitCouponCode}
                                      {copiedKey === row.benefitCouponCode ? (
                                        <FiCheck size={10} style={{ color: "var(--sem-emerald-fg)" }} />
                                      ) : (
                                        <FiCopy size={10} className="text-[var(--text-muted)]" />
                                      )}
                                    </button>
                                  )}
                                  {row.benefitStatus === "paused" && (row.benefitPausedReason || row.benefitPausedAt) && (
                                    <div className="text-[10.5px]" style={{ color: "var(--sem-amber-fg)" }}>
                                      Paused{row.benefitPausedAt ? ` ${fmtDate(row.benefitPausedAt)}` : ""}{row.benefitPausedReason ? ` · ${row.benefitPausedReason}` : ""}
                                    </div>
                                  )}
                                  {row.benefitStatus === "revoked" && (row.benefitRevokedReason || row.benefitRevokedAt) && (
                                    <div className="text-[10.5px]" style={{ color: "var(--sem-rose-fg)" }}>
                                      Revoked{row.benefitRevokedAt ? ` ${fmtDate(row.benefitRevokedAt)}` : ""}{row.benefitRevokedReason ? ` · ${row.benefitRevokedReason}` : ""}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="text-right align-top">
                                <div className="inline-flex items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(row)}
                                    className="console-btn-primary h-7 px-2.5 text-[11.5px]"
                                  >
                                    <FiEdit2 size={11} /> Manage
                                  </button>
                                  {row.persisted && row.benefitStatus === "active" && (
                                    <button
                                      type="button"
                                      disabled={benefitBusy}
                                      onClick={() => handleBenefitAction(row.staffId, "pause")}
                                      className="rounded-lg border p-1.5 transition-colors"
                                      style={{
                                        backgroundColor: "var(--sem-amber-bg)",
                                        borderColor: "var(--sem-amber-bd)",
                                        color: "var(--sem-amber-fg)",
                                      }}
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
                                      className="rounded-lg border p-1.5 transition-colors"
                                      style={{
                                        backgroundColor: "var(--sem-emerald-bg)",
                                        borderColor: "var(--sem-emerald-bd)",
                                        color: "var(--sem-emerald-fg)",
                                      }}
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
                                      className="rounded-lg border p-1.5 transition-colors"
                                      style={{
                                        backgroundColor: "var(--sem-rose-bg)",
                                        borderColor: "var(--sem-rose-bd)",
                                        color: "var(--sem-rose-fg)",
                                      }}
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
              </div>

              {/* Mobile Cards (< lg) */}
              <div className="space-y-3 lg:hidden">
                {filteredStaff.length === 0 ? (
                  <div className="console-card p-8 text-center text-[12.5px] text-[var(--text-muted)]">
                    No staff match this filter.
                  </div>
                ) : (
                  filteredStaff.map((row) => {
                    const bm = BENEFIT_META[row.benefitStatus] || BENEFIT_META.none;
                    return (
                      <div
                        key={row.staffId || `${row.linkedStaffAccountUid}_${row.linkedWorkerId}_${row.linkedRiderIds?.join("_")}`}
                        className="console-card space-y-3 p-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">{row.name}</h3>
                              {!row.persisted && <StatusPill tone="amber" label="Unsaved" size="xs" />}
                            </div>
                            <p className="text-[11.5px] text-[var(--text-muted)]">
                              {[row.designation, row.department].filter(Boolean).join(" · ") || "Team Member"}
                            </p>
                          </div>
                          <StatusPill tone={bm.tone} label={bm.label} size="xs" />
                        </div>

                        <div className="flex flex-wrap gap-1">
                          {row.portal && (
                            <StatusPill tone={ROLE_TONES[row.portal.role] || "slate"} label={row.portal.role} size="xs" />
                          )}
                          {row.worker && (
                            <StatusPill tone="emerald" label={row.worker.name} size="xs" />
                          )}
                          {(row.linkedRiders || []).map((r) => (
                            <StatusPill key={r.id} tone="blue" label={r.name || r.email} size="xs" />
                          ))}
                        </div>

                        <div className="grid grid-cols-2 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 text-[11.5px]">
                          <div>
                            <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Work Phone</span>
                            <span className="tabular font-medium text-[var(--text-primary)]">{row.staffPhone || "—"}</span>
                          </div>
                          <div>
                            <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Customer Phone</span>
                            <span className="tabular font-mono font-semibold text-[var(--text-primary)]">{row.customerPhone || "Not set"}</span>
                          </div>
                          {row.personalEmail && (
                            <div className="col-span-2">
                              <span className="block text-[9.5px] font-semibold uppercase text-[var(--text-muted)]">Personal Email</span>
                              <span className="block truncate font-medium text-[var(--text-secondary)]">{row.personalEmail}</span>
                            </div>
                          )}
                        </div>

                        {row.benefitCouponCode && (
                          <button
                            type="button"
                            onClick={() => copyText(row.benefitCouponCode, row.benefitCouponCode, `Copied ${row.benefitCouponCode}`)}
                            className="flex w-full items-center justify-between rounded-lg border px-3 py-2 font-mono text-[12px] font-semibold"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent-border)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            <span>Coupon: {row.benefitCouponCode}</span>
                            <FiCopy size={13} />
                          </button>
                        )}

                        <div className="flex items-center gap-2 pt-0.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(row)}
                            className="console-btn-primary flex-1"
                          >
                            <FiEdit2 size={12} /> Manage &amp; Benefit
                          </button>
                          {row.persisted && row.benefitStatus === "active" && (
                            <button
                              type="button"
                              onClick={() => handleBenefitAction(row.staffId, "pause")}
                              className="rounded-lg border p-2"
                              style={{
                                backgroundColor: "var(--sem-amber-bg)",
                                borderColor: "var(--sem-amber-bd)",
                                color: "var(--sem-amber-fg)",
                              }}
                              aria-label="Pause benefit"
                            >
                              <FiPause size={14} />
                            </button>
                          )}
                          {row.persisted && row.benefitStatus === "paused" && (
                            <button
                              type="button"
                              onClick={() => handleBenefitAction(row.staffId, "resume")}
                              className="rounded-lg border p-2"
                              style={{
                                backgroundColor: "var(--sem-emerald-bg)",
                                borderColor: "var(--sem-emerald-bd)",
                                color: "var(--sem-emerald-fg)",
                              }}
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
                              className="rounded-lg border p-2"
                              style={{
                                backgroundColor: "var(--sem-rose-bg)",
                                borderColor: "var(--sem-rose-bd)",
                                color: "var(--sem-rose-fg)",
                              }}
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
            </>
          )}
        </div>
      </main>

      {/* Edit / Add / Link / Benefit Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-[70] flex items-end justify-center p-0 backdrop-blur-[3px] sm:items-center sm:p-4"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !saving && !benefitBusy && setModalOpen(false)}
        >
          <div
            className="console-surface-sheen flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl border sm:rounded-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-primary)",
              boxShadow: "var(--shadow-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="console-hero-aura flex shrink-0 items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
              <div>
                <h2 className="font-display text-[16px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                  {form.staffId ? `Manage Staff · ${form.name}` : "Add / Link Staff Member"}
                </h2>
                <p className="text-[11.5px] text-[var(--text-muted)]">
                  Link logins, save personal email, and issue a one-time phone-locked ₹0 unlimited coupon
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
              >
                <FiX size={17} />
              </button>
            </div>

            <div className="console-scroll flex-1 space-y-5 overflow-y-auto p-5 text-[12px]">
              {formErr && (
                <div
                  className="rounded-lg border px-3.5 py-2.5 font-medium"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  {formErr}
                </div>
              )}

              {/* Section 1: Staff Details */}
              <form id="staff-dir-form" onSubmit={handleSaveStaff} className="space-y-4">
                <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    <FiUser size={13} /> 1. Staff Details
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Full Name *</label>
                      <input
                        className="console-input bg-[var(--bg-surface)]"
                        value={form.name}
                        onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                        placeholder="e.g. Rahul Sharma"
                        required
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Designation / Role</label>
                      <input
                        className="console-input bg-[var(--bg-surface)]"
                        value={form.designation}
                        onChange={(e) => setForm((p) => ({ ...p, designation: e.target.value }))}
                        placeholder="e.g. Store Manager / Rider / Developer"
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Department</label>
                      <input
                        className="console-input bg-[var(--bg-surface)]"
                        value={form.department}
                        onChange={(e) => setForm((p) => ({ ...p, department: e.target.value }))}
                        placeholder="e.g. Dark Store, Fleet, Tech, Admin"
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Staff Phone Number (Work)</label>
                      <input
                        className="console-input tabular bg-[var(--bg-surface)]"
                        value={form.staffPhone}
                        onChange={(e) => setForm((p) => ({ ...p, staffPhone: e.target.value }))}
                        placeholder="+91 98765 43210"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Personal Email</label>
                      <input
                        type="email"
                        className="console-input bg-[var(--bg-surface)]"
                        value={form.personalEmail}
                        onChange={(e) => setForm((p) => ({ ...p, personalEmail: e.target.value }))}
                        placeholder="personal@gmail.com (kept separate from work login email)"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Notes</label>
                      <textarea
                        rows={2}
                        className="console-input bg-[var(--bg-surface)]"
                        value={form.notes}
                        onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
                        placeholder="Optional internal note..."
                      />
                    </div>
                  </div>
                </div>

                {/* Section 2: Linked Company Accounts */}
                <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4">
                  <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                    <FiLink2 size={13} /> 2. Linked Company Accounts
                  </h3>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelCls}>Portal Staff Account (no clients/viewers)</label>
                      <select
                        className="console-input bg-[var(--bg-surface)]"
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
                        className="console-input bg-[var(--bg-surface)]"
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
                      <label className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                        Rider Account(s) Linked ({form.linkedRiderIds?.length || 0})
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
                        <input
                          type="checkbox"
                          checked={showArchivedRiders}
                          onChange={(e) => setShowArchivedRiders(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        Show inactive/archived
                      </label>
                    </div>
                    <div className="console-scroll flex max-h-36 flex-wrap gap-1.5 overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
                      {availableRiders.map((r) => {
                        const selected = form.linkedRiderIds?.includes(r.id);
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => toggleRiderLink(r.id)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              selected
                                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                                : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
                  <button type="submit" disabled={saving} className="console-btn-primary">
                    <FiCheck size={14} /> {saving ? "Saving..." : form.staffId ? "Save Staff & Links" : "Create Staff Record"}
                  </button>
                </div>
              </form>

              {/* Section 3: Separate Andes Customer Account & Employee Benefit */}
              <div
                className="space-y-3 rounded-xl border p-4"
                style={{
                  backgroundColor: "var(--sem-emerald-bg)",
                  borderColor: "var(--sem-emerald-bd)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3
                    className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em]"
                    style={{ color: "var(--sem-emerald-fg)" }}
                  >
                    <FiGift size={14} /> 3. Employee Benefit (Unlimited ₹0)
                  </h3>
                  {activeModalRow && (
                    <StatusPill
                      tone={(BENEFIT_META[activeModalRow.benefitStatus] || BENEFIT_META.none).tone}
                      label={(BENEFIT_META[activeModalRow.benefitStatus] || BENEFIT_META.none).label}
                      size="xs"
                    />
                  )}
                </div>

                <p className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                  <strong className="text-[var(--text-primary)]">Kept separate from work/rider phone.</strong> Enter the staff member&apos;s personal Andes customer phone number below. The generated coupon works <strong className="text-[var(--text-primary)]">once</strong>, only on that phone number, and unlocks unlimited <strong className="text-[var(--text-primary)]">₹0</strong> orders (all items, fees waived).
                </p>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className={labelCls}>Personal Andes Customer Phone *</label>
                    <input
                      className="console-input tabular bg-[var(--bg-surface)]"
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
                      className="console-btn-secondary w-full"
                    >
                      <FiSearch size={13} /> {custLookupBusy ? "Checking..." : "Lookup Customer"}
                    </button>
                  </div>
                </div>

                {custLookupResult && (
                  <div
                    className="rounded-lg border px-3 py-2 text-[11.5px]"
                    style={
                      custLookupResult.found
                        ? {
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--sem-emerald-bd)",
                            color: "var(--sem-emerald-fg)",
                          }
                        : {
                            backgroundColor: "var(--sem-amber-bg)",
                            borderColor: "var(--sem-amber-bd)",
                            color: "var(--sem-amber-fg)",
                          }
                    }
                  >
                    {custLookupResult.found ? (
                      <div>
                        <strong>Found Andes account:</strong> {custLookupResult.customer.name || "Unnamed"} · {custLookupResult.customer.phone || custLookupResult.customer.email}
                        {custLookupResult.customer.subscription?.active && (
                          <span className="ml-1.5 inline-block rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-[1px] text-[10px] font-semibold">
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
                      className="console-input bg-[var(--bg-surface)] font-mono uppercase"
                      value={customCode}
                      onChange={(e) => setCustomCode(e.target.value.toUpperCase())}
                      placeholder="Auto: EMP-NAME-XXXX"
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Note (Optional)</label>
                    <input
                      className="console-input bg-[var(--bg-surface)]"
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
                    className="console-btn-primary"
                    style={{ backgroundColor: "#059669" }}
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
                    className="console-btn-secondary"
                  >
                    <FiZap size={13} /> Activate Directly (No Code)
                  </button>
                </div>

                {/* Current Coupon Share Card */}
                {activeModalRow?.benefitCouponCode && (
                  <div className="space-y-2 rounded-lg border border-[var(--accent-border)] bg-[var(--bg-surface)] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Latest Coupon Code</span>
                        <div className="font-mono text-[16px] font-bold tracking-wide text-[var(--accent-ink)]">
                          {activeModalRow.benefitCouponCode}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyText("modal_code", activeModalRow.benefitCouponCode, `Copied ${activeModalRow.benefitCouponCode}`)}
                          className="console-btn-secondary h-8 px-2.5 text-[11.5px]"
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
                          className="console-btn-primary h-8 px-2.5 text-[11.5px]"
                          style={{ backgroundColor: "#059669" }}
                        >
                          <FiCopy size={12} /> Copy WhatsApp Msg
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Pause / Resume / Revoke Controls */}
                {activeModalRow?.persisted && activeModalRow.benefitStatus !== "none" && (
                  <div className="flex flex-wrap gap-2 border-t border-[var(--border-hairline)] pt-3">
                    {activeModalRow.benefitStatus === "active" && (
                      <button
                        type="button"
                        disabled={benefitBusy}
                        onClick={() => handleBenefitAction(activeModalRow.staffId, "pause")}
                        className="rounded-lg border px-3 py-1.5 text-[12px] font-semibold"
                        style={{
                          backgroundColor: "var(--sem-amber-bg)",
                          borderColor: "var(--sem-amber-bd)",
                          color: "var(--sem-amber-fg)",
                        }}
                      >
                        <FiPause size={13} className="mr-1 inline" /> Pause Benefit
                      </button>
                    )}
                    {activeModalRow.benefitStatus === "paused" && (
                      <button
                        type="button"
                        disabled={benefitBusy}
                        onClick={() => handleBenefitAction(activeModalRow.staffId, "resume")}
                        className="rounded-lg border px-3 py-1.5 text-[12px] font-semibold"
                        style={{
                          backgroundColor: "var(--bg-surface)",
                          borderColor: "var(--sem-emerald-bd)",
                          color: "var(--sem-emerald-fg)",
                        }}
                      >
                        <FiPlay size={13} className="mr-1 inline" /> Resume Benefit
                      </button>
                    )}
                    {activeModalRow.benefitStatus !== "revoked" && (
                      <button
                        type="button"
                        disabled={benefitBusy}
                        onClick={() => setRevokeBenefitTarget(activeModalRow)}
                        className="rounded-lg border px-3 py-1.5 text-[12px] font-semibold"
                        style={{
                          backgroundColor: "var(--sem-rose-bg)",
                          borderColor: "var(--sem-rose-bd)",
                          color: "var(--sem-rose-fg)",
                        }}
                      >
                        <FiSlash size={13} className="mr-1 inline" /> Revoke Benefit
                      </button>
                    )}
                  </div>
                )}

                {/* Coupon History */}
                {activeModalRow?.staffCoupons?.length > 0 && (
                  <div className="border-t border-[var(--border-hairline)] pt-3">
                    <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                      Coupon History ({activeModalRow.staffCoupons.length})
                    </p>
                    <div className="space-y-1.5">
                      {activeModalRow.staffCoupons.map((c) => (
                        <div
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11.5px]"
                        >
                          <div>
                            <span className="font-mono font-semibold text-[var(--text-primary)]">{c.code}</span>
                            <span className="tabular ml-2 text-[var(--text-muted)]">{c.allowedPhone}</span>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="tabular text-[10.5px] text-[var(--text-muted)]">{fmtDate(c.createdAt)}</span>
                            <StatusPill
                              tone={
                                c.status === "redeemed"
                                  ? "emerald"
                                  : c.status === "issued"
                                    ? "blue"
                                    : c.status === "paused"
                                      ? "amber"
                                      : "rose"
                              }
                              label={c.status}
                              size="xs"
                            />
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
          "Removes this employee from the Staff directory (does not delete historical orders or salary records).",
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
          className="fixed bottom-20 left-1/2 z-[100] -translate-x-1/2 rounded-xl border px-4 py-2.5 text-[12px] font-semibold lg:bottom-6"
          style={{
            backgroundColor:
              toast.type === "error"
                ? "var(--sem-rose-bg)"
                : toast.type === "info"
                  ? "var(--bg-surface)"
                  : "var(--bg-surface)",
            borderColor:
              toast.type === "error"
                ? "var(--sem-rose-bd)"
                : toast.type === "info"
                  ? "var(--border-strong)"
                  : "var(--accent-border)",
            color:
              toast.type === "error"
                ? "var(--sem-rose-fg)"
                : "var(--text-primary)",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
