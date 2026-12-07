import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Film,
  FolderOpen,
  HardDriveDownload,
  Image as ImageIcon,
  Loader2,
  Lock,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, resolveApiUrl } from '../lib/api';
import {
  cancelDownload,
  getLocalDownloadForMedia,
  openDownloadedFile,
  pauseDownload,
  removeCompletedDownloadCopy,
  resumeDownload,
  shareDownloadedOrRemoteFile,
  startOrResumeDownload,
  subscribeDownloads,
} from '../lib/downloadManager';
import { formatBytes } from '../lib/mediaCache';
import type {
  LocalDownloadItem,
  MediaGalleryCategory,
  MediaGalleryItem,
  MediaGalleryResponse,
} from '../types/app';
import { MediaViewerModal, type MediaViewerTarget } from './MediaViewerModal';
import { VoiceMessagePlayer } from './VoiceMessagePlayer';

interface MediaGalleryModalProps {
  open: boolean;
  hiddenUnlockToken?: string | null;
  onClose: () => void;
  onOpenConversation?: (
    conversationType: 'direct' | 'group',
    conversationId: string,
    messageId?: string
  ) => void;
}

type GalleryTab = 'photos' | 'videos' | 'documents' | 'voice' | 'downloaded';

export const MediaGalleryModal: React.FC<MediaGalleryModalProps> = ({
  open,
  hiddenUnlockToken = null,
  onClose,
  onOpenConversation,
}) => {
  const [activeTab, setActiveTab] = useState<GalleryTab>('photos');
  const [data, setData] = useState<MediaGalleryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedConvKey, setSelectedConvKey] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'date_desc' | 'size_desc'>('date_desc');
  const [includeHidden, setIncludeHidden] = useState(false);

  const [downloads, setDownloads] = useState<LocalDownloadItem[]>([]);
  const [viewerTarget, setViewerTarget] = useState<MediaViewerTarget | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2600);
  }, []);

  useEffect(() => {
    if (!open) return;
    return subscribeDownloads(setDownloads);
  }, [open]);

  const loadGallery = useCallback(async () => {
    if (!open || activeTab === 'downloaded') return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        category: activeTab,
        sort: sortBy,
        limit: '150',
      });
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      if (selectedConvKey !== 'all') {
        const [convType, convId] = selectedConvKey.split(':', 2);
        if (convType && convId) {
          qs.set('conversationType', convType);
          qs.set('conversationId', convId);
        }
      }
      if (includeHidden && hiddenUnlockToken) {
        qs.set('includeHidden', '1');
      }
      const res = await apiFetch<MediaGalleryResponse>(`/api/media/gallery?${qs.toString()}`, {
        headers: hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Media Gallery.');
    } finally {
      setLoading(false);
    }
  }, [open, activeTab, sortBy, searchQuery, selectedConvKey, includeHidden, hiddenUnlockToken]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      void loadGallery();
    }, 150);
    return () => window.clearTimeout(t);
  }, [open, loadGallery]);

  const downloadedFiltered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return downloads
      .filter((d) => {
        if (!q) return true;
        return (
          d.fileName.toLowerCase().includes(q) ||
          (d.conversationTitle || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        sortBy === 'size_desc'
          ? (b.sizeBytes || b.downloadedBytes) - (a.sizeBytes || a.downloadedBytes)
          : b.updatedAt - a.updatedAt
      );
  }, [downloads, searchQuery, sortBy]);

  if (!open) return null;

  const handleDownloadItem = async (item: MediaGalleryItem) => {
    try {
      await startOrResumeDownload({
        url: item.mediaUrl,
        fileName: item.fileName,
        mimeType: item.mimeType,
        category: item.category,
        sizeBytes: item.sizeBytes,
        messageId: item.messageId,
        conversationType: item.conversationType,
        conversationId: item.conversationId,
        conversationTitle: item.conversationTitle,
      });
      showToast(`Saved "${item.fileName}" for offline viewing`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  const handleShareItem = async (params: {
    downloadId?: string;
    url?: string;
    fileName: string;
    mimeType?: string;
    category?: MediaGalleryCategory;
  }) => {
    try {
      const outcome = await shareDownloadedOrRemoteFile(params);
      showToast(
        outcome === 'shared'
          ? 'Share sheet opened'
          : `Saved copy of "${params.fileName}" cleanly`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to share media.');
    }
  };

  const completedCount = downloads.filter((d) => d.status === 'completed').length;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-50 dark:bg-slate-950">
      {/* Header */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 pt-safe shrink-0">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Media Gallery"
              className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                Media Gallery
              </h2>
              {data && activeTab !== 'downloaded' && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  {data.counts.all} items · {formatBytes(data.sizes.totalBytes)} across chats
                </p>
              )}
              {activeTab === 'downloaded' && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
                  {completedCount} saved offline on this device
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Category Tabs */}
        <div className="mx-auto mt-2.5 flex max-w-3xl items-center gap-1.5 overflow-x-auto pb-1">
          {(
            [
              ['photos', 'Photos', ImageIcon, data?.counts.photos],
              ['videos', 'Videos', Film, data?.counts.videos],
              ['documents', 'Documents', FileText, data?.counts.documents],
              ['voice', 'Voice', Mic, data?.counts.voice],
              ['downloaded', 'Downloaded', HardDriveDownload, completedCount],
            ] as Array<[GalleryTab, string, React.ElementType, number | undefined]>
          ).map(([key, label, Icon, cnt]) => {
            const active = activeTab === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#0088FF] text-white shadow-xs'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-700'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                {typeof cnt === 'number' && cnt > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] tabular-nums ${
                      active ? 'bg-white/25 text-white' : 'bg-white dark:bg-slate-900 text-slate-500'
                    }`}
                  >
                    {cnt}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Search & Filter Row */}
        <div className="mx-auto mt-2 flex max-w-3xl flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by file name, sender, or chat..."
              className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 ps-9 pe-3 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none"
            />
          </div>

          {activeTab !== 'downloaded' && data && data.conversations.length > 0 && (
            <select
              value={selectedConvKey}
              onChange={(e) => setSelectedConvKey(e.target.value)}
              aria-label="Filter by conversation"
              className="min-h-[38px] max-w-[170px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-[#0088FF] focus:outline-none"
            >
              <option value="all">All Chats &amp; Groups</option>
              {data.conversations.map((c) => (
                <option
                  key={`${c.conversationType}:${c.conversationId}`}
                  value={`${c.conversationType}:${c.conversationId}`}
                >
                  {c.conversationTitle} ({c.itemCount})
                </option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'date_desc' | 'size_desc')}
            aria-label="Sort media"
            className="min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 focus:border-[#0088FF] focus:outline-none"
          >
            <option value="date_desc">Newest First</option>
            <option value="size_desc">Largest First</option>
          </select>

          {hiddenUnlockToken && activeTab !== 'downloaded' && (
            <button
              type="button"
              onClick={() => setIncludeHidden((v) => !v)}
              className={`inline-flex min-h-[38px] items-center gap-1 rounded-xl border px-2.5 text-xs font-semibold ${
                includeHidden
                  ? 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              <span>{includeHidden ? 'Hidden Included' : 'Include Hidden'}</span>
            </button>
          )}
        </div>
      </header>

      {toast && (
        <div className="bg-emerald-600 px-4 py-1.5 text-center text-xs font-semibold text-white shrink-0">
          {toast}
        </div>
      )}
      {error && (
        <div className="bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900 px-4 py-2 text-xs text-rose-700 dark:text-rose-300 text-center shrink-0">
          {error}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-3 py-4 pb-safe">
        <div className="mx-auto max-w-3xl">
          {activeTab === 'downloaded' ? (
            downloadedFiltered.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 text-center space-y-2">
                <FolderOpen className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
                <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                  No downloaded offline files yet
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tap Save or Download on any photo, video, document, or voice message to access it offline.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {downloadedFiltered.map((dl) => (
                  <div
                    key={dl.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {dl.fileName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {dl.category} · {formatBytes(dl.sizeBytes || dl.downloadedBytes)}
                          {dl.conversationTitle ? ` · ${dl.conversationTitle}` : ''} ·{' '}
                          {new Date(dl.updatedAt).toLocaleDateString()}
                        </p>
                      </div>
                      <span
                        className={`rounded-lg px-2 py-0.5 text-[11px] font-semibold capitalize shrink-0 ${
                          dl.status === 'completed'
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            : dl.status === 'downloading'
                              ? 'bg-sky-50 dark:bg-sky-950/50 text-[#0088FF]'
                              : dl.status === 'paused'
                                ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300'
                                : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {dl.status === 'downloading' ? `${dl.progress}%` : dl.status}
                      </span>
                    </div>

                    {dl.status === 'downloading' && (
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                        <div
                          className="h-full bg-[#0088FF] transition-all"
                          style={{ width: `${dl.progress}%` }}
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {dl.status === 'downloading' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void pauseDownload(dl.id)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                          >
                            <Pause className="h-3.5 w-3.5" />
                            <span>Pause</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void cancelDownload(dl.id)}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400"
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
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300"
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
                            <span>Open / Save</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleShareItem({
                                downloadId: dl.id,
                                url: dl.url,
                                fileName: dl.fileName,
                                mimeType: dl.mimeType,
                                category: dl.category,
                              })
                            }
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                          >
                            <Share2 className="h-3.5 w-3.5" />
                            <span>Share</span>
                          </button>
                          {confirmRemoveId === dl.id ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={async () => {
                                  await removeCompletedDownloadCopy(dl.id);
                                  setConfirmRemoveId(null);
                                  showToast('Local downloaded copy removed');
                                }}
                                className="min-h-[34px] rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white"
                              >
                                Confirm Remove
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(null)}
                                className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300"
                              >
                                Keep
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveId(dl.id)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-rose-200 dark:border-rose-900 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Remove local copy</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )
          ) : loading ? (
            <div className="py-16 flex items-center justify-center text-[#0088FF]">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : !data || data.items.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-14 text-center space-y-2">
              <ImageIcon className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No {activeTab} found
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Shared media from your 1:1 chats and groups will appear here automatically.
              </p>
            </div>
          ) : activeTab === 'photos' ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {data.items.map((item) => {
                const localDl = getLocalDownloadForMedia(item.mediaUrl);
                return (
                  <div
                    key={item.id}
                    className="group overflow-hidden rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xs flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setViewerTarget({
                          type: 'image',
                          url: item.mediaUrl,
                          fileName: item.fileName,
                          title: `${item.conversationTitle} · ${item.senderName}`,
                          category: 'photos',
                          sizeBytes: item.sizeBytes,
                        })
                      }
                      className="relative aspect-square w-full overflow-hidden bg-slate-100 dark:bg-slate-800"
                    >
                      <img
                        src={resolveApiUrl(item.mediaUrl)}
                        alt={item.fileName}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                      />
                      {localDl?.status === 'completed' && (
                        <span className="absolute top-2 end-2 flex items-center gap-1 rounded-full bg-emerald-600/90 px-2 py-0.5 text-[10px] font-semibold text-white">
                          <CheckCircle2 className="h-3 w-3" />
                          <span>Saved</span>
                        </span>
                      )}
                    </button>

                    <div className="p-2.5 space-y-1.5 flex-1 flex flex-col justify-between">
                      <div>
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {item.conversationTitle}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                          {formatBytes(item.sizeBytes)} · {new Date(item.createdAt).toLocaleDateString()}
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-1 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleDownloadItem(item)}
                          title="Download offline"
                          className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-sky-50 hover:text-[#0088FF]"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>{localDl?.status === 'downloading' ? `${localDl.progress}%` : 'Save'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleShareItem({
                              url: item.mediaUrl,
                              fileName: item.fileName,
                              mimeType: item.mimeType,
                              category: item.category,
                            })
                          }
                          title="Share"
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                        </button>
                        {onOpenConversation && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenConversation(
                                item.conversationType,
                                item.conversationId,
                                item.messageId
                              );
                            }}
                            title="Go to message"
                            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40"
                          >
                            <ArrowUpRight className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2.5">
              {data.items.map((item) => {
                const localDl = getLocalDownloadForMedia(item.mediaUrl);
                return (
                  <div
                    key={item.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start gap-3">
                      {item.category === 'videos' ? (
                        <button
                          type="button"
                          onClick={() =>
                            setViewerTarget({
                              type: 'video',
                              url: item.mediaUrl,
                              fileName: item.fileName,
                              title: item.fileName,
                              category: 'videos',
                              sizeBytes: item.sizeBytes,
                            })
                          }
                          className="relative flex h-16 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-900 text-white"
                        >
                          <video
                            src={resolveApiUrl(item.mediaUrl)}
                            preload="metadata"
                            muted
                            playsInline
                            className="h-full w-full object-cover opacity-75"
                          />
                          <Play className="absolute h-6 w-6 fill-white" />
                        </button>
                      ) : (
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]">
                          {item.category === 'voice' ? (
                            <Mic className="h-5 w-5" />
                          ) : (
                            <FileText className="h-5 w-5" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {item.fileName}
                          </p>
                          {localDl?.status === 'completed' && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                              <CheckCircle2 className="h-3 w-3" />
                              <span>Downloaded</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {item.conversationTitle} · {item.senderName} · {formatBytes(item.sizeBytes)} ·{' '}
                          {new Date(item.createdAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                        {item.category === 'voice' && (
                          <div className="mt-2 max-w-xs rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-1.5">
                            <VoiceMessagePlayer
                              messageId={item.messageId}
                              mediaUrl={item.mediaUrl}
                              durationSec={item.durationSec}
                              mine={false}
                            />
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {item.category === 'videos' && (
                        <button
                          type="button"
                          onClick={() =>
                            setViewerTarget({
                              type: 'video',
                              url: item.mediaUrl,
                              fileName: item.fileName,
                              title: item.fileName,
                              category: 'videos',
                              sizeBytes: item.sizeBytes,
                            })
                          }
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-3 text-xs font-semibold text-white"
                        >
                          <Play className="h-3.5 w-3.5" />
                          <span>Play</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDownloadItem(item)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Download className="h-3.5 w-3.5 text-[#0088FF]" />
                        <span>
                          {localDl?.status === 'downloading'
                            ? `Downloading ${localDl.progress}%`
                            : localDl?.status === 'completed'
                              ? 'Open Offline Copy'
                              : 'Download'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          void handleShareItem({
                            url: item.mediaUrl,
                            fileName: item.fileName,
                            mimeType: item.mimeType,
                            category: item.category,
                          })
                        }
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Share2 className="h-3.5 w-3.5" />
                        <span>Share</span>
                      </button>

                      {onOpenConversation && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenConversation(
                              item.conversationType,
                              item.conversationId,
                              item.messageId
                            );
                          }}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/50 px-3 text-xs font-semibold text-[#0088FF]"
                        >
                          <ArrowUpRight className="h-3.5 w-3.5" />
                          <span>Jump to Chat</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <MediaViewerModal target={viewerTarget} onClose={() => setViewerTarget(null)} />
    </div>
  );
};
