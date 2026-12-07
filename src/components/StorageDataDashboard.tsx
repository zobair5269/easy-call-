import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  BarChart3,
  Check,
  CheckCircle2,
  CloudUpload,
  Database,
  Download,
  ExternalLink,
  FileText,
  Film,
  HardDrive,
  HardDriveDownload,
  Image as ImageIcon,
  Loader2,
  Mic,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  apiFetch,
  detectClientNetworkType,
  getAuthToken,
  initApiConfig,
  isNativeApkOrigin,
  resolveApiUrl,
} from '../lib/api';
import {
  cancelDownload,
  getActiveDownloadingIds,
  openDownloadedFile,
  pauseDownload,
  removeCompletedDownloadCopy,
  resumeDownload,
  shareDownloadedOrRemoteFile,
  startOrResumeDownload,
  subscribeDownloads,
  triggerBlobSaveDialog,
} from '../lib/downloadManager';
import { clearLocalHistory } from '../lib/localHistory';
import {
  clearTempCacheSafely,
  computeDeviceStorageBreakdown,
  formatBytes,
} from '../lib/mediaCache';
import type {
  AutoDownloadRule,
  ChatBackupItem,
  DataUsageSummary,
  DeviceStorageBreakdown,
  LocalDownloadItem,
  SelfUser,
  ServerStorageSummary,
  StorageDataSettings,
  UploadQuality,
} from '../types/app';
import { PWAInstallButton } from './PWAInstallButton';

interface StorageDataDashboardProps {
  selfUser: SelfUser;
  isAdminEligible: boolean;
  hiddenUnlockToken?: string | null;
  storageSettings: StorageDataSettings | null;
  onStorageSettingsUpdated: (settings: StorageDataSettings) => void;
  onUserUpdated: (user: SelfUser) => void;
  onOpenMediaGallery: () => void;
  onOpenConversation?: (
    conversationType: 'direct' | 'group',
    conversationId: string,
    messageId?: string
  ) => void;
  onOpenAdmin: () => void;
  onMessagesRestored?: () => void;
}

type StorageTab = 'overview' | 'downloads' | 'autoDownload' | 'dataQuality' | 'largeFiles' | 'backup';
type DownloadFilterTab = 'active' | 'completed' | 'failed';

export const StorageDataDashboard: React.FC<StorageDataDashboardProps> = ({
  selfUser,
  isAdminEligible,
  hiddenUnlockToken = null,
  storageSettings,
  onStorageSettingsUpdated,
  onUserUpdated,
  onOpenMediaGallery,
  onOpenConversation,
  onOpenAdmin,
  onMessagesRestored,
}) => {
  const [activeTab, setActiveTab] = useState<StorageTab>('overview');
  const [serverSummary, setServerSummary] = useState<ServerStorageSummary | null>(null);
  const [deviceBreakdown, setDeviceBreakdown] = useState<DeviceStorageBreakdown | null>(null);
  const [dataUsage, setDataUsage] = useState<DataUsageSummary | null>(null);
  const [backups, setBackups] = useState<ChatBackupItem[]>([]);
  const [downloads, setDownloads] = useState<LocalDownloadItem[]>([]);

  const [loadingOverview, setLoadingOverview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Cache cleaner confirmation
  const [confirmCacheClear, setConfirmCacheClear] = useState<
    'image' | 'video' | 'file' | 'download_part' | 'offline_history' | null
  >(null);
  const [clearingSynced, setClearingSynced] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);

  // Download Manager tabs & confirm local copy deletion
  const [dlFilter, setDlFilter] = useState<DownloadFilterTab>('active');
  const [confirmRemoveDlId, setConfirmRemoveDlId] = useState<string | null>(null);

  // Settings saving
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmResetUsage, setConfirmResetUsage] = useState(false);

  // Large files search/filter
  const [largeFileSearch, setLargeFileSearch] = useState('');
  const [largeFileSource, setLargeFileSource] = useState<'server' | 'downloaded'>('server');

  // Backup state
  const [backupOpts, setBackupOpts] = useState({
    includeText: true,
    includePhotos: true,
    includeVideos: false,
    includeDocuments: true,
    includeVoice: true,
    includeHiddenChats: false,
  });
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [confirmRestoreBackup, setConfirmRestoreBackup] = useState<ChatBackupItem | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [confirmDeleteBackupId, setConfirmDeleteBackupId] = useState<string | null>(null);
  const [downloadingBackupId, setDownloadingBackupId] = useState<string | null>(null);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  const refreshDeviceStorage = useCallback(async () => {
    const breakdown = await computeDeviceStorageBreakdown(selfUser.phoneE164);
    setDeviceBreakdown(breakdown);
  }, [selfUser.phoneE164]);

  const refreshBackendData = useCallback(async () => {
    setLoadingOverview(true);
    setError(null);
    try {
      const headers = hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined;
      const [summaryRes, settingsRes, usageRes, backupsRes] = await Promise.all([
        apiFetch<ServerStorageSummary>('/api/storage/summary', { headers }),
        apiFetch<{ settings: StorageDataSettings }>('/api/storage/settings'),
        apiFetch<{ usage: DataUsageSummary }>('/api/data-usage'),
        apiFetch<{ backups: ChatBackupItem[] }>('/api/backups'),
      ]);
      setServerSummary(summaryRes);
      onStorageSettingsUpdated(settingsRes.settings);
      setDataUsage(usageRes.usage);
      setBackups(backupsRes.backups || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load storage details.');
    } finally {
      setLoadingOverview(false);
    }
  }, [hiddenUnlockToken, onStorageSettingsUpdated]);

  useEffect(() => {
    void refreshDeviceStorage();
    void refreshBackendData();
  }, [refreshDeviceStorage, refreshBackendData]);

  useEffect(() => {
    return subscribeDownloads((list) => {
      setDownloads(list);
      void refreshDeviceStorage();
    });
  }, [refreshDeviceStorage]);

  const effectiveSettings: StorageDataSettings = storageSettings || {
    autoPhotos: 'wifi_mobile',
    autoVideos: 'wifi',
    autoDocuments: 'wifi',
    autoVoice: 'wifi_mobile',
    lowDataMode: Boolean(selfUser.dataSaver),
    uploadQuality: 'standard',
    updatedAt: 0,
  };

  const handlePatchStorageSettings = async (patch: Partial<StorageDataSettings>) => {
    setSavingSettings(true);
    setError(null);
    try {
      const res = await apiFetch<{ settings: StorageDataSettings }>('/api/storage/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onStorageSettingsUpdated(res.settings);
      if (typeof patch.lowDataMode === 'boolean') {
        onUserUpdated({ ...selfUser, dataSaver: patch.lowDataMode });
      }
      showNotice('Storage & media preferences updated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleClearCacheTarget = async () => {
    if (!confirmCacheClear || clearingCache) return;
    setClearingCache(true);
    setError(null);
    try {
      if (confirmCacheClear === 'offline_history') {
        clearLocalHistory(selfUser.phoneE164);
        await refreshDeviceStorage();
        showNotice('Offline message & call snapshot cache cleared. Server messages remain safe.');
      } else {
        const res = await clearTempCacheSafely(confirmCacheClear, getActiveDownloadingIds());
        await refreshDeviceStorage();
        showNotice(
          `Cleared ${res.removedCount} cached item${res.removedCount === 1 ? '' : 's'} (${formatBytes(
            res.freedBytes
          )} freed). Original chats and saved downloads were kept.`
        );
      }
      setConfirmCacheClear(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear cache.');
    } finally {
      setClearingCache(false);
    }
  };

  const handleCreateBackup = async () => {
    if (creatingBackup) return;
    setCreatingBackup(true);
    setError(null);
    try {
      const res = await apiFetch<{ backup: ChatBackupItem }>('/api/backups/create', {
        method: 'POST',
        headers: hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
        body: JSON.stringify(backupOpts),
      });
      setBackups((prev) => [res.backup, ...prev.filter((b) => b.id !== res.backup.id)]);
      showNotice(
        `Backup completed: ${res.backup.messageCount} messages, ${res.backup.mediaCount} media files (${formatBytes(
          res.backup.sizeBytes
        )})`
      );
      void refreshBackendData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup creation failed.');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleDownloadPrivateBackup = async (backup: ChatBackupItem) => {
    if (downloadingBackupId) return;
    setDownloadingBackupId(backup.id);
    setError(null);
    try {
      if (isNativeApkOrigin()) await initApiConfig();
      const tok = getAuthToken();
      const headers = new Headers();
      headers.set('X-Requested-With', 'EasyCallClient');
      if (tok) headers.set('Authorization', `Bearer ${tok}`);
      const res = await fetch(resolveApiUrl(`/api/backups/${encodeURIComponent(backup.id)}/download`), {
        credentials: 'include',
        headers,
      });
      if (!res.ok) {
        throw new Error(`Unable to download backup (${res.status}).`);
      }
      const blob = await res.blob();
      triggerBlobSaveDialog(blob, backup.fileName || `easycall-backup-${backup.id.slice(0, 8)}.ecbak`);
      showNotice('Private backup downloaded cleanly');
      void refreshBackendData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download backup.');
    } finally {
      setDownloadingBackupId(null);
    }
  };

  const handleConfirmRestore = async () => {
    if (!confirmRestoreBackup || restoringId) return;
    setRestoringId(confirmRestoreBackup.id);
    setError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        restoredMessages: number;
        restoredMedia: number;
        skippedMessages: number;
        backup: ChatBackupItem;
      }>(`/api/backups/${encodeURIComponent(confirmRestoreBackup.id)}/restore`, {
        method: 'POST',
        body: JSON.stringify({ confirmRestore: true }),
      });
      setBackups((prev) => prev.map((b) => (b.id === res.backup.id ? res.backup : b)));
      setConfirmRestoreBackup(null);
      showNotice(
        `Restore complete: ${res.restoredMessages} messages & ${res.restoredMedia} media files restored (${res.skippedMessages} already present).`
      );
      onMessagesRestored?.();
      void refreshBackendData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup restore failed.');
    } finally {
      setRestoringId(null);
    }
  };

  const handleDeleteBackup = async (backupId: string) => {
    setError(null);
    try {
      await apiFetch(`/api/backups/${encodeURIComponent(backupId)}`, { method: 'DELETE' });
      setBackups((prev) => prev.filter((b) => b.id !== backupId));
      setConfirmDeleteBackupId(null);
      showNotice('Backup removed');
      void refreshBackendData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete backup.');
    }
  };

  const filteredDownloads = useMemo(() => {
    return downloads.filter((d) => {
      if (dlFilter === 'active') return d.status === 'downloading' || d.status === 'paused';
      if (dlFilter === 'completed') return d.status === 'completed';
      return d.status === 'failed' || d.status === 'cancelled';
    });
  }, [downloads, dlFilter]);

  const activeDlCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'paused'
  ).length;
  const completedDlCount = downloads.filter((d) => d.status === 'completed').length;
  const failedDlCount = downloads.filter((d) => d.status === 'failed').length;

  const clientNet = detectClientNetworkType();

  return (
    <div className="p-4 space-y-4">
      {/* Top Quick Card: Media Gallery Launcher + Refresh */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0088FF] shrink-0">
            <ImageIcon className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              Shared Media Gallery
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {serverSummary
                ? `${serverSummary.itemCount} media files · ${formatBytes(serverSummary.totalBytes)} total`
                : 'Browse Photos, Videos, Documents & Voice across chats'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => {
              void refreshDeviceStorage();
              void refreshBackendData();
            }}
            aria-label="Refresh storage stats"
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw className={`h-4 w-4 ${loadingOverview ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={onOpenMediaGallery}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-3.5 text-xs font-semibold text-white hover:bg-[#0075DB]"
          >
            <span>Open Gallery</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ['overview', 'Storage & Cache', HardDrive],
            ['downloads', `Downloads${activeDlCount ? ` (${activeDlCount})` : ''}`, HardDriveDownload],
            ['autoDownload', 'Auto-Download', Download],
            ['dataQuality', 'Data & Quality', BarChart3],
            ['largeFiles', 'Large Files', Database],
            ['backup', 'Chat Backup', CloudUpload],
          ] as Array<[StorageTab, string, React.ElementType]>
        ).map(([tabKey, label, Icon]) => {
          const active = activeTab === tabKey;
          return (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#0088FF] text-white shadow-xs'
                  : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {notice && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-900 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {error && (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* TAB 1: STORAGE USAGE DASHBOARD & SAFE CACHE CLEANER */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {/* Server Storage Breakdown */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Account Media &amp; Backup Storage
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Real server-side size across your accessible chats, groups &amp; backups
                </p>
              </div>
              <span className="text-sm font-bold text-[#0088FF] tabular-nums">
                {serverSummary ? formatBytes(serverSummary.totalBytes) : '—'}
              </span>
            </div>

            {serverSummary && (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                  <p className="text-slate-500 dark:text-slate-400">Photos</p>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatBytes(serverSummary.photosBytes)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                  <p className="text-slate-500 dark:text-slate-400">Videos</p>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatBytes(serverSummary.videosBytes)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                  <p className="text-slate-500 dark:text-slate-400">Documents</p>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatBytes(serverSummary.documentsBytes)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                  <p className="text-slate-500 dark:text-slate-400">Voice Messages</p>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatBytes(serverSummary.voiceBytes)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                  <p className="text-slate-500 dark:text-slate-400">Profile &amp; Wallpaper</p>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatBytes(serverSummary.profileAndWallpaperBytes)}
                  </p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                  <p className="text-slate-500 dark:text-slate-400">
                    Backups ({serverSummary.backupCount})
                  </p>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white tabular-nums">
                    {formatBytes(serverSummary.backupBytes)}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* On-Device Storage & Safe Cache Cleaner */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  On-Device Cache &amp; Offline Downloads
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Measured directly from local IndexedDB &amp; device storage APIs
                </p>
              </div>
              <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                {deviceBreakdown ? formatBytes(deviceBreakdown.totalAppCacheAndMediaBytes) : '—'}
              </span>
            </div>

            {deviceBreakdown && (
              <>
                {deviceBreakdown.browserStorageQuotaBytes !== null && (
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-600 dark:text-slate-300">
                        Browser Origin Storage Used / Available Quota
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                        {formatBytes(deviceBreakdown.browserStorageUsageBytes)} /{' '}
                        {formatBytes(deviceBreakdown.browserStorageQuotaBytes)}
                      </span>
                    </div>
                  </div>
                )}

                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                  {(
                    [
                      [
                        'image',
                        'Temporary Image Cache',
                        deviceBreakdown.tempImageCacheBytes,
                        'Cached image thumbnails & previews',
                      ],
                      [
                        'video',
                        'Temporary Video Cache',
                        deviceBreakdown.tempVideoCacheBytes,
                        'Cached video playback previews',
                      ],
                      [
                        'file',
                        'Temporary File Cache',
                        deviceBreakdown.tempFileCacheBytes,
                        'Temporary document & audio cache',
                      ],
                      [
                        'download_part',
                        'Partial Download Buffers',
                        deviceBreakdown.tempDownloadCacheBytes,
                        'Paused or interrupted download chunks (active downloads protected)',
                      ],
                      [
                        'offline_history',
                        'Offline History & Drafts Snapshot',
                        deviceBreakdown.offlineHistoryBytes,
                        'Local message & call history cache',
                      ],
                    ] as const
                  ).map(([cacheKey, title, bytes, desc]) => (
                    <div
                      key={cacheKey}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-white dark:bg-slate-900"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">
                          {title}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">{desc}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                          {formatBytes(bytes)}
                        </span>
                        <button
                          type="button"
                          disabled={bytes === 0}
                          onClick={() => setConfirmCacheClear(cacheKey)}
                          className="min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 disabled:opacity-40"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}

            {confirmCacheClear && (
              <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3.5 space-y-2">
                <p className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                  Clear {confirmCacheClear.replace('_', ' ')} on this device? Your original chat
                  messages, account session, and server media stay completely safe.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={() => setConfirmCacheClear(null)}
                    className="flex-1 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={clearingCache}
                    onClick={() => void handleClearCacheTarget()}
                    className="flex-1 min-h-[36px] rounded-lg bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {clearingCache ? 'Clearing...' : 'Confirm Clear'}
                  </button>
                </div>
              </div>
            )}

            {/* Preserved Phase 1 Synced Phonebook Cleanup */}
            <button
              type="button"
              disabled={clearingSynced}
              onClick={async () => {
                setClearingSynced(true);
                setError(null);
                try {
                  await apiFetch('/api/contacts/clear-synced', { method: 'POST' });
                  showNotice('Synced phonebook contacts cleared.');
                } catch (err) {
                  setError(
                    err instanceof Error ? err.message : 'Could not clear synced contacts.'
                  );
                } finally {
                  setClearingSynced(false);
                }
              }}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${clearingSynced ? 'animate-spin' : ''}`} />
              <span>
                {clearingSynced ? 'Clearing synced phonebook...' : 'Clear synced phonebook data'}
              </span>
            </button>
          </div>

          <div className="pt-1 flex flex-wrap items-center gap-3">
            <PWAInstallButton />
            {isAdminEligible && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#0088FF] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0075DB]"
              >
                <Download className="h-4 w-4" />
                <span>Android APK Builder</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: DOWNLOAD MANAGER */}
      {activeTab === 'downloads' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1">
            {(
              [
                ['active', `Active (${activeDlCount})`],
                ['completed', `Completed (${completedDlCount})`],
                ['failed', `Failed (${failedDlCount})`],
              ] as Array<[DownloadFilterTab, string]>
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setDlFilter(k)}
                className={`min-h-[36px] rounded-lg text-xs font-semibold transition-colors ${
                  dlFilter === k
                    ? 'bg-[#0088FF] text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredDownloads.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-12 text-center space-y-1.5">
              <HardDriveDownload className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No {dlFilter} downloads
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Downloads from chats, groups, or the Media Gallery appear here with pause, resume, and share controls.
              </p>
            </div>
          ) : (
            filteredDownloads.map((dl) => (
              <div
                key={dl.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {dl.fileName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                      {dl.category} · {formatBytes(dl.downloadedBytes)} /{' '}
                      {dl.sizeBytes > 0 ? formatBytes(dl.sizeBytes) : 'Unknown'}
                      {dl.conversationTitle ? ` · ${dl.conversationTitle}` : ''}
                    </p>
                  </div>
                  <span className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-bold text-slate-700 dark:text-slate-200 capitalize tabular-nums shrink-0">
                    {dl.status === 'downloading' ? `${dl.progress}%` : dl.status}
                  </span>
                </div>

                {(dl.status === 'downloading' || dl.status === 'paused') && (
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className={`h-full transition-all ${
                        dl.status === 'paused' ? 'bg-amber-500' : 'bg-[#0088FF]'
                      }`}
                      style={{ width: `${Math.max(4, dl.progress)}%` }}
                    />
                  </div>
                )}

                {dl.errorMessage && (
                  <p className="text-xs text-rose-600 dark:text-rose-400">{dl.errorMessage}</p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {dl.status === 'downloading' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void pauseDownload(dl.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <Pause className="h-3.5 w-3.5" />
                        <span>Pause</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void cancelDownload(dl.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400"
                      >
                        <X className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                    </>
                  )}

                  {(dl.status === 'paused' || dl.status === 'failed') && (
                    <>
                      <button
                        type="button"
                        onClick={() => void resumeDownload(dl.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-[#0088FF] px-3 text-xs font-semibold text-white"
                      >
                        {dl.status === 'paused' ? (
                          <Play className="h-3.5 w-3.5" />
                        ) : (
                          <RotateCcw className="h-3.5 w-3.5" />
                        )}
                        <span>{dl.status === 'paused' ? 'Resume' : 'Retry'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void cancelDownload(dl.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Cancel</span>
                      </button>
                    </>
                  )}

                  {dl.status === 'completed' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void openDownloadedFile(dl.id)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-[#0088FF] px-3 text-xs font-semibold text-white"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Open / Save File</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void shareDownloadedOrRemoteFile({
                            downloadId: dl.id,
                            url: dl.url,
                            fileName: dl.fileName,
                            mimeType: dl.mimeType,
                            category: dl.category,
                          })
                        }
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share</span>
                      </button>
                      {confirmRemoveDlId === dl.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await removeCompletedDownloadCopy(dl.id);
                              setConfirmRemoveDlId(null);
                              showNotice('Local downloaded copy removed (chat message preserved).');
                            }}
                            className="min-h-[34px] rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white"
                          >
                            Confirm Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRemoveDlId(null)}
                            className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveDlId(dl.id)}
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Remove local copy</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 3: AUTOMATIC MEDIA DOWNLOAD SETTINGS */}
      {activeTab === 'autoDownload' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                Automatic Media Download Rules
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Choose when Easy Call saves media automatically on this account
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
              <Wifi className="h-3.5 w-3.5 text-[#0088FF]" />
              <span>
                {clientNet === 'wifi'
                  ? 'Wi-Fi'
                  : clientNet === 'mobile'
                    ? 'Mobile Data'
                    : 'Network Auto'}
              </span>
            </span>
          </div>

          {(
            [
              ['autoPhotos', 'Photos', ImageIcon, effectiveSettings.autoPhotos],
              ['autoVideos', 'Videos', Film, effectiveSettings.autoVideos],
              ['autoDocuments', 'Documents & Files', FileText, effectiveSettings.autoDocuments],
              ['autoVoice', 'Voice Messages', Mic, effectiveSettings.autoVoice],
            ] as Array<[keyof StorageDataSettings, string, React.ElementType, AutoDownloadRule]>
          ).map(([fieldKey, label, Icon, currentRule]) => (
            <div key={fieldKey} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800 first:border-t-0 first:pt-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Icon className="h-4 w-4 text-[#0088FF]" />
                <span>{label}</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1">
                {(
                  [
                    ['wifi_mobile', 'Wi-Fi & Mobile'],
                    ['wifi', 'Wi-Fi Only'],
                    ['never', 'Never (Manual)'],
                  ] as Array<[AutoDownloadRule, string]>
                ).map(([ruleVal, ruleLabel]) => (
                  <button
                    key={ruleVal}
                    type="button"
                    disabled={savingSettings}
                    onClick={() =>
                      void handlePatchStorageSettings({ [fieldKey]: ruleVal })
                    }
                    className={`min-h-[34px] rounded-lg px-2 text-[11px] font-semibold transition-colors ${
                      currentRule === ruleVal
                        ? 'bg-white dark:bg-slate-900 text-[#0088FF] shadow-xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {ruleLabel}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* TAB 4: DATA USAGE & MEDIA UPLOAD QUALITY */}
      {activeTab === 'dataQuality' && (
        <div className="space-y-4">
          {/* Media Upload Quality */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                Media Upload Quality
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Controls compression when you send photos in 1:1 chats and groups
              </p>
            </div>
            <div className="space-y-2">
              {(
                [
                  [
                    'original',
                    'Original Quality',
                    'Preserves original resolution & details (larger uploads, up to 5 MB direct)',
                  ],
                  [
                    'standard',
                    'Standard (Recommended)',
                    'Balanced 1280px compression for crisp sharing and fast uploads',
                  ],
                  [
                    'data_saver',
                    'Data Saving Mode',
                    'Compact 960px compression to conserve mobile data',
                  ],
                ] as Array<[UploadQuality, string, string]>
              ).map(([qVal, qTitle, qDesc]) => {
                const selected = effectiveSettings.uploadQuality === qVal;
                return (
                  <button
                    key={qVal}
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handlePatchStorageSettings({ uploadQuality: qVal })}
                    className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-start transition-colors ${
                      selected
                        ? 'border-[#0088FF] bg-sky-50/70 dark:bg-sky-950/30'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{qTitle}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {qDesc}
                      </p>
                    </div>
                    {selected && <CheckCircle2 className="h-4 w-4 text-[#0088FF] shrink-0 mt-0.5" />}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Low Data Mode & Real Tracked Data Usage */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Low-Data Mode
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pauses automatic downloads off Wi-Fi and lowers call bitrate
                </p>
              </div>
              <input
                type="checkbox"
                checked={effectiveSettings.lowDataMode}
                disabled={savingSettings}
                onChange={(e) =>
                  void handlePatchStorageSettings({ lowDataMode: e.target.checked })
                }
                className="h-5 w-5 accent-[#0088FF] rounded-sm"
              />
            </label>

            {dataUsage && (
              <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Tracked Transfer Statistics
                  </p>
                  <span className="text-xs font-bold text-[#0088FF] tabular-nums">
                    Total: {formatBytes(dataUsage.totalBytes)}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <p className="text-slate-500 dark:text-slate-400">Media Uploaded</p>
                    <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {formatBytes(dataUsage.mediaUploadBytes)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <p className="text-slate-500 dark:text-slate-400">Media Downloaded</p>
                    <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {formatBytes(dataUsage.mediaDownloadBytes)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <p className="text-slate-500 dark:text-slate-400">Backups / Other</p>
                    <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {formatBytes(dataUsage.otherBytes)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <p className="text-slate-500 dark:text-slate-400">Wi-Fi Detected</p>
                    <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {formatBytes(dataUsage.wifiBytes)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <p className="text-slate-500 dark:text-slate-400">Mobile Detected</p>
                    <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {formatBytes(dataUsage.mobileBytes)}
                    </p>
                  </div>
                  <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5">
                    <p className="text-slate-500 dark:text-slate-400">Since Reset</p>
                    <p className="font-bold text-slate-900 dark:text-white tabular-nums mt-0.5">
                      {dataUsage.resetAt
                        ? new Date(dataUsage.resetAt).toLocaleDateString()
                        : 'Today'}
                    </p>
                  </div>
                </div>

                <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
                  {dataUsage.trackingNote}
                </p>

                {!confirmResetUsage ? (
                  <button
                    type="button"
                    onClick={() => setConfirmResetUsage(true)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Reset Data Statistics</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await apiFetch<{ usage: DataUsageSummary }>(
                          '/api/data-usage/reset',
                          { method: 'POST' }
                        );
                        setDataUsage(res.usage);
                        setConfirmResetUsage(false);
                        showNotice('Data usage statistics reset');
                      }}
                      className="min-h-[36px] rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white"
                    >
                      Confirm Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetUsage(false)}
                      className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 5: LARGE FILE MANAGER */}
      {activeTab === 'largeFiles' && (
        <div className="space-y-3">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5">
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                onClick={() => setLargeFileSource('server')}
                className={`min-h-[34px] rounded-lg text-xs font-semibold ${
                  largeFileSource === 'server'
                    ? 'bg-white dark:bg-slate-900 text-[#0088FF] shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Shared Chat Files (Largest)
              </button>
              <button
                type="button"
                onClick={() => setLargeFileSource('downloaded')}
                className={`min-h-[34px] rounded-lg text-xs font-semibold ${
                  largeFileSource === 'downloaded'
                    ? 'bg-white dark:bg-slate-900 text-[#0088FF] shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Local Copies ({completedDlCount})
              </button>
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={largeFileSearch}
                onChange={(e) => setLargeFileSearch(e.target.value)}
                placeholder="Search large files by name or chat..."
                className="w-full min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 ps-8 pe-3 text-xs text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
            </div>
          </div>

          {largeFileSource === 'downloaded' ? (
            (() => {
              const q = largeFileSearch.trim().toLowerCase();
              const sortedLocal = [...downloads]
                .filter((d) => d.status === 'completed')
                .filter(
                  (d) =>
                    !q ||
                    d.fileName.toLowerCase().includes(q) ||
                    (d.conversationTitle || '').toLowerCase().includes(q)
                )
                .sort((a, b) => (b.sizeBytes || b.downloadedBytes) - (a.sizeBytes || a.downloadedBytes));

              if (sortedLocal.length === 0) {
                return (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-10 text-center text-xs text-slate-500">
                    No local downloaded files found.
                  </div>
                );
              }

              return sortedLocal.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {d.fileName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                      {formatBytes(d.sizeBytes || d.downloadedBytes)} · {d.category}
                      {d.conversationTitle ? ` · ${d.conversationTitle}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void openDownloadedFile(d.id)}
                      className="min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Open
                    </button>
                    {confirmRemoveDlId === d.id ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await removeCompletedDownloadCopy(d.id);
                          setConfirmRemoveDlId(null);
                          showNotice('Local downloaded copy removed');
                        }}
                        className="min-h-[32px] rounded-lg bg-rose-600 px-2.5 text-[11px] font-semibold text-white"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmRemoveDlId(d.id)}
                        className="min-h-[32px] rounded-lg border border-rose-200 dark:border-rose-900 px-2.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                      >
                        Remove copy
                      </button>
                    )}
                  </div>
                </div>
              ));
            })()
          ) : (
            (() => {
              const q = largeFileSearch.trim().toLowerCase();
              const list = (serverSummary?.largeFiles || []).filter(
                (item) =>
                  !q ||
                  item.fileName.toLowerCase().includes(q) ||
                  item.conversationTitle.toLowerCase().includes(q)
              );

              if (list.length === 0) {
                return (
                  <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-10 text-center text-xs text-slate-500">
                    No large shared media files found.
                  </div>
                );
              }

              return list.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                      {item.fileName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                      {formatBytes(item.sizeBytes)} · {item.conversationTitle} · {item.senderName}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void startOrResumeDownload({
                          url: item.mediaUrl,
                          fileName: item.fileName,
                          mimeType: item.mimeType,
                          category: item.category,
                          sizeBytes: item.sizeBytes,
                          messageId: item.messageId,
                          conversationType: item.conversationType,
                          conversationId: item.conversationId,
                          conversationTitle: item.conversationTitle,
                        }).then(() => showNotice(`Saved "${item.fileName}"`))
                      }
                      className="min-h-[32px] rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Save
                    </button>
                    {onOpenConversation && (
                      <button
                        type="button"
                        onClick={() =>
                          onOpenConversation(
                            item.conversationType,
                            item.conversationId,
                            item.messageId
                          )
                        }
                        className="min-h-[32px] rounded-lg bg-sky-50 dark:bg-sky-950/50 px-2.5 text-[11px] font-semibold text-[#0088FF]"
                      >
                        View
                      </button>
                    )}
                  </div>
                </div>
              ));
            })()
          )}
        </div>
      )}

      {/* TAB 6: PRIVATE CHAT BACKUP & RESTORE */}
      {activeTab === 'backup' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 shrink-0">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    Private Chat Backup &amp; Restore
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Authenticated private archive. Never contains passwords, PINs, OTPs, or session tokens.
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
              {(
                [
                  ['includeText', 'Text Messages'],
                  ['includePhotos', 'Photos'],
                  ['includeVideos', 'Videos'],
                  ['includeDocuments', 'Documents & Files'],
                  ['includeVoice', 'Voice Messages'],
                ] as const
              ).map(([optKey, optLabel]) => (
                <label
                  key={optKey}
                  className="flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={backupOpts[optKey]}
                    onChange={(e) =>
                      setBackupOpts((prev) => ({ ...prev, [optKey]: e.target.checked }))
                    }
                    className="h-4 w-4 accent-[#0088FF]"
                  />
                  <span className="font-medium text-slate-800 dark:text-slate-100">
                    {optLabel}
                  </span>
                </label>
              ))}

              {hiddenUnlockToken && (
                <label className="flex items-center gap-2 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50/50 dark:bg-amber-950/20 px-3 py-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={backupOpts.includeHiddenChats}
                    onChange={(e) =>
                      setBackupOpts((prev) => ({
                        ...prev,
                        includeHiddenChats: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-amber-500"
                  />
                  <span className="font-medium text-amber-800 dark:text-amber-300">
                    Include Unlocked Hidden Chats
                  </span>
                </label>
              )}
            </div>

            <button
              type="button"
              disabled={creatingBackup}
              onClick={() => void handleCreateBackup()}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0088FF] px-4 text-sm font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
            >
              {creatingBackup ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Archive className="h-4 w-4" />
              )}
              <span>{creatingBackup ? 'Creating Backup Archive...' : 'Back Up Now'}</span>
            </button>
          </div>

          {confirmRestoreBackup && (
            <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-2.5">
              <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                Restore Backup from{' '}
                {new Date(confirmRestoreBackup.createdAt).toLocaleString()}?
              </p>
              <p className="text-xs text-amber-800 dark:text-amber-300">
                Easy Call will merge {confirmRestoreBackup.messageCount} backed-up messages and{' '}
                {confirmRestoreBackup.mediaCount} media files into your account safely without
                deleting your newer messages.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={Boolean(restoringId)}
                  onClick={() => setConfirmRestoreBackup(null)}
                  className="flex-1 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={Boolean(restoringId)}
                  onClick={() => void handleConfirmRestore()}
                  className="flex-1 min-h-[38px] rounded-xl bg-[#0088FF] text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                >
                  {restoringId ? 'Restoring...' : 'Confirm Restore'}
                </button>
              </div>
            </div>
          )}

          {/* Existing Backups List */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
            <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-800/40">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Saved Private Backups ({backups.length})
              </p>
            </div>

            {backups.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No backups created yet. Tap "Back Up Now" above to create your first private backup.
              </div>
            ) : (
              backups.map((b) => (
                <div key={b.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {b.fileName || 'Chat Backup'}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {new Date(b.createdAt).toLocaleString()} · {b.messageCount} msgs ·{' '}
                        {b.mediaCount} media · {formatBytes(b.sizeBytes)}
                      </p>
                      {b.lastRestoredAt && (
                        <p className="text-[10.5px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                          Last restored {new Date(b.lastRestoredAt).toLocaleString()}
                        </p>
                      )}
                    </div>
                    <span
                      className={`rounded-lg px-2 py-0.5 text-[10.5px] font-semibold capitalize shrink-0 ${
                        b.status === 'completed'
                          ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                          : b.status === 'in_progress'
                            ? 'bg-sky-50 dark:bg-sky-950/50 text-[#0088FF]'
                            : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {b.status === 'in_progress' ? 'In progress' : b.status}
                    </span>
                  </div>

                  {b.errorMessage && (
                    <p className="text-xs text-rose-600 dark:text-rose-400">{b.errorMessage}</p>
                  )}

                  {b.status === 'completed' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={downloadingBackupId === b.id}
                        onClick={() => void handleDownloadPrivateBackup(b)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Download className="h-3.5 w-3.5 text-[#0088FF]" />
                        <span>
                          {downloadingBackupId === b.id ? 'Downloading...' : 'Download File'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConfirmRestoreBackup(b)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/50 px-3 text-xs font-semibold text-[#0088FF]"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        <span>Restore</span>
                      </button>

                      {confirmDeleteBackupId === b.id ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleDeleteBackup(b.id)}
                            className="min-h-[34px] rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteBackupId(null)}
                            className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBackupId(b.id)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
