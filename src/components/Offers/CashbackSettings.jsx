import { useEffect, useState } from "react";
import { collection, doc, Timestamp, writeBatch } from "firebase/firestore";
import { FiSave } from "react-icons/fi";
import { auth, db } from "../../firebase";
import { useStoreConfig } from "../../hooks/useStoreConfig";

// Same limits as firestore.rules and the rider cashback function: one typo
// must not pay out real money.
export const CASHBACK_MAX_PERCENT = 20;
export const CASHBACK_MAX_CAP = 500;

// store_settings/config.cashback = { enabled, percent, minOrder, cap }.
// Read by the rider cloud function when an order is delivered (the credit) and
// by the customer app (the banner). Missing or invalid values mean the original
// 5% / no minimum / ₹100 cap, so nothing changes until this is saved.

const DEFAULTS = { enabled: true, percent: 5, minOrder: 0, cap: 100 };

const fromDoc = (raw) => ({
  enabled: raw?.enabled !== false,
  percent: typeof raw?.percent === "number" ? raw.percent : DEFAULTS.percent,
  minOrder: typeof raw?.minOrder === "number" ? raw.minOrder : DEFAULTS.minOrder,
  cap: typeof raw?.cap === "number" ? raw.cap : DEFAULTS.cap,
});

export default function CashbackSettings({ isViewer, showToast }) {
  const [form, setForm] = useState(null);
  const [saved, setSaved] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const { config: storeCfg, loaded: storeCfgLoaded, error: storeCfgErr } = useStoreConfig();

  useEffect(() => {
    if (!storeCfgLoaded) return;
    if (storeCfgErr) {
      setError(storeCfgErr.message);
      return;
    }
    const v = fromDoc(storeCfg?.cashback);
    setSaved(v);
    setForm((cur) => cur ?? v);
  }, [storeCfg, storeCfgLoaded, storeCfgErr]);

  if (!form) {
    return error ? (
      <p
        className="rounded-xl border px-3 py-2 text-[12.5px] font-semibold"
        style={{
          backgroundColor: "var(--sem-rose-bg)",
          borderColor: "var(--sem-rose-bd)",
          color: "var(--sem-rose-fg)",
        }}
      >
        {error}
      </p>
    ) : null;
  }

  const set = (k, v) => setForm((p) => ({ ...p, [k]: v }));
  const pct = Number(form.percent);
  const min = Number(form.minOrder);
  const cap = Number(form.cap);
  const dirty = Boolean(
    saved &&
      (Boolean(form.enabled) !== Boolean(saved.enabled) ||
        pct !== Number(saved.percent) ||
        min !== Number(saved.minOrder) ||
        cap !== Number(saved.cap))
  );
  const example = (amount) => (!form.enabled || amount < min ? 0 : Math.min(cap, Math.floor((amount * pct) / 100)));

  const save = async () => {
    setError("");
    if (![pct, min, cap].every((n) => Number.isFinite(n) && n >= 0)) return setError("Enter numbers of 0 or more.");
    if (pct > CASHBACK_MAX_PERCENT) return setError(`Cashback can't be more than ${CASHBACK_MAX_PERCENT}%.`);
    if (cap > CASHBACK_MAX_CAP) return setError(`The most per order can't be more than ₹${CASHBACK_MAX_CAP}.`);
    if (form.enabled && cap === 0) return setError("A ₹0 limit gives no cashback. Switch cashback off instead.");
    const after = { enabled: Boolean(form.enabled), percent: pct, minOrder: min, cap };
    if (!window.confirm(`Save cashback: ${after.enabled ? `${pct}% up to ₹${cap} on orders from ₹${min}` : "OFF"}? Deliveries use it straight away.`)) return;
    setSaving(true);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, "store_settings", "config"), { cashback: after, updatedAt: Timestamp.now() }, { merge: true });
      batch.set(doc(collection(db, "admin_settings_audit")), {
        kind: "cashback", target: "store_settings/config", before: saved, after,
        by: auth.currentUser?.email || null, byUid: auth.currentUser?.uid || null, at: Timestamp.now(),
      });
      await batch.commit();
      showToast("success", "Cashback rules saved. New deliveries use them straight away.");
    } catch (e) {
      setError(e.message);
    }
    setSaving(false);
  };

  return (
    <div className="console-card space-y-4 p-5">
      <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
        <div>
          <h4 className="font-display text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
            Wallet Cashback on delivered orders
          </h4>
          <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
            Credited to the customer&apos;s wallet once, when the order is delivered. Hostel, subscription, rewash and ₹0 orders never earn it.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={Boolean(form.enabled)}
          aria-label={form.enabled ? "Disable wallet cashback" : "Enable wallet cashback"}
          disabled={isViewer}
          onClick={() => set("enabled", !form.enabled)}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
            form.enabled ? "bg-[var(--accent)]" : "bg-[var(--border-strong)]"
          }`}
        >
          <span
            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform ${
              form.enabled ? "translate-x-5" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 text-[12px] sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
            Cashback (%)
          </label>
          <input
            type="number"
            min="0"
            max={CASHBACK_MAX_PERCENT}
            disabled={isViewer}
            value={form.percent}
            onChange={(e) => set("percent", e.target.value)}
            className="console-input tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
            Minimum order (₹)
          </label>
          <input
            type="number"
            min="0"
            disabled={isViewer}
            value={form.minOrder}
            onChange={(e) => set("minOrder", e.target.value)}
            className="console-input tabular"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
            Most per order (₹)
          </label>
          <input
            type="number"
            min="0"
            max={CASHBACK_MAX_CAP}
            disabled={isViewer}
            value={form.cap}
            onChange={(e) => set("cap", e.target.value)}
            className="console-input tabular"
          />
        </div>
      </div>

      <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3.5 py-2.5 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
        <span className="tabular">
          With these rules: a <strong className="text-[var(--text-primary)]">₹90</strong> order earns <strong className="text-[var(--text-primary)]">₹{example(90)}</strong>,{" "}
          <strong className="text-[var(--text-primary)]">₹200</strong> earns <strong className="text-[var(--text-primary)]">₹{example(200)}</strong>,{" "}
          <strong className="text-[var(--text-primary)]">₹5,000</strong> earns <strong className="text-[var(--text-primary)]">₹{example(5000)}</strong>.
        </span>{" "}
        The minimum is on the order&apos;s final bill; amounts are rounded down to whole rupees.
        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
          Deliveries use these rules right away. The cart banner in the customer app follows them after the next app update.
        </p>
      </div>

      {error && (
        <p
          className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          {error}
        </p>
      )}

      {!isViewer && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={save}
            disabled={saving || !dirty}
            className="console-btn-primary"
          >
            <FiSave size={14} /> {saving ? "Saving..." : "Save Cashback Rules"}
          </button>
        </div>
      )}
    </div>
  );
}
