import { useCallback, useEffect, useState } from "react";
import { httpsCallable } from "firebase/functions";
import { FiCopy, FiPlus, FiRefreshCw } from "react-icons/fi";
import { functions } from "../../firebase";
import { ADMIN_CACHE_KEYS, getOrFetchCached, invalidateCache } from "../../utils/adminDataCache";
import { StatusPill } from "../ui";

// Society-stall codes. A customer enters one at signup, which opens the
// subscription plans page. Each code works for 24 hours after it is made, then
// a new one has to be generated. The customer is recorded against the society.

const callFn = (name, data) => httpsCallable(functions, name)(data).then((r) => r.data);

const when = (ms) =>
  ms ? new Date(ms).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) : "—";

function timeLeft(ms, now) {
  const left = ms - now;
  if (left <= 0) return "Expired";
  const h = Math.floor(left / 3600000);
  const m = Math.floor((left % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

export default function StallCodesPanel({ isViewer }) {
  const [society, setSociety] = useState("");
  const [codes, setCodes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fresh, setFresh] = useState(null);
  const [copied, setCopied] = useState("");
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async (force = false) => {
    try {
      const list = await getOrFetchCached(
        ADMIN_CACHE_KEYS.STALL_CODES,
        async () => {
          const r = await callFn("listStallCodes", {});
          return r.codes || [];
        },
        { ttlMs: 3 * 60 * 1000, force }
      );
      setCodes(list);
    } catch (e) {
      setCodes([]);
      setError(e?.message || "Couldn't load the codes.");
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  const generate = async () => {
    if (society.trim().length < 2) return setError("Enter the society name.");
    setBusy(true); setError("");
    try {
      const r = await callFn("createStallCode", { society: society.trim() });
      setFresh(r); setSociety("");
      invalidateCache(ADMIN_CACHE_KEYS.STALL_CODES);
      await load(true);
    } catch (e) { setError(e?.message || "Couldn't generate the code."); }
    finally { setBusy(false); }
  };

  const deactivate = async (code) => {
    if (!window.confirm(`Switch off code ${code} now?`)) return;
    setBusy(true); setError("");
    try {
      await callFn("deactivateStallCode", { code });
      invalidateCache(ADMIN_CACHE_KEYS.STALL_CODES);
      await load(true);
    }
    catch (e) { setError(e?.message || "Couldn't switch the code off."); }
    finally { setBusy(false); }
  };

  const copy = async (code) => {
    try { await navigator.clipboard.writeText(code); setCopied(code); setTimeout(() => setCopied(""), 1500); }
    catch { /* clipboard blocked: the code is on screen */ }
  };

  return (
    <section className="console-card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
            Society stall codes
          </h2>
          <p className="mt-1 text-[12px] text-[var(--text-muted)]">
            A customer enters the code at signup and lands on the subscription plans. Each code works for 24 hours,
            then generate a new one. Plans cost the same as everywhere else.
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          aria-label="Refresh"
          className="console-btn-secondary h-8 w-8 shrink-0 p-0"
        >
          <FiRefreshCw size={14} />
        </button>
      </div>

      {!isViewer && (
        <div className="mt-4 flex flex-col gap-2 sm:flex-row">
          <input
            value={society}
            onChange={(e) => setSociety(e.target.value)}
            maxLength={80}
            placeholder="Society name (e.g. Greens Society)"
            className="console-input flex-1"
          />
          <button
            type="button"
            onClick={generate}
            disabled={busy}
            className="console-btn-primary shrink-0"
          >
            <FiPlus size={14} /> Generate code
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

      {fresh && (
        <div
          className="mt-4 rounded-xl border p-4 text-center"
          style={{
            backgroundColor: "var(--sem-emerald-bg)",
            borderColor: "var(--sem-emerald-bd)",
            color: "var(--sem-emerald-fg)",
          }}
        >
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] opacity-85">
            New code for {fresh.society}
          </p>
          <p className="mt-1 font-mono text-[28px] font-bold tracking-[0.28em] text-[var(--text-primary)]">
            {fresh.code}
          </p>
          <p className="mt-1 text-[11.5px] opacity-85">Valid until {when(fresh.expiresAtMs)}</p>
          <button
            type="button"
            onClick={() => copy(fresh.code)}
            className="console-btn-secondary mt-2.5 px-3 py-1 text-[11.5px]"
          >
            <FiCopy size={12} /> {copied === fresh.code ? "Copied" : "Copy"}
          </button>
        </div>
      )}

      <div className="console-table-wrap mt-4 rounded-xl border border-[var(--border-hairline)]">
        <table className="console-table">
          <thead>
            <tr>
              <th>Code</th>
              <th>Society</th>
              <th>Made</th>
              <th>Status</th>
              <th className="text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {codes === null && (
              <tr>
                <td colSpan={5} className="py-4 text-[var(--text-muted)]">Loading…</td>
              </tr>
            )}
            {codes && codes.length === 0 && (
              <tr>
                <td colSpan={5} className="py-4 text-[var(--text-muted)]">No codes yet.</td>
              </tr>
            )}
            {(codes || []).map((c) => {
              const live = c.active && c.expiresAtMs > now;
              return (
                <tr key={c.code}>
                  <td className="font-mono font-bold tracking-[0.14em] text-[var(--text-primary)]">{c.code}</td>
                  <td className="text-[var(--text-secondary)]">{c.society}</td>
                  <td className="tabular whitespace-nowrap text-[var(--text-muted)]">{when(c.createdAtMs)}</td>
                  <td>
                    <StatusPill
                      tone={live ? "emerald" : "slate"}
                      label={!c.active ? "Switched off" : live ? timeLeft(c.expiresAtMs, now) : "Expired"}
                      size="xs"
                    />
                  </td>
                  <td className="whitespace-nowrap text-right">
                    {live && (
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => copy(c.code)}
                          className="text-[12px] font-semibold text-[var(--accent)] hover:underline"
                        >
                          {copied === c.code ? "Copied" : "Copy"}
                        </button>
                        {!isViewer && (
                          <button
                            type="button"
                            onClick={() => deactivate(c.code)}
                            disabled={busy}
                            className="text-[12px] font-semibold hover:underline disabled:opacity-50"
                            style={{ color: "var(--sem-rose-fg)" }}
                          >
                            Switch off
                          </button>
                        )}
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
