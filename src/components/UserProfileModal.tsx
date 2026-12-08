import React, { useEffect, useState } from 'react';
import {
  Ban,
  Calendar,
  Check,
  Copy,
  Link2,
  MessageCircle,
  Phone,
  Share2,
  ShieldCheck,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch } from '../lib/api';
import { formatLastSeen } from '../lib/formatLastSeen';
import type { PublicUser } from '../types/app';
import { Avatar } from './Avatar';
import type { PhotoViewerTarget } from './PhotoViewerModal';

interface UserProfileModalProps {
  userId: string | null;
  selfUserId?: string | null;
  initialUser?: PublicUser | null;
  language: string;
  onClose: () => void;
  onOpenChat: (peer: PublicUser) => void;
  onStartCall: (peer: PublicUser, callType: 'audio' | 'video') => void;
  onFriendUpdated?: () => void;
  onUserBlocked?: (userId: string) => Promise<void> | void;
  onPreviewPhoto?: (target: PhotoViewerTarget) => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  userId,
  selfUserId = null,
  initialUser = null,
  language,
  onClose,
  onOpenChat,
  onStartCall,
  onFriendUpdated,
  onUserBlocked,
  onPreviewPhoto,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [profile, setProfile] = useState<PublicUser | null>(initialUser);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestBusy, setRequestBusy] = useState(false);
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [copyToast, setCopyToast] = useState<string | null>(null);

  useEffect(() => {
    setConfirmBlock(false);
    setBlocking(false);
    setCopyToast(null);
    if (!userId) {
      setProfile(null);
      setError(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setProfile(initialUser && initialUser.id === userId ? initialUser : null);
    setError(null);
    setLoading(true);
    const endpoint = userId.startsWith('@')
      ? `/api/users/by-username/${encodeURIComponent(userId.slice(1))}`
      : `/api/users/${encodeURIComponent(userId)}/profile`;

    apiFetch<{ user: PublicUser }>(endpoint)
      .then((res) => {
        if (!cancelled && res.user) {
          setProfile(res.user);
        }
      })
      .catch((err) => {
        if (!cancelled && !(initialUser && initialUser.id === userId)) {
          setError(err instanceof Error ? err.message : 'Unable to load user profile.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, initialUser]);

  if (!userId) return null;

  const isSelf = Boolean(profile && selfUserId && profile.id === selfUserId);

  const showCopyNotice = (msg: string) => {
    setCopyToast(msg);
    window.setTimeout(() => setCopyToast(null), 2000);
  };

  const handleCopyUsername = async () => {
    if (!profile?.username) return;
    const handle = `@${profile.username}`;
    try {
      await navigator.clipboard.writeText(handle);
      showCopyNotice(`${t('copiedNotice')}: ${handle}`);
    } catch {
      showCopyNotice(handle);
    }
  };

  const handleShareProfile = async () => {
    if (!profile) return;
    const shareUrl = profile.username
      ? `${window.location.origin}/?profile=${encodeURIComponent(`@${profile.username}`)}`
      : `${window.location.origin}/?profile=${encodeURIComponent(profile.id)}`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: profile.displayName || 'EASY CALL Profile',
          text: profile.username ? `@${profile.username}` : profile.displayName,
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      showCopyNotice(`${t('copiedNotice')}: ${shareUrl}`);
    } catch {
      showCopyNotice(shareUrl);
    }
  };

  const sendFriendRequest = async () => {
    if (!profile || requestBusy || isSelf) return;
    setRequestBusy(true);
    try {
      await apiFetch('/api/friend-requests', {
        method: 'POST',
        body: JSON.stringify({ toUserId: profile.id }),
      });
      setProfile((prev) => (prev ? { ...prev, requestStatus: 'outgoing_pending' } : prev));
      onFriendUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send friend request.');
    } finally {
      setRequestBusy(false);
    }
  };

  const handleConfirmBlock = async () => {
    if (!profile || blocking || isSelf) return;
    setBlocking(true);
    setError(null);
    try {
      await apiFetch('/api/blocks', {
        method: 'POST',
        body: JSON.stringify({ userId: profile.id }),
      });
      await onUserBlocked?.(profile.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to block user.');
      setConfirmBlock(false);
    } finally {
      setBlocking(false);
    }
  };

  const lastSeenText = profile ? formatLastSeen(profile, language) : '';
  const isOnline = Boolean(profile?.online && profile?.showOnlineStatus !== false);
  const memberSinceLabel = profile?.createdAt
    ? new Date(profile.createdAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
      })
    : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="easycall-user-profile-title"
      className="fixed inset-0 z-[55] flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe max-h-[92vh] overflow-y-auto"
      >
        <div className="relative bg-gradient-to-b from-[#E8F3FF] via-[#F4F9FF] to-white dark:from-slate-800 dark:via-slate-900 dark:to-slate-900 px-5 pt-4 pb-5 border-b border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="absolute top-3 end-3 flex h-9 w-9 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>

          {loading && !profile ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading profile...
            </div>
          ) : error && !profile ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-sm font-medium text-rose-600 dark:text-rose-400">{error}</p>
            </div>
          ) : profile ? (
            <div className="flex flex-col items-center text-center pt-2">
              <button
                type="button"
                disabled={!profile.avatarUrl || !onPreviewPhoto}
                onClick={() => {
                  if (profile.avatarUrl && onPreviewPhoto) {
                    onPreviewPhoto({
                      url: profile.avatarUrl,
                      name: profile.displayName || profile.phoneE164 || 'User',
                      subtitle: profile.username ? `@${profile.username}` : undefined,
                    });
                  }
                }}
                className="rounded-full"
              >
                <Avatar
                  src={profile.avatarUrl}
                  name={profile.displayName || profile.phoneE164 || 'User'}
                  size="xl"
                  online={profile.showOnlineStatus !== false ? Boolean(profile.online) : undefined}
                />
              </button>
              <h2
                id="easycall-user-profile-title"
                className="mt-3 text-xl font-bold text-slate-900 dark:text-white flex items-center gap-1.5"
              >
                <span>{profile.displayName || profile.phoneE164}</span>
                <ShieldCheck className="h-4 w-4 ec-accent-text shrink-0" />
              </h2>
              {profile.username && (
                <button
                  type="button"
                  onClick={() => void handleCopyUsername()}
                  className="mt-1 inline-flex items-center gap-1 rounded-lg ec-accent-soft border px-2.5 py-0.5 text-xs font-semibold ec-accent-text"
                >
                  <span>@{profile.username}</span>
                  <Copy className="h-3 w-3 opacity-75" />
                </button>
              )}
              {profile.savedName &&
                profile.profileName &&
                profile.profileName !== profile.savedName && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Easy Call name: {profile.profileName}
                  </p>
                )}
              <p
                className={`mt-1 text-xs font-medium ${
                  isOnline
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {lastSeenText || profile.countryIso}
              </p>
            </div>
          ) : null}
        </div>

        {profile && (
          <div className="p-5 space-y-4">
            {copyToast && (
              <div className="rounded-xl bg-sky-50 dark:bg-sky-950/60 px-3 py-2 text-xs font-semibold ec-accent-text">
                {copyToast}
              </div>
            )}

            {profile.statusText && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 px-4 py-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  {t('statusLabel')}
                </p>
                <p className="mt-0.5 text-sm font-medium text-slate-800 dark:text-slate-100">
                  {profile.statusText}
                </p>
              </div>
            )}

            {profile.bio && (
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/60 px-4 py-3 text-sm text-slate-700 dark:text-slate-200">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-0.5">
                  {t('aboutLabel')}
                </p>
                {profile.bio}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              {profile.phoneE164 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2">
                  <p className="text-slate-400 dark:text-slate-500">Phone</p>
                  <p className="mt-0.5 font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                    {profile.phoneE164}
                  </p>
                </div>
              )}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2">
                <p className="text-slate-400 dark:text-slate-500">EASY ID</p>
                <p className="mt-0.5 font-mono font-semibold text-slate-800 dark:text-slate-200 truncate">
                  {profile.qrToken}
                </p>
              </div>
              {memberSinceLabel && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 col-span-2 flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-500">
                    <Calendar className="h-3.5 w-3.5" />
                    {t('memberSince')}
                  </span>
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    {memberSinceLabel}
                  </span>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleShareProfile()}
                className="flex flex-1 min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Share2 className="h-3.5 w-3.5 ec-accent-text" />
                <span>{t('shareProfile')}</span>
              </button>
              {profile.username && (
                <button
                  type="button"
                  onClick={() => void handleCopyUsername()}
                  className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Link2 className="h-3.5 w-3.5 ec-accent-text" />
                  <span>{t('copyUsername')}</span>
                </button>
              )}
            </div>

            {error && (
              <p className="rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3 py-2 text-xs text-rose-600 dark:text-rose-300">
                {error}
              </p>
            )}

            {!isSelf && (
              <>
                {profile.isFriend ? (
                  <div className="grid grid-cols-3 gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenChat(profile);
                      }}
                      className="flex min-h-[46px] flex-col items-center justify-center gap-1 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700"
                    >
                      <MessageCircle className="h-4 w-4 ec-accent-text" />
                      <span>{t('message')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onStartCall(profile, 'audio');
                      }}
                      className="flex min-h-[46px] flex-col items-center justify-center gap-1 rounded-2xl ec-accent-btn px-3 py-2 text-xs font-semibold"
                    >
                      <Phone className="h-4 w-4" />
                      <span>{t('audioCall')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onStartCall(profile, 'video');
                      }}
                      className="flex min-h-[46px] flex-col items-center justify-center gap-1 rounded-2xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <Video className="h-4 w-4" />
                      <span>{t('videoCall')}</span>
                    </button>
                  </div>
                ) : profile.requestStatus === 'outgoing_pending' ? (
                  <div className="flex items-center justify-center gap-2 rounded-2xl bg-slate-100 dark:bg-slate-800 px-4 py-3 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    <Check className="h-4 w-4 text-emerald-600" />
                    <span>{t('requestSent')}</span>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={requestBusy}
                    onClick={sendFriendRequest}
                    className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl ec-accent-btn px-4 text-sm font-semibold disabled:opacity-50"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>{requestBusy ? '...' : t('sendRequest')}</span>
                  </button>
                )}

                {!confirmBlock ? (
                  <button
                    type="button"
                    onClick={() => setConfirmBlock(true)}
                    className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-2xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    <span>{t('blockUser')}</span>
                  </button>
                ) : (
                  <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-2">
                    <p className="text-xs font-semibold text-rose-800 dark:text-rose-200">
                      Block {profile.displayName || profile.phoneE164}? They won&apos;t be able to call or message you.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={blocking}
                        onClick={() => setConfirmBlock(false)}
                        className="flex-1 min-h-[36px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {t('cancel')}
                      </button>
                      <button
                        type="button"
                        disabled={blocking}
                        onClick={() => void handleConfirmBlock()}
                        className="flex-1 min-h-[36px] rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {blocking ? '...' : t('blockUser')}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
