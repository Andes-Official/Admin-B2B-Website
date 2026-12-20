// Dynamic loader for Google Maps JavaScript API.
// Loads ONLY when an API key is supplied via Firestore (`store_settings/live_tracking.googleMapsApiKey`)
// or `import.meta.env.VITE_GOOGLE_MAPS_API_KEY`. Never hardcode any API key here.

let currentKey = "";
let loadPromise = null;

export function resolveGoogleMapsApiKey(firestoreKey = "") {
  const fromDoc = String(firestoreKey || "").trim();
  if (fromDoc) return fromDoc;
  const fromEnv = String(import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "").trim();
  return fromEnv;
}

export function loadGoogleMaps(apiKey) {
  const key = String(apiKey || "").trim();
  if (!key) {
    return Promise.reject(new Error("NO_API_KEY"));
  }
  if (typeof window === "undefined") {
    return Promise.reject(new Error("NO_WINDOW"));
  }
  if (window.google?.maps?.Map && currentKey === key) {
    return Promise.resolve(window.google.maps);
  }
  if (loadPromise && currentKey === key) {
    return loadPromise;
  }

  // Remove any previously injected script for a different key
  const prevScript = document.getElementById("andes-google-maps-sdk");
  if (prevScript && currentKey !== key) {
    prevScript.remove();
    loadPromise = null;
  }

  currentKey = key;
  loadPromise = new Promise((resolve, reject) => {
    let settled = false;
    const prevAuthFailure = window.gm_authFailure;
    window.gm_authFailure = () => {
      if (typeof prevAuthFailure === "function") prevAuthFailure();
      if (!settled) {
        settled = true;
        loadPromise = null;
        reject(new Error("GOOGLE_MAPS_AUTH_FAILED"));
      }
    };

    const callbackName = `__andesGmapsReady_${Date.now()}`;
    window[callbackName] = () => {
      delete window[callbackName];
      if (!settled) {
        settled = true;
        if (window.google?.maps?.Map) {
          resolve(window.google.maps);
        } else {
          loadPromise = null;
          reject(new Error("GOOGLE_MAPS_INVALID"));
        }
      }
    };

    const script = document.createElement("script");
    script.id = "andes-google-maps-sdk";
    script.async = true;
    script.defer = true;
    const params = new URLSearchParams({
      key,
      v: "weekly",
      callback: callbackName,
    });
    script.src = `https://maps.googleapis.com/maps/api/js?${params.toString()}`;
    script.onerror = () => {
      delete window[callbackName];
      if (!settled) {
        settled = true;
        loadPromise = null;
        reject(new Error("GOOGLE_MAPS_SCRIPT_ERROR"));
      }
    };
    document.head.appendChild(script);

    window.setTimeout(() => {
      if (!settled) {
        settled = true;
        loadPromise = null;
        delete window[callbackName];
        reject(new Error("GOOGLE_MAPS_TIMEOUT"));
      }
    }, 15000);
  });

  return loadPromise;
}
