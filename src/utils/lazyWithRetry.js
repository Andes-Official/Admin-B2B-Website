import { lazy } from "react";

const RELOAD_KEY = "andes_b2b_chunk_reload_at";
const RELOAD_COOLDOWN_MS = 15000;
export const DEPLOY_UPDATE_EVENT = "andes:deploy-update";

export function emitDeployUpdateEvent(detail = {}) {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(DEPLOY_UPDATE_EVENT, { detail }));
  } catch {
    // ignore
  }
}

export function isChunkLoadError(err) {
  const msg = String(err?.message || err || "");
  return (
    err?.name === "ChunkLoadError" ||
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /Unable to preload CSS/i.test(msg) ||
    /Loading chunk .* failed/i.test(msg)
  );
}

export function triggerSafeReload() {
  emitDeployUpdateEvent({ reason: "chunk_error" });
  try {
    const now = Date.now();
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
    if (now - last > RELOAD_COOLDOWN_MS) {
      window.sessionStorage.setItem(RELOAD_KEY, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    window.location.reload();
    return true;
  }
  return false;
}

export function lazyWithRetry(importer) {
  return lazy(async () => {
    try {
      return await importer();
    } catch (err) {
      if (isChunkLoadError(err)) {
        // One quick retry before reloading to absorb transient CDN/deploy blips
        await new Promise((r) => window.setTimeout(r, 400));
        try {
          return await importer();
        } catch (retryErr) {
          if (isChunkLoadError(retryErr) && triggerSafeReload()) {
            return new Promise(() => {});
          }
          throw retryErr;
        }
      }
      throw err;
    }
  });
}
