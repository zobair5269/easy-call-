import React, { useEffect, useMemo, useState } from 'react';
import { FileText, Send, X } from 'lucide-react';
import { formatFileSize } from './ChatMediaAttachment';

export interface StagedMediaDraft {
  kind: 'image' | 'video' | 'file';
  file: File;
}

interface MediaPreviewComposerProps {
  draft: StagedMediaDraft | null;
  uploading: boolean;
  progress: number;
  error: string | null;
  onCancel: () => void;
  onSend: (caption: string) => void;
}

export const MediaPreviewComposer: React.FC<MediaPreviewComposerProps> = ({
  draft,
  uploading,
  progress,
  error,
  onCancel,
  onSend,
}) => {
  const [caption, setCaption] = useState('');

  const previewUrl = useMemo(() => {
    if (!draft || draft.kind === 'file') return null;
    return URL.createObjectURL(draft.file);
  }, [draft]);

  useEffect(() => {
    setCaption('');
  }, [draft]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!draft) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
      <div className="flex w-full max-w-md flex-col rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-4 py-3">
          <div className="min-w-0">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white truncate">
              {draft.kind === 'image'
                ? 'Send Photo'
                : draft.kind === 'video'
                ? 'Send Video'
                : 'Send File'}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {draft.file.name} · {formatFileSize(draft.file.size)}
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel attachment"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex items-center justify-center bg-slate-950 p-4 max-h-72 overflow-hidden">
          {draft.kind === 'image' && previewUrl ? (
            <img
              src={previewUrl}
              alt={draft.file.name}
              className="max-h-60 rounded-2xl object-contain"
            />
          ) : draft.kind === 'video' && previewUrl ? (
            <video
              src={previewUrl}
              controls
              playsInline
              className="max-h-60 rounded-2xl"
            />
          ) : (
            <div className="flex flex-col items-center gap-2 py-8 text-center text-white">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#0088FF]/20 text-[#0088FF]">
                <FileText className="h-7 w-7" />
              </div>
              <p className="text-sm font-semibold max-w-xs truncate px-4">{draft.file.name}</p>
              <p className="text-xs text-slate-400">{formatFileSize(draft.file.size)}</p>
            </div>
          )}
        </div>

        {uploading && (
          <div className="px-4 pt-3">
            <div className="flex items-center justify-between text-[11px] font-semibold text-[#0088FF] mb-1">
              <span>Uploading...</span>
              <span className="tabular-nums">{progress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-[#0088FF] transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <p className="mx-4 mt-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
            {error}
          </p>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!uploading) onSend(caption.trim());
          }}
          className="flex items-center gap-2 p-4"
        >
          <input
            type="text"
            value={caption}
            disabled={uploading}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Add a caption (optional)..."
            className="flex-1 min-h-[44px] rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={uploading}
            aria-label="Send attachment"
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#0088FF] text-white hover:bg-[#0075DB] disabled:opacity-60 shrink-0"
          >
            <Send className="h-5 w-5" />
          </button>
        </form>
      </div>
    </div>
  );
};
