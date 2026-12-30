import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, doc, limit, onSnapshot, orderBy, query, serverTimestamp, updateDoc } from "firebase/firestore";
import { ExternalLink, Phone, Search } from "lucide-react";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import SectionErrorBoundary from "../components/Shared/SectionErrorBoundary";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import { ConsoleSkeleton, SlidingTabs, StatusPill } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useStore } from "../context/StoreContext";
import { useUrlState } from "../hooks/useUrlState";
import { db } from "../firebase";
import { logStaffActivity, formatOrderRef } from "../utils/staffActivityLog";
import { formatFriendlyPlanName } from "../utils/planLabels";

const TYPES = {
  complaint: "Complaint",
  enquiry: "Enquiry",
  support_request: "Support",
  refund_request: "Refund",
  cancel_request: "Cancel order",
  reschedule_request: "Reschedule",
};

const normalizeBotType = (raw) => {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "support") return "support_request";
  return s;
};

const formatBotTypeLabel = (raw) => {
  const norm = normalizeBotType(raw);
  if (TYPES[norm]) return TYPES[norm];
  if (!norm) return "Request";
  return norm.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
};

const hasValidOrderRef = (raw) => {
  const s = String(raw || "").trim().replace(/^#/, "").toLowerCase();
  return Boolean(s && s !== "0" && s !== "null" && s !== "none" && s !== "undefined");
};

const TYPE_PILLS = [
  { id: "all", label: "All Types" },
  ...Object.entries(TYPES).map(([id, label]) => ({ id, label })),
];

export function sanitizeBotError(raw) {
  if (!raw) return "";
  const text = typeof raw === "string" ? raw : String(raw?.message || raw?.error || "");
  if (!text.trim()) return "";

  const lower = text.toLowerCase();
  if (lower.includes("permission-denied") || lower.includes("missing or insufficient permissions")) {
    return "You do not have permission to perform this action.";
  }
  if (lower.includes("verifytoken") || lower.includes("invalid token") || lower.includes("unauthorized") || lower.includes("http 401") || lower.includes("http 403")) {
    return "Could not reach the bot webhook — please verify integration authentication in settings.";
  }
  if (lower.includes("http 400") || lower.includes("bad request")) {
    return "The bot request payload could not be processed. Please review the details and retry.";
  }
  if (lower.includes("http 5") || lower.includes("timeout") || lower.includes("network")) {
    return "Temporary connection issue with the bot service. Please try again in a moment.";
  }

  let cleaned = text
    // Strip stack trace lines
    .split(/\r?\n/)[0]
    .replace(/\bat\s+[\w.$<>]+\s*\([^)]*\)/g, "")
    // Strip Firestore full paths
    .replace(/projects\/[a-z0-9_-]+\/databases\/[^/\s]+\/documents\/[^\s)'"]+/gi, "record")
    .replace(/\b(bot_requests|users|orders|wallets|store_settings)\/[a-zA-Z0-9_-]{8,}/g, "record")
    // Strip raw verifyToken / HTTP codes / Firebase prefixes
    .replace(/verifytoken[^\s,.;:]*/gi, "authentication")
    .replace(/\bHTTP\s*[45]\d\d\b[:\s-]*/gi, "")
    .replace(/\bFirebaseError:\s*/gi, "")
    .replace(/\s*\([a-z0-9-]+\/[a-z0-9-]+\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned || cleaned.length < 4) {
    return "Something went wrong while processing this bot request.";
  }
  cleaned = cleaned.replace(/\b(soc_[a-z0-9_]+)\b/gi, (m) => formatFriendlyPlanName(m));
  return cleaned.length > 180 ? `${cleaned.slice(0, 177).trim()}…` : cleaned;
}

const getMillis = (ts) => {
  if (!ts) return 0;
  if (typeof ts === "number") return ts;
  if (typeof ts.toMillis === "function") return ts.toMillis();
  if (typeof ts.toDate === "function") return ts.toDate().getTime();
  if (typeof ts === "object" && Number.isFinite(ts.seconds)) return ts.seconds * 1000;
  return Date.parse(ts) || 0;
};

export function dedupeBotRequests(rows = [], windowMs = 10 * 60 * 1000) {
  const sorted = [...rows].sort((a, b) => getMillis(b.createdAt) - getMillis(a.createdAt));
  const kept = [];
  const seenBuckets = new Map();

  for (const r of sorted) {
    const key = [
      String(r.type || "").trim().toLowerCase(),
      String(r.orderId || "").trim().toLowerCase(),
      String(r.phone || "").replace(/\D/g, ""),
      String(r.message || "").trim().toLowerCase().replace(/\s+/g, " "),
    ].join("|");
    const ts = getMillis(r.createdAt);
    const list = seenBuckets.get(key) || [];
    const match = list.find((item) => {
      if (!ts || !item._ts) return false;
      return Math.abs(item._ts - ts) <= windowMs;
    });
    if (match) {
      match.duplicateCount = (match.duplicateCount || 1) + 1;
      match.duplicateIds = [...(match.duplicateIds || [match.id]), r.id];
    } else {
      const entry = { ...r, _ts: ts, duplicateCount: 1, duplicateIds: [r.id] };
      list.push(entry);
      seenBuckets.set(key, list);
      kept.push(entry);
    }
  }
  return kept;
}

const fmt = (ts) => {
  const ms = getMillis(ts);
  return ms
    ? new Date(ms).toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "—";
};

function formatShortOrderRef(orderId, globalOrderNumber = null) {
  if (!hasValidOrderRef(globalOrderNumber) && !hasValidOrderRef(orderId)) return "";
  return formatOrderRef(orderId, globalOrderNumber);
}

function RequestRow({ r, onSet, busy, isViewer, getManagerPortalUrl }) {
  const normType = normalizeBotType(r.type);
  const urgent = (r.status || "open") === "open" && (normType === "cancel_request" || normType === "reschedule_request");
  const cleanMessage = sanitizeBotError(r.message);
  const cleanReason = sanitizeBotError(r.reason);
  const validRef = hasValidOrderRef(r.orderId) ? String(r.orderId).trim() : "";
  const orderHref = validRef ? `/admin/order-editor/${encodeURIComponent(validRef)}` : "";

  return (
    <article
      className="relative flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-[var(--bg-surface-hover)] sm:flex-row sm:items-start sm:justify-between lg:px-6"
      style={urgent ? { boxShadow: "inset 3px 0 0 #f59e0b" } : undefined}
    >
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <StatusPill
            tone={urgent ? "amber" : "blue"}
            label={formatBotTypeLabel(r.type)}
            size="xs"
          />
          <StatusPill status={r.status || "open"} size="xs" />
          <span className="tabular text-[11.5px] text-[var(--text-muted)]">{fmt(r.createdAt)}</span>
          {r.duplicateCount > 1 && (
            <StatusPill
              tone="slate"
              label={`${r.duplicateCount - 1} duplicate retr${r.duplicateCount - 1 === 1 ? "y" : "ies"} collapsed`}
              size="xs"
            />
          )}
          {!r.customerFound && r.customerFound !== undefined && (
            <StatusPill tone="rose" label="Unmatched number" size="xs" />
          )}
        </div>

        <div className="space-y-1 text-[13px] text-[var(--text-primary)]">
          {cleanMessage && <p className="whitespace-pre-wrap leading-relaxed">{cleanMessage}</p>}
          {cleanReason && (
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              <span className="font-semibold text-[var(--text-primary)]">Reason:</span> {cleanReason}
            </p>
          )}
          {r.type === "reschedule_request" && (
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              Wants <strong className="text-[var(--text-primary)]">{r.leg}</strong> on{" "}
              <strong className="text-[var(--text-primary)]">{r.requestedDate}</strong>, slot{" "}
              <strong className="text-[var(--text-primary)]">{r.requestedSlot}</strong>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-[var(--text-muted)]">
          {r.phone && (
            <a
              className="tabular inline-flex items-center gap-1 font-semibold text-[var(--text-primary)] transition-colors hover:text-[var(--accent)]"
              href={`tel:${r.phone}`}
            >
              <Phone size={12} /> {r.phone}
            </a>
          )}
          {hasValidOrderRef(r.orderId) && (
            <a
              href={orderHref}
              target="_blank"
              rel="noopener noreferrer"
              className="tabular inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-ink)] transition-colors hover:border-[var(--accent)]"
              title={`Open order ${r.orderId} in Manager Order Editor`}
            >
              <span>{formatShortOrderRef(r.orderId)}</span>
              <ExternalLink size={11} />
            </a>
          )}
          {r.category && <span>Category: {r.category}</span>}
          {r.handledAt && (
            <span className="tabular">
              Handled {fmt(r.handledAt)}
              {r.handledBy ? ` by ${r.handledBy}` : ""}
            </span>
          )}
        </div>
      </div>

      {!isViewer && (r.status || "open") === "open" && (
        <div className="flex shrink-0 items-center gap-2 sm:pt-0.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onSet(r, "done")}
            className="console-btn-primary py-1.5 px-3 text-[12px]"
          >
            Mark done
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onSet(r, "rejected")}
            className="console-btn-secondary py-1.5 px-3 text-[12px]"
          >
            Reject
          </button>
        </div>
      )}
    </article>
  );
}

function BotRequestsList({ adminEmail, isViewer }) {
  const { getManagerPortalUrl } = useStore();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useUrlState("status", "open");
  const [type, setType] = useUrlState("type", "all");
  const [search, setSearch] = useUrlState("q", "");
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    const q = query(collection(db, "bot_requests"), orderBy("createdAt", "desc"), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setError("");
      },
      (e) => setError(sanitizeBotError(e) || "Could not load bot requests.")
    );
  }, []);

  const dedupedRows = useMemo(() => (rows ? dedupeBotRequests(rows) : null), [rows]);

  const setStatus = useCallback(
    async (r, status) => {
      if (!window.confirm(`${status === "done" ? "Mark as done" : "Reject"} this ${TYPES[r.type] || "request"}?`)) return;
      setBusyId(r.id);
      try {
        const idsToUpdate = Array.isArray(r.duplicateIds) && r.duplicateIds.length > 0 ? r.duplicateIds : [r.id];
        await Promise.all(
          idsToUpdate.map((docId) =>
            updateDoc(doc(db, "bot_requests", docId), {
              status,
              handledAt: serverTimestamp(),
              handledBy: adminEmail || "admin",
            })
          )
        );
        logStaffActivity({
          action: "bot_request_updated",
          details: `Marked bot request ${formatOrderRef(r.id)} (${formatBotTypeLabel(r.type)}) as ${status}${idsToUpdate.length > 1 ? ` (${idsToUpdate.length} grouped duplicates)` : ""}`,
          metadata: { requestId: r.id, duplicateIds: idsToUpdate, type: r.type, status },
        });
      } catch (err) {
        window.alert(sanitizeBotError(err) || "Could not update the request.");
      } finally {
        setBusyId("");
      }
    },
    [adminEmail]
  );

  const counts = useMemo(() => {
    const list = dedupedRows || [];
    return {
      open: list.filter((r) => (r.status || "open") === "open").length,
      done: list.filter((r) => r.status === "done").length,
      rejected: list.filter((r) => r.status === "rejected").length,
      all: list.length,
    };
  }, [dedupedRows]);

  const shown = useMemo(() => {
    const needle = String(search || "").trim().toLowerCase();
    return (dedupedRows || []).filter((r) => {
      if (filter !== "all" && (r.status || "open") !== filter) return false;
      if (type !== "all" && r.type !== type) return false;
      if (!needle) return true;
      const hay = [r.phone, r.orderId, r.message, r.reason, r.category, TYPES[r.type], r.handledBy]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(needle);
    });
  }, [dedupedRows, filter, type, search]);

  if (error) {
    return (
      <div className="px-4 py-5 lg:px-6">
        <div
          className="rounded-lg border px-4 py-3 text-[12.5px] font-medium"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          {error}
        </div>
      </div>
    );
  }

  if (!dedupedRows) {
    return (
      <div className="px-4 py-5 lg:px-6">
        <ConsoleSkeleton variant="table" rows={6} />
      </div>
    );
  }

  const statusTabs = [
    { id: "open", label: "Open", count: counts.open },
    { id: "done", label: "Done", count: counts.done },
    { id: "rejected", label: "Rejected", count: counts.rejected },
    { id: "all", label: "All", count: counts.all },
  ];

  const collapsedCount = (rows?.length || 0) - dedupedRows.length;

  return (
    <div className="flex flex-col">
      {/* Hairline Control Band */}
      <div className="console-band mt-2 space-y-3 border-t border-[var(--border-hairline)] px-4 py-3.5 lg:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <SlidingTabs
            tabs={statusTabs}
            activeId={filter}
            onChange={setFilter}
            layoutId="bot-requests-status"
          />
          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search
              size={14}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search phone, #order, message…"
              className="console-input pl-9"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {TYPE_PILLS.map((tp) => {
              const active = type === tp.id;
              return (
                <button
                  key={tp.id}
                  type="button"
                  onClick={() => setType(tp.id)}
                  className={`rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {tp.label}
                </button>
              );
            })}
          </div>
          {collapsedCount > 0 && (
            <span className="tabular text-[11.5px] font-medium text-[var(--text-muted)]">
              Deduplicated {collapsedCount} repeated retr{collapsedCount === 1 ? "y" : "ies"}
            </span>
          )}
          {rows.length >= 200 && (
            <span className="tabular text-[11.5px] font-medium text-[var(--text-muted)]">
              Showing latest 200 requests
            </span>
          )}
        </div>
      </div>

      {/* Hairline Request Stream */}
      {shown.length === 0 ? (
        <div className="px-4 py-14 text-center text-[13px] font-medium text-[var(--text-muted)] lg:px-6">
          No bot requests match your current filters.
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
          {shown.map((r) => (
            <RequestRow
              key={r.id}
              r={r}
              onSet={setStatus}
              busy={busyId === r.id}
              isViewer={isViewer}
              getManagerPortalUrl={getManagerPortalUrl}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminBotRequests() {
  const navigate = useNavigate();
  const { client, logout, isViewer } = useHostelAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const onSidebar = useCallback((tab) => navigate("/admin", { state: { initialTab: tab } }), [navigate]);

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="botRequests"
        setActiveTab={onSidebar}
        user={client}
        onLogout={logout}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />
      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Bot Requests"
          subtitle="Complaints, enquiries, and cancel/reschedule requests from WhatsApp bot and AI calls. Order links open directly in the Manager Order Editor."
          onMenuClick={() => setMobileOpen(true)}
        />
        <StoreScopeGate>
          <SectionErrorBoundary section="bot-requests" title="Bot requests could not be displayed">
            <BotRequestsList adminEmail={client && client.email} isViewer={isViewer} />
          </SectionErrorBoundary>
        </StoreScopeGate>
      </main>
    </div>
  );
}
