import React, { useEffect, useState } from 'react';
import {
  AtSign,
  Calendar,
  Camera,
  Check,
  ChevronRight,
  Copy,
  Edit3,
  Eye,
  Globe,
  KeyRound,
  Link2,
  LogOut,
  Moon,
  Palette,
  Phone,
  QrCode,
  ScanLine,
  Settings,
  Share2,
  ShieldCheck,
  Sparkles,
  Sun,
  User,
  UserCircle,
} from 'lucide-react';
import { getLanguageMeta, translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch, setAuthToken } from '../lib/api';
import { QUICK_STATUS_PRESETS } from '../lib/personalization';
import type { PrivacyOverview, SelfUser } from '../types/app';
import { Avatar } from './Avatar';
import type { PhotoViewerTarget } from './PhotoViewerModal';
import { ProfilePhotoModal } from './ProfilePhotoModal';

export type ProfileSettingsShortcut =
  | 'menu'
  | 'account'
  | 'accountInfo'
  | 'appearance'
  | 'language'
  | 'privacy'
  | 'security';

interface ProfileTabViewProps {
  selfUser: SelfUser;
  language: string;
  darkMode: boolean;
  privacyOverview?: PrivacyOverview | null;
  initialEditOpen?: boolean;
  onClearInitialEditOpen?: () => void;
  onToggleDarkMode: () => void;
  onUserUpdated: (user: SelfUser) => void;
  onOpenMyQr: () => void;
  onOpenScanQr: () => void;
  onOpenSettings: (section?: ProfileSettingsShortcut) => void;
  onLoggedOut: () => void;
  onPreviewPhoto: (target: PhotoViewerTarget) => void;
}

export const ProfileTabView: React.FC<ProfileTabViewProps> = ({
  selfUser,
  language,
  darkMode,
  privacyOverview = null,
  initialEditOpen = false,
  onClearInitialEditOpen,
  onToggleDarkMode,
  onUserUpdated,
  onOpenMyQr,
  onOpenScanQr,
  onOpenSettings,
  onLoggedOut,
  onPreviewPhoto,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);

  const [editing, setEditing] = useState(initialEditOpen);
  const [photoModalOpen, setPhotoModalOpen] = useState(false);

  useEffect(() => {
    if (initialEditOpen) {
      setEditing(true);
      onClearInitialEditOpen?.();
    }
  }, [initialEditOpen, onClearInitialEditOpen]);
  const [previewAudience, setPreviewAudience] = useState<'self' | 'contacts' | 'everyone'>('self');

  const [displayName, setDisplayName] = useState(selfUser.displayName);
  const [usernameInput, setUsernameInput] = useState(selfUser.username || '');
  const [bio, setBio] = useState(selfUser.bio);
  const [statusText, setStatusText] = useState(selfUser.statusText || '');

  const [usernameCheck, setUsernameCheck] = useState<{
    checking: boolean;
    valid: boolean;
    available: boolean;
    normalized: string;
    error?: string;
  } | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setDisplayName(selfUser.displayName);
    setUsernameInput(selfUser.username || '');
    setBio(selfUser.bio);
    setStatusText(selfUser.statusText || '');
  }, [selfUser]);

  // Debounced live username availability check while editing
  useEffect(() => {
    if (!editing) {
      setUsernameCheck(null);
      return;
    }
    const trimmed = usernameInput.trim().replace(/^@+/, '').toLowerCase();
    if (!trimmed) {
      setUsernameCheck(null);
      return;
    }
    if (trimmed === (selfUser.username || '').toLowerCase()) {
      setUsernameCheck({
        checking: false,
        valid: true,
        available: true,
        normalized: trimmed,
      });
      return;
    }

    let cancelled = false;
    setUsernameCheck({
      checking: true,
      valid: false,
      available: false,
      normalized: trimmed,
    });
    const timer = window.setTimeout(() => {
      apiFetch<{
        valid: boolean;
        available: boolean;
        normalized: string;
        error?: string;
      }>(`/api/users/username/available?username=${encodeURIComponent(trimmed)}`)
        .then((res) => {
          if (!cancelled) {
            setUsernameCheck({
              checking: false,
              valid: res.valid,
              available: res.available,
              normalized: res.normalized,
              error: res.error,
            });
          }
        })
        .catch((err) => {
          if (!cancelled) {
            setUsernameCheck({
              checking: false,
              valid: false,
              available: false,
              normalized: trimmed,
              error: err instanceof Error ? err.message : 'Unable to check username.',
            });
          }
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [editing, usernameInput, selfUser.username]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2400);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (usernameInput.trim() && usernameCheck && (!usernameCheck.valid || !usernameCheck.available)) {
      setError(usernameCheck.error || 'Please choose a valid available username.');
      return;
    }
    setSaving(true);
    setError(null);
    setSavedNotice(false);
    try {
      const res = await apiFetch<{ user: SelfUser; token?: string }>('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName,
          username: usernameInput.trim(),
          bio,
          statusText,
        }),
      });
      if (res.token) {
        setAuthToken(res.token);
      }
      onUserUpdated(res.user);
      setSavedNotice(true);
      setEditing(false);
      window.setTimeout(() => setSavedNotice(false), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleQuickStatusUpdate = async (nextStatus: string) => {
    setSaving(true);
    setError(null);
    try {
      const res = await apiFetch<{ user: SelfUser; token?: string }>('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify({ statusText: nextStatus }),
      });
      if (res.token) setAuthToken(res.token);
      onUserUpdated(res.user);
      showToast(nextStatus ? 'Status updated.' : 'Status cleared.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update status.');
    } finally {
      setSaving(false);
    }
  };

  const profileShareUrl = selfUser.username
    ? `${window.location.origin}/?profile=${encodeURIComponent(`@${selfUser.username}`)}`
    : `${window.location.origin}/?profile=${encodeURIComponent(selfUser.id)}`;

  const handleCopyUsername = async () => {
    if (!selfUser.username) return;
    const handle = `@${selfUser.username}`;
    try {
      await navigator.clipboard.writeText(handle);
      showToast(`${t('copiedNotice')}: ${handle}`);
    } catch {
      showToast(handle);
    }
  };

  const handleCopyProfileLink = async () => {
    try {
      await navigator.clipboard.writeText(profileShareUrl);
      showToast(`${t('copiedNotice')}: ${profileShareUrl}`);
    } catch {
      showToast(profileShareUrl);
    }
  };

  const handleShareProfile = async () => {
    const label = selfUser.username
      ? `@${selfUser.username}`
      : selfUser.displayName || selfUser.qrToken;
    const shareText = `Connect with ${selfUser.displayName || label} on EASY CALL (${label})`;
    if (navigator.share) {
      try {
        await navigator.share({
          title: 'EASY CALL Profile',
          text: shareText,
          url: profileShareUrl,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopyProfileLink();
  };

  const joinedLabel = selfUser.createdAt
    ? new Date(selfUser.createdAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Active account';

  const statusTimeLabel =
    selfUser.statusText && selfUser.statusUpdatedAt
      ? new Date(selfUser.statusUpdatedAt).toLocaleString([], {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
      : '';

  // Compute Public Profile Preview visibility under Phase 6 rules
  const pSettings = privacyOverview?.settings;
  const canPreviewField = (mode: string | undefined): boolean => {
    if (previewAudience === 'self') return true;
    if (!mode || mode === 'everyone') return true;
    if (mode === 'contacts') return previewAudience === 'contacts';
    return false;
  };
  const previewShowsAvatar = canPreviewField(pSettings?.profilePhotoMode);
  const previewShowsAbout = canPreviewField(pSettings?.aboutMode);
  const previewShowsOnline =
    previewAudience === 'self'
      ? selfUser.showOnlineStatus
      : selfUser.showOnlineStatus && canPreviewField(pSettings?.onlineStatusMode);
  const previewShowsPhone = previewAudience === 'self' || previewAudience === 'contacts';

  const langMeta = getLanguageMeta(language);

  return (
    <div className="bg-[#F3F4F6] dark:bg-slate-950 min-h-[calc(100vh-120px)] pb-10 animate-view-enter space-y-2.5">
      {/* Top Hero Profile Card */}
      <div className="relative overflow-hidden bg-gradient-to-b from-[#E6F3FF] via-[#F4F9FF] to-white dark:from-slate-800/90 dark:via-slate-900 dark:to-slate-900 border-b border-slate-100 dark:border-slate-800 px-4 pt-5 pb-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 end-4 h-36 w-36 rounded-full bg-[#0088FF]/15 blur-2xl"
        />

        <div className="relative flex items-start justify-between gap-3">
          <div className="flex items-center gap-4 min-w-0">
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (previewAudience === 'self' && selfUser.avatarUrl) {
                    onPreviewPhoto({
                      url: selfUser.avatarUrl,
                      name: selfUser.displayName || selfUser.phoneE164,
                      subtitle: selfUser.username ? `@${selfUser.username}` : selfUser.phoneE164,
                    });
                  } else {
                    setPhotoModalOpen(true);
                  }
                }}
                aria-label="Profile photo"
                className="rounded-full focus-visible:outline-2 focus-visible:outline-[#0088FF]"
              >
                <Avatar
                  src={previewShowsAvatar ? selfUser.avatarUrl : null}
                  name={selfUser.displayName || selfUser.phoneE164}
                  size="xl"
                  online={previewShowsOnline}
                />
              </button>
              <button
                type="button"
                onClick={() => setPhotoModalOpen(true)}
                title={t('changePhoto')}
                aria-label={t('changePhoto')}
                className="absolute -bottom-0.5 -end-0.5 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full ec-accent-btn shadow-md border-2 border-white dark:border-slate-900"
              >
                <Camera className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-1.5">
                <h1 className="text-[20px] font-bold text-slate-900 dark:text-white truncate">
                  {selfUser.displayName || selfUser.phoneE164}
                </h1>
                <ShieldCheck className="h-4 w-4 ec-accent-text shrink-0" />
              </div>
              {selfUser.username ? (
                <button
                  type="button"
                  onClick={() => void handleCopyUsername()}
                  className="inline-flex items-center gap-1 rounded-lg ec-accent-soft border px-2 py-0.5 text-xs font-semibold ec-accent-text"
                >
                  <span>@{selfUser.username}</span>
                  <Copy className="h-3 w-3 opacity-75" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setEditing(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold ec-accent-text hover:underline"
                >
                  <AtSign className="h-3 w-3" />
                  <span>Set a @username</span>
                </button>
              )}
              {previewShowsPhone && (
                <p className="text-[12.5px] font-medium text-slate-600 dark:text-slate-300 tabular-nums truncate">
                  {selfUser.phoneE164}
                </p>
              )}
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {previewShowsOnline ? t('online') : 'Presence hidden'}
                {' · '}
                {t('memberSince')}: <span className="tabular-nums">{joinedLabel}</span>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? t('lightMode') : t('darkMode')}
            className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-full bg-white/80 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border border-slate-200/80 dark:border-slate-700 hover:bg-white dark:hover:bg-slate-800"
          >
            {darkMode ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
          </button>
        </div>

        {/* Public Profile Preview Mode Switch */}
        <div className="relative mt-3.5 rounded-2xl border border-slate-200/80 dark:border-slate-700/70 bg-white/80 dark:bg-slate-800/50 p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Eye className="h-3.5 w-3.5 ec-accent-text" />
              <span>{t('publicProfilePreview')}</span>
            </span>
            <div className="inline-flex rounded-xl bg-slate-100 dark:bg-slate-900 p-0.5 text-[11px] font-semibold">
              {(
                [
                  ['self', 'You'],
                  ['contacts', 'Contacts'],
                  ['everyone', 'Others'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPreviewAudience(key)}
                  className={`rounded-lg px-2.5 py-1 transition-colors ${
                    previewAudience === key
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Current Personal Status & About */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {t('statusLabel')}
                </p>
                {statusTimeLabel && previewShowsAbout && (
                  <span className="text-[10px] text-slate-400 tabular-nums">{statusTimeLabel}</span>
                )}
              </div>
              <p className="mt-0.5 text-xs font-medium text-slate-800 dark:text-slate-100">
                {!previewShowsAbout
                  ? 'Hidden by Privacy settings'
                  : selfUser.statusText?.trim() || 'No current status set'}
              </p>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-900/70 px-3 py-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {t('aboutLabel')}
              </p>
              <p className="mt-0.5 text-xs text-slate-800 dark:text-slate-100">
                {!previewShowsAbout
                  ? 'Hidden by Privacy settings'
                  : selfUser.bio?.trim() || 'Available for calls and messages on Easy Call'}
              </p>
            </div>
          </div>
        </div>

        {/* Quick Status Presets Row */}
        <div className="relative mt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 dark:text-slate-400 shrink-0 me-1">
            <Sparkles className="h-3 w-3 ec-accent-text" />
            {t('quickStatuses')}:
          </span>
          {QUICK_STATUS_PRESETS.map((preset) => {
            const active = selfUser.statusText === preset;
            return (
              <button
                key={preset}
                type="button"
                disabled={saving}
                onClick={() => void handleQuickStatusUpdate(active ? '' : preset)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? 'ec-accent-btn border-transparent'
                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700'
                }`}
              >
                {preset}
              </button>
            );
          })}
          {selfUser.statusText && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleQuickStatusUpdate('')}
              className="shrink-0 rounded-full border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/30 px-2.5 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400"
            >
              {t('clearStatus')}
            </button>
          )}
        </div>

        {/* Primary Actions Row */}
        <div className="relative mt-3.5 grid grid-cols-2 sm:flex items-center gap-2">
          <button
            type="button"
            onClick={() => setEditing((v) => !v)}
            className="flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-xl ec-accent-btn px-4 text-sm font-semibold active:scale-[0.99] transition-all"
          >
            <Edit3 className="h-4 w-4" />
            <span>{editing ? t('close') : t('editProfile')}</span>
          </button>
          <button
            type="button"
            onClick={() => setPhotoModalOpen(true)}
            className="flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <Camera className="h-4 w-4 ec-accent-text" />
            <span>{selfUser.avatarUrl ? t('changePhoto') : t('uploadPhoto')}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyProfileLink()}
            title={t('copyProfileLink')}
            aria-label={t('copyProfileLink')}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <Link2 className="h-4 w-4 ec-accent-text" />
            <span className="sm:hidden">{t('copyProfileLink')}</span>
          </button>
          <button
            type="button"
            onClick={onOpenMyQr}
            aria-label={t('myQrCode')}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700"
          >
            <QrCode className="h-4.5 w-4.5 ec-accent-text" />
            <span className="sm:hidden">{t('myQrCode')}</span>
          </button>
        </div>

        {toast && (
          <div className="mt-3 rounded-xl bg-sky-50 dark:bg-sky-950/60 px-3.5 py-2 text-xs font-semibold ec-accent-text">
            {toast}
          </div>
        )}
        {savedNotice && (
          <div className="mt-3 flex items-center gap-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <Check className="h-4 w-4" />
            <span>{t('savedNotice')}</span>
          </div>
        )}
        {error && (
          <div className="mt-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
      </div>

      {/* Inline Edit Profile Drawer */}
      {editing && (
        <form
          onSubmit={handleSaveProfile}
          className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 px-4 py-4 space-y-3.5"
        >
          <p className="text-sm font-semibold text-slate-900 dark:text-white flex items-center gap-2">
            <User className="h-4 w-4 ec-accent-text" />
            <span>{t('editProfile')}</span>
          </p>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {t('displayNameLabel')}
            </label>
            <input
              type="text"
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {t('usernameLabel')}
            </label>
            <div className="relative flex items-center">
              <span className="pointer-events-none absolute start-3.5 text-sm font-semibold text-slate-400">
                @
              </span>
              <input
                type="text"
                maxLength={24}
                dir="ltr"
                value={usernameInput}
                onChange={(e) =>
                  setUsernameInput(e.target.value.replace(/^@+/, '').toLowerCase().slice(0, 24))
                }
                placeholder="your_username"
                className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 ps-8 pe-3.5 font-mono text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
              {!usernameInput.trim() ? (
                <span className="text-slate-400">{t('usernameHint')}</span>
              ) : usernameCheck?.checking ? (
                <span className="text-slate-500">{t('usernameChecking')}</span>
              ) : usernameCheck?.valid && usernameCheck?.available ? (
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                  @{usernameCheck.normalized} — {t('usernameAvailable')}
                </span>
              ) : usernameCheck?.error ? (
                <span className="font-semibold text-rose-600 dark:text-rose-400">
                  {usernameCheck.error}
                </span>
              ) : null}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {t('statusLabel')}
            </label>
            <input
              type="text"
              maxLength={100}
              value={statusText}
              onChange={(e) => setStatusText(e.target.value)}
              placeholder={t('statusPlaceholder')}
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1">
              {t('aboutLabel')}
            </label>
            <input
              type="text"
              maxLength={160}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Available for calls and chats"
              className="w-full min-h-[46px] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                setDisplayName(selfUser.displayName);
                setUsernameInput(selfUser.username || '');
                setBio(selfUser.bio);
                setStatusText(selfUser.statusText || '');
                setEditing(false);
                setError(null);
              }}
              className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={
                saving ||
                Boolean(
                  usernameInput.trim() &&
                    usernameCheck &&
                    (usernameCheck.checking || !usernameCheck.valid || !usernameCheck.available)
                )
              }
              className="flex-1 min-h-[44px] rounded-xl ec-accent-btn text-sm font-semibold disabled:opacity-50"
            >
              {saving ? '...' : t('saveProfile')}
            </button>
          </div>
        </form>
      )}

      {/* Quick Tools & Settings Shortcuts */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <button
          type="button"
          onClick={() => onOpenSettings('accountInfo')}
          className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <UserCircle className="h-5 w-5 ec-accent-text shrink-0" />
            <div className="min-w-0">
              <span className="block text-[15px] font-medium text-slate-900 dark:text-white">
                {t('accountInfo')}
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                {selfUser.phoneE164} · {selfUser.email ? selfUser.email : selfUser.qrToken}
              </span>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings('account')}
          className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <KeyRound className="h-5 w-5 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <span className="block text-[15px] font-medium text-slate-900 dark:text-white">
                {t('accountSettings')}
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                {t('changePhoneNumber')} · {t('emailAddress')} · {t('deleteAccount')}
              </span>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings('appearance')}
          className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <Palette className="h-5 w-5 text-indigo-500 shrink-0" />
            <div className="min-w-0">
              <span className="block text-[15px] font-medium text-slate-900 dark:text-white">
                {t('appearance')}
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 truncate">
                {t('appearanceSubtitle')}
              </span>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings('language')}
          className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <Globe className="h-5 w-5 ec-accent-text shrink-0" />
            <div className="min-w-0">
              <span className="block text-[15px] font-medium text-slate-900 dark:text-white">
                {t('language')}
              </span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                {langMeta.nativeName} ({langMeta.englishName})
              </span>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>
      </div>

      {/* Share & QR Section */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        {selfUser.username && (
          <button
            type="button"
            onClick={() => void handleCopyUsername()}
            className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
          >
            <div className="flex items-center gap-3.5">
              <AtSign className="h-5 w-5 ec-accent-text shrink-0" />
              <span className="text-[15px] font-medium text-slate-900 dark:text-white">
                {t('copyUsername')}
              </span>
            </div>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              @{selfUser.username}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => void handleShareProfile()}
          className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Share2 className="h-5 w-5 ec-accent-text shrink-0" />
            <span className="text-[15px] font-medium text-slate-900 dark:text-white">
              {t('shareProfile')}
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={onOpenScanQr}
          className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <ScanLine className="h-5 w-5 text-emerald-500 shrink-0" />
            <span className="text-[15px] font-medium text-slate-900 dark:text-white">
              {t('scanQrCode')}
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>

        <button
          type="button"
          onClick={() => onOpenSettings('menu')}
          className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Settings className="h-5 w-5 text-slate-500 shrink-0" />
            <span className="text-[15px] font-medium text-slate-900 dark:text-white">
              {t('navSettings')}
            </span>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400" />
        </button>
      </div>

      {/* Identity Snapshot Card */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Phone className="h-4 w-4 ec-accent-text shrink-0" />
            <span className="text-sm text-slate-600 dark:text-slate-300">{t('phoneVerified')}</span>
          </div>
          <span className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
            {selfUser.phoneE164}
          </span>
        </div>
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Calendar className="h-4 w-4 ec-accent-text shrink-0" />
            <span className="text-sm text-slate-600 dark:text-slate-300">{t('memberSince')}</span>
          </div>
          <span className="text-sm font-medium text-slate-800 dark:text-slate-200 tabular-nums">
            {joinedLabel}
          </span>
        </div>
      </div>

      {/* Safe Sign Out */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800">
        {!confirmLogout ? (
          <button
            type="button"
            onClick={() => setConfirmLogout(true)}
            className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
          >
            <div className="flex items-center gap-3.5">
              <LogOut className="h-5 w-5 text-rose-500 shrink-0" />
              <span className="text-[15px] font-medium text-rose-600 dark:text-rose-400">
                {t('logout')}
              </span>
            </div>
            <ChevronRight className="h-4 w-4 text-slate-400" />
          </button>
        ) : (
          <div className="space-y-2.5 px-4 py-3.5 bg-rose-50/70 dark:bg-rose-950/30">
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              {t('logoutConfirmTitle')}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">{t('logoutConfirmBody')}</p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => setConfirmLogout(false)}
                className="h-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                disabled={loggingOut}
                onClick={async () => {
                  setLoggingOut(true);
                  await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
                  setLoggingOut(false);
                  onLoggedOut();
                }}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{loggingOut ? '...' : t('confirmLogout')}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Profile Photo Management + Cropper Modal */}
      <ProfilePhotoModal
        open={photoModalOpen}
        currentAvatarUrl={selfUser.avatarUrl}
        displayName={selfUser.displayName || selfUser.phoneE164}
        language={language}
        onClose={() => setPhotoModalOpen(false)}
        onUploaded={(newUrl) => {
          onUserUpdated({ ...selfUser, avatarUrl: newUrl });
          showToast('Profile photo updated.');
        }}
        onRemoved={(updatedUser) => {
          onUserUpdated(updatedUser);
          showToast('Profile photo removed.');
        }}
        onViewCurrent={() =>
          onPreviewPhoto({
            url: selfUser.avatarUrl,
            name: selfUser.displayName || selfUser.phoneE164,
            subtitle: selfUser.username ? `@${selfUser.username}` : selfUser.phoneE164,
          })
        }
      />
    </div>
  );
};
