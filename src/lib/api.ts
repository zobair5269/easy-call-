import { getNativeSessionAuth, hasNativeAndroidBridge } from './nativeBridge';

const AUTH_TOKEN_STORAGE_KEY = 'easycall_auth_token_v1';
const LEGACY_APK_TOKEN_STORAGE_KEY = 'easycall_apk_token';
const IDB_NAME = 'easycall_auth_db';
const IDB_STORE = 'kv';
const IDB_TOKEN_KEY = 'session_token';

function readStoredTokenSync(): string | null {
  try {
    const nativeTok = getNativeSessionAuth();
    if (nativeTok) return nativeTok;
  } catch {
    // Ignore bridge errors
  }
  if (typeof window === 'undefined') return null;
  try {
    const primary = window.localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (primary && primary.trim()) return primary.trim();
  } catch {
    // Ignore storage errors
  }
  try {
    const legacy = window.localStorage.getItem(LEGACY_APK_TOKEN_STORAGE_KEY);
    if (legacy && legacy.trim()) return legacy.trim();
  } catch {
    // Ignore storage errors
  }
  try {
    const sess = window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (sess && sess.trim()) return sess.trim();
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeStoredTokenSync(token: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (token) {
      window.localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
      window.localStorage.setItem(LEGACY_APK_TOKEN_STORAGE_KEY, token);
    } else {
      window.localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
      window.localStorage.removeItem(LEGACY_APK_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
  try {
    if (token) {
      window.sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    } else {
      window.sessionStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function syncTokenToIdb(token: string | null): void {
  if (typeof indexedDB === 'undefined') return;
  try {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      try {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      } catch {
        // Ignore upgrade errors
      }
    };
    req.onsuccess = () => {
      try {
        const db = req.result;
        const tx = db.transaction(IDB_STORE, 'readwrite');
        const store = tx.objectStore(IDB_STORE);
        if (token) {
          store.put(token, IDB_TOKEN_KEY);
        } else {
          store.delete(IDB_TOKEN_KEY);
        }
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      } catch {
        // Ignore tx errors
      }
    };
  } catch {
    // Ignore IDB errors
  }
}

function readTokenFromIdb(): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = typeof window !== 'undefined' ? window.setTimeout(() => finish(null), 2500) : null;
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        } catch {
          // Ignore
        }
      };
      req.onerror = () => {
        if (timer !== null) window.clearTimeout(timer);
        finish(null);
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          const tx = db.transaction(IDB_STORE, 'readonly');
          const getReq = tx.objectStore(IDB_STORE).get(IDB_TOKEN_KEY);
          getReq.onsuccess = () => {
            if (timer !== null) window.clearTimeout(timer);
            const val = typeof getReq.result === 'string' && getReq.result.trim() ? getReq.result.trim() : null;
            db.close();
            finish(val);
          };
          getReq.onerror = () => {
            if (timer !== null) window.clearTimeout(timer);
            db.close();
            finish(null);
          };
        } catch {
          if (timer !== null) window.clearTimeout(timer);
          finish(null);
        }
      };
    } catch {
      if (timer !== null) window.clearTimeout(timer);
      finish(null);
    }
  });
}

let inMemoryToken: string | null = readStoredTokenSync();
let apkConfigServerUrl = '';
let apkConfigLoaded = false;
let apkConfigPromise: Promise<void> | null = null;
let idbTokenPromise: Promise<string | null> | null = null;

export class ApiRequestError extends Error {
  status: number;
  sessionInvalid: boolean;
  accountDeleted: boolean;

  constructor(message: string, status: number, sessionInvalid = false, accountDeleted = false) {
    super(message);
    this.status = status;
    this.sessionInvalid = sessionInvalid;
    this.accountDeleted = accountDeleted;
  }
}

export function isNativeApkOrigin(): boolean {
  return typeof window !== 'undefined' && window.location.hostname === 'easycall.app';
}

export function getConfiguredServerUrl(): string {
  if (!isNativeApkOrigin()) return '';
  try {
    const custom = window.localStorage.getItem('easycall_server_url');
    if (custom && /^https?:\/\//i.test(custom.trim())) {
      return custom.trim().replace(/\/+$/, '');
    }
  } catch {
    // Ignore storage access errors
  }
  return apkConfigServerUrl.replace(/\/+$/, '');
}

export function setConfiguredServerUrl(url: string): void {
  const cleaned = url.trim().replace(/\/+$/, '');
  try {
    if (cleaned) {
      window.localStorage.setItem('easycall_server_url', cleaned);
    } else {
      window.localStorage.removeItem('easycall_server_url');
    }
  } catch {
    // Ignore storage access errors
  }
}

export async function initApiConfig(): Promise<void> {
  if (!inMemoryToken) {
    const syncTok = readStoredTokenSync();
    if (syncTok) {
      inMemoryToken = syncTok;
      writeStoredTokenSync(syncTok);
      syncTokenToIdb(syncTok);
    }
  } else {
    writeStoredTokenSync(inMemoryToken);
  }

  if (!inMemoryToken) {
    if (!idbTokenPromise) {
      idbTokenPromise = readTokenFromIdb().finally(() => {
        idbTokenPromise = null;
      });
    }
    const idbTok = await idbTokenPromise;
    if (idbTok && !inMemoryToken) {
      inMemoryToken = idbTok;
      writeStoredTokenSync(idbTok);
    }
  }

  if (!isNativeApkOrigin()) return;
  if (apkConfigLoaded) return;
  if (!apkConfigPromise) {
    apkConfigPromise = (async () => {
      try {
        const res = await fetch('/easycall-config.json');
        if (res.ok) {
          const data = await res.json();
          if (typeof data?.serverUrl === 'string') {
            apkConfigServerUrl = data.serverUrl.trim().replace(/\/+$/, '');
          }
        }
      } catch {
        // Ignore missing config
      } finally {
        apkConfigLoaded = true;
        apkConfigPromise = null;
      }
    })();
  }
  await apkConfigPromise;
}

export function setAuthToken(token: string | null) {
  const cleaned = token && token.trim() ? token.trim() : null;
  inMemoryToken = cleaned;
  writeStoredTokenSync(cleaned);
  syncTokenToIdb(cleaned);
}

export function getAuthToken(): string | null {
  if (!inMemoryToken) {
    const recovered = readStoredTokenSync();
    if (recovered) {
      inMemoryToken = recovered;
      writeStoredTokenSync(recovered);
    }
  }
  return inMemoryToken;
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = getConfiguredServerUrl();
  return base ? `${base}${path}` : path;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & { maxRetries?: number; timeoutMs?: number } = {}
): Promise<T> {
  if (isNativeApkOrigin() && !apkConfigLoaded) {
    await initApiConfig();
  }

  const activeToken = getAuthToken();
  const { maxRetries = 1, timeoutMs, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (!headers.has('Content-Type') && fetchOptions.body && typeof fetchOptions.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'EasyCallClient');
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }

  const targetUrl = resolveApiUrl(path);
  let res: Response | null = null;
  let lastNetworkError = false;
  const totalAttempts = Math.max(1, maxRetries + 1);

  for (let attempt = 0; attempt < totalAttempts; attempt++) {
    const controller = timeoutMs && typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId =
      controller && timeoutMs
        ? window.setTimeout(() => controller.abort(), timeoutMs)
        : null;
    try {
      res = await fetch(targetUrl, {
        ...fetchOptions,
        headers,
        credentials: 'include',
        signal: controller ? controller.signal : fetchOptions.signal,
      });
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      if (
        attempt < totalAttempts - 1 &&
        (res.status === 502 || res.status === 503 || res.status === 504)
      ) {
        await new Promise((r) => setTimeout(r, Math.min(6000, 1800 * (attempt + 1))));
        continue;
      }
      lastNetworkError = false;
      break;
    } catch {
      if (timeoutId !== null) window.clearTimeout(timeoutId);
      lastNetworkError = true;
      if (
        attempt < totalAttempts - 1 &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        await new Promise((r) => setTimeout(r, Math.min(6000, 1800 * (attempt + 1))));
        continue;
      }
      break;
    }
  }

  if (lastNetworkError || !res) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      throw new ApiRequestError('No internet connection on this device.', 0, false);
    }
    if (isNativeApkOrigin() || hasNativeAndroidBridge()) {
      throw new ApiRequestError(
        'Server is waking up or unreachable. Wait 15 seconds and tap again.',
        0,
        false
      );
    }
    throw new ApiRequestError('Unable to reach EASY CALL server. Please try again.', 0, false);
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const isSessionInvalid =
      res.status === 401 &&
      (data?.sessionInvalid === true ||
        res.headers.get('X-EasyCall-Session') === 'invalid' ||
        (typeof data?.error === 'string' &&
          /session|authentication|account was deleted|account not found/i.test(data.error)));
    const isAccountDeleted =
      res.status === 401 &&
      (data?.accountDeleted === true ||
        res.headers.get('X-EasyCall-Account') === 'deleted');

    const message =
      typeof data?.error === 'string'
        ? data.error
        : res.status === 404 && isNativeApkOrigin()
          ? 'Server endpoint not found (404). Please verify Server URL.'
          : res.status >= 502 && res.status <= 504
            ? 'Server is starting up. Please wait a few seconds and try again.'
            : `Request failed (${res.status})`;
    throw new ApiRequestError(message, res.status, isSessionInvalid, isAccountDeleted);
  }
  return data as T;
}

export function buildWsUrl(): string {
  const token = getAuthToken();
  const configured = getConfiguredServerUrl();
  if (configured) {
    try {
      const u = new URL(configured);
      const wsProto = u.protocol === 'https:' ? 'wss:' : 'ws:';
      const base = `${wsProto}//${u.host}/ws`;
      return token ? `${base}?token=${encodeURIComponent(token)}` : base;
    } catch {
      // Fallback below
    }
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = `${proto}//${window.location.host}/ws`;
  if (token) {
    return `${base}?token=${encodeURIComponent(token)}`;
  }
  return base;
}

export function fileToCompressedDataUrl(file: File, maxDim = 960): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
