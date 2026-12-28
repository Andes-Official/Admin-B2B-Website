import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiCompass,
  FiGlobe,
  FiLayers,
  FiLock,
  FiMapPin,
  FiPlus,
  FiPower,
  FiSave,
  FiSearch,
  FiSliders,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { RollingNumber, StatusPill } from "../components/ui";
import IndiaMaharashtraMap from "../components/ServiceCoverage/IndiaMaharashtraMap";
import { isSuperAdminEmail } from "../config/adminTabs";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db } from "../firebase";
import { logStaffActivity } from "../utils/staffActivityLog";
import { ALL_PUNE_AREAS, STORE_HQ } from "../utils/puneAreas";

// Additional Pune localities (High-Demand South/East + Upcoming North/West/East zones)
// so every Pune area appears on the live map with accurate coordinates & pincodes.
const EXTRA_PUNE_COVERAGE_CATALOG = [
  // South & Southeast Pune (commonly high-demand / populated zones)
  { name: "Ambegaon Budruk", lat: 18.4488, lng: 73.8415, pincode: "411046", aliases: ["Ambegaon Bk"] },
  { name: "Vadgaon Budruk", lat: 18.4638, lng: 73.8226, pincode: "411041", aliases: ["Vadgaon Bk"] },
  { name: "Narhe", lat: 18.4455, lng: 73.8235, pincode: "411041", aliases: [] },
  { name: "Dhayari", lat: 18.4468, lng: 73.8095, pincode: "411041", aliases: [] },
  { name: "Dhankawadi", lat: 18.4662, lng: 73.8548, pincode: "411043", aliases: [] },
  { name: "Balaji Nagar", lat: 18.4642, lng: 73.8585, pincode: "411043", aliases: [] },
  { name: "Katraj", lat: 18.4529, lng: 73.8652, pincode: "411046", aliases: [] },
  { name: "Bibwewadi", lat: 18.4748, lng: 73.8655, pincode: "411037", aliases: ["Bibvewadi"] },
  { name: "Market Yard", lat: 18.4865, lng: 73.8682, pincode: "411037", aliases: [] },
  { name: "Gultekdi", lat: 18.4912, lng: 73.8695, pincode: "411037", aliases: ["Gultekadi"] },
  { name: "Kondhwa", lat: 18.4695, lng: 73.8892, pincode: "411048", aliases: [] },
  { name: "Yewalewadi", lat: 18.4382, lng: 73.8902, pincode: "411048", aliases: [] },
  { name: "Wanowrie", lat: 18.4865, lng: 73.8998, pincode: "411040", aliases: ["Wanowri", "Wanwadi"] },
  { name: "Undri", lat: 18.4565, lng: 73.9092, pincode: "411060", aliases: [] },
  { name: "Mohammed Wadi", lat: 18.4775, lng: 73.9145, pincode: "411060", aliases: ["Mohammadwadi", "Mohammedwadi"] },
  { name: "Pisoli", lat: 18.4472, lng: 73.9012, pincode: "411060", aliases: [] },
  { name: "Sahakar Nagar", lat: 18.4855, lng: 73.8512, pincode: "411009", aliases: [] },
  { name: "Parvati Paytha", lat: 18.4958, lng: 73.8485, pincode: "411009", aliases: [] },
  // Popular Pune zones (Inactive / Upcoming expansion)
  { name: "Baner", lat: 18.5590, lng: 73.7868, pincode: "411045", aliases: [] },
  { name: "Balewadi", lat: 18.5762, lng: 73.7798, pincode: "411045", aliases: [] },
  { name: "Aundh", lat: 18.5580, lng: 73.8075, pincode: "411007", aliases: [] },
  { name: "Pashan", lat: 18.5415, lng: 73.7925, pincode: "411021", aliases: [] },
  { name: "Wakad", lat: 18.5988, lng: 73.7625, pincode: "411057", aliases: [] },
  { name: "Hinjewadi", lat: 18.5913, lng: 73.7389, pincode: "411057", aliases: [] },
  { name: "Viman Nagar", lat: 18.5679, lng: 73.9143, pincode: "411014", aliases: [] },
  { name: "Kalyani Nagar", lat: 18.5463, lng: 73.9033, pincode: "411006", aliases: [] },
  { name: "Koregaon Park", lat: 18.5362, lng: 73.8940, pincode: "411001", aliases: [] },
  { name: "Kharadi", lat: 18.5515, lng: 73.9475, pincode: "411014", aliases: [] },
  { name: "Hadapsar", lat: 18.5089, lng: 73.9260, pincode: "411028", aliases: [] },
  { name: "Camp", lat: 18.5132, lng: 73.8785, pincode: "411001", aliases: [] },
  { name: "Swargate", lat: 18.5018, lng: 73.8636, pincode: "411042", aliases: [] },
  { name: "Pimple Saudagar", lat: 18.5985, lng: 73.7975, pincode: "411027", aliases: [] },
];

const DEFAULT_HD_TITLE = "High Demand";
const DEFAULT_HD_MESSAGE =
  "We're seeing very high demand in your area and can't take new orders there right now. Please try another address, or check back soon.";

function normalizeKey(v) {
  return String(v || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function compactKey(v) {
  return normalizeKey(v).replace(/\s+/g, "");
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function containsAreaWords(words, locality) {
  const target = compactKey(locality);
  if (!target) return false;
  for (let i = 0; i < words.length; i += 1) {
    let joined = "";
    for (let j = i; j < words.length && joined.length < target.length; j += 1) {
      joined += words[j];
      if (joined === target) return true;
    }
  }
  return false;
}

const PUNE_TILE_THEMES = {
  dark: {
    label: "Dark",
    baseUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    refUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
    attribution: "&copy; Esri, HERE, Garmin, OpenStreetMap",
    maxZoom: 16,
  },
  street: {
    label: "Street",
    baseUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    refUrl: null,
    attribution: "&copy; Esri, HERE, Garmin, OpenStreetMap",
    maxZoom: 19,
  },
  satellite: {
    label: "Satellite",
    baseUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    refUrl: "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    attribution: "&copy; Esri, Maxar, Earthstar Geographics",
    maxZoom: 19,
  },
};

export default function AdminServiceCoverage() {
  const { client, logout } = useHostelAuth();
  const [isMobileOpen, setIsMobileOpen] = useState(false);

  // Strict Admin-Only Check
  const hasStrictAdminAccess = Boolean(
    client && (isSuperAdminEmail(client) || client.role === "admin" || client.adminPermissions === true)
  );

  // Live Firestore State
  const [storeConfig, setStoreConfig] = useState(null);
  const [activeDeliveryAreas, setActiveDeliveryAreas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // UI State
  const [viewMode, setViewMode] = useState("split"); // 'split' | 'india' | 'pune'
  const [mapTheme, setMapTheme] = useState("dark"); // 'dark' | 'street' | 'satellite'
  const [statusFilter, setStatusFilter] = useState("all"); // 'all' | 'active' | 'high_demand' | 'inactive'
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedAreaName, setSelectedAreaName] = useState(null);

  // Editable Global Controls
  const [hdEnabled, setHdEnabled] = useState(true);
  const [hdMode, setHdMode] = useState("log");
  const [hdTitle, setHdTitle] = useState(DEFAULT_HD_TITLE);
  const [hdMessage, setHdMessage] = useState(DEFAULT_HD_MESSAGE);
  const [serviceRadiusKm, setServiceRadiusKm] = useState(10);
  const [isAcceptingOrders, setIsAcceptingOrders] = useState(true);
  const [instantEnabled, setInstantEnabled] = useState(true);
  const [subscriptionsEnabled, setSubscriptionsEnabled] = useState(true);
  const [outOfServiceMsg, setOutOfServiceMsg] = useState("");

  // Quick Add Custom Area / Pincode
  const [customInput, setCustomInput] = useState("");
  const [customPincode, setCustomPincode] = useState("");
  const [customTarget, setCustomTarget] = useState("high_demand"); // 'active' | 'high_demand'

  // Live Address Tester
  const [testQuery, setTestQuery] = useState("");

  // Leaflet Map Refs
  const mapContainerRef = useRef(null);
  const leafletMapRef = useRef(null);
  const tileLayersRef = useRef([]);
  const layerGroupRef = useRef(null);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? "" : prev)), 3600);
  };

  useEffect(() => {
    if (!hasStrictAdminAccess) {
      setLoading(false);
      return;
    }

    const unsubCfg = onSnapshot(
      doc(db, "store_settings", "config"),
      (snap) => {
        const d = snap.exists() ? snap.data() || {} : {};
        setStoreConfig(d);
        const hd = d.high_demand_areas && typeof d.high_demand_areas === "object" ? d.high_demand_areas : {};
        setHdEnabled(hd.enabled !== false);
        setHdMode(String(hd.mode || "log").toLowerCase() === "cancel" ? "cancel" : "log");
        setHdTitle(String(hd.title || "").trim() || DEFAULT_HD_TITLE);
        setHdMessage(String(hd.message || "").trim() || DEFAULT_HD_MESSAGE);
        const rad = Number(d.service_radius_km);
        setServiceRadiusKm(Number.isFinite(rad) && rad > 0 ? rad : 10);
        setIsAcceptingOrders(d.is_accepting_orders !== false);
        setInstantEnabled(d.instant_enabled !== false);
        setSubscriptionsEnabled(d.subscriptions_enabled !== false);
        setOutOfServiceMsg(
          String(d.out_of_service_message || "").trim() ||
            "Sorry, we do not deliver to this area yet. Please choose an address closer to us, or check back soon."
        );
        setLoading(false);
      },
      (err) => {
        setErrorMsg(err?.message || "Failed to load store_settings/config.");
        setLoading(false);
      }
    );

    const unsubLayout = onSnapshot(
      doc(db, "dark_store_config", "layout"),
      (snap) => {
        const d = snap.exists() ? snap.data() || {} : {};
        const areas = Array.isArray(d.deliveryAreas)
          ? d.deliveryAreas.map((a) => String(a || "").trim()).filter(Boolean)
          : [];
        setActiveDeliveryAreas(areas);
      },
      () => {}
    );

    return () => {
      unsubCfg();
      unsubLayout();
    };
  }, [hasStrictAdminAccess]);

  const rawHdLocalities = useMemo(() => {
    const hd = storeConfig?.high_demand_areas;
    return Array.isArray(hd?.localities)
      ? hd.localities.map((x) => String(x || "").trim()).filter(Boolean)
      : [];
  }, [storeConfig]);

  const rawHdPincodes = useMemo(() => {
    const hd = storeConfig?.high_demand_areas;
    return Array.isArray(hd?.pincodes)
      ? hd.pincodes.map((x) => String(x || "").trim()).filter((p) => /^\d{6}$/.test(p))
      : [];
  }, [storeConfig]);

  // Unified Pune Areas Model with live status classification
  const unifiedAreas = useMemo(() => {
    const activeSet = new Set(activeDeliveryAreas.map(compactKey));
    const hdLocSet = new Set(rawHdLocalities.map(compactKey));
    const hdPinSet = new Set(rawHdPincodes);
    const storeLat = Number(storeConfig?.store_lat) || STORE_HQ.lat;
    const storeLng = Number(storeConfig?.store_lng) || STORE_HQ.lng;

    const seen = new Map();
    const addEntry = (entry) => {
      const k = compactKey(entry.name);
      if (!k || seen.has(k)) return;
      const dist =
        Number.isFinite(entry.lat) && Number.isFinite(entry.lng)
          ? Number(haversineKm(storeLat, storeLng, entry.lat, entry.lng).toFixed(1))
          : null;

      const allNames = [entry.name, ...(entry.aliases || [])];
      const isHdByLoc = allNames.some((n) => hdLocSet.has(compactKey(n)));
      const isHdByPin = Boolean(entry.pincode && hdPinSet.has(entry.pincode));
      const isActive = activeSet.has(k);

      let status = "inactive";
      if (isHdByLoc || (isHdByPin && !isActive)) {
        status = "high_demand";
      } else if (isActive) {
        status = "active";
      }

      seen.set(k, {
        ...entry,
        distanceKm: dist,
        status,
        isHdByLoc,
        isHdByPin,
      });
    };

    ALL_PUNE_AREAS.forEach((a) => addEntry(a));
    EXTRA_PUNE_COVERAGE_CATALOG.forEach((a) => addEntry(a));

    // Include any custom active areas not in static catalog
    activeDeliveryAreas.forEach((name) => {
      addEntry({ name, lat: null, lng: null, pincode: "", aliases: [] });
    });

    // Include any custom high-demand localities not already matched as alias
    const allKnownAliasKeys = new Set();
    for (const item of seen.values()) {
      allKnownAliasKeys.add(compactKey(item.name));
      (item.aliases || []).forEach((al) => allKnownAliasKeys.add(compactKey(al)));
    }
    rawHdLocalities.forEach((loc) => {
      if (!allKnownAliasKeys.has(compactKey(loc))) {
        addEntry({ name: loc, lat: null, lng: null, pincode: "", aliases: [] });
      }
    });

    const rank = { active: 0, high_demand: 1, inactive: 2 };
    return Array.from(seen.values()).sort(
      (a, b) => rank[a.status] - rank[b.status] || a.name.localeCompare(b.name)
    );
  }, [activeDeliveryAreas, rawHdLocalities, rawHdPincodes, storeConfig]);

  const counts = useMemo(() => {
    let active = 0;
    let highDemand = 0;
    let inactive = 0;
    unifiedAreas.forEach((a) => {
      if (a.status === "active") active += 1;
      else if (a.status === "high_demand") highDemand += 1;
      else inactive += 1;
    });
    return { active, highDemand, inactive, total: unifiedAreas.length };
  }, [unifiedAreas]);

  const filteredAreas = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return unifiedAreas.filter((a) => {
      if (statusFilter !== "all" && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        String(a.pincode || "").includes(q) ||
        (a.aliases || []).some((al) => al.toLowerCase().includes(q))
      );
    });
  }, [unifiedAreas, statusFilter, searchTerm]);

  const selectedArea = useMemo(
    () => unifiedAreas.find((a) => a.name === selectedAreaName) || null,
    [unifiedAreas, selectedAreaName]
  );

  // Initialize & Sync Pune Leaflet Map
  useEffect(() => {
    if (!hasStrictAdminAccess || viewMode === "india" || !mapContainerRef.current) return;

    if (!leafletMapRef.current) {
      const map = L.map(mapContainerRef.current, {
        center: [STORE_HQ.lat, STORE_HQ.lng],
        zoom: 12,
        zoomControl: true,
      });
      leafletMapRef.current = map;
      layerGroupRef.current = L.layerGroup().addTo(map);
    }

    const map = leafletMapRef.current;

    // Apply selected zero-API-key basemap (Esri Dark Gray Canvas / Street / Satellite)
    tileLayersRef.current.forEach((tl) => {
      try {
        map.removeLayer(tl);
      } catch {}
    });
    const theme = PUNE_TILE_THEMES[mapTheme] || PUNE_TILE_THEMES.dark;
    const nextTiles = [
      L.tileLayer(theme.baseUrl, {
        attribution: theme.attribution,
        maxZoom: theme.maxZoom,
      }).addTo(map),
    ];
    if (theme.refUrl) {
      nextTiles.push(
        L.tileLayer(theme.refUrl, {
          maxZoom: theme.maxZoom,
          opacity: 0.9,
        }).addTo(map)
      );
    }
    nextTiles.forEach((tl) => tl.bringToBack());
    tileLayersRef.current = nextTiles;

    const group = layerGroupRef.current;
    group.clearLayers();

    const hqLat = Number(storeConfig?.store_lat) || STORE_HQ.lat;
    const hqLng = Number(storeConfig?.store_lng) || STORE_HQ.lng;

    // Serviceable radius circle around HQ
    L.circle([hqLat, hqLng], {
      radius: Number(serviceRadiusKm || 10) * 1000,
      color: "#059669",
      weight: 2,
      dashArray: "6 6",
      fillColor: "#10b981",
      fillOpacity: 0.05,
    }).addTo(group);

    // HQ Marker
    const hqIcon = L.divIcon({
      className: "andes-hq-pin",
      html: `<div style="display:flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:999px;background:#0f172a;border:2.5px solid #38bdf8;color:#7dd3fc;font-weight:900;font-size:11px;box-shadow:0 4px 12px rgba(0,0,0,0.35);">HQ</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    L.marker([hqLat, hqLng], { icon: hqIcon })
      .bindTooltip(`<b>Andes Dark Store HQ</b><br/>Radius: ${serviceRadiusKm} km`, { direction: "top" })
      .addTo(group);

    // Plot each Pune area as color-coded interactive circle marker
    unifiedAreas.forEach((area) => {
      if (!Number.isFinite(area.lat) || !Number.isFinite(area.lng)) return;
      const isSelected = area.name === selectedAreaName;
      const palette =
        area.status === "active"
          ? { color: "#047857", fill: "#10b981", label: "Active" }
          : area.status === "high_demand"
            ? { color: "#be123c", fill: "#f43f5e", label: "High Demand (Blocked)" }
            : { color: "#475569", fill: "#94a3b8", label: "Inactive" };

      const marker = L.circleMarker([area.lat, area.lng], {
        radius: isSelected ? 12 : area.status === "active" ? 9 : 8,
        color: isSelected ? "#0f172a" : palette.color,
        weight: isSelected ? 3 : 2,
        fillColor: palette.fill,
        fillOpacity: area.status === "inactive" ? 0.55 : 0.85,
      });

      marker.bindTooltip(
        `<div style="font-family:DM Sans,sans-serif;font-size:12px;">
          <b>${area.name}</b>${area.pincode ? ` (${area.pincode})` : ""}<br/>
          <span style="color:${palette.color};font-weight:700;">${palette.label}</span>
          ${area.distanceKm != null ? ` · ${area.distanceKm} km from HQ` : ""}
        </div>`,
        { direction: "top", offset: [0, -6] }
      );
      marker.on("click", () => {
        setSelectedAreaName(area.name);
      });
      marker.addTo(group);
    });

    setTimeout(() => {
      map.invalidateSize();
    }, 80);
  }, [hasStrictAdminAccess, viewMode, mapTheme, unifiedAreas, serviceRadiusKm, selectedAreaName, storeConfig]);

  useEffect(() => {
    return () => {
      if (leafletMapRef.current) {
        leafletMapRef.current.remove();
        leafletMapRef.current = null;
        tileLayersRef.current = [];
        layerGroupRef.current = null;
      }
    };
  }, [viewMode]);

  // Pan map when selecting an area
  useEffect(() => {
    if (selectedArea && Number.isFinite(selectedArea.lat) && Number.isFinite(selectedArea.lng) && leafletMapRef.current) {
      leafletMapRef.current.flyTo([selectedArea.lat, selectedArea.lng], 13, { duration: 0.45 });
    }
  }, [selectedArea]);

  // Update a single area's status (Active <-> High Demand <-> Inactive) live in Firebase
  const handleSetAreaStatus = async (area, nextStatus) => {
    if (!hasStrictAdminAccess || saving) return;
    setSaving(true);
    setErrorMsg("");
    try {
      const targetKey = compactKey(area.name);
      const aliasKeys = new Set([targetKey, ...(area.aliases || []).map(compactKey)]);

      // 1. Compute next deliveryAreas (dark_store_config/layout)
      let nextDeliveryAreas = activeDeliveryAreas.filter((n) => compactKey(n) !== targetKey);
      if (nextStatus === "active") {
        nextDeliveryAreas = [...nextDeliveryAreas, area.name];
      }

      // 2. Compute next high_demand_areas (store_settings/config)
      let nextHdLocalities = rawHdLocalities.filter((l) => !aliasKeys.has(compactKey(l)));
      let nextHdPincodes = [...rawHdPincodes];

      if (nextStatus === "high_demand") {
        nextHdLocalities = [...nextHdLocalities, area.name];
        if (area.pincode && /^\d{6}$/.test(area.pincode) && !nextHdPincodes.includes(area.pincode)) {
          // Only auto-add pincode if no other active area shares that same pincode
          const sharedWithActive = unifiedAreas.some(
            (other) =>
              other.name !== area.name &&
              other.status === "active" &&
              other.pincode === area.pincode
          );
          if (!sharedWithActive) {
            nextHdPincodes.push(area.pincode);
          }
        }
      } else if (area.pincode) {
        // Remove pincode from high-demand list if no remaining high-demand area uses it
        const stillUsedByHd = unifiedAreas.some(
          (other) =>
            other.name !== area.name &&
            other.status === "high_demand" &&
            other.pincode === area.pincode
        );
        if (!stillUsedByHd) {
          nextHdPincodes = nextHdPincodes.filter((p) => p !== area.pincode);
        }
      }

      await Promise.all([
        setDoc(
          doc(db, "dark_store_config", "layout"),
          {
            deliveryAreas: nextDeliveryAreas,
            updatedAt: serverTimestamp(),
            updatedBy: client?.email || client?.uid || "admin",
          },
          { merge: true }
        ),
        setDoc(
          doc(db, "store_settings", "config"),
          {
            active_delivery_areas: nextDeliveryAreas,
            high_demand_areas: {
              ...(storeConfig?.high_demand_areas || {}),
              enabled: hdEnabled,
              mode: hdMode,
              title: hdTitle.trim() || DEFAULT_HD_TITLE,
              message: hdMessage.trim() || DEFAULT_HD_MESSAGE,
              localities: nextHdLocalities,
              pincodes: nextHdPincodes,
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      const labelMap = {
        active: "Active (accepting orders)",
        high_demand: "High Demand (blocked)",
        inactive: "Inactive",
      };
      logStaffActivity({
        action: "service_coverage_updated",
        details: `Set area "${area.name}" to ${nextStatus}`,
        metadata: { area: area.name, status: nextStatus },
      });
      showToast(`${area.name} set to ${labelMap[nextStatus]}`);
    } catch (err) {
      setErrorMsg(err?.message || "Failed to update area status.");
    } finally {
      setSaving(false);
    }
  };

  // Add custom locality or pincode
  const handleAddCustomZone = async (e) => {
    e.preventDefault();
    const cleanName = customInput.trim();
    const cleanPin = customPincode.trim();
    if (!cleanName && !/^\d{6}$/.test(cleanPin)) {
      setErrorMsg("Enter a locality name or a valid 6-digit Pune pincode.");
      return;
    }
    setSaving(true);
    setErrorMsg("");
    try {
      if (customTarget === "active") {
        if (!cleanName) {
          setErrorMsg("Enter an area name to activate it.");
          setSaving(false);
          return;
        }
        const exists = activeDeliveryAreas.some((a) => compactKey(a) === compactKey(cleanName));
        const nextAreas = exists ? activeDeliveryAreas : [...activeDeliveryAreas, cleanName];
        await Promise.all([
          setDoc(
            doc(db, "dark_store_config", "layout"),
            { deliveryAreas: nextAreas, updatedAt: serverTimestamp() },
            { merge: true }
          ),
          setDoc(
            doc(db, "store_settings", "config"),
            { active_delivery_areas: nextAreas, updatedAt: serverTimestamp() },
            { merge: true }
          ),
        ]);
        showToast(`Added "${cleanName}" to Active Pune Areas`);
        logStaffActivity({
          action: "service_coverage_added",
          details: `Added active Pune area "${cleanName}"`,
          metadata: { area: cleanName, target: "active" },
        });
      } else {
        const nextLocs =
          cleanName && !rawHdLocalities.some((l) => compactKey(l) === compactKey(cleanName))
            ? [...rawHdLocalities, cleanName]
            : rawHdLocalities;
        const nextPins =
          /^\d{6}$/.test(cleanPin) && !rawHdPincodes.includes(cleanPin)
            ? [...rawHdPincodes, cleanPin]
            : rawHdPincodes;
        await setDoc(
          doc(db, "store_settings", "config"),
          {
            high_demand_areas: {
              ...(storeConfig?.high_demand_areas || {}),
              enabled: hdEnabled,
              mode: hdMode,
              title: hdTitle.trim() || DEFAULT_HD_TITLE,
              message: hdMessage.trim() || DEFAULT_HD_MESSAGE,
              localities: nextLocs,
              pincodes: nextPins,
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        logStaffActivity({
          action: "high_demand_zone_added",
          details: `Added ${[cleanName, cleanPin].filter(Boolean).join(" / ")} to High Demand blocklist`,
          metadata: { name: cleanName, pincode: cleanPin },
        });
        showToast(`Added ${[cleanName, cleanPin].filter(Boolean).join(" / ")} to High Demand blocklist`);
      }
      setCustomInput("");
      setCustomPincode("");
    } catch (err) {
      setErrorMsg(err?.message || "Could not add custom zone.");
    } finally {
      setSaving(false);
    }
  };

  // Remove a pincode directly from high_demand_areas.pincodes
  const handleRemoveHdPincode = async (pin) => {
    if (!hasStrictAdminAccess || saving) return;
    setSaving(true);
    try {
      const nextPins = rawHdPincodes.filter((p) => p !== pin);
      await setDoc(
        doc(db, "store_settings", "config"),
        {
          high_demand_areas: {
            ...(storeConfig?.high_demand_areas || {}),
            pincodes: nextPins,
          },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(`Removed pincode ${pin} from High Demand blocklist`);
      logStaffActivity({
        action: "high_demand_zone_removed",
        details: `Removed pincode ${pin} from High Demand blocklist`,
        metadata: { pincode: pin },
      });
    } catch (err) {
      setErrorMsg(err?.message || "Failed to remove pincode.");
    } finally {
      setSaving(false);
    }
  };

  // Save Global Availability & High-Demand Settings
  const handleSaveGlobalSettings = async (e) => {
    e?.preventDefault?.();
    if (!hasStrictAdminAccess || saving) return;
    setSaving(true);
    setErrorMsg("");
    try {
      const cleanRadius = Math.max(1, Math.min(50, Number(serviceRadiusKm) || 10));
      await setDoc(
        doc(db, "store_settings", "config"),
        {
          is_accepting_orders: Boolean(isAcceptingOrders),
          instant_enabled: Boolean(instantEnabled),
          subscriptions_enabled: Boolean(subscriptionsEnabled),
          service_radius_km: cleanRadius,
          out_of_service_message: outOfServiceMsg.trim(),
          high_demand_areas: {
            ...(storeConfig?.high_demand_areas || {}),
            enabled: Boolean(hdEnabled),
            mode: hdMode,
            title: hdTitle.trim() || DEFAULT_HD_TITLE,
            message: hdMessage.trim() || DEFAULT_HD_MESSAGE,
            localities: rawHdLocalities,
            pincodes: rawHdPincodes,
          },
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      showToast("Saved global availability & high-demand settings live across app & website");
      logStaffActivity({
        action: "global_settings_updated",
        details: `Saved global coverage settings (accepting: ${isAcceptingOrders}, instant: ${instantEnabled}, subs: ${subscriptionsEnabled}, radius: ${cleanRadius}km)`,
        metadata: { isAcceptingOrders, instantEnabled, subscriptionsEnabled, radiusKm: cleanRadius, hdEnabled },
      });
    } catch (err) {
      setErrorMsg(err?.message || "Failed to save global settings.");
    } finally {
      setSaving(false);
    }
  };

  // Live Address / Pincode Test Result (exact mirror of service_area.dart)
  const testResult = useMemo(() => {
    const q = testQuery.trim();
    if (!q) return null;
    if (!isAcceptingOrders) {
      return {
        status: "blocked",
        badge: "Paused Globally",
        detail: "Master ordering switch (is_accepting_orders) is currently OFF.",
      };
    }
    const pins = q.match(/(?<!\d)\d{6}(?!\d)/g) || [];
    const words = normalizeKey(q).split(" ").filter(Boolean);

    if (hdEnabled) {
      const hitPin = pins.find((p) => rawHdPincodes.includes(p));
      const hitLoc = rawHdLocalities.find((l) => containsAreaWords(words, l));
      if (hitPin || hitLoc) {
        return {
          status: "high_demand",
          badge: hdTitle || DEFAULT_HD_TITLE,
          detail: `Blocked by ${hitPin ? `pincode ${hitPin}` : `locality "${hitLoc}"`}. Customer sees: "${hdMessage}"`,
        };
      }
    }

    const activeHit = unifiedAreas.find(
      (a) =>
        a.status === "active" &&
        (containsAreaWords(words, a.name) || (a.pincode && pins.includes(a.pincode)))
    );
    if (activeHit) {
      return {
        status: "active",
        badge: "Serviceable · Active",
        detail: `Matched active Pune zone "${activeHit.name}"${activeHit.pincode ? ` (${activeHit.pincode})` : ""}. Orders allowed.`,
      };
    }

    return {
      status: "inactive",
      badge: "Not in Active Zones",
      detail: `Not matched to an active Pune zone. Customer sees out-of-service message if beyond ${serviceRadiusKm} km HQ radius.`,
    };
  }, [testQuery, isAcceptingOrders, hdEnabled, rawHdPincodes, rawHdLocalities, hdTitle, hdMessage, unifiedAreas, serviceRadiusKm]);

  if (!hasStrictAdminAccess) {
    return (
      <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
        <AdminSidebar activeTab="serviceCoverage" user={client} onLogout={logout} isMobileOpen={isMobileOpen} setIsMobileOpen={setIsMobileOpen} />
        <main className="flex min-h-screen min-w-0 flex-1 items-center justify-center p-6 lg:pl-[var(--admin-rail-w,212px)]">
          <div className="console-card max-w-md p-8 text-center">
            <div
              className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full border"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              <FiLock size={22} />
            </div>
            <h1 className="font-display text-lg font-bold text-[var(--text-primary)]">Admin Permissions Required</h1>
            <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              Service Coverage &amp; High-Demand Controls directly affect live ordering on the User App and Website. Only admins can access this page.
            </p>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="serviceCoverage"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileOpen}
        setIsMobileOpen={setIsMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="India → Pune Service Coverage"
          subtitle="Live Firebase control center for active Pune areas, Paused · High Demand zones, and global availability across App & Website."
          hideStoreSwitcher
          onMenuClick={() => setIsMobileOpen(true)}
          actions={(
            <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-[11.5px] font-medium">
              {[
                { id: "split", label: "Split", icon: FiLayers },
                { id: "india", label: "India", icon: FiGlobe },
                { id: "pune", label: "Pune", icon: FiCompass },
              ].map((m) => {
                const Icon = m.icon;
                const active = viewMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setViewMode(m.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-colors ${
                      active
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)] font-semibold"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon size={12.5} />
                    <span className="hidden sm:inline">{m.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        />

        {/* Hairline KPI Hero Band */}
        <section className="console-hero-aura console-band mt-2 border-t border-[var(--border-hairline)]">
          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] lg:grid-cols-5 lg:divide-y-0">
            <div className="px-4 py-3.5 lg:px-5 lg:py-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-emerald-fg)" }}>
                Active Pune Areas
              </p>
              <p className="tabular font-display mt-1.5 text-[24px] font-bold leading-none text-[var(--text-primary)]">
                <RollingNumber value={counts.active} />
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">Live on App, Web &amp; Racks</p>
            </div>
            <div className="px-4 py-3.5 lg:px-5 lg:py-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-amber-fg)" }}>
                Paused · High Demand
              </p>
              <p className="tabular font-display mt-1.5 text-[24px] font-bold leading-none" style={{ color: "var(--sem-amber-fg)" }}>
                <RollingNumber value={counts.highDemand} />
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">{rawHdPincodes.length} paused pincodes</p>
            </div>
            <div className="px-4 py-3.5 lg:px-5 lg:py-4">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                Off / Upcoming
              </p>
              <p className="tabular font-display mt-1.5 text-[24px] font-bold leading-none text-[var(--text-secondary)]">
                <RollingNumber value={counts.inactive} />
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">Ready to activate anytime</p>
            </div>
            <div className="px-4 py-3.5 lg:px-5 lg:py-4">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  HQ Radius
                </p>
                <span
                  className="rounded-full border px-1.5 py-0.5 text-[9.5px] font-semibold"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  10km backstop
                </span>
              </div>
              <p className="tabular font-display mt-1.5 text-[24px] font-bold leading-none text-[var(--text-primary)]">
                {serviceRadiusKm} km
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">Hard-capped server-side</p>
            </div>
            <div className="col-span-2 px-4 py-3.5 lg:col-span-1 lg:px-5 lg:py-4">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                  Live Ordering
                </p>
                <StatusPill tone="violet" label="Admin Only" size="xs" />
              </div>
              <p
                className="font-display mt-1.5 text-[24px] font-bold leading-none"
                style={{ color: isAcceptingOrders ? "var(--sem-emerald-fg)" : "var(--sem-rose-fg)" }}
              >
                {isAcceptingOrders ? "OPEN" : "PAUSED"}
              </p>
              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                Instant: {instantEnabled ? "ON" : "OFF"} · Plans: {subscriptionsEnabled ? "ON" : "OFF"}
              </p>
            </div>
          </div>
        </section>

        <div className="mx-auto w-full max-w-[1600px] space-y-5 px-4 py-5 lg:px-6">
          {toastMsg && (
            <div
              className="flex items-center justify-between rounded-lg border px-3.5 py-2 text-xs font-medium"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              <span className="inline-flex items-center gap-2">
                <FiCheckCircle size={14} /> {toastMsg}
              </span>
              <button type="button" onClick={() => setToastMsg("")} aria-label="Dismiss notification">
                <FiX size={14} />
              </button>
            </div>
          )}
          {errorMsg && (
            <div
              className="flex items-center justify-between rounded-lg border px-3.5 py-2 text-xs font-medium"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              <span className="inline-flex items-center gap-2">
                <FiAlertTriangle size={14} /> {errorMsg}
              </span>
              <button type="button" onClick={() => setErrorMsg("")} aria-label="Dismiss error">
                <FiX size={14} />
              </button>
            </div>
          )}

          {/* Interactive Map Stage */}
          <div
            className={`grid gap-4 ${
              viewMode === "split" ? "grid-cols-1 xl:grid-cols-12" : "grid-cols-1"
            }`}
          >
            {(viewMode === "split" || viewMode === "india") && (
              <div className={viewMode === "split" ? "xl:col-span-5" : ""}>
                <IndiaMaharashtraMap
                  activeCount={counts.active}
                  highDemandCount={counts.highDemand}
                  inactiveCount={counts.inactive}
                  serviceRadiusKm={serviceRadiusKm}
                  compact={viewMode === "split"}
                  onSelectPune={() => setViewMode("pune")}
                />
              </div>
            )}

            {(viewMode === "split" || viewMode === "pune") && (
              <div
                className={`console-card flex flex-col overflow-hidden p-0 ${
                  viewMode === "split" ? "xl:col-span-7" : ""
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <FiMapPin style={{ color: "var(--accent)" }} size={14} />
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      Pune Live Coverage Map
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">Click any dot to manage zone</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium">
                    <span className="inline-flex items-center gap-1.5" style={{ color: "var(--sem-emerald-fg)" }}>
                      <span className="h-2 w-2 rounded-full bg-emerald-500" /> Active
                    </span>
                    <span className="inline-flex items-center gap-1.5" style={{ color: "var(--sem-rose-fg)" }}>
                      <span className="h-2 w-2 rounded-full bg-rose-500" /> High Demand
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                      <span className="h-2 w-2 rounded-full bg-slate-400" /> Inactive
                    </span>
                    <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[10.5px]">
                      {Object.entries(PUNE_TILE_THEMES).map(([k, cfg]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setMapTheme(k)}
                          className={`rounded-md px-2 py-0.5 font-semibold transition-colors ${
                            mapTheme === k
                              ? "bg-[var(--accent)] text-white"
                              : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {cfg.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="relative flex-1 min-h-[430px]">
                  <div ref={mapContainerRef} className="h-full min-h-[430px] w-full z-0" />

                  {/* Selected Area Floating Quick-Control Card */}
                  {selectedArea && (
                    <div className="absolute bottom-3 left-3 right-3 z-[400] max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-3.5 shadow-[var(--shadow-lg)] backdrop-blur-md">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">{selectedArea.name}</h3>
                            {selectedArea.pincode && (
                              <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-secondary)]">
                                {selectedArea.pincode}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            {selectedArea.distanceKm != null
                              ? `${selectedArea.distanceKm} km from Andes HQ`
                              : "Custom Pune locality"}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedAreaName(null)}
                          className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                        >
                          <FiX size={14} />
                        </button>
                      </div>
                      <div className="mt-3 grid grid-cols-3 gap-1.5">
                        {[
                          { id: "active", label: "Active", activeCls: "bg-emerald-600 text-white border-emerald-600" },
                          { id: "high_demand", label: "Pause", activeCls: "bg-amber-600 text-white border-amber-600" },
                          { id: "inactive", label: "Off", activeCls: "bg-slate-700 text-white border-slate-700" },
                        ].map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={saving || selectedArea.status === opt.id}
                            onClick={() => handleSetAreaStatus(selectedArea, opt.id)}
                            className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                              selectedArea.status === opt.id
                                ? opt.activeCls
                                : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Bottom Hairline Control Deck */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Area Directory & 3-State Toggles */}
            <section className="console-card overflow-hidden p-0 xl:col-span-7 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
                <div>
                  <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
                    Pune Area &amp; High-Demand Controls
                  </h2>
                  <p className="text-[12px] text-[var(--text-secondary)]">
                    Toggle any locality between Active, Paused · High Demand, or Off. Changes sync immediately.
                  </p>
                </div>
                <div className="inline-flex flex-wrap rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-[11px] font-medium">
                  {[
                    { id: "all", label: `All (${counts.total})` },
                    { id: "active", label: `Active (${counts.active})` },
                    { id: "high_demand", label: `Paused · High Demand (${counts.highDemand})` },
                    { id: "inactive", label: `Off (${counts.inactive})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setStatusFilter(f.id)}
                      className={`rounded-md px-2.5 py-1 transition-colors ${
                        statusFilter === f.id
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)] font-semibold"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Search + Add Custom Zone */}
              <div className="grid grid-cols-1 gap-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 px-4 py-3 lg:px-5 sm:grid-cols-12">
                <div className="relative sm:col-span-5">
                  <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={14} />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search Pune area or pincode..."
                    className="console-input pl-9 py-1.5 text-xs"
                  />
                </div>
                <form onSubmit={handleAddCustomZone} className="flex flex-wrap gap-1.5 sm:col-span-7">
                  <input
                    type="text"
                    value={customInput}
                    onChange={(e) => setCustomInput(e.target.value)}
                    placeholder="Add locality name"
                    className="console-input min-w-[120px] flex-1 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={customPincode}
                    onChange={(e) => setCustomPincode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="411xxx"
                    className="console-input tabular w-24 py-1.5 font-mono text-xs"
                  />
                  <select
                    value={customTarget}
                    onChange={(e) => setCustomTarget(e.target.value)}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                  >
                    <option value="high_demand">Pause (High Demand)</option>
                    <option value="active">Activate Area</option>
                  </select>
                  <button
                    type="submit"
                    disabled={saving}
                    className="console-btn-primary py-1.5 px-3 text-xs"
                  >
                    <FiPlus size={13} /> Add
                  </button>
                </form>
              </div>

              {/* Hairline Area Ledger */}
              {loading ? (
                <div className="py-10 text-center text-xs font-medium text-[var(--text-muted)]">
                  Loading live Pune coverage...
                </div>
              ) : (
                <div className="max-h-[460px] divide-y divide-[var(--border-hairline)] overflow-y-auto console-scroll">
                  {filteredAreas.map((area) => {
                    const selected = area.name === selectedAreaName;
                    return (
                      <div
                        key={area.name}
                        onClick={() => setSelectedAreaName(area.name)}
                        className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 lg:px-5 transition-colors cursor-pointer hover:bg-[var(--bg-surface-hover)]"
                        style={
                          selected
                            ? {
                                backgroundColor: "var(--accent-soft)",
                                boxShadow: "inset 3px 0 0 var(--accent)",
                              }
                            : undefined
                        }
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className={`h-2 w-2 shrink-0 rounded-full ${
                                area.status === "active"
                                  ? "bg-emerald-500"
                                  : area.status === "high_demand"
                                    ? "bg-rose-500"
                                    : "bg-slate-400"
                              }`}
                            />
                            <span className="text-[12.5px] font-semibold text-[var(--text-primary)]">{area.name}</span>
                            {area.pincode && (
                              <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--text-secondary)]">
                                {area.pincode}
                              </span>
                            )}
                            {area.distanceKm != null && (
                              <span className="tabular text-[10.5px] text-[var(--text-muted)]">
                                {area.distanceKm} km
                              </span>
                            )}
                          </div>
                        </div>

                        <div
                          className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-[10.5px] font-semibold"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleSetAreaStatus(area, "active")}
                            className={`rounded-md px-2.5 py-1 transition-colors ${
                              area.status === "active"
                                ? "bg-emerald-600 text-white"
                                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            Active
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleSetAreaStatus(area, "high_demand")}
                            className={`rounded-md px-2.5 py-1 transition-colors ${
                              area.status === "high_demand"
                                ? "bg-amber-600 text-white"
                                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            Pause
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => handleSetAreaStatus(area, "inactive")}
                            className={`rounded-md px-2.5 py-1 transition-colors ${
                              area.status === "inactive"
                                ? "bg-slate-700 text-white"
                                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            Off
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Blocked Pincodes Chips */}
              {rawHdPincodes.length > 0 && (
                <div className="border-t border-[var(--border-hairline)] px-4 py-3.5 lg:px-5">
                  <p
                    className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.04em]"
                    style={{ color: "var(--sem-amber-fg)" }}
                  >
                    Paused · High Demand Pincodes ({rawHdPincodes.length})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {rawHdPincodes.map((pin) => (
                      <span
                        key={pin}
                        className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold"
                        style={{
                          backgroundColor: "var(--sem-rose-bg)",
                          borderColor: "var(--sem-rose-bd)",
                          color: "var(--sem-rose-fg)",
                        }}
                      >
                        {pin}
                        <button
                          type="button"
                          onClick={() => handleRemoveHdPincode(pin)}
                          className="opacity-70 hover:opacity-100"
                          title={`Remove ${pin}`}
                        >
                          <FiX size={12} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* Right Column: Live Tester + Global Availability Config */}
            <div className="space-y-5 xl:col-span-5">
              {/* Live Customer Address / Pincode Tester */}
              <section className="console-card p-4 lg:p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <FiCompass style={{ color: "var(--accent)" }} size={15} />
                  <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
                    Test Customer Address / Pincode
                  </h2>
                </div>
                <p className="text-[12px] text-[var(--text-secondary)]">
                  Simulates the exact User App &amp; Website serviceability check live against your current rules.
                </p>
                <input
                  type="text"
                  value={testQuery}
                  onChange={(e) => setTestQuery(e.target.value)}
                  placeholder='Try "Katraj 411046", "Kothrud 411038", "Baner"...'
                  className="console-input text-xs"
                />
                {testResult && (
                  <div
                    className="rounded-lg border p-3 text-xs"
                    style={
                      testResult.status === "active"
                        ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                        : testResult.status === "high_demand"
                          ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
                          : { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                    }
                  >
                    <p className="font-semibold">{testResult.badge}</p>
                    <p className="mt-0.5 leading-relaxed opacity-90">{testResult.detail}</p>
                  </div>
                )}
              </section>

              {/* Global Availability & High-Demand Settings Form */}
              <form
                onSubmit={handleSaveGlobalSettings}
                className="console-card p-4 lg:p-5 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <FiSliders style={{ color: "var(--accent)" }} size={15} />
                    <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
                      Global Serviceability &amp; High-Demand Rules
                    </h2>
                  </div>
                  <FiPower
                    size={15}
                    style={{ color: isAcceptingOrders ? "var(--sem-emerald-fg)" : "var(--sem-rose-fg)" }}
                  />
                </div>

                {/* Master Toggles */}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {[
                    {
                      label: "Accepting Orders",
                      sub: "Master ordering switch",
                      checked: isAcceptingOrders,
                      set: setIsAcceptingOrders,
                    },
                    {
                      label: "High-Demand Blocking",
                      sub: "Block populated zones",
                      checked: hdEnabled,
                      set: setHdEnabled,
                    },
                    {
                      label: "Andes Instant (4h)",
                      sub: "Express same-day service",
                      checked: instantEnabled,
                      set: setInstantEnabled,
                    },
                    {
                      label: "Monthly Passes",
                      sub: "Allow new plan signups",
                      checked: subscriptionsEnabled,
                      set: setSubscriptionsEnabled,
                    },
                  ].map((t) => (
                    <label
                      key={t.label}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2.5"
                    >
                      <div>
                        <p className="text-xs font-semibold text-[var(--text-primary)]">{t.label}</p>
                        <p className="text-[10.5px] text-[var(--text-muted)]">{t.sub}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={t.checked}
                        onChange={(e) => t.set(e.target.checked)}
                        className="h-4 w-4 accent-[#1390f1]"
                      />
                    </label>
                  ))}
                </div>

                {/* Service Radius Slider */}
                <div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">HQ Service Radius (km)</span>
                    <span className="tabular font-mono font-semibold" style={{ color: "var(--accent-ink)" }}>
                      {serviceRadiusKm} km
                    </span>
                  </div>
                  <input
                    type="range"
                    min="2"
                    max="30"
                    step="0.5"
                    value={serviceRadiusKm}
                    onChange={(e) => setServiceRadiusKm(Number(e.target.value))}
                    className="mt-1.5 w-full accent-[#1390f1]"
                  />
                </div>

                {/* High-Demand Title, Mode, Message */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                      High-Demand Alert Title
                    </label>
                    <input
                      type="text"
                      maxLength={60}
                      value={hdTitle}
                      onChange={(e) => setHdTitle(e.target.value)}
                      className="console-input text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                      Server Backstop Mode
                    </label>
                    <select
                      value={hdMode}
                      onChange={(e) => setHdMode(e.target.value)}
                      className="console-input text-xs"
                    >
                      <option value="log">Log only (client blocks)</option>
                      <option value="cancel">Auto-cancel on server too</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    High-Demand Customer Message
                  </label>
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={hdMessage}
                    onChange={(e) => setHdMessage(e.target.value)}
                    className="console-input text-xs"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Out-of-Service Area Message
                  </label>
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={outOfServiceMsg}
                    onChange={(e) => setOutOfServiceMsg(e.target.value)}
                    className="console-input text-xs"
                  />
                </div>

                <button
                  type="submit"
                  disabled={saving}
                  className="console-btn-primary w-full py-2.5 text-xs"
                >
                  <FiSave size={14} /> {saving ? "Saving live..." : "Save Serviceability Config"}
                </button>
              </form>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
