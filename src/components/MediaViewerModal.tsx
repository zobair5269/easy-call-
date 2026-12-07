import React, { useState } from 'react';
import { Download, Share2, X } from 'lucide-react';
import { resolveApiUrl } from '../lib/api';
import { shareDownloadedOrRemoteFile, startOrResumeDownload } from '../lib/downloadManager';
import type { MediaGalleryCategory } from '../types/app';

export interface MediaViewerTarget {
  type: 'image' | 'video';
  url: string;
  fileName: string;
  title?: string;
  category?: MediaGalleryCategory;
  sizeBytes?: number;
  messageId?: string;
  conversationType?: 'direct' | 'group';
  conversationId?: string;
  conversationTitle?: string;
}

interface MediaViewerModalProps {
  target: MediaViewerTarget | null;
  onClose: () => void;
}

export const MediaViewerModal: React.FC<MediaViewerModalProps> = ({ target, onClose }) => {
  const [downloadPct, setDownloadPct] = useState<number | null>(null);
  const [downloadErr, setDownloadErr] = useState<string | null>(null);

  if (!target) return null;

  const resolvedUrl = resolveApiUrl(target.url);

  const handleDownload = async () => {
    if (downloadPct !== null) return;
    setDownloadErr(null);
    setDownloadPct(5);
    try {
      await startOrResumeDownload({
        url: target.url,
        fileName: target.fileName,
        category: target.category || (target.type === 'video' ? 'videos' : 'photos'),
        sizeBytes: target.sizeBytes,
        messageId: target.messageId,
        conversationType: target.conversationType,
        conversationId: target.conversationId,
        conversationTitle: target.conversationTitle,
        saveToBrowserDisk: true,
      });
      setDownloadPct(100);
    } catch (err) {
      setDownloadErr(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      window.setTimeout(() => setDownloadPct(null), 700);
    }
  };

  const handleShare = async () => {
    setDownloadErr(null);
    try {
      await shareDownloadedOrRemoteFile({
        url: target.url,
        fileName: target.fileName,
        category: target.category || (target.type === 'video' ? 'videos' : 'photos'),
      });
    } catch (err) {
      setDownloadErr(err instanceof Error ? err.message : 'Share failed.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-black/95 text-white"
      onClick={onClose}
    >
      <div
        className="flex items-center justify-between gap-3 px-4 py-3 pt-safe"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="min-w-0">
          <p className="text-sm font-semibold truncate">{target.title || target.fileName}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleShare()}
            aria-label="Share media"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <Share2 className="h-4.5 w-4.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloadPct !== null}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-xs font-semibold text-white hover:bg-white/25 disabled:opacity-70"
          >
            <Download className="h-4 w-4" />
            <span>{downloadPct !== null ? `${downloadPct}%` : 'Download'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close media viewer"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {downloadErr && (
        <div className="mx-4 rounded-xl bg-rose-600/80 px-3 py-2 text-xs text-white text-center">
          {downloadErr}
        </div>
      )}

      <div
        className="flex-1 flex items-center justify-center p-4 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {target.type === 'video' ? (
          <video
            src={resolvedUrl}
            controls
            autoPlay
            playsInline
            className="max-h-full max-w-full rounded-2xl shadow-2xl"
          />
        ) : (
          <img
            src={resolvedUrl}
            alt={target.fileName}
            className="max-h-full max-w-full rounded-2xl object-contain shadow-2xl"
          />
        )}
      </div>
    </div>
  );
};
