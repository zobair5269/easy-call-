import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Loader2,
  Mic,
  Play,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch, resolveApiUrl } from '../lib/api';
import {
  getLocalDownloadForMedia,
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

interface ChatMediaPanelProps {
  open: boolean;
  conversationType: 'direct' | 'group';
  conversationId: string;
  conversationTitle: string;
  hiddenUnlockToken?: string | null;
  onClose: () => void;
  onJumpToMessage?: (messageId: string) => void;
  onMediaDeleted?: () => void;
}

export const ChatMediaPanel: React.FC<ChatMediaPanelProps> = ({
  open,
  conversationType,
  conversationId,
  conversationTitle,
  hiddenUnlockToken = null,
  onClose,
  onJumpToMessage,
  onMediaDeleted,
}) => {
  const [category, setCategory] = useState<'all' | MediaGalleryCategory>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'date_desc' | 'size_desc'>('date_desc');
  const [data, setData] = useState<MediaGalleryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [, setDownloads] = useState<LocalDownloadItem[]>([]);
  const [viewerTarget, setViewerTarget] = useState<MediaViewerTarget | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{
    item: MediaGalleryItem;
    scope: 'me' | 'everyone';
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  useEffect(() => {
    if (!open) return;
    return subscribeDownloads(setDownloads);
  }, [open]);

  const loadConversationMedia = useCallback(async () => {
    if (!open || !conversationId) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        category,
        sort: sortBy,
      });
      if (searchQuery.trim()) qs.set('q', searchQuery.trim());
      const path =
        conversationType === 'group'
          ? `/api/groups/${encodeURIComponent(conversationId)}/media?${qs.toString()}`
          : `/api/chats/${encodeURIComponent(conversationId)}/media?${qs.toString()}`;
      const res = await apiFetch<MediaGalleryResponse>(path, {
        headers: hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load shared media.');
    } finally {
      setLoading(false);
    }
  }, [open, conversationType, conversationId, category, sortBy, searchQuery, hiddenUnlockToken]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      void loadConversationMedia();
    }, 120);
    return () => window.clearTimeout(t);
  }, [open, loadConversationMedia]);

  if (!open) return null;

  const handleConfirmDeleteMessage = async () => {
    if (!confirmDelete || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const { item, scope } = confirmDelete;
      const url =
        item.conversationType === 'group'
          ? `/api/groups/${encodeURIComponent(item.conversationId)}/messages/${encodeURIComponent(
              item.messageId
            )}?scope=${scope}`
          : `/api/messages/${encodeURIComponent(item.messageId)}?scope=${scope}`;
      await apiFetch(url, { method: 'DELETE' });
      setConfirmDelete(null);
      showToast(scope === 'everyone' ? 'Media deleted for everyone' : 'Media hidden for you');
      onMediaDeleted?.();
      await loadConversationMedia();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete media.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-lg flex-col bg-slate-50 dark:bg-slate-950 border-s border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 pt-safe shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close shared media"
              className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
                Shared Media · {conversationTitle}
              </h3>
              {data && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {data.counts.all} files · {formatBytes(data.sizes.totalBytes)}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Filter Bar */}
        <div className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 space-y-2 shrink-0">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {(
              [
                ['all', 'All', data?.counts.all],
                ['photos', 'Photos', data?.counts.photos],
                ['videos', 'Videos', data?.counts.videos],
                ['documents', 'Documents', data?.counts.documents],
                ['voice', 'Voice', data?.counts.voice],
              ] as Array<['all' | MediaGalleryCategory, string, number | undefined]>
            ).map(([k, label, cnt]) => {
              const active = category === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setCategory(k)}
                  className={`min-h-[34px] shrink-0 rounded-xl px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#0088FF] text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                  {typeof cnt === 'number' && cnt > 0 ? ` (${cnt})` : ''}
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search in shared media..."
                className="w-full min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 ps-8 pe-3 text-xs text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'date_desc' | 'size_desc')}
              className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
            >
              <option value="date_desc">Newest</option>
              <option value="size_desc">Largest</option>
            </select>
          </div>
        </div>

        {toast && (
          <div className="bg-emerald-600 px-4 py-1.5 text-center text-xs font-semibold text-white shrink-0">
            {toast}
          </div>
        )}
        {error && (
          <div className="bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900 px-4 py-2 text-xs text-rose-700 dark:text-rose-300 shrink-0">
            {error}
          </div>
        )}

        {/* Confirm Delete Modal Banner */}
        {confirmDelete && (
          <div className="border-b border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 space-y-2 shrink-0">
            <p className="text-xs font-bold text-rose-800 dark:text-rose-200">
              {confirmDelete.scope === 'everyone'
                ? `Delete "${confirmDelete.item.fileName}" for everyone?`
                : `Hide "${confirmDelete.item.fileName}" for you?`}
            </p>
            <p className="text-[11px] text-rose-700 dark:text-rose-300">
              {confirmDelete.scope === 'everyone'
                ? 'This removes the shared media message from all participants in this conversation.'
                : 'This only hides the message from your account; other participants still keep their copy.'}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDelete(null)}
                className="min-h-[34px] flex-1 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDeleteMessage()}
                className="min-h-[34px] flex-1 rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {deleting ? 'Removing...' : 'Confirm'}
              </button>
            </div>
          </div>
        )}

        {/* List */}
        <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
          {loading ? (
            <div className="py-12 flex items-center justify-center text-[#0088FF]">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : !data || data.items.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-12 text-center space-y-1.5">
              <ImageIcon className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                No shared media here yet
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Photos, videos, documents, and voice messages from this chat appear here.
              </p>
            </div>
          ) : (
            data.items.map((item) => {
              const localDl = getLocalDownloadForMedia(item.mediaUrl);
              return (
                <div
                  key={item.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2"
                >
                  <div className="flex items-start gap-3">
                    {item.category === 'photos' ? (
                      <button
                        type="button"
                        onClick={() =>
                          setViewerTarget({
                            type: 'image',
                            url: item.mediaUrl,
                            fileName: item.fileName,
                            title: item.senderName,
                            category: 'photos',
                            sizeBytes: item.sizeBytes,
                          })
                        }
                        className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800"
                      >
                        <img
                          src={resolveApiUrl(item.mediaUrl)}
                          alt={item.fileName}
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      </button>
                    ) : item.category === 'videos' ? (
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
                        className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-900 text-white"
                      >
                        <Film className="h-5 w-5" />
                        <Play className="absolute h-4 w-4 bottom-1 end-1 fill-white" />
                      </button>
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]">
                        {item.category === 'voice' ? (
                          <Mic className="h-5 w-5" />
                        ) : (
                          <FileText className="h-5 w-5" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {item.fileName}
                        </p>
                        {localDl?.status === 'completed' && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                        {item.senderName} · {formatBytes(item.sizeBytes)} ·{' '}
                        {new Date(item.createdAt).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </p>

                      {item.category === 'voice' && (
                        <div className="mt-2 rounded-xl bg-slate-100 dark:bg-slate-800 px-2.5 py-1.5">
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

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {onJumpToMessage && (
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onJumpToMessage(item.messageId);
                        }}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-sky-50 dark:bg-sky-950/50 px-2.5 text-[11px] font-semibold text-[#0088FF]"
                      >
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        <span>Show in chat</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={async () => {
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
                            saveToBrowserDisk: item.category === 'documents',
                          });
                          showToast(`Saved "${item.fileName}"`);
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Download failed.');
                        }
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <Download className="h-3.5 w-3.5 text-[#0088FF]" />
                      <span>
                        {localDl?.status === 'downloading'
                          ? `${localDl.progress}%`
                          : localDl?.status === 'completed'
                            ? 'Saved'
                            : 'Download'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await shareDownloadedOrRemoteFile({
                            url: item.mediaUrl,
                            fileName: item.fileName,
                            mimeType: item.mimeType,
                            category: item.category,
                          });
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Unable to share file.');
                        }
                      }}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Share</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setConfirmDelete({ item, scope: 'me' })}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-900 px-2.5 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Delete for me</span>
                    </button>

                    {item.canDeleteForEveryone && (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete({ item, scope: 'everyone' })}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 px-2.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete for everyone</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      <MediaViewerModal target={viewerTarget} onClose={() => setViewerTarget(null)} />
    </div>
  );
};
