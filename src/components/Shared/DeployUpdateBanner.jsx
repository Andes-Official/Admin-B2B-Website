import { useEffect, useState } from "react";
import { FiRefreshCw, FiX } from "react-icons/fi";
import { DEPLOY_UPDATE_EVENT } from "../../utils/lazyWithRetry";

const CURRENT_BUILD_ID =
  typeof __APP_BUILD_ID__ !== "undefined" ? String(__APP_BUILD_ID__) : "";

export default function DeployUpdateBanner() {
  const [updateReady, setUpdateReady] = useState(false);
  const [nextBuildId, setNextBuildId] = useState("");
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onDeployEvent = () => {
      setUpdateReady(true);
      setDismissed(false);
    };
    window.addEventListener(DEPLOY_UPDATE_EVENT, onDeployEvent);

    let active = true;
    let lastCheckedAt = 0;
    const MIN_CHECK_GAP_MS = 3 * 60 * 1000;
    const checkVersion = async (force = false) => {
      if (!CURRENT_BUILD_ID || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (!force && now - lastCheckedAt < MIN_CHECK_GAP_MS) return;
      lastCheckedAt = now;
      try {
        const res = await fetch(`/version.json?t=${now}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (
          active &&
          data?.buildId &&
          String(data.buildId) !== CURRENT_BUILD_ID
        ) {
          setNextBuildId(String(data.buildId));
          setUpdateReady(true);
        }
      } catch {
        // Ignore transient network hiccups during deployment
      }
    };

    const initial = window.setTimeout(() => checkVersion(true), 12000);
    const interval = window.setInterval(() => checkVersion(false), 3 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === "visible") checkVersion(false);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      active = false;
      window.removeEventListener(DEPLOY_UPDATE_EVENT, onDeployEvent);
      window.clearTimeout(initial);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!updateReady || dismissed) return null;

  const buildTooltip =
    CURRENT_BUILD_ID && nextBuildId
      ? `Build ${CURRENT_BUILD_ID} → ${nextBuildId}`
      : CURRENT_BUILD_ID
        ? `Current build ${CURRENT_BUILD_ID}`
        : "Reload to load the latest build";

  return (
    <div
      role="status"
      title={buildTooltip}
      className="admin-deploy-banner console-font fixed bottom-[calc(76px+env(safe-area-inset-bottom,0px))] lg:bottom-4 left-1/2 z-[120] flex w-[calc(100%-24px)] max-w-xl -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-white/15 bg-[#121214] px-4 py-3 text-white shadow-[0_20px_54px_rgba(0,0,0,0.65)]"
    >
      <div className="min-w-0 text-[12px] leading-snug">
        <div className="flex items-center gap-2 font-semibold text-white">
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#1390f1]" aria-hidden="true" />
          <span>New version available</span>
          {nextBuildId && (
            <span className="hidden rounded border border-white/10 bg-[#09090b] px-1.5 py-[1px] font-mono text-[10px] font-medium text-zinc-300 sm:inline">
              {CURRENT_BUILD_ID ? `${CURRENT_BUILD_ID} → ` : ""}
              {nextBuildId}
            </span>
          )}
        </div>
        <div className="mt-0.5 text-[11px] text-zinc-400">
          Your session stays signed in. Refresh when ready to load the latest build.
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => window.location.reload()}
          title={buildTooltip}
          className="inline-flex h-8 items-center gap-1.5 rounded-xl bg-[#1390f1] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#0e7cd4]"
        >
          <FiRefreshCw size={12} /> Refresh now
        </button>
        <button
          type="button"
          aria-label="Dismiss update notice"
          onClick={() => setDismissed(true)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-white/10 hover:text-white"
        >
          <FiX size={14} />
        </button>
      </div>
    </div>
  );
}
