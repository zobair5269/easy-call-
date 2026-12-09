import {
  getNativeSessionAuth,
  hasNativeAndroidBridge,
  syncNativeSessionAuth,
} from './nativeBridge';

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

export function readTokenFromIdb(): Promise<string | null> {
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
  retryAfterSec?: number;
  lockedUntil?: number;
  attemptsRemaining?: number;

  constructor(
    message: string,
    status: number,
    sessionInvalid = false,
    accountDeleted = false,
    extra?: { retryAfterSec?: number; lockedUntil?: number; attemptsRemaining?: number }
  ) {
    super(message);
    this.status = status;
    this.sessionInvalid = sessionInvalid;
    this.accountDeleted = accountDeleted;
    this.retryAfterSec = extra?.retryAfterSec;
    this.lockedUntil = extra?.lockedUntil;
    this.attemptsRemaining = extra?.attemptsRemaining;
  }
}

export interface ClientDeviceHints {
  clientType: 'android_app' | 'mobile_web' | 'web';
  osName?: string;
  deviceModel?: string;
}

export function getClientDeviceHints(): ClientDeviceHints {
  const isAndroidNative = hasNativeAndroidBridge() || isNativeApkOrigin();
  let osName = '';
  let deviceModel = '';
  let isMobile = isAndroidNative;

  if (typeof navigator !== 'undefined') {
    const uaData = (
      navigator as Navigator & {
        userAgentData?: { platform?: string; mobile?: boolean };
      }
    ).userAgentData;
    if (uaData?.platform) {
      osName = uaData.platform;
    }
    if (typeof uaData?.mobile === 'boolean' && !isAndroidNative) {
      isMobile = uaData.mobile;
    }
    const nativeBridge =
      typeof window !== 'undefined'
        ? (
            window as Window & {
              EasyCallNative?: {
                getDeviceModel?: () => string;
                getOsVersion?: () => string;
              };
            }
          ).EasyCallNative
        : undefined;
    try {
      const m = nativeBridge?.getDeviceModel?.();
      if (typeof m === 'string' && m.trim()) deviceModel = m.trim().slice(0, 60);
    } catch {
      // Ignore bridge error
    }
    try {
      const osVer = nativeBridge?.getOsVersion?.();
      if (typeof osVer === 'string' && osVer.trim()) osName = osVer.trim().slice(0, 50);
    } catch {
      // Ignore bridge error
    }
  }

  return {
    clientType: isAndroidNative ? 'android_app' : isMobile ? 'mobile_web' : 'web',
    ...(osName ? { osName } : {}),
    ...(deviceModel ? { deviceModel } : {}),
  };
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

export function setAuthToken(token: string | null, userId = '') {
  const cleaned = token && token.trim() ? token.trim() : null;
  inMemoryToken = cleaned;
  writeStoredTokenSync(cleaned);
  syncTokenToIdb(cleaned);
  if (cleaned && hasNativeAndroidBridge()) {
    const apiBase = resolveApiUrl('');
    if (/^https?:\/\//i.test(apiBase)) {
      let resolvedUid = userId;
      if (!resolvedUid && typeof window !== 'undefined') {
        try {
          const rawProf = window.localStorage.getItem('easycall_self_profile_v1');
          if (rawProf) {
            const parsed = JSON.parse(rawProf) as { id?: unknown };
            if (typeof parsed?.id === 'string') resolvedUid = parsed.id;
          }
        } catch {
          // Ignore parse errors
        }
      }
      syncNativeSessionAuth(apiBase, cleaned, resolvedUid);
    }
  }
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
  options: RequestInit & { maxRetries?: number; timeoutMs?: number; _retriedWithFreshToken?: boolean } = {}
): Promise<T> {
  if (isNativeApkOrigin() && !apkConfigLoaded) {
    await initApiConfig();
  }

  const activeToken = getAuthToken();
  const { maxRetries = 1, timeoutMs, _retriedWithFreshToken = false, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers || {});
  if (!headers.has('Content-Type') && fetchOptions.body && typeof fetchOptions.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'EasyCallClient');
  if (hasNativeAndroidBridge() || isNativeApkOrigin()) {
    headers.set('X-EasyCall-Device-Type', 'android_app');
  }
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

  const refreshedTokenHeader = res.headers.get('X-EasyCall-Refreshed-Token');
  if (res.ok && refreshedTokenHeader && refreshedTokenHeader.trim()) {
    setAuthToken(refreshedTokenHeader.trim());
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const isAccountDeleted =
      res.status === 401 &&
      (data?.accountDeleted === true ||
        res.headers.get('X-EasyCall-Account') === 'deleted');
    const isSessionInvalid =
      res.status === 401 &&
      (isAccountDeleted ||
        data?.sessionInvalid === true ||
        res.headers.get('X-EasyCall-Session') === 'invalid');

    if (res.status === 401 && !isAccountDeleted && !_retriedWithFreshToken) {
      const nativeTok = hasNativeAndroidBridge() ? getNativeSessionAuth() : '';
      const latestTok = getAuthToken();
      const candidateTok =
        latestTok && latestTok !== activeToken
          ? latestTok
          : nativeTok && nativeTok !== activeToken
            ? nativeTok
            : null;
      if (candidateTok) {
        setAuthToken(candidateTok);
        return apiFetch<T>(path, {
          ...options,
          _retriedWithFreshToken: true,
        });
      }
    }

    const message =
      typeof data?.error === 'string'
        ? data.error
        : res.status === 404 && isNativeApkOrigin()
          ? 'Server endpoint not found (404). Please verify Server URL.'
          : res.status >= 502 && res.status <= 504
            ? 'Server is starting up. Please wait a few seconds and try again.'
            : `Request failed (${res.status})`;
    throw new ApiRequestError(message, res.status, isSessionInvalid, isAccountDeleted, {
      retryAfterSec: typeof data?.retryAfterSec === 'number' ? data.retryAfterSec : undefined,
      lockedUntil: typeof data?.lockedUntil === 'number' ? data.lockedUntil : undefined,
      attemptsRemaining:
        typeof data?.attemptsRemaining === 'number' ? data.attemptsRemaining : undefined,
    });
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

export function detectClientNetworkType(): 'wifi' | 'mobile' | 'unknown' {
  if (typeof navigator === 'undefined') return 'unknown';
  const nav = navigator as Navigator & {
    connection?: { type?: string; effectiveType?: string; saveData?: boolean };
  };
  const conn = nav.connection;
  if (!conn) return 'unknown';
  if (conn.type === 'wifi' || conn.type === 'ethernet') return 'wifi';
  if (conn.type === 'cellular' || conn.type === 'wimax' || conn.saveData) return 'mobile';
  return 'unknown';
}

export async function recordClientDataUsage(
  bytes: number,
  category: 'media_upload' | 'media_download' | 'other'
): Promise<void> {
  if (!Number.isFinite(bytes) || bytes <= 0 || !getAuthToken()) return;
  try {
    await apiFetch('/api/data-usage/record', {
      method: 'POST',
      maxRetries: 0,
      body: JSON.stringify({
        bytes: Math.round(bytes),
        category,
        networkType: detectClientNetworkType(),
      }),
    });
  } catch {
    // Non-blocking telemetry accounting
  }
}

export function fileToCompressedDataUrl(
  file: File,
  maxDim = 960,
  quality = 0.86
): Promise<string> {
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
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function dataUrlToBlobHelper(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+)/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const bin = atob(base64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    arr[i] = bin.charCodeAt(i);
  }
  return new Blob([arr], { type: mime });
}

export async function prepareImageForUploadQuality(
  file: File,
  qualitySetting: 'original' | 'standard' | 'data_saver'
): Promise<{ blob: Blob; fileName: string }> {
  if (qualitySetting === 'original') {
    const isAllowedDirect =
      file.type === 'image/jpeg' ||
      file.type === 'image/png' ||
      file.type === 'image/webp';
    if (isAllowedDirect && file.size > 0 && file.size <= 5 * 1024 * 1024) {
      return { blob: file, fileName: file.name || 'photo.jpg' };
    }
    const highDataUrl = await fileToCompressedDataUrl(file, 2048, 0.94);
    const extSafe = /\.(jpe?g|png|webp)$/i.test(file.name) ? file.name : 'photo.jpg';
    return { blob: dataUrlToBlobHelper(highDataUrl), fileName: extSafe };
  }

  if (qualitySetting === 'data_saver') {
    const saverDataUrl = await fileToCompressedDataUrl(file, 960, 0.68);
    const extSafe = /\.(jpe?g|png|webp)$/i.test(file.name) ? file.name : 'photo.jpg';
    return { blob: dataUrlToBlobHelper(saverDataUrl), fileName: extSafe };
  }

  const standardDataUrl = await fileToCompressedDataUrl(file, 1280, 0.86);
  const extSafe = /\.(jpe?g|png|webp)$/i.test(file.name) ? file.name : 'photo.jpg';
  return { blob: dataUrlToBlobHelper(standardDataUrl), fileName: extSafe };
}

export interface UploadedChatMediaResult {
  uploadId: string;
  msgType: 'image' | 'video' | 'audio' | 'file';
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  url: string;
}

export async function uploadChatMediaWithProgress(
  blob: Blob,
  options: {
    kind: 'image' | 'video' | 'audio' | 'file';
    fileName: string;
    onProgress?: (percent: number) => void;
    signal?: AbortSignal;
  }
): Promise<UploadedChatMediaResult> {
  if (isNativeApkOrigin() && !apkConfigLoaded) {
    await initApiConfig();
  }
  const activeToken = getAuthToken();
  const mimeHint = blob.type || 'application/octet-stream';
  const qs = new URLSearchParams({
    kind: options.kind,
    name: options.fileName || 'media',
    mime: mimeHint,
  });
  const targetUrl = resolveApiUrl(`/api/uploads/chat-media?${qs.toString()}`);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', targetUrl, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.setRequestHeader('X-Requested-With', 'EasyCallClient');
    if (activeToken) {
      xhr.setRequestHeader('Authorization', `Bearer ${activeToken}`);
    }

    const abortHandler = () => {
      xhr.abort();
      reject(new Error('Upload cancelled.'));
    };
    if (options.signal) {
      if (options.signal.aborted) {
        reject(new Error('Upload cancelled.'));
        return;
      }
      options.signal.addEventListener('abort', abortHandler, { once: true });
    }

    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0) {
        const pct = Math.min(99, Math.max(1, Math.round((ev.loaded / ev.total) * 100)));
        options.onProgress?.(pct);
      }
    };

    xhr.onerror = () => {
      options.signal?.removeEventListener('abort', abortHandler);
      reject(new Error('Network error while uploading file. Check your connection and retry.'));
    };

    xhr.onload = () => {
      options.signal?.removeEventListener('abort', abortHandler);
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
      } catch {
        // Ignore parse error
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        options.onProgress?.(100);
        const result = parsed as unknown as UploadedChatMediaResult;
        void recordClientDataUsage(result.sizeBytes || blob.size, 'media_upload');
        resolve(result);
      } else {
        const msg =
          typeof parsed.error === 'string'
            ? parsed.error
            : `Upload failed (${xhr.status})`;
        reject(new Error(msg));
      }
    };

    xhr.send(blob);
  });
}

export async function downloadMediaWithProgress(
  rawUrl: string,
  fileName: string,
  onProgress?: (percent: number) => void
): Promise<void> {
  if (isNativeApkOrigin() && !apkConfigLoaded) {
    await initApiConfig();
  }
  const activeToken = getAuthToken();
  const sep = rawUrl.includes('?') ? '&' : '?';
  const urlWithDownload = resolveApiUrl(
    `${rawUrl}${sep}download=1&name=${encodeURIComponent(fileName || 'download')}`
  );
  const headers = new Headers();
  headers.set('X-Requested-With', 'EasyCallClient');
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }

  const res = await fetch(urlWithDownload, {
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    throw new Error(`Unable to download file (${res.status}).`);
  }

  const total = Number(res.headers.get('content-length') || 0);
  const reader = res.body?.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  if (reader) {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        if (total > 0) {
          onProgress?.(Math.min(100, Math.round((loaded / total) * 100)));
        }
      }
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    chunks.push(buf);
    loaded = buf.byteLength;
    onProgress?.(100);
  }

  onProgress?.(100);
  const blobParts = chunks.map((c) => new Uint8Array(c));
  const blob = new Blob(blobParts, {
    type: res.headers.get('content-type') || 'application/octet-stream',
  });
  void recordClientDataUsage(blob.size || loaded, 'media_download');
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName || 'easycall-file';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}


