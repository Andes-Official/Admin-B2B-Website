import { useMemo, useState } from "react";
import {
  FiActivity,
  FiClock,
  FiCoffee,
  FiExternalLink,
  FiEye,
  FiEyeOff,
  FiKey,
  FiMapPin,
  FiPlus,
  FiRefreshCw,
  FiRotateCcw,
  FiTrash2,
  FiUserCheck,
  FiX,
} from "react-icons/fi";
import { workerInternalEmail } from "../../utils/darkStore";

const STORE_ROLES = [
  { id: "washer", label: "Washer (Washing & Dry Clean)" },
  { id: "ironing_folding", label: "Ironing & Folding Crew" },
  { id: "shoe_tech", label: "Shoes & Bags Care" },
  { id: "manager", label: "Store Manager" },
  { id: "tagging", label: "Tagging / Sorting" },
  { id: "pickup_delivery", label: "Pickup & Delivery (Rider)" },
];

function inferStoreRole(role) {
  const r = String(role || "").toLowerCase();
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
    pin_code: randomPin(),
    currentMonthlySalary: 20000,
  });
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
        break_allowance_mins: 60,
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
        pin_code: randomPin(),
        currentMonthlySalary: 20000,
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

          const checkedOut = Boolean(shift?.check_out_at);
          const reopened = shift?.status === "reopened" && !checkedOut;
          const onBreak = Boolean(shift?.break_start_at && !shift?.break_end_at && !checkedOut && !reopened);
          const checkedIn = Boolean(shift?.check_in_at && !checkedOut && !reopened);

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
          const breakOverdue = breakMins > 60;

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
                    ) : onBreak ? (
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${breakOverdue ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800"}`}>
                        <FiCoffee size={10} /> On Break ({breakMins}m{breakOverdue ? " · OVER 1HR" : ""})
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

                {canEdit && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyId === w.id}
                      onClick={async () => {
                        const currentlyInactive =
                          String(w.status || "active").toLowerCase() === "inactive";
                        setBusyId(w.id);
                        try {
                          await onSaveWorker({
                            ...w,
                            store_role: storeRole,
                            internal_email: internalId,
                            status: currentlyInactive ? "active" : "inactive",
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
                      onChange={(e) =>
                        onSaveWorker({
                          ...w,
                          store_role: e.target.value,
                          internal_email: internalId,
                        })
                      }
                      className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-bold text-slate-700"
                    >
                      {STORE_ROLES.map((r) => (
                        <option key={r.id} value={r.id}>{r.label.split(" (")[0]}</option>
                      ))}
                    </select>
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          const reason = window.prompt(`Delete worker "${w.name}"? Enter reason (logged in Deletion Reports):`, "Left team / cleanup");
                          if (reason === null) return;
                          onDeleteWorker(w, reason);
                        }}
                        className="rounded-lg border border-red-200 bg-red-50 p-1.5 text-red-700 hover:bg-red-100"
                        title="Delete worker"
                      >
                        <FiTrash2 size={12} />
                      </button>
                    )}
                  </div>
                )}
              </div>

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

              {(w.shift_start || w.shift_end) && (
                <div className="mt-2 flex items-center gap-1 text-[11px] text-slate-500">
                  <FiClock size={11} /> Planned shift: {w.shift_start || "09:00"} – {w.shift_end || "19:00"} (1 hr break)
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
                  shift_reopened: "bg-violet-100 text-violet-800",
                };
                const labelMap = {
                  check_in: "Checked In",
                  break_start: "Break Started",
                  break_end: "Returned from Break",
                  check_out: "Checked Out",
                  shift_reopened: "Shift Reopened",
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
    </div>
  );
}
