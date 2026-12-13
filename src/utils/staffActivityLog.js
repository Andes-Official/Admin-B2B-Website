import { collection, doc, getDocs, limit, orderBy, query, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase";

const ACTIVITY_CACHE_KEY = "andes_staff_activity_cache_v1";

function activityCol() {
  return collection(db, "b2b_admin_edits", "__staff_activity", "entries");
}

function shortDevice() {
  try {
    const ua = navigator.userAgent || "";
    const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
    const os = /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "Device";
    return `${browser} on ${os}`;
  } catch {
    return "Web";
  }
}

/**
 * Logs a staff/developer activity event (login, logout, wallet action, etc.) to Firestore.
 * Uses b2b_admin_edits/__staff_activity/entries (zero Cloud Function invocations).
 */
export async function logStaffActivity({
  action,
  portal = "b2b",
  details = "",
  role = "",
  emailOverride = "",
  nameOverride = "",
  uidOverride = "",
  metadata = null,
}) {
  try {
    const u = auth.currentUser;
    const email = emailOverride || u?.email || "";
    const uid = uidOverride || u?.uid || "";
    if (!email && !uid) return;
    const now = Date.now();
    const id = `act_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const entry = {
      id,
      action: String(action || "activity"),
      portal: String(portal || "b2b"),
      by: email || uid,
      byUid: uid,
      byName: nameOverride || u?.displayName || email.split("@")[0] || "",
      byRole: String(role || ""),
      details: String(details || "").slice(0, 300),
      device: shortDevice(),
      atMs: now,
      ...(metadata ? { metadata } : {}),
    };
    await setDoc(doc(activityCol(), id), entry);
    try {
      window.sessionStorage.removeItem(ACTIVITY_CACHE_KEY);
    } catch {
      // ignore
    }
  } catch (err) {
    console.warn("logStaffActivity skipped:", err?.message || err);
  }
}

/**
 * Reads the latest staff/developer activity entries (cached in sessionStorage unless force=true).
 */
export async function fetchStaffActivityLog({ force = false } = {}) {
  if (!force) {
    try {
      const raw = window.sessionStorage.getItem(ACTIVITY_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.entries)) return parsed.entries;
      }
    } catch {
      // ignore
    }
  }
  try {
    const snap = await getDocs(query(activityCol(), orderBy("atMs", "desc"), limit(200)));
    const entries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    try {
      window.sessionStorage.setItem(ACTIVITY_CACHE_KEY, JSON.stringify({ ts: Date.now(), entries }));
    } catch {
      // ignore
    }
    return entries;
  } catch (err) {
    console.warn("fetchStaffActivityLog warning:", err?.message || err);
    return [];
  }
}
