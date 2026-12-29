import { useEffect, useState } from "react";
import { FiCheck, FiDownload, FiShare, FiWifiOff, FiX } from "react-icons/fi";
import { useScreenLock } from "../../context/ScreenLockContext";
import {
  dismissPwaBanner,
  getPwaSnapshot,
  promptPwaInstall,
  setPwaBannerOpen,
  subscribePwa,
} from "../../utils/pwa";

function useIsCompactViewport(maxWidth = 1023) {
  const [compact, setCompact] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(`(max-width: ${maxWidth}px)`).matches;
  });

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return undefined;
    const mq = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const update = () => setCompact(mq.matches);
    update();
    if (mq.addEventListener) mq.addEventListener("change", update);
    else if (mq.addListener) mq.addListener(update);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", update);
      else if (mq.removeListener) mq.removeListener(update);
    };
  }, [maxWidth]);

  return compact;
}

export default function PwaStatusHost() {
  const [snap, setSnap] = useState(() => getPwaSnapshot());
  const [showIosGuide, setShowIosGuide] = useState(false);
  const lockCtx = useScreenLock();
  const isCompact = useIsCompactViewport(1023);
  const isLocked = Boolean(lockCtx?.isLocked);

  useEffect(() => subscribePwa(setSnap), []);

  const showInstallBanner = Boolean(
    isCompact &&
    !snap.installed &&
    !snap.dismissed &&
    !isLocked &&
    (snap.canInstall || snap.ios)
  );

  useEffect(() => {
    setPwaBannerOpen(showInstallBanner);
    return () => setPwaBannerOpen(false);
  }, [showInstallBanner]);

  const handleDismiss = () => {
    setShowIosGuide(false);
    dismissPwaBanner(7);
  };

  return (
    <>
      {(!snap.online || snap.justReconnected) && (
        <div
          role="status"
          aria-live="polite"
          className={`console-font pointer-events-none fixed left-1/2 z-[140] inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[12px] font-semibold text-white shadow-[0_10px_28px_rgba(0,0,0,0.35)] backdrop-blur-md ${
            snap.online
              ? "border-emerald-400/40 bg-emerald-600/95"
              : "border-amber-400/40 bg-zinc-900/95"
          }`}
          style={{ top: "calc(10px + env(safe-area-inset-top, 0px))" }}
        >
          {snap.online ? <FiCheck size={13} /> : <FiWifiOff size={13} />}
          <span>{snap.online ? "Back online" : "Offline · Waiting for signal"}</span>
        </div>
      )}

      {showInstallBanner && (
        <aside
          aria-label="Install Andes Admin app"
          className="console-font fixed left-3 right-3 z-[44] flex flex-col gap-2 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2.5 text-[var(--text-primary)] shadow-[var(--shadow-lg)] lg:hidden"
          style={{ bottom: "calc(76px + env(safe-area-inset-bottom, 0px))" }}
        >
          <div className="flex items-center gap-2.5">
            <img
              src="/pwa-192x192.png"
              alt=""
              width={32}
              height={32}
              className="block h-8 w-8 shrink-0 rounded-lg"
            />
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-bold leading-tight text-[var(--text-primary)]">
                Install Andes Admin
              </div>
              <div className="mt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">
                {snap.canInstall
                  ? "Full-screen app on your home screen."
                  : "Tap Share, then Add to Home Screen."}
              </div>
            </div>
            {snap.canInstall ? (
              <button
                type="button"
                onClick={() => promptPwaInstall()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-2.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
              >
                <FiDownload size={12} /> Install
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowIosGuide((v) => !v)}
                className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 text-[11.5px] font-semibold text-[var(--text-primary)]"
              >
                <FiShare size={12} /> {showIosGuide ? "Hide" : "How"}
              </button>
            )}
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss install banner"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
            >
              <FiX size={13} />
            </button>
          </div>
          {!snap.canInstall && showIosGuide && (
            <div className="border-t border-[var(--border-hairline)] pt-2 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
              1. Tap the <strong>Share</strong> button in Safari&apos;s toolbar.<br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.<br />
              3. Tap <strong>Add</strong> to launch Andes Admin full screen.
            </div>
          )}
        </aside>
      )}
    </>
  );
}
