import { useEffect, useState } from "react";
import { FiRefreshCw, FiX } from "react-icons/fi";
import { DEPLOY_UPDATE_EVENT } from "../../utils/lazyWithRetry";

const CURRENT_BUILD_ID =
  typeof __APP_BUILD_ID__ !== "undefined" ? String(__APP_BUILD_ID__) : "";

export default function DeployUpdateBanner() {
  const [updateReady, setUpdateReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onDeployEvent = () => {
      setUpdateReady(true);
      setDismissed(false);
    };
    window.addEventListener(DEPLOY_UPDATE_EVENT, onDeployEvent);

    let active = true;
    const checkVersion = async () => {
      if (!CURRENT_BUILD_ID || document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = await res.json();
        if (
          active &&
          data?.buildId &&
          String(data.buildId) !== CURRENT_BUILD_ID
        ) {
          setUpdateReady(true);
        }
      } catch {
        // Ignore transient network hiccups during deployment
      }
    };

    const initial = window.setTimeout(checkVersion, 8000);
    const interval = window.setInterval(checkVersion, 60000);
    const onVisible = () => {
      if (document.visibilityState === "visible") checkVersion();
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

  return (
    <div
      role="status"
      className="fixed bottom-4 left-1/2 z-[120] flex w-[calc(100%-24px)] max-w-xl -translate-x-1/2 items-center justify-between gap-3 rounded-2xl border border-emerald-400/50 bg-[#112d25] px-4 py-3 text-white shadow-2xl"
    >
      <div className="min-w-0 text-xs leading-snug">
        <div className="font-extrabold text-[#bceb90]">
          New version live · Update available
        </div>
        <div className="text-[11px] text-emerald-100/90">
          Your session stays signed in. Refresh when ready to load the latest Admin Portal.
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#bceb90] px-3 py-1.5 text-xs font-extrabold text-[#112d25] hover:bg-[#ccf1a8]"
        >
          <FiRefreshCw size={12} /> Refresh
        </button>
        <button
          type="button"
          aria-label="Dismiss update notice"
          onClick={() => setDismissed(true)}
          className="rounded-lg p-1.5 text-emerald-200 hover:bg-white/10 hover:text-white"
        >
          <FiX size={14} />
        </button>
      </div>
    </div>
  );
}
