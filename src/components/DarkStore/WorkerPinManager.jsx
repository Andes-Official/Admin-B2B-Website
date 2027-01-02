import { useEffect, useMemo, useState } from "react";
import {
  FiActivity,
  FiClock,
  FiCoffee,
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
import { addDoc, collection, doc, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where } from "firebase/firestore";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { db } from "../../firebase";
import { bagDisplayCode, bagIsInCirculation, DEFAULT_WORKER_PERMISSIONS, laneMeta, stageMeta, todayIstStr, tsToMs, workerInternalEmail } from "../../utils/darkStore";
import {
  formatBreakPolicySummary,
  formatHhmm12,
  inferWorkerRoleId,
  normalizeBreakPolicyPayload,
  resolveWorkerSchedule,
} from "../../utils/orderBagDetails";
import DestructiveConfirmModal from "../Shared/DestructiveConfirmModal";
import WorkerBreakPolicyModal, {
  BreakPolicyEditorFields,
  extractBreakPolicyFromWorker,
} from "./WorkerBreakPolicyModal";

const STORE_ROLES = [
  { id: "washer", label: "Washer (Washing & Dry Clean)" },
  { id: "ironing_folding", label: "Ironing & Folding Crew" },
  { id: "shoe_tech", label: "Shoes & Bags Care" },
  { id: "b2b", label: "B2B Laundry (Attendance Only)" },
  { id: "b2b_delivery", label: "B2B Delivery (Rider)" },
  { id: "manager", label: "Store Manager" },
  { id: "tagging", label: "Tagging / Sorting" },
  { id: "pickup_delivery", label: "Pickup & Delivery (Rider)" },
];

function inferStoreRole(role) {
  return inferWorkerRoleId(role);
}

function randomPin() {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function tsToDate(val) {
  if (!val) return null;
  if (typeof val?.toDate === "function") return val.toDate();
  if (val instanceof Date) return val;
  if (typeof val === "number" && Number.isFinite(val)) return new Date(val < 1e12 ? val * 1000 : val);
  if (typeof val?.seconds === "number") return new Date(val.seconds * 1000);
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtTime(val) {
  const d = tsToDate(val);
  if (!d) return "—";
  return d.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
}

function getInitials(name) {
  const parts = String(name || "?")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function fmtDuration(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

function normalizeRolesArray(primaryRole, rawRoles) {
  const p = inferStoreRole(primaryRole);
  const out = [p];
  if (Array.isArray(rawRoles)) {
    for (const r of rawRoles) {
      if (!r) continue;
      const norm = STORE_ROLES.some((x) => x.id === r) ? r : inferStoreRole(r);
      if (!out.includes(norm)) out.push(norm);
    }
  }
  return out;
}

export default function WorkerPinManager({
  workers,
  todayShifts,
  activityLogs = [],
  bags = [],
  user = null,
  canEdit = true,
  canResetPins = true,
  canDelete = true,
  onSaveWorker,
  onDeleteWorker,
  onReopenShift,
  onDismissSignOutWarning,
  onOpenLiveBoard,
  onInspectBag,
}) {
  const { notify } = useConsoleNotice();
  const canChangePin = canEdit || canResetPins;
  const [revealedPins, setRevealedPins] = useState(() => new Set());
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    store_role: "washer",
    roles: ["washer"],
    phone: "",
    linked_staff_email: "",
    shift_start: "09:00",
    shift_end: "19:00",
    break_duration_mins: 60,
    break_policy_mode: "anytime",
    break_window_start: "",
    break_window_end: "",
    break_window_allowance_mins: 60,
    break_grace_mins: 0,
    break_max_splits: 1,
    break_enforce_window: false,
    pin_code: randomPin(),
    currentMonthlySalary: 20000,
    shift_blocks: [],
    floor_permissions: { ...DEFAULT_WORKER_PERMISSIONS },
  });
  const [editingWorker, setEditingWorker] = useState(null);
  const [breakModalWorker, setBreakModalWorker] = useState(null);
  const [historyWorker, setHistoryWorker] = useState(null);
  const [queueWorker, setQueueWorker] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [pinResetTarget, setPinResetTarget] = useState(null); // { worker, nextPin, isCheckedIn }
  const [roleChangeConfirm, setRoleChangeConfirm] = useState(null); // { worker, nextRole, nextLabel, roles, isCheckedIn }
  const [busyId, setBusyId] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const shiftByWorker = useMemo(() => {
    const m = new Map();
    for (const s of todayShifts || []) {
      if (s.workerId) m.set(s.workerId, s);
    }
    return m;
  }, [todayShifts]);

  const activeBagsByWorker = useMemo(() => {
    const active = (bags || []).filter(bagIsInCirculation);
    const map = new Map();
    const matchRole = (w, bag) => {
      const roles = new Set([
        String(w?.store_role || "").toLowerCase(),
        ...(Array.isArray(w?.roles) ? w.roles.map((r) => String(r || "").toLowerCase()) : []),
      ]);
      if (roles.has("manager")) return true;
      const lane = String(bag?.service_lane || "wash_fold");
      const stage = String(bag?.bag_stage || "at_store_intake");
      if (roles.has("washer")) {
        if (lane === "iron_only") return false;
        if (lane === "shoes") return ["at_store_intake", "in_wash_dry", "sun_drying"].includes(stage);
        return ["at_store_intake", "pre_treating", "in_wash_dry"].includes(stage);
      }
      if (roles.has("ironing_folding")) {
        if (lane === "iron_only" && stage === "at_store_intake") return true;
        return ["ready_for_finishing", "in_finishing"].includes(stage);
      }
      if (roles.has("shoe_tech")) {
        return lane === "shoes" && ["at_store_intake", "in_wash_dry", "sun_drying"].includes(stage);
      }
      if (roles.has("tagging")) return stage === "at_store_intake";
      return false;
    };
    for (const w of workers || []) {
      const assigned = active.filter((b) => String(b.assigned_worker_id || "") === w.id);
      const roleQueue = active.filter(
        (b) => String(b.assigned_worker_id || "") !== w.id && matchRole(w, b)
      );
      map.set(w.id, { assigned, roleQueue, total: assigned.length + roleQueue.length });
    }
    return map;
  }, [bags, workers]);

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
      notify.warn("PIN must be exactly 4 digits.", {
        code: "ANDES-FS-400",
        title: "Invalid 4-digit PIN",
      });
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
      notify.warn(`Worker "${form.name.trim()}" (${candidateEmail}) already exists. Edit the existing worker card instead.`, {
        code: "ANDES-FS-409",
        title: "Worker already exists",
      });
      return;
    }
    const roleLabel = STORE_ROLES.find((r) => r.id === form.store_role)?.label.split(" (")[0] || form.store_role;
    const cleanBlocks = (Array.isArray(form.shift_blocks) ? form.shift_blocks : [])
      .filter((b) => !(b.role === form.store_role && b.start === form.shift_start && b.end === form.shift_end))
      .map((b, idx) => {
        const normRole = STORE_ROLES.some((r) => r.id === b.role) ? b.role : inferStoreRole(b.role);
        return {
          id: b.id || `block_${idx + 1}`,
          role: normRole,
          label: STORE_ROLES.find((r) => r.id === normRole)?.label.split(" (")[0] || b.label || normRole,
          start: b.start || "18:00",
          end: b.end || "22:00",
          breakMins: Math.max(0, Number(b.breakMins) || 0),
        };
      });
    const extraRoles = cleanBlocks.map((b) => b.role);
    const rolesList = normalizeRolesArray(form.store_role, [...(form.roles || []), ...extraRoles]);
    const breakPolicy = normalizeBreakPolicyPayload(form);
    const fullShiftStart = form.shift_start;
    const fullShiftEnd = cleanBlocks.length > 0 ? cleanBlocks[cleanBlocks.length - 1].end : form.shift_end;
    setBusyId("__add");
    try {
      await onSaveWorker({
        id: resolvedId,
        name: form.name.trim(),
        role: roleLabel,
        store_role: form.store_role,
        roles: rolesList,
        internal_email: candidateEmail,
        linked_staff_email: String(form.linked_staff_email || "").trim().toLowerCase(),
        phone: form.phone.trim(),
        pin_code: form.pin_code,
        shift_start: form.shift_start,
        shift_end: form.shift_end,
        full_shift_start: fullShiftStart,
        full_shift_end: fullShiftEnd,
        ...breakPolicy,
        shift_blocks: cleanBlocks,
        floor_permissions: { ...DEFAULT_WORKER_PERMISSIONS, ...(form.floor_permissions || {}) },
        status: "active",
        currentMonthlySalary: Number(form.currentMonthlySalary) || 0,
        joiningDate: new Date().toISOString().slice(0, 10),
      });
      setAddOpen(false);
      setForm({
        name: "",
        store_role: "washer",
        roles: ["washer"],
        phone: "",
        linked_staff_email: "",
        shift_start: "09:00",
        shift_end: "19:00",
        break_duration_mins: 60,
        break_policy_mode: "anytime",
        break_window_start: "",
        break_window_end: "",
        break_window_allowance_mins: 60,
        break_grace_mins: 0,
        break_max_splits: 1,
        break_enforce_window: false,
        pin_code: randomPin(),
        currentMonthlySalary: 20000,
        shift_blocks: [],
        floor_permissions: { ...DEFAULT_WORKER_PERMISSIONS },
      });
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-4">
      <div className="console-card flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <h3 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
            Store Floor Workers, 4-Digit Passcodes &amp; Live Shift Attendance
          </h3>
          <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
            Internal ID (<span className="font-mono">name@andes.co.in</span>) + 4-digit passcode (zero OTP SMS cost). Tracks check-in, break, and check-out straight into Salary Management.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="console-btn-primary px-3.5 py-2 text-xs"
          >
            <FiPlus size={14} /> Add Worker
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {(workers || []).map((w) => {
          const shift = shiftByWorker.get(w.id);
          const storeRole = w.store_role && STORE_ROLES.some((r) => r.id === w.store_role) ? w.store_role : inferStoreRole(w.role);
          const workerRoles = normalizeRolesArray(storeRole, w.roles);
          const internalId = w.internal_email || workerInternalEmail(w.name);
          const pin = w.pin_code || "";
          const shown = revealedPins.has(w.id);

          const checkedOut = shift?.status === "checked_out" || Boolean(shift?.check_out_at && shift?.status !== "between_blocks" && shift?.status !== "reopened");
          const betweenBlocks = shift?.status === "between_blocks";
          const reopened = shift?.status === "reopened" && !checkedOut;
          const onBreak = Boolean(shift?.break_start_at && !shift?.break_end_at && !checkedOut && !reopened);
          const checkedIn = Boolean(shift?.check_in_at && !checkedOut && !reopened && !betweenBlocks);
          const hasLiveShift = checkedIn || onBreak || betweenBlocks;
          const signOutWarning = Boolean(shift?.signed_out_warning);
          const schedule = resolveWorkerSchedule(w);
          const breakSummary = formatBreakPolicySummary(w);
          const isNoBreak = breakSummary === "No breaks" || shift?.break_policy_mode === "no_break";
          const rawBreakAllow = shift?.break_allowance_mins !== undefined && shift?.break_allowance_mins !== null
            ? Number(shift.break_allowance_mins)
            : (w.break_window_allowance_mins !== undefined && w.break_window_allowance_mins !== null
                ? Number(w.break_window_allowance_mins)
                : (w.break_duration_mins !== undefined && w.break_duration_mins !== null
                    ? Number(w.break_duration_mins)
                    : (w.break_allowance_mins !== undefined && w.break_allowance_mins !== null
                        ? Number(w.break_allowance_mins)
                        : 60)));
          const breakAllowance = isNoBreak ? 0 : (Number.isFinite(rawBreakAllow) ? Math.max(0, rawBreakAllow) : 60);

          let breakMins = 0;
          let activeBreakMins = 0;
          if (shift?.break_start_at) {
            const bs = tsToDate(shift.break_start_at);
            const be = shift.break_end_at ? tsToDate(shift.break_end_at) : new Date(nowMs);
            if (bs && be) {
              breakMins = Math.max(0, Math.round((be.getTime() - bs.getTime()) / 60000));
              if (!shift.break_end_at) activeBreakMins = breakMins;
            }
          }
          const breakOverdue = breakAllowance > 0 && breakMins > breakAllowance;

          const firstCheckInDate = tsToDate(shift?.first_check_in_at || shift?.check_in_at);
          const activeBlockCheckInDate = tsToDate(shift?.check_in_at);
          const elapsedSinceCheckInMins =
            hasLiveShift && firstCheckInDate
              ? Math.max(0, Math.round((nowMs - firstCheckInDate.getTime()) / 60000))
              : 0;
          const currentSessionMins =
            (checkedIn || onBreak) && activeBlockCheckInDate
              ? Math.max(0, Math.round((nowMs - activeBlockCheckInDate.getTime()) / 60000))
              : 0;
          const liveWorkedMins =
            checkedIn || onBreak
              ? Number(shift?.worked_minutes || 0) + Math.max(0, currentSessionMins - activeBreakMins)
              : Number(shift?.worked_minutes || 0);

          const statusDotColor = reopened
            ? "var(--accent-ink)"
            : onBreak
              ? breakOverdue
                ? "var(--sem-rose-fg)"
                : "var(--sem-amber-fg)"
              : betweenBlocks
                ? "var(--sem-violet-fg)"
                : checkedIn
                  ? "var(--sem-emerald-fg)"
                  : "var(--text-subtle)";

          const statusLabel = reopened
            ? "Re-check-in allowed"
            : onBreak && betweenBlocks
              ? `Between shifts break · ${breakMins}m`
              : betweenBlocks
                ? `Between shifts · Block ${(Number(shift?.active_block_index) || 0) + 1}`
                : onBreak
                  ? `On break · ${breakMins}m${breakOverdue ? ` (over ${breakAllowance}m)` : ""}`
                  : checkedIn
                    ? `Working · ${fmtDuration(elapsedSinceCheckInMins)}`
                    : checkedOut
                      ? "Checked out"
                      : "Not checked in";

          return (
            <div
              key={w.id}
              onClick={() => setQueueWorker(w)}
              className="console-card cursor-pointer p-4 transition-colors hover:border-[var(--border-strong)]"
            >
              <div className="flex flex-wrap items-start justify-between gap-2.5">
                <div className="flex min-w-0 items-start gap-3">
                  <div className="relative shrink-0">
                    <div
                      className="flex h-[34px] w-[34px] items-center justify-center rounded-full border text-[11.5px] font-semibold"
                      style={{
                        backgroundColor: "var(--bg-surface-2)",
                        borderColor: "var(--border-hairline)",
                        color: "var(--text-primary)",
                      }}
                    >
                      {getInitials(w.name)}
                    </div>
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2"
                      style={{
                        backgroundColor: statusDotColor,
                        borderColor: "var(--bg-surface)",
                      }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>{w.name}</span>
                      {(w.linked_staff_email || w.linked_staff_uid) && (
                        <span
                          className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: "var(--bg-surface-2)",
                            borderColor: "var(--border-hairline)",
                            color: "var(--text-secondary)",
                          }}
                          title={`Linked staff login: ${w.linked_staff_email || w.linked_staff_uid}`}
                        >
                          Staff linked
                        </span>
                      )}
                      {w.status === "inactive" && (
                        <span
                          className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: "var(--bg-surface-2)",
                            borderColor: "var(--border-hairline)",
                            color: "var(--text-muted)",
                          }}
                        >
                          Inactive
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                      <span className="inline-flex items-center gap-1 font-medium" style={{ color: onBreak && breakOverdue ? "var(--sem-rose-fg)" : "var(--text-secondary)" }}>
                        {statusLabel}
                      </span>
                      <span>·</span>
                      <span className="font-mono">{internalId}</span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard?.writeText(internalId);
                          const btn = e.currentTarget;
                          btn.textContent = "Copied";
                          window.setTimeout(() => {
                            btn.textContent = "Copy";
                          }, 1200);
                        }}
                        className="rounded border px-1.5 py-0.2 font-sans text-[10px] font-medium transition-colors hover:border-[var(--border-strong)]"
                        style={{
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }}
                        title="Copy worker internal login ID"
                      >
                        Copy
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setQueueWorker(w)}
                    className="console-btn-secondary px-2 py-1 text-[11px]"
                    title="View assigned & queued bags/orders"
                  >
                    Queue ({(activeBagsByWorker.get(w.id)?.assigned?.length || 0)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setHistoryWorker(w)}
                    className="console-btn-secondary px-2 py-1 text-[11px]"
                    title="View work hours & shift history"
                  >
                    <FiFileText size={11} /> History
                  </button>
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        onClick={() => setEditingWorker({ ...w, store_role: storeRole, roles: workerRoles, internal_email: internalId, _isLiveCheckedIn: hasLiveShift })}
                        className="console-btn-secondary px-2 py-1 text-[11px]"
                        title="Edit profile, roles, break & multi-shift blocks"
                      >
                        <FiEdit3 size={11} /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setBreakModalWorker({ ...w, store_role: storeRole, roles: workerRoles, internal_email: internalId })}
                        className="console-btn-secondary px-2 py-1 text-[11px]"
                        title="Edit break time, time period window & grace policy"
                      >
                        <FiCoffee size={11} /> Break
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
                        className="console-btn-secondary px-2 py-1 text-[11px]"
                      >
                        {String(w.status || "active").toLowerCase() === "inactive"
                          ? "Reactivate"
                          : "Set Inactive"}
                      </button>
                      <select
                        value={storeRole}
                        onChange={(e) => {
                          const nextRole = e.target.value;
                          if (nextRole === storeRole) return;
                          const nextLabel = STORE_ROLES.find((r) => r.id === nextRole)?.label.split(" (")[0] || nextRole;
                          const updatedRoles = normalizeRolesArray(nextRole, workerRoles.filter((r) => r !== storeRole));
                          if (hasLiveShift) {
                            setRoleChangeConfirm({
                              worker: { ...w, internal_email: internalId },
                              nextRole,
                              nextLabel,
                              roles: updatedRoles,
                              isCheckedIn: true,
                            });
                            return;
                          }
                          onSaveWorker({
                            ...w,
                            role: nextLabel,
                            store_role: nextRole,
                            roles: updatedRoles,
                            internal_email: internalId,
                            role_updated_at: new Date().toISOString(),
                          });
                        }}
                        className="console-input w-auto py-1 text-[11px]"
                      >
                        {STORE_ROLES.map((r) => (
                          <option key={r.id} value={r.id}>{r.label.split(" (")[0]}</option>
                        ))}
                      </select>
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(w)}
                          className="console-btn-secondary p-1.5 hover:border-[var(--sem-rose-bd)] hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)]"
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
                <div
                  className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-[11px]"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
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
                      className="console-btn-secondary px-2 py-0.5 text-[10px]"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              )}

              {/* 4-Digit Passcode Row */}
              <div
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2"
                style={{
                  backgroundColor: "var(--bg-surface-2)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                <div className="flex items-center gap-2">
                  <FiKey size={12.5} style={{ color: "var(--text-muted)" }} />
                  <span className="text-[11px] font-medium" style={{ color: "var(--text-secondary)" }}>4-Digit PIN:</span>
                  <span className="font-mono text-[13.5px] font-semibold tracking-widest" style={{ color: "var(--text-primary)" }}>
                    {pin ? (shown ? pin : "••••") : "Not set"}
                  </span>
                  {pin && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleReveal(w.id);
                      }}
                      className="transition-colors hover:text-[var(--text-primary)]"
                      style={{ color: "var(--text-muted)" }}
                      title={shown ? "Hide PIN" : "Show PIN"}
                    >
                      {shown ? <FiEyeOff size={13} /> : <FiEye size={13} />}
                    </button>
                  )}
                </div>

                {canChangePin && (
                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    {canEdit && checkedOut && onReopenShift && (
                      <button
                        type="button"
                        disabled={busyId === w.id}
                        onClick={() => onReopenShift(w)}
                        className="console-btn-primary px-2.5 py-1 text-[11px]"
                      >
                        <FiRotateCcw size={11} /> Allow Re-Check-In
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busyId === w.id}
                      onClick={() =>
                        setPinResetTarget({
                          worker: { ...w, store_role: storeRole, roles: workerRoles, internal_email: internalId },
                          nextPin: pin || randomPin(),
                          isCheckedIn: hasLiveShift,
                        })
                      }
                      className="console-btn-secondary px-2.5 py-1 text-[11px]"
                    >
                      <FiRefreshCw size={11} /> {pin ? "Reset PIN" : "Set PIN"}
                    </button>
                  </div>
                )}
              </div>

              {/* Today's Shift Summary (Monochrome 4-cell strip) */}
              <div className="console-kpi-strip mt-3 grid-cols-4">
                <div className="console-kpi-cell px-2 py-2 text-center">
                  <div className="text-[9.5px] font-medium uppercase" style={{ color: "var(--text-muted)" }}>Check In</div>
                  <div className="tabular mt-0.5 text-[11.5px] font-semibold" style={{ color: "var(--text-primary)" }}>{fmtTime(shift?.first_check_in_at || shift?.check_in_at)}</div>
                  {hasLiveShift && elapsedSinceCheckInMins > 0 && (
                    <div className="tabular text-[9.5px]" style={{ color: "var(--text-muted)" }}>{fmtDuration(elapsedSinceCheckInMins)} ago</div>
                  )}
                  {shift?.check_in_location?.lat != null && (
                    <a
                      href={shift.check_in_location.mapsUrl || `https://www.google.com/maps?q=${shift.check_in_location.lat},${shift.check_in_location.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-medium hover:underline"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      <FiMapPin size={9} /> Map
                    </a>
                  )}
                </div>
                <div className="console-kpi-cell px-2 py-2 text-center">
                  <div className="text-[9.5px] font-medium uppercase" style={{ color: "var(--text-muted)" }}>Break</div>
                  <div
                    className="tabular mt-0.5 text-[11.5px] font-semibold"
                    style={{ color: breakOverdue ? "var(--sem-rose-fg)" : isNoBreak ? "var(--text-muted)" : "var(--text-primary)" }}
                  >
                    {isNoBreak
                      ? "No breaks"
                      : shift?.break_start_at
                        ? `${fmtDuration(breakMins)} / ${breakAllowance}m`
                        : "—"}
                  </div>
                </div>
                <div className="console-kpi-cell px-2 py-2 text-center">
                  <div className="text-[9.5px] font-medium uppercase" style={{ color: "var(--text-muted)" }}>Check Out</div>
                  <div className="tabular mt-0.5 text-[11.5px] font-semibold" style={{ color: "var(--text-primary)" }}>{fmtTime(shift?.check_out_at)}</div>
                  {shift?.check_out_location?.lat != null && (
                    <a
                      href={shift.check_out_location.mapsUrl || `https://www.google.com/maps?q=${shift.check_out_location.lat},${shift.check_out_location.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-medium hover:underline"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      <FiMapPin size={9} /> Map
                    </a>
                  )}
                </div>
                <div className="console-kpi-cell px-2 py-2 text-center">
                  <div className="text-[9.5px] font-medium uppercase" style={{ color: "var(--text-muted)" }}>Bags / Hrs</div>
                  <div className="tabular mt-0.5 text-[11.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                    {shift?.bags_processed || 0} · {fmtDuration(liveWorkedMins)}
                  </div>
                  {hasLiveShift && <div className="text-[9.5px]" style={{ color: "var(--text-muted)" }}>live net</div>}
                </div>
              </div>

              {(workerRoles.length > 1 || w.shift_start || w.shift_end || schedule.isMultiShift) && (
                <div className="mt-2.5 space-y-1.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {workerRoles.length > 1 && (
                    <div className="flex flex-wrap items-center gap-1">
                      <span className="text-[10px] font-medium uppercase" style={{ color: "var(--text-subtle)" }}>Roles:</span>
                      {workerRoles.map((rId) => (
                        <span
                          key={rId}
                          className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                          style={{
                            backgroundColor: "var(--bg-surface-2)",
                            borderColor: "var(--border-hairline)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {STORE_ROLES.find((r) => r.id === rId)?.label.split(" (")[0] || rId}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 font-medium" style={{ color: "var(--text-secondary)" }}>
                      <FiClock size={11} style={{ color: "var(--text-muted)" }} />
                      Shift: {schedule.overviewRangeLabel}
                      {schedule.isMultiShift && (
                        <span
                          className="ml-1 rounded-md border px-1.5 py-0.5 text-[9.5px] font-semibold"
                          style={{
                            backgroundColor: "var(--accent-soft)",
                            borderColor: "var(--accent-border)",
                            color: "var(--accent-ink)",
                          }}
                        >
                          {schedule.shiftCount} Shifts
                        </span>
                      )}
                    </span>
                    {!schedule.isMultiShift && (
                      <span
                        className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium"
                        style={{
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        <FiCoffee size={10} /> {breakSummary}
                      </span>
                    )}
                  </div>
                  {schedule.isMultiShift && (
                    <div className="flex flex-col gap-1">
                      {schedule.shifts.map((s) => (
                        <div
                          key={s.id}
                          className="flex flex-wrap items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] font-medium"
                          style={{
                            backgroundColor: "var(--bg-surface-2)",
                            borderColor: "var(--border-hairline)",
                            color: "var(--text-primary)",
                          }}
                        >
                          <span
                            className="rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            Shift {s.number}
                          </span>
                          <span>{s.label}</span>
                          <span style={{ color: "var(--text-muted)" }}>({formatHhmm12(s.start)} – {formatHhmm12(s.end)})</span>
                          <span
                            className="ml-auto rounded px-1.5 py-0.5 text-[9.5px]"
                            style={{
                              backgroundColor: "var(--bg-surface)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {s.breakText}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {(() => {
                    const fp = { ...DEFAULT_WORKER_PERMISSIONS, ...(w.floor_permissions || {}) };
                    return (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {!fp.canOverrideRackSlot && (
                          <span className="rounded border px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}>Slot Override Locked</span>
                        )}
                        {fp.canViewLegacyBacklog && (
                          <span className="rounded border px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}>Legacy Queue Visible</span>
                        )}
                        {!fp.canEditPieceCount && (
                          <span className="rounded border px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}>Piece Edit Locked</span>
                        )}
                        {!fp.canSelfCheckIn && (
                          <span className="rounded border px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}>Self Check-In Disabled</span>
                        )}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Worker Activity moved to dedicated Kanban board tab */}
      <div className="console-card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2.5">
          <span
            className="console-medallion"
            style={{
              backgroundColor: "var(--bg-surface-2)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            <FiActivity size={15} />
          </span>
          <div>
            <h3 className="font-display text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Live Worker &amp; Rider Activity Board ({activityLogs.length} events today)
            </h3>
            <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
              Dedicated board tab with live floor status columns, completed vs pending breakdown, and End-of-Day export.
            </p>
          </div>
        </div>
        {onOpenLiveBoard && (
          <button
            type="button"
            onClick={onOpenLiveBoard}
            className="console-btn-primary px-4 py-2 text-xs"
          >
            Open Live Activity Board
          </button>
        )}
      </div>

      {/* Add Worker Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }}>
          <form role="dialog" aria-modal="true" aria-label="Add Store Floor Worker" onSubmit={handleAdd} className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border p-5 space-y-3 console-scroll" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}>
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
                <label className="block text-[10px] font-bold uppercase text-slate-500">Primary Store Role</label>
                <select
                  value={form.store_role}
                  onChange={(e) => {
                    const next = e.target.value;
                    setForm((p) => ({
                      ...p,
                      store_role: next,
                      roles: normalizeRolesArray(next, (p.roles || []).filter((r) => r !== p.store_role)),
                    }));
                  }}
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
              <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="mb-1.5 text-[10px] font-bold uppercase text-slate-500">Multi-Role Access (Optional)</div>
                <div className="flex flex-wrap gap-1.5">
                  {STORE_ROLES.map((r) => {
                    const isPrimary = r.id === form.store_role;
                    const checked = isPrimary || (form.roles || []).includes(r.id);
                    return (
                      <label key={r.id} className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-bold ${checked ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-slate-200 bg-white text-slate-600"}`}>
                        <input
                          type="checkbox"
                          disabled={isPrimary}
                          checked={checked}
                          onChange={() =>
                            setForm((p) => {
                              const cur = new Set(p.roles || [p.store_role]);
                              if (cur.has(r.id)) cur.delete(r.id);
                              else cur.add(r.id);
                              cur.add(p.store_role);
                              return { ...p, roles: Array.from(cur) };
                            })
                          }
                        />
                        {r.label.split(" (")[0]}
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="col-span-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="text-[10px] font-extrabold uppercase text-indigo-900">Shift 1 (Primary Shift)</div>
                  <span className="text-[10px] font-bold text-indigo-700">{formatHhmm12(form.shift_start)} – {formatHhmm12(form.shift_end)}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500">Shift 1 Start</label>
                    <input
                      type="time"
                      value={form.shift_start}
                      onChange={(e) => setForm((p) => ({ ...p, shift_start: e.target.value }))}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500">Shift 1 End</label>
                    <input
                      type="time"
                      value={form.shift_end}
                      onChange={(e) => setForm((p) => ({ ...p, shift_end: e.target.value }))}
                      className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold"
                    />
                  </div>
                </div>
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
              <div className="col-span-2">
                <label className="block text-[10px] font-bold uppercase text-slate-500">Linked Staff Account Email (Optional)</label>
                <input
                  value={form.linked_staff_email || ""}
                  onChange={(e) => setForm((p) => ({ ...p, linked_staff_email: e.target.value }))}
                  placeholder="e.g. shubham@andes.co.in (lets password logins check in here)"
                  className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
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
              <div className="col-span-2">
                <BreakPolicyEditorFields
                  value={form}
                  onChange={(next) => setForm((p) => ({ ...p, ...next }))}
                />
              </div>
              <div className="col-span-2">
                <AdditionalShiftsEditor
                  primaryRole={form.store_role}
                  primaryStart={form.shift_start}
                  primaryEnd={form.shift_end}
                  primaryBreakSummary={formatBreakPolicySummary(normalizeBreakPolicyPayload(form))}
                  blocks={form.shift_blocks || []}
                  onChange={(nextBlocks) => {
                    setForm((p) => {
                      const extraRoles = nextBlocks.map((b) => b.role);
                      return {
                        ...p,
                        shift_blocks: nextBlocks,
                        roles: normalizeRolesArray(p.store_role, [...(p.roles || []), ...extraRoles]),
                      };
                    });
                  }}
                />
              </div>
              <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
                <div className="mb-1.5 text-[10px] font-bold uppercase text-slate-500">Floor App Permissions</div>
                <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold text-slate-700">
                  {[
                    ["canOverrideRackSlot", "Override full rack slot"],
                    ["canViewLegacyBacklog", "View legacy backlog tab"],
                    ["canEditPieceCount", "Edit garment piece count"],
                    ["canSelfCheckIn", "Allow self check-in / break"],
                  ].map(([k, lbl]) => (
                    <label key={k} className="flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={Boolean((form.floor_permissions || DEFAULT_WORKER_PERMISSIONS)[k])}
                        onChange={(e) =>
                          setForm((p) => ({
                            ...p,
                            floor_permissions: {
                              ...DEFAULT_WORKER_PERMISSIONS,
                              ...(p.floor_permissions || {}),
                              [k]: e.target.checked,
                            },
                          }))
                        }
                      />
                      <span>{lbl}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600">
                Cancel
              </button>
              <button type="submit" disabled={busyId === "__add"} className="rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1]">
                {busyId === "__add" ? "Saving..." : "Save Worker"}
              </button>
            </div>
          </form>
        </div>
      )}

      {breakModalWorker && (
        <WorkerBreakPolicyModal
          worker={breakModalWorker}
          onClose={() => setBreakModalWorker(null)}
          onSave={onSaveWorker}
        />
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
          canEdit={canEdit}
          user={user}
          onClose={() => setHistoryWorker(null)}
        />
      )}

      {queueWorker && (
        <WorkerActiveQueueModal
          worker={queueWorker}
          assignedBags={activeBagsByWorker.get(queueWorker.id)?.assigned || []}
          roleQueueBags={activeBagsByWorker.get(queueWorker.id)?.roleQueue || []}
          onInspectBag={(bag) => {
            setQueueWorker(null);
            onInspectBag?.(bag);
          }}
          onClose={() => setQueueWorker(null)}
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

      {pinResetTarget && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }} onClick={() => busyId !== pinResetTarget.worker.id && setPinResetTarget(null)}>
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Reset 4-Digit Worker PIN"
            onSubmit={async (e) => {
              e.preventDefault();
              const cleanPin = String(pinResetTarget.nextPin || "").trim();
              if (!/^\d{4}$/.test(cleanPin)) {
                notify.warn("Passcode must be exactly 4 digits.", {
                  code: "ANDES-FS-400",
                  title: "Invalid 4-digit passcode",
                });
                return;
              }
              const w = pinResetTarget.worker;
              setBusyId(w.id);
              try {
                await onSaveWorker({
                  ...w,
                  pin_code: cleanPin,
                  pin_updated_at: new Date().toISOString(),
                  session_revoked_at: Date.now(),
                  session_revoke_reason: "pin_reset",
                });
                setPinResetTarget(null);
              } finally {
                setBusyId("");
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  {pinResetTarget.worker.pin_code ? "Reset 4-Digit Worker PIN" : "Set 4-Digit Worker PIN"}
                </h3>
                <p className="text-xs text-slate-500">
                  {pinResetTarget.worker.name} ({pinResetTarget.worker.internal_email || pinResetTarget.worker.id})
                </p>
              </div>
              <button type="button" onClick={() => setPinResetTarget(null)} className="text-slate-400 hover:text-slate-700"><FiX size={16} /></button>
            </div>

            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-1">
              <div className="font-extrabold">
                Warning: Any active Store App session for {pinResetTarget.worker.name} will be logged out immediately.
              </div>
              <p className="text-[11px] leading-relaxed text-amber-900">
                {pinResetTarget.isCheckedIn
                  ? "This worker is currently checked in. Their active shift and checked-in hours stay safe, and they will need to sign back in using this new 4-digit PIN."
                  : "Their old PIN stops working right away and no automatic SMS is sent, so share the new PIN with them directly."}
              </p>
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500">New 4-Digit Passcode</label>
              <div className="mt-1 flex items-center gap-2">
                <input
                  value={pinResetTarget.nextPin}
                  onChange={(e) => setPinResetTarget((p) => p ? { ...p, nextPin: e.target.value.replace(/\D/g, "").slice(0, 4) } : null)}
                  maxLength={4}
                  required
                  autoFocus
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-lg font-black tracking-[0.35em]"
                />
                <button
                  type="button"
                  onClick={() => setPinResetTarget((p) => p ? { ...p, nextPin: randomPin() } : null)}
                  className="shrink-0 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                >
                  Random
                </button>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setPinResetTarget(null)} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600">
                Cancel
              </button>
              <button type="submit" disabled={busyId === pinResetTarget.worker.id} className="rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1]">
                {busyId === pinResetTarget.worker.id ? "Resetting..." : "Confirm & Reset PIN"}
              </button>
            </div>
          </form>
        </div>
      )}

      {roleChangeConfirm && (
        <div className="fixed inset-0 z-[85] flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }} onClick={() => busyId !== roleChangeConfirm.worker.id && setRoleChangeConfirm(null)}>
          <div role="dialog" aria-modal="true" aria-label="Change Role While Checked In" onClick={(e) => e.stopPropagation()} className="w-full max-w-md rounded-2xl border p-5 space-y-3.5" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">Change Role While Checked In?</h3>
                <p className="text-xs text-slate-500">
                  {roleChangeConfirm.worker.name} &rarr; <strong>{roleChangeConfirm.nextLabel}</strong>
                </p>
              </div>
              <button type="button" onClick={() => setRoleChangeConfirm(null)} className="text-slate-400 hover:text-slate-700"><FiX size={16} /></button>
            </div>
            <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3 text-xs text-indigo-950 space-y-1">
              <div className="font-extrabold">Worker will be signed out of the Store App immediately.</div>
              <p className="text-[11px] leading-relaxed text-indigo-900">
                Because {roleChangeConfirm.worker.name} has an active shift today, changing their role signs them out so the new queue and role permissions load cleanly. Their check-in stays intact and they can sign straight back in with their 4-digit PIN.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setRoleChangeConfirm(null)} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600">
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === roleChangeConfirm.worker.id}
                onClick={async () => {
                  const { worker: w, nextRole, nextLabel, roles } = roleChangeConfirm;
                  setBusyId(w.id);
                  try {
                    await onSaveWorker({
                      ...w,
                      role: nextLabel,
                      store_role: nextRole,
                      roles,
                      role_updated_at: new Date().toISOString(),
                      session_revoked_at: Date.now(),
                      session_revoke_reason: "role_changed",
                    });
                    setRoleChangeConfirm(null);
                  } finally {
                    setBusyId("");
                  }
                }}
                className="rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1]"
              >
                {busyId === roleChangeConfirm.worker.id ? "Updating..." : "Update Role & Sign Out"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AdditionalShiftsEditor({
  primaryRole,
  primaryStart,
  primaryEnd,
  primaryBreakSummary,
  blocks,
  onChange,
}) {
  const safeBlocks = Array.isArray(blocks) ? blocks : [];
  const overviewStart = primaryStart || "09:00";
  const overviewEnd = safeBlocks.length > 0 ? (safeBlocks[safeBlocks.length - 1].end || primaryEnd || "19:00") : (primaryEnd || "19:00");
  const primaryLabel = STORE_ROLES.find((r) => r.id === primaryRole)?.label.split(" (")[0] || primaryRole;

  const addShift = () => {
    const prevEnd = safeBlocks.length > 0 ? (safeBlocks[safeBlocks.length - 1].end || "18:00") : (primaryEnd || "18:00");
    onChange([
      ...safeBlocks,
      {
        id: `block_${Date.now().toString(36)}`,
        role: primaryRole === "pickup_delivery" ? "b2b_delivery" : "pickup_delivery",
        label: primaryRole === "pickup_delivery" ? "B2B Delivery" : "Pickup & Delivery",
        start: prevEnd,
        end: "22:00",
        breakMins: 0,
      },
    ]);
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-extrabold text-slate-800">Additional Shifts (Shift 2, Shift 3...)</div>
          <p className="text-[11px] text-slate-500">
            Add back-to-back shifts with different roles (e.g. Pickup &amp; Delivery or B2B Delivery after floor duty).
          </p>
        </div>
        <button
          type="button"
          onClick={addShift}
          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1390f1] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#0d7ad1]"
        >
          <FiPlus size={12} /> Add Shift
        </button>
      </div>

      {/* Live Overview Preview */}
      <div className="rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-2 text-[11px] text-indigo-950 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-1 font-extrabold">
          <span>Overview Preview: {formatHhmm12(overviewStart)} – {formatHhmm12(overviewEnd)}</span>
          <span className="rounded-full bg-indigo-700 px-2 py-0.5 text-[9.5px] font-black text-white">
            {safeBlocks.length + 1} {safeBlocks.length + 1 === 1 ? "Shift" : "Shifts"}
          </span>
        </div>
        <div className="flex flex-wrap gap-1 text-[10.5px]">
          <span className="rounded bg-white px-1.5 py-0.5 font-bold border border-indigo-200">
            Shift 1: {primaryLabel} ({formatHhmm12(primaryStart)}–{formatHhmm12(primaryEnd)} · {primaryBreakSummary})
          </span>
          {safeBlocks.map((b, i) => {
            const rl = STORE_ROLES.find((r) => r.id === b.role)?.label.split(" (")[0] || b.label || b.role;
            const bm = Math.max(0, Number(b.breakMins) || 0);
            return (
              <span key={b.id || i} className="rounded bg-white px-1.5 py-0.5 font-bold border border-indigo-200">
                Shift {i + 2}: {rl} ({formatHhmm12(b.start)}–{formatHhmm12(b.end)} · {bm === 0 ? "No break" : `${bm}m break`})
              </span>
            );
          })}
        </div>
      </div>

      {safeBlocks.length === 0 ? (
        <p className="text-[11px] italic text-slate-400">Single shift day. Click "+ Add Shift" to add a second role block.</p>
      ) : (
        <div className="space-y-2">
          {safeBlocks.map((b, i) => {
            const bm = Math.max(0, Number(b.breakMins) || 0);
            const noBrk = bm === 0;
            return (
              <div key={b.id || i} className="rounded-xl border border-slate-200 bg-white p-2.5 text-[11px] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-md bg-indigo-700 px-2 py-0.5 text-[10px] font-black uppercase text-white">
                    Shift {i + 2}
                  </span>
                  <button
                    type="button"
                    onClick={() => onChange(safeBlocks.filter((_, idx) => idx !== i))}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10.5px] font-bold text-red-600 hover:bg-red-50"
                  >
                    <FiTrash2 size={12} /> Remove
                  </button>
                </div>
                <div className="grid grid-cols-12 items-end gap-2">
                  <div className="col-span-12 sm:col-span-5">
                    <label className="block text-[9.5px] font-bold uppercase text-slate-400">Role</label>
                    <select
                      value={b.role}
                      onChange={(e) => {
                        const nr = e.target.value;
                        const nl = STORE_ROLES.find((r) => r.id === nr)?.label.split(" (")[0] || nr;
                        onChange(safeBlocks.map((x, idx) => (idx === i ? { ...x, role: nr, label: nl } : x)));
                      }}
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-bold"
                    >
                      {STORE_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                    </select>
                  </div>
                  <div className="col-span-6 sm:col-span-3">
                    <label className="block text-[9.5px] font-bold uppercase text-slate-400">Start</label>
                    <input
                      type="time"
                      value={b.start}
                      onChange={(e) => onChange(safeBlocks.map((x, idx) => (idx === i ? { ...x, start: e.target.value } : x)))}
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-bold"
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-4">
                    <label className="block text-[9.5px] font-bold uppercase text-slate-400">End</label>
                    <input
                      type="time"
                      value={b.end}
                      onChange={(e) => onChange(safeBlocks.map((x, idx) => (idx === i ? { ...x, end: e.target.value } : x)))}
                      className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1.5 font-bold"
                    />
                  </div>
                  <div className="col-span-12 flex flex-wrap items-center gap-3 pt-0.5">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-bold text-slate-700">
                      <input
                        type="checkbox"
                        checked={noBrk}
                        onChange={(e) =>
                          onChange(
                            safeBlocks.map((x, idx) =>
                              idx === i ? { ...x, breakMins: e.target.checked ? 0 : 30 } : x
                            )
                          )
                        }
                      />
                      No break
                    </label>
                    {!noBrk && (
                      <div className="inline-flex items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase text-slate-400">Break mins</span>
                        <input
                          type="number"
                          min={5}
                          max={180}
                          value={b.breakMins}
                          onChange={(e) =>
                            onChange(
                              safeBlocks.map((x, idx) =>
                                idx === i ? { ...x, breakMins: Math.max(0, Number(e.target.value) || 0) } : x
                              )
                            )
                          }
                          className="w-20 rounded-lg border border-slate-200 px-2 py-1 font-bold"
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EditWorkerModal({ worker, onClose, onSave }) {
  const initialPrimaryRole = worker.store_role && STORE_ROLES.some((r) => r.id === worker.store_role)
    ? worker.store_role
    : inferStoreRole(worker.role);
  const [name, setName] = useState(worker.name || "");
  const [storeRole, setStoreRole] = useState(initialPrimaryRole);
  const [roles, setRoles] = useState(() => normalizeRolesArray(initialPrimaryRole, worker.roles));
  const [phone, setPhone] = useState(worker.phone || "");
  const [linkedStaffEmail, setLinkedStaffEmail] = useState(worker.linked_staff_email || "");
  const [pinCode, setPinCode] = useState(worker.pin_code || "");
  const [shiftStart, setShiftStart] = useState(worker.shift_start || "09:00");
  const [shiftEnd, setShiftEnd] = useState(worker.shift_end || "19:00");
  const [breakPolicy, setBreakPolicy] = useState(() => extractBreakPolicyFromWorker(worker));
  const [salary, setSalary] = useState(worker.currentMonthlySalary ?? 0);
  const [status, setStatus] = useState(String(worker.status || "active").toLowerCase());
  const [floorPermissions, setFloorPermissions] = useState(() => ({
    ...DEFAULT_WORKER_PERMISSIONS,
    ...(worker.floor_permissions || {}),
  }));
  const [blocks, setBlocks] = useState(() =>
    Array.isArray(worker.shift_blocks)
      ? worker.shift_blocks
          .filter((b) => !(inferStoreRole(b?.role) === initialPrimaryRole && String(b?.start || "") === (worker.shift_start || "09:00") && String(b?.end || "") === (worker.shift_end || "19:00")))
          .map((b, i) => ({
            id: b.id || `block_${i + 1}`,
            role: STORE_ROLES.some((r) => r.id === b.role) ? b.role : inferStoreRole(b.role),
            label: b.label || "",
            start: b.start || "18:00",
            end: b.end || "22:00",
            breakMins: b.breakMins !== undefined && b.breakMins !== null ? Math.max(0, Number(b.breakMins) || 0) : 0,
          }))
      : []
  );
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  const pinChanged = pinCode.trim() !== (worker.pin_code || "").trim();
  const normalizedInitialRoles = useMemo(() => normalizeRolesArray(initialPrimaryRole, worker.roles), [initialPrimaryRole, worker.roles]);
  const rolesChanged = storeRole !== initialPrimaryRole || JSON.stringify([...roles].sort()) !== JSON.stringify([...normalizedInitialRoles].sort());
  const blocksSignature = JSON.stringify(blocks.map((b) => ({ r: b.role, s: b.start, e: b.end, bm: Number(b.breakMins) || 0 })));
  const initialBlocksSignature = JSON.stringify(
    (Array.isArray(worker.shift_blocks) ? worker.shift_blocks : [])
      .filter((b) => !(inferStoreRole(b?.role) === initialPrimaryRole && String(b?.start || "") === (worker.shift_start || "09:00") && String(b?.end || "") === (worker.shift_end || "19:00")))
      .map((b) => ({
        r: STORE_ROLES.some((r) => r.id === b.role) ? b.role : inferStoreRole(b.role),
        s: b.start || "18:00",
        e: b.end || "22:00",
        bm: b.breakMins !== undefined && b.breakMins !== null ? Math.max(0, Number(b.breakMins) || 0) : 0,
      }))
  );
  const scheduleRolesChanged = rolesChanged || blocksSignature !== initialBlocksSignature;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) return setErr("Name is required.");
    if (pinCode && !/^\d{4}$/.test(pinCode.trim())) return setErr("PIN must be exactly 4 digits.");
    setSaving(true);
    setErr("");
    try {
      const roleLabel = STORE_ROLES.find((r) => r.id === storeRole)?.label.split(" (")[0] || storeRole;
      const cleanBlocks = blocks
        .filter((b) => !(b.role === storeRole && b.start === shiftStart && b.end === shiftEnd))
        .map((b, idx) => {
          const normRole = STORE_ROLES.some((r) => r.id === b.role) ? b.role : inferStoreRole(b.role);
          return {
            id: b.id || `block_${idx + 1}`,
            role: normRole,
            label: STORE_ROLES.find((r) => r.id === normRole)?.label.split(" (")[0] || b.label || normRole,
            start: b.start || "18:00",
            end: b.end || "22:00",
            breakMins: Math.max(0, Number(b.breakMins) || 0),
          };
        });
      const finalRoles = normalizeRolesArray(storeRole, [...roles, ...cleanBlocks.map((b) => b.role)]);
      const fullShiftEnd = cleanBlocks.length > 0 ? cleanBlocks[cleanBlocks.length - 1].end : shiftEnd;
      const patch = {
        ...worker,
        name: name.trim(),
        role: roleLabel,
        store_role: storeRole,
        roles: finalRoles,
        phone: phone.trim(),
        linked_staff_email: linkedStaffEmail.trim().toLowerCase(),
        pin_code: pinCode.trim(),
        pin_updated_at: pinChanged ? new Date().toISOString() : worker.pin_updated_at || null,
        role_updated_at: scheduleRolesChanged ? new Date().toISOString() : worker.role_updated_at || null,
        shift_start: shiftStart,
        shift_end: shiftEnd,
        full_shift_start: shiftStart,
        full_shift_end: fullShiftEnd,
        ...normalizeBreakPolicyPayload(breakPolicy),
        currentMonthlySalary: Number(salary) || 0,
        status,
        shift_blocks: cleanBlocks,
        floor_permissions: floorPermissions,
      };
      delete patch._isLiveCheckedIn;
      if (pinChanged || scheduleRolesChanged) {
        patch.session_revoked_at = Date.now();
        patch.session_revoke_reason = pinChanged ? "pin_reset" : "role_changed";
      }
      await onSave(patch);
    } catch (e2) {
      setErr(e2?.message || "Failed to save worker changes.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }} onClick={() => !saving && onClose()}>
      <form role="dialog" aria-modal="true" aria-label="Edit Worker Profile" onSubmit={handleSubmit} className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border p-5 space-y-4 console-scroll" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }} onClick={(e) => e.stopPropagation()}>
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
            <select
              value={storeRole}
              onChange={(e) => {
                const next = e.target.value;
                setRoles((prev) => normalizeRolesArray(next, prev.filter((r) => r !== storeRole)));
                setStoreRole(next);
              }}
              className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-bold"
            >
              {STORE_ROLES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">4-Digit PIN</label>
            <input value={pinCode} maxLength={4} onChange={(e) => setPinCode(e.target.value.replace(/\D/g, "").slice(0, 4))} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono font-black tracking-widest" />
          </div>
          <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="mb-1.5 text-[10px] font-bold uppercase text-slate-500">Multi-Role Floor Access (Optional — combine any roles)</div>
            <div className="flex flex-wrap gap-1.5">
              {STORE_ROLES.map((r) => {
                const isPrimary = r.id === storeRole;
                const checked = isPrimary || roles.includes(r.id);
                return (
                  <label key={r.id} className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[10.5px] font-bold ${checked ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-slate-200 bg-white text-slate-600"}`}>
                    <input
                      type="checkbox"
                      disabled={isPrimary}
                      checked={checked}
                      onChange={() =>
                        setRoles((prev) => {
                          const s = new Set(prev);
                          if (s.has(r.id)) s.delete(r.id);
                          else s.add(r.id);
                          s.add(storeRole);
                          return Array.from(s);
                        })
                      }
                    />
                    {r.label.split(" (")[0]}
                  </label>
                );
              })}
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Account Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-2.5 py-2 font-bold">
              <option value="active">Active (Can Check In)</option>
              <option value="inactive">Inactive (Locked Out)</option>
            </select>
          </div>
          <div className="col-span-2 rounded-xl border border-indigo-200 bg-indigo-50/40 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <div className="text-[10px] font-extrabold uppercase text-indigo-900">Shift 1 (Primary Shift)</div>
              <span className="text-[10px] font-bold text-indigo-700">{formatHhmm12(shiftStart)} – {formatHhmm12(shiftEnd)}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">Shift 1 Start</label>
                <input type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-bold" />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-500">Shift 1 End</label>
                <input type="time" value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-bold" />
              </div>
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Monthly Salary (₹)</label>
            <input type="number" value={salary} onChange={(e) => setSalary(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-bold" />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500">Phone</label>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit mobile" className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2" />
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] font-bold uppercase text-slate-500">Linked Staff Account Email (Optional)</label>
            <input
              value={linkedStaffEmail}
              onChange={(e) => setLinkedStaffEmail(e.target.value)}
              placeholder="e.g. shubham@andes.co.in"
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
            />
          </div>
          <div className="col-span-2">
            <BreakPolicyEditorFields value={breakPolicy} onChange={setBreakPolicy} />
          </div>
          <div className="col-span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="mb-1.5 text-[10px] font-bold uppercase text-slate-500">Floor App Permissions</div>
            <div className="grid grid-cols-2 gap-1.5 text-[11px] font-semibold text-slate-700">
              {[
                ["canOverrideRackSlot", "Override full rack slot"],
                ["canViewLegacyBacklog", "View legacy backlog tab"],
                ["canEditPieceCount", "Edit garment piece count"],
                ["canSelfCheckIn", "Allow self check-in / break"],
              ].map(([k, lbl]) => (
                <label key={k} className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(floorPermissions[k])}
                    onChange={(e) => setFloorPermissions((fp) => ({ ...fp, [k]: e.target.checked }))}
                  />
                  <span>{lbl}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Multi-Shift / Additional Shift Blocks */}
        <AdditionalShiftsEditor
          primaryRole={storeRole}
          primaryStart={shiftStart}
          primaryEnd={shiftEnd}
          primaryBreakSummary={formatBreakPolicySummary(normalizeBreakPolicyPayload(breakPolicy))}
          blocks={blocks}
          onChange={(nextBlocks) => {
            setBlocks(nextBlocks);
            setRoles((prev) => normalizeRolesArray(storeRole, [...prev, ...nextBlocks.map((b) => b.role)]));
          }}
        />

        {(pinChanged || scheduleRolesChanged) && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
            <strong>Live Session Notice:</strong>{" "}
            {pinChanged
              ? "Saving this new PIN will immediately sign out any active Store App session for this worker. Their current shift stays saved so they can sign back in with the new PIN."
              : "Saving role or schedule changes will immediately sign out their Store App session so the updated permissions take effect right away (their checked-in shift stays intact)."}
          </div>
        )}

        {err && <p className="rounded-lg bg-red-50 p-2 text-xs font-semibold text-red-700">{err}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button type="button" disabled={saving} onClick={onClose} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600">Cancel</button>
          <button type="submit" disabled={saving} className="rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1]">
            {saving ? "Saving..." : "Save Profile"}
          </button>
        </div>
      </form>
    </div>
  );
}

function liveWorkedForHistoryRow(s) {
  const recorded = Number(s?.worked_minutes) || 0;
  if (!s || s.check_out_at || !s.check_in_at || s.status === "checked_out" || s.status === "reopened") {
    return recorded;
  }
  const cin = tsToDate(s.check_in_at);
  if (!cin) return recorded;
  const elapsed = Math.max(0, Math.round((Date.now() - cin.getTime()) / 60000));
  let curBreak = 0;
  if (s.break_start_at && !s.break_end_at) {
    const bs = tsToDate(s.break_start_at);
    if (bs) curBreak = Math.max(0, Math.round((Date.now() - bs.getTime()) / 60000));
  }
  return recorded + Math.max(0, elapsed - curBreak);
}

function msToDatetimeLocalIst(ms) {
  if (!ms) return "";
  return new Date(ms + 5.5 * 3600 * 1000).toISOString().slice(0, 16);
}

function datetimeLocalIstToDate(str) {
  if (!str) return null;
  const ms = Date.parse(`${str}:00.000+05:30`);
  return Number.isNaN(ms) ? null : new Date(ms);
}

function WorkerActiveQueueModal({ worker, assignedBags = [], roleQueueBags = [], onInspectBag, onClose }) {
  const renderBagRow = (b, badge) => {
    const lm = laneMeta(b.service_lane);
    const sm = stageMeta(b.bag_stage);
    return (
      <button
        key={b.id}
        type="button"
        onClick={() => onInspectBag?.(b)}
        className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white p-3 text-left transition hover:border-emerald-400 hover:bg-emerald-50/40"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-mono text-xs font-black text-slate-900">{bagDisplayCode(b)}</span>
            {b.slot_id && (
              <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-black text-[var(--accent-ink)]">
                {b.slot_id}
              </span>
            )}
            <span className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white" style={{ backgroundColor: lm.color }}>
              {lm.label}
            </span>
            <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
              {sm.label}
            </span>
            <span className={`rounded px-1.5 py-0.5 text-[9.5px] font-black uppercase ${badge === "Assigned" ? "bg-blue-100 text-blue-800" : "bg-amber-100 text-amber-800"}`}>
              {badge}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            <strong>{b.current_customer_name || "Customer"}</strong>
            {b.current_order_id ? ` · Order #${b.order_global_number || b.current_order_id}` : ""}
            {b.cloth_count != null ? ` · ${b.cloth_count} pcs` : ""}
          </div>
        </div>
        <span className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10.5px] font-bold text-emerald-800">
          Open Bag
        </span>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-[82] flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Worker Active Queue" className="max-h-[90vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border p-5 console-scroll" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-base font-extrabold text-slate-900">
              {worker.name} · Active Assigned &amp; Queue Bags
            </h3>
            <p className="text-xs text-slate-500">
              {worker.role || worker.store_role || "Floor"} · Click any bag to open &amp; edit in Manual Bag/Order Modal.
            </p>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <FiX size={18} />
          </button>
        </div>

        <div className="space-y-3">
          <div>
            <h4 className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider text-blue-800">
              Directly Assigned to {worker.name} ({assignedBags.length})
            </h4>
            {assignedBags.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
                No bags explicitly assigned to this worker right now.
              </p>
            ) : (
              <div className="space-y-2">{assignedBags.map((b) => renderBagRow(b, "Assigned"))}</div>
            )}
          </div>

          <div>
            <h4 className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider text-amber-800">
              Role-Eligible Queue Waiting ({roleQueueBags.length})
            </h4>
            {roleQueueBags.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
                No additional queued bags matching this worker&apos;s role.
              </p>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
                {roleQueueBags.map((b) => renderBagRow(b, "Queue"))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function WorkerHistoryModal({ worker, canEdit = false, user = null, onClose }) {
  const [loading, setLoading] = useState(true);
  const [shifts, setShifts] = useState([]);
  const [logs, setLogs] = useState([]);
  const [expandedDate, setExpandedDate] = useState("");
  const [editingShift, setEditingShift] = useState(null);
  const [shiftForm, setShiftForm] = useState({ checkInLocal: "", checkOutLocal: "", breakMins: 0, note: "" });
  const [savingShift, setSavingShift] = useState(false);
  const [shiftErr, setShiftErr] = useState("");

  const startEditShift = (s) => {
    const ciMs = tsToMs(s.first_check_in_at || s.check_in_at);
    const coMs = tsToMs(s.check_out_at);
    setShiftErr("");
    setEditingShift(s);
    setShiftForm({
      checkInLocal: msToDatetimeLocalIst(ciMs),
      checkOutLocal: msToDatetimeLocalIst(coMs),
      breakMins: Number(s.break_minutes || 0),
      note: s.admin_note || s.note || "",
    });
  };

  const handleSaveWorkerShift = async (e) => {
    e.preventDefault();
    if (!editingShift || savingShift) return;
    setShiftErr("");
    const ciDate = datetimeLocalIstToDate(shiftForm.checkInLocal);
    const coDate = datetimeLocalIstToDate(shiftForm.checkOutLocal);
    if (!ciDate) {
      setShiftErr("Please enter a valid Check-In date/time.");
      return;
    }
    if (coDate && coDate.getTime() < ciDate.getTime()) {
      setShiftErr("Check-Out must be after Check-In.");
      return;
    }
    setSavingShift(true);
    try {
      const breakMins = Math.max(0, Math.round(Number(shiftForm.breakMins) || 0));
      const workedMins = coDate
        ? Math.max(0, Math.round((coDate.getTime() - ciDate.getTime()) / 60000) - breakMins)
        : Number(editingShift.worked_minutes || 0);
      const nextStatus = coDate ? "checked_out" : "working";
      const actor = user?.email || user?.name || "admin";
      const patch = {
        first_check_in_at: ciDate,
        check_in_at: ciDate,
        check_out_at: coDate || null,
        break_minutes: breakMins,
        worked_minutes: workedMins,
        status: nextStatus,
        note: shiftForm.note.trim(),
        edited_by: actor,
        edited_at: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, "worker_shifts", editingShift.id), patch);
      await addDoc(collection(db, "worker_activity_logs"), {
        workerId: worker.id,
        workerName: worker.name,
        storeRole: worker.store_role || worker.role || "",
        date: editingShift.date || todayIstStr(),
        action: "shift_edited_admin",
        timestamp: serverTimestamp(),
        timestampMs: Date.now(),
        actor,
        note: `Admin edited shift (${fmtTime(ciDate)} - ${coDate ? fmtTime(coDate) : "Active"})${shiftForm.note.trim() ? ` · ${shiftForm.note.trim()}` : ""}`,
      }).catch(() => {});
      setShifts((prev) =>
        prev.map((row) =>
          row.id === editingShift.id
            ? { ...row, ...patch, edited_at: new Date().toISOString() }
            : row
        )
      );
      setEditingShift(null);
    } catch (err) {
      setShiftErr(err?.message || "Failed to update shift timestamps.");
    } finally {
      setSavingShift(false);
    }
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      try {
        const fetchShifts = async () => {
          try {
            return await getDocs(query(collection(db, "worker_shifts"), where("workerId", "==", worker.id), orderBy("date", "desc"), limit(120)));
          } catch {
            return await getDocs(query(collection(db, "worker_shifts"), where("workerId", "==", worker.id), limit(120)));
          }
        };
        const fetchLogs = async () => {
          try {
            return await getDocs(query(collection(db, "worker_activity_logs"), where("workerId", "==", worker.id), orderBy("timestampMs", "desc"), limit(80)));
          } catch {
            return await getDocs(query(collection(db, "worker_activity_logs"), where("workerId", "==", worker.id), limit(120)));
          }
        };
        const [sSnap, lSnap] = await Promise.all([fetchShifts(), fetchLogs()]);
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
    const totalWorked = shifts.reduce((acc, s) => acc + liveWorkedForHistoryRow(s), 0);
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
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }} onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Worker Work Hours History" className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border p-5 space-y-4 console-scroll" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }} onClick={(e) => e.stopPropagation()}>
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
                        <th className="px-3 py-2">GPS</th>
                        {canEdit && <th className="px-3 py-2 text-right">Edit</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {shifts.slice(0, 60).map((s) => {
                        const rowWorked = liveWorkedForHistoryRow(s);
                        const isLive = !s.check_out_at && Boolean(s.check_in_at) && s.status !== "checked_out" && s.status !== "checked_out_stale" && s.status !== "reopened";
                        const pings = Array.isArray(s.location_pings) ? s.location_pings.filter((p) => p?.lat != null && p?.lng != null) : [];
                        const isExp = expandedDate === s.date;
                        return (
                        <tr key={s.id} className="align-top">
                          <td className="px-3 py-2 font-mono font-bold text-slate-800">{s.date}</td>
                          <td className="px-3 py-2">{fmtTime(s.first_check_in_at || s.check_in_at)}</td>
                          <td className={`px-3 py-2 ${s.break_overdue ? "font-bold text-red-600" : ""}`}>{fmtDuration(s.break_minutes || 0)}</td>
                          <td className="px-3 py-2">{isLive ? <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">Active</span> : s.status === "checked_out_stale" ? <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">Auto-closed</span> : fmtTime(s.check_out_at)}</td>
                          <td className="px-3 py-2 font-extrabold text-emerald-800">{fmtDuration(rowWorked)}{isLive ? " (live)" : ""}</td>
                          <td className="px-3 py-2 text-[11px] text-slate-600">
                            {s.bags_processed || 0} bags · {s.storeRole || worker.store_role || "floor"}
                            {s.signed_out_warning && <span className="ml-1 rounded bg-rose-100 px-1.5 py-0.5 text-[9px] font-bold text-rose-700">Sign-out warn</span>}
                            {isExp && pings.length > 0 && (
                              <div className="mt-2 space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-2">
                                {pings.map((p, idx) => (
                                  <div key={idx} className="flex items-center justify-between gap-2 text-[10px]">
                                    <span className="font-mono text-slate-600">
                                      {fmtTime(p.tsMs || p.capturedAtMs)} · {p.kind || "ping"} (±{Math.round(Number(p.acc ?? p.accuracy ?? 0))}m)
                                    </span>
                                    <a href={`https://www.google.com/maps?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer" className="font-bold text-emerald-700 hover:underline">
                                      Map
                                    </a>
                                  </div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="px-3 py-2">
                            {pings.length > 0 ? (
                              <button
                                type="button"
                                onClick={() => setExpandedDate(isExp ? "" : s.date)}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 hover:bg-emerald-100"
                              >
                                <FiMapPin size={9} /> {pings.length} {isExp ? "Hide" : "Trail"}
                              </button>
                            ) : (
                              <span className="text-[10px] text-slate-400">0</span>
                            )}
                          </td>
                          {canEdit && (
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => startEditShift(s)}
                                className="rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-bold text-indigo-800 hover:bg-indigo-100"
                              >
                                Edit
                              </button>
                            </td>
                          )}
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {editingShift && (
              <form
                onSubmit={handleSaveWorkerShift}
                className="space-y-3 rounded-xl border-2 border-indigo-200 bg-indigo-50/60 p-3.5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-extrabold text-indigo-950">
                    Edit Shift Timestamps · <span className="font-mono">{editingShift.date}</span>
                  </h4>
                  <button
                    type="button"
                    onClick={() => setEditingShift(null)}
                    className="text-slate-500 hover:text-slate-800"
                  >
                    <FiX size={14} />
                  </button>
                </div>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[10px] font-bold uppercase text-slate-600">Check-In (IST)</label>
                    <input
                      type="datetime-local"
                      required
                      value={shiftForm.checkInLocal}
                      onChange={(e) => setShiftForm((p) => ({ ...p, checkInLocal: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] font-bold"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-bold uppercase text-slate-600">Check-Out (IST)</label>
                    <input
                      type="datetime-local"
                      value={shiftForm.checkOutLocal}
                      onChange={(e) => setShiftForm((p) => ({ ...p, checkOutLocal: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] font-bold"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-bold uppercase text-slate-600">Break (mins)</label>
                    <input
                      type="number"
                      min={0}
                      max={600}
                      value={shiftForm.breakMins}
                      onChange={(e) => setShiftForm((p) => ({ ...p, breakMins: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-[11px] font-bold"
                    />
                  </div>
                </div>
                <input
                  type="text"
                  value={shiftForm.note}
                  onChange={(e) => setShiftForm((p) => ({ ...p, note: e.target.value }))}
                  placeholder="Optional admin reason / note"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                />
                {shiftErr && <p className="rounded bg-rose-50 px-2.5 py-1.5 font-bold text-rose-700">{shiftErr}</p>}
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingShift(null)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-bold text-slate-600"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingShift}
                    className="rounded-lg bg-indigo-700 px-3.5 py-1.5 font-extrabold text-white disabled:opacity-50"
                  >
                    {savingShift ? "Saving..." : "Save Shift Times"}
                  </button>
                </div>
              </form>
            )}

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
