import { useState } from "react";
import { FiClock, FiCoffee, FiX } from "react-icons/fi";
import {
  BREAK_POLICY_MODES,
  computeWindowSpanMins,
  formatBreakPolicySummary,
  normalizeBreakPolicyPayload,
} from "../../utils/orderBagDetails";

const PRESETS = [
  {
    id: "no_break",
    label: "No breaks (0m)",
    patch: {
      break_policy_mode: "no_break",
      break_duration_mins: 0,
      break_window_allowance_mins: 0,
      break_window_start: "",
      break_window_end: "",
      break_grace_mins: 0,
      break_max_splits: 0,
      break_enforce_window: false,
    },
  },
  {
    id: "60_anytime",
    label: "60m anytime",
    patch: {
      break_policy_mode: "anytime",
      break_duration_mins: 60,
      break_window_allowance_mins: 60,
      break_window_start: "",
      break_window_end: "",
      break_grace_mins: 0,
      break_max_splits: 1,
      break_enforce_window: false,
    },
  },
  {
    id: "60_in_75_window",
    label: "60m inside 13:00–14:15 (75m window)",
    patch: {
      break_policy_mode: "window_capped",
      break_duration_mins: 60,
      break_window_allowance_mins: 60,
      break_window_start: "13:00",
      break_window_end: "14:15",
      break_grace_mins: 5,
      break_max_splits: 1,
      break_enforce_window: false,
    },
  },
  {
    id: "75_with_60_window",
    label: "75m budget · 60m in 13:00–14:15",
    patch: {
      break_policy_mode: "window_capped",
      break_duration_mins: 75,
      break_window_allowance_mins: 60,
      break_window_start: "13:00",
      break_window_end: "14:15",
      break_grace_mins: 5,
      break_max_splits: 2,
      break_enforce_window: false,
    },
  },
  {
    id: "split_lunch_tea",
    label: "60m Split (2 breaks)",
    patch: {
      break_policy_mode: "split_flexible",
      break_duration_mins: 60,
      break_window_allowance_mins: 45,
      break_window_start: "13:00",
      break_window_end: "14:00",
      break_grace_mins: 5,
      break_max_splits: 2,
      break_enforce_window: false,
    },
  },
  {
    id: "30_anytime",
    label: "30m anytime",
    patch: {
      break_policy_mode: "anytime",
      break_duration_mins: 30,
      break_window_allowance_mins: 30,
      break_window_start: "",
      break_window_end: "",
      break_grace_mins: 0,
      break_max_splits: 1,
      break_enforce_window: false,
    },
  },
];

export function extractBreakPolicyFromWorker(w = {}) {
  const hasExplicitTotal = w.break_duration_mins !== undefined && w.break_duration_mins !== null && w.break_duration_mins !== "";
  const hasExplicitAllow = w.break_allowance_mins !== undefined && w.break_allowance_mins !== null && w.break_allowance_mins !== "";
  const base = hasExplicitTotal ? Number(w.break_duration_mins) : hasExplicitAllow ? Number(w.break_allowance_mins) : 60;
  const safeBase = Number.isFinite(base) ? Math.max(0, base) : 60;
  const isNoBreak = w.break_policy_mode === "no_break" || ((hasExplicitTotal || hasExplicitAllow) && safeBase === 0);
  if (isNoBreak) {
    return {
      break_duration_mins: 0,
      break_policy_mode: "no_break",
      break_window_start: "",
      break_window_end: "",
      break_window_allowance_mins: 0,
      break_grace_mins: 0,
      break_max_splits: 0,
      break_enforce_window: false,
    };
  }
  const hasWinAllow = w.break_window_allowance_mins !== undefined && w.break_window_allowance_mins !== null && w.break_window_allowance_mins !== "";
  return {
    break_duration_mins: safeBase,
    break_policy_mode: w.break_policy_mode || "anytime",
    break_window_start: w.break_window_start || "",
    break_window_end: w.break_window_end || "",
    break_window_allowance_mins: hasWinAllow ? Math.max(0, Number(w.break_window_allowance_mins) || 0) : safeBase,
    break_grace_mins: Number(w.break_grace_mins ?? 0),
    break_max_splits: Number(w.break_max_splits ?? (w.break_policy_mode === "split_flexible" ? 2 : 1)),
    break_enforce_window: Boolean(w.break_enforce_window),
  };
}

export function BreakPolicyEditorFields({ value, onChange }) {
  const v = value || extractBreakPolicyFromWorker();
  const winSpan = computeWindowSpanMins(v.break_window_start, v.break_window_end);
  const mode = v.break_policy_mode || "anytime";
  const isNoBreak = mode === "no_break" || (v.break_duration_mins !== "" && v.break_duration_mins != null && Number(v.break_duration_mins) <= 0);
  const showWindowControls =
    !isNoBreak &&
    (mode === "window_capped" ||
      mode === "fixed_window" ||
      mode === "split_flexible" ||
      Boolean(v.break_window_start || v.break_window_end));

  const set = (patch) => onChange({ ...v, ...patch });

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-extrabold text-slate-800">
          <FiCoffee size={13} className="text-amber-600" /> Break Time &amp; Period Policy
        </div>
        <div className="flex flex-wrap gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => set(p.patch)}
              className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold ${
                p.id === "no_break" && isNoBreak
                  ? "border-slate-800 bg-slate-800 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:border-emerald-400 hover:bg-emerald-50"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className={isNoBreak ? "col-span-2" : "col-span-2 sm:col-span-1"}>
          <label className="block text-[10px] font-bold uppercase text-slate-500">Policy Mode</label>
          <select
            value={isNoBreak ? "no_break" : mode}
            onChange={(e) => {
              const nextMode = e.target.value;
              if (nextMode === "no_break") {
                set({
                  break_policy_mode: "no_break",
                  break_duration_mins: 0,
                  break_window_allowance_mins: 0,
                  break_window_start: "",
                  break_window_end: "",
                  break_grace_mins: 0,
                  break_max_splits: 0,
                  break_enforce_window: false,
                });
                return;
              }
              const patch = {
                break_policy_mode: nextMode,
                ...(isNoBreak ? { break_duration_mins: 60, break_window_allowance_mins: 60, break_max_splits: 1 } : {}),
              };
              if ((nextMode === "window_capped" || nextMode === "fixed_window") && !v.break_window_start) {
                patch.break_window_start = "13:00";
                patch.break_window_end = "14:15";
              }
              if (nextMode === "split_flexible" && Number(v.break_max_splits || 1) < 2) {
                patch.break_max_splits = 2;
              }
              set(patch);
            }}
            className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800"
          >
            {BREAK_POLICY_MODES.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
        </div>

        {isNoBreak ? (
          <div className="col-span-2 rounded-xl border border-slate-300 bg-slate-100 px-3 py-2 text-[11px] font-bold text-slate-800">
            No breaks allowed — Break buttons are hidden in the Store App for this worker.
          </div>
        ) : (
          <>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500">Total Break Budget (mins)</label>
              <input
                type="number"
                min={0}
                max={240}
                value={v.break_duration_mins}
                onChange={(e) => {
                  const next = e.target.value;
                  set({
                    break_duration_mins: next,
                    ...(mode === "anytime" ? { break_window_allowance_mins: next } : {}),
                    ...(next !== "" && Number(next) <= 0 ? { break_policy_mode: "no_break" } : {}),
                  });
                }}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800"
              />
            </div>

            {showWindowControls ? (
              <>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500">Window Start (IST)</label>
                  <input
                    type="time"
                    value={v.break_window_start || ""}
                    onChange={(e) => set({ break_window_start: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500">
                    Window End (IST){winSpan > 0 ? ` · ${winSpan}m span` : ""}
                  </label>
                  <input
                    type="time"
                    value={v.break_window_end || ""}
                    onChange={(e) => set({ break_window_end: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500">Allowed Inside Window (mins)</label>
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={v.break_window_allowance_mins}
                    onChange={(e) => set({ break_window_allowance_mins: e.target.value })}
                    className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800"
                  />
                </div>
              </>
            ) : (
              <div className="col-span-2">
                <button
                  type="button"
                  onClick={() =>
                    set({
                      break_policy_mode: "window_capped",
                      break_window_start: "13:00",
                      break_window_end: "14:15",
                    })
                  }
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline"
                >
                  <FiClock size={11} /> + Restrict or allow partial break inside a specific time window
                </button>
              </div>
            )}

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500">Grace Buffer (mins)</label>
              <input
                type="number"
                min={0}
                max={60}
                value={v.break_grace_mins}
                onChange={(e) => set({ break_grace_mins: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-800"
              />
            </div>

            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500">Max Break Splits / Shift</label>
              <select
                value={v.break_max_splits}
                onChange={(e) => set({ break_max_splits: Number(e.target.value) })}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800"
              >
                <option value={1}>1 break per shift</option>
                <option value={2}>Up to 2 splits (e.g. lunch + tea)</option>
                <option value={3}>Up to 3 splits</option>
              </select>
            </div>

            {showWindowControls && (
              <div className="flex items-end pb-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-bold text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(v.break_enforce_window)}
                    onChange={(e) => set({ break_enforce_window: e.target.checked })}
                  />
                  Strict Store App block outside window
                </label>
              </div>
            )}
          </>
        )}
      </div>

      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-950">
        Rule Preview: {formatBreakPolicySummary(normalizeBreakPolicyPayload(v))}
      </div>
    </div>
  );
}

export default function WorkerBreakPolicyModal({ worker, onClose, onSave }) {
  const [policy, setPolicy] = useState(() => extractBreakPolicyFromWorker(worker));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  if (!worker) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErr("");
    try {
      const normalized = normalizeBreakPolicyPayload(policy);
      const patch = {
        id: worker.id,
        name: worker.name,
        ...normalized,
        _policyOnly: true,
      };
      await onSave(patch);
      onClose?.();
    } catch (e2) {
      setErr(e2?.message || "Failed to save break policy.");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }} onClick={() => !saving && onClose?.()}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={`Edit Break Policy for ${worker.name}`}
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-2xl border p-5 space-y-4"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}
      >
        <div className="flex items-center justify-between border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
          <div>
            <h3 className="font-display text-[14.5px] font-semibold" style={{ color: "var(--text-primary)" }}>Edit Break Time &amp; Policy · {worker.name}</h3>
            <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
              Changes sync immediately to the Store App and Live Activity Board.
            </p>
          </div>
          <button type="button" onClick={onClose} style={{ color: "var(--text-muted)" }}>
            <FiX size={18} />
          </button>
        </div>

        <BreakPolicyEditorFields value={policy} onChange={setPolicy} />

        {err && <p className="rounded-lg border p-2 text-xs font-semibold" style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}>{err}</p>}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" disabled={saving} onClick={onClose} className="console-btn-secondary px-3.5 py-2 text-xs">
            Cancel
          </button>
          <button type="submit" disabled={saving} className="console-btn-primary px-4 py-2 text-xs">
            {saving ? "Saving..." : "Save Break Policy"}
          </button>
        </div>
      </form>
    </div>
  );
}
