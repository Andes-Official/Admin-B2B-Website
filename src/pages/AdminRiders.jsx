import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { isStrictAdminUser } from "../config/adminTabs";
import { useStore } from "../context/StoreContext";
import { useNavigate } from "react-router-dom";
import { collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import { RollingNumber, SlidingTabs, StatusPill } from "../components/ui";
import SectionErrorBoundary from "../components/Shared/SectionErrorBoundary";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import DeletionReportModal from "../components/Shared/DeletionReportModal";
import ConsoleSkeleton from "../components/ui/ConsoleSkeleton";
import { lazyWithRetry } from "../utils/lazyWithRetry";
import { computeRiderOpenOrderCounts, getOrderActiveLeg, isPureStoreWalkInOrder, isTestRiderLike } from "../components/Shared/RiderAssignModal";

const RiderAreaMap = lazyWithRetry(() => import("../components/Riders/RiderAreaMap"));
const AdminRiderOrdersDrawer = lazyWithRetry(() => import("../components/Riders/AdminRiderOrdersDrawer"));
import { isTestOrder as isCanonicalTestOrder } from "../utils/canonicalAnalytics";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useConsoleNotice } from "../context/ConsoleNoticeContext";
import { useUrlState } from "../hooks/useUrlState";
import { useStoreConfig } from "../hooks/useStoreConfig";
import { useSharedJuteBags, useSharedRiders, useSharedSalaryWorkers } from "../utils/sharedFirestoreCollections";
import { db, storage, functions } from "../firebase";
import { DEFAULT_RIDER_PERMISSIONS, isTerminalOrderStatus, todayIstStr, tsToMs } from "../utils/darkStore";
import { fmtIstDateTime, recordDeletionReport } from "../utils/deletionReports";
import { ALL_AREA_NAMES, directActivatedMatch, normalizeAreaKey } from "../utils/puneAreas";
const AdminLiveTracking = lazyWithRetry(() => import("./AdminLiveTracking"));
import { logStaffActivity } from "../utils/staffActivityLog";
import { buildRiderTasksMap } from "../utils/riderRouteChronology";

// Riders: everyone with a rider login. Admin adds a rider (name, mobile, email
// and a temporary password are required; areas and documents can come later),
// edits areas, duty and per-rider auto-assignment, disables/re-enables, and
// permanently deletes rider accounts.

const isRiderDisabled = (r) =>
  Boolean(r?.deleted === true || r?.isDeleted === true || r?.removedAt || r?.isActive === false || r?.active === false);

const SKIP_AUTO_LOG_CALLS = new Set(["adminRiderOpenOrders", "adminDeleteRider"]);
const ACTION_NAME_MAP = {
  setRiderRole: "rider_config_updated",
  adminReenableRider: "rider_reenabled",
  adminRemoveRider: "rider_disabled",
};
const call = (name, data) => httpsCallable(functions, name)(data).then((r) => {
  if (!SKIP_AUTO_LOG_CALLS.has(name)) {
    const safeMeta = { fn: name, ...(data || {}) };
    if (safeMeta.password) safeMeta.password = "[redacted]";
    if (safeMeta.newPassword) safeMeta.newPassword = "[redacted]";
    logStaffActivity({
      action: ACTION_NAME_MAP[name] || name.replace(/^admin/, "rider_").replace(/([A-Z])/g, "_$1").toLowerCase().replace(/__+/g, "_"),
      details: `${name}${data?.name ? ` · ${data.name}` : ""}${data?.riderId ? ` (${data.riderId})` : ""}${data?.fromRiderId ? ` from ${data.fromRiderId}` : ""}`,
      metadata: safeMeta,
    });
  }
  return r.data;
});

const DOC_TYPES = [
  { key: "aadhaar", label: "Aadhaar card" },
  { key: "license", label: "Driving license" },
];
const MAX_DOC_MB = 5;
const ALLOWED_DOC = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const SYSTEM_AREA_SET = new Set(ALL_AREA_NAMES);

function canonicalizeRiderAreas(list) {
  const out = [];
  const seen = new Set();
  for (const raw of list || []) {
    const matched = directActivatedMatch(raw);
    if (matched && SYSTEM_AREA_SET.has(matched) && !seen.has(matched)) {
      seen.add(matched);
      out.push(matched);
    }
  }
  return out;
}

const errText = (e) => (e && e.message ? String(e.message).replace(/^.*?:\s(?=[A-Z])/, "") : "Something went wrong.");

async function uploadDoc(riderId, type, file) {
  if (!ALLOWED_DOC.includes(file.type)) throw new Error("Documents must be a photo (JPG, PNG, WebP) or a PDF.");
  if (file.size > MAX_DOC_MB * 1024 * 1024) throw new Error(`Each document must be under ${MAX_DOC_MB} MB.`);
  const ext = file.type === "application/pdf" ? "pdf" : file.type.split("/")[1];
  const path = `rider_documents/${riderId}/${type}_${Date.now()}.${ext}`;
  await uploadBytes(ref(storage, path), file, { contentType: file.type });
  await updateDoc(doc(db, "riders", riderId), {
    [`documents.${type}`]: { path, name: file.name.slice(0, 80), uploadedAt: serverTimestamp() },
  });
}

const inputCls = "console-input";
const labelCls = "mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]";

function SystemAreasPicker({ selectedAreas, onChange, allRiders = [], currentRiderId = "" }) {
  const [search, setSearch] = useState("");
  const ownerMap = useMemo(() => {
    const m = new Map();
    for (const r of allRiders || []) {
      if (!r || r.id === currentRiderId || isRiderDisabled(r)) continue;
      if (r.role === "admin" || r.role === "riderManager") continue;
      for (const canon of canonicalizeRiderAreas(r.assignedAreas)) {
        if (!m.has(canon)) m.set(canon, r.name || "Another rider");
      }
    }
    return m;
  }, [allRiders, currentRiderId]);

  const visibleAreas = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ALL_AREA_NAMES.filter((name) => !q || name.toLowerCase().includes(q));
  }, [search]);

  const toggle = (areaName) => {
    const active = selectedAreas.some((a) => normalizeAreaKey(a) === normalizeAreaKey(areaName));
    if (active) {
      onChange(selectedAreas.filter((a) => normalizeAreaKey(a) !== normalizeAreaKey(areaName)));
    } else {
      onChange([...selectedAreas, areaName]);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className={labelCls}>
          Assigned System Areas ({selectedAreas.length} / {ALL_AREA_NAMES.length})
        </label>
        {selectedAreas.length > 0 && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] font-bold hover:underline"
            style={{ color: "var(--sem-rose-fg)" }}
          >
            Clear all
          </button>
        )}
      </div>
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Filter our 19 system areas…"
        className={inputCls}
      />
      <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 console-scroll">
        {visibleAreas.map((areaName) => {
          const active = selectedAreas.some((a) => normalizeAreaKey(a) === normalizeAreaKey(areaName));
          const otherOwner = ownerMap.get(areaName);
          const lockedByOther = Boolean(otherOwner && !active);
          return (
            <button
              key={areaName}
              type="button"
              disabled={lockedByOther}
              onClick={() => toggle(areaName)}
              title={lockedByOther ? `Assigned to ${otherOwner}` : areaName}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                active
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                  : lockedByOther
                    ? "cursor-not-allowed border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-subtle)] opacity-60"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
              }`}
            >
              {active ? "✓ " : "+ "}
              {areaName}
              {lockedByOther ? ` · ${otherOwner}` : ""}
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-[var(--text-muted)]">
        Only our 19 activated system areas are selectable. Uncovered areas route to the nearest auto-assign rider by proximity.
      </p>
    </div>
  );
}

function AutoAssignToggle({ enabled, onChange, hasAreas }) {
  return (
    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-secondary)]">
            Auto-Assignment
          </div>
          <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            {!hasAreas
              ? "Riders without a region are never auto-assigned."
              : enabled
                ? "Yes — receives new pickups/deliveries automatically by area & proximity."
                : "No — skipped during auto-assignment (manual assignment only)."}
          </div>
        </div>
        <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-xs font-semibold">
          <button
            type="button"
            onClick={() => onChange(true)}
            className={`rounded-md px-3 py-1 transition-colors ${
              enabled ? "bg-[var(--accent)] text-white" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            Yes
          </button>
          <button
            type="button"
            onClick={() => onChange(false)}
            className={`rounded-md px-3 py-1 transition-colors ${
              !enabled ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-inset ring-[var(--border-strong)]" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            No
          </button>
        </div>
      </div>
    </div>
  );
}

function DocPicker({ label, file, onFile, existing, onView }) {
  return (
    <div>
      <label className={labelCls}>{label} <span className="normal-case tracking-normal font-medium text-[var(--text-subtle)]">(optional)</span></label>
      {existing && (
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
          ✓ Uploaded{existing.name ? `: ${existing.name}` : ""}
          <button type="button" className="underline" onClick={onView}>View</button>
        </div>
      )}
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={(e) => onFile(e.target.files && e.target.files[0] ? e.target.files[0] : null)}
        className="block w-full text-xs text-[var(--text-secondary)] file:mr-3 file:rounded-lg file:border file:border-[var(--border-hairline)] file:bg-[var(--bg-surface-2)] file:px-3 file:py-1.5 file:font-semibold file:text-[var(--text-primary)]" />
      {file && <div className="mt-1 text-[11px] text-[var(--text-muted)]">{file.name}</div>}
    </div>
  );
}

const viewDoc = async (d, onErr) => {
  try { window.open(await getDownloadURL(ref(storage, d.path)), "_blank", "noopener"); }
  catch (e) {
    if (typeof onErr === "function") onErr("Could not open the document.");
  }
};

function fmtShiftShort(val) {
  const ms = tsToMs(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function Modal({ title, subtitle, onClose, children }) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 backdrop-blur-[3px] console-font"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={onClose}
    >
      <div
        className="relative my-auto flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between rounded-t-2xl border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-5">
          <div>
            <h2 className="font-display text-base font-bold tracking-tight text-[var(--text-primary)]">{title}</h2>
            {subtitle && <p className="text-xs text-[var(--text-muted)]">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          >
            ✕
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs console-scroll">{children}</div>
      </div>
    </div>
  );
}

function AddRiderModal({ allRiders, onClose, onDone }) {
  const [f, setF] = useState({ name: "", phone: "", email: "", password: "" });
  const [selectedAreas, setSelectedAreas] = useState([]);
  const [autoAssignEnabled, setAutoAssignEnabled] = useState(false);
  const [files, setFiles] = useState({ aadhaar: null, license: null });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const handleAreasChange = (nextAreas) => {
    const prevEmpty = selectedAreas.length === 0;
    setSelectedAreas(nextAreas);
    if (prevEmpty && nextAreas.length > 0) setAutoAssignEnabled(true);
    if (nextAreas.length === 0) setAutoAssignEnabled(false);
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    for (const t of DOC_TYPES) {
      const file = files[t.key];
      if (file && (!ALLOWED_DOC.includes(file.type) || file.size > MAX_DOC_MB * 1024 * 1024)) {
        return setError(`${t.label}: use a JPG, PNG, WebP or PDF under ${MAX_DOC_MB} MB.`);
      }
    }
    setSaving(true);
    let riderId;
    try {
      ({ riderId } = await call("adminCreateRider", { name: f.name, phone: f.phone, email: f.email, password: f.password }));
    } catch (err) {
      setError(errText(err)); setSaving(false); return;
    }
    const problems = [];
    try {
      await call("setRiderRole", {
        riderId,
        assignedAreas: selectedAreas,
        autoAssignEnabled,
      });
    } catch (err) {
      problems.push(`Areas/auto-assign not saved: ${errText(err)}`);
    }
    for (const t of DOC_TYPES) {
      if (!files[t.key]) continue;
      try { await uploadDoc(riderId, t.key, files[t.key]); }
      catch (err) { problems.push(`${t.label} not uploaded: ${errText(err)}`); }
    }
    setSaving(false);
    onDone(`Rider ${f.name.trim()} added. Share the email and temporary password with them.${problems.length ? ` ${problems.join(" ")} Add these from Edit.` : ""}`);
    onClose();
  };

  return (
    <Modal title="Add rider" subtitle="Name, email and a temporary password are required; mobile can come later" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <div
            className="rounded-xl border p-3 font-semibold"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div><label className={labelCls}>Name *</label><input className={inputCls} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={60} /></div>
          <div><label className={labelCls}>Mobile number <span className="normal-case tracking-normal font-medium text-[var(--text-subtle)]">(add later if unknown)</span></label><input className={inputCls} inputMode="numeric" value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="10 digits" /></div>
          <div><label className={labelCls}>Email (login) *</label><input type="email" className={inputCls} value={f.email} onChange={(e) => set("email", e.target.value)} required /></div>
          <div><label className={labelCls}>Temporary password *</label><input type="text" autoComplete="off" className={inputCls} value={f.password} onChange={(e) => set("password", e.target.value)} placeholder="At least 8 characters" required minLength={8} /></div>
        </div>
        <SystemAreasPicker
          selectedAreas={selectedAreas}
          onChange={handleAreasChange}
          allRiders={allRiders}
        />
        <AutoAssignToggle
          enabled={autoAssignEnabled}
          onChange={setAutoAssignEnabled}
          hasAreas={selectedAreas.length > 0}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {DOC_TYPES.map((t) => (
            <DocPicker key={t.key} label={t.label} file={files[t.key]} onFile={(file) => setFiles((x) => ({ ...x, [t.key]: file }))} />
          ))}
        </div>
        <button type="submit" disabled={saving} className="console-btn-primary w-full py-2.5 text-xs">
          {saving ? "Adding…" : "Add rider"}
        </button>
      </form>
    </Modal>
  );
}

function EditRiderModal({
  rider,
  allRiders,
  workers = [],
  canEditProfile = false,
  savedPassword = null,
  initialOpenPasswordReset = false,
  onPasswordSaved,
  onClose,
  onDone,
}) {
  const initialAreas = useMemo(() => canonicalizeRiderAreas(rider.assignedAreas), [rider.assignedAreas]);
  const [name, setName] = useState(rider.name || "");
  const [email, setEmail] = useState(rider.email || "");
  const [phone, setPhone] = useState(rider.phone || "");
  const [vehicleNumber, setVehicleNumber] = useState(rider.vehicleNumber || "");
  const [notes, setNotes] = useState(rider.notes || "");
  const [riderType, setRiderType] = useState(String(rider.riderType || "b2c").toLowerCase());
  const [linkedWorkerId, setLinkedWorkerId] = useState(rider.linkedWorkerId || "");
  const [showPasswordReset, setShowPasswordReset] = useState(Boolean(initialOpenPasswordReset));
  const [revealCurrentPassword, setRevealCurrentPassword] = useState(false);
  const [copiedCurrentPassword, setCopiedCurrentPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [selectedAreas, setSelectedAreas] = useState(initialAreas);
  const [autoAssignEnabled, setAutoAssignEnabled] = useState(
    rider.autoAssignEnabled === false ? false : initialAreas.length > 0
  );
  const [onDuty, setOnDuty] = useState(rider.onDuty === true);
  const [riderPerms, setRiderPerms] = useState(() => ({
    ...DEFAULT_RIDER_PERMISSIONS,
    ...(rider.rider_permissions || {}),
  }));
  const [files, setFiles] = useState({ aadhaar: null, license: null });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const submit = async (e) => {
    e.preventDefault();
    setError(""); setSaving(true);
    try {
      const cleanName = name.trim().replace(/\s+/g, " ");
      const cleanEmail = email.trim().toLowerCase();
      const cleanPhone = phone.replace(/[\s-]/g, "").replace(/^(\+91|91)(?=\d{10}$)/, "");
      const cleanVehicle = vehicleNumber.trim().replace(/\s+/g, " ").toUpperCase();
      const cleanNotes = notes.trim();
      const cleanPassword = showPasswordReset ? newPassword : "";
      const cleanRiderType = ["b2c", "b2b", "both"].includes(riderType) ? riderType : "b2c";
      const cleanLinkedWorkerId = linkedWorkerId.trim() || null;
      const riderTypeChanged = cleanRiderType !== String(rider.riderType || "b2c").toLowerCase();
      const linkedWorkerChanged = (cleanLinkedWorkerId || "") !== String(rider.linkedWorkerId || "");

      if (cleanPhone && !/^[6-9]\d{9}$/.test(cleanPhone)) throw new Error("Enter a valid 10 digit mobile number.");
      if (cleanPhone && cleanPhone !== (rider.phone || "") && allRiders.some((r) => r.id !== rider.id && r.phone === cleanPhone)) {
        throw new Error("Another rider already has this mobile number.");
      }

      let passwordChanged = false;
      const profilePayload = { riderId: rider.id };
      if (riderTypeChanged) profilePayload.riderType = cleanRiderType;
      if (linkedWorkerChanged) profilePayload.linkedWorkerId = cleanLinkedWorkerId;

      if (canEditProfile) {
        if (cleanName.length < 2 || cleanName.length > 60) throw new Error("Enter the rider's name (2 to 60 characters).");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) throw new Error("Enter a valid email address.");
        if (cleanPassword && (cleanPassword.length < 8 || cleanPassword.length > 64)) {
          throw new Error("The new password must be 8 to 64 characters.");
        }
        if (cleanName !== (rider.name || "")) profilePayload.name = cleanName;
        if (cleanEmail !== (rider.email || "").toLowerCase()) profilePayload.email = cleanEmail;
        if (cleanPhone !== (rider.phone || "")) profilePayload.phone = cleanPhone;
        if (cleanVehicle !== (rider.vehicleNumber || "")) profilePayload.vehicleNumber = cleanVehicle;
        if (cleanNotes !== (rider.notes || "")) profilePayload.notes = cleanNotes;
        if (cleanPassword) profilePayload.password = cleanPassword;
      }

      if (Object.keys(profilePayload).length > 1) {
        const res = await call("adminUpdateRider", profilePayload);
        passwordChanged = Boolean(res?.passwordChanged);
      }

      const docPatch = { rider_permissions: riderPerms, updatedAt: serverTimestamp() };
      if (!canEditProfile && cleanPhone !== (rider.phone || "")) {
        docPatch.phone = cleanPhone;
      }
      await updateDoc(doc(db, "riders", rider.id), docPatch);

      const prevRaw = (rider.assignedAreas || []).join("|");
      const nextRaw = selectedAreas.join("|");
      const autoChanged = autoAssignEnabled !== (rider.autoAssignEnabled !== false);
      const dutyChanged = onDuty !== (rider.onDuty === true);
      if (nextRaw !== prevRaw || autoChanged || dutyChanged) {
        await call("setRiderRole", {
          riderId: rider.id,
          ...(nextRaw !== prevRaw ? { assignedAreas: selectedAreas } : {}),
          ...(autoChanged ? { autoAssignEnabled } : {}),
          ...(dutyChanged ? { onDuty } : {}),
        });
      }
      for (const t of DOC_TYPES) if (files[t.key]) await uploadDoc(rider.id, t.key, files[t.key]);
      if (passwordChanged && cleanPassword) {
        onPasswordSaved?.(rider.id, cleanPassword);
      }
      onDone(
        passwordChanged
          ? `${cleanName} updated. Password changed and all active Rider App sessions were signed out.`
          : `${canEditProfile ? cleanName : rider.name} updated.`
      );
      onClose();
    } catch (err) {
      setError(errText(err)); setSaving(false);
    }
  };

  return (
    <Modal title={`Edit ${canEditProfile ? (name.trim() || rider.name) : rider.name}`} subtitle={`${phone || rider.phone || "No mobile"} · ${email || rider.email || ""}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <div
            className="rounded-xl border p-3 font-semibold"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}
        {canEditProfile && (
          <div
            className="space-y-3 rounded-xl border p-3.5"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--accent-border)",
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-bold uppercase tracking-[0.04em]" style={{ color: "var(--accent-ink)" }}>
                Rider Profile Details (Admin / Dev)
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowPasswordReset((v) => !v);
                  if (showPasswordReset) setNewPassword("");
                }}
                className="text-[11px] font-semibold hover:underline"
                style={{ color: "var(--accent-ink)" }}
              >
                {showPasswordReset ? "Hide Password Reset" : "Reset Password"}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Full Name *</label>
                <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} required maxLength={60} />
              </div>
              <div>
                <label className={labelCls}>Email (Login) *</label>
                <input type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} required maxLength={120} />
              </div>
              <div>
                <label className={labelCls}>Vehicle Number</label>
                <input className={inputCls} value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} placeholder="e.g. MH12 AB 1234" maxLength={30} />
              </div>
              <div>
                <label className={labelCls}>Notes</label>
                <input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional admin note" maxLength={300} />
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Saved Login Password (Admin Only)</div>
                  {savedPassword ? (
                    <div className="mt-0.5 font-mono text-xs font-bold text-[var(--text-primary)]">
                      {revealCurrentPassword ? savedPassword : "••••••••••••"}
                    </div>
                  ) : (
                    <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Not saved yet (created before password vault). Use Reset Password to set &amp; save one.
                    </div>
                  )}
                </div>
                {savedPassword && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRevealCurrentPassword((v) => !v)}
                      className="console-btn-secondary py-1 px-2.5 text-[11px]"
                    >
                      {revealCurrentPassword ? "Hide" : "Show"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(savedPassword).then(() => {
                          setCopiedCurrentPassword(true);
                          window.setTimeout(() => setCopiedCurrentPassword(false), 1800);
                        }).catch(() => {});
                      }}
                      className="console-btn-secondary py-1 px-2.5 text-[11px]"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      {copiedCurrentPassword ? "Copied" : "Copy"}
                    </button>
                  </div>
                )}
              </div>
            </div>
            {showPasswordReset && (
              <div
                className="space-y-2 rounded-xl border p-2.5"
                style={{
                  backgroundColor: "var(--sem-amber-bg)",
                  borderColor: "var(--sem-amber-bd)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <div className="text-[11px] font-medium">
                  Warning: Changing this rider&apos;s password signs out all active Rider App sessions immediately. They must sign in again with the new password.
                </div>
                <div>
                  <label className={labelCls}>New Password</label>
                  <input
                    type="text"
                    autoComplete="off"
                    className={inputCls}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="At least 8 characters (leave blank to keep)"
                    maxLength={64}
                  />
                </div>
              </div>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Rider Type</label>
            <select
              className={inputCls}
              value={riderType}
              onChange={(e) => setRiderType(e.target.value)}
            >
              <option value="b2c">B2C (Customer App)</option>
              <option value="b2b">B2B (Hostels / Hotels)</option>
              <option value="both">Both (B2C &amp; B2B)</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Linked Dark Store Worker</label>
            <select
              className={inputCls}
              value={linkedWorkerId}
              onChange={(e) => setLinkedWorkerId(e.target.value)}
            >
              <option value="">None (Standalone Rider)</option>
              {(workers || [])
                .filter((w) => w && String(w.status || "active").toLowerCase() !== "inactive")
                .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")))
                .map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.store_role || w.role || "floor"})
                  </option>
                ))}
            </select>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className={labelCls}>Mobile number</label>
            <input className={inputCls} inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10 digits" />
          </div>
          <div>
            <label className={labelCls}>Duty status</label>
            <div className="flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setOnDuty(true)}
                className={`flex-1 rounded-md py-1.5 transition-colors ${onDuty ? "bg-emerald-600 text-white" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
              >
                On duty
              </button>
              <button
                type="button"
                onClick={() => setOnDuty(false)}
                className={`flex-1 rounded-md py-1.5 transition-colors ${!onDuty ? "bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-inset ring-[var(--border-strong)]" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
              >
                Off duty
              </button>
            </div>
          </div>
        </div>
        <SystemAreasPicker
          selectedAreas={selectedAreas}
          onChange={setSelectedAreas}
          allRiders={allRiders}
          currentRiderId={rider.id}
        />
        <AutoAssignToggle
          enabled={autoAssignEnabled}
          onChange={setAutoAssignEnabled}
          hasAreas={selectedAreas.length > 0}
        />
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3">
          <label className={labelCls}>Store Rack Hub &amp; Floor Permissions</label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs font-medium text-[var(--text-secondary)]">
            {[
              ["canUseRackHub", "Use Store Rack Hub tab"],
              ["canOverrideRackSlot", "Put in alternate slot when rack full"],
              ["canInspectAnyBag", "Scan & inspect any jute bag"],
              ["canForceUnassignBag", "Allow release/unassign bag on anomaly"],
            ].map(([k, lbl]) => (
              <label key={k} className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(riderPerms[k])}
                  onChange={(e) => setRiderPerms((p) => ({ ...p, [k]: e.target.checked }))}
                />
                <span>{lbl}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {DOC_TYPES.map((t) => (
            <DocPicker key={t.key} label={t.label} file={files[t.key]} onFile={(file) => setFiles((x) => ({ ...x, [t.key]: file }))}
              existing={rider.documents && rider.documents[t.key]} onView={() => viewDoc(rider.documents[t.key], setError)} />
          ))}
        </div>
        <button type="submit" disabled={saving} className="console-btn-primary w-full py-2.5 text-xs">
          {saving ? "Saving…" : "Save changes"}
        </button>
      </form>
    </Modal>
  );
}

function MassReassignModal({ sourceRider, initialOrders = [], allRiders = [], riderLoads = new Map(), dailyCap = 20, onDone, onClose }) {
  const [fromRiderId, setFromRiderId] = useState(sourceRider?.id || "");
  const [mode, setMode] = useState("auto_by_area"); // auto_by_area | to_rider
  const [toRiderId, setToRiderId] = useState("");
  const [markUnavailable, setMarkUnavailable] = useState(false);
  const [selectedOrderIds, setSelectedOrderIds] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const activeRiders = useMemo(
    () => (allRiders || []).filter((r) => !isRiderDisabled(r) && r.role !== "admin" && r.role !== "riderManager"),
    [allRiders]
  );

  const toggleOrder = (oid) => {
    setSelectedOrderIds((prev) => {
      const next = new Set(prev);
      if (next.has(oid)) next.delete(oid);
      else next.add(oid);
      return next;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!fromRiderId) return setError("Select a source rider.");
    if (mode === "to_rider" && !toRiderId) return setError("Select a target rider.");
    if (mode === "to_rider" && toRiderId === fromRiderId) return setError("Target rider must be different from source rider.");
    setBusy(true);
    setError("");
    try {
      const payload = {
        fromRiderId,
        mode,
        markUnavailable: Boolean(markUnavailable),
      };
      if (mode === "to_rider") payload.toRiderId = toRiderId;
      if (selectedOrderIds.size > 0) payload.orderIds = Array.from(selectedOrderIds);
      const res = await call("adminMassReassignRider", payload);
      const fromName = activeRiders.find((r) => r.id === fromRiderId)?.name || "rider";
      onDone?.(
        `Mass reassign from ${fromName}: ${res?.moved ?? 0} moved, ${res?.queuedAtCap ?? 0} queued at cap (${res?.cap ?? dailyCap}).${res?.markUnavailable ? " Rider marked unavailable." : ""}`
      );
      onClose?.();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Mass Reassign Rider Orders"
      subtitle={sourceRider ? `Moving orders off ${sourceRider.name}` : "Reassign all or selected open orders from a rider"}
      onClose={() => !busy && onClose?.()}
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && (
          <div
            className="rounded-xl border p-3 font-semibold"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}
        <div>
          <label className={labelCls}>From Rider *</label>
          <select className={inputCls} value={fromRiderId} onChange={(e) => setFromRiderId(e.target.value)}>
            <option value="">Choose rider…</option>
            {activeRiders.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name} ({riderLoads.get(r.id) || 0}/{dailyCap} load)
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setMode("auto_by_area")}
            className={`rounded-xl border p-3 text-left transition-colors ${
              mode === "auto_by_area"
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)]"
            }`}
          >
            <div className="text-xs font-bold">Auto by Area</div>
            <div className={`mt-0.5 text-[10.5px] ${mode === "auto_by_area" ? "text-white/85" : "text-[var(--text-muted)]"}`}>
              Spread orders by area &amp; cap
            </div>
          </button>
          <button
            type="button"
            onClick={() => setMode("to_rider")}
            className={`rounded-xl border p-3 text-left transition-colors ${
              mode === "to_rider"
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)]"
            }`}
          >
            <div className="text-xs font-bold">To Specific Rider</div>
            <div className={`mt-0.5 text-[10.5px] ${mode === "to_rider" ? "text-white/85" : "text-[var(--text-muted)]"}`}>
              Hand orders to one rider
            </div>
          </button>
        </div>

        {mode === "to_rider" && (
          <div>
            <label className={labelCls}>Target Rider *</label>
            <select className={inputCls} value={toRiderId} onChange={(e) => setToRiderId(e.target.value)}>
              <option value="">Choose target rider…</option>
              {activeRiders
                .filter((r) => r.id !== fromRiderId)
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({riderLoads.get(r.id) || 0}/{dailyCap}) — {canonicalizeRiderAreas(r.assignedAreas).join(", ") || "No areas"}
                  </option>
                ))}
            </select>
          </div>
        )}

        {initialOrders.length > 0 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className={labelCls}>
                Orders Scope ({selectedOrderIds.size === 0 ? `All ${initialOrders.length}` : `${selectedOrderIds.size} selected`})
              </label>
              {selectedOrderIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedOrderIds(new Set())}
                  className="text-[11px] font-semibold hover:underline"
                  style={{ color: "var(--accent-ink)" }}
                >
                  Select All
                </button>
              )}
            </div>
            <div className="max-h-36 divide-y divide-[var(--border-hairline)] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] console-scroll">
              {initialOrders.map((o) => (
                <label key={o.id} className="flex cursor-pointer items-center gap-2 bg-[var(--bg-surface)] px-3 py-2 text-[11px] transition-colors hover:bg-[var(--bg-surface-hover)]">
                  <input
                    type="checkbox"
                    checked={selectedOrderIds.has(o.id)}
                    onChange={() => toggleOrder(o.id)}
                  />
                  <span className="tabular font-mono font-bold text-[var(--text-primary)]">#{o.globalOrderNumber || o.id}</span>
                  <span className="truncate text-[var(--text-secondary)]">{o.userName || o.customerName || "Customer"}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <label
          className="flex cursor-pointer items-center gap-2 rounded-xl border p-3 text-xs font-semibold"
          style={{
            backgroundColor: "var(--sem-amber-bg)",
            borderColor: "var(--sem-amber-bd)",
            color: "var(--sem-amber-fg)",
          }}
        >
          <input
            type="checkbox"
            checked={markUnavailable}
            onChange={(e) => setMarkUnavailable(e.target.checked)}
          />
          <span>Also mark source rider as unavailable (off duty / pause auto-assign)</span>
        </label>

        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="console-btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={busy} className="console-btn-primary">
            {busy ? "Reassigning…" : "Confirm Mass Reassign"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function ReenableRiderModal({ rider, onPasswordSaved, onClose, onDone }) {
  const [setPassword, setSetPassword] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const removedMs = tsToMs(rider?.removedAt);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (setPassword && (newPassword.length < 8 || newPassword.length > 64)) {
      return setError("The new temporary password must be 8 to 64 characters.");
    }
    setBusy(true);
    try {
      const payload = { riderId: rider.id };
      if (setPassword && newPassword) payload.newPassword = newPassword;
      const res = await call("adminReenableRider", payload);
      if (res?.passwordReset && newPassword) {
        onPasswordSaved?.(rider.id, newPassword);
      }
      const extras = [];
      if (res?.authRecreated) extras.push("Login account recreated.");
      if (res?.passwordReset) extras.push("Password changed and all active Rider App sessions were signed out.");
      onDone?.(
        `${rider.name || rider.email || "Rider"} re-enabled (starts Off Duty with Auto-Assign OFF).${extras.length ? ` ${extras.join(" ")}` : ""}`
      );
      onClose?.();
    } catch (err) {
      const msg = errText(err);
      setError(msg);
      if (/Auth login no longer exists/i.test(msg)) {
        setSetPassword(true);
      }
      setBusy(false);
    }
  };

  return (
    <Modal
      title={`Re-enable ${rider.name || rider.email || "Rider"}?`}
      subtitle={`${rider.phone || "No mobile"} · ${rider.email || "—"}${removedMs ? ` · Disabled ${fmtIstDateTime(removedMs)}` : ""}`}
      onClose={() => !busy && onClose?.()}
    >
      <form onSubmit={submit} className="space-y-4">
        {error && (
          <div
            className="rounded-xl border p-3 font-semibold"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}
        <div
          className="rounded-xl border p-3.5 space-y-1"
          style={{
            backgroundColor: "var(--sem-emerald-bg)",
            borderColor: "var(--sem-emerald-bd)",
            color: "var(--sem-emerald-fg)",
          }}
        >
          <div className="text-[10.5px] font-bold uppercase tracking-[0.04em]">What re-enabling does</div>
          <ul className="list-disc space-y-1 pl-4 text-[11.5px] font-medium leading-relaxed">
            <li>Re-enables this rider&apos;s login and restores the <span className="font-bold">rider</span> role.</li>
            <li>Clears disabled flags and restores their active profile and public mirror.</li>
            <li>Starts <span className="font-bold">Off Duty</span> with <span className="font-bold">Auto-Assign OFF</span> until you assign areas and turn duty on.</li>
          </ul>
        </div>

        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-xs font-semibold text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={setPassword}
            onChange={(e) => {
              setSetPassword(e.target.checked);
              if (!e.target.checked) setNewPassword("");
            }}
          />
          <span>Set a new temporary password</span>
        </label>

        {setPassword && (
          <div
            className="space-y-2 rounded-xl border p-3"
            style={{
              backgroundColor: "var(--sem-amber-bg)",
              borderColor: "var(--sem-amber-bd)",
              color: "var(--sem-amber-fg)",
            }}
          >
            <div className="text-[11px] font-medium">
              Warning: Changing this rider&apos;s password signs out any active Rider App sessions immediately. They must sign in again with the new password.
            </div>
            <div>
              <label className={labelCls}>New Temporary Password *</label>
              <input
                type="text"
                autoComplete="off"
                className={inputCls}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="At least 8 characters"
                minLength={8}
                maxLength={64}
                required={setPassword}
              />
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="console-btn-secondary"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {busy ? "Re-enabling…" : "Re-enable Rider"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function RidersPanel({
  riders,
  workers = [],
  todayRiderShifts = [],
  openOrders = [],
  bagsByOrder = new Map(),
  dailyCap = 30,
  error,
  setError,
  say,
  canManageRiders,
  canEditRiderProfile,
  canDeleteRiders,
  autoAssignmentEnabled,
  riderPasswords = {},
  passwordsLoading = false,
  onPasswordSaved,
  onRefreshPasswords,
  onOpenDeletionReports,
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [editingResetOpen, setEditingResetOpen] = useState(false);
  const [revealedIds, setRevealedIds] = useState(() => new Set());
  const [copiedId, setCopiedId] = useState("");
  const [drawerRider, setDrawerRider] = useState(null);

  const toggleRevealPassword = (rid) => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(rid)) next.delete(rid);
      else next.add(rid);
      return next;
    });
  };

  const copyRiderPassword = (rid, pw) => {
    if (!pw) return;
    navigator.clipboard?.writeText(pw).then(() => {
      setCopiedId(rid);
      window.setTimeout(() => setCopiedId((cur) => (cur === rid ? "" : cur)), 1800);
    }).catch(() => {});
  };

  const renderAdminPasswordStrip = (r) => {
    if (!canEditRiderProfile) return null;
    const entry = riderPasswords?.[r.id];
    const pw = entry?.password || "";
    const revealed = revealedIds.has(r.id);
    if (pw) {
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-1 text-[10.5px]"
        >
          <span className="font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">PW</span>
          <span className="font-mono font-bold text-[var(--text-primary)] select-all">
            {revealed ? pw : "••••••••"}
          </span>
          <button
            type="button"
            onClick={() => toggleRevealPassword(r.id)}
            className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {revealed ? "Hide" : "Show"}
          </button>
          <button
            type="button"
            onClick={() => copyRiderPassword(r.id, pw)}
            className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--accent-border)",
              color: "var(--accent-ink)",
            }}
          >
            {copiedId === r.id ? "Copied" : "Copy"}
          </button>
        </div>
      );
    }
    if (passwordsLoading) {
      return <div className="mt-1 text-[10px] text-[var(--text-muted)]">Loading password…</div>;
    }
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="mt-1.5 inline-flex flex-wrap items-center gap-1.5 text-[10.5px] text-[var(--text-muted)]"
      >
        <span>PW not saved</span>
        <button
          type="button"
          onClick={() => {
            setEditingResetOpen(true);
            setEditing(r);
          }}
          className="font-semibold hover:underline"
          style={{ color: "var(--accent-ink)" }}
        >
          Set / Reset
        </button>
      </div>
    );
  };
  const [massReassignState, setMassReassignState] = useState(null); // { rider, orders }
  const [reAutoConfirmOpen, setReAutoConfirmOpen] = useState(false);
  const [resetManualLocks, setResetManualLocks] = useState(false);
  const [reAutoResult, setReAutoResult] = useState(null);
  const [statusFilter, setStatusFilter] = useUrlState("status", () => {
    try {
      const sp = new URLSearchParams(window.location.search);
      if (sp.get("removed") === "1" || sp.get("removed") === "true") return "disabled";
    } catch {
      // ignore
    }
    return "active";
  });
  const [search, setSearch] = useState("");
  const [areaFilter, setAreaFilter] = useState("all");
  const [viewMode, setViewMode] = useState("table"); // table | rider_wise
  const [busyId, setBusyId] = useState("");
  const [globalBusy, setGlobalBusy] = useState(false);

  const riderLoads = useMemo(() => computeRiderOpenOrderCounts(openOrders), [openOrders]);
  const riderTasksMap = useMemo(() => buildRiderTasksMap(openOrders), [openOrders]);
  const shiftByRider = useMemo(() => {
    const m = new Map();
    for (const s of todayRiderShifts || []) {
      const rid = String(s.rider_id || s.riderId || "").trim();
      if (rid) m.set(rid, s);
    }
    return m;
  }, [todayRiderShifts]);
  const workerById = useMemo(() => new Map((workers || []).map((w) => [w.id, w])), [workers]);

  const { activeCount, disabledCount } = useMemo(() => {
    let active = 0;
    let disabled = 0;
    for (const r of riders || []) {
      if (isRiderDisabled(r)) disabled += 1;
      else if (!isTestRiderLike(r)) active += 1;
    }
    return { activeCount: active, disabledCount: disabled };
  }, [riders]);

  const list = useMemo(() => (riders || [])
    .filter((r) => {
      const dis = isRiderDisabled(r);
      if (statusFilter === "active") return !dis && !isTestRiderLike(r);
      if (statusFilter === "disabled") return dis;
      return true;
    })
    .filter((r) => {
      const areas = canonicalizeRiderAreas(r.assignedAreas);
      if (areaFilter === "none" && areas.length > 0) return false;
      if (areaFilter !== "all" && areaFilter !== "none") {
        if (!areas.some((a) => a.toLowerCase() === areaFilter.toLowerCase())) return false;
      }
      const q = search.trim().toLowerCase();
      return !q || [r.name, r.phone, r.email, ...areas, ...(r.assignedAreas || [])].some((v) => String(v || "").toLowerCase().includes(q));
    })
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))), [riders, statusFilter, search, areaFilter]);

  const [removing, setRemoving] = useState(null);
  const [confirmNoOrderRemove, setConfirmNoOrderRemove] = useState(null);
  const [reenabling, setReenabling] = useState(null);
  const [deletingTarget, setDeletingTarget] = useState(null); // { rider, openOrders }
  const [activeDeletionReport, setActiveDeletionReport] = useState(null);
  const [pendingConfirm, setPendingConfirm] = useState(null);

  const handleRunReAutoAssignAll = async () => {
    setGlobalBusy(true);
    setError("");
    try {
      const res = await call("adminReAutoAssignAll", { resetManualLocks: Boolean(resetManualLocks) });
      setReAutoResult(res || {});
      setReAutoConfirmOpen(false);
      say(
        `Re-Auto Assign All complete: ${res?.reassigned ?? 0} reassigned, ${res?.unchanged ?? 0} unchanged, ${res?.queuedAtCap ?? 0} queued at cap (${res?.cap ?? dailyCap}).`
      );
    } catch (err) {
      setError(errText(err));
    } finally {
      setGlobalBusy(false);
    }
  };

  const toggleGlobalAutoAssign = () => {
    if (!canManageRiders || globalBusy) return;
    const next = !autoAssignmentEnabled;
    setPendingConfirm({
      title: `Turn System Auto-Assignment ${next ? "ON" : "OFF"}?`,
      body: next
        ? "Turning auto-assignment ON will automatically assign new and eligible orders to on-duty configured riders based on area and proximity."
        : "Turning auto-assignment OFF pauses automatic order dispatch until you turn it back ON.",
      confirmLabel: next ? "Turn ON Auto-Assign" : "Turn OFF Auto-Assign",
      tone: next ? "primary" : "amber",
      onConfirm: async () => {
        setGlobalBusy(true);
        try {
          await call("adminSetAutoAssignment", { enabled: next });
          say(`Global auto-assignment turned ${next ? "ON" : "OFF"}.`);
        } catch (err) {
          setError(errText(err));
        } finally {
          setGlobalBusy(false);
        }
      },
    });
  };

  const runAutoAssignNow = () => {
    if (!canManageRiders || globalBusy) return;
    setPendingConfirm({
      title: "Run Auto-Assign Now?",
      body: "This will scan currently unassigned orders and immediately assign eligible ones to available on-duty riders matching area and proximity.",
      confirmLabel: "Run Auto-Assign Now",
      tone: "primary",
      onConfirm: async () => {
        setGlobalBusy(true);
        try {
          const res = await call("adminRetryAssignment", {});
          say(`Auto-assign run complete: ${res.assigned ?? 0} assigned, ${res.remaining ?? 0} remaining.`);
        } catch (err) {
          setError(errText(err));
        } finally {
          setGlobalBusy(false);
        }
      },
    });
  };

  const toggleRiderAutoAssign = (r) => {
    if (!canManageRiders || busyId) return;
    const current = r.autoAssignEnabled !== false;
    const next = !current;
    const name = r.name || "Rider";
    setPendingConfirm({
      title: `Turn Auto-Assign ${next ? "ON" : "OFF"} for ${name}?`,
      body: next
        ? `Auto-assignment will be enabled for ${name}. Any matching open unassigned orders for today may be assigned to them immediately.`
        : `${name} will stop receiving automatic assignments and will only take manually assigned orders.`,
      confirmLabel: next ? "Enable Auto-Assign" : "Disable Auto-Assign",
      tone: next ? "primary" : "amber",
      onConfirm: async () => {
        setBusyId(r.id);
        try {
          const res = await call("setRiderRole", { riderId: r.id, autoAssignEnabled: next });
          say(
            `Auto-assign for ${name}: ${next ? "Yes" : "No"}${
              next && res?.assignedOrders > 0 ? ` (${res.assignedOrders} today's open orders assigned)` : ""
            }.`
          );
        } catch (err) {
          setError(errText(err));
        } finally {
          setBusyId("");
        }
      },
    });
  };

  const doRemove = async (r, unassignOrders) => {
    setBusyId(r.id);
    try {
      await call("adminRemoveRider", { riderId: r.id, unassignOrders });
      say(`${r.name} disabled.${unassignOrders ? " Their orders are now under Needs a rider in the rider app." : ""} You can re-enable them from the Disabled tab.`);
      setRemoving(null);
    } catch (err) { setError(errText(err)); }
    setBusyId("");
  };

  const remove = async (r) => {
    setBusyId(r.id);
    let orders;
    try { ({ orders } = await call("adminRiderOpenOrders", { riderId: r.id })); }
    catch (err) { setError(errText(err)); setBusyId(""); return; }
    setBusyId("");
    if (orders.length === 0) {
      setConfirmNoOrderRemove(r);
      return;
    }
    setRemoving({ rider: r, orders });
  };

  const startPermanentDelete = async (r) => {
    setBusyId(r.id);
    setError("");
    const mergedMap = new Map();
    try {
      const res = await call("adminRiderOpenOrders", { riderId: r.id });
      for (const o of res?.orders || []) {
        const col = o.collection || "cartdetails";
        mergedMap.set(`${col}/${o.id}`, {
          id: o.id,
          collection: col,
          number: o.number || o.id,
          status: o.status || "",
        });
      }
    } catch {
      // Fallback to local openOrders if callable fails on a legacy disabled rider.
    }
    for (const o of openOrders || []) {
      if ([o.riderId, o.pickupRiderId, o.deliveryRiderId].includes(r.id)) {
        const col = o._collection || "cartdetails";
        const key = `${col}/${o.id}`;
        if (!mergedMap.has(key)) {
          mergedMap.set(key, {
            id: o.id,
            collection: col,
            number: o.globalOrderNumber != null ? String(o.globalOrderNumber) : o.id,
            status: o.status || "",
          });
        }
      }
    }
    setBusyId("");
    setDeletingTarget({ rider: r, openOrders: Array.from(mergedMap.values()) });
  };

  const executePermanentDelete = async (reason) => {
    const target = deletingTarget?.rider;
    if (!target) return;
    setBusyId(target.id);
    try {
      const res = await call("adminDeleteRider", {
        riderId: target.id,
        reason,
        unassignOrders: true,
      });
      const unassignedCount = Array.isArray(res?.unassignedOrders) ? res.unassignedOrders.length : 0;
      const summaryParts = [];
      if (res?.authPreservedForStaff) summaryParts.push("Auth preserved (staff portal account)");
      else if (res?.authDeleted) summaryParts.push("Auth deleted");
      else if (res?.authAlreadyMissing) summaryParts.push("Auth already missing");
      if (unassignedCount > 0) summaryParts.push(`${unassignedCount} open order${unassignedCount === 1 ? "" : "s"} unassigned`);
      if (res?.deletedShiftsCount > 0) summaryParts.push(`${res.deletedShiftsCount} shift${res.deletedShiftsCount === 1 ? "" : "s"}`);
      if (res?.deletedDeviceTokensCount > 0) summaryParts.push(`${res.deletedDeviceTokensCount} push token${res.deletedDeviceTokensCount === 1 ? "" : "s"}`);
      if (res?.deletedStorageFilesCount > 0) summaryParts.push(`${res.deletedStorageFilesCount} doc file${res.deletedStorageFilesCount === 1 ? "" : "s"}`);
      if (res?.unlinkedWorkersCount > 0) summaryParts.push(`${res.unlinkedWorkersCount} worker link${res.unlinkedWorkersCount === 1 ? "" : "s"} cleared`);
      if (res?.unlinkedStaffDirectoryCount > 0) summaryParts.push(`${res.unlinkedStaffDirectoryCount} staff link${res.unlinkedStaffDirectoryCount === 1 ? "" : "s"} cleared`);

      const report = await recordDeletionReport({
        category: "rider_delete",
        actionLabel: `Deleted Rider: ${target.name || target.email || target.id}`,
        reason,
        app: "b2b_portal",
        records: [
          {
            id: target.id,
            name: target.name || "",
            phone: target.phone || "",
            email: target.email || "",
            collection: "riders",
            status: "deleted",
            details: summaryParts.join(" · ") || "Rider profile & linked data deleted",
          },
        ],
      });
      setDrawerRider((cur) => (cur?.id === target.id ? null : cur));
      setActiveDeletionReport(report);
      say(
        `${target.name || target.email || "Rider"} permanently deleted.${unassignedCount > 0 ? ` ${unassignedCount} open order(s) moved to Needs a rider.` : ""} Audit report saved.`
      );
    } finally {
      setBusyId("");
    }
  };

  const roleLabel = (r) => (r.role === "admin" ? "Admin" : r.role === "riderManager" ? "Manager" : "Rider");

  return (
    <div className="space-y-4">
      {error && (
        <div
          className="flex items-start justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          <span>{error}</span>
          <button type="button" onClick={() => setError("")} aria-label="Dismiss error">✕</button>
        </div>
      )}

      {/* Global Auto-Assignment Bar */}
      <div className="console-bento flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 lg:px-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.04em] text-[var(--text-primary)]">
              System Auto-Assignment
            </span>
            <StatusPill
              size="xs"
              tone={autoAssignmentEnabled ? "emerald" : "amber"}
              label={autoAssignmentEnabled ? "Active" : "Paused"}
            />
          </div>
          <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
            Matches order backend area to configured riders (or nearest configured rider by proximity). Riders without regions or set to No are skipped.
          </p>
        </div>
        {canManageRiders && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={globalBusy}
              onClick={() => {
                setResetManualLocks(false);
                setReAutoConfirmOpen(true);
              }}
              className="console-btn-secondary py-1.5 px-3 text-[12px]"
            >
              Re-Auto Assign All
            </button>
            <button
              type="button"
              disabled={globalBusy}
              onClick={() => setMassReassignState({ rider: null, orders: [] })}
              className="console-btn-secondary py-1.5 px-3 text-[12px]"
            >
              Mass Reassign
            </button>
            <button
              type="button"
              disabled={globalBusy}
              onClick={runAutoAssignNow}
              className="console-btn-secondary py-1.5 px-3 text-[12px]"
              style={{ color: "var(--accent-ink)" }}
            >
              {globalBusy ? "Working…" : "Auto-Assign Now"}
            </button>
            <button
              type="button"
              disabled={globalBusy}
              onClick={toggleGlobalAutoAssign}
              className={autoAssignmentEnabled ? "console-btn-secondary py-1.5 px-3 text-[12px]" : "console-btn-primary py-1.5 px-3 text-[12px]"}
            >
              {autoAssignmentEnabled ? "Turn OFF" : "Turn ON"}
            </button>
          </div>
        )}
      </div>

      {reAutoResult && (
        <div
          className="rounded-xl border p-4 text-xs space-y-2"
          style={{
            backgroundColor: "var(--sem-violet-bg)",
            borderColor: "var(--sem-violet-bd)",
            color: "var(--sem-violet-fg)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="font-bold">
              Last Re-Auto Assign All Summary (Cap: {reAutoResult.cap ?? dailyCap})
            </div>
            <button type="button" onClick={() => setReAutoResult(null)} className="font-semibold hover:underline">
              Dismiss
            </button>
          </div>
          <div className="flex flex-wrap gap-2 font-semibold">
            <StatusPill size="xs" tone="slate" label={`Reassigned: ${reAutoResult.reassigned ?? 0}`} />
            <StatusPill size="xs" tone="slate" label={`Unchanged: ${reAutoResult.unchanged ?? 0}`} />
            <StatusPill size="xs" tone="amber" label={`Queued at Cap: ${reAutoResult.queuedAtCap ?? 0}`} />
            <StatusPill size="xs" tone="rose" label={`Past-Day Overdue: ${reAutoResult.pastDayOverdueCount ?? 0}`} />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <SlidingTabs
          tabs={[
            { id: "active", label: "Active", count: activeCount },
            { id: "disabled", label: "Disabled", count: disabledCount },
            { id: "all", label: "All", count: activeCount + disabledCount },
          ]}
          activeId={statusFilter}
          onChange={setStatusFilter}
          layoutId="riders-status-tabs"
        />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, mobile, area…"
          className="console-input w-full max-w-xs py-1.5 text-xs"
        />
        <select
          value={areaFilter}
          onChange={(e) => setAreaFilter(e.target.value)}
          className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
        >
          <option value="all">All Areas</option>
          <option value="none">No Region</option>
          {ALL_AREA_NAMES.map((a) => (
            <option key={a} value={a}>{a}</option>
          ))}
        </select>
        <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-xs font-medium">
          <button
            type="button"
            onClick={() => setViewMode("table")}
            className={`rounded-md px-2.5 py-1 transition-colors ${viewMode === "table" ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)] font-semibold" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            Table
          </button>
          <button
            type="button"
            onClick={() => setViewMode("rider_wise")}
            className={`rounded-md px-2.5 py-1 transition-colors ${viewMode === "rider_wise" ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)] font-semibold" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"}`}
          >
            Rider-Wise
          </button>
        </div>
        {canManageRiders && (
          <button onClick={() => setAdding(true)} className="console-btn-primary ml-auto py-1.5 px-3.5 text-[12px]">
            + Add rider
          </button>
        )}
      </div>

      {riders === null && !error ? (
        <div className="console-bento p-8 text-center text-sm font-medium text-[var(--text-muted)]">Loading riders…</div>
      ) : list.length === 0 ? (
        <div className="console-bento p-8 text-center text-sm font-medium text-[var(--text-muted)]">
          {statusFilter === "disabled" ? "No disabled riders." : statusFilter === "all" ? "No riders match your filters." : "No active riders yet."}
        </div>
      ) : viewMode === "rider_wise" ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {list.map((r) => {
            const areas = canonicalizeRiderAreas(r.assignedAreas);
            const removed = isRiderDisabled(r);
            const removedMs = tsToMs(r.removedAt);
            const isRider = !r.role || r.role === "rider";
            const load = Number(riderLoads.get(r.id) || 0);
            const rTasks = riderTasksMap.get(r.id) || { pickups: [], deliveries: [] };
            const sh = shiftByRider.get(r.id);
            const linkedW = r.linkedWorkerId ? workerById.get(r.linkedWorkerId) : null;
            const loadPct = Math.min(100, Math.round((load / Math.max(1, dailyCap)) * 100));
            return (
              <div
                key={r.id}
                onClick={() => setDrawerRider(r)}
                className="console-bento console-bento-interactive cursor-pointer p-4 space-y-2.5"
                style={removed ? { borderColor: "var(--sem-rose-bd)", boxShadow: "inset 3px 0 0 #e11d48" } : undefined}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="truncate font-display text-sm font-semibold text-[var(--text-primary)]">{r.name || "—"}</span>
                      <StatusPill size="xs" tone="violet" label={String(r.riderType || "b2c").toUpperCase()} />
                      {removed && <StatusPill size="xs" tone="rose" label="Disabled" />}
                    </div>
                    <div className="truncate text-[11px] text-[var(--text-muted)]">{r.phone || "No mobile"} · {r.email || "—"}</div>
                    {removed && removedMs > 0 && (
                      <div className="mt-0.5 text-[10px] font-medium" style={{ color: "var(--sem-rose-fg)" }}>Disabled {fmtIstDateTime(removedMs)}</div>
                    )}
                    {renderAdminPasswordStrip(r)}
                  </div>
                  <span
                    className="tabular shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-bold"
                    style={
                      load >= dailyCap
                        ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
                        : { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                    }
                  >
                    {load} / {dailyCap}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5 text-[10px] font-semibold">
                  <StatusPill size="xs" tone="amber" label={`Pickup: ${rTasks.pickups.length}`} />
                  <StatusPill size="xs" tone="violet" label={`Delivery: ${rTasks.deliveries.length}`} />
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                  <div
                    className={`h-full rounded-full ${load >= dailyCap ? "bg-rose-500" : load >= Math.ceil(dailyCap * 0.8) ? "bg-amber-500" : "bg-[var(--accent)]"}`}
                    style={{ width: `${loadPct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-1">
                  {areas.length ? areas.map((a) => (
                    <span key={a} className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">{a}</span>
                  )) : <span className="text-[10px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>No region</span>}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[10.5px] text-[var(--text-muted)]">
                  <span className="tabular">
                    {sh ? `In ${fmtShiftShort(sh.check_in_at_ms || sh.check_in_at)} · Out ${fmtShiftShort(sh.check_out_at_ms || sh.check_out_at)}` : "No shift today"}
                  </span>
                  {linkedW && <StatusPill size="xs" tone="blue" label={`Worker: ${linkedW.name}`} />}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5" onClick={(e) => e.stopPropagation()}>
                  {(!removed || load > 0) && (
                    <button
                      type="button"
                      onClick={() => setDrawerRider(r)}
                      className="console-btn-secondary py-1 px-2.5 text-[11px]"
                    >
                      Orders ({load})
                    </button>
                  )}
                  {removed ? (
                    <>
                      {isRider && canManageRiders && (
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => setReenabling(r)}
                          className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60"
                          style={{
                            backgroundColor: "var(--sem-emerald-bg)",
                            borderColor: "var(--sem-emerald-bd)",
                            color: "var(--sem-emerald-fg)",
                          }}
                        >
                          Re-enable
                        </button>
                      )}
                      {isRider && canDeleteRiders && (
                        <button
                          type="button"
                          disabled={busyId === r.id}
                          onClick={() => startPermanentDelete(r)}
                          className="console-btn-danger py-1 px-2.5 text-[11px]"
                        >
                          {busyId === r.id ? "Checking…" : "Delete"}
                        </button>
                      )}
                    </>
                  ) : (
                    canManageRiders && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            const rOrders = openOrders.filter((o) =>
                              [o.riderId, o.pickupRiderId, o.deliveryRiderId].includes(r.id)
                            );
                            setMassReassignState({ rider: r, orders: rOrders });
                          }}
                          className="console-btn-secondary py-1 px-2.5 text-[11px]"
                        >
                          Reassign
                        </button>
                        <button
                          type="button"
                          onClick={() => { setEditingResetOpen(false); setEditing(r); }}
                          className="console-btn-secondary py-1 px-2.5 text-[11px]"
                          style={{ color: "var(--accent-ink)" }}
                        >
                          Edit
                        </button>
                        {isRider && canDeleteRiders && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => remove(r)}
                              className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60"
                              style={{
                                backgroundColor: "var(--sem-amber-bg)",
                                borderColor: "var(--sem-amber-bd)",
                                color: "var(--sem-amber-fg)",
                              }}
                            >
                              Disable
                            </button>
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => startPermanentDelete(r)}
                              className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60"
                              style={{
                                backgroundColor: "var(--sem-rose-bg)",
                                borderColor: "var(--sem-rose-bd)",
                                color: "var(--sem-rose-fg)",
                              }}
                            >
                              Delete
                            </button>
                          </>
                        )}
                      </>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <>
          {/* Mobile / Tablet Card List */}
          <div className="space-y-3 lg:hidden">
            {list.map((r) => {
              const docs = r.documents || {};
              const removed = isRiderDisabled(r);
              const removedMs = tsToMs(r.removedAt);
              const isRider = !r.role || r.role === "rider";
              const areas = canonicalizeRiderAreas(r.assignedAreas);
              const rawToggleOn = r.autoAssignEnabled !== false;
              const load = Number(riderLoads.get(r.id) || 0);
              const rTasks = riderTasksMap.get(r.id) || { pickups: [], deliveries: [] };
              const sh = shiftByRider.get(r.id);
              const linkedW = r.linkedWorkerId ? workerById.get(r.linkedWorkerId) : null;
              return (
                <div
                  key={r.id}
                  onClick={() => setDrawerRider(r)}
                  className="console-bento cursor-pointer p-4 space-y-3"
                  style={removed ? { borderColor: "var(--sem-rose-bd)", boxShadow: "inset 3px 0 0 #e11d48" } : undefined}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-display text-sm font-semibold text-[var(--text-primary)]">{r.name || "—"}</span>
                        <StatusPill size="xs" tone="violet" label={String(r.riderType || "b2c").toUpperCase()} />
                        {linkedW && <StatusPill size="xs" tone="blue" label={`Worker: ${linkedW.name}`} />}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                        {r.phone || "—"} · {r.email || "—"}{!isRider ? ` · ${roleLabel(r)}` : ""}
                      </div>
                      {renderAdminPasswordStrip(r)}
                    </div>
                    <StatusPill
                      size="xs"
                      tone={removed ? "rose" : r.onDuty ? "emerald" : "slate"}
                      label={removed ? "Disabled" : r.onDuty ? "On duty" : "Off duty"}
                    />
                  </div>

                  {removed && removedMs > 0 && (
                    <div className="text-[10.5px] font-medium" style={{ color: "var(--sem-rose-fg)" }}>
                      Disabled {fmtIstDateTime(removedMs)}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span
                      className="tabular rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-bold"
                      style={
                        load >= dailyCap
                          ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
                          : load >= Math.ceil(dailyCap * 0.8)
                            ? { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                            : { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                      }
                    >
                      {load} / {dailyCap} load
                    </span>
                    <StatusPill size="xs" tone="amber" label={`P: ${rTasks.pickups.length}`} />
                    <StatusPill size="xs" tone="violet" label={`D: ${rTasks.deliveries.length}`} />
                    {sh && (
                      <span className="tabular text-[var(--text-muted)]">
                        In {fmtShiftShort(sh.check_in_at_ms || sh.check_in_at)} · Out {fmtShiftShort(sh.check_out_at_ms || sh.check_out_at)}
                      </span>
                    )}
                    {!removed && isRider && canManageRiders && (
                      <button
                        type="button"
                        disabled={busyId === r.id}
                        onClick={(e) => { e.stopPropagation(); toggleRiderAutoAssign(r); }}
                        className="ml-auto rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold"
                        style={
                          rawToggleOn
                            ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent-ink)" }
                            : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-muted)" }
                        }
                      >
                        Auto: {rawToggleOn ? "Yes" : "No"}
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1">
                    {areas.length ? areas.map((a) => (
                      <span key={a} className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">{a}</span>
                    )) : <span className="text-[10.5px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>No region</span>}
                    {DOC_TYPES.map((t) => (
                      <span
                        key={t.key}
                        className="rounded-full border px-2 py-0.5 text-[9.5px] font-semibold"
                        style={
                          docs[t.key]
                            ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                            : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-subtle)" }
                        }
                      >
                        {t.key === "aadhaar" ? "Aadhaar" : "License"} {docs[t.key] ? "✓" : "Not uploaded"}
                      </span>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5" onClick={(e) => e.stopPropagation()}>
                    {(!removed || load > 0) && (
                      <button
                        type="button"
                        onClick={() => setDrawerRider(r)}
                        className="console-btn-secondary py-1 px-2.5 text-[11px]"
                      >
                        Orders ({load})
                      </button>
                    )}
                    {removed ? (
                      <>
                        {isRider && canManageRiders && (
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => setReenabling(r)}
                            className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-60"
                            style={{
                              backgroundColor: "var(--sem-emerald-bg)",
                              borderColor: "var(--sem-emerald-bd)",
                              color: "var(--sem-emerald-fg)",
                            }}
                          >
                            Re-enable
                          </button>
                        )}
                        {isRider && canDeleteRiders && (
                          <button
                            type="button"
                            disabled={busyId === r.id}
                            onClick={() => startPermanentDelete(r)}
                            className="console-btn-danger py-1 px-2.5 text-[11px]"
                          >
                            {busyId === r.id ? "Checking…" : "Delete"}
                          </button>
                        )}
                      </>
                    ) : (
                      canManageRiders && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              const rOrders = openOrders.filter((o) =>
                                [o.riderId, o.pickupRiderId, o.deliveryRiderId].includes(r.id)
                              );
                              setMassReassignState({ rider: r, orders: rOrders });
                            }}
                            className="console-btn-secondary py-1 px-2.5 text-[11px]"
                          >
                            Reassign
                          </button>
                          <button
                            type="button"
                            onClick={() => { setEditingResetOpen(false); setEditing(r); }}
                            className="console-btn-secondary py-1 px-2.5 text-[11px]"
                            style={{ color: "var(--accent-ink)" }}
                          >
                            Edit
                          </button>
                          {isRider && canDeleteRiders && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => remove(r)}
                                className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-60"
                                style={{
                                  backgroundColor: "var(--sem-amber-bg)",
                                  borderColor: "var(--sem-amber-bd)",
                                  color: "var(--sem-amber-fg)",
                                }}
                              >
                                {busyId === r.id ? "Working…" : "Disable"}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => startPermanentDelete(r)}
                                className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-60"
                                style={{
                                  backgroundColor: "var(--sem-rose-bg)",
                                  borderColor: "var(--sem-rose-bd)",
                                  color: "var(--sem-rose-fg)",
                                }}
                              >
                                Delete
                              </button>
                            </>
                          )}
                        </>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop Table */}
          <div className="console-bento hidden overflow-x-auto lg:block">
            <table className="console-table">
              <thead>
                <tr>
                  <th>Rider</th>
                  <th>Assigned Store</th>
                  <th>Load / Shift</th>
                  <th>System Areas</th>
                  <th>Auto-Assign</th>
                  <th>Documents</th>
                  <th>Status</th>
                  <th className="text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => {
                  const docs = r.documents || {};
                  const removed = isRiderDisabled(r);
                  const removedMs = tsToMs(r.removedAt);
                  const isRider = !r.role || r.role === "rider";
                  const areas = canonicalizeRiderAreas(r.assignedAreas);
                  const autoAssignOn = r.autoAssignEnabled !== false && areas.length > 0;
                  const rawToggleOn = r.autoAssignEnabled !== false;
                  const load = Number(riderLoads.get(r.id) || 0);
                  const rTasks = riderTasksMap.get(r.id) || { pickups: [], deliveries: [] };
                  const sh = shiftByRider.get(r.id);
                  const linkedW = r.linkedWorkerId ? workerById.get(r.linkedWorkerId) : null;
                  const assignedStoreLabel =
                    r.assignedStoreName ||
                    r.storeName ||
                    (r.assignedStoreId === "bhugaon-outlet" || r.storeId === "bhugaon-outlet"
                      ? "Bhugaon Outlet"
                      : "Kothrud HQ");
                  return (
                    <tr
                      key={r.id}
                      onClick={() => setDrawerRider(r)}
                      className="cursor-pointer transition-colors"
                      style={removed ? { boxShadow: "inset 3px 0 0 #e11d48" } : undefined}
                    >
                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[var(--text-primary)]">{r.name || "—"}</span>
                          <StatusPill size="xs" tone="violet" label={String(r.riderType || "b2c").toUpperCase()} />
                          {linkedW && <StatusPill size="xs" tone="blue" label={`Worker: ${linkedW.name}`} />}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">{r.phone || "—"} · {r.email}{!isRider ? ` · ${roleLabel(r)}` : ""}</div>
                        {renderAdminPasswordStrip(r)}
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="inline-flex items-center rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-primary)]">
                          {assignedStoreLabel}
                        </span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className="tabular rounded-full border px-2 py-0.5 font-mono text-[10.5px] font-bold"
                            style={
                              load >= dailyCap
                                ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
                                : load >= Math.ceil(dailyCap * 0.8)
                                  ? { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                                  : { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                            }
                          >
                            {load} / {dailyCap}
                          </span>
                          <StatusPill size="xs" tone="amber" label={`P: ${rTasks.pickups.length}`} />
                          <StatusPill size="xs" tone="violet" label={`D: ${rTasks.deliveries.length}`} />
                        </div>
                        {sh && (
                          <div className="tabular mt-1 text-[10px] text-[var(--text-muted)]">
                            In {fmtShiftShort(sh.check_in_at_ms || sh.check_in_at)} · Out {fmtShiftShort(sh.check_out_at_ms || sh.check_out_at)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {areas.length ? (
                          <div className="flex flex-wrap gap-1">
                            {areas.map((a) => (
                              <span key={a} className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                                {a}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="font-semibold" style={{ color: "var(--sem-amber-fg)" }}>No region</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        {removed || !isRider ? (
                          <span className="text-[var(--text-subtle)]">—</span>
                        ) : (
                          <div className="flex flex-col items-start gap-1">
                            {canManageRiders ? (
                              <button
                                type="button"
                                disabled={busyId === r.id}
                                onClick={() => toggleRiderAutoAssign(r)}
                                title="Toggle per-rider auto-assignment (Yes / No)"
                                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-50"
                                style={
                                  rawToggleOn
                                    ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent-ink)" }
                                    : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-muted)" }
                                }
                              >
                                {rawToggleOn ? "Yes" : "No"}
                              </button>
                            ) : (
                              <StatusPill size="xs" tone={rawToggleOn ? "blue" : "slate"} label={rawToggleOn ? "Yes" : "No"} />
                            )}
                            {areas.length === 0 && (
                              <span className="text-[10px] font-medium" style={{ color: "var(--sem-amber-fg)" }}>
                                Skipped (no region)
                              </span>
                            )}
                            {areas.length > 0 && !autoAssignOn && (
                              <span className="text-[10px] text-[var(--text-muted)]">Manual only</span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {DOC_TYPES.map((t) => (
                          <span
                            key={t.key}
                            className="mr-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold"
                            style={
                              docs[t.key]
                                ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                                : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-subtle)" }
                            }
                          >
                            {t.key === "aadhaar" ? "Aadhaar" : "License"} {docs[t.key] ? "✓" : "Not uploaded"}
                          </span>
                        ))}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <StatusPill
                          size="xs"
                          tone={removed ? "rose" : r.onDuty ? "emerald" : "slate"}
                          label={removed ? "Disabled" : r.onDuty ? "On duty" : "Off duty"}
                        />
                        {removed && removedMs > 0 && (
                          <div className="mt-1 text-[10px] font-medium" style={{ color: "var(--sem-rose-fg)" }}>
                            Removed {fmtIstDateTime(removedMs)}
                          </div>
                        )}
                        {!removed && (() => {
                          const rp = { ...DEFAULT_RIDER_PERMISSIONS, ...(r.rider_permissions || {}) };
                          return (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {!rp.canUseRackHub && (
                                <span
                                  className="rounded border px-1.5 py-0.5 text-[9.5px] font-bold"
                                  style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
                                >
                                  Hub Locked
                                </span>
                              )}
                              {!rp.canOverrideRackSlot && (
                                <span
                                  className="rounded border px-1.5 py-0.5 text-[9.5px] font-bold"
                                  style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
                                >
                                  Slot Override Off
                                </span>
                              )}
                              {rp.canForceUnassignBag && (
                                <span
                                  className="rounded border px-1.5 py-0.5 text-[9.5px] font-bold"
                                  style={{ backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)", color: "var(--sem-violet-fg)" }}
                                >
                                  Can Free Bag
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {(!removed || load > 0) && (
                            <button
                              type="button"
                              onClick={() => setDrawerRider(r)}
                              className="console-btn-secondary py-1 px-2.5 text-[11px]"
                            >
                              Orders ({load})
                            </button>
                          )}
                          {removed ? (
                            <>
                              {isRider && canManageRiders && (
                                <button
                                  type="button"
                                  disabled={busyId === r.id}
                                  onClick={() => setReenabling(r)}
                                  className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60"
                                  style={{
                                    backgroundColor: "var(--sem-emerald-bg)",
                                    borderColor: "var(--sem-emerald-bd)",
                                    color: "var(--sem-emerald-fg)",
                                  }}
                                >
                                  Re-enable
                                </button>
                              )}
                              {isRider && canDeleteRiders && (
                                <button
                                  type="button"
                                  disabled={busyId === r.id}
                                  onClick={() => startPermanentDelete(r)}
                                  className="console-btn-danger py-1 px-2.5 text-[11px]"
                                >
                                  {busyId === r.id ? "Checking…" : "Delete"}
                                </button>
                              )}
                            </>
                          ) : (
                            canManageRiders && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rOrders = openOrders.filter((o) =>
                                      [o.riderId, o.pickupRiderId, o.deliveryRiderId].includes(r.id)
                                    );
                                    setMassReassignState({ rider: r, orders: rOrders });
                                  }}
                                  className="console-btn-secondary py-1 px-2.5 text-[11px]"
                                >
                                  Reassign
                                </button>
                                <button
                                  type="button"
                                  onClick={() => { setEditingResetOpen(false); setEditing(r); }}
                                  className="console-btn-secondary py-1 px-2.5 text-[11px]"
                                  style={{ color: "var(--accent-ink)" }}
                                >
                                  Edit
                                </button>
                                {isRider && canDeleteRiders && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busyId === r.id}
                                      onClick={() => remove(r)}
                                      className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60"
                                      style={{
                                        backgroundColor: "var(--sem-amber-bg)",
                                        borderColor: "var(--sem-amber-bd)",
                                        color: "var(--sem-amber-fg)",
                                      }}
                                    >
                                      {busyId === r.id ? "Working…" : "Disable"}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={busyId === r.id}
                                      onClick={() => startPermanentDelete(r)}
                                      className="rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-opacity hover:opacity-85 disabled:opacity-60"
                                      style={{
                                        backgroundColor: "var(--sem-rose-bg)",
                                        borderColor: "var(--sem-rose-bd)",
                                        color: "var(--sem-rose-fg)",
                                      }}
                                    >
                                      Delete
                                    </button>
                                  </>
                                )}
                              </>
                            )
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}

      {removing && (
        <Modal title={`Disable ${removing.rider.name}?`} subtitle={`${removing.orders.length} order${removing.orders.length === 1 ? " is" : "s are"} still assigned to this rider`} onClose={() => setRemoving(null)}>
          <div className="max-h-64 divide-y divide-[var(--border-hairline)] overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] console-scroll">
            {removing.orders.map((o) => (
              <div key={`${o.collection}-${o.id}`} className="flex items-center justify-between gap-3 p-3">
                <div>
                  <div className="tabular font-bold text-[var(--text-primary)]">#{o.number}{o.collection === "hostels_orders" ? " · Hostel" : ""}</div>
                  <div className="text-[var(--text-muted)]">{o.area || "No area"} · pickup {o.pickupDate || "—"} · drop {o.dropDate || "—"}</div>
                </div>
                <StatusPill size="xs" tone="slate" label={o.status || "new"} />
              </div>
            ))}
          </div>
          <p className="text-[var(--text-secondary)]">
            If you disable them, these orders are taken off {removing.rider.name} and appear under “Needs a rider” in the rider app until a manager assigns someone. Their login is switched off and you can re-enable them later from the Disabled tab.
          </p>
          <div className="flex gap-2">
            <button disabled={busyId === removing.rider.id} onClick={() => doRemove(removing.rider, true)} className="flex-1 rounded-lg bg-amber-600 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60">
              {busyId === removing.rider.id ? "Disabling…" : "Unassign orders and disable"}
            </button>
            <button onClick={() => setRemoving(null)} className="console-btn-secondary">Cancel</button>
          </div>
        </Modal>
      )}
      {adding && (
        <AddRiderModal
          allRiders={riders || []}
          onClose={() => setAdding(false)}
          onDone={(msg) => {
            say(msg);
            onRefreshPasswords?.();
          }}
        />
      )}
      {editing && (
        <EditRiderModal
          rider={editing}
          allRiders={riders || []}
          workers={workers}
          canEditProfile={canEditRiderProfile}
          savedPassword={riderPasswords?.[editing.id]?.password || null}
          initialOpenPasswordReset={editingResetOpen}
          onPasswordSaved={onPasswordSaved}
          onClose={() => {
            setEditing(null);
            setEditingResetOpen(false);
          }}
          onDone={say}
        />
      )}
      {drawerRider && (
        <Suspense fallback={null}>
          <AdminRiderOrdersDrawer
            rider={drawerRider}
          allRiders={riders || []}
          orders={openOrders}
          bagsByOrder={bagsByOrder}
          riderLoads={riderLoads}
          dailyCap={dailyCap}
          linkedWorker={drawerRider.linkedWorkerId ? workerById.get(drawerRider.linkedWorkerId) : null}
          canManage={canManageRiders}
          canDelete={canDeleteRiders}
          onOpenMassReassign={(r, rOrders) => {
            setDrawerRider(null);
            setMassReassignState({ rider: r, orders: rOrders });
          }}
          onEditRider={(r) => {
            setDrawerRider(null);
            setEditingResetOpen(false);
            setEditing(r);
          }}
          onDisableRider={(r) => {
            setDrawerRider(null);
            remove(r);
          }}
          onReenableRider={(r) => {
            setDrawerRider(null);
            setReenabling(r);
          }}
          onDeleteRider={(r) => {
            setDrawerRider(null);
            startPermanentDelete(r);
          }}
          onToast={say}
          onError={setError}
          onClose={() => setDrawerRider(null)}
        />
        </Suspense>
      )}
      {reenabling && (
        <ReenableRiderModal
          rider={reenabling}
          onPasswordSaved={onPasswordSaved}
          onClose={() => setReenabling(null)}
          onDone={say}
        />
      )}
      {massReassignState && (
        <MassReassignModal
          sourceRider={massReassignState.rider}
          initialOrders={massReassignState.orders}
          allRiders={riders || []}
          riderLoads={riderLoads}
          dailyCap={dailyCap}
          onDone={say}
          onClose={() => setMassReassignState(null)}
        />
      )}
      {reAutoConfirmOpen && (
        <Modal
          title="Re-Auto Assign All Open Orders?"
          subtitle={`Applies area/proximity rules & enforces daily cap (${dailyCap}/rider)`}
          onClose={() => !globalBusy && setReAutoConfirmOpen(false)}
        >
          <div className="space-y-4 text-xs">
            <p className="font-medium leading-relaxed text-[var(--text-secondary)]">
              Scans all open orders across active collections and reassigns them to eligible on-duty riders based on canonical area coverage and the {dailyCap}-order daily cap.
            </p>
            <label
              className="flex cursor-pointer items-center gap-2 rounded-xl border p-3 font-semibold"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
                color: "var(--sem-amber-fg)",
              }}
            >
              <input
                type="checkbox"
                checked={resetManualLocks}
                onChange={(e) => setResetManualLocks(e.target.checked)}
              />
              <span>Reset manual assignment locks (re-evaluate manually assigned orders too)</span>
            </label>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={globalBusy}
                onClick={() => setReAutoConfirmOpen(false)}
                className="console-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={globalBusy}
                onClick={handleRunReAutoAssignAll}
                className="console-btn-primary"
              >
                {globalBusy ? "Running…" : "Confirm Re-Auto Assign All"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      <DestructiveConfirmModal
        open={Boolean(confirmNoOrderRemove)}
        tone="warning"
        confirmKeyword="DISABLE"
        title="Disable Delivery Rider?"
        subtitle="Reversible: can be re-enabled anytime"
        targetLabel={confirmNoOrderRemove ? `${confirmNoOrderRemove.name || confirmNoOrderRemove.email} (${confirmNoOrderRemove.phone || ""})` : ""}
        consequences={[
          "Switches off this rider's login immediately in Firebase Auth.",
          "Removes the rider from active area assignments and pauses auto-assign.",
          "Historical completed orders remain linked; you can re-enable them anytime from the Disabled tab.",
        ]}
        confirmLabel="Disable Rider"
        onConfirm={() => doRemove(confirmNoOrderRemove, false)}
        onClose={() => setConfirmNoOrderRemove(null)}
      />
      <DestructiveConfirmModal
        open={Boolean(deletingTarget)}
        tone="danger"
        confirmKeyword="DELETE"
        requireReason={true}
        reasonLabel="Deletion Reason"
        reasonPlaceholder="e.g. Left team, duplicate account, test rider"
        title="Permanently Delete Rider Account?"
        subtitle="Irreversible wipe across Auth, Firestore & Storage"
        targetLabel={
          deletingTarget?.rider
            ? `${deletingTarget.rider.name || deletingTarget.rider.email || deletingTarget.rider.id} (${deletingTarget.rider.phone || "No mobile"} · ${deletingTarget.rider.email || deletingTarget.rider.id})`
            : ""
        }
        consequences={[
          ...(deletingTarget?.openOrders?.length
            ? [`Unassigns ${deletingTarget.openOrders.length} open order${deletingTarget.openOrders.length === 1 ? "" : "s"} back to the "Needs a rider" queue immediately.`]
            : []),
          "Deletes the Firebase Auth login account permanently (preserved only if the UID also owns a Staff Portal account).",
          "Deletes rider profile, public mirror, saved password vault, live GPS location, push tokens, shift logs, and uploaded Aadhaar/License documents.",
          "Unlinks this rider from Dark Store Workers and Staff Directory records.",
          "Historical completed and cancelled orders remain untouched for billing and audit.",
          "Saves a permanent Deletion Audit Report (CSV/Excel/PDF) and logs to Activity Log.",
        ]}
        confirmLabel="Delete Permanently"
        onConfirm={executePermanentDelete}
        onClose={() => setDeletingTarget(null)}
      />
      <DeletionReportModal
        report={activeDeletionReport}
        onClose={() => setActiveDeletionReport(null)}
        onOpenAllReports={onOpenDeletionReports}
      />
      {pendingConfirm && (
        <Modal title={pendingConfirm.title} onClose={() => setPendingConfirm(null)}>
          <div className="space-y-4 text-xs">
            <p className="font-medium leading-relaxed text-[var(--text-secondary)]">{pendingConfirm.body}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="console-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = pendingConfirm.onConfirm;
                  setPendingConfirm(null);
                  fn?.();
                }}
                className={pendingConfirm.tone === "amber" ? "rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700" : "console-btn-primary"}
              >
                {pendingConfirm.confirmLabel || "Confirm"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

export default function AdminRiders() {
  const navigate = useNavigate();
  const { client, logout, isViewer, permissions } = useHostelAuth();
  const { notify } = useConsoleNotice();
  const { getManagerPortalUrl } = useStore();
  const isFullStaff = client?.role === "admin" || client?.role === "developer" || client?.adminPermissions === true || isStrictAdminUser(client);
  const canManageRiders = !isViewer && Boolean(isFullStaff || permissions?.canManageRiders);
  const canDeleteRiders = !isViewer && Boolean(isFullStaff || permissions?.canDelete);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tab, setTab] = useUrlState("tab", "directory");
  const [riders, setRiders] = useState(null);
  const [workers, setWorkers] = useState([]);
  const [todayRiderShifts, setTodayRiderShifts] = useState([]);
  const [cartOrders, setCartOrders] = useState([]);
  const [hostelOrders, setHostelOrders] = useState([]);
  const [bags, setBags] = useState([]);
  const [autoAssignmentEnabled, setAutoAssignmentEnabled] = useState(false);
  const [dailyCap, setDailyCap] = useState(30);
  const [error, setErrorRaw] = useState("");
  const [riderPasswords, setRiderPasswords] = useState({});
  const [passwordsLoading, setPasswordsLoading] = useState(false);

  const setError = useCallback((msg) => {
    const clean = msg == null ? "" : String(msg);
    setErrorRaw(clean);
    if (clean) {
      notify.error(clean, { action: "AdminRiders" });
    }
  }, [notify]);

  // KEEP read-only rider password lookup strictly for Admins; never expose to non-admins.
  const canViewRiderPasswords = !isViewer && (Boolean(permissions?.canViewRiderPasswords) || isStrictAdminUser(client));

  useEffect(() => {
    if (!canViewRiderPasswords) {
      setRiderPasswords({});
      setPasswordsLoading(false);
      return;
    }
    setPasswordsLoading(true);
    const unsub = onSnapshot(
      collection(db, "rider_credentials"),
      (snap) => {
        const next = {};
        for (const d of snap.docs) {
          const data = d.data() || {};
          if (typeof data.password === "string" && data.password.length > 0) {
            next[d.id] = {
              password: data.password,
              updatedAtMs: tsToMs(data.updatedAt) || null,
            };
          }
        }
        setRiderPasswords(next);
        setPasswordsLoading(false);
      },
      () => {
        setPasswordsLoading(false);
      }
    );
    return () => unsub();
  }, [canViewRiderPasswords]);

  const handlePasswordSaved = useCallback((riderId, password) => {
    setRiderPasswords((prev) => ({
      ...prev,
      [riderId]: { password, updatedAtMs: Date.now() },
    }));
  }, []);

  const say = useCallback((m) => {
    notify.success(m);
  }, [notify]);

  const { items: sharedRidersList, error: sharedRidersErr } = useSharedRiders();
  const { config: sharedStoreCfg } = useStoreConfig();
  const { items: sharedWorkersList } = useSharedSalaryWorkers();
  const { items: sharedBagsList } = useSharedJuteBags();

  useEffect(() => {
    setRiders(sharedRidersList || []);
    if (sharedRidersErr) setError(sharedRidersErr.message);
  }, [sharedRidersList, sharedRidersErr]);

  useEffect(() => {
    const d = sharedStoreCfg || {};
    setAutoAssignmentEnabled(d.autoAssignmentEnabled === true);
    const rawCap = Number(d.riderDailyOrderCap);
    setDailyCap(Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : 30);
  }, [sharedStoreCfg]);

  useEffect(() => {
    setWorkers(sharedWorkersList || []);
  }, [sharedWorkersList]);

  useEffect(() => {
    setBags(sharedBagsList || []);
  }, [sharedBagsList]);

  useEffect(() => {
    const unsubShifts = onSnapshot(
      query(collection(db, "rider_shifts"), where("date", "==", todayIstStr())),
      (snap) => setTodayRiderShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    const CLOSED_QUERY_STATUSES = [
      "delivered",
      "Delivered",
      "completed",
      "Completed",
      "cancelled",
      "Cancelled",
      "canceled",
      "delivered_at_next_door",
      "archived",
    ];
    let unsubCart = () => {};
    let triedFallback = false;
    const subCart = (filtered) => {
      const qCart = filtered
        ? query(collection(db, "cartdetails"), where("status", "not-in", CLOSED_QUERY_STATUSES))
        : query(collection(db, "cartdetails"), limit(500));
      return onSnapshot(
        qCart,
        (snap) => setCartOrders(snap.docs.map((d) => ({ id: d.id, _collection: "cartdetails", ...d.data() }))),
        () => {
          if (filtered && !triedFallback) {
            triedFallback = true;
            unsubCart = subCart(false);
          }
        }
      );
    };
    unsubCart = subCart(true);
    const unsubHostels = onSnapshot(
      query(collection(db, "hostels_orders"), where("status", "not-in", CLOSED_QUERY_STATUSES)),
      (snap) => setHostelOrders(snap.docs.map((d) => ({ id: d.id, _collection: "hostels_orders", ...d.data() }))),
      () => {}
    );
    return () => {
      unsubShifts();
      unsubCart();
      unsubHostels();
    };
  }, []);

  const openOrders = useMemo(
    () =>
      [...cartOrders, ...hostelOrders].filter(
        (o) => !isCanonicalTestOrder(o) && !isPureStoreWalkInOrder(o) && getOrderActiveLeg(o) !== null
      ),
    [cartOrders, hostelOrders]
  );

  const bagsByOrder = useMemo(() => {
    const m = new Map();
    for (const b of bags) {
      if (b?.retired_legacy_bag) continue;
      const oid = String(b?.current_order_id || "").trim();
      if (!oid) continue;
      if (!m.has(oid)) m.set(oid, []);
      m.get(oid).push(b);
    }
    return m;
  }, [bags]);

  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth < 1024;
      setCollapsed(mobile);
      if (!mobile) setMobileOpen(false);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const onSidebar = useCallback((next) => navigate("/admin", { state: { initialTab: next } }), [navigate]);

  const activeRiderCount = useMemo(
    () => (riders || []).filter((r) => !isRiderDisabled(r)).length,
    [riders]
  );
  const onDutyRiderCount = useMemo(
    () => (riders || []).filter((r) => !isRiderDisabled(r) && r.onDuty === true).length,
    [riders]
  );
  const disabledRiderCount = useMemo(
    () => (riders || []).filter((r) => isRiderDisabled(r)).length,
    [riders]
  );

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="riders"
        setActiveTab={onSidebar}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />
      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Riders"
          subtitle="Manage delivery riders, assigned stores, service area coverage, auto-assignment, and live transit tracking."
          onMenuClick={() => setMobileOpen(true)}
          actions={(
            <a
              href={getManagerPortalUrl({ tab: "live-map" })}
              target="_blank"
              rel="noopener noreferrer"
              className="console-btn-primary whitespace-nowrap"
            >
              Open Live Map in Manager ↗
            </a>
          )}
        />
        <StoreScopeGate>
          {/* Sculpted Bento KPI Row */}
          <section className="px-4 pt-5 lg:px-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="console-bento px-4 py-3.5 lg:px-5 lg:py-4">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Active Riders</p>
                <p className="tabular font-display mt-1.5 text-[24px] font-bold leading-none text-[var(--text-primary)]">
                  <RollingNumber value={activeRiderCount} />
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Enabled login accounts</p>
              </div>
              <div className="console-bento px-4 py-3.5 lg:px-5 lg:py-4">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">On Duty Now</p>
                <p className="tabular font-display mt-1.5 text-[24px] font-bold leading-none" style={{ color: "var(--sem-emerald-fg)" }}>
                  <RollingNumber value={onDutyRiderCount} />
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Ready for live dispatch</p>
              </div>
              <div className="console-bento px-4 py-3.5 lg:px-5 lg:py-4">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Open Order Load</p>
                <p className="tabular font-display mt-1.5 text-[24px] font-bold leading-none" style={{ color: "var(--accent)" }}>
                  <RollingNumber value={openOrders.length} />
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Daily cap {dailyCap} orders / rider</p>
              </div>
              <div className="console-bento px-4 py-3.5 lg:px-5 lg:py-4">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Disabled Accounts</p>
                <p
                  className="tabular font-display mt-1.5 text-[24px] font-bold leading-none"
                  style={{ color: disabledRiderCount > 0 ? "var(--sem-rose-fg)" : "var(--text-secondary)" }}
                >
                  <RollingNumber value={disabledRiderCount} />
                </p>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">Reversible from Disabled tab</p>
              </div>
            </div>
          </section>

          {/* Hairline Sub-Tab Band */}
          <div className="console-band mt-4 flex flex-wrap items-center justify-between gap-2 px-4 lg:px-6 border-t border-[var(--border-hairline)]">
            <nav className="flex items-center gap-1 overflow-x-auto console-scroll" role="tablist" aria-label="Riders views">
              {[
                { id: "directory", label: "Riders Directory" },
                { id: "areas", label: "Area Assignment Map" },
                { id: "live-tracking", label: "Live Map" },
              ].map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={`relative shrink-0 whitespace-nowrap px-3 py-3 text-[12.5px] transition-colors ${
                      active
                        ? "font-semibold text-[var(--text-primary)]"
                        : "font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{item.label}</span>
                    {active && (
                      <span
                        className="absolute inset-x-1 bottom-0 h-[2px] rounded-full"
                        style={{ backgroundColor: "var(--accent)" }}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
            <StatusPill
              size="xs"
              tone={autoAssignmentEnabled ? "emerald" : "amber"}
              label={autoAssignmentEnabled ? "Auto-Assign ON" : "Auto-Assign OFF"}
            />
          </div>

          <div className="px-4 pb-10 pt-5 lg:px-6 space-y-4">
            {tab !== "directory" && error && (
              <div
                className="flex items-start justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium"
                style={{
                  backgroundColor: "var(--sem-rose-bg)",
                  borderColor: "var(--sem-rose-bd)",
                  color: "var(--sem-rose-fg)",
                }}
              >
                <span>{error}</span>
                <button type="button" onClick={() => setError("")} aria-label="Dismiss error">✕</button>
              </div>
            )}

            {tab === "areas" ? (
              <SectionErrorBoundary section="rider-areas" title="Area map could not be displayed">
                <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
                  <RiderAreaMap riders={riders} canManageRiders={canManageRiders} onToast={say} onError={setError} />
                </Suspense>
              </SectionErrorBoundary>
            ) : tab === "live-tracking" ? (
              <SectionErrorBoundary section="rider-live-tracking" title="Live tracking could not be displayed">
                <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
                  <AdminLiveTracking embedded />
                </Suspense>
              </SectionErrorBoundary>
            ) : (
              <SectionErrorBoundary section="riders" title="Riders could not be displayed">
                <RidersPanel
                  riders={riders}
                  workers={workers}
                  todayRiderShifts={todayRiderShifts}
                  openOrders={openOrders}
                  bagsByOrder={bagsByOrder}
                  dailyCap={dailyCap}
                  error={error}
                  setError={setError}
                  say={say}
                  canManageRiders={canManageRiders}
                  canEditRiderProfile={canViewRiderPasswords}
                  canDeleteRiders={canDeleteRiders}
                  autoAssignmentEnabled={autoAssignmentEnabled}
                  riderPasswords={riderPasswords}
                  passwordsLoading={passwordsLoading}
                  onPasswordSaved={handlePasswordSaved}
                  onOpenDeletionReports={() => navigate("/admin/deletion-reports")}
                />
              </SectionErrorBoundary>
            )}
          </div>
        </StoreScopeGate>
      </main>
    </div>
  );
}
