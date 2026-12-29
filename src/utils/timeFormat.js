// Canonical 24-hour IST time formatting helpers for Andes Admin Portal.

const IST_TZ = 'Asia/Kolkata';

export function toDateObj(val) {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  if (typeof val?.toDate === 'function') {
    try {
      const d = val.toDate();
      return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
    } catch {
      return null;
    }
  }
  if (typeof val === 'object' && typeof val.seconds === 'number') {
    const d = new Date(val.seconds * 1000);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === 'number') {
    const d = new Date(val < 1e12 ? val * 1000 : val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function isDateOnlyString(val) {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim());
}

export function formatIst24h(val, opts = {}) {
  if (isDateOnlyString(val)) {
    const [y, m, day] = val.trim().split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1, day, 6, 30)); // 12:00 IST
    if (Number.isNaN(d.getTime())) return val.trim();
    return d.toLocaleDateString('en-IN', {
      timeZone: IST_TZ,
      day: '2-digit',
      month: 'short',
    });
  }
  const d = toDateObj(val);
  if (!d) return '—';
  return d.toLocaleString('en-IN', {
    timeZone: IST_TZ,
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    ...opts,
  });
}

export function formatIstTime24h(val) {
  if (isDateOnlyString(val)) return '—';
  const d = toDateObj(val);
  if (!d) return '—';
  return d.toLocaleTimeString('en-IN', {
    timeZone: IST_TZ,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatHhmm24(hhmm) {
  const s = String(hhmm || '').trim();
  const m = s.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return s;
  const h = Math.min(23, Math.max(0, Number(m[1])));
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

export function formatSlot24h(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.replace(/(\d{1,2})(?::(\d{2}))?\s*(AM|PM)/gi, (_, hStr, mStr, ap) => {
    let h = Number(hStr);
    const m = mStr ? String(mStr).padStart(2, '0') : '00';
    const upper = String(ap).toUpperCase();
    if (upper === 'PM' && h < 12) h += 12;
    if (upper === 'AM' && h === 12) h = 0;
    return `${String(h).padStart(2, '0')}:${m}`;
  });
}

export const CANONICAL_SLOT_24H = '18:00 - 22:00';
