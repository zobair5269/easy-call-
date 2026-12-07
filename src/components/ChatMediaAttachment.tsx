import React, { useEffect, useState } from 'react';
import { Check, Download, Eye, EyeOff, FileText, Mic, Play } from 'lucide-react';
import { resolveApiUrl } from '../lib/api';
import {
  getLocalDownloadForMedia,
  shouldAutoDownloadMedia,
  startOrResumeDownload,
  subscribeDownloads,
} from '../lib/downloadManager';
import type {
  ChatMessage,
  LocalDownloadItem,
  MediaGalleryCategory,
  StorageDataSettings,
} from '../types/app';
import { VoiceMessagePlayer } from './VoiceMessagePlayer';
import type { MediaViewerTarget } from './MediaViewerModal';

interface ChatMediaAttachmentProps {
  message: ChatMessage;
  mine: boolean;
  hideMediaByDefault?: boolean;
  storageSettings?: StorageDataSettings | null;
  conversationType?: 'direct' | 'group';
  conversationId?: string;
  conversationTitle?: string;
  onOpenViewer: (target: MediaViewerTarget) => void;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const ChatMediaAttachment: React.FC<ChatMediaAttachmentProps> = ({
  message,
  mine,
  hideMediaByDefault = false,
  storageSettings = null,
  conversationType,
  conversationId,
  conversationTitle,
  onOpenViewer,
}) => {
  const [downloadErr, setDownloadErr] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [, setDownloadsVersion] = useState<LocalDownloadItem[]>([]);

  useEffect(() => subscribeDownloads(setDownloadsVersion), []);

  const effectiveUrl = message.mediaUrl || message.imageUrl;
  const msgType = message.msgType || (message.imageUrl ? 'image' : 'text');
  if (message.deletedForEveryone) return null;
  if (!effectiveUrl) {
    if (msgType === 'audio') {
      const sec = Math.max(0, Math.round(Number(message.mediaDurationSec || 0)));
      const mins = Math.floor(sec / 60);
      const rem = sec % 60;
      const durLabel = sec > 0 ? `${mins}:${rem.toString().padStart(2, '0')}` : '0:01';
      return (
        <div
          className={`mb-1 flex items-center gap-2.5 rounded-xl px-2.5 py-2 min-w-[180px] ${
            mine ? 'bg-white/15 text-white' : 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
          }`}
        >
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
              mine ? 'bg-white/25 text-white' : 'bg-[#0088FF] text-white'
            }`}
          >
            <Mic className="h-4 w-4" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold truncate">Voice message</p>
            <p className={`text-[11px] tabular-nums ${mine ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'}`}>
              {durLabel}
            </p>
          </div>
        </div>
      );
    }
    return null;
  }
  const category: MediaGalleryCategory =
    msgType === 'image'
      ? 'photos'
      : msgType === 'video'
        ? 'videos'
        : msgType === 'audio'
          ? 'voice'
          : 'documents';
  const fileName =
    message.mediaName || (msgType === 'video' ? 'video.mp4' : msgType === 'image' ? 'photo.jpg' : 'file');

  const localItem = getLocalDownloadForMedia(effectiveUrl);
  const isDownloading = localItem?.status === 'downloading';
  const isSaved = localItem?.status === 'completed';
  const downloadPct = isDownloading ? localItem.progress : null;
  const canAuto = shouldAutoDownloadMedia(category, storageSettings);

  const triggerDownload = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isDownloading) return;
    setDownloadErr(null);
    try {
      await startOrResumeDownload({
        url: effectiveUrl,
        fileName,
        mimeType: message.mediaMime || undefined,
        category,
        sizeBytes: message.mediaSize,
        messageId: message.id,
        conversationType,
        conversationId,
        conversationTitle,
        saveToBrowserDisk: true,
      });
    } catch (err) {
      setDownloadErr(err instanceof Error ? err.message : 'Download failed.');
    }
  };

  if (msgType === 'audio') {
    return (
      <div className="mb-1">
        <VoiceMessagePlayer
          messageId={message.id}
          mediaUrl={effectiveUrl}
          durationSec={message.mediaDurationSec}
          mine={mine}
        />
      </div>
    );
  }

  if (msgType === 'image') {
    const manualGate = !mine && !canAuto && !isSaved && !revealed;
    const isHidden = (hideMediaByDefault && !revealed) || manualGate;
    return (
      <div className="relative mb-2 group/img overflow-hidden rounded-xl">
        <button
          type="button"
          onClick={() => {
            if (isHidden) {
              setRevealed(true);
              return;
            }
            onOpenViewer({
              type: 'image',
              url: effectiveUrl,
              fileName,
              title: message.senderName || 'Shared Photo',
              category: 'photos',
              sizeBytes: message.mediaSize,
              messageId: message.id,
              conversationType,
              conversationId,
              conversationTitle,
            });
          }}
          className="block w-full text-start focus-visible:outline-2 focus-visible:outline-white"
        >
          <img
            src={resolveApiUrl(effectiveUrl)}
            alt={fileName}
            loading="lazy"
            className={`max-h-64 w-full rounded-xl object-cover bg-slate-200 dark:bg-slate-800 transition-all ${
              isHidden ? 'blur-xl scale-105 opacity-70' : ''
            }`}
          />
          {isHidden && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-slate-900/55 px-3 text-center text-white backdrop-blur-sm">
              <EyeOff className="h-5 w-5" />
              <span className="text-xs font-semibold">
                {hideMediaByDefault ? 'Media Visibility Off' : 'Auto-Download Paused'}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-medium">
                <Eye className="h-3 w-3" />
                {hideMediaByDefault ? 'Tap to reveal photo' : `Tap to load${message.mediaSize ? ` (${formatFileSize(message.mediaSize)})` : ''}`}
              </span>
            </div>
          )}
        </button>
        {!isHidden && (
          <button
            type="button"
            onClick={triggerDownload}
            aria-label={isSaved ? 'Photo saved' : 'Download photo'}
            title={isSaved ? 'Saved on device (tap to save copy)' : 'Download photo'}
            className="absolute bottom-2 end-2 flex h-8 items-center gap-1 rounded-full bg-black/60 px-2.5 text-[11px] font-semibold text-white backdrop-blur-xs hover:bg-black/80"
          >
            {isSaved ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Download className="h-3.5 w-3.5" />}
            {downloadPct !== null && <span className="tabular-nums">{downloadPct}%</span>}
          </button>
        )}
      </div>
    );
  }

  if (msgType === 'video') {
    const manualGate = !mine && !canAuto && !isSaved && !revealed;
    const isHidden = (hideMediaByDefault && !revealed) || manualGate;
    return (
      <div className="relative mb-2 overflow-hidden rounded-xl bg-black/90">
        <div
          onClick={() => {
            if (isHidden) {
              setRevealed(true);
              return;
            }
            onOpenViewer({
              type: 'video',
              url: effectiveUrl,
              fileName,
              title: fileName,
              category: 'videos',
              sizeBytes: message.mediaSize,
              messageId: message.id,
              conversationType,
              conversationId,
              conversationTitle,
            });
          }}
          className="relative cursor-pointer"
        >
          <video
            src={resolveApiUrl(effectiveUrl)}
            preload={canAuto ? 'metadata' : 'none'}
            muted
            playsInline
            className={`max-h-60 w-full rounded-xl object-cover opacity-90 transition-all ${
              isHidden ? 'blur-xl scale-105 opacity-55' : ''
            }`}
          />
          <div className="absolute inset-0 flex items-center justify-center bg-black/25">
            {isHidden ? (
              <div className="flex flex-col items-center gap-1.5 px-3 text-center text-white">
                <EyeOff className="h-5 w-5" />
                <span className="text-xs font-semibold">
                  {hideMediaByDefault ? 'Media Visibility Off' : 'Auto-Download Paused'}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-0.5 text-[11px] font-medium">
                  <Eye className="h-3 w-3" />
                  Tap to preview video
                </span>
              </div>
            ) : (
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#0088FF]/95 text-white shadow-lg">
                <Play className="h-5 w-5 ms-0.5 fill-white" />
              </span>
            )}
          </div>
        </div>
        <div className="flex items-center justify-between gap-2 bg-black/75 px-3 py-1.5 text-[11px] text-white">
          <span className="truncate">{fileName}</span>
          <button
            type="button"
            onClick={triggerDownload}
            className="inline-flex items-center gap-1 font-semibold text-sky-300 hover:text-white shrink-0"
          >
            {isSaved ? <Check className="h-3.5 w-3.5 text-emerald-300" /> : <Download className="h-3.5 w-3.5" />}
            <span>
              {downloadPct !== null
                ? `${downloadPct}%`
                : isSaved
                  ? 'Saved'
                  : formatFileSize(message.mediaSize) || 'Save'}
            </span>
          </button>
        </div>
      </div>
    );
  }

  // Document / Supported File card
  return (
    <div
      className={`mb-2 rounded-xl px-3 py-2.5 ${
        mine
          ? 'bg-white/15 text-white'
          : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
      }`}
    >
      <div className="flex items-center gap-2.5">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            mine ? 'bg-white/20 text-white' : 'bg-[#0088FF]/15 text-[#0088FF]'
          }`}
        >
          <FileText className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold truncate">{fileName}</p>
          <p className={`text-[10.5px] ${mine ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'}`}>
            {formatFileSize(message.mediaSize) || 'Document'}
          </p>
        </div>
        <button
          type="button"
          onClick={triggerDownload}
          disabled={isDownloading}
          aria-label={`Download ${fileName}`}
          className={`flex h-9 shrink-0 items-center gap-1 rounded-xl px-2.5 text-xs font-semibold transition-colors ${
            mine
              ? 'bg-white/20 text-white hover:bg-white/30'
              : 'bg-[#0088FF] text-white hover:bg-[#0075DB]'
          }`}
        >
          {isSaved ? <Check className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
          <span className="tabular-nums">
            {downloadPct !== null ? `${downloadPct}%` : isSaved ? 'Saved' : 'Get'}
          </span>
        </button>
      </div>
      {downloadErr && (
        <p className="mt-1.5 text-[11px] text-rose-200 dark:text-rose-400">{downloadErr}</p>
      )}
    </div>
  );
};
