import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Search,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import type { CallRecordItem, PublicUser } from '../types/app';
import { Avatar } from './Avatar';
import type { PhotoViewerTarget } from './PhotoViewerModal';

interface CallsTabProps {
  language: string;
  calls: CallRecordItem[];
  onClearHistory: () => void;
  onCallback: (peer: PublicUser, callType: 'audio' | 'video') => void;
  onBack?: () => void;
  onPreviewPhoto?: (target: PhotoViewerTarget) => void;
}

function formatDuration(sec: number): string {
  if (!sec || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const CallsTab: React.FC<CallsTabProps> = ({
  language,
  calls,
  onClearHistory,
  onCallback,
  onBack,
  onPreviewPhoto,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [filter, setFilter] = useState<'all' | 'missed' | 'incoming' | 'outgoing'>('all');
  const [query, setQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const missedTotal = useMemo(
    () => calls.filter((c) => c.status === 'missed' || c.status === 'rejected' || c.status === 'cancelled').length,
    [calls]
  );

  const filtered = useMemo(() => {
    let list = calls;
    if (filter === 'missed') {
      list = list.filter(
        (c) => c.status === 'missed' || c.status === 'rejected' || c.status === 'cancelled'
      );
    } else if (filter === 'incoming' || filter === 'outgoing') {
      list = list.filter((c) => c.direction === filter);
    }
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((c) => (c.peerName || '').toLowerCase().includes(q));
    }
    return list;
  }, [calls, filter, query]);

  return (
    <div className="bg-white dark:bg-slate-900 min-h-[calc(100vh-120px)] animate-view-enter">
      {/* Top Bar: Search + Clear History */}
      <div className="border-b border-slate-100 dark:border-slate-800/80 px-4 py-2.5 space-y-2.5">
        <div className="flex items-center gap-2">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back"
              className="flex min-h-[40px] min-w-[40px] -ms-1 items-center justify-center rounded-full text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
          )}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search call history..."
              className="w-full h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 ps-10 pe-9 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#0088FF] focus:bg-white dark:focus:bg-slate-900 focus:outline-none transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute end-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {calls.length > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              {confirmClear ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onClearHistory();
                      setConfirmClear(false);
                    }}
                    className="min-h-[38px] rounded-full bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
                  >
                    Clear All
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="min-h-[38px] rounded-full border border-slate-300 dark:border-slate-700 px-3 text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  aria-label={t('clearHistory')}
                  title={t('clearHistory')}
                  className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full border border-slate-200 dark:border-slate-700 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Segmented Tabs: Recent Calls / Missed Calls / Incoming / Outgoing */}
        <div className="grid grid-cols-4 gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
          {(
            [
              ['all', 'Recent'],
              ['missed', missedTotal > 0 ? `Missed (${missedTotal})` : 'Missed'],
              ['incoming', t('callIncoming')],
              ['outgoing', t('callOutgoing')],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`min-h-[36px] rounded-lg px-2 text-xs font-semibold transition-colors whitespace-nowrap truncate tabular-nums ${
                filter === key
                  ? 'bg-white dark:bg-slate-900 text-[#0088FF] shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Clean Summary Line (Zero-Pill Metadata) */}
      <div className="flex items-center justify-between px-4 py-2 border-b border-slate-100/80 dark:border-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
        <span className="font-semibold text-slate-700 dark:text-slate-200">
          {filter === 'missed'
            ? 'Missed Calls'
            : filter === 'incoming'
              ? 'Incoming Calls'
              : filter === 'outgoing'
                ? 'Outgoing Calls'
                : 'Recent Call History'}
        </span>
        <span className="tabular-nums">
          {filtered.length} {filtered.length === 1 ? 'call' : 'calls'}
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className="py-16 text-center px-6 space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]">
            <Phone className="h-5 w-5" />
          </div>
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {filter === 'missed' ? 'No missed calls' : t('noCallsYet')}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Your voice and video call log will appear here.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
          {filtered.map((c) => {
            const isMissed =
              c.status === 'missed' || c.status === 'rejected' || c.status === 'cancelled';
            const peerObj: PublicUser = {
              id: c.peerId,
              displayName: c.peerName,
              avatarUrl: c.peerAvatarUrl,
              countryIso: c.peerCountryIso,
              countryCode: '',
              bio: '',
              qrToken: '',
              lastSeenAt: c.startedAt,
            };

            return (
              <div
                key={c.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      onPreviewPhoto?.({
                        url: c.peerAvatarUrl,
                        name: c.peerName,
                      })
                    }
                    className="rounded-full shrink-0"
                  >
                    <Avatar src={c.peerAvatarUrl} name={c.peerName} size="md" />
                  </button>
                  <div className="min-w-0">
                    <p
                      className={`text-[15px] font-semibold truncate ${
                        isMissed
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {c.peerName}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {isMissed ? (
                        <PhoneMissed className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                      ) : c.direction === 'incoming' ? (
                        <PhoneIncoming className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                      ) : (
                        <PhoneOutgoing className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />
                      )}
                      <span className="whitespace-nowrap">
                        {c.callType === 'video' ? t('videoCall') : t('audioCall')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums whitespace-nowrap">
                        {new Date(c.startedAt).toLocaleString([], {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {c.durationSec > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums whitespace-nowrap">
                            {formatDuration(c.durationSec)}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {c.canCallback && (
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCallback(peerObj, 'audio')}
                      aria-label={`${t('callBack')} (${t('audioCall')})`}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40 active:scale-95 transition-transform"
                    >
                      <Phone className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onCallback(peerObj, 'video')}
                      aria-label={`${t('callBack')} (${t('videoCall')})`}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 active:scale-95 transition-transform"
                    >
                      <Video className="h-[19px] w-[19px]" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
