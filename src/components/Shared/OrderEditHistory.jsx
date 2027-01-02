import { useEffect, useMemo, useState } from "react";
import { collection, doc, limit, onSnapshot, query, where } from "firebase/firestore";
import { FiChevronDown, FiChevronUp, FiClock } from "react-icons/fi";
import { db } from "../../firebase";

const PORTAL_LABELS = {
  admin_portal: "Admin Portal",
  b2b: "Admin Portal",
  manager_dashboard: "Manager Web",
  manager_site: "Manager Web",
  manager: "Manager Web",
  store_app: "Store App",
  rider_app: "Rider App",
  user_app: "User App",
  website: "Website",
  breakdown_sync: "System",
  billing_fix: "System",
  system: "System",
  server: "System",
};

function parseMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (typeof val === "object" && Number.isFinite(val.seconds)) return val.seconds * 1000;
  const parsed = Date.parse(String(val));
  return Number.isNaN(parsed) ? 0 : parsed;
}

function fmtVal(v) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (typeof v === "object") {
    try {
      const s = JSON.stringify(v);
      return s.length > 72 ? `${s.slice(0, 69)}…` : s;
    } catch {
      return String(v);
    }
  }
  const s = String(v).trim();
  return s.length > 72 ? `${s.slice(0, 69)}…` : s;
}

function fmtWhen(ms) {
  if (!ms) return "—";
  try {
    return new Date(ms).toLocaleString("en-IN", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return "—";
  }
}

export default function OrderEditHistory({ orderId, defaultOpen = false }) {
  const [open, setOpen] = useState(defaultOpen);
  const [editLogs, setEditLogs] = useState([]);
  const [verHistory, setVerHistory] = useState([]);

  useEffect(() => {
    const oid = String(orderId || "").trim();
    if (!oid) {
      setEditLogs([]);
      setVerHistory([]);
      return undefined;
    }
    const u1 = onSnapshot(
      query(collection(db, "order_edit_logs"), where("orderId", "==", oid), limit(50)),
      (snap) => setEditLogs(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => {}
    );
    const u2 = onSnapshot(
      doc(db, "managerVerifications", oid),
      (snap) => setVerHistory(Array.isArray(snap.data()?.history) ? snap.data().history : []),
      () => {}
    );
    return () => {
      u1();
      u2();
    };
  }, [orderId]);

  const entries = useMemo(() => {
    const seenEditIds = new Set();
    const out = [];
    for (const d of editLogs) {
      const eid = String(d.editId || d.id || "").trim();
      if (eid) seenEditIds.add(eid);
      out.push({
        id: `log_${d.id}`,
        atMs: parseMs(d.atMs || d.at),
        action: String(d.action || "order_edited").replace(/_/g, " "),
        by: String(d.byName || d.by || "system"),
        byEmail: String(d.by || ""),
        portal: PORTAL_LABELS[String(d.via || "").toLowerCase()] || String(d.via || "System"),
        reason: String(d.reason || "").trim(),
        changes: Array.isArray(d.changes) ? d.changes : [],
      });
    }
    verHistory.forEach((h, i) => {
      if (!h || typeof h !== "object") return;
      const eid = String(h.editId || "").trim();
      if (eid && seenEditIds.has(eid)) return;
      out.push({
        id: `ver_${i}`,
        atMs: parseMs(h.at),
        action: String(h.action || "update").replace(/_/g, " "),
        by: String(h.by || "unknown"),
        byEmail: String(h.by || ""),
        portal: PORTAL_LABELS[String(h.portal || "").toLowerCase()] || (h.portal ? String(h.portal) : ""),
        reason: String(h.reason || "").trim(),
        changes: Array.isArray(h.changes) ? h.changes : [],
      });
    });
    return out.sort((a, b) => b.atMs - a.atMs);
  }, [editLogs, verHistory]);

  return (
    <div
      className="rounded-xl border overflow-hidden"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left transition-colors hover:bg-[var(--bg-surface-2)]"
      >
        <span
          className="inline-flex items-center gap-2 text-[12px] font-black uppercase tracking-wider"
          style={{ color: "var(--text-secondary)" }}
        >
          <FiClock size={13} /> Order Edit History ({entries.length})
        </span>
        {open ? (
          <FiChevronUp size={15} style={{ color: "var(--text-muted)" }} />
        ) : (
          <FiChevronDown size={15} style={{ color: "var(--text-muted)" }} />
        )}
      </button>
      {open && (
        <div
          className="border-t p-3 space-y-2"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          {entries.length === 0 ? (
            <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              No edits recorded yet.
            </p>
          ) : (
            entries.map((e) => (
              <div
                key={e.id}
                className="rounded-lg border p-2.5 text-[11.5px] space-y-1"
                style={{
                  backgroundColor: "var(--bg-surface-2)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold capitalize" style={{ color: "var(--text-primary)" }}>
                    {e.action}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {e.portal && (
                      <span
                        className="rounded border px-1.5 py-0.5 text-[9.5px] font-bold"
                        style={{
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--accent-border)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        {e.portal}
                      </span>
                    )}
                    <span className="font-mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                      {fmtWhen(e.atMs)}
                    </span>
                  </div>
                </div>
                <p className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                  {e.byEmail || e.by}
                </p>
                {e.reason && (
                  <p className="text-[11px] font-medium" style={{ color: "var(--text-secondary)" }}>
                    {e.reason}
                  </p>
                )}
                {e.changes.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {e.changes.map((c, idx) => (
                      <span
                        key={idx}
                        className="rounded border px-1.5 py-0.5 text-[10px] font-semibold"
                        style={{
                          backgroundColor: "var(--bg-surface)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {c.label || c.field}: {fmtVal(c.from)} → {fmtVal(c.to)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
