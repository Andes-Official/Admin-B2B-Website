import { lazy } from "react";

const RELOAD_KEY = "andes_b2b_chunk_reload_at";
const RELOAD_COOLDOWN_MS = 15000;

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
  try {
    const now = Date.now();
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
    if (now - last > RELOAD_COOLDOWN_MS) {
      window.sessionStorage.setItem(RELOAD_KEY, String(now));
      window.location.reload();
      return true;
    }
  } catch {
    // Ignore storage restriction and attempt reload anyway.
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
      if (isChunkLoadError(err) && triggerSafeReload()) {
        return new Promise(() => {});
      }
      throw err;
    }
  });
}
