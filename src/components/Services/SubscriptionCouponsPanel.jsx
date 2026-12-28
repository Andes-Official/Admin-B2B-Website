import { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot, serverTimestamp, writeBatch } from "firebase/firestore";
import { FiAlertTriangle, FiX } from "react-icons/fi";
import { auth, db } from "../../firebase";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { StatusPill } from "../ui";

// First-purchase coupon codes for regular customers. A code gives one regular
// plan a lower price on the customer's first subscription only; renewals are
// at the plan's own price. The server checks the code (the app can't read this
// collection), so a code only works for the plan it is set on.

const MIN_PRICE = 49;
const fmt = (n) => `₹${Number(n).toLocaleString("en-IN")}`;
const CODE_RE = /^[A-Z0-9]{4,30}$/;

export default function SubscriptionCouponsPanel({ isViewer, plans }) {
  const { notify } = useConsoleNotice();
  const [coupons, setCoupons] = useState(null);
  const [form, setForm] = useState({ code: "", planId: "", price: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pendingMove, setPendingMove] = useState(null);

  useEffect(() => onSnapshot(
    collection(db, "subscription_coupons"),
    (snap) => setCoupons(snap.docs.map((d) => ({ code: d.id, ...d.data() })).sort((a, b) => a.code.localeCompare(b.code))),
    (e) => {
      setCoupons([]);
      setError(e.message);
      notify.error(e, { title: "Could not load coupons", action: "load_subscription_coupons" });
    },
  ), [notify]);

  const planById = useMemo(() => Object.fromEntries((plans || []).map((p) => [p.id, p])), [plans]);
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const audit = (code, action, before, after) => ({
    kind: "subscription_coupon", target: `subscription_coupons/${code}`, action, before, after,
    by: auth.currentUser?.email || null, byUid: auth.currentUser?.uid || null, at: serverTimestamp(),
  });

  const commitSave = async ({ code, plan, price, existing }) => {
    setBusy(true);
    setError("");
    try {
      const data = { planId: plan.id, price, active: true, label: plan.label || "", updatedAt: serverTimestamp() };
      const batch = writeBatch(db);
      if (existing) batch.update(doc(db, "subscription_coupons", code), data);
      else batch.set(doc(db, "subscription_coupons", code), { ...data, createdAt: serverTimestamp() });
      batch.set(doc(collection(db, "admin_settings_audit")), audit(code, existing ? "update" : "create", existing || null, { planId: plan.id, price, active: true }));
      await batch.commit();
      setForm({ code: "", planId: "", price: "" });
      setPendingMove(null);
      notify.success(existing ? "Coupon updated" : "Coupon saved", {
        message: `${code} now sets ${plan.label || plan.id} to ${fmt(price)} on first purchase.`,
      });
    } catch (e) {
      const msg = e?.code === "permission-denied"
        ? "Couldn't save: your account isn't an admin, or a value is out of range."
        : e?.message || "Couldn't save.";
      setError(msg);
      notify.error(e, {
        code: e?.code === "permission-denied" ? "ANDES-SUB-403" : "ANDES-FS-500",
        title: "Could not save coupon",
        action: "save_subscription_coupon",
      });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    const code = form.code.trim().toUpperCase();
    const price = Number(form.price);
    const plan = planById[form.planId];
    if (!CODE_RE.test(code)) {
      const msg = "The code is 4 to 30 letters or numbers, no spaces.";
      setError(msg);
      notify.warn("Invalid coupon code", { code: "ANDES-SUB-422", message: msg });
      return;
    }
    if (!plan) {
      const msg = "Pick the plan this code is for.";
      setError(msg);
      notify.warn("Select a plan", { code: "ANDES-SUB-422", message: msg });
      return;
    }
    if (!(price >= MIN_PRICE)) {
      const msg = `The price must be at least ${fmt(MIN_PRICE)}.`;
      setError(msg);
      notify.warn("Price too low", { code: "ANDES-SUB-422", message: msg });
      return;
    }
    if (!(price < Number(plan.price))) {
      const msg = `The coupon price must be lower than the plan's price (${fmt(plan.price)}).`;
      setError(msg);
      notify.warn("Invalid discount price", { code: "ANDES-SUB-422", message: msg });
      return;
    }
    const existing = coupons?.find((c) => c.code === code);
    if (existing && existing.planId !== plan.id) {
      setPendingMove({ code, plan, price, existing });
      return;
    }
    await commitSave({ code, plan, price, existing });
  };

  const toggle = async (c) => {
    setBusy(true);
    setError("");
    const nextActive = !(c.active === true);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, "subscription_coupons", c.code), { active: nextActive, updatedAt: serverTimestamp() });
      batch.set(doc(collection(db, "admin_settings_audit")), audit(c.code, c.active ? "turn_off" : "turn_on", { active: c.active === true }, { active: nextActive }));
      await batch.commit();
      notify.success(nextActive ? "Coupon turned on" : "Coupon turned off", {
        message: `${c.code} is now ${nextActive ? "active" : "inactive"}.`,
      });
    } catch (e) {
      const msg = e?.message || "Couldn't update the coupon.";
      setError(msg);
      notify.error(e, {
        code: e?.code === "permission-denied" ? "ANDES-SUB-403" : "ANDES-FS-500",
        title: "Could not update coupon",
        action: "toggle_subscription_coupon",
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="console-bento p-5">
      <h2 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
        First-purchase coupons
      </h2>
      <p className="mt-1 text-[12px] text-[var(--text-muted)]">
        A regular customer enters the code at checkout and pays the coupon price for that plan on their first subscription only.
        Renewals are at the plan&apos;s price. Add the plan&apos;s coupon price below (for example Basic ₹449 → ₹349).
      </p>

      {!isViewer && (
        <div className="mt-4 grid gap-2 sm:grid-cols-4">
          <input
            className="console-input font-mono uppercase"
            placeholder="Code (e.g. HAPPYFAMILY349)"
            value={form.code}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
            maxLength={30}
          />
          <select className="console-input" value={form.planId} onChange={set("planId")}>
            <option value="">Plan…</option>
            {(plans || []).map((p) => (
              <option key={p.id} value={p.id}>{p.label || p.id} ({fmt(p.price)})</option>
            ))}
          </select>
          <input
            className="console-input tabular"
            type="number"
            min="0"
            placeholder="Price on first purchase (₹)"
            value={form.price}
            onChange={set("price")}
          />
          <button
            type="button"
            onClick={save}
            disabled={busy}
            className="console-btn-primary"
          >
            {busy ? "Saving…" : "Save coupon"}
          </button>
        </div>
      )}

      {error && (
        <p
          className="mt-3 rounded-xl border px-3 py-2 text-[12px] font-semibold"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          {error}
        </p>
      )}

      <div className="console-table-wrap mt-4 rounded-xl border border-[var(--border-hairline)]">
        <table className="console-table text-[12px]">
          <thead>
            <tr>
              <th>Code</th>
              <th>Plan</th>
              <th>Regular price</th>
              <th>First purchase</th>
              <th>Status</th>
              <th className="text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {coupons === null && (
              <tr><td colSpan={6} className="py-4 text-[var(--text-muted)]">Loading…</td></tr>
            )}
            {coupons && coupons.length === 0 && (
              <tr><td colSpan={6} className="py-4 text-[var(--text-muted)]">No coupons yet.</td></tr>
            )}
            {(coupons || []).map((c) => {
              const plan = planById[c.planId];
              return (
                <tr key={c.code}>
                  <td className="font-mono font-bold tracking-wider text-[var(--text-primary)]">{c.code}</td>
                  <td className="text-[var(--text-secondary)]">{plan?.label || c.label || c.planId}</td>
                  <td className="tabular text-[var(--text-muted)]">{plan ? fmt(plan.price) : "—"}</td>
                  <td className="tabular font-bold" style={{ color: "var(--sem-emerald-fg)" }}>{fmt(c.price)}</td>
                  <td>
                    <StatusPill tone={c.active ? "emerald" : "slate"} label={c.active ? "On" : "Off"} size="xs" />
                  </td>
                  <td className="text-right">
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => toggle(c)}
                        disabled={busy}
                        className="text-[12px] font-semibold text-[#1390f1] hover:underline disabled:opacity-50"
                      >
                        {c.active ? "Turn off" : "Turn on"}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {pendingMove && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !busy && setPendingMove(null)}
        >
          <div
            className="console-bento w-full max-w-md overflow-hidden p-0 shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-start justify-between gap-3 border-b px-5 py-4"
              style={{
                backgroundColor: "var(--sem-amber-bg)",
                borderColor: "var(--sem-amber-bd)",
              }}
            >
              <div className="flex items-start gap-2.5">
                <span
                  className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <FiAlertTriangle size={15} />
                </span>
                <div>
                  <h3 className="font-display text-[14.5px] font-semibold text-[var(--text-primary)]">
                    Move coupon to another plan?
                  </h3>
                  <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                    <span className="font-mono font-bold text-[var(--text-primary)]">{pendingMove.code}</span> is currently assigned elsewhere.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingMove(null)}
                aria-label="Close"
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <FiX size={16} />
              </button>
            </div>
            <div className="space-y-4 p-5 text-[12.5px] text-[var(--text-secondary)]">
              <p>
                Moving <span className="font-mono font-bold text-[var(--text-primary)]">{pendingMove.code}</span> from{" "}
                <b className="text-[var(--text-primary)]">
                  {planById[pendingMove.existing?.planId]?.label || pendingMove.existing?.label || pendingMove.existing?.planId}
                </b>{" "}
                to <b className="text-[var(--text-primary)]">{pendingMove.plan.label || pendingMove.plan.id}</b> will set its first-purchase price to{" "}
                <b className="tabular" style={{ color: "var(--sem-emerald-fg)" }}>{fmt(pendingMove.price)}</b>.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setPendingMove(null)}
                  className="console-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => commitSave(pendingMove)}
                  className="console-btn-primary"
                >
                  {busy ? "Moving…" : "Move & save coupon"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
