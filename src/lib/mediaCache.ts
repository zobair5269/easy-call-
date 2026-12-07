import type {
  DeviceStorageBreakdown,
  LocalDownloadItem,
  MediaGalleryCategory,
} from '../types/app';

const MEDIA_DB_NAME = 'easycall_media_cache_db';
const MEDIA_DB_VERSION = 1;
const DOWNLOADS_STORE = 'downloads';
const TEMP_CACHE_STORE = 'temp_cache';

export interface StoredDownloadRecord extends LocalDownloadItem {
  blob?: Blob;
}

export type TempCacheKind = 'image' | 'video' | 'file' | 'download_part';

export interface TempCacheRecord {
  key: string;
  kind: TempCacheKind;
  sizeBytes: number;
  mimeType: string;
  blob: Blob;
  updatedAt: number;
}

const memoryDownloads = new Map<string, StoredDownloadRecord>();
const memoryTempCache = new Map<string, TempCacheRecord>();

export function formatBytes(bytes?: number | null): string {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function extractMediaKeyFromUrl(rawUrl: string): string {
  const match = rawUrl.match(/\/api\/uploads\/([0-9a-f-]{36})/i);
  if (match) return match[1].toLowerCase();
  return rawUrl.split('?')[0];
}

function openMediaDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(MEDIA_DB_NAME, MEDIA_DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(DOWNLOADS_STORE)) {
          database.createObjectStore(DOWNLOADS_STORE, { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains(TEMP_CACHE_STORE)) {
          database.createObjectStore(TEMP_CACHE_STORE, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function listDownloadRecords(): Promise<StoredDownloadRecord[]> {
  const database = await openMediaDb();
  if (!database) {
    return Array.from(memoryDownloads.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(DOWNLOADS_STORE, 'readonly');
      const req = tx.objectStore(DOWNLOADS_STORE).getAll();
      req.onsuccess = () => {
        const list = Array.isArray(req.result) ? (req.result as StoredDownloadRecord[]) : [];
        database.close();
        resolve(list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)));
      };
      req.onerror = () => {
        database.close();
        resolve(Array.from(memoryDownloads.values()).sort((a, b) => b.updatedAt - a.updatedAt));
      };
    } catch {
      database.close();
      resolve(Array.from(memoryDownloads.values()).sort((a, b) => b.updatedAt - a.updatedAt));
    }
  });
}

export async function getDownloadRecord(id: string): Promise<StoredDownloadRecord | null> {
  const database = await openMediaDb();
  if (!database) {
    return memoryDownloads.get(id) || null;
  }
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(DOWNLOADS_STORE, 'readonly');
      const req = tx.objectStore(DOWNLOADS_STORE).get(id);
      req.onsuccess = () => {
        database.close();
        resolve((req.result as StoredDownloadRecord | undefined) || null);
      };
      req.onerror = () => {
        database.close();
        resolve(memoryDownloads.get(id) || null);
      };
    } catch {
      database.close();
      resolve(memoryDownloads.get(id) || null);
    }
  });
}

export async function saveDownloadRecord(record: StoredDownloadRecord): Promise<void> {
  memoryDownloads.set(record.id, record);
  const database = await openMediaDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(DOWNLOADS_STORE, 'readwrite');
      tx.objectStore(DOWNLOADS_STORE).put(record);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}

export async function removeDownloadRecord(id: string): Promise<void> {
  memoryDownloads.delete(id);
  const database = await openMediaDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(DOWNLOADS_STORE, 'readwrite');
      tx.objectStore(DOWNLOADS_STORE).delete(id);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}

export async function getTempCacheEntry(key: string): Promise<TempCacheRecord | null> {
  const database = await openMediaDb();
  if (!database) {
    return memoryTempCache.get(key) || null;
  }
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(TEMP_CACHE_STORE, 'readonly');
      const req = tx.objectStore(TEMP_CACHE_STORE).get(key);
      req.onsuccess = () => {
        database.close();
        resolve((req.result as TempCacheRecord | undefined) || null);
      };
      req.onerror = () => {
        database.close();
        resolve(memoryTempCache.get(key) || null);
      };
    } catch {
      database.close();
      resolve(memoryTempCache.get(key) || null);
    }
  });
}

export async function listTempCacheEntries(): Promise<TempCacheRecord[]> {
  const database = await openMediaDb();
  if (!database) {
    return Array.from(memoryTempCache.values());
  }
  return new Promise((resolve) => {
    try {
      const tx = database.transaction(TEMP_CACHE_STORE, 'readonly');
      const req = tx.objectStore(TEMP_CACHE_STORE).getAll();
      req.onsuccess = () => {
        database.close();
        resolve(Array.isArray(req.result) ? (req.result as TempCacheRecord[]) : []);
      };
      req.onerror = () => {
        database.close();
        resolve(Array.from(memoryTempCache.values()));
      };
    } catch {
      database.close();
      resolve(Array.from(memoryTempCache.values()));
    }
  });
}

export async function saveTempCacheEntry(entry: TempCacheRecord): Promise<void> {
  memoryTempCache.set(entry.key, entry);
  const database = await openMediaDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(TEMP_CACHE_STORE, 'readwrite');
      tx.objectStore(TEMP_CACHE_STORE).put(entry);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}

export async function removeTempCacheEntry(key: string): Promise<void> {
  memoryTempCache.delete(key);
  const database = await openMediaDb();
  if (!database) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(TEMP_CACHE_STORE, 'readwrite');
      tx.objectStore(TEMP_CACHE_STORE).delete(key);
      tx.oncomplete = () => {
        database.close();
        resolve();
      };
      tx.onerror = () => {
        database.close();
        resolve();
      };
    } catch {
      database.close();
      resolve();
    }
  });
}

export async function cacheTempMediaBlob(
  kind: 'image' | 'video' | 'file',
  mediaKey: string,
  blob: Blob
): Promise<void> {
  if (!mediaKey || !blob || blob.size <= 0) return;
  // Cap individual cached temp entry at 12 MB to avoid exhausting browser storage
  if (blob.size > 12 * 1024 * 1024) return;
  await saveTempCacheEntry({
    key: `${kind}:${mediaKey}`,
    kind,
    sizeBytes: blob.size,
    mimeType: blob.type || 'application/octet-stream',
    blob,
    updatedAt: Date.now(),
  });
}

export function getOfflineHistoryExactBytes(phoneE164: string): number {
  if (!phoneE164 || typeof window === 'undefined') return 0;
  try {
    const rawHistory = window.localStorage.getItem(`easycall_history_v1:${phoneE164}`) || '';
    const rawDrafts = window.localStorage.getItem(`easycall_drafts_v1:${phoneE164}`) || '';
    const enc = new TextEncoder();
    return enc.encode(rawHistory).byteLength + enc.encode(rawDrafts).byteLength;
  } catch {
    return 0;
  }
}

export async function computeDeviceStorageBreakdown(
  phoneE164: string
): Promise<DeviceStorageBreakdown> {
  const [downloads, tempEntries] = await Promise.all([
    listDownloadRecords(),
    listTempCacheEntries(),
  ]);

  let tempImageCacheBytes = 0;
  let tempVideoCacheBytes = 0;
  let tempFileCacheBytes = 0;
  let tempDownloadCacheBytes = 0;

  for (const t of tempEntries) {
    const sz = Number(t.blob?.size || t.sizeBytes || 0);
    if (t.kind === 'image') tempImageCacheBytes += sz;
    else if (t.kind === 'video') tempVideoCacheBytes += sz;
    else if (t.kind === 'file') tempFileCacheBytes += sz;
    else if (t.kind === 'download_part') tempDownloadCacheBytes += sz;
  }

  let downloadedPhotosBytes = 0;
  let downloadedVideosBytes = 0;
  let downloadedDocumentsBytes = 0;
  let downloadedVoiceBytes = 0;

  for (const d of downloads) {
    if (d.status !== 'completed') continue;
    const sz = Number(d.blob?.size || d.sizeBytes || d.downloadedBytes || 0);
    if (d.category === 'photos') downloadedPhotosBytes += sz;
    else if (d.category === 'videos') downloadedVideosBytes += sz;
    else if (d.category === 'documents') downloadedDocumentsBytes += sz;
    else if (d.category === 'voice') downloadedVoiceBytes += sz;
  }

  const offlineHistoryBytes = getOfflineHistoryExactBytes(phoneE164);

  let browserStorageUsageBytes: number | null = null;
  let browserStorageQuotaBytes: number | null = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      if (typeof est.usage === 'number') browserStorageUsageBytes = est.usage;
      if (typeof est.quota === 'number') browserStorageQuotaBytes = est.quota;
    }
  } catch {
    // Ignore storage estimate restriction
  }

  const totalAppCacheAndMediaBytes =
    tempImageCacheBytes +
    tempVideoCacheBytes +
    tempFileCacheBytes +
    tempDownloadCacheBytes +
    downloadedPhotosBytes +
    downloadedVideosBytes +
    downloadedDocumentsBytes +
    downloadedVoiceBytes +
    offlineHistoryBytes;

  return {
    totalAppCacheAndMediaBytes,
    tempImageCacheBytes,
    tempVideoCacheBytes,
    tempFileCacheBytes,
    tempDownloadCacheBytes,
    downloadedPhotosBytes,
    downloadedVideosBytes,
    downloadedDocumentsBytes,
    downloadedVoiceBytes,
    offlineHistoryBytes,
    browserStorageUsageBytes,
    browserStorageQuotaBytes,
  };
}

export async function clearTempCacheSafely(
  target: 'image' | 'video' | 'file' | 'download_part' | 'all_temp',
  activeDownloadingIds: Set<string> = new Set()
): Promise<{ removedCount: number; freedBytes: number }> {
  const entries = await listTempCacheEntries();
  let removedCount = 0;
  let freedBytes = 0;

  for (const entry of entries) {
    if (target !== 'all_temp' && entry.kind !== target) continue;
    // Never delete partial buffers belonging to an active in-progress download
    if (entry.kind === 'download_part') {
      const partId = entry.key.replace(/^part:/, '');
      if (activeDownloadingIds.has(partId)) continue;
    }
    const sz = Number(entry.blob?.size || entry.sizeBytes || 0);
    await removeTempCacheEntry(entry.key);
    removedCount += 1;
    freedBytes += sz;
  }

  return { removedCount, freedBytes };
}

export async function clearDownloadedCategorySafely(
  category: 'all' | MediaGalleryCategory
): Promise<{ removedCount: number; freedBytes: number }> {
  const records = await listDownloadRecords();
  let removedCount = 0;
  let freedBytes = 0;
  for (const r of records) {
    if (r.status === 'downloading') continue;
    if (category !== 'all' && r.category !== category) continue;
    const sz = Number(r.blob?.size || r.sizeBytes || r.downloadedBytes || 0);
    await removeDownloadRecord(r.id);
    await removeTempCacheEntry(`part:${r.id}`);
    removedCount += 1;
    freedBytes += sz;
  }
  return { removedCount, freedBytes };
}
