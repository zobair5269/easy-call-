import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Fingerprint,
  FolderLock,
  Image as ImageIcon,
  Info,
  Keyboard,
  KeyRound,
  Lock,
  LockOpen,
  MessageSquare,
  Phone,
  Search,
  Shield,
  ShieldAlert,
  Smartphone,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { verifyBiometricForHiddenChats } from '../lib/biometrics';
import { formatLastSeen } from '../lib/formatLastSeen';
import type {
  CallNotificationPrivacyMode,
  HiddenChatItem,
  PrivacyAudience,
  PrivacyCategory,
  PrivacyOverview,
  PrivacySettings,
  PublicUser,
  SecurityOverview,
  SelfUser,
} from '../types/app';
import { Avatar } from './Avatar';

export type PrivacySubView = 'dashboard' | 'blocked' | 'hiddenChats' | 'exceptions';

interface PrivacySettingsPanelProps {
  selfUser: SelfUser;
  language: string;
  initialSubView?: PrivacySubView;
  privacyOverview: PrivacyOverview | null;
  securityOverview: SecurityOverview | null;
  friendsList: PublicUser[];
  blockedUsers: PublicUser[];
  hiddenUnlockToken: string | null;
  onHiddenUnlockTokenChange: (token: string | null) => void;
  onPrivacyOverviewUpdated: (overview: PrivacyOverview) => void;
  onSaveUserSettings: (patch: Record<string, unknown>, toastLabel?: string) => Promise<void>;
  onRefreshBlockedUsers: () => Promise<void>;
  onUserBlocked: (userId: string) => Promise<void> | void;
  onUserUnblocked: (userId: string) => Promise<void> | void;
  onOpenChat: (peer: PublicUser) => void;
  onNavigateSecurity: (target: 'overview' | 'devices') => void;
  onNavigateFamilyGuard: () => void;
  onOpenNotifications: () => void;
}

const AUDIENCE_OPTIONS: Array<{ value: PrivacyAudience; label: string }> = [
  { value: 'everyone', label: 'Everyone' },
  { value: 'contacts', label: 'Contacts' },
  { value: 'nobody', label: 'Nobody' },
];

const CATEGORY_META: Record<
  PrivacyCategory,
  { title: string; subtitle: string; modeKey: keyof PrivacySettings }
> = {
  last_seen: {
    title: 'Last Seen',
    subtitle: 'Control who sees the timestamp of your last activity',
    modeKey: 'lastSeenMode',
  },
  online_status: {
    title: 'Online Status',
    subtitle: 'Control who sees your live green online badge and active alerts',
    modeKey: 'onlineStatusMode',
  },
  profile_photo: {
    title: 'Profile Photo',
    subtitle: 'Choose who can view your Easy Call profile picture',
    modeKey: 'profilePhotoMode',
  },
  about: {
    title: 'About / Bio Info',
    subtitle: 'Choose who can read your profile bio',
    modeKey: 'aboutMode',
  },
  groups: {
    title: 'Group Additions',
    subtitle: 'Choose who can add you directly to Easy Call groups',
    modeKey: 'groupAddMode',
  },
  calls: {
    title: 'Who Can Call Me',
    subtitle: 'Restrict who can place voice and video calls to your account',
    modeKey: 'callPrivacyMode',
  },
};

export const PrivacySettingsPanel: React.FC<PrivacySettingsPanelProps> = ({
  selfUser,
  language,
  initialSubView = 'dashboard',
  privacyOverview,
  securityOverview,
  friendsList,
  blockedUsers,
  hiddenUnlockToken,
  onHiddenUnlockTokenChange,
  onPrivacyOverviewUpdated,
  onSaveUserSettings,
  onRefreshBlockedUsers,
  onUserBlocked,
  onUserUnblocked,
  onOpenChat,
  onNavigateSecurity,
  onNavigateFamilyGuard,
  onOpenNotifications,
}) => {
  const [subView, setSubView] = useState<PrivacySubView>(initialSubView);
  const [overview, setOverview] = useState<PrivacyOverview | null>(privacyOverview);
  const [loading, setLoading] = useState(false);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Exception editor state
  const [exceptionCategory, setExceptionCategory] = useState<PrivacyCategory>('last_seen');
  const [exceptionSearch, setExceptionSearch] = useState('');
  const [neverShareDraft, setNeverShareDraft] = useState<Set<string>>(new Set());
  const [alwaysAllowDraft, setAlwaysAllowDraft] = useState<Set<string>>(new Set());

  // Blocked contacts state
  const [blockedSearch, setBlockedSearch] = useState('');
  const [blockPickerOpen, setBlockPickerOpen] = useState(false);
  const [blockPickerSearch, setBlockPickerSearch] = useState('');
  const [confirmBlockTarget, setConfirmBlockTarget] = useState<PublicUser | null>(null);
  const [confirmUnblockTarget, setConfirmUnblockTarget] = useState<PublicUser | null>(null);
  const [blockBusyId, setBlockBusyId] = useState<string | null>(null);

  // Clear synced phonebook confirm
  const [confirmClearSynced, setConfirmClearSynced] = useState(false);
  const [clearingSynced, setClearingSynced] = useState(false);

  // Hidden chats vault state
  const [hiddenPasscode, setHiddenPasscode] = useState('');
  const [unlockingHidden, setUnlockingHidden] = useState(false);
  const [hiddenChats, setHiddenChats] = useState<HiddenChatItem[]>([]);
  const [loadingHiddenChats, setLoadingHiddenChats] = useState(false);
  const [hiddenSearch, setHiddenSearch] = useState('');
  const [confirmUnhideTarget, setConfirmUnhideTarget] = useState<PublicUser | null>(null);
  const [unhidingId, setUnhidingId] = useState<string | null>(null);

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  useEffect(() => {
    if (privacyOverview) {
      setOverview(privacyOverview);
    }
  }, [privacyOverview]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const refreshOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ overview: PrivacyOverview }>('/api/privacy/overview');
      setOverview(res.overview);
      onPrivacyOverviewUpdated(res.overview);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load privacy settings.');
    } finally {
      setLoading(false);
    }
  }, [onPrivacyOverviewUpdated]);

  useEffect(() => {
    void refreshOverview();
  }, [refreshOverview]);

  const patchPrivacy = async (patch: Partial<PrivacySettings>, toastLabel = 'Privacy updated.') => {
    setError(null);
    setSavingKey(Object.keys(patch).join(','));
    try {
      const res = await apiFetch<{ ok: boolean; overview: PrivacyOverview }>(
        '/api/privacy/settings',
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      setOverview(res.overview);
      onPrivacyOverviewUpdated(res.overview);
      showToast(toastLabel);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save privacy preference.');
    } finally {
      setSavingKey(null);
    }
  };

  const openExceptionEditor = (category: PrivacyCategory) => {
    const catEx = overview?.exceptions?.[category];
    setExceptionCategory(category);
    setExceptionSearch('');
    setNeverShareDraft(new Set((catEx?.neverShare || []).map((e) => e.userId)));
    setAlwaysAllowDraft(new Set((catEx?.alwaysAllow || []).map((e) => e.userId)));
    setError(null);
    setSubView('exceptions');
  };

  const saveExceptions = async () => {
    setError(null);
    setSavingKey('exceptions');
    try {
      const res = await apiFetch<{ ok: boolean; overview: PrivacyOverview }>(
        `/api/privacy/exceptions/${encodeURIComponent(exceptionCategory)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            neverShareIds: Array.from(neverShareDraft),
            alwaysAllowIds: Array.from(alwaysAllowDraft),
          }),
        }
      );
      setOverview(res.overview);
      onPrivacyOverviewUpdated(res.overview);
      showToast(`${CATEGORY_META[exceptionCategory].title} exceptions saved.`);
      setSubView('dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save privacy exceptions.');
    } finally {
      setSavingKey(null);
    }
  };

  const loadHiddenChats = useCallback(
    async (tok: string, q = '') => {
      setLoadingHiddenChats(true);
      setError(null);
      try {
        const res = await apiFetch<{ items: HiddenChatItem[] }>(
          `/api/privacy/hidden-chats${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ''}`,
          {
            headers: {
              'x-hidden-chat-unlock': tok,
            },
          }
        );
        setHiddenChats(res.items || []);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to load hidden chats.';
        if (msg.toLowerCase().includes('locked') || msg.toLowerCase().includes('unlock')) {
          onHiddenUnlockTokenChange(null);
          setHiddenChats([]);
        } else {
          setError(msg);
        }
      } finally {
        setLoadingHiddenChats(false);
      }
    },
    [onHiddenUnlockTokenChange]
  );

  useEffect(() => {
    if (subView === 'hiddenChats' && hiddenUnlockToken) {
      void loadHiddenChats(hiddenUnlockToken, hiddenSearch);
    }
  }, [subView, hiddenUnlockToken, hiddenSearch, loadHiddenChats]);

  const handleUnlockWithPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hiddenPasscode.trim() || unlockingHidden) return;
    setUnlockingHidden(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; unlockToken: string }>('/api/privacy/hidden-chats/unlock', {
        method: 'POST',
        body: JSON.stringify({ passcode: hiddenPasscode.trim() }),
      });
      setHiddenPasscode('');
      onHiddenUnlockTokenChange(res.unlockToken);
      await loadHiddenChats(res.unlockToken, hiddenSearch);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incorrect passcode.');
    } finally {
      setUnlockingHidden(false);
    }
  };

  const handleUnlockWithBiometrics = async () => {
    if (unlockingHidden) return;
    setUnlockingHidden(true);
    setError(null);
    try {
      const res = await verifyBiometricForHiddenChats();
      onHiddenUnlockTokenChange(res.unlockToken);
      await loadHiddenChats(res.unlockToken, hiddenSearch);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Biometric unlock failed.');
    } finally {
      setUnlockingHidden(false);
    }
  };

  const handleLockHiddenVault = async () => {
    try {
      await apiFetch('/api/privacy/hidden-chats/lock', { method: 'POST' });
    } catch {
      // Ignore network errors on local lock
    }
    onHiddenUnlockTokenChange(null);
    setHiddenChats([]);
    setHiddenPasscode('');
    showToast('Hidden Chats locked.');
  };

  const handleUnhideChat = async (peer: PublicUser) => {
    if (!hiddenUnlockToken || unhidingId) return;
    setUnhidingId(peer.id);
    setError(null);
    try {
      await apiFetch(`/api/chats/${encodeURIComponent(peer.id)}/preferences`, {
        method: 'PATCH',
        headers: {
          'x-hidden-chat-unlock': hiddenUnlockToken,
        },
        body: JSON.stringify({ isHidden: false }),
      });
      setHiddenChats((prev) => prev.filter((item) => item.peer.id !== peer.id));
      setConfirmUnhideTarget(null);
      showToast(`${peer.displayName || peer.phoneE164} moved back to Chats.`);
      await refreshOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unhide chat.');
    } finally {
      setUnhidingId(null);
    }
  };

  const handleConfirmBlock = async (target: PublicUser) => {
    if (blockBusyId) return;
    setBlockBusyId(target.id);
    setError(null);
    try {
      await apiFetch('/api/blocks', {
        method: 'POST',
        body: JSON.stringify({ userId: target.id }),
      });
      await onUserBlocked(target.id);
      await onRefreshBlockedUsers();
      setConfirmBlockTarget(null);
      setBlockPickerOpen(false);
      showToast(`Blocked ${target.displayName || target.phoneE164}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to block contact.');
    } finally {
      setBlockBusyId(null);
    }
  };

  const handleConfirmUnblock = async (target: PublicUser) => {
    if (blockBusyId) return;
    setBlockBusyId(target.id);
    setError(null);
    try {
      await apiFetch(`/api/blocks/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
      await onUserUnblocked(target.id);
      await onRefreshBlockedUsers();
      setConfirmUnblockTarget(null);
      showToast(`Unblocked ${target.displayName || target.phoneE164}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unblock contact.');
    } finally {
      setBlockBusyId(null);
    }
  };

  const settings = overview?.settings;
  const blockedIdSet = useMemo(() => new Set(blockedUsers.map((b) => b.id)), [blockedUsers]);

  const filteredBlocked = useMemo(() => {
    const q = blockedSearch.trim().toLowerCase();
    if (!q) return blockedUsers;
    return blockedUsers.filter(
      (u) =>
        (u.displayName || '').toLowerCase().includes(q) ||
        (u.qrToken || '').toLowerCase().includes(q)
    );
  }, [blockedUsers, blockedSearch]);

  const blockableContacts = useMemo(() => {
    const q = blockPickerSearch.trim().toLowerCase();
    return friendsList.filter((f) => {
      if (f.id === selfUser.id || blockedIdSet.has(f.id)) return false;
      if (!q) return true;
      return (
        (f.displayName || '').toLowerCase().includes(q) ||
        (f.phoneE164 || '').toLowerCase().includes(q)
      );
    });
  }, [friendsList, selfUser.id, blockedIdSet, blockPickerSearch]);

  const exceptionContacts = useMemo(() => {
    const byId = new Map<string, { id: string; displayName: string; avatarUrl: string | null; phoneE164?: string }>();
    for (const f of friendsList) {
      if (f.id !== selfUser.id && !blockedIdSet.has(f.id)) {
        byId.set(f.id, {
          id: f.id,
          displayName: f.displayName || f.phoneE164 || f.id,
          avatarUrl: f.avatarUrl,
          phoneE164: f.phoneE164,
        });
      }
    }
    const currentEx = overview?.exceptions?.[exceptionCategory];
    for (const e of [...(currentEx?.neverShare || []), ...(currentEx?.alwaysAllow || [])]) {
      if (!byId.has(e.userId)) {
        byId.set(e.userId, {
          id: e.userId,
          displayName: e.displayName,
          avatarUrl: e.avatarUrl,
          phoneE164: e.phoneE164,
        });
      }
    }
    const list = Array.from(byId.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName)
    );
    const q = exceptionSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (c) =>
        c.displayName.toLowerCase().includes(q) ||
        (c.phoneE164 || '').toLowerCase().includes(q)
    );
  }, [friendsList, selfUser.id, blockedIdSet, overview, exceptionCategory, exceptionSearch]);

  const renderAudienceSelector = (
    category: PrivacyCategory,
    currentValue: PrivacyAudience,
    extraNote?: string
  ) => {
    const meta = CATEGORY_META[category];
    const ex = overview?.exceptions?.[category];
    const totalEx = (ex?.neverShare.length || 0) + (ex?.alwaysAllow.length || 0);

    return (
      <div className="px-4 py-3.5 space-y-2.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900 dark:text-white">{meta.title}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{meta.subtitle}</p>
            {extraNote && (
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{extraNote}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => openExceptionEditor(category)}
            className="shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700"
          >
            {totalEx > 0 ? `Exceptions (${totalEx})` : 'Exceptions'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {AUDIENCE_OPTIONS.map((opt) => {
            const active = currentValue === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                disabled={Boolean(savingKey)}
                onClick={() =>
                  void patchPrivacy(
                    { [meta.modeKey]: opt.value } as Partial<PrivacySettings>,
                    `${meta.title}: ${opt.label}`
                  )
                }
                className={`min-h-[38px] rounded-xl px-2 text-xs font-semibold transition-colors ${
                  active
                    ? 'bg-[#0088FF] text-white shadow-xs'
                    : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  /* EXCEPTION LIST EDITOR SUB-VIEW */
  if (subView === 'exceptions') {
    const meta = CATEGORY_META[exceptionCategory];
    return (
      <div className="p-4 space-y-4">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('dashboard')}
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Back to Privacy Dashboard"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {meta.title} Exceptions
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Override general audience rules for specific contacts
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={exceptionSearch}
            onChange={(e) => setExceptionSearch(e.target.value)}
            placeholder="Filter contacts..."
            className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ps-9 pe-3 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
          />
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
          {exceptionContacts.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No contacts found to configure exceptions.
            </div>
          ) : (
            exceptionContacts.map((c) => {
              const isNever = neverShareDraft.has(c.id);
              const isAllow = alwaysAllowDraft.has(c.id);
              return (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <Avatar src={c.avatarUrl} name={c.displayName} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {c.displayName}
                      </p>
                      {c.phoneE164 && (
                        <p className="truncate text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {c.phoneE164}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setAlwaysAllowDraft((prev) => {
                          const next = new Set(prev);
                          next.delete(c.id);
                          return next;
                        });
                        setNeverShareDraft((prev) => {
                          const next = new Set(prev);
                          if (next.has(c.id)) next.delete(c.id);
                          else next.add(c.id);
                          return next;
                        });
                      }}
                      className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                        isNever
                          ? 'bg-rose-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Never
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNeverShareDraft((prev) => {
                          const next = new Set(prev);
                          next.delete(c.id);
                          return next;
                        });
                        setAlwaysAllowDraft((prev) => {
                          const next = new Set(prev);
                          if (next.has(c.id)) next.delete(c.id);
                          else next.add(c.id);
                          return next;
                        });
                      }}
                      className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-semibold transition-colors ${
                        isAllow
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Always Allow
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <button
          type="button"
          disabled={savingKey === 'exceptions'}
          onClick={() => void saveExceptions()}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#0088FF] px-4 text-sm font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
        >
          <Check className="h-4 w-4" />
          <span>{savingKey === 'exceptions' ? 'Saving...' : 'Save Exception Rules'}</span>
        </button>
      </div>
    );
  }

  /* PROTECTED HIDDEN CHATS VAULT SUB-VIEW */
  if (subView === 'hiddenChats') {
    const passcodeEnabled = Boolean(overview?.passcodeEnabled ?? securityOverview?.passcodeEnabled);
    const bioEnabled = Boolean(overview?.biometricEnabled ?? securityOverview?.biometricEnabled);
    const passcodeLength = securityOverview?.passcodeLength || 4;

    return (
      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubView('dashboard')}
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Back to Privacy Dashboard"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Hidden Chats Vault</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Protected by your Account Passcode &amp; Biometric Lock
              </p>
            </div>
          </div>

          {hiddenUnlockToken && (
            <button
              type="button"
              onClick={() => void handleLockHiddenVault()}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>Lock Vault</span>
            </button>
          )}
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
        {toast && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <Check className="h-4 w-4 shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        {!passcodeEnabled ? (
          <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 p-5 text-center space-y-3">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/60 text-amber-600 dark:text-amber-300">
              <KeyRound className="h-6 w-6" />
            </div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">
              App Passcode Lock Required
            </p>
            <p className="mx-auto max-w-xs text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Hidden Chats are secured using your account App Passcode Lock (and optional biometrics) so nobody can access hidden conversations without unlocking first.
            </p>
            <button
              type="button"
              onClick={() => onNavigateSecurity('overview')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0088FF] px-4 text-xs font-semibold text-white hover:bg-[#0075DB]"
            >
              <Shield className="h-4 w-4" />
              <span>Enable Passcode in Security</span>
            </button>
          </div>
        ) : !hiddenUnlockToken ? (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]">
                <EyeOff className="h-5 w-5" />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Unlock Hidden Chats
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Enter your {passcodeLength}-digit App Passcode or verify biometrics
                </p>
              </div>
            </div>

            <form onSubmit={handleUnlockWithPasscode} className="space-y-3">
              <input
                type="password"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={6}
                value={hiddenPasscode}
                onChange={(e) => setHiddenPasscode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder={`Enter ${passcodeLength}-digit App Passcode`}
                aria-label="Enter App Passcode to unlock Hidden Chats"
                className="h-11 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-center font-mono text-base tracking-[0.35em] text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
              <button
                type="submit"
                disabled={unlockingHidden || hiddenPasscode.length < 4}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0088FF] px-4 text-sm font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
              >
                <LockOpen className="h-4 w-4" />
                <span>{unlockingHidden ? 'Verifying...' : 'Unlock with Passcode'}</span>
              </button>
            </form>

            {bioEnabled && (
              <button
                type="button"
                disabled={unlockingHidden}
                onClick={() => void handleUnlockWithBiometrics()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
              >
                <Fingerprint className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Unlock with Biometrics</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={hiddenSearch}
                onChange={(e) => setHiddenSearch(e.target.value)}
                placeholder="Search hidden chats..."
                className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ps-9 pe-3 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
            </div>

            {loadingHiddenChats && hiddenChats.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading hidden conversations...
              </div>
            ) : hiddenChats.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 px-6 py-10 text-center space-y-2">
                <EyeOff className="mx-auto h-7 w-7 text-slate-400" />
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  No hidden chats
                </p>
                <p className="mx-auto max-w-xs text-xs text-slate-500 dark:text-slate-400">
                  Open any 1:1 conversation menu and choose "Hide Chat" to move it into this protected vault.
                </p>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                {hiddenChats.map((item) => {
                  const preview = item.lastMessage?.deletedForEveryone
                    ? 'Message deleted'
                    : item.lastMessage?.body ||
                      (item.lastMessage?.msgType === 'audio'
                        ? 'Voice message'
                        : item.lastMessage?.hasImage
                          ? 'Photo'
                          : formatLastSeen(item.peer, language) || 'Open conversation');
                  return (
                    <div
                      key={item.peer.id}
                      className="flex items-center justify-between gap-2 px-4 py-3"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenChat(item.peer)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-start"
                      >
                        <Avatar
                          src={item.peer.avatarUrl}
                          name={item.peer.displayName || item.peer.phoneE164 || 'User'}
                          size="sm"
                          online={item.peer.showOnlineStatus !== false ? item.peer.online : undefined}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                              {item.peer.displayName || item.peer.phoneE164}
                            </p>
                            {item.unreadCount > 0 && (
                              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#0088FF] px-1 text-[10px] font-bold text-white tabular-nums">
                                {item.unreadCount}
                              </span>
                            )}
                          </div>
                          <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                            {preview}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setConfirmUnhideTarget(item.peer)}
                        className="shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
                      >
                        Unhide
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {confirmUnhideTarget && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-4 space-y-2.5">
                <p className="text-xs font-bold text-slate-900 dark:text-white">
                  Unhide chat with {confirmUnhideTarget.displayName || confirmUnhideTarget.phoneE164}?
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  This conversation will return to your normal Chats list.
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={Boolean(unhidingId)}
                    onClick={() => setConfirmUnhideTarget(null)}
                    className="flex-1 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(unhidingId)}
                    onClick={() => void handleUnhideChat(confirmUnhideTarget)}
                    className="flex-1 min-h-[38px] rounded-xl bg-[#0088FF] text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                  >
                    {unhidingId ? 'Moving...' : 'Unhide Chat'}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  /* BLOCKED CONTACTS MANAGEMENT SUB-VIEW */
  if (subView === 'blocked') {
    return (
      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSubView('dashboard')}
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Back to Privacy Dashboard"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Blocked Contacts</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Blocked contacts cannot call, message, or view your status
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setBlockPickerOpen((v) => !v);
              setBlockPickerSearch('');
            }}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
          >
            <Ban className="h-3.5 w-3.5" />
            <span>Block Contact</span>
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
        {toast && (
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <Check className="h-4 w-4 shrink-0" />
            <span>{toast}</span>
          </div>
        )}

        {blockPickerOpen && (
          <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/20 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-bold text-slate-900 dark:text-white">
                Select a contact to block
              </p>
              <button
                type="button"
                onClick={() => setBlockPickerOpen(false)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800"
              >
                Close
              </button>
            </div>
            <input
              type="text"
              value={blockPickerSearch}
              onChange={(e) => setBlockPickerSearch(e.target.value)}
              placeholder="Search contacts..."
              className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
            />
            <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              {blockableContacts.length === 0 ? (
                <p className="p-3 text-center text-xs text-slate-500">No contacts available.</p>
              ) : (
                blockableContacts.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar src={c.avatarUrl} name={c.displayName} size="xs" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                          {c.displayName || c.phoneE164}
                        </p>
                        {c.phoneE164 && (
                          <p className="truncate text-[10px] font-mono text-slate-500">
                            {c.phoneE164}
                          </p>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmBlockTarget(c)}
                      className="rounded-lg bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700"
                    >
                      Block
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {confirmBlockTarget && (
          <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 space-y-2.5">
            <p className="text-xs font-bold text-slate-900 dark:text-white">
              Block {confirmBlockTarget.displayName || confirmBlockTarget.phoneE164}?
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Blocked contacts cannot send new messages, initiate calls, or see your online status or profile updates.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={Boolean(blockBusyId)}
                onClick={() => setConfirmBlockTarget(null)}
                className="flex-1 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(blockBusyId)}
                onClick={() => void handleConfirmBlock(confirmBlockTarget)}
                className="flex-1 min-h-[38px] rounded-xl bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {blockBusyId === confirmBlockTarget.id ? 'Blocking...' : 'Confirm Block'}
              </button>
            </div>
          </div>
        )}

        {confirmUnblockTarget && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 p-4 space-y-2.5">
            <p className="text-xs font-bold text-slate-900 dark:text-white">
              Unblock {confirmUnblockTarget.displayName || confirmUnblockTarget.id}?
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              They will be able to message and call you again according to your privacy rules.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={Boolean(blockBusyId)}
                onClick={() => setConfirmUnblockTarget(null)}
                className="flex-1 min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(blockBusyId)}
                onClick={() => void handleConfirmUnblock(confirmUnblockTarget)}
                className="flex-1 min-h-[38px] rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {blockBusyId === confirmUnblockTarget.id ? 'Unblocking...' : 'Confirm Unblock'}
              </button>
            </div>
          </div>
        )}

        <div className="relative">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={blockedSearch}
            onChange={(e) => setBlockedSearch(e.target.value)}
            placeholder="Search blocked users..."
            className="h-10 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 ps-9 pe-3 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
          />
        </div>

        {filteredBlocked.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 px-6 py-10 text-center space-y-2">
            <UserCheck className="mx-auto h-7 w-7 text-emerald-500" />
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {blockedUsers.length === 0 ? 'No blocked contacts' : 'No matching blocked contacts'}
            </p>
            <p className="mx-auto max-w-xs text-xs text-slate-500 dark:text-slate-400">
              Contacts you block appear here with options to review or unblock anytime.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900">
            {filteredBlocked.map((u) => (
              <div
                key={u.id}
                className="flex items-center justify-between gap-3 px-4 py-3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar src={u.avatarUrl} name={u.displayName || u.id} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                      {u.displayName || 'Unknown User'}
                    </p>
                    <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {u.qrToken ? `EASY ID: ${u.qrToken}` : `ID: ${u.id}`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={Boolean(blockBusyId)}
                  onClick={() => setConfirmUnblockTarget(u)}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                >
                  <UserCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  <span>Unblock</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  /* MAIN PRIVACY DASHBOARD */
  return (
    <div className="p-4 space-y-5">
      {error && (
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}
      {toast && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <Check className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {loading && !settings ? (
        <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
          Loading Privacy Dashboard...
        </div>
      ) : settings ? (
        <>
          {/* 1. PROFILE & PRESENCE PRIVACY */}
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Presence &amp; Profile Privacy
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              {renderAudienceSelector('last_seen', settings.lastSeenMode)}
              {renderAudienceSelector('online_status', settings.onlineStatusMode)}
              {renderAudienceSelector('profile_photo', settings.profilePhotoMode)}
              {renderAudienceSelector('about', settings.aboutMode)}
            </div>
          </div>

          {/* 2. MESSAGING & CHAT PRIVACY */}
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Chat &amp; Messaging Privacy
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-3">
                  <CheckCheck className="mt-0.5 h-4 w-4 text-[#0088FF] shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Read Receipts
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      If turned off, you won&apos;t send or see blue read receipts in 1:1 chats
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.readReceiptsEnabled}
                  disabled={Boolean(savingKey)}
                  onChange={(e) =>
                    void patchPrivacy(
                      { readReceiptsEnabled: e.target.checked },
                      e.target.checked ? 'Read receipts enabled' : 'Read receipts disabled'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-3">
                  <Keyboard className="mt-0.5 h-4 w-4 text-[#0088FF] shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Typing Indicator
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Show when you are typing in private and group chats
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.typingIndicatorEnabled}
                  disabled={Boolean(savingKey)}
                  onChange={(e) =>
                    void patchPrivacy(
                      { typingIndicatorEnabled: e.target.checked },
                      e.target.checked ? 'Typing indicator enabled' : 'Typing indicator hidden'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-3">
                  <Bell className="mt-0.5 h-4 w-4 text-indigo-500 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Message Previews in Notifications
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Show message text inside toast and background alerts
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showMessagePreviews}
                  disabled={Boolean(savingKey)}
                  onChange={(e) =>
                    void patchPrivacy(
                      { showMessagePreviews: e.target.checked },
                      e.target.checked ? 'Notification previews shown' : 'Notification previews hidden'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-3">
                  <ImageIcon className="mt-0.5 h-4 w-4 text-emerald-500 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Media Visibility
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Show media previews inline in chats and allow gallery downloads
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.mediaVisibility}
                  disabled={Boolean(savingKey)}
                  onChange={(e) =>
                    void patchPrivacy(
                      { mediaVisibility: e.target.checked },
                      e.target.checked ? 'Media visibility enabled' : 'Media visibility restricted'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-3">
                  <BellOff className="mt-0.5 h-4 w-4 text-amber-500 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Mask Hidden Chat Notifications
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Hide sender name and message body when hidden chats receive alerts
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.hideHiddenChatPreviews}
                  disabled={Boolean(savingKey)}
                  onChange={(e) =>
                    void patchPrivacy(
                      { hideHiddenChatPreviews: e.target.checked },
                      'Hidden chat notification masking updated'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              {/* Honest Screenshot Protection Limitation Note */}
              <div className="flex items-start gap-3 px-4 py-3 bg-slate-50/70 dark:bg-slate-800/30">
                <ShieldAlert className="mt-0.5 h-4 w-4 text-slate-500 shrink-0" />
                <div>
                  <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Screenshot Protection (Platform Note)
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Web browsers and desktop windows cannot block OS screenshots or camera captures. Per-chat sensitivity preferences mark private threads internally, and full screen-capture blocking requires native mobile OS enforcement.
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 3. HIDDEN CHATS & BLOCKED CONTACTS */}
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Vault &amp; Restricted Contacts
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setSubView('hiddenChats')}
                className="flex w-full min-h-[56px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-center gap-3">
                  <EyeOff className="h-4 w-4 text-[#0088FF] shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Hidden Chats
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Passcode &amp; biometric protected private conversations
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300">
                    {overview?.hiddenChatsCount || 0}
                  </span>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSubView('blocked')}
                className="flex w-full min-h-[56px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-center gap-3">
                  <Ban className="h-4 w-4 text-rose-500 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Blocked Contacts
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Search, block, or unblock restricted contacts
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold tabular-nums text-slate-600 dark:text-slate-300">
                    {blockedUsers.length}
                  </span>
                  <ChevronRight className="h-4 w-4 text-slate-400" />
                </div>
              </button>
            </div>
          </div>

          {/* 4. GROUP & CALL PRIVACY */}
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Group &amp; Call Privacy
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              {renderAudienceSelector(
                'groups',
                settings.groupAddMode,
                settings.groupAddMode === 'nobody'
                  ? 'Automatic group additions are blocked; invite links can still be accepted.'
                  : undefined
              )}
              {renderAudienceSelector('calls', settings.callPrivacyMode)}

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-3">
                  <Phone className="mt-0.5 h-4 w-4 text-emerald-500 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Allow Calls from Unknown Callers
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      When off, only your Easy Call contacts and allowed exceptions can ring you
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.allowUnknownCallers}
                  disabled={Boolean(savingKey)}
                  onChange={(e) =>
                    void patchPrivacy(
                      { allowUnknownCallers: e.target.checked },
                      e.target.checked ? 'Unknown callers allowed' : 'Unknown callers silenced'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <div className="px-4 py-3.5 space-y-2">
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Call Notification Privacy
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Choose how much caller information appears in incoming call notifications
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { value: 'full', label: 'Full Details' },
                      { value: 'minimal', label: 'Name Only' },
                      { value: 'hide_caller', label: 'Hide Caller' },
                    ] as Array<{ value: CallNotificationPrivacyMode; label: string }>
                  ).map((opt) => {
                    const active = settings.callNotificationPrivacy === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={Boolean(savingKey)}
                        onClick={() =>
                          void patchPrivacy(
                            { callNotificationPrivacy: opt.value },
                            `Call alert display: ${opt.label}`
                          )
                        }
                        className={`min-h-[38px] rounded-xl px-2 text-xs font-semibold transition-colors ${
                          active
                            ? 'bg-[#0088FF] text-white'
                            : 'border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* 5. CONTACT DISCOVERY PRIVACY */}
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Contact Discovery Privacy
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Discovery by Phone Number
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Allow registered users with your phone number to find your account
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={selfUser.discoverableByPhone}
                  onChange={(e) =>
                    void onSaveUserSettings(
                      { discoverableByPhone: e.target.checked },
                      'Phone discovery preference updated.'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Discovery by Display Name
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Allow users to search for your profile by display name
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={selfUser.discoverableByName}
                  onChange={(e) =>
                    void onSaveUserSettings(
                      { discoverableByName: e.target.checked },
                      'Name discovery preference updated.'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Automatic Contact Sync
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Match saved phone numbers who already use Easy Call
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={selfUser.autoContactSync !== false}
                  onChange={(e) =>
                    void onSaveUserSettings(
                      { autoContactSync: e.target.checked },
                      'Auto contact sync updated.'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <div className="px-4 py-3.5 space-y-2.5">
                {!confirmClearSynced ? (
                  <button
                    type="button"
                    onClick={() => setConfirmClearSynced(true)}
                    className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 px-4 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/70"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Clear Synced Phonebook Contacts</span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-2">
                    <p className="text-xs font-medium text-rose-800 dark:text-rose-200">
                      Remove all uploaded phonebook match hashes &amp; synced phonebook entries? Your existing 1:1 chats stay intact.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmClearSynced(false)}
                        className="flex-1 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={clearingSynced}
                        onClick={async () => {
                          setClearingSynced(true);
                          try {
                            await apiFetch('/api/contacts/clear-synced', { method: 'POST' });
                            setConfirmClearSynced(false);
                            showToast('Synced phonebook contacts cleared.');
                          } catch (err) {
                            setError(
                              err instanceof Error
                                ? err.message
                                : 'Could not clear synced phonebook.'
                            );
                          } finally {
                            setClearingSynced(false);
                          }
                        }}
                        className="flex-1 min-h-[36px] rounded-lg bg-rose-600 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        {clearingSynced ? 'Clearing...' : 'Confirm Clear'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 6. PRIVACY ALERTS, PRIVACY INFO & SHORTCUTS */}
          <div className="space-y-1.5">
            <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
              Alerts, Shortcuts &amp; Privacy Info
            </p>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="mt-0.5 h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Privacy Change Security Alerts
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Record an alert when privacy settings are updated without logging private chat contents
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.privacyChangeAlerts}
                  disabled={Boolean(savingKey)}
                  onChange={(e) =>
                    void patchPrivacy(
                      { privacyChangeAlerts: e.target.checked },
                      'Privacy alert preference updated'
                    )
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <button
                type="button"
                onClick={() => onNavigateSecurity('devices')}
                className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-center gap-3">
                  <Smartphone className="h-4 w-4 text-emerald-500 shrink-0" />
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Active Logged-in Devices
                  </span>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </button>

              <button
                type="button"
                onClick={() => onNavigateSecurity('overview')}
                className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-center gap-3">
                  <Shield className="h-4 w-4 text-[#0088FF] shrink-0" />
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Passcode Lock &amp; Account Security
                  </span>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </button>

              <button
                type="button"
                onClick={onNavigateFamilyGuard}
                className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-center gap-3">
                  <FolderLock className="h-4 w-4 text-teal-500 shrink-0" />
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Family Guard Consent Permissions
                  </span>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </button>

              <button
                type="button"
                onClick={onOpenNotifications}
                className="flex w-full min-h-[50px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex items-center gap-3">
                  <AlertTriangle className="h-4 w-4 text-amber-500 shrink-0" />
                  <span className="text-sm font-medium text-slate-800 dark:text-slate-200">
                    Review Security &amp; Privacy Alerts
                  </span>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </button>

              <div className="flex items-start gap-3 px-4 py-3.5 bg-slate-50/70 dark:bg-slate-800/30">
                <Info className="mt-0.5 h-4 w-4 text-[#0088FF] shrink-0" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    About Easy Call Privacy Protection
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                    Traffic runs over encrypted HTTPS/WSS transport, calls use WebRTC DTLS-SRTP media encryption, and your visibility rules, blocked contacts, and hidden chat locks are enforced on the server before delivering data to peers.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
};
