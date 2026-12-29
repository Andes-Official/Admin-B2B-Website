import { useEffect, useState } from "react";
import { FiAlertTriangle, FiChevronDown, FiX } from "react-icons/fi";
import { applyPreviewHeadMeta, isPortalPreviewHost } from "../../utils/portalEnv";

const CURRENT_BUILD_ID = typeof __APP_BUILD_ID__ !== "undefined" ? __APP_BUILD_ID__ : "dev";

export default function PreviewEnvBadge() {
  const isPreview = isPortalPreviewHost();
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (isPreview) {
      applyPreviewHeadMeta("Andes Admin & B2B Portal");
    }
  }, [isPreview]);

  if (!isPreview || dismissed) return null;

  const host = typeof window !== "undefined" ? window.location.hostname : "";

  return (
    <div
      className="admin-preview-badge console-font fixed bottom-[calc(76px+env(safe-area-inset-bottom,0px))] right-3 z-[45] flex flex-col items-end gap-2 lg:bottom-4 lg:right-4"
      aria-live="polite"
    >
      {open && (
        <div
          role="dialog"
          aria-label="Preview environment details"
          className="w-[268px] rounded-2xl border border-white/15 bg-[#121214] p-3.5 text-zinc-100 shadow-[0_20px_54px_rgba(0,0,0,0.68)]"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.07em] text-amber-400">
              <FiAlertTriangle size={13} className="shrink-0" />
              <span>Preview Environment</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Collapse preview details"
              className="rounded-md p-1 text-zinc-400 transition hover:bg-white/10 hover:text-white"
            >
              <FiChevronDown size={14} />
            </button>
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-zinc-300">
            Preview branch. Changes write to the live Andes database.
          </p>
          <div className="mt-2.5 space-y-1.5 rounded-xl border border-white/10 bg-[#09090b] px-2.5 py-2 text-[10.5px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">Host</span>
              <span className="truncate font-mono font-medium text-zinc-100" title={host}>
                {host || "unknown"}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500">Build</span>
              <span className="font-mono font-medium text-white">{CURRENT_BUILD_ID}</span>
            </div>
          </div>
          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              onClick={() => setDismissed(true)}
              aria-label="Hide preview badge for this session"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:bg-white/15 hover:text-white"
            >
              <FiX size={12} />
              Hide
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Preview environment indicator, click for details"
        className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-[#121214] px-3 py-1.5 text-[11px] font-semibold tracking-[0.04em] text-zinc-100 shadow-[0_12px_32px_rgba(0,0,0,0.55)] transition hover:border-white/30 hover:bg-[#18181b] active:scale-95"
      >
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-400" />
        </span>
        <span>PREVIEW</span>
        <span className="text-zinc-500" aria-hidden="true">·</span>
        <span className="text-zinc-300">Live DB</span>
      </button>
    </div>
  );
}
