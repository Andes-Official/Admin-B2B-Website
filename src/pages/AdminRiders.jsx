import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, doc, limit, onSnapshot, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { httpsCallable } from "firebase/functions";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import SectionErrorBoundary from "../components/Shared/SectionErrorBoundary";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import RiderAreaMap from "../components/Riders/RiderAreaMap";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { db, storage, functions } from "../firebase";
import { DEFAULT_RIDER_PERMISSIONS } from "../utils/darkStore";
import { ALL_AREA_NAMES, directActivatedMatch, normalizeAreaKey } from "../utils/puneAreas";
import AdminLiveTracking from "./AdminLiveTracking";

// Riders: everyone with a rider login. Admin adds a rider (name, mobile, email
// and a temporary password are required; areas and documents can come later),
// edits areas, duty and per-rider auto-assignment, and removes a rider.

const call = (name, data) => httpsCallable(functions, name)(data).then((r) => r.data);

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

const inputCls = "w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800 outline-none focus:border-blue-500";
const labelCls = "mb-1 block text-[11px] font-black uppercase tracking-widest text-slate-400";

function SystemAreasPicker({ selectedAreas, onChange, allRiders = [], currentRiderId = "" }) {
  const [search, setSearch] = useState("");
  const ownerMap = useMemo(() => {
    const m = new Map();
    for (const r of allRiders || []) {
      if (!r || r.id === currentRiderId || r.removedAt || r.isActive === false) continue;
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
            className="text-[11px] font-bold text-rose-600 hover:underline"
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
      <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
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
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                active
                  ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                  : lockedByOther
                    ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                    : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-blue-50/60"
              }`}
            >
              {active ? "✓ " : "+ "}
              {areaName}
              {lockedByOther ? ` · ${otherOwner}` : ""}
            </button>
          );
        })}
      </div>
      <p className="text-[11px] font-semibold text-slate-500">
        Only our 19 activated system areas are selectable. Uncovered areas route to the nearest auto-assign rider by proximity.
      </p>
    </div>
  );
}

function AutoAssignToggle({ enabled, onChange, hasAreas }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-black uppercase tracking-widest text-slate-500">
            Auto-Assignment
          </div>
          <div className="mt-0.5 text-[11px] font-semibold text-slate-500">
            {!hasAreas
              ? "Riders without a region are never auto-assigned."
              : enabled
                ? "Yes — receives new pickups/deliveries automatically by area & proximity."
                : "No — skipped during auto-assignment (manual assignment only)."}
          </div>
        </div>
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-0.5 text-xs font-extrabold">
          <button
            type="button"
            onClick={() => onChange(true)}
            className={`rounded-lg px-3 py-1 transition ${
              enabled ? "bg-blue-600 text-white shadow-sm" : "text-slate-500 hover:text-slate-800"
            }`}
          >
            Yes
          </button>
          <button
            type="button"
            onClick={() => onChange(false)}
            className={`rounded-lg px-3 py-1 transition ${
              !enabled ? "bg-slate-800 text-white shadow-sm" : "text-slate-500 hover:text-slate-800"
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
      <label className={labelCls}>{label} <span className="normal-case tracking-normal font-semibold text-slate-400">(optional)</span></label>
      {existing && (
        <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-emerald-700">
          ✓ Uploaded{existing.name ? `: ${existing.name}` : ""}
          <button type="button" className="underline" onClick={onView}>View</button>
        </div>
      )}
      <input type="file" accept="image/jpeg,image/png,image/webp,application/pdf"
        onChange={(e) => onFile(e.target.files && e.target.files[0] ? e.target.files[0] : null)}
        className="block w-full text-xs file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:font-bold file:text-slate-700" />
      {file && <div className="mt-1 text-[11px] font-semibold text-slate-500">{file.name}</div>}
    </div>
  );
}

const viewDoc = async (d) => {
  try { window.open(await getDownloadURL(ref(storage, d.path)), "_blank", "noopener"); }
  catch (e) { alert("Could not open the document."); }
};

function Modal({ title, subtitle, onClose, children }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="relative my-auto flex max-h-[90vh] w-full max-w-xl flex-col rounded-2xl bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between rounded-t-2xl border-b border-slate-100 bg-slate-50/70 p-5">
          <div>
            <h2 className="text-base font-extrabold tracking-tight text-slate-900">{title}</h2>
            {subtitle && <p className="text-xs font-semibold text-slate-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-xl p-2 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700">✕</button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">{children}</div>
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
        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-bold text-rose-700">{error}</div>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div><label className={labelCls}>Name *</label><input className={inputCls} value={f.name} onChange={(e) => set("name", e.target.value)} required maxLength={60} /></div>
          <div><label className={labelCls}>Mobile number <span className="normal-case tracking-normal font-semibold text-slate-400">(add later if unknown)</span></label><input className={inputCls} inputMode="numeric" value={f.phone} onChange={(e) => set("phone", e.target.value)} placeholder="10 digits" /></div>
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
        <button type="submit" disabled={saving} className="w-full rounded-xl bg-blue-600 py-2.5 font-black text-white hover:bg-blue-700 disabled:opacity-60">
          {saving ? "Adding…" : "Add rider"}
        </button>
      </form>
    </Modal>
  );
}

function EditRiderModal({ rider, allRiders, canEditProfile = false, onClose, onDone }) {
  const initialAreas = useMemo(() => canonicalizeRiderAreas(rider.assignedAreas), [rider.assignedAreas]);
  const [name, setName] = useState(rider.name || "");
  const [email, setEmail] = useState(rider.email || "");
  const [phone, setPhone] = useState(rider.phone || "");
  const [vehicleNumber, setVehicleNumber] = useState(rider.vehicleNumber || "");
  const [notes, setNotes] = useState(rider.notes || "");
  const [showPasswordReset, setShowPasswordReset] = useState(false);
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

      if (cleanPhone && !/^[6-9]\d{9}$/.test(cleanPhone)) throw new Error("Enter a valid 10 digit mobile number.");
      if (cleanPhone && cleanPhone !== (rider.phone || "") && allRiders.some((r) => r.id !== rider.id && r.phone === cleanPhone)) {
        throw new Error("Another rider already has this mobile number.");
      }

      let passwordChanged = false;
      if (canEditProfile) {
        if (cleanName.length < 2 || cleanName.length > 60) throw new Error("Enter the rider's name (2 to 60 characters).");
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) throw new Error("Enter a valid email address.");
        if (cleanPassword && (cleanPassword.length < 8 || cleanPassword.length > 64)) {
          throw new Error("The new password must be 8 to 64 characters.");
        }
        const profilePayload = { riderId: rider.id };
        if (cleanName !== (rider.name || "")) profilePayload.name = cleanName;
        if (cleanEmail !== (rider.email || "").toLowerCase()) profilePayload.email = cleanEmail;
        if (cleanPhone !== (rider.phone || "")) profilePayload.phone = cleanPhone;
        if (cleanVehicle !== (rider.vehicleNumber || "")) profilePayload.vehicleNumber = cleanVehicle;
        if (cleanNotes !== (rider.notes || "")) profilePayload.notes = cleanNotes;
        if (cleanPassword) profilePayload.password = cleanPassword;
        if (Object.keys(profilePayload).length > 1) {
          const res = await call("adminUpdateRider", profilePayload);
          passwordChanged = Boolean(res?.passwordChanged);
        }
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
        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 font-bold text-rose-700">{error}</div>}
        {canEditProfile && (
          <div className="space-y-3 rounded-xl border border-blue-100 bg-blue-50/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black uppercase tracking-widest text-blue-900">
                Rider Profile Details (Admin / Dev)
              </span>
              <button
                type="button"
                onClick={() => {
                  setShowPasswordReset((v) => !v);
                  if (showPasswordReset) setNewPassword("");
                }}
                className="text-[11px] font-bold text-blue-700 hover:underline"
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
            {showPasswordReset && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5">
                <div className="text-[11px] font-bold text-amber-900">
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
            <label className={labelCls}>Mobile number</label>
            <input className={inputCls} inputMode="numeric" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10 digits" />
          </div>
          <div>
            <label className={labelCls}>Duty status</label>
            <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1 text-xs font-extrabold">
              <button
                type="button"
                onClick={() => setOnDuty(true)}
                className={`flex-1 rounded-lg py-1.5 transition ${onDuty ? "bg-emerald-600 text-white" : "text-slate-500"}`}
              >
                On duty
              </button>
              <button
                type="button"
                onClick={() => setOnDuty(false)}
                className={`flex-1 rounded-lg py-1.5 transition ${!onDuty ? "bg-slate-700 text-white" : "text-slate-500"}`}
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
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
          <label className={labelCls}>Store Rack Hub &amp; Floor Permissions</label>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs font-semibold text-slate-700">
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
              existing={rider.documents && rider.documents[t.key]} onView={() => viewDoc(rider.documents[t.key])} />
          ))}
        </div>
        <button type="submit" disabled={saving} className="w-full rounded-xl bg-blue-600 py-2.5 font-black text-white hover:bg-blue-700 disabled:opacity-60">
          {saving ? "Saving…" : "Save changes"}
        </button>
      </form>
    </Modal>
  );
}

function RidersPanel({ riders, error, setError, toast, say, canManageRiders, canEditRiderProfile, canDeleteRiders, autoAssignmentEnabled }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null);
  const [showRemoved, setShowRemoved] = useUrlState("removed", false);
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState("");
  const [globalBusy, setGlobalBusy] = useState(false);

  const list = useMemo(() => (riders || [])
    .filter((r) => showRemoved ? !!r.removedAt : !r.removedAt)
    .filter((r) => {
      const q = search.trim().toLowerCase();
      return !q || [r.name, r.phone, r.email, ...canonicalizeRiderAreas(r.assignedAreas), ...(r.assignedAreas || [])].some((v) => String(v || "").toLowerCase().includes(q));
    })
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))), [riders, showRemoved, search]);

  const [removing, setRemoving] = useState(null);
  const [confirmNoOrderRemove, setConfirmNoOrderRemove] = useState(null);
  const [pendingConfirm, setPendingConfirm] = useState(null);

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
      say(`${r.name} removed.${unassignOrders ? " Their orders are now under Needs a rider in the rider app." : ""}`);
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

  const roleLabel = (r) => (r.role === "admin" ? "Admin" : r.role === "riderManager" ? "Manager" : "Rider");

  return (
    <div className="space-y-4">
      {error && <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-700"><span>{error}</span><button onClick={() => setError("")}>✕</button></div>}
      {toast && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-800">{toast}</div>}

      {/* Global Auto-Assignment Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-black uppercase tracking-wider text-slate-700">
              System Auto-Assignment
            </span>
            <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
              autoAssignmentEnabled ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
            }`}>
              {autoAssignmentEnabled ? "Active" : "Paused"}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] font-semibold text-slate-500">
            Matches order backend area to configured riders (or nearest configured rider by proximity). Riders without regions or set to No are skipped.
          </p>
        </div>
        {canManageRiders && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={globalBusy}
              onClick={runAutoAssignNow}
              className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100 disabled:opacity-60"
            >
              {globalBusy ? "Working…" : "Auto-Assign Now"}
            </button>
            <button
              type="button"
              disabled={globalBusy}
              onClick={toggleGlobalAutoAssign}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-extrabold text-white shadow-sm disabled:opacity-60 ${
                autoAssignmentEnabled ? "bg-slate-800 hover:bg-slate-900" : "bg-emerald-600 hover:bg-emerald-700"
              }`}
            >
              {autoAssignmentEnabled ? "Turn OFF" : "Turn ON"}
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, mobile, area…"
          className="w-full max-w-xs rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold outline-none focus:ring-1 focus:ring-blue-500" />
        <label className="flex items-center gap-2 text-xs font-bold text-slate-600">
          <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Show removed
        </label>
        {canManageRiders && (
          <button onClick={() => setAdding(true)} className="ml-auto rounded-lg bg-blue-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-blue-700">+ Add rider</button>
        )}
      </div>

      {riders === null && !error ? (
        <div className="rounded-xl border border-slate-100 p-8 text-center text-sm font-semibold text-slate-400">Loading riders…</div>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-slate-100 p-8 text-center text-sm font-semibold text-slate-400">{showRemoved ? "No removed riders." : "No riders yet."}</div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-gray-100 bg-white shadow-sm">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-100 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                <th className="px-4 py-3">Rider</th><th className="px-4 py-3">Mobile</th><th className="px-4 py-3">System Areas</th>
                <th className="px-4 py-3">Auto-Assign</th><th className="px-4 py-3">Documents</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium text-slate-700">
              {list.map((r) => {
                const docs = r.documents || {};
                const removed = !!r.removedAt;
                const isRider = !r.role || r.role === "rider";
                const areas = canonicalizeRiderAreas(r.assignedAreas);
                const autoAssignOn = r.autoAssignEnabled !== false && areas.length > 0;
                const rawToggleOn = r.autoAssignEnabled !== false;
                return (
                  <tr key={r.id} className={removed ? "opacity-60" : ""}>
                    <td className="px-4 py-3"><div className="font-extrabold text-slate-900">{r.name || "—"}</div><div className="text-[11px] text-slate-400">{r.email}{!isRider ? ` · ${roleLabel(r)}` : ""}</div></td>
                    <td className="px-4 py-3 whitespace-nowrap">{r.phone || "—"}</td>
                    <td className="px-4 py-3">
                      {areas.length ? (
                        <div className="flex flex-wrap gap-1">
                          {areas.map((a) => (
                            <span key={a} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10.5px] font-bold text-slate-700">
                              {a}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-amber-700 font-bold">No region</span>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {removed || !isRider ? (
                        <span className="text-slate-300">—</span>
                      ) : (
                        <div className="flex flex-col items-start gap-1">
                          {canManageRiders ? (
                            <button
                              type="button"
                              disabled={busyId === r.id}
                              onClick={() => toggleRiderAutoAssign(r)}
                              title="Toggle per-rider auto-assignment (Yes / No)"
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-extrabold transition disabled:opacity-50 ${
                                rawToggleOn
                                  ? "border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100"
                                  : "border-slate-200 bg-slate-100 text-slate-600 hover:bg-slate-200"
                              }`}
                            >
                              {rawToggleOn ? "Yes" : "No"}
                            </button>
                          ) : (
                            <span className={`rounded-lg px-2 py-0.5 text-[10.5px] font-bold ${rawToggleOn ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-500"}`}>
                              {rawToggleOn ? "Yes" : "No"}
                            </span>
                          )}
                          {areas.length === 0 && (
                            <span className="text-[10px] font-semibold text-amber-700">
                              Skipped (no region)
                            </span>
                          )}
                          {areas.length > 0 && !autoAssignOn && (
                            <span className="text-[10px] font-semibold text-slate-400">Manual only</span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      {DOC_TYPES.map((t) => (
                        <span key={t.key} className={`mr-1 inline-block rounded-full border px-2 py-0.5 text-[10px] font-bold ${docs[t.key] ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-400"}`}>
                          {t.key === "aadhaar" ? "Aadhaar" : "License"} {docs[t.key] ? "✓" : "—"}
                        </span>
                      ))}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className={`rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase ${removed ? "border-rose-200 bg-rose-50 text-rose-700" : r.onDuty ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                        {removed ? "Removed" : r.onDuty ? "On duty" : "Off duty"}
                      </span>
                      {!removed && (() => {
                        const rp = { ...DEFAULT_RIDER_PERMISSIONS, ...(r.rider_permissions || {}) };
                        return (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {!rp.canUseRackHub && <span className="rounded bg-rose-50 px-1.5 py-0.5 text-[9.5px] font-bold text-rose-700">Hub Locked</span>}
                            {!rp.canOverrideRackSlot && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">Slot Override Off</span>}
                            {rp.canForceUnassignBag && <span className="rounded bg-indigo-50 px-1.5 py-0.5 text-[9.5px] font-bold text-indigo-700">Can Free Bag</span>}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {!removed && canManageRiders && (
                        <>
                          <button onClick={() => setEditing(r)} className="mr-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 font-bold text-blue-600 hover:bg-blue-100">Edit</button>
                          {isRider && canDeleteRiders && (
                            <button disabled={busyId === r.id} onClick={() => remove(r)} className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 font-bold text-rose-600 hover:bg-rose-100 disabled:opacity-60">
                              {busyId === r.id ? "Removing…" : "Remove"}
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {removing && (
        <Modal title={`Remove ${removing.rider.name}?`} subtitle={`${removing.orders.length} order${removing.orders.length === 1 ? " is" : "s are"} still assigned to this rider`} onClose={() => setRemoving(null)}>
          <div className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-100">
            {removing.orders.map((o) => (
              <div key={`${o.collection}-${o.id}`} className="flex items-center justify-between gap-3 p-3">
                <div>
                  <div className="font-extrabold text-slate-900">#{o.number}{o.collection === "hostels_orders" ? " · Hostel" : ""}</div>
                  <div className="text-slate-500 font-semibold">{o.area || "No area"} · pickup {o.pickupDate || "—"} · drop {o.dropDate || "—"}</div>
                </div>
                <span className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[10px] font-bold uppercase text-slate-600">{o.status || "new"}</span>
              </div>
            ))}
          </div>
          <p className="font-semibold text-slate-600">
            If you remove them, these orders are taken off {removing.rider.name} and appear under “Needs a rider” in the rider app until a manager assigns someone. The rider’s login is switched off.
          </p>
          <div className="flex gap-2">
            <button disabled={busyId === removing.rider.id} onClick={() => doRemove(removing.rider, true)} className="flex-1 rounded-xl bg-rose-600 py-2.5 font-black text-white hover:bg-rose-700 disabled:opacity-60">
              {busyId === removing.rider.id ? "Removing…" : "Unassign orders and remove"}
            </button>
            <button onClick={() => setRemoving(null)} className="rounded-xl px-4 py-2.5 font-bold text-slate-500 hover:bg-slate-100">Cancel</button>
          </div>
        </Modal>
      )}
      {adding && <AddRiderModal allRiders={riders || []} onClose={() => setAdding(false)} onDone={say} />}
      {editing && <EditRiderModal rider={editing} allRiders={riders || []} canEditProfile={canEditRiderProfile} onClose={() => setEditing(null)} onDone={say} />}
      <DestructiveConfirmModal
        open={Boolean(confirmNoOrderRemove)}
        tone="danger"
        confirmKeyword="REMOVE"
        title="Remove Delivery Rider?"
        subtitle="Disables rider app access"
        targetLabel={confirmNoOrderRemove ? `${confirmNoOrderRemove.name || confirmNoOrderRemove.email} (${confirmNoOrderRemove.phone || ""})` : ""}
        consequences={[
          "Switches off this rider's login immediately in Firebase Auth.",
          "Removes the rider from active area assignments.",
          "Historical completed orders remain linked for billing and audit.",
        ]}
        confirmLabel="Remove Rider"
        onConfirm={() => doRemove(confirmNoOrderRemove, false)}
        onClose={() => setConfirmNoOrderRemove(null)}
      />
      {pendingConfirm && (
        <Modal title={pendingConfirm.title} onClose={() => setPendingConfirm(null)}>
          <div className="space-y-4 text-xs">
            <p className="font-medium leading-relaxed text-slate-600">{pendingConfirm.body}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="rounded-xl px-4 py-2 font-bold text-slate-500 hover:bg-slate-100"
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
                className={`rounded-xl px-4 py-2 font-black text-white shadow-sm ${
                  pendingConfirm.tone === "amber" ? "bg-amber-600 hover:bg-amber-700" : "bg-blue-600 hover:bg-blue-700"
                }`}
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
  const isFullStaff = client?.role === "admin" || client?.role === "developer" || client?.adminPermissions === true;
  const canManageRiders = !isViewer && Boolean(isFullStaff || permissions?.canManageRiders);
  const canDeleteRiders = !isViewer && Boolean(isFullStaff || permissions?.canDelete);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [tab, setTab] = useUrlState("tab", "directory");
  const [riders, setRiders] = useState(null);
  const [autoAssignmentEnabled, setAutoAssignmentEnabled] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  const say = useCallback((m) => {
    setToast(m);
    window.setTimeout(() => setToast(""), 7000);
  }, []);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, "riders"), limit(300)),
        (snap) => setRiders(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
        (err) => setError(err.message)
      ),
    []
  );

  useEffect(
    () =>
      onSnapshot(
        doc(db, "store_settings", "config"),
        (snap) => setAutoAssignmentEnabled(snap.data()?.autoAssignmentEnabled === true),
        () => {}
      ),
    []
  );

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

  return (
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      <AdminSidebar activeTab="riders" setActiveTab={onSidebar} user={client} onLogout={logout}
        isCollapsed={collapsed} setIsCollapsed={setCollapsed} isMobileOpen={mobileOpen} setIsMobileOpen={setMobileOpen} />
      <main className={`flex min-w-0 flex-1 flex-col transition-all duration-300 ${collapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"} ml-0`}>
        <AdminPageHeader title="Riders" subtitle="Manage delivery riders, service area coverage map, auto-assignment, and live transit tracking." onMenuClick={() => setMobileOpen(true)} />
        <div className="px-4 pb-10 pt-5 lg:px-10 space-y-4">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
            {[
              { id: "directory", label: "Riders Directory" },
              { id: "areas", label: "Area Assignment Map" },
              { id: "live-tracking", label: "Live Tracking" },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`rounded-xl px-4 py-2 text-xs font-extrabold transition ${
                  tab === item.id
                    ? "bg-[#112d25] text-[#bceb90] shadow-sm"
                    : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {tab !== "directory" && error && (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700">
              <span>{error}</span>
              <button type="button" onClick={() => setError("")}>✕</button>
            </div>
          )}
          {tab !== "directory" && toast && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800">{toast}</div>
          )}

          {tab === "areas" ? (
            <SectionErrorBoundary section="rider-areas" title="Area map could not be displayed">
              <RiderAreaMap riders={riders} canManageRiders={canManageRiders} onToast={say} onError={setError} />
            </SectionErrorBoundary>
          ) : tab === "live-tracking" ? (
            <SectionErrorBoundary section="rider-live-tracking" title="Live tracking could not be displayed">
              <AdminLiveTracking embedded />
            </SectionErrorBoundary>
          ) : (
            <SectionErrorBoundary section="riders" title="Riders could not be displayed">
              <RidersPanel
                riders={riders}
                error={error}
                setError={setError}
                toast={toast}
                say={say}
                canManageRiders={canManageRiders}
                canEditRiderProfile={!isViewer && isFullStaff}
                canDeleteRiders={canDeleteRiders}
                autoAssignmentEnabled={autoAssignmentEnabled}
              />
            </SectionErrorBoundary>
          )}
        </div>
      </main>
    </div>
  );
}
