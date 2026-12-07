import {
  detectClientNetworkType,
  getAuthToken,
  initApiConfig,
  isNativeApkOrigin,
  recordClientDataUsage,
  resolveApiUrl,
} from './api';
import {
  cacheTempMediaBlob,
  extractMediaKeyFromUrl,
  getDownloadRecord,
  getTempCacheEntry,
  listDownloadRecords,
  removeDownloadRecord,
  removeTempCacheEntry,
  saveDownloadRecord,
  saveTempCacheEntry,
  type StoredDownloadRecord,
} from './mediaCache';
import type {
  LocalDownloadItem,
  MediaGalleryCategory,
  StorageDataSettings,
} from '../types/app';

type Listener = (items: LocalDownloadItem[]) => void;

const listeners = new Set<Listener>();
const activeControllers = new Map<string, AbortController>();
let itemsCache: LocalDownloadItem[] = [];
let initialized = false;
let initPromise: Promise<void> | null = null;

function stripBlob(r: StoredDownloadRecord): LocalDownloadItem {
  const { blob: _ignored, ...rest } = r;
  return rest;
}

function notifyListeners() {
  const snapshot = [...itemsCache];
  for (const fn of listeners) {
    fn(snapshot);
  }
}

export async function ensureDownloadManagerLoaded(): Promise<LocalDownloadItem[]> {
  if (initialized) return itemsCache;
  if (!initPromise) {
    initPromise = (async () => {
      const records = await listDownloadRecords();
      // Any leftover 'downloading' item from an interrupted browser tab becomes 'paused' cleanly
      const normalized: LocalDownloadItem[] = [];
      for (const rec of records) {
        if (rec.status === 'downloading') {
          const updated: StoredDownloadRecord = {
            ...rec,
            status: 'paused',
            updatedAt: Date.now(),
          };
          await saveDownloadRecord(updated);
          normalized.push(stripBlob(updated));
        } else {
          normalized.push(stripBlob(rec));
        }
      }
      itemsCache = normalized;
      initialized = true;
      notifyListeners();
    })().finally(() => {
      initPromise = null;
    });
  }
  await initPromise;
  return itemsCache;
}

export function getActiveDownloadingIds(): Set<string> {
  return new Set(activeControllers.keys());
}

export function getDownloadsSnapshot(): LocalDownloadItem[] {
  return itemsCache;
}

export function subscribeDownloads(listener: Listener): () => void {
  listeners.add(listener);
  void ensureDownloadManagerLoaded().then(() => {
    listener([...itemsCache]);
  });
  return () => {
    listeners.delete(listener);
  };
}

export function getLocalDownloadForMedia(mediaIdOrUrl: string): LocalDownloadItem | null {
  const key = extractMediaKeyFromUrl(mediaIdOrUrl);
  return itemsCache.find((d) => d.mediaId === key || d.id === key) || null;
}

export function shouldAutoDownloadMedia(
  category: MediaGalleryCategory,
  settings: StorageDataSettings | null | undefined
): boolean {
  if (!settings) {
    return category === 'photos' || category === 'voice';
  }
  const rule =
    category === 'photos'
      ? settings.autoPhotos
      : category === 'videos'
        ? settings.autoVideos
        : category === 'documents'
          ? settings.autoDocuments
          : settings.autoVoice;

  if (rule === 'never') return false;
  const net = detectClientNetworkType();
  if (settings.lowDataMode && net !== 'wifi') {
    return false;
  }
  if (rule === 'wifi') {
    return net === 'wifi';
  }
  return true;
}

function upsertCachedItem(item: LocalDownloadItem) {
  const idx = itemsCache.findIndex((i) => i.id === item.id);
  if (idx >= 0) {
    const next = [...itemsCache];
    next[idx] = item;
    itemsCache = next.sort((a, b) => b.updatedAt - a.updatedAt);
  } else {
    itemsCache = [item, ...itemsCache].sort((a, b) => b.updatedAt - a.updatedAt);
  }
  notifyListeners();
}

export interface StartDownloadInput {
  url: string;
  fileName: string;
  mimeType?: string;
  category: MediaGalleryCategory;
  sizeBytes?: number;
  messageId?: string;
  conversationType?: 'direct' | 'group';
  conversationId?: string;
  conversationTitle?: string;
  saveToBrowserDisk?: boolean;
}

export async function startOrResumeDownload(input: StartDownloadInput): Promise<LocalDownloadItem> {
  await ensureDownloadManagerLoaded();
  if (isNativeApkOrigin()) {
    await initApiConfig();
  }

  const mediaId = extractMediaKeyFromUrl(input.url);
  const id = `dl_${mediaId}`;

  // If already downloading, return current entry without duplicating
  if (activeControllers.has(id)) {
    const current = itemsCache.find((i) => i.id === id);
    if (current) return current;
  }

  const existingRecord = await getDownloadRecord(id);
  if (existingRecord && existingRecord.status === 'completed' && existingRecord.blob) {
    if (input.saveToBrowserDisk) {
      triggerBlobSaveDialog(existingRecord.blob, existingRecord.fileName || input.fileName);
    }
    upsertCachedItem(stripBlob(existingRecord));
    return stripBlob(existingRecord);
  }

  const partialEntry = await getTempCacheEntry(`part:${id}`);
  let existingPartialBlob: Blob | null =
    partialEntry && partialEntry.blob && partialEntry.blob.size > 0 ? partialEntry.blob : null;

  const controller = new AbortController();
  activeControllers.set(id, controller);

  const now = Date.now();
  const baseRecord: StoredDownloadRecord = {
    id,
    mediaId,
    messageId: input.messageId || existingRecord?.messageId,
    url: input.url,
    fileName: input.fileName || existingRecord?.fileName || 'media',
    mimeType: input.mimeType || existingRecord?.mimeType || 'application/octet-stream',
    category: input.category,
    sizeBytes: Number(input.sizeBytes || existingRecord?.sizeBytes || 0),
    downloadedBytes: existingPartialBlob ? existingPartialBlob.size : 0,
    progress:
      existingPartialBlob && (input.sizeBytes || existingRecord?.sizeBytes)
        ? Math.min(
            99,
            Math.round(
              (existingPartialBlob.size /
                Number(input.sizeBytes || existingRecord?.sizeBytes || 1)) *
                100
            )
          )
        : 0,
    status: 'downloading',
    errorMessage: undefined,
    conversationType: input.conversationType || existingRecord?.conversationType,
    conversationId: input.conversationId || existingRecord?.conversationId,
    conversationTitle: input.conversationTitle || existingRecord?.conversationTitle,
    createdAt: existingRecord?.createdAt || now,
    updatedAt: now,
  };

  await saveDownloadRecord(baseRecord);
  upsertCachedItem(stripBlob(baseRecord));

  const sep = input.url.includes('?') ? '&' : '?';
  const fetchUrl = resolveApiUrl(
    `${input.url}${sep}download=1&name=${encodeURIComponent(baseRecord.fileName)}`
  );
  const headers = new Headers();
  headers.set('X-Requested-With', 'EasyCallClient');
  const activeToken = getAuthToken();
  if (activeToken) {
    headers.set('Authorization', `Bearer ${activeToken}`);
  }
  if (existingPartialBlob && existingPartialBlob.size > 0) {
    headers.set('Range', `bytes=${existingPartialBlob.size}-`);
  }

  let loadedDelta = 0;
  let resolvedMime = baseRecord.mimeType || 'application/octet-stream';
  let totalBytes = baseRecord.sizeBytes;
  const chunks: BlobPart[] = existingPartialBlob ? [existingPartialBlob] : [];
  let currentDownloaded = existingPartialBlob ? existingPartialBlob.size : 0;

  try {
    const res = await fetch(fetchUrl, {
      credentials: 'include',
      headers,
      signal: controller.signal,
    });

    if (!res.ok && res.status !== 206) {
      throw new Error(`Download failed (${res.status}).`);
    }

    const isPartial = res.status === 206;
    if (!isPartial) {
      // Server ignored Range or returned full file; reset partial buffer
      existingPartialBlob = null;
      chunks.length = 0;
      currentDownloaded = 0;
    }

    const contentRange = res.headers.get('content-range');
    if (contentRange) {
      const m = contentRange.match(/\/(\d+)$/);
      if (m) totalBytes = Number(m[1]) || totalBytes;
    } else {
      const cl = Number(res.headers.get('content-length') || 0);
      if (cl > 0) {
        totalBytes = isPartial && existingPartialBlob ? existingPartialBlob.size + cl : cl;
      }
    }

    resolvedMime =
      res.headers.get('content-type')?.split(';')[0] ||
      baseRecord.mimeType ||
      'application/octet-stream';

    let lastEmitAt = 0;

    const reader = res.body?.getReader();
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) {
          chunks.push(new Uint8Array(value));
          currentDownloaded += value.byteLength;
          loadedDelta += value.byteLength;

          const ts = Date.now();
          if (ts - lastEmitAt > 140) {
            lastEmitAt = ts;
            const pct =
              totalBytes > 0
                ? Math.min(99, Math.max(1, Math.round((currentDownloaded / totalBytes) * 100)))
                : 50;
            upsertCachedItem({
              ...stripBlob(baseRecord),
              mimeType: resolvedMime,
              sizeBytes: totalBytes || currentDownloaded,
              downloadedBytes: currentDownloaded,
              progress: pct,
              status: 'downloading',
              updatedAt: ts,
            });
          }
        }
      }
    } else {
      const arr = new Uint8Array(await res.arrayBuffer());
      chunks.push(arr);
      currentDownloaded += arr.byteLength;
      loadedDelta += arr.byteLength;
    }

    const finalBlob = new Blob(chunks, { type: resolvedMime });
    const finalSize = finalBlob.size || totalBytes || currentDownloaded;

    const completedRecord: StoredDownloadRecord = {
      ...baseRecord,
      mimeType: resolvedMime,
      sizeBytes: finalSize,
      downloadedBytes: finalSize,
      progress: 100,
      status: 'completed',
      errorMessage: undefined,
      updatedAt: Date.now(),
      blob: finalBlob,
    };

    await saveDownloadRecord(completedRecord);
    await removeTempCacheEntry(`part:${id}`);
    activeControllers.delete(id);

    // Also store preview cache reference cleanly for temporary cache breakdown metrics when applicable
    const tempKind =
      input.category === 'photos' ? 'image' : input.category === 'videos' ? 'video' : 'file';
    await cacheTempMediaBlob(tempKind, mediaId, finalBlob);

    if (loadedDelta > 0) {
      void recordClientDataUsage(loadedDelta, 'media_download');
    }

    if (input.saveToBrowserDisk) {
      triggerBlobSaveDialog(finalBlob, completedRecord.fileName);
    }

    const dto = stripBlob(completedRecord);
    upsertCachedItem(dto);
    return dto;
  } catch (err) {
    activeControllers.delete(id);

    const existingNow = await getDownloadRecord(id);
    const wasPausedOrCancelled =
      existingNow?.status === 'paused' || existingNow?.status === 'cancelled';

    if (err instanceof DOMException && err.name === 'AbortError' && wasPausedOrCancelled) {
      if (existingNow?.status === 'paused') {
        if (chunks.length > 0 && currentDownloaded > 0) {
          const partialBlob = new Blob(chunks, { type: resolvedMime });
          await saveTempPartialBuffer(id, partialBlob, resolvedMime);
          const pct =
            totalBytes > 0
              ? Math.min(99, Math.round((partialBlob.size / totalBytes) * 100))
              : existingNow.progress;
          const updatedPaused: StoredDownloadRecord = {
            ...existingNow,
            mimeType: resolvedMime,
            sizeBytes: totalBytes || partialBlob.size,
            downloadedBytes: partialBlob.size,
            progress: pct,
            status: 'paused',
            updatedAt: Date.now(),
          };
          await saveDownloadRecord(updatedPaused);
          upsertCachedItem(stripBlob(updatedPaused));
          if (loadedDelta > 0) {
            void recordClientDataUsage(loadedDelta, 'media_download');
          }
          return stripBlob(updatedPaused);
        }
        upsertCachedItem(stripBlob(existingNow));
        return stripBlob(existingNow);
      }
      if (loadedDelta > 0) {
        void recordClientDataUsage(loadedDelta, 'media_download');
      }
      return stripBlob(existingNow);
    }

    if (chunks.length > 0 && currentDownloaded > 0) {
      const partialBlob = new Blob(chunks, { type: resolvedMime });
      await saveTempPartialBuffer(id, partialBlob, resolvedMime);
    }

    if (loadedDelta > 0) {
      void recordClientDataUsage(loadedDelta, 'media_download');
    }

    const errMsg =
      typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'No internet connection. Tap Retry when back online.'
        : err instanceof Error
          ? err.message
          : 'Download failed.';

    const failedRecord: StoredDownloadRecord = {
      ...baseRecord,
      mimeType: resolvedMime,
      sizeBytes: totalBytes || currentDownloaded,
      downloadedBytes: currentDownloaded,
      progress:
        totalBytes > 0 ? Math.min(99, Math.round((currentDownloaded / totalBytes) * 100)) : 0,
      status: 'failed',
      errorMessage: errMsg,
      updatedAt: Date.now(),
    };
    await saveDownloadRecord(failedRecord);
    const dto = stripBlob(failedRecord);
    upsertCachedItem(dto);
    throw new Error(errMsg);
  }
}

export async function pauseDownload(id: string): Promise<void> {
  const existing = await getDownloadRecord(id);
  const currentCached = itemsCache.find((i) => i.id === id);
  if (existing) {
    const paused: StoredDownloadRecord = {
      ...existing,
      downloadedBytes: currentCached?.downloadedBytes ?? existing.downloadedBytes,
      progress: currentCached?.progress ?? existing.progress,
      status: 'paused',
      updatedAt: Date.now(),
    };
    await saveDownloadRecord(paused);
    upsertCachedItem(stripBlob(paused));
  }
  const ctrl = activeControllers.get(id);
  if (ctrl) {
    ctrl.abort();
    activeControllers.delete(id);
  }
}

export async function resumeDownload(id: string): Promise<LocalDownloadItem | null> {
  const rec = await getDownloadRecord(id);
  if (!rec) return null;
  return startOrResumeDownload({
    url: rec.url,
    fileName: rec.fileName,
    mimeType: rec.mimeType,
    category: rec.category,
    sizeBytes: rec.sizeBytes,
    messageId: rec.messageId,
    conversationType: rec.conversationType,
    conversationId: rec.conversationId,
    conversationTitle: rec.conversationTitle,
  });
}

export async function cancelDownload(id: string): Promise<void> {
  const existing = await getDownloadRecord(id);
  if (existing) {
    await saveDownloadRecord({ ...existing, status: 'cancelled', updatedAt: Date.now() });
  }
  const ctrl = activeControllers.get(id);
  if (ctrl) {
    ctrl.abort();
    activeControllers.delete(id);
  }
  await removeTempCacheEntry(`part:${id}`);
  await removeDownloadRecord(id);
  itemsCache = itemsCache.filter((i) => i.id !== id);
  notifyListeners();
}

export async function removeCompletedDownloadCopy(id: string): Promise<void> {
  const ctrl = activeControllers.get(id);
  if (ctrl) {
    ctrl.abort();
    activeControllers.delete(id);
  }
  await removeTempCacheEntry(`part:${id}`);
  await removeDownloadRecord(id);
  itemsCache = itemsCache.filter((i) => i.id !== id);
  notifyListeners();
}

export async function saveTempPartialBuffer(
  id: string,
  blob: Blob,
  mimeType: string
): Promise<void> {
  await saveTempCacheEntry({
    key: `part:${id}`,
    kind: 'download_part',
    sizeBytes: blob.size,
    mimeType,
    blob,
    updatedAt: Date.now(),
  });
}

export function triggerBlobSaveDialog(blob: Blob, fileName: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = fileName || 'easycall-file';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
}

export async function openDownloadedFile(id: string): Promise<boolean> {
  const rec = await getDownloadRecord(id);
  if (!rec || !rec.blob) return false;
  triggerBlobSaveDialog(rec.blob, rec.fileName);
  return true;
}

export async function getDownloadedFileObjectUrl(id: string): Promise<string | null> {
  const rec = await getDownloadRecord(id);
  if (!rec || !rec.blob) return null;
  return URL.createObjectURL(rec.blob);
}

export async function shareDownloadedOrRemoteFile(params: {
  downloadId?: string;
  url?: string;
  fileName: string;
  mimeType?: string;
  category?: MediaGalleryCategory;
}): Promise<'shared' | 'saved_fallback'> {
  let blob: Blob | undefined;
  let mimeType = params.mimeType || 'application/octet-stream';

  if (params.downloadId) {
    const rec = await getDownloadRecord(params.downloadId);
    if (rec?.blob) {
      blob = rec.blob;
      mimeType = rec.mimeType || mimeType;
    }
  }

  if (!blob && params.url) {
    const mediaId = extractMediaKeyFromUrl(params.url);
    const existing = await getDownloadRecord(`dl_${mediaId}`);
    if (existing?.blob) {
      blob = existing.blob;
      mimeType = existing.mimeType || mimeType;
    } else {
      await startOrResumeDownload({
        url: params.url,
        fileName: params.fileName,
        mimeType,
        category: params.category || 'documents',
      });
      const after = await getDownloadRecord(`dl_${mediaId}`);
      if (after?.blob) {
        blob = after.blob;
        mimeType = after.mimeType || mimeType;
      }
    }
  }

  if (blob && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      const file = new File([blob], params.fileName || 'easycall-media', { type: mimeType });
      const navShareData: ShareData = { files: [file], title: params.fileName };
      if (!navigator.canShare || navigator.canShare(navShareData)) {
        await navigator.share(navShareData);
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'shared';
      }
      // Fall through to local download save fallback
    }
  }

  if (blob) {
    triggerBlobSaveDialog(blob, params.fileName);
  }
  return 'saved_fallback';
}
