import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
} from "firebase/firestore";
import {
  FiArrowRight,
  FiCheck,
  FiCopy,
  FiExternalLink,
  FiGitBranch,
  FiGlobe,
  FiLink2,
  FiMonitor,
  FiSmartphone,
} from "react-icons/fi";
import { FaApple, FaGooglePlay, FaWhatsapp } from "react-icons/fa6";
import { db } from "../firebase";
import { useHostelAuth, useHostelOrders } from "../context/HostelAuthContext";
import { useStore } from "../context/StoreContext";
import { useUrlState } from "../hooks/useUrlState";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import {
  ConsoleSkeleton,
  RollingNumber,
  SlidingTabs,
  StatusPill,
} from "../components/ui";
import {
  ORDER_TECH_TREE_STAGES,
  PLATFORM_OWNERSHIP_MATRIX,
  buildGoLinkShareAssets,
  computeSystemFlowMetrics,
} from "../utils/systemFlowAnalytics";

const PERIOD_OPTIONS = [
  { id: "1", label: "1d" },
  { id: "7", label: "7d" },
  { id: "mtd", label: "MTD" },
  { id: "30", label: "30d" },
  { id: "all", label: "All" },
];

const VIEW_TABS = [
  { id: "tree", label: "Order Tech Tree" },
  { id: "golink", label: "GoLink & Customer Journey" },
];

const PRESET_CAMPAIGNS = [
  { id: "whatsapp", label: "WhatsApp" },
  { id: "register", label: "Registration" },
  { id: "instagram", label: "Instagram" },
  { id: "flyer", label: "Flyer / Print" },
  { id: "qr", label: "Store QR" },
];

const APP_TONES = {
  "User App": "blue",
  Website: "violet",
  "Rider App": "emerald",
  "Store App": "amber",
  "Manager Web": "violet",
  "Admin Web": "rose",
  Backend: "slate",
};

const PLATFORM_META = {
  android: { label: "Android", sub: "Play Store", icon: FaGooglePlay, color: "#10b981" },
  ios: { label: "iOS", sub: "App Store", icon: FaApple, color: "#6366f1" },
  desktop: { label: "PC / Web", sub: "andes.co.in", icon: FiMonitor, color: "#0ea5e9" },
};

const inr = (n) =>
  `₹${Math.round(Number.isFinite(Number(n)) ? Number(n) : 0).toLocaleString("en-IN")}`;

function fmtIstDateTime(ms) {
  if (!ms) return "Just now";
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

function resolveShareOrigin() {
  if (typeof window !== "undefined") {
    const h = window.location.hostname.toLowerCase();
    if (h.includes("preview.")) return "https://preview.andes.co.in";
  }
  return "https://andes.co.in";
}

function CopyButton({ text, label = "Copy", copiedId, id, onCopied }) {
  const isCopied = copiedId === id;
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard?.writeText(text).catch(() => {});
        onCopied(id);
      }}
      className="console-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
    >
      {isCopied ? <FiCheck size={13} /> : <FiCopy size={13} />}
      <span>{isCopied ? "Copied" : label}</span>
    </button>
  );
}

export default function AdminSystemFlow() {
  const navigate = useNavigate();
  const { client, logout } = useHostelAuth();
  const { orders, isDataLoaded } = useHostelOrders();
  const { getManagerPortalUrl } = useStore();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  const [tab, setTab] = useUrlState("tab", "tree");
  const [period, setPeriod] = useUrlState("days", "30");
  const [selectedStageId, setSelectedStageId] = useState(ORDER_TECH_TREE_STAGES[0].id);

  const [qrScans, setQrScans] = useState([]);
  const [loadingScans, setLoadingScans] = useState(true);
  const [scansError, setScansError] = useState("");

  const [campaignSlug, setCampaignSlug] = useState("register");
  const [sampleName, setSampleName] = useState("");
  const [copiedId, setCopiedId] = useState("");

  const markCopied = (id) => {
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? "" : cur)), 1800);
  };

  useEffect(() => {
    setLoadingScans(true);
    setScansError("");
    const q = query(
      collection(db, "qr_scans"),
      orderBy("createdAt", "desc"),
      limit(1000)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setQrScans(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoadingScans(false);
        setScansError("");
      },
      (err) => {
        setScansError(
          err?.code === "permission-denied"
            ? "Permission denied reading qr_scans. Confirm updated Firestore rules are deployed."
            : "Could not load live GoLink clicks right now."
        );
        setLoadingScans(false);
      }
    );
    return () => unsub();
  }, []);

  const periodDays = period === "all" || period === "mtd" ? period : Number(period) || 30;
  const metrics = useMemo(
    () => computeSystemFlowMetrics({ orders, qrScans, periodDays }),
    [orders, qrScans, periodDays]
  );

  const activeStage =
    ORDER_TECH_TREE_STAGES.find((s) => s.id === selectedStageId) || ORDER_TECH_TREE_STAGES[0];
  const shareOrigin = resolveShareOrigin();
  const shareAssets = useMemo(
    () =>
      buildGoLinkShareAssets({
        origin: shareOrigin,
        campaign: campaignSlug,
        customerName: sampleName,
      }),
    [shareOrigin, campaignSlug, sampleName]
  );

  const activeTab = tab === "golink" ? "golink" : "tree";

  return (
    <div className="console-font flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AdminSidebar
        activeTab="systemFlow"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      <main className="min-w-0 flex-1 pb-24 lg:pb-12 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          eyebrow="System Flow & GoLink"
          title="Order Tech Tree & Customer Tracking"
          description="Follow one order across all 5 apps from click to repeat, and share smart andes.co.in/go links with live device and channel stats."
          onOpenMobileNav={() => setIsMobileOpen(true)}
          actions={
            <div className="flex flex-wrap items-center gap-1.5">
              {PERIOD_OPTIONS.map((p) => {
                const active = String(period) === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setPeriod(p.id)}
                    className={`rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold transition-colors ${
                      active
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
          }
        />

        <div className="mx-auto max-w-[1440px] space-y-5 px-4 pt-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SlidingTabs
              tabs={VIEW_TABS}
              activeId={activeTab}
              onChange={(next) => setTab(next)}
              layoutId="system-flow-view-tabs"
            />
            <div className="flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
              <FiGitBranch size={13} />
              <span>
                {metrics.window.isAll
                  ? "All-time window"
                  : `${metrics.window.start} to ${metrics.window.end} (IST)`}
              </span>
            </div>
          </div>

          {scansError && (
            <div
              role="alert"
              className="rounded-xl border px-4 py-3 text-[12.5px] font-medium"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              {scansError}
            </div>
          )}

          {activeTab === "tree" ? (
            <div className="space-y-5">
              {/* Top headline metrics */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  {
                    label: "GoLink & QR Hits",
                    val: metrics.totalClicks,
                    loading: loadingScans,
                    sub: `${metrics.whatsappClicks} via WhatsApp`,
                  },
                  {
                    label: "Orders Placed",
                    val: metrics.stageCounts.placed,
                    loading: !isDataLoaded,
                    sub: `${metrics.stageCounts.register} unique customers`,
                  },
                  {
                    label: "Active In-Flight",
                    val:
                      metrics.stageCounts.pickup +
                      metrics.stageCounts.store_ops +
                      metrics.stageCounts.ready_dispatch,
                    loading: !isDataLoaded,
                    sub: `${metrics.stageCounts.store_ops} in store · ${metrics.stageCounts.ready_dispatch} ready/OFD`,
                  },
                  {
                    label: "Delivered / Repeat",
                    val: metrics.stageCounts.delivery_payment,
                    loading: !isDataLoaded,
                    sub: `${metrics.stageCounts.reconcile_repeat} repeat customers`,
                  },
                ].map((k) => (
                  <div key={k.label} className="console-bento p-4">
                    <div className="text-[11px] font-medium text-[var(--text-muted)]">
                      {k.label}
                    </div>
                    <div className="mt-2 font-display text-[26px] font-bold leading-none tracking-[-0.03em]">
                      <RollingNumber value={k.val} loading={k.loading} skeletonWidth="3ch" />
                    </div>
                    <div className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
                      {k.loading ? (
                        <span className="console-skeleton inline-block h-3 w-24 rounded" />
                      ) : (
                        k.sub
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Interactive 8-Stage Order Tech Tree */}
              <div className="console-bento p-4 sm:p-5">
                <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[15px] font-semibold tracking-[-0.015em]">
                      End-to-End Order Tech Tree (8 Stages)
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      Click any stage to see which apps own it, what data changes, and jump straight to that screen.
                    </p>
                  </div>
                  {metrics.stageCounts.cancelled > 0 && (
                    <StatusPill
                      tone="rose"
                      label={`${metrics.stageCounts.cancelled} cancelled branch`}
                      size="xs"
                    />
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {ORDER_TECH_TREE_STAGES.map((stage, idx) => {
                    const isSelected = stage.id === activeStage.id;
                    const count = metrics.stageCounts[stage.id] ?? 0;
                    const isLoading = stage.id === "discovery" ? loadingScans : !isDataLoaded;
                    return (
                      <button
                        key={stage.id}
                        type="button"
                        onClick={() => setSelectedStageId(stage.id)}
                        className="group relative flex flex-col justify-between rounded-xl border p-3.5 text-left transition-all"
                        style={{
                          backgroundColor: isSelected
                            ? "var(--accent-soft)"
                            : "var(--bg-surface)",
                          borderColor: isSelected
                            ? "var(--accent)"
                            : "var(--border-hairline)",
                        }}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[11px] font-bold"
                              style={{
                                backgroundColor: isSelected
                                  ? "var(--accent)"
                                  : "var(--bg-surface-2)",
                                color: isSelected ? "#ffffff" : "var(--text-secondary)",
                              }}
                            >
                              {stage.step}
                            </span>
                            <div>
                              <div className="text-[13px] font-semibold leading-tight text-[var(--text-primary)]">
                                {stage.title}
                              </div>
                              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                {stage.subtitle}
                              </div>
                            </div>
                          </div>
                          {idx < ORDER_TECH_TREE_STAGES.length - 1 && (
                            <FiArrowRight
                              size={13}
                              className="mt-1 hidden shrink-0 text-[var(--text-subtle)] xl:block"
                              aria-hidden="true"
                            />
                          )}
                        </div>

                        <div className="mt-3 flex items-end justify-between gap-2">
                          <div className="flex flex-wrap gap-1">
                            {stage.apps.map((app) => (
                              <StatusPill
                                key={app}
                                tone={APP_TONES[app] || "slate"}
                                label={app}
                                size="xs"
                              />
                            ))}
                          </div>
                          <span className="tabular font-display text-[19px] font-bold leading-none text-[var(--text-primary)]">
                            <RollingNumber value={count} loading={isLoading} skeletonWidth="2.5ch" />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Stage Inspector */}
              <div className="console-card p-5">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-3.5">
                  <div>
                    <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-ink)]">
                      Stage {activeStage.step} of {ORDER_TECH_TREE_STAGES.length}
                    </div>
                    <h3 className="mt-1 text-[17px] font-bold tracking-[-0.02em]">
                      {activeStage.title}
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-[var(--text-muted)]">
                      {activeStage.subtitle}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {activeStage.adminJump && (
                      <button
                        type="button"
                        onClick={() => navigate(activeStage.adminJump)}
                        className="console-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
                      >
                        <span>Open in Admin</span>
                        <FiArrowRight size={13} />
                      </button>
                    )}
                    {activeStage.managerJump && (
                      <a
                        href={getManagerPortalUrl({ tab: activeStage.managerJump })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="console-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-[12px]"
                      >
                        <span>Open in Manager</span>
                        <FiExternalLink size={12} />
                      </a>
                    )}
                  </div>
                </div>

                <div className="mt-4 grid gap-4 md:grid-cols-3">
                  <div className="md:col-span-2">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                      What Happens at This Step
                    </div>
                    <ul className="mt-2 space-y-2 text-[13px] text-[var(--text-secondary)]">
                      {activeStage.touches.map((line) => (
                        <li key={line} className="flex items-start gap-2">
                          <span
                            className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: "var(--accent)" }}
                          />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-3">
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        Apps Involved
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {activeStage.apps.map((app) => (
                          <StatusPill
                            key={app}
                            tone={APP_TONES[app] || "slate"}
                            label={app}
                            size="sm"
                          />
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        Data Updated
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {activeStage.collections.map((col) => (
                          <code
                            key={col}
                            className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                          >
                            {col}
                          </code>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* 5-App Ownership Matrix */}
              <div className="console-card overflow-hidden">
                <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
                  <h3 className="text-[14.5px] font-semibold">5-App Ownership Matrix</h3>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Who owns each piece of the order lifecycle across the Andes stack.
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="console-table text-[12.5px]">
                    <thead>
                      <tr>
                        <th>Platform</th>
                        <th>Core Focus</th>
                        <th>Responsibilities</th>
                        <th>Primary Data</th>
                      </tr>
                    </thead>
                    <tbody>
                      {PLATFORM_OWNERSHIP_MATRIX.map((row) => (
                        <tr key={row.platform}>
                          <td>
                            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
                              <span
                                className="h-2 w-2 rounded-full"
                                style={{ backgroundColor: row.accent }}
                              />
                              <span>{row.platform}</span>
                            </div>
                          </td>
                          <td className="font-medium text-[var(--text-secondary)]">
                            {row.focus}
                          </td>
                          <td className="text-[var(--text-secondary)]">{row.owns}</td>
                          <td className="text-[11.5px] text-[var(--text-muted)]">
                            {row.data}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {/* GoLink KPI Strip */}
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                {[
                  { label: "Total Clicks", val: metrics.totalClicks, sub: "GoLink + QR hits" },
                  {
                    label: "Android",
                    val: metrics.byPlatform.android,
                    sub: `${metrics.byPlatform.androidPct}% · Play Store`,
                  },
                  {
                    label: "iOS",
                    val: metrics.byPlatform.ios,
                    sub: `${metrics.byPlatform.iosPct}% · App Store`,
                  },
                  {
                    label: "PC / Desktop",
                    val: metrics.byPlatform.desktop,
                    sub: `${metrics.byPlatform.desktopPct}% · Website`,
                  },
                  {
                    label: "WhatsApp",
                    val: metrics.whatsappClicks,
                    sub: "Tagged or WA app UA",
                  },
                ].map((k) => (
                  <div key={k.label} className="console-bento p-4">
                    <div className="text-[11px] font-medium text-[var(--text-muted)]">
                      {k.label}
                    </div>
                    <div className="mt-2 font-display text-[25px] font-bold leading-none tracking-[-0.03em]">
                      <RollingNumber value={k.val} loading={loadingScans} skeletonWidth="3ch" />
                    </div>
                    <div className="mt-1.5 text-[11px] text-[var(--text-secondary)]">
                      {loadingScans ? (
                        <span className="console-skeleton inline-block h-3 w-20 rounded" />
                      ) : (
                        k.sub
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* GoLink Builder & Registration Welcome Card */}
              <div className="console-bento p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-[15px] font-semibold">
                      <FiLink2 size={15} /> Smart GoLink Builder &amp; Welcome Message
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      Send one link after signup on Web, App, or WhatsApp. Android goes to Play Store, iOS to App Store, PC to Website.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_CAMPAIGNS.map((p) => {
                      const active = shareAssets.slug === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setCampaignSlug(p.id)}
                          className={`rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                            active
                              ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                              : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-4 grid gap-4 lg:grid-cols-2">
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Campaign / Source Tag
                        </span>
                        <input
                          className="console-input text-[12.5px]"
                          value={campaignSlug}
                          onChange={(e) => setCampaignSlug(e.target.value)}
                          placeholder="e.g. whatsapp, register, flyer-pune"
                        />
                      </label>
                      <label className="block">
                        <span className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                          Customer Name (optional)
                        </span>
                        <input
                          className="console-input text-[12.5px]"
                          value={sampleName}
                          onChange={(e) => setSampleName(e.target.value)}
                          placeholder="e.g. Priya"
                        />
                      </label>
                    </div>

                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3">
                      <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        Shareable GoLink
                      </div>
                      <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
                        <code className="break-all text-[13px] font-semibold text-[var(--accent-ink)]">
                          {shareAssets.url}
                        </code>
                        <div className="flex items-center gap-2">
                          <CopyButton
                            id="golink-url"
                            text={shareAssets.url}
                            label="Copy link"
                            copiedId={copiedId}
                            onCopied={markCopied}
                          />
                          <a
                            href={shareAssets.previewUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="console-btn-secondary inline-flex items-center gap-1 px-2.5 py-1.5 text-[12px]"
                          >
                            <span>Test</span>
                            <FiExternalLink size={12} />
                          </a>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
                    <div>
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        <FaWhatsapp size={13} className="text-emerald-500" />
                        <span>Ready-to-Send Welcome Message</span>
                      </div>
                      <p className="mt-2 text-[12.5px] leading-relaxed text-[var(--text-primary)]">
                        {shareAssets.whatsappWelcomeText}
                      </p>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-muted)]">
                        Tracks Android Play Store, iOS App Store, and PC web hits
                      </span>
                      <CopyButton
                        id="wa-msg"
                        text={shareAssets.whatsappWelcomeText}
                        label="Copy message"
                        copiedId={copiedId}
                        onCopied={markCopied}
                      />
                    </div>
                  </div>
                </div>

                <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
                  {[
                    { key: "android", dest: shareAssets.androidDest },
                    { key: "ios", dest: shareAssets.iosDest },
                    { key: "desktop", dest: shareAssets.desktopDest },
                  ].map(({ key, dest }) => {
                    const meta = PLATFORM_META[key];
                    const Icon = meta.icon;
                    return (
                      <div
                        key={key}
                        className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5"
                      >
                        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold">
                          <Icon size={13} style={{ color: meta.color }} />
                          <span>
                            {meta.label} → {meta.sub}
                          </span>
                        </div>
                        <div className="mt-1 truncate text-[10.5px] text-[var(--text-muted)]" title={dest}>
                          {dest}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Platform & Channel Splits */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="console-card p-4 sm:p-5">
                  <h3 className="text-[14px] font-semibold">Device Breakdown</h3>
                  <div className="mt-3 space-y-3">
                    {loadingScans ? (
                      <ConsoleSkeleton variant="table" rows={3} />
                    ) : (
                      [
                        {
                          label: "Android (Play Store)",
                          count: metrics.byPlatform.android,
                          pct: metrics.byPlatform.androidPct,
                          color: "#10b981",
                        },
                        {
                          label: "iOS (App Store)",
                          count: metrics.byPlatform.ios,
                          pct: metrics.byPlatform.iosPct,
                          color: "#6366f1",
                        },
                        {
                          label: "PC / Desktop (Website)",
                          count: metrics.byPlatform.desktop,
                          pct: metrics.byPlatform.desktopPct,
                          color: "#0ea5e9",
                        },
                      ].map((row) => (
                        <div key={row.label}>
                          <div className="mb-1 flex justify-between text-[12px]">
                            <span className="font-medium text-[var(--text-secondary)]">
                              {row.label}
                            </span>
                            <span className="tabular font-semibold">
                              {row.count} ({row.pct}%)
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{ width: `${row.pct}%`, backgroundColor: row.color }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                <div className="console-card p-4 sm:p-5">
                  <h3 className="text-[14px] font-semibold">Source &amp; Channel Split</h3>
                  <div className="mt-3 space-y-2.5">
                    {loadingScans ? (
                      <ConsoleSkeleton variant="table" rows={3} />
                    ) : metrics.byChannel.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-[var(--border-hairline)] p-4 text-[12.5px] text-[var(--text-muted)]">
                        No GoLink or QR clicks recorded in this window yet. Open the Test link above to log your first hit.
                      </div>
                    ) : (
                      metrics.byChannel.map((row) => (
                        <div key={row.label}>
                          <div className="mb-1 flex justify-between text-[12px]">
                            <span className="font-medium text-[var(--text-secondary)]">
                              {row.label}
                            </span>
                            <span className="tabular font-semibold">
                              {row.count} ({row.pct}%)
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                            <div
                              className="h-full rounded-full transition-all"
                              style={{
                                width: `${row.pct}%`,
                                backgroundColor: "var(--accent)",
                              }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Customer Journey Table */}
              <div className="console-card overflow-hidden">
                <div className="border-b border-[var(--border-hairline)] px-4 py-3.5 sm:px-5">
                  <h3 className="text-[14.5px] font-semibold">
                    Customer Journey (Where They Came From → Revenue)
                  </h3>
                  <p className="text-[12px] text-[var(--text-muted)]">
                    Combines GoLink clicks with customer acquisition sources, WhatsApp bot orders, repeat orders, and revenue.
                  </p>
                </div>
                {!isDataLoaded ? (
                  <div className="p-4">
                    <ConsoleSkeleton variant="table" rows={5} />
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="console-table text-[12.5px]">
                      <thead>
                        <tr>
                          <th>Source</th>
                          <th className="text-right">Link Clicks</th>
                          <th className="text-right">Customers</th>
                          <th className="text-right">Orders</th>
                          <th className="text-right">Repeat %</th>
                          <th className="text-right">Revenue</th>
                        </tr>
                      </thead>
                      <tbody>
                        {metrics.customerJourney.map((row) => (
                          <tr key={row.source}>
                            <td className="font-semibold text-[var(--text-primary)]">
                              {row.source}
                            </td>
                            <td className="tabular text-right">{row.clicks}</td>
                            <td className="tabular text-right">{row.customers}</td>
                            <td className="tabular text-right">{row.orders}</td>
                            <td className="tabular text-right">
                              {row.customers > 0 ? `${row.repeatPct}%` : "—"}
                            </td>
                            <td className="tabular text-right font-semibold">
                              {inr(row.revenue)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Campaigns + Recent Clicks */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="console-card overflow-hidden">
                  <div className="border-b border-[var(--border-hairline)] px-4 py-3">
                    <h3 className="text-[14px] font-semibold">Top Campaigns</h3>
                  </div>
                  {loadingScans ? (
                    <div className="p-4">
                      <ConsoleSkeleton variant="table" rows={4} />
                    </div>
                  ) : metrics.byCampaign.length === 0 ? (
                    <p className="p-4 text-[12.5px] text-[var(--text-muted)]">
                      No campaigns logged yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="console-table text-[12px]">
                        <thead>
                          <tr>
                            <th>Tag</th>
                            <th>Channel</th>
                            <th className="text-right">Android</th>
                            <th className="text-right">iOS</th>
                            <th className="text-right">PC</th>
                            <th className="text-right">Total</th>
                          </tr>
                        </thead>
                        <tbody>
                          {metrics.byCampaign.map((c) => (
                            <tr key={c.campaign}>
                              <td className="font-semibold">{c.campaign}</td>
                              <td>{c.channel}</td>
                              <td className="tabular text-right">{c.android}</td>
                              <td className="tabular text-right">{c.ios}</td>
                              <td className="tabular text-right">{c.desktop}</td>
                              <td className="tabular text-right font-bold">{c.total}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                <div className="console-card overflow-hidden">
                  <div className="border-b border-[var(--border-hairline)] px-4 py-3">
                    <h3 className="text-[14px] font-semibold">Recent GoLink Clicks</h3>
                  </div>
                  {loadingScans ? (
                    <div className="p-4">
                      <ConsoleSkeleton variant="table" rows={4} />
                    </div>
                  ) : metrics.recentClicks.length === 0 ? (
                    <p className="p-4 text-[12.5px] text-[var(--text-muted)]">
                      Waiting for first click.
                    </p>
                  ) : (
                    <div className="max-h-[340px] overflow-auto">
                      <table className="console-table text-[12px]">
                        <thead>
                          <tr>
                            <th>Time (IST)</th>
                            <th>Device</th>
                            <th>Browser</th>
                            <th>Channel / Tag</th>
                          </tr>
                        </thead>
                        <tbody>
                          {metrics.recentClicks.map((c) => (
                            <tr key={c.id || `${c.createdMs}-${c.campaign}`}>
                              <td className="tabular whitespace-nowrap text-[var(--text-muted)]">
                                {fmtIstDateTime(c.createdMs)}
                              </td>
                              <td>
                                <span className="inline-flex items-center gap-1 font-medium">
                                  {c.platform === "desktop" ? (
                                    <FiGlobe size={11} />
                                  ) : (
                                    <FiSmartphone size={11} />
                                  )}
                                  {c.os || c.platform}
                                </span>
                              </td>
                              <td className="text-[var(--text-secondary)]">{c.browser}</td>
                              <td>
                                <div className="flex flex-wrap items-center gap-1">
                                  <StatusPill tone="blue" label={c.channel} size="xs" />
                                  <span className="text-[11px] text-[var(--text-muted)]">
                                    {c.campaign}
                                  </span>
                                  {c.hostEnv === "preview" && (
                                    <StatusPill tone="amber" label="preview" size="xs" />
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
