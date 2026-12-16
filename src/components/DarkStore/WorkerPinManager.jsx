import { useEffect, useMemo, useState } from "react";
import {
  FiActivity,
  FiClock,
  FiCoffee,
  FiExternalLink,
  FiEdit3,
  FiEye,
  FiEyeOff,
  FiFileText,
  FiKey,
  FiMapPin,
  FiPlus,
  FiRefreshCw,
  FiRotateCcw,
  FiTrash2,
  FiUserCheck,
  FiX,
} from "react-icons/fi";
import { collection, getDocs, query, where } from "firebase/firestore";
import { db } from "../../firebase";
import { workerInternalEmail } from "../../utils/darkStore";
import DestructiveConfirmModal from "../Shared/DestructiveConfirmModal";

const STORE_ROLES = [
  { id: "washer", label: "Washer (Washing & Dry Clean)" },
  { id: "ironing_folding", label: "Ironing & Folding Crew" },
  { id: "shoe_tech", label: "Shoes & Bags Care" },
  { id: "b2b", label: "B2B Laundry (Attendance Only)" },
  { id: "manager", label: "Store Manager" },
  { id: "tagging", label: "Tagging / Sorting" },
  { id: "pickup_delivery", label: "Pickup & Delivery (Rider)" },
];

function inferStoreRole(role) {
  const r = String(role || "").toLowerCase();
  if (r.includes("b2b")) return "b2b";
  if (r.includes("wash") || r.includes("process")) return "washer";
  if (r.includes("iron") || r.includes("fold")) return "ironing_folding";
  if (r.includes("shoe")) return "shoe_tech";
  if (r.includes("manager")) return "manager";
  if (r.includes("tag")) return "tagging";
  if (r.includes("rider") || r.includes("pickup") || r.includes("delivery")) return "pickup_delivery";
  return "ironing_folding";
}

function randomPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function fmtTime(val) {
  if (!val) return "—";
  const d = typeof val?.toDate === "function" ? val.toDate() : new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: true });
}

function fmtDuration(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

export default function WorkerPinManager({
  workers,
  todayShifts,
  activityLogs = [],
  canEdit = true,
  canDelete = true,
  onSaveWorker,
  onDeleteWorker,
  onReopenShift,
  onDismissSignOutWarning,
}) {
  const [revealedPins, setRevealedPins] = useState(() => new Set());
  const [logWorkerFilter, setLogWorkerFilter] = useState("all");
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    store_role: "washer",
    phone: "",
    shift_start: "09:00",
    shift_end: "19:00",
    break_duration_mins: 60,
    pin_code: randomPin(),
    currentMonthlySalary: 20000,
    shift_blocks: [],
  });
  const [editingWorker, setEditingWorker] = useState(null);
  const [historyWorker, setHistoryWorker] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [busyId, setBusyId] = useState("");

  const shiftByWorker = useMemo(() => {
    const m = new Map();
    for (const s of todayShifts || []) {
      if (s.workerId) m.set(s.workerId, s);
    }
    return m;
  }, [todayShifts]);

  const toggleReveal = (id) => {
    setRevealedPins((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    if (!/^\d{4}$/.test(form.pin_code)) {
      window.alert("PIN must be exactly 4 digits.");
      return;
    }
    const id = form.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    const resolvedId = id || `worker_${Date.now()}`;
    const candidateEmail = workerInternalEmail(form.name);
    if (
      workers.some(
        (w) =>
          w.id === resolvedId ||
          String(w.internal_email || workerInternalEmail(w.name)).toLowerCase() === candidateEmail
      )
    ) {
      window.alert(`Worker "${form.name.trim()}" (${candidateEmail}) already exists. Edit the existing worker card instead.`);
      return;
    }
    const roleLabel = STORE_ROLES.find((r) => r.id === form.store_role)?.label.split(" (")[0] || form.store_role;
    setBusyId("__add");
    try {
      await onSaveWorker({
        id: resolvedId,
        name: form.name.trim(),
        role: roleLabel,
        store_role: form.store_role,
        internal_email: candidateEmail,
        phone: form.phone.trim(),
        pin_code: form.pin_code,
        shift_start: form.shift_start,
        shift_end: form.shift_end,
        break_allowance_mins: Number(form.break_duration_mins) || 60,
        break_duration_mins: Number(form.break_duration_mins) || 60,
        shift_blocks: Array.isArray(form.shift_blocks) ? form.shift_blocks : [],
        status: "active",
        currentMonthlySalary: Number(form.currentMonthlySalary) || 0,
        joiningDate: new Date().toISOString().slice(0, 10),
      });
      setAddOpen(false);
      setForm({
        name: "",
        store_role: "washer",
        phone: "",
        shift_start: "09:00",
        shift_end: "19:00",
        break_duration_mins: 60,
        pin_code: randomPin(),
        currentMonthlySalary: 20000,
        shift_blocks: [],
      });
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            Store Floor Workers, 4-Digit Passcodes &amp; Live Shift Attendance
          </h3>
          <p className="text-xs text-slate-500">
            Internal ID (<span className="font-mono">name@andes.co.in</span>) + 4-digit passcode (zero OTP SMS cost). Tracks check-in, 1-hour break, and check-out straight into Salary Management.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1a4337]"
          >
            <FiPlus size={14} /> Add Worker
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {(workers || []).map((w) => {
          const shift = shiftByWorker.get(w.id);
          const storeRole = w.store_role || inferStoreRole(w.role);
          const internalId = w.internal_email || workerInternalEmail(w.name);
          const pin = w.pin_code || "";
          const shown = revealedPins.has(w.id);

          const checkedOut = shift?.status === "checked_out" || Boolean(shift?.check_out_at && shift?.status !== "between_blocks" && shift?.status !== "reopened");
          const betweenBlocks = shift?.status === "between_blocks";
          const reopened = shift?.status === "reopened" && !checkedOut;
          const onBreak = Boolean(shift?.break_start_at && !shift?.break_end_at && !checkedOut && !reopened);
          const checkedIn = Boolean(shift?.check_in_at && !checkedOut && !reopened && !betweenBlocks);
          const signOutWarning = Boolean(shift?.signed_out_warning);
          const shiftBlocks = Array.isArray(w.shift_blocks) ? w.shift_blocks : [];
          const breakAllowance = Number(w.break_duration_mins ?? w.break_allowance_mins ?? 60);

          let breakMins = 0;
          if (shift?.break_start_at) {
            const bs = typeof shift.break_start_at?.toDate === "function" ? shift.break_start_at.toDate() : new Date(shift.break_start_at);
            const be = shift.break_end_at
              ? typeof shift.break_end_at?.toDate === "function"
                ? shift.break_end_at.toDate()
                : new Date(shift.break_end_at)
              : new Date();
            breakMins = Math.max(0, Math.round((be - bs) / 60000));
          }
          const breakOverdue = breakMins > breakAllowance;

          return (
            <div key={w.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-extrabold text-slate-900">{w.name}</span>
                    {w.status === "inactive" && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-500">Inactive</span>
                    )}
                    {reopened ? (
                      <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-extrabold text-blue-800">
                        Re-Check-In Allowed
                      </span>
                    ) : betweenBlocks ? (
                      <span className="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-extrabold text-indigo-800">
                        Between Shifts (Block {(Number(shift?.active_block_index) || 0) + 1})
                      </span>
                    ) : onBreak ? (
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${breakOverdue ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>
                        <FiCoffee size={10} /> On Break ({breakMins}m{breakOverdue ? ` · OVER ${breakAllowance}m` : ""})
                      </span>
                    ) : checkedIn ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                        <FiUserCheck size={10} /> Working Now
                      </span>
                    ) : checkedOut ? (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-600">
                        Checked Out
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-400">
                        Not Checked In
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] text-slate-500">
                    <span>{internalId}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        navigator.clipboard?.writeText(internalId);
                        const btn = e.currentTarget;
                        btn.textContent = "Copied";
                        window.setTimeout(() => {
                          btn.textContent = "Copy";
                        }, 1200);
                      }}
                      className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-sans text-[10px] font-bold text-slate-600 hover:bg-slate-100"
                      title="Copy worker internal login ID"
                    >
                      Copy
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setHistoryWorker(w)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                    title="View work hours & shift history"
                  >
                    <FiFileText size={11} /> History
                  </button>
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditingWorker({ ...w, store_role: storeRole, internal_email: internalId })}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                        title="Edit profile, break & multi-shift blocks"
                      >
                        <FiEdit3 size={11} /> Edit
                      </button>
                      <button
                        type="button"
                        disabled={busyId === w.id}
                        onClick={async () => {
                          const currentlyInactive =
                            String(w.status || "active").toLowerCase() === "inactive";
                          if (!currentlyInactive) {
                            setDeactivateTarget({ ...w, store_role: storeRole, internal_email: internalId });
                            return;
                          }
                          setBusyId(w.id);
                          try {
                            await onSaveWorker({
                              ...w,
                              store_role: storeRole,
                              internal_email: internalId,
                              status: "active",
                            });
                          } finally {
                            setBusyId("");
                          }
                        }}
                        className={`rounded-lg border px-2 py-1 text-[11px] font-bold ${
                          String(w.status || "active").toLowerCase() === "inactive"
                            ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                            : "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                        }`}
                      >
                        {String(w.status || "active").toLowerCase() === "inactive"
                          ? "Reactivate"
                          : "Set Inactive"}
                      </button>
                      <select
                        value={storeRole}
                        onChange={(e) => {
                          const nextRole = e.target.value;
                          const nextLabel = STORE_ROLES.find((r) => r.id === nextRole)?.label.split(" (")[0] || nextRole;
                          onSaveWorker({
                            ...w,
                            role: nextLabel,
                            store_role: nextRole,
                            internal_email: internalId,
                          });
                        }}
                        className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700"
                      >
                        {STORE_ROLES.map((r) => (
                          <option key={r.id} value={r.id}>{r.label.split(" (")[0]}</option>
                        ))}
                      </select>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(w)}
                          className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100"
                          title="Delete worker"
                        >
                          <FiTrash2 size={12} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {signOutWarning && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-900">
                  <div>
                    <strong>Signed Out While Checked In:</strong>{" "}
                    <span>
                      Logged out of Store App without checking out{shift?.signed_out_warning_at ? ` (${fmtTime(shift.signed_out_warning_at)})` : ""}. Worker stays active.
                    </span>
                  </div>
                  {canEdit && onDismissSignOutWarning && (
                    <button
                      type="button"
                      onClick={() => onDismissSignOutWarning(w)}
                      className="rounded-lg border border-rose-300 bg-white px-2 py-0.5 text-[10px] font-bold text-rose-800 hover:bg-rose-100"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              )}

              {/* 4-Digit Passcode Row */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                <div className="flex items-center gap-2">
                  <FiKey size={13} className="text-emerald-700" />
                  <span className="text-[11px] font-bold text-slate-600">4-Digit PIN:</span>
                  <span className="font-mono text-sm font-black tracking-widest text-slate-900">
                    {pin ? (shown ? pin : "••••") : "Not set"}
                  </span>
                  {pin && (
                    <button
                      type="button"
                      onClick={() => toggleReveal(w.id)}
                      className="text-slate-400 hover:text-slate-700"
                      title={shown ? "Hide PIN" : "Show PIN"}
                    >
                      {shown ? <FiEyeOff size={13} /> : <FiEye size={13} />}
                    </button>
                  )}
                </div>

                {canEdit && (
                  <div className="flex items-center gap-1.5">
                    {checkedOut && onReopenShift && (
                      <button
                        type="button"
                        disabled={busyId === w.id}
                        onClick={() => onReopenShift(w)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#112d25] px-2.5 py-1 text-[11px] font-bold text-[#bceb90] hover:bg-[#1a4337]"
                      >
                        <FiRotateCcw size={11} /> Allow Re-Check-In
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === w.id}
                      onClick={async () => {
                        const nextPin = window.prompt(`Set 4-digit passcode for ${w.name}:`, pin || randomPin());
                        if (!nextPin) return;
                        if (!/^\d{4}$/.test(nextPin.trim())) {
                          window.alert("Passcode must be exactly 4 digits.");
                          return;
                        }
                        setBusyId(w.id);
                        try {
                          await onSaveWorker({
                            ...w,
                            store_role: storeRole,
                            internal_email: internalId,
                            pin_code: nextPin.trim(),
                            pin_updated_at: new Date().toISOString(),
                          });
                        } finally {
                          setBusyId("");
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg bg-white border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                    >
                      <FiRefreshCw size={11} /> {pin ? "Reset PIN" : "Set PIN"}
                    </button>
                  </div>
                )}
              </div>

              {/* Today's Shift Summary */}
              <div className="mt-3 grid grid-cols-4 gap-2 text-center text-[11px]">
                <div className="rounded-lg bg-slate-50 p-2">
                  <div className="text-[9px] font-bold uppercase text-slate-400">Check In</div>
                  <div className="mt-0.5 font-bold text-slate-800">{fmtTime(shift?.check_in_at)}</div>
                  {shift?.check_in_location?.lat != null && (
                    <a
                      href={shift.check_in_location.mapsUrl || `https://www.google.com/maps?q=${shift.check_in_location.lat},${shift.check_in_location.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 hover:underline"
                    >
                      <FiMapPin size={9} /> Map
                    </a>
                  )}
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <div className="text-[9px] font-bold uppercase text-slate-400">1-Hr Break</div>
                  <div className={`mt-0.5 font-bold ${breakOverdue ? "text-red-600" : "text-slate-800"}`}>
                    {shift?.break_start_at ? fmtDuration(breakMins) : "—"}
                  </div>
                </div>
                <div className="rounded-lg bg-slate-50 p-2">
                  <div className="text-[9px] font-bold uppercase text-slate-400">Check Out</div>
                  <div className="mt-0.5 font-bold text-slate-800">{fmtTime(shift?.check_out_at)}</div>
                  {shift?.check_out_location?.lat != null && (
                    <a
                      href={shift.check_out_location.mapsUrl || `https://www.google.com/maps?q=${shift.check_out_location.lat},${shift.check_out_location.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-700 hover:underline"
                    >
                      <FiMapPin size={9} /> Map
                    </a>
                  )}
                </div>
                <div className="rounded-lg bg-emerald-50 p-2">
                  <div className="text-[9px] font-bold uppercase text-emerald-700">Bags / Hrs</div>
                  <div className="mt-0.5 font-extrabold text-emerald-900">
                    {shift?.bags_processed || 0} · {fmtDuration(shift?.worked_minutes || 0)}
                  </div>
                </div>
              </div>

              {(w.shift_start || w.shift_end || shiftBlocks.length > 0) && (
                <div className="mt-2 space-y-1 text-[11px] text-slate-500">
                  <div className="flex items-center gap-1">
                    <FiClock size={11} /> Planned shift: {w.shift_start || "09:00"} – {w.shift_end || "19:00"} ({breakAllowance} min break)
                  </div>
                  {shiftBlocks.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {shiftBlocks.map((b, idx) => (
                        <span key={b.id || idx} className="rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800">
                          {idx + 1}. {STORE_ROLES.find((r) => r.id === b.role)?.label.split(" (")[0] || b.label || b.role} ({b.start}–{b.end})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Worker Activity & GPS Feed */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FiActivity className="text-emerald-700" size={16} />
            <h3 className="text-sm font-extrabold text-slate-900">
              Live Worker Activity &amp; GPS Feed ({activityLogs.length})
            </h3>
          </div>
          <select
            value={logWorkerFilter}
            onChange={(e) => setLogWorkerFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700"
          >
            <option value="all">All Workers</option>
            {(workers || []).map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </div>

        {activityLogs.filter((l) => logWorkerFilter === "all" || l.workerId === logWorkerFilter).length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-400">
            No worker check-in, break, or check-out events logged yet today.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
            {activityLogs
              .filter((l) => logWorkerFilter === "all" || l.workerId === logWorkerFilter)
              .slice(0, 60)
              .map((item) => {
                const loc = item.location;
                const mapUrl =
                  loc && loc.lat != null && loc.lng != null
                    ? loc.mapsUrl || `https://www.google.com/maps?q=${loc.lat},${loc.lng}`
                    : null;
                const badgeMap = {
                  check_in: "bg-emerald-100 text-emerald-800",
                  break_start: "bg-amber-100 text-amber-800",
                  break_end: "bg-sky-100 text-sky-800",
                  check_out: "bg-red-100 text-red-700",
                  block_check_out: "bg-indigo-100 text-indigo-800",
                  shift_reopened: "bg-violet-100 text-violet-800",
                  signed_out_while_checked_in: "bg-rose-100 text-rose-800",
                };
                const labelMap = {
                  check_in: "Checked In",
                  break_start: "Break Started",
                  break_end: "Returned from Break",
                  check_out: "Checked Out",
                  block_check_out: "Shift Block Done",
                  shift_reopened: "Shift Reopened",
                  signed_out_while_checked_in: "Signed Out While Checked In",
                };
                return (
                  <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${badgeMap[item.action] || "bg-slate-200 text-slate-700"}`}>
                        {labelMap[item.action] || item.action}
                      </span>
                      <span className="font-semibold text-slate-500">
                        {fmtTime(item.timestamp || item.timestampMs)}
                      </span>
                    </div>
                    <div className="mt-1.5 font-extrabold text-slate-900">
                      {item.workerName || item.workerId}
                    </div>
                    {item.note && <div className="mt-0.5 text-[11px] text-slate-600">{item.note}</div>}
                    {mapUrl ? (
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <span className="font-mono text-[10px] text-slate-500">
                          {Number(loc.lat).toFixed(5)}, {Number(loc.lng).toFixed(5)}
                          {loc.accuracy != null ? ` (~${Math.round(loc.accuracy)}m)` : ""}
                        </span>
                        <a
                          href={mapUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
                        >
                          <FiExternalLink size={11} /> Google Maps
                        </a>
                      </div>
                    ) : (
                      item.action !== "shift_reopened" && (
                        <div className="mt-1.5 text-[10px] text-slate-400">GPS unavailable on device</div>
                      )
                    )}
                  </div>
                );
              })}
          </div>
        )}
      </div>

      {/* Add Worker Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleAdd} className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Add Store Floor Worker</h3>
              <button type="button" onClick={() => setAddOpen(false)} className="text-slate-400 hover:text-slate-700"><FiX size={16} /></button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-500">Full Name</label>
                <input
                  value={form.name}
                  onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="e.g. Ramesh"
                  required
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
                {form.name.trim() && (
                  <p className="mt-1 font-mono text-[10px] text-slate-500">
                    Internal ID: {workerInternalEmail(form.name)}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">Store Role</label>
                <select
                  value={form.store_role}
                  onChange={(e) => setForm((p) => ({ ...p, store_role: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-bold"
                >
                  {STORE_ROLES.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">4-Digit Passcode</label>
                <input
                  value={form.pin_code}
                  onChange={(e) => setForm((p) => ({ ...p, pin_code: e.target.value.replace(/\D/g, "").slice(0, 4) }))}
                  maxLength={4}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm font-black tracking-widest"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">Shift Start</label>
                <input
                  type="time"
                  value={form.shift_start}
                  onChange={(e) => setForm((p) => ({ ...p, shift_start: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">Shift End</label>
                <input
                  type="time"
                  value={form.shift_end}
                  onChange={(e) => setForm((p) => ({ ...p, shift_end: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">Phone (optional)</label>
                <input
                  value={form.phone}
                  onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
                  placeholder="10-digit mobile"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">Monthly Salary (₹)</label>
                <input
                  type="number"
                  value={form.currentMonthlySalary}
                  onChange={(e) => setForm((p) => ({ ...p, currentMonthlySalary: e.target.value }))}
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600">
                Cancel
              </button>
              <button type="submit" disabled={busyId === "__add"} className="rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white">
                {busyId === "__add" ? "Saving..." : "Save Worker"}
              </button>
            </div>
          </form>
        </div>
      )}

      {editingWorker && (
        <EditWorkerModal
          worker={editingWorker}
          onClose={() => setEditingWorker(null)}
          onSave={async (updated) => {
            await onSaveWorker(updated);
            setEditingWorker(null);
          }}
        />
      )}

      {historyWorker && (
        <WorkerHistoryModal
          worker={historyWorker}
          onClose={() => setHistoryWorker(null)}
        />
      )}

      <DestructiveConfirmModal
        open={Boolean(deleteTarget)}
        tone="danger"
        requireReason
        confirmKeyword="DELETE"
        title="Delete Store Worker?"
        subtitle="Permanent worker removal (logged in Deletion Reports)"
        targetLabel={deleteTarget ? `${deleteTarget.name} (${deleteTarget.internal_email || deleteTarget.id})` : ""}
        defaultReason="Left team / cleanup"
        consequences={[
          "Permanently deletes this worker's profile from salary_workers.",
          "Revokes their 4-digit Store App PIN login immediately and kicks out any active session.",
          "An audit record is archived under Deletion Reports.",
        ]}
        confirmLabel="Delete Worker"
        onConfirm={async (reason) => {
          if (!deleteTarget) return;
          await onDeleteWorker(deleteTarget, reason);
        }}
        onClose={() => setDeleteTarget(null)}
      />

      <DestructiveConfirmModal
        open={Boolean(deactivateTarget)}
        tone="warning"
        confirmKeyword=""
        title="Set Worker Inactive?"
        subtitle="Immediate Store App access suspension"
        targetLabel={deactivateTarget ? `${deactivateTarget.name} (${deactivateTarget.internal_email || deactivateTarget.id})` : ""}
        consequences={[
          "Worker will immediately see 'Account Deactivated' and cannot use the Store App floor queue.",
          "Their history, shifts, and PIN remain saved so you can reactivate them anytime.",
        ]}
        confirmLabel="Set Inactive"
        onConfirm={async () => {
          if (!deactivateTarget) return;
          await onSaveWorker({
            ...deactivateTarget,
            status: "inactive",
          });
        }}
        onClose={() => setDeactivateTarget(null)}
      />
    </div>
  );
}

function EditWorkerModal({ worker, onClose, onSave }) {
  const [name, setName] = useState(worker.name || "");
  const [storeRole, setStoreRole] = useState(worker.store_role || inferStoreRole(worker.role));
  const [phone, setPhone] = useState(worker.phone || "");
  const [pinCode, setPinCode] = useState(worker.pin_code || "");
  const [shiftStart, setShiftStart] = useState(worker.shift_start || "09:00");
  const [shiftEnd, setShiftEnd] = useState(worker.shift_end || "19:00");
  const [breakMins, setBreakMins] = useState(Number(worker.break_duration_mins ?? worker.break_allowance_mins ?? 60));
  const [salary, setSalary] = useState(worker.currentMonthlySalary ?? 0);
  const [status, setStatus] = useState(String(worker.status || "active").toLowerCase());
  const [blocks, setBlocks] = useState(() =>
    Array.isArray(worker.shift_blocks) ? worker.shift_blocks.map((b, i) => ({
      id: b.id || `block_${i + 1}`,
      role: b.role || "b2b",
      label: b.label || "",
      start: b.start || "09:00",
      end: b.end || "13:00",
      breakMins: Number(b.breakMins ?? 60),
    })) : []
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const addBlock = () => {
    setBlocks((prev) => [
      ...prev,
      {
        id: `block_${Date.now().toString(36)}`,
        role: prev.length === 0 ? "b2b" : "ironing_folding",
        label: prev.length === 0 ? "B2B Laundry (Attendance Only)" : "Ironing & Folding",
        start: prev.length === 0 ? "09:00" : "14:00",
        end: prev.length === 0 ? "13:00" : "19:00",
        breakMins: prev.length === 0 ? 60 : 0,
      },
    ]);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setErr("Name is required.");
    if (pinCode && !/^\d{4}$/.test(pinCode.trim())) return setErr("PIN must be exactly 4 digits.");
    setSaving(true);
    setErr("");
    try {
      const roleLabel = STORE_ROLES.find((r) => r.id === storeRole)?.label.split(" (")[0] || storeRole;
      const cleanBlocks = blocks.map((b, idx) => ({
        id: b.id || `block_${idx + 1}`,
        role: b.role,
        label: STORE_ROLES.find((r) => r.id === b.role)?.label.split(" (")[0] || b.label || b.role,
        start: b.start || "09:00",
        end: b.end || "19:00",
        breakMins: Number(b.breakMins) || 0,
      }));
      await onSave({
        ...worker,
        name: name.trim(),
        role: roleLabel,
        store_role: storeRole,
        phone: phone.trim(),
        pin_code: pinCode.trim(),
        pin_updated_at: pinCode.trim() !== (worker.pin_code || "") ? new Date().toISOString() : worker.pin_updated_at,
        shift_start: shiftStart,
        shift_end: shiftEnd,
        break_allowance_mins: Number(breakMins) || 60,
        break_duration_mins: Number(breakMins) || 60,
        currentMonthlySalary: Number(salary) || 0,
        status,
        shift_blocks: cleanBlocks,
      });
    } catch (e2) {
      setErr(e2?.message || "Failed to save worker changes.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs" onClick={() => !saving && onClose()}>
      <form onSubmit={handleSubmit} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-extrabold text-slate-900">Edit Worker Profile &amp; Schedule</h3>
            <p className="font-mono text-[11px] text-slate-500">{worker.internal_email || worker.id}</p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700"><FiX size={18} /></button>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Full Name</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-bold" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Primary Store Role</label>
            <select value={storeRole} onChange={(e) => setStoreRole(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-bold">
              {STORE_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">4-Digit PIN</label>
            <input value={pinCode} maxLength={4} onChange={(e) => setPinCode(e.target.value.replace(/\D/g, "").slice(0, 4))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono font-black tracking-widest" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Account Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-bold">
              <option value="active">Active (Can Check In)</option>
              <option value="inactive">Inactive (Locked Out)</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">General Shift Start</label>
            <input type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-bold" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">General Shift End</label>
            <input type="time" value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-bold" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Break Allowance (mins)</label>
            <input type="number" min={0} max={240} value={breakMins} onChange={(e) => setBreakMins(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-bold" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Monthly Salary (₹)</label>
            <input type="number" value={salary} onChange={(e) => setSalary(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-bold" />
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] font-bold uppercase text-slate-500">Phone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
        </div>

        {/* Multi-Shift / Split Schedule Blocks */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <div className="text-xs font-extrabold text-slate-800">Multi-Shift Daily Schedule Blocks (Optional)</div>
              <p className="text-[11px] text-slate-500">
                Use when a worker does multiple roles in one day (e.g. B2B attendance-only in morning, then Ironing/Washer in afternoon).
              </p>
            </div>
            <button type="button" onClick={addBlock} className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#112d25] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#1a4337]">
              <FiPlus size={12} /> Add Block
            </button>
          </div>
          {blocks.length === 0 ? (
            <p className="text-[11px] italic text-slate-400">No split blocks set. Uses primary store role for the whole shift.</p>
          ) : (
            <div className="space-y-2">
              {blocks.map((b, i) => (
                <div key={b.id || i} className="grid grid-cols-12 items-end gap-2 rounded-xl border border-slate-200 bg-white p-2.5 text-[11px]">
                  <div className="col-span-12 sm:col-span-4">
                    <label className="block text-[9.5px] font-bold uppercase text-slate-400">Shift {i + 1} Role</label>
                    <select
                      value={b.role}
                      onChange={(e) => setBlocks((prev) => prev.map((x, idx) => (idx === i ? { ...x, role: e.target.value } : x)))}
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-bold"
                    >
                      {STORE_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label.split(" (")[0]}</option>)}
                    </select>
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    <label className="block text-[9.5px] font-bold uppercase text-slate-400">Start</label>
                    <input type="time" value={b.start} onChange={(e) => setBlocks((prev) => prev.map((x, idx) => (idx === i ? { ...x, start: e.target.value } : x)))} className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-bold" />
                  </div>
                  <div className="col-span-4 sm:col-span-3">
                    <label className="block text-[9.5px] font-bold uppercase text-slate-400">End</label>
                    <input type="time" value={b.end} onChange={(e) => setBlocks((prev) => prev.map((x, idx) => (idx === i ? { ...x, end: e.target.value } : x)))} className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-bold" />
                  </div>
                  <div className="col-span-3 sm:col-span-1">
                    <label className="block text-[9.5px] font-bold uppercase text-slate-400">Brk</label>
                    <input type="number" min={0} max={180} value={b.breakMins} onChange={(e) => setBlocks((prev) => prev.map((x, idx) => (idx === i ? { ...x, breakMins: e.target.value } : x)))} className="mt-0.5 w-full rounded-lg border border-slate-200 px-1.5 py-1 font-bold" />
                  </div>
                  <div className="col-span-1 text-right">
                    <button type="button" onClick={() => setBlocks((prev) => prev.filter((_, idx) => idx !== i))} className="rounded-lg p-1.5 text-red-600 hover:bg-red-50" title="Remove block">
                      <FiTrash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {err && <p className="rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700">{err}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600">Cancel</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337]">
            {saving ? "Saving..." : "Save Profile"}
          </button>
        </div>
      </form>
    </div>
  );
}

function WorkerHistoryModal({ worker, onClose }) {
  const [loading, setLoading] = useState(true);
  const [shifts, setShifts] = useState([]);
  const [logs, setLogs] = useState([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const [sSnap, lSnap] = await Promise.all([
          getDocs(query(collection(db, "worker_shifts"), where("workerId", "==", worker.id))),
          getDocs(query(collection(db, "worker_activity_logs"), where("workerId", "==", worker.id))),
        ]);
        if (!alive) return;
        const sList = sSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
        const lList = lSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .sort((a, b) => (Number(b.timestampMs) || 0) - (Number(a.timestampMs) || 0));
        setShifts(sList);
        setLogs(lList.slice(0, 60));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => { alive = false; };
  }, [worker.id]);

  const summary = useMemo(() => {
    const days = shifts.length;
    const totalWorked = shifts.reduce((acc, s) => acc + (Number(s.worked_minutes) || 0), 0);
    const totalBreak = shifts.reduce((acc, s) => acc + (Number(s.break_minutes) || 0), 0);
    const totalBags = shifts.reduce((acc, s) => acc + (Number(s.bags_processed) || 0), 0);
    const overruns = shifts.filter((s) => s.break_overdue).length;
    return {
      days,
      totalWorked,
      avgWorked: days > 0 ? Math.round(totalWorked / days) : 0,
      totalBreak,
      totalBags,
      overruns,
    };
  }, [shifts]);

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs" onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl space-y-4" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">{worker.name} · Work Hours &amp; Shift History</h3>
            <p className="text-xs text-slate-500">
              {STORE_ROLES.find((r) => r.id === (worker.store_role || inferStoreRole(worker.role)))?.label || worker.role} · {worker.internal_email || worker.id}
            </p>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-700"><FiX size={18} /></button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 text-center">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Days Worked</div>
            <div className="mt-1 text-lg font-black text-slate-900">{summary.days}</div>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <div className="text-[10px] font-bold uppercase text-emerald-700">Total Hours</div>
            <div className="mt-1 text-lg font-black text-emerald-900">{fmtDuration(summary.totalWorked)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Avg / Day</div>
            <div className="mt-1 text-lg font-black text-slate-900">{fmtDuration(summary.avgWorked)}</div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-[10px] font-bold uppercase text-slate-400">Bags Done</div>
            <div className="mt-1 text-lg font-black text-slate-900">{summary.totalBags}</div>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <div className="text-[10px] font-bold uppercase text-amber-700">Total Break</div>
            <div className="mt-1 text-lg font-black text-amber-900">{fmtDuration(summary.totalBreak)}</div>
          </div>
        </div>

        {loading ? (
          <p className="py-10 text-center text-xs font-semibold text-slate-400">Loading shift history...</p>
        ) : (
          <>
            <div>
              <h4 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-slate-600">Daily Shifts ({shifts.length})</h4>
              {shifts.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-400">No shifts recorded yet.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                      <tr>
                        <th className="px-3 py-2">Date</th>
                        <th className="px-3 py-2">Check In</th>
                        <th className="px-3 py-2">Break</th>
                        <th className="px-3 py-2">Check Out</th>
                        <th className="px-3 py-2">Worked</th>
                        <th className="px-3 py-2">Bags / Role</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {shifts.slice(0, 60).map((s) => (
                        <tr key={s.id}>
                          <td className="px-3 py-2 font-mono font-bold text-slate-800">{s.date}</td>
                          <td className="px-3 py-2">{fmtTime(s.first_check_in_at || s.check_in_at)}</td>
                          <td className={`px-3 py-2 ${s.break_overdue ? "font-bold text-red-600" : ""}`}>{fmtDuration(s.break_minutes || 0)}</td>
                          <td className="px-3 py-2">{fmtTime(s.check_out_at)}</td>
                          <td className="px-3 py-2 font-extrabold text-emerald-800">{fmtDuration(s.worked_minutes || 0)}</td>
                          <td className="px-3 py-2 text-[11px] text-slate-600">
                            {s.bags_processed || 0} bags · {s.storeRole || worker.store_role || "floor"}
                            {s.signed_out_warning && <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold text-rose-700">Sign-out warn</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {logs.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-extrabold uppercase tracking-wider text-slate-600">Recent Check-In / Break / Sign-Out Events ({logs.length})</h4>
                <div className="max-h-52 space-y-1.5 overflow-y-auto rounded-xl border border-slate-200 p-2.5">
                  {logs.map((l) => (
                    <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-1.5 text-[11px]">
                      <div>
                        <span className="font-mono text-slate-500">{l.date} {fmtTime(l.timestamp || l.timestampMs)}</span>
                        {" · "}
                        <span className="font-extrabold text-slate-800">{l.action}</span>
                        {l.note ? <span className="text-slate-600"> · {l.note}</span> : null}
                      </div>
                      {l.location?.lat != null && (
                        <a href={l.location.mapsUrl || `https://www.google.com/maps?q=${l.location.lat},${l.location.lng}`} target="_blank" rel="noreferrer" className="font-bold text-emerald-700 hover:underline">
                          Maps
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
