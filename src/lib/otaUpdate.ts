import { initApiConfig, isNativeApkOrigin, resolveApiUrl } from './api';

const OTA_DB_NAME = 'easycall_ota_db';
const OTA_STORE_NAME = 'bundles';
const OTA_ACTIVE_KEY = 'active';
const OTA_DISMISSED_KEY = 'easycall_ota_dismissed_v1';

interface StoredOtaBundle {
  buildId: string;
  embeddedBuildId: string;
  jsText: string;
  cssText: string;
  savedAt: number;
}

declare global {
  interface Window {
    __EASYCALL_ACTIVE_BUILD_ID__?: string;
    __EASYCALL_EMBEDDED_BUILD_ID__?: string;
  }
}

export function getActiveBuildId(): string | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.__EASYCALL_ACTIVE_BUILD_ID__ === 'string' && window.__EASYCALL_ACTIVE_BUILD_ID__.trim()) {
    return window.__EASYCALL_ACTIVE_BUILD_ID__.trim();
  }
  const meta = document.querySelector('meta[name="easycall-build-id"]')?.getAttribute('content');
  return meta && meta.trim() ? meta.trim() : null;
}

export function getEmbeddedBuildId(): string | null {
  if (typeof window === 'undefined') return null;
  if (typeof window.__EASYCALL_EMBEDDED_BUILD_ID__ === 'string' && window.__EASYCALL_EMBEDDED_BUILD_ID__.trim()) {
    return window.__EASYCALL_EMBEDDED_BUILD_ID__.trim();
  }
  return getActiveBuildId();
}

export function dismissOtaUpdateForSession(buildId: string): void {
  if (typeof window === 'undefined' || !buildId) return;
  try {
    window.sessionStorage.setItem(OTA_DISMISSED_KEY, buildId);
  } catch {
    // Ignore storage errors
  }
}

export async function checkForLiveOtaUpdate(): Promise<{ available: boolean; buildId: string | null }> {
  const activeBuildId = getActiveBuildId();
  if (!activeBuildId) {
    return { available: false, buildId: null };
  }

  try {
    await initApiConfig();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 7000)
        : null;

    let res: Response;
    try {
      res = await fetch(`${resolveApiUrl('/api/ota/manifest')}?t=${Date.now()}`, {
        cache: 'no-store',
        signal: controller ? controller.signal : undefined,
      });
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }

    if (!res.ok) {
      return { available: false, buildId: null };
    }

    const data = (await res.json()) as { available?: boolean; buildId?: unknown };
    const serverBuildId = typeof data?.buildId === 'string' ? data.buildId.trim() : '';
    if (!data?.available || !serverBuildId || serverBuildId === activeBuildId) {
      return { available: false, buildId: null };
    }

    try {
      const dismissed = window.sessionStorage.getItem(OTA_DISMISSED_KEY);
      if (dismissed === serverBuildId) {
        return { available: false, buildId: null };
      }
    } catch {
      // Ignore storage errors
    }

    return { available: true, buildId: serverBuildId };
  } catch {
    return { available: false, buildId: null };
  }
}

async function computeUtf8Sha256Hex(text: string): Promise<string | null> {
  try {
    if (typeof window === 'undefined' || !window.crypto?.subtle || typeof TextEncoder === 'undefined') {
      return null;
    }
    const bytes = new TextEncoder().encode(text);
    const digest = await window.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

function saveOtaBundleToIdb(record: StoredOtaBundle): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(OTA_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OTA_STORE_NAME)) {
        db.createObjectStore(OTA_STORE_NAME);
      }
    };
    req.onerror = () => reject(req.error || new Error('Failed to open OTA store'));
    req.onsuccess = () => {
      try {
        const db = req.result;
        const tx = db.transaction(OTA_STORE_NAME, 'readwrite');
        tx.objectStore(OTA_STORE_NAME).put(record, OTA_ACTIVE_KEY);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          const err = tx.error || new Error('Failed to save OTA update');
          db.close();
          reject(err);
        };
      } catch (err) {
        reject(err);
      }
    };
  });
}

export async function applyLiveOtaUpdate(expectedBuildId: string): Promise<void> {
  await initApiConfig();

  try {
    window.sessionStorage.removeItem(OTA_DISMISSED_KEY);
  } catch {
    // Ignore storage errors
  }

  if (isNativeApkOrigin()) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer =
      controller && typeof window !== 'undefined'
        ? window.setTimeout(() => controller.abort(), 30000)
        : null;

    let res: Response;
    try {
      res = await fetch(
        `${resolveApiUrl('/api/ota/bundle')}?buildId=${encodeURIComponent(expectedBuildId)}&t=${Date.now()}`,
        {
          cache: 'no-store',
          signal: controller ? controller.signal : undefined,
        }
      );
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }

    if (!res.ok) {
      throw new Error('Unable to download update. Please check your connection.');
    }

    const bundle = (await res.json()) as {
      buildId?: unknown;
      jsText?: unknown;
      cssText?: unknown;
      jsSha256?: unknown;
    };

    const nextBuildId = typeof bundle?.buildId === 'string' ? bundle.buildId.trim() : '';
    const jsText = typeof bundle?.jsText === 'string' ? bundle.jsText : '';
    const cssText = typeof bundle?.cssText === 'string' ? bundle.cssText : '';
    const jsSha256 = typeof bundle?.jsSha256 === 'string' ? bundle.jsSha256.trim() : '';

    if (!nextBuildId || !jsText) {
      throw new Error('Update package is incomplete.');
    }

    if (jsSha256) {
      const actualHash = await computeUtf8Sha256Hex(jsText);
      if (actualHash && actualHash !== jsSha256) {
        throw new Error('Update verification failed. Please retry.');
      }
    }

    const embeddedBuildId = getEmbeddedBuildId() || getActiveBuildId() || nextBuildId;
    await saveOtaBundleToIdb({
      buildId: nextBuildId,
      embeddedBuildId,
      jsText,
      cssText,
      savedAt: Date.now(),
    });

    window.location.reload();
    return;
  }

  // Web / PWA: clear stale SW & runtime caches then reload fresh build from server
  try {
    if (typeof caches !== 'undefined') {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            await reg.unregister();
          } catch {
            // Ignore
          }
        })
      );
    }
  } catch {
    // Ignore cache clear failures
  }

  window.location.reload();
}
