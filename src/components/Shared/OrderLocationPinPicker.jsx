import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Crosshair, Layers, MapPin, Search } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { applyLeafletEsriBasemap, MAP_THEME_OPTIONS } from '../../utils/mapThemes';
import { resolveActivatedArea } from '../../utils/puneAreas';

const STORE_HQ = { lat: 18.4916667, lng: 73.8190278 };

const PIN_ICON = L.divIcon({
  className: 'andes-admin-pin',
  html: `<div style="width:24px;height:24px;border-radius:9999px 9999px 9999px 0;background:#1390f1;border:3px solid #ffffff;box-shadow:0 4px 12px rgba(0,0,0,0.4);transform:rotate(-45deg);"></div>`,
  iconSize: [24, 24],
  iconAnchor: [12, 24],
});

export default function OrderLocationPinPicker({
  latitude = null,
  longitude = null,
  addressText = '',
  onChange,
}) {
  const { isDark } = useTheme();
  const mapElRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const tileLayersRef = useRef([]);
  const onChangeRef = useRef(onChange);
  const [mapTheme, setMapTheme] = useState('auto');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [locating, setLocating] = useState(false);
  const [label, setLabel] = useState('');

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const emitPoint = async (lat, lng, source = 'map_pin') => {
    const detectedArea =
      resolveActivatedArea({ text: addressText, lat, lng, allowStoreHqFallback: false }) || '';
    setLabel(`${lat.toFixed(5)}, ${lng.toFixed(5)}${detectedArea ? ` · ${detectedArea}` : ''}`);
    onChangeRef.current?.({
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lng.toFixed(6)),
      area: detectedArea,
      selectionSource: source,
    });
  };

  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const initLat = Number.isFinite(Number(latitude)) && Number(latitude) !== 0 ? Number(latitude) : STORE_HQ.lat;
    const initLng = Number.isFinite(Number(longitude)) && Number(longitude) !== 0 ? Number(longitude) : STORE_HQ.lng;

    const map = L.map(mapElRef.current, {
      center: [initLat, initLng],
      zoom: Number.isFinite(Number(latitude)) && Number(latitude) !== 0 ? 16 : 13,
      zoomControl: true,
    });
    applyLeafletEsriBasemap(L, map, mapTheme, isDark, tileLayersRef);

    const marker = L.marker([initLat, initLng], { draggable: true, icon: PIN_ICON }).addTo(map);
    marker.on('dragend', () => {
      const p = marker.getLatLng();
      emitPoint(p.lat, p.lng, 'map_pin');
    });
    map.on('click', (e) => {
      marker.setLatLng(e.latlng);
      emitPoint(e.latlng.lat, e.latlng.lng, 'map_pin');
    });

    mapRef.current = map;
    markerRef.current = marker;
    setTimeout(() => map.invalidateSize(), 150);

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      tileLayersRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;
    applyLeafletEsriBasemap(L, mapRef.current, mapTheme, isDark, tileLayersRef);
    tileLayersRef.current.forEach((l) => {
      if (typeof l.bringToBack === 'function') l.bringToBack();
    });
  }, [mapTheme, isDark]);

  const handleSearch = async () => {
    const q = query.trim() || addressText.trim();
    if (q.length < 3) return;
    setSearching(true);
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(
        `${q}, Pune`
      )}&viewbox=73.68,18.72,74.05,18.38&bounded=1&limit=5`;
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        setResults(Array.isArray(data) ? data : []);
      }
    } catch {
      setResults([]);
    } finally {
      setSearching(false);
    }
  };

  const handleUseGps = () => {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        if (mapRef.current && markerRef.current) {
          markerRef.current.setLatLng([lat, lng]);
          mapRef.current.setView([lat, lng], 16, { animate: true });
        }
        setLocating(false);
        emitPoint(lat, lng, 'gps_auto');
      },
      () => setLocating(false),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  return (
    <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5">
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <Search size={13} className="text-[var(--text-muted)] shrink-0" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSearch();
                }
              }}
              placeholder="Search society or landmark in Pune"
              className="w-full text-xs outline-none bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            />
            <button
              type="button"
              onClick={handleSearch}
              disabled={searching}
              className="text-[11px] font-semibold text-[#1390f1] hover:underline shrink-0"
            >
              {searching ? '...' : 'Find'}
            </button>
          </div>
          {results.length > 0 && (
            <div className="absolute z-[1200] left-0 right-0 mt-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-lg max-h-36 overflow-y-auto divide-y divide-[var(--border-hairline)]">
              {results.map((r) => (
                <button
                  key={r.place_id}
                  type="button"
                  onClick={() => {
                    const lat = Number(r.lat);
                    const lng = Number(r.lon);
                    setResults([]);
                    setQuery(String(r.display_name || '').split(',').slice(0, 3).join(',').trim());
                    if (mapRef.current && markerRef.current) {
                      markerRef.current.setLatLng([lat, lng]);
                      mapRef.current.setView([lat, lng], 16, { animate: true });
                    }
                    emitPoint(lat, lng, 'map_pin');
                  }}
                  className="w-full px-2.5 py-1.5 text-left text-[11px] text-[var(--text-primary)] hover:bg-[var(--accent-soft)]"
                >
                  {r.display_name}
                </button>
              ))}
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={handleUseGps}
          disabled={locating}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--accent-ink)] hover:opacity-85 shrink-0"
        >
          <Crosshair size={12} />
          {locating ? 'Locating…' : 'GPS'}
        </button>
      </div>
      <div className="relative">
        <div ref={mapElRef} className="h-44 w-full rounded-lg border border-[var(--border-hairline)] overflow-hidden" />
        <div className="absolute right-2 top-2 z-[400] flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 p-0.5 shadow-sm backdrop-blur-sm">
          <Layers size={10} className="mx-1 text-[var(--text-muted)]" />
          {MAP_THEME_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMapTheme(opt.id)}
              className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-bold transition ${
                mapTheme === opt.id
                  ? 'bg-[#1390f1] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--accent-ink)]">
        <MapPin size={12} className="shrink-0" />
        <span className="truncate">
          {label || (Number.isFinite(Number(latitude)) && Number(latitude) !== 0
            ? `${Number(latitude).toFixed(5)}, ${Number(longitude).toFixed(5)}`
            : 'Tap map or drag pin')}
        </span>
      </div>
    </div>
  );
}
