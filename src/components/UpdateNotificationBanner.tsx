import React from 'react';
import { RefreshCw, X } from 'lucide-react';

interface UpdateNotificationBannerProps {
  visible: boolean;
  updating: boolean;
  error: string | null;
  onUpdate: () => void;
  onDismiss: () => void;
}

export function UpdateNotificationBanner({
  visible,
  updating,
  error,
  onUpdate,
  onDismiss,
}: UpdateNotificationBannerProps) {
  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-2 inset-x-3 z-50 mx-auto max-w-md pt-safe pointer-events-none"
    >
      <div className="pointer-events-auto flex items-center gap-3 rounded-2xl border border-slate-200/90 dark:border-slate-700/90 bg-white/95 dark:bg-slate-900/95 px-3.5 py-2.5 shadow-lg backdrop-blur-md">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1D8BF1]/12 text-[#1D8BF1]">
          <RefreshCw className={`h-4 w-4 ${updating ? 'animate-spin' : ''}`} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-slate-900 dark:text-white leading-tight">
            {updating ? 'Updating EASY CALL...' : 'New update available'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 truncate">
            {error || 'Tap Update to apply the latest changes.'}
          </p>
        </div>
        <button
          type="button"
          disabled={updating}
          onClick={onUpdate}
          className="shrink-0 min-h-[34px] rounded-xl bg-[#1D8BF1] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1979D2] disabled:opacity-60 transition-colors"
        >
          {updating ? 'Updating...' : 'Update'}
        </button>
        {!updating && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss update notification"
            className="shrink-0 flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}
