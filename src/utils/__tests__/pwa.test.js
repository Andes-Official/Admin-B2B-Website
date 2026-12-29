import { describe, expect, it } from 'vitest';
import {
  dismissPwaBanner,
  getPwaSnapshot,
  isIosSafari,
  isPwaBannerDismissed,
  isStandaloneMode,
  promptPwaInstall,
  PWA_DISMISS_KEY,
} from '../pwa.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('Admin PWA helpers', () => {
  it('detects iPhone/iPad Safari and excludes Android and Chrome iOS', () => {
    expect(
      isIosSafari({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      })
    ).toBe(true);
    expect(
      isIosSafari({
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
        platform: 'MacIntel',
        maxTouchPoints: 5,
      })
    ).toBe(true);
    expect(
      isIosSafari({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) CriOS/130.0.0.0 Mobile/15E148 Safari/604.1',
        platform: 'iPhone',
        maxTouchPoints: 5,
      })
    ).toBe(false);
    expect(
      isIosSafari({
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36',
        platform: 'Linux armv8l',
        maxTouchPoints: 5,
      })
    ).toBe(false);
    expect(isIosSafari(null)).toBe(false);
  });

  it('detects standalone mode safely', () => {
    expect(isStandaloneMode(null)).toBe(false);
    expect(isStandaloneMode({ navigator: { standalone: true } })).toBe(true);
    expect(
      isStandaloneMode({
        navigator: { standalone: false },
        matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }),
      })
    ).toBe(true);
    expect(
      isStandaloneMode({
        navigator: { standalone: false },
        matchMedia: () => ({ matches: false }),
      })
    ).toBe(false);
  });

  it('persists dismiss TTL accurately', () => {
    const storage = createMemoryStorage();
    const t0 = 1_700_000_000_000;
    expect(isPwaBannerDismissed(storage, t0)).toBe(false);
    dismissPwaBanner(7, storage, t0);
    expect(storage.getItem(PWA_DISMISS_KEY)).toBeTruthy();
    expect(isPwaBannerDismissed(storage, t0 + 1000)).toBe(true);
    expect(isPwaBannerDismissed(storage, t0 + 6 * 86_400_000)).toBe(true);
    expect(isPwaBannerDismissed(storage, t0 + 8 * 86_400_000)).toBe(false);
  });

  it('stays safe in Node/SSR environment', async () => {
    const snap = getPwaSnapshot();
    expect(typeof snap.installed).toBe('boolean');
    expect(typeof snap.online).toBe('boolean');
    const res = await promptPwaInstall();
    expect(res.outcome).toBe('unavailable');
  });
});
