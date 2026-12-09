import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  AtSign,
  Ban,
  Bell,
  BellOff,
  BellRing,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  Download,
  Eye,
  FolderLock,
  Globe,
  HelpCircle,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  Mail,
  MessageSquare,
  Moon,
  Music,
  Palette,
  Phone,
  PhoneCall,
  PhoneMissed,
  QrCode,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Square,
  Sun,
  Trash2,
  Type,
  UserCircle,
  Users,
  Volume2,
  Wifi,
} from 'lucide-react';
import {
  getLanguageMeta,
  SUPPORTED_LANGUAGES,
  translate,
  type TranslationKeys,
} from '../i18n/translations';
import { apiFetch, fileToCompressedDataUrl, resolveApiUrl, setAuthToken } from '../lib/api';
import { buildE164, COUNTRIES, type CountryOption } from '../data/countries';
import { loadLocalHistory } from '../lib/localHistory';
import {
  getNativeCallDisplayStatus,
  isOutdatedNativeApk,
  openNativeCallDisplayPermission,
  openNativeCallDisplayPermissions,
  type NativeCallDisplayStatus,
} from '../lib/nativeBridge';
import { playNotificationCue } from '../lib/notificationSound';
import { getActiveBuildId } from '../lib/otaUpdate';
import {
  ACCENT_COLOR_OPTIONS,
  DEFAULT_PERSONALIZATION,
  getWallpaperSurfaceProps,
  WALLPAPER_PRESET_OPTIONS,
} from '../lib/personalization';
import {
  getSelectedRingtoneId,
  ringtone,
  ROMANTIC_RINGTONES,
  setSelectedRingtoneId,
  type RomanticRingtoneId,
} from '../lib/ringtone';
import type {
  AccentColor,
  ChatGroup,
  FamilyGuardOverview,
  FontScale,
  GroupNotifyMode,
  MessagePreviewMode,
  NotificationSettings,
  NotificationSoundPreset,
  PersonalizationSettings,
  PrivacyOverview,
  PublicUser,
  SecurityOverview,
  SelfUser,
  StorageDataSettings,
  ThemeMode,
} from '../types/app';
import { Avatar } from './Avatar';
import { FamilyGuardPanel } from './FamilyGuardPanel';
import { PrivacySettingsPanel, type PrivacySubView } from './PrivacySettingsPanel';
import { SecureAccountDeletionModal } from './SecureAccountDeletionModal';
import { SecuritySettingsPanel } from './SecuritySettingsPanel';
import { StorageDataDashboard } from './StorageDataDashboard';

export type SettingsSectionTarget =
  | 'menu'
  | 'account'
  | 'accountInfo'
  | 'appearance'
  | 'language'
  | 'privacy'
  | 'blocked'
  | 'security'
  | 'notifications'
  | 'chats'
  | 'groups'
  | 'familyGuard'
  | 'storage'
  | 'help';

interface SettingsDashboardViewProps {
  selfUser: SelfUser;
  language: string;
  darkMode: boolean;
  isAdminEligible: boolean;
  unreadNotificationsCount: number;
  chatGroupsCount: number;
  chatGroups?: ChatGroup[];
  blockedIdsRef?: React.MutableRefObject<Set<string>>;
  friendsList?: PublicUser[];
  securityOverview?: SecurityOverview | null;
  familyOverview?: FamilyGuardOverview | null;
  privacyOverview?: PrivacyOverview | null;
  notificationSettings?: NotificationSettings | null;
  personalization?: PersonalizationSettings | null;
  storageSettings?: StorageDataSettings | null;
  hiddenUnlockToken?: string | null;
  initialSecuritySubView?: 'overview' | 'devices' | null;
  initialSectionTarget?: SettingsSectionTarget | null;
  initialPrivacySubView?: PrivacySubView | null;
  onClearSecurityDeepLink?: () => void;
  onClearSectionTarget?: () => void;
  onClearPrivacyDeepLink?: () => void;
  onSecurityOverviewUpdated?: (overview: SecurityOverview) => void;
  onFamilyOverviewUpdated?: (overview: FamilyGuardOverview) => void;
  onPrivacyOverviewUpdated?: (overview: PrivacyOverview) => void;
  onNotificationSettingsUpdated?: (settings: NotificationSettings) => void;
  onPersonalizationUpdated?: (settings: PersonalizationSettings) => void;
  onStorageSettingsUpdated?: (settings: StorageDataSettings) => void;
  onHiddenUnlockTokenChange?: (token: string | null) => void;
  onLockNow?: () => void;
  onToggleDarkMode: () => void;
  onUserUpdated: (user: SelfUser) => void;
  onUserBlocked?: (userId: string) => Promise<void> | void;
  onUserUnblocked?: (userId: string) => Promise<void> | void;
  onOpenChat?: (peer: PublicUser) => void;
  onOpenProfile: () => void;
  onOpenMediaGallery?: () => void;
  onOpenConversationFromMedia?: (
    conversationType: 'direct' | 'group',
    conversationId: string,
    messageId?: string
  ) => void;
  onMessagesRestored?: () => void;
  onOpenNotificationsDrawer: () => void;
  onOpenCreateGroup: () => void;
  onOpenGroupChat?: (group: ChatGroup) => void;
  onOpenGroupInfo?: (group: ChatGroup) => void;
  onGroupUpdated?: (group: ChatGroup) => void;
  onOpenAdmin: () => void;
  onLoggedOut: () => void;
  onAccountDeleted: () => void;
}

const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  messagesEnabled: true,
  messageSound: 'default',
  messageVibration: true,
  messagePreviewMode: 'full',
  groupsEnabled: true,
  groupSound: 'soft_chime',
  groupVibration: true,
  groupMentionsOnly: false,
  groupMentionAlerts: true,
  callVibration: true,
  missedCallNotifications: true,
  familySecurityAlerts: true,
  newDeviceAlerts: true,
  accountSecurityAlerts: true,
  updatedAt: 0,
};

const SOUND_PRESET_OPTIONS: Array<{ id: NotificationSoundPreset; label: string }> = [
  { id: 'default', label: 'Chime' },
  { id: 'soft_chime', label: 'Soft' },
  { id: 'crystal', label: 'Crystal' },
  { id: 'silent', label: 'Silent' },
];

const PREVIEW_MODE_OPTIONS: Array<{
  id: MessagePreviewMode;
  title: string;
  desc: string;
}> = [
  { id: 'full', title: 'Show sender & message', desc: 'Display sender name and message text in alerts' },
  { id: 'sender_only', title: 'Sender name only', desc: 'Hide message text, show who messaged you' },
  { id: 'hide_content', title: 'Hide preview content', desc: 'Show "Easy Call — New message received"' },
  { id: 'hide_completely', title: 'Private notification', desc: 'Show only "Easy Call — You have a new notification"' },
];

type SettingsSection = SettingsSectionTarget;

export const SettingsDashboardView: React.FC<SettingsDashboardViewProps> = ({
  selfUser,
  language,
  darkMode,
  isAdminEligible,
  unreadNotificationsCount,
  chatGroupsCount,
  chatGroups = [],
  blockedIdsRef,
  friendsList = [],
  securityOverview = null,
  familyOverview = null,
  privacyOverview = null,
  notificationSettings = null,
  personalization = null,
  storageSettings = null,
  hiddenUnlockToken = null,
  initialSecuritySubView = null,
  initialSectionTarget = null,
  initialPrivacySubView = null,
  onClearSecurityDeepLink,
  onClearSectionTarget,
  onClearPrivacyDeepLink,
  onSecurityOverviewUpdated,
  onFamilyOverviewUpdated,
  onPrivacyOverviewUpdated,
  onNotificationSettingsUpdated,
  onPersonalizationUpdated,
  onStorageSettingsUpdated,
  onHiddenUnlockTokenChange,
  onLockNow,
  onToggleDarkMode,
  onUserUpdated,
  onUserBlocked,
  onUserUnblocked,
  onOpenChat,
  onOpenProfile,
  onOpenMediaGallery,
  onOpenConversationFromMedia,
  onMessagesRestored,
  onOpenNotificationsDrawer,
  onOpenCreateGroup,
  onOpenGroupChat,
  onOpenGroupInfo,
  onGroupUpdated,
  onOpenAdmin,
  onLoggedOut,
  onAccountDeleted,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);

  const [section, setSection] = useState<SettingsSection>(() =>
    initialPrivacySubView
      ? 'privacy'
      : initialSecuritySubView
        ? 'security'
        : initialSectionTarget || 'menu'
  );
  const [securitySubViewTarget, setSecuritySubViewTarget] = useState<'overview' | 'devices'>(
    () => initialSecuritySubView || 'overview'
  );
  const [privacySubViewTarget, setPrivacySubViewTarget] = useState<PrivacySubView>(
    () => initialPrivacySubView || 'dashboard'
  );

  useEffect(() => {
    if (initialSecuritySubView) {
      setSection('security');
      setSecuritySubViewTarget(initialSecuritySubView);
      onClearSecurityDeepLink?.();
    }
  }, [initialSecuritySubView, onClearSecurityDeepLink]);

  useEffect(() => {
    if (initialPrivacySubView) {
      setSection('privacy');
      setPrivacySubViewTarget(initialPrivacySubView);
      onClearPrivacyDeepLink?.();
    }
  }, [initialPrivacySubView, onClearPrivacyDeepLink]);

  useEffect(() => {
    if (initialSectionTarget) {
      setSection(initialSectionTarget);
      onClearSectionTarget?.();
    }
  }, [initialSectionTarget, onClearSectionTarget]);

  const activePersonalization: PersonalizationSettings =
    personalization || DEFAULT_PERSONALIZATION;
  const [savingPersonalization, setSavingPersonalization] = useState(false);
  const wallpaperInputRef = useRef<HTMLInputElement | null>(null);

  // Account Settings state (Email verify / Phone change / Safe logout / Delete modal)
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailInput, setEmailInput] = useState(selfUser.email || '');
  const [emailStep, setEmailStep] = useState<'input' | 'code'>('input');
  const [emailCode, setEmailCode] = useState('');
  const [emailPreviewCode, setEmailPreviewCode] = useState<string | null>(null);
  const [emailBusy, setEmailBusy] = useState(false);

  const [phoneModalOpen, setPhoneModalOpen] = useState(false);
  const [countries] = useState<CountryOption[]>(() =>
    [...COUNTRIES].sort((a, b) => a.name.localeCompare(b.name))
  );
  const [phoneCountryIso, setPhoneCountryIso] = useState(selfUser.countryIso || 'US');
  const [phoneLocalNumber, setPhoneLocalNumber] = useState('');
  const [pendingNewPhoneE164, setPendingNewPhoneE164] = useState('');
  const [phoneStep, setPhoneStep] = useState<'input' | 'otp'>('input');
  const [phoneOtpCode, setPhoneOtpCode] = useState('');
  const [phonePreviewCode, setPhonePreviewCode] = useState<string | null>(null);
  const [phoneBusy, setPhoneBusy] = useState(false);

  const [confirmLogoutAccount, setConfirmLogoutAccount] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const [dataSaver, setDataSaver] = useState(selfUser.dataSaver);
  const [notifyContactJoined, setNotifyContactJoined] = useState(
    selfUser.notifyContactJoined !== false
  );
  const [notifyFriendLogin, setNotifyFriendLogin] = useState(
    selfUser.notifyFriendLogin !== false
  );
  const [localNotifSettings, setLocalNotifSettings] = useState<NotificationSettings>(
    () => notificationSettings || DEFAULT_NOTIFICATION_SETTINGS
  );
  const [savingNotif, setSavingNotif] = useState(false);
  const [confirmResetNotifs, setConfirmResetNotifs] = useState(false);

  useEffect(() => {
    if (notificationSettings) {
      setLocalNotifSettings(notificationSettings);
    }
  }, [notificationSettings]);

  const [blockedUsers, setBlockedUsers] = useState<PublicUser[]>([]);

  const [saving, setSaving] = useState(false);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [previewingId, setPreviewingId] = useState<RomanticRingtoneId | null>(null);
  const [confirmedRingtoneId, setConfirmedRingtoneId] = useState<RomanticRingtoneId>(() =>
    getSelectedRingtoneId()
  );
  const [draftRingtoneId, setDraftRingtoneId] = useState<RomanticRingtoneId>(() =>
    getSelectedRingtoneId()
  );
  const [ringtoneConfirmedNotice, setRingtoneConfirmedNotice] = useState(false);
  const [nativeDisplayStatus, setNativeDisplayStatus] = useState<NativeCallDisplayStatus>(() =>
    getNativeCallDisplayStatus()
  );
  const [openHelpFaqId, setOpenHelpFaqId] = useState<string | null>('calls');

  useEffect(() => {
    setDataSaver(selfUser.dataSaver);
    setNotifyContactJoined(selfUser.notifyContactJoined !== false);
    setNotifyFriendLogin(selfUser.notifyFriendLogin !== false);
  }, [selfUser]);

  useEffect(() => {
    if (section === 'notifications' && !notificationSettings) {
      apiFetch<{ settings: NotificationSettings }>('/api/notifications/settings')
        .then((res) => {
          if (res?.settings) {
            setLocalNotifSettings(res.settings);
            onNotificationSettingsUpdated?.(res.settings);
          }
        })
        .catch(() => {});
    }
  }, [section, notificationSettings, onNotificationSettingsUpdated]);

  const fetchBlockedUsers = async () => {
    try {
      const res = await apiFetch<{ blocked: PublicUser[] }>('/api/blocks');
      const list = Array.isArray(res.blocked) ? res.blocked : [];
      setBlockedUsers(list);
      if (blockedIdsRef) {
        blockedIdsRef.current.clear();
        for (const item of list) {
          if (item?.id) blockedIdsRef.current.add(item.id);
        }
      }
    } catch {
      // Ignore transient blocks fetch failure
    }
  };

  useEffect(() => {
    void fetchBlockedUsers();
    const refreshNativeStatus = () => setNativeDisplayStatus(getNativeCallDisplayStatus());
    refreshNativeStatus();
    window.addEventListener('easycall:resume', refreshNativeStatus);
    window.addEventListener('focus', refreshNativeStatus);
    return () => {
      ringtone.stop();
      window.removeEventListener('easycall:resume', refreshNativeStatus);
      window.removeEventListener('focus', refreshNativeStatus);
    };
  }, []);

  useEffect(() => {
    if (section === 'blocked' || section === 'privacy') {
      void fetchBlockedUsers();
    }
  }, [section]);

  const storageStats = useMemo(() => {
    const snap = loadLocalHistory(selfUser.phoneE164);
    const threads = Object.values(snap.threads || {});
    const messageCount = threads.reduce((acc, thr) => acc + (thr.messages?.length || 0), 0);
    const bytes = new Blob([JSON.stringify(snap)]).size;
    const kb = Math.max(1, Math.round(bytes / 1024));
    return {
      threadCount: threads.length,
      messageCount,
      callCount: snap.calls.length,
      friendCount: snap.friendsList.length,
      kb,
    };
  }, [selfUser.phoneE164, section]);

  const saveChanges = async (patch: Record<string, unknown>, toastLabel = 'Settings saved.') => {
    setSaving(true);
    setError(null);
    setSavedToast(null);
    try {
      const res = await apiFetch<{ user: SelfUser; token?: string }>('/api/users/me', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      if (res.token) {
        setAuthToken(res.token);
      }
      onUserUpdated(res.user);
      setSavedToast(toastLabel);
      window.setTimeout(() => setSavedToast(null), 2200);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const patchNotificationSettings = async (
    patch: Partial<NotificationSettings>,
    toastLabel = 'Notification preferences saved.'
  ) => {
    const prev = localNotifSettings;
    setLocalNotifSettings((curr) => ({ ...curr, ...patch }));
    setSavingNotif(true);
    setError(null);
    setSavedToast(null);
    try {
      const res = await apiFetch<{ ok: boolean; settings: NotificationSettings }>(
        '/api/notifications/settings',
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      if (res?.settings) {
        setLocalNotifSettings(res.settings);
        onNotificationSettingsUpdated?.(res.settings);
      }
      setSavedToast(toastLabel);
      window.setTimeout(() => setSavedToast(null), 2200);
    } catch (err) {
      setLocalNotifSettings(prev);
      setError(err instanceof Error ? err.message : 'Unable to update notification settings.');
    } finally {
      setSavingNotif(false);
    }
  };

  const resetNotificationSettings = async () => {
    setSavingNotif(true);
    setError(null);
    setSavedToast(null);
    try {
      const res = await apiFetch<{ ok: boolean; settings: NotificationSettings }>(
        '/api/notifications/settings/reset',
        { method: 'POST' }
      );
      if (res?.settings) {
        setLocalNotifSettings(res.settings);
        onNotificationSettingsUpdated?.(res.settings);
      }
      setConfirmResetNotifs(false);
      setSavedToast('Notification settings restored to defaults.');
      window.setTimeout(() => setSavedToast(null), 2400);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset notification settings.');
    } finally {
      setSavingNotif(false);
    }
  };

  const handleDeleteAccount = async () => {
    setDeleteModalOpen(true);
  };

  const patchPersonalization = async (
    patch: Partial<{
      themeMode: ThemeMode;
      accentColor: AccentColor;
      fontSize: FontScale;
      chatWallpaper: string;
      chatWallpaperType: 'preset' | 'image';
    }>,
    toastLabel = 'Appearance updated.'
  ) => {
    setSavingPersonalization(true);
    setError(null);
    try {
      const res = await apiFetch<{ ok: boolean; personalization: PersonalizationSettings }>(
        '/api/personalization',
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      if (res?.personalization) {
        onPersonalizationUpdated?.(res.personalization);
      }
      setSavedToast(toastLabel);
      window.setTimeout(() => setSavedToast(null), 2000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save appearance settings.');
    } finally {
      setSavingPersonalization(false);
    }
  };

  const handleUploadWallpaper = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSavingPersonalization(true);
    setError(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(file, 1080);
      const uploaded = await apiFetch<{ url: string }>('/api/uploads/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, purpose: 'wallpaper' }),
      });
      await patchPersonalization(
        { chatWallpaper: uploaded.url, chatWallpaperType: 'image' },
        'Custom chat wallpaper applied.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload wallpaper image.');
      setSavingPersonalization(false);
    }
  };

  const sectionTitleMap: Record<SettingsSection, string> = {
    menu: t('navSettings'),
    account: t('accountSettings'),
    accountInfo: t('accountInfo'),
    appearance: t('appearance'),
    language: t('language'),
    privacy: t('privacySettings'),
    blocked: t('blockedUsers'),
    security: t('privacySecurity'),
    notifications: t('notifications'),
    chats: 'Chats & Media',
    groups: t('groupsTitle'),
    familyGuard: t('familyGuard'),
    storage: 'Storage Management',
    help: 'Help and Support',
  };

  const joinedLabel = selfUser.createdAt
    ? new Date(selfUser.createdAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Active account';

  const phoneVerifiedLabel = selfUser.phoneVerifiedAt
    ? new Date(selfUser.phoneVerifiedAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : joinedLabel;

  const wallpaperSurface = getWallpaperSurfaceProps(activePersonalization, resolveApiUrl);

  if (section !== 'menu') {
    return (
      <div className="bg-white dark:bg-slate-900 min-h-[calc(100vh-120px)] pb-10 animate-view-enter">
        {/* Sub-view Sticky Back Header */}
        <div className="sticky top-14 z-20 flex h-12 items-center gap-2 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3">
          <button
            type="button"
            onClick={() => {
              ringtone.stop();
              setPreviewingId(null);
              setSection(section === 'blocked' ? 'privacy' : 'menu');
            }}
            aria-label="Back to settings"
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h2 className="text-[16px] font-semibold text-slate-900 dark:text-white">
            {sectionTitleMap[section]}
          </h2>
        </div>

        <SecureAccountDeletionModal
          open={deleteModalOpen}
          selfUser={selfUser}
          securityOverview={securityOverview}
          language={language}
          onClose={() => setDeleteModalOpen(false)}
          onDeleted={onAccountDeleted}
        />

        {error && (
          <div className="mx-4 mt-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 px-4 py-2.5 text-sm text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}
        {savedToast && (
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
            <Check className="h-4 w-4 shrink-0" />
            <span>{savedToast}</span>
          </div>
        )}

        {/* PRIVACY & BLOCKED CONTACTS SECTION */}
        {(section === 'privacy' || section === 'blocked') && (
          <PrivacySettingsPanel
            selfUser={selfUser}
            language={language}
            initialSubView={section === 'blocked' ? 'blocked' : privacySubViewTarget}
            privacyOverview={privacyOverview}
            securityOverview={securityOverview}
            friendsList={friendsList}
            blockedUsers={blockedUsers}
            hiddenUnlockToken={hiddenUnlockToken}
            onHiddenUnlockTokenChange={(tok) => onHiddenUnlockTokenChange?.(tok)}
            onPrivacyOverviewUpdated={(ov) => onPrivacyOverviewUpdated?.(ov)}
            onSaveUserSettings={saveChanges}
            onRefreshBlockedUsers={fetchBlockedUsers}
            onUserBlocked={async (uid) => {
              blockedIdsRef?.current.add(uid);
              await onUserBlocked?.(uid);
            }}
            onUserUnblocked={async (uid) => {
              blockedIdsRef?.current.delete(uid);
              await onUserUnblocked?.(uid);
            }}
            onOpenChat={(peer) => onOpenChat?.(peer)}
            onNavigateSecurity={(target) => {
              setSecuritySubViewTarget(target);
              setSection('security');
            }}
            onNavigateFamilyGuard={() => setSection('familyGuard')}
            onOpenNotifications={onOpenNotificationsDrawer}
          />
        )}

        {/* SECURITY SECTION */}
        {section === 'security' && (
          <SecuritySettingsPanel
            selfUser={selfUser}
            language={language}
            initialSubView={securitySubViewTarget}
            securityOverview={securityOverview}
            savingRecoveryPin={saving}
            onOverviewUpdated={(ov) => onSecurityOverviewUpdated?.(ov)}
            onSaveRecoveryPin={async (pin) => {
              await saveChanges({ recoveryPin: pin }, 'Recovery PIN saved.');
            }}
            onLockNow={() => onLockNow?.()}
            onLoggedOut={onLoggedOut}
            onDeleteAccount={handleDeleteAccount}
          />
        )}

        {/* NOTIFICATIONS SECTION */}
        {section === 'notifications' && (
          <div className="p-4 space-y-4">
            {/* Outdated APK Notice when old Android binary lacks Appear on Top & Full-Screen bridge */}
            {isOutdatedNativeApk() && (
              <div className="rounded-2xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-4 space-y-1.5">
                <p className="text-sm font-semibold text-rose-900 dark:text-rose-100">
                  Update Android APK for Pop-Up Incoming Calls
                </p>
                <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                  This installed APK version does not include the new Appear-on-Top Overlay and Full-Screen Lock-Screen bridge. Install the updated <code className="font-mono">EASY_CALL_ANDROID.apk</code> so calls display over other apps and locked screens.
                </p>
              </div>
            )}

            {/* Native Android Call Display Permission Alert */}
            {nativeDisplayStatus.supported &&
              (!nativeDisplayStatus.canDrawOverlays ||
                !nativeDisplayStatus.canUseFullScreenIntent ||
                !nativeDisplayStatus.ignoringBatteryOptimizations ||
                !nativeDisplayStatus.notificationsEnabled) && (
                <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-2.5">
                  <div className="flex items-start gap-3">
                    <PhoneCall className="mt-0.5 h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Enable Direct Incoming Call Pop-Up
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                        Allow Notifications, Appear on Top, Full-Screen Calls, and Unrestricted Battery so incoming calls display immediately over other apps and on locked screens.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => openNativeCallDisplayPermissions()}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                    >
                      Allow Call Pop-Up Permissions
                    </button>
                    <button
                      type="button"
                      onClick={() => openNativeCallDisplayPermission('autostart')}
                      className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-amber-800 dark:text-amber-200 hover:bg-amber-100/60"
                    >
                      Background Autostart
                    </button>
                  </div>
                </div>
              )}

            {/* Activity Notification Inbox Shortcut */}
            <button
              type="button"
              onClick={onOpenNotificationsDrawer}
              className="flex w-full min-h-[54px] items-center justify-between rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
            >
              <div className="flex items-center gap-3">
                <BellRing className="h-5 w-5 text-[#0088FF] shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Notification Center
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    View contact joins, friend alerts, and requests
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {unreadNotificationsCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </div>
            </button>

            {/* Existing Live Friend/Contact Notification Toggles */}
            <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Notify when contacts join Easy Call
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Alert when someone from your synced contacts registers
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={notifyContactJoined}
                  disabled={saving}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setNotifyContactJoined(next);
                    void saveChanges({ notifyContactJoined: next });
                  }}
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Notify when friends log in
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Receive an alert when a friend logs back into Easy Call
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={notifyFriendLogin}
                  disabled={saving}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setNotifyFriendLogin(next);
                    void saveChanges({ notifyFriendLogin: next });
                  }}
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>
            </div>

            {/* Sound & Vibration — 5 Romantic Ringtones */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-start gap-3">
                  <Music className="mt-0.5 h-5 w-5 text-[#0088FF] shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Sound &amp; Call Ringtone
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Listen, choose a ringtone, and confirm for incoming calls.
                    </p>
                  </div>
                </div>
                {ringtoneConfirmedNotice && (
                  <span className="inline-flex items-center gap-1 rounded-lg bg-[#22C55E] px-2.5 py-1 text-xs font-semibold text-white">
                    <Check className="h-3.5 w-3.5" />
                    Confirmed
                  </span>
                )}
              </div>

              <div className="space-y-2">
                {ROMANTIC_RINGTONES.map((item) => {
                  const isPlaying = previewingId === item.id;
                  const isDraftSelected = draftRingtoneId === item.id;
                  const isActive = confirmedRingtoneId === item.id;
                  return (
                    <div
                      key={item.id}
                      onClick={() => setDraftRingtoneId(item.id)}
                      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 cursor-pointer transition-colors ${
                        isDraftSelected
                          ? 'border-[#0088FF] bg-white dark:bg-slate-900 shadow-xs'
                          : 'border-slate-200 dark:border-slate-700 bg-white/75 dark:bg-slate-900/60 hover:bg-white dark:hover:bg-slate-900'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                            isDraftSelected
                              ? 'border-[#0088FF] bg-[#0088FF] text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {isDraftSelected && <Check className="h-3 w-3" />}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {item.title}
                            </p>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              {item.durationLabel}
                            </span>
                            {isActive && (
                              <span className="text-[11px] font-semibold text-[#0088FF]">
                                · Active
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400">
                            {item.subtitle}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setDraftRingtoneId(item.id);
                          if (isPlaying) {
                            ringtone.stop();
                            setPreviewingId(null);
                          } else {
                            ringtone.preview(item.id);
                            setPreviewingId(item.id);
                          }
                        }}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold transition-colors shrink-0 ${
                          isPlaying
                            ? 'bg-rose-600 text-white hover:bg-rose-700'
                            : 'bg-slate-900 dark:bg-slate-700 text-white hover:bg-slate-800'
                        }`}
                      >
                        {isPlaying ? (
                          <>
                            <Square className="h-3 w-3 fill-current" />
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3.5 w-3.5" />
                            <span>Listen</span>
                          </>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Selected:{' '}
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {ROMANTIC_RINGTONES.find((r) => r.id === draftRingtoneId)?.title}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRingtoneId(draftRingtoneId);
                    setConfirmedRingtoneId(draftRingtoneId);
                    ringtone.stop();
                    setPreviewingId(null);
                    setRingtoneConfirmedNotice(true);
                    window.setTimeout(() => setRingtoneConfirmedNotice(false), 3000);
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0088FF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0075DB]"
                >
                  <Check className="h-4 w-4" />
                  <span>
                    {confirmedRingtoneId === draftRingtoneId
                      ? 'Confirmed'
                      : 'Confirm Selected Ringtone'}
                  </span>
                </button>
              </div>
            </div>

            {/* Smart Message & Preview Notification Controls */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
              <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/40 flex items-center gap-2.5">
                <MessageSquare className="h-4 w-4 text-[#0088FF] shrink-0" />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Direct Messages &amp; Voice Notes
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Control message alerts, sound cues, vibration, and preview privacy
                  </p>
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Message &amp; voice alerts
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Receive alerts for incoming 1-to-1 chats and voice notes
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.messagesEnabled}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ messagesEnabled: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <div className="px-4 py-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Message alert tone
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Tap a preset to select and preview
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      playNotificationCue(
                        localNotifSettings.messageSound,
                        localNotifSettings.messageVibration,
                        true
                      )
                    }
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    Test
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {SOUND_PRESET_OPTIONS.map((opt) => {
                    const selected = localNotifSettings.messageSound === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={savingNotif}
                        onClick={() => {
                          playNotificationCue(opt.id, localNotifSettings.messageVibration, true);
                          void patchNotificationSettings({ messageSound: opt.id });
                        }}
                        className={`min-h-[36px] rounded-xl border px-2 text-xs font-semibold transition-colors ${
                          selected
                            ? 'border-[#0088FF] bg-sky-50 dark:bg-sky-950/40 text-[#0088FF]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Message vibration
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Vibrate when a direct message arrives
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.messageVibration}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ messageVibration: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <div className="px-4 py-3.5 space-y-2">
                <div className="flex items-center gap-2">
                  <Eye className="h-4 w-4 text-[#0088FF] shrink-0" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Notification Preview Privacy
                  </p>
                </div>
                <div className="space-y-1.5">
                  {PREVIEW_MODE_OPTIONS.map((opt) => {
                    const selected = localNotifSettings.messagePreviewMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={savingNotif}
                        onClick={() =>
                          void patchNotificationSettings(
                            { messagePreviewMode: opt.id },
                            'Preview privacy updated.'
                          )
                        }
                        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-start transition-colors ${
                          selected
                            ? 'border-[#0088FF] bg-sky-50/70 dark:bg-sky-950/30'
                            : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">
                            {opt.title}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {opt.desc}
                          </p>
                        </div>
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                            selected
                              ? 'border-[#0088FF] bg-[#0088FF] text-white'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {selected && <Check className="h-2.5 w-2.5" />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Groups & Mentions Notification Controls */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
              <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/40 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Users className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Groups &amp; Mentions
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Manage group sounds, @mentions-only filter, and per-group mutes
                    </p>
                  </div>
                </div>
                {chatGroups.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSection('groups')}
                    className="text-xs font-semibold text-[#0088FF] hover:underline shrink-0"
                  >
                    Per-Group ({chatGroups.length})
                  </button>
                )}
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Group notifications
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Receive alerts for group chats, announcements, and invitations
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.groupsEnabled}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ groupsEnabled: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <div className="px-4 py-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Group alert tone
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Distinct chime for active group messages
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      playNotificationCue(
                        localNotifSettings.groupSound,
                        localNotifSettings.groupVibration,
                        true
                      )
                    }
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700"
                  >
                    <Volume2 className="h-3.5 w-3.5" />
                    Test
                  </button>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {SOUND_PRESET_OPTIONS.map((opt) => {
                    const selected = localNotifSettings.groupSound === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={savingNotif}
                        onClick={() => {
                          playNotificationCue(opt.id, localNotifSettings.groupVibration, true);
                          void patchNotificationSettings({ groupSound: opt.id });
                        }}
                        className={`min-h-[36px] rounded-xl border px-2 text-xs font-semibold transition-colors ${
                          selected
                            ? 'border-[#0088FF] bg-sky-50 dark:bg-sky-950/40 text-[#0088FF]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Group vibration
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Vibrate on incoming group alerts
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.groupVibration}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ groupVibration: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-2.5">
                  <AtSign className="mt-0.5 h-4 w-4 text-[#0088FF] shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Only notify on @mentions &amp; replies
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Silence general group chatter unless someone @mentions or replies to you
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.groupMentionsOnly}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ groupMentionsOnly: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Highlight @mention badges
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Prioritize direct @mentions in Notification Center &amp; banners
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.groupMentionAlerts}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ groupMentionAlerts: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>
            </div>

            {/* Calls, Security & Family Guard Alerts */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
              <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/40 flex items-center gap-2.5">
                <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Calls, Security &amp; Family Alerts
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Missed calls, call vibration, device logins, and Family Guard notifications
                  </p>
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-2.5">
                  <PhoneMissed className="mt-0.5 h-4 w-4 text-rose-500 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Missed call notifications
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Record missed voice &amp; video calls in Notification Center
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.missedCallNotifications}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ missedCallNotifications: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Call vibration
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Vibrate alongside ringtone on incoming calls
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.callVibration}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ callVibration: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    New device login alerts
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Notify when your account signs in on a new device (synced with Security)
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.newDeviceAlerts}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ newDeviceAlerts: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    Account &amp; passcode security alerts
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Alert on passcode changes, session revocations, and recovery updates
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.accountSecurityAlerts}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ accountSecurityAlerts: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                <div className="flex items-start gap-2.5">
                  <Shield className="mt-0.5 h-4 w-4 text-teal-600 dark:text-teal-400 shrink-0" />
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Family Guard alerts
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Notify about family invitations, shared safety alerts, and consent updates
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={localNotifSettings.familySecurityAlerts}
                  disabled={savingNotif}
                  onChange={(e) =>
                    void patchNotificationSettings({ familySecurityAlerts: e.target.checked })
                  }
                  className="h-5 w-5 shrink-0 accent-[#0088FF]"
                />
              </label>
            </div>

            {/* Reset Notification Preferences */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              {!confirmResetNotifs ? (
                <button
                  type="button"
                  disabled={savingNotif}
                  onClick={() => setConfirmResetNotifs(true)}
                  className="flex w-full min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  Restore Default Notification Settings
                </button>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Reset all notification toggles, sounds, and previews to defaults?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={savingNotif}
                      onClick={() => void resetNotificationSettings()}
                      className="min-h-[36px] rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmResetNotifs(false)}
                      className="min-h-[36px] rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* CHATS & MEDIA SECTION */}
        {section === 'chats' && (
          <div className="p-4 space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
              <div>
                <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  <Globe className="h-4 w-4 text-[#0088FF]" />
                  <span>{t('language')}</span>
                </label>
                <select
                  value={language}
                  onChange={(e) => void saveChanges({ language: e.target.value })}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm font-medium text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.nativeName} ({l.englishName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-2">
                  {t('appearance')}
                </p>
                <button
                  type="button"
                  onClick={onToggleDarkMode}
                  className="flex w-full min-h-[46px] items-center justify-between rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 text-sm font-medium text-slate-900 dark:text-white"
                >
                  <span className="flex items-center gap-2">
                    {darkMode ? (
                      <Moon className="h-4 w-4 text-[#0088FF]" />
                    ) : (
                      <Sun className="h-4 w-4 text-amber-500" />
                    )}
                    <span>{darkMode ? t('darkMode') : t('lightMode')}</span>
                  </span>
                  <span className="text-xs font-semibold text-[#0088FF]">Switch</span>
                </button>
              </div>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
              <div className="flex items-start gap-3">
                <Wifi className="mt-0.5 h-5 w-5 text-[#0088FF] shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Media Settings · {t('dataSaver')}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{t('dataSaverDesc')}</p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={dataSaver}
                disabled={saving}
                onChange={(e) => {
                  const next = e.target.checked;
                  setDataSaver(next);
                  void saveChanges({ dataSaver: next });
                }}
                className="h-5 w-5 accent-[#0088FF] shrink-0"
              />
            </label>

            <button
              type="button"
              onClick={() => setSection('appearance')}
              className="flex w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3.5 items-center justify-between gap-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
            >
              <div className="flex items-center gap-3">
                <ImageIcon className="h-5 w-5 ec-accent-text shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t('chatWallpaper')} &amp; {t('appearance')}
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {activePersonalization.chatWallpaperType === 'image'
                      ? 'Custom photo wallpaper'
                      : WALLPAPER_PRESET_OPTIONS.find(
                          (w) => w.id === activePersonalization.chatWallpaper
                        )
                        ? t(
                            WALLPAPER_PRESET_OPTIONS.find(
                              (w) => w.id === activePersonalization.chatWallpaper
                            )!.labelKey
                          )
                        : 'Classic'}{' '}
                    · {t('fontSize')}: {activePersonalization.fontSize}
                  </p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>
          </div>
        )}

        {/* ACCOUNT SETTINGS SECTION */}
        {section === 'account' && (
          <div className="p-4 space-y-4">
            {/* Registered Phone + Change Number */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <Phone className="mt-0.5 h-5 w-5 ec-accent-text shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('registeredPhone')}
                    </p>
                    <p className="font-mono text-sm font-bold text-slate-800 dark:text-slate-200 mt-0.5">
                      {selfUser.phoneE164}
                    </p>
                    <p className="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-0.5">
                      {t('verifiedBadge')} · {phoneVerifiedLabel}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPhoneModalOpen((v) => !v);
                    setPhoneStep('input');
                    setPhoneOtpCode('');
                    setPhonePreviewCode(null);
                    setError(null);
                  }}
                  className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold ec-accent-text hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {phoneModalOpen ? t('cancel') : t('changePhoneNumber')}
                </button>
              </div>

              {phoneModalOpen && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-3">
                  {phoneStep === 'input' ? (
                    <>
                      <p className="text-xs font-medium text-slate-600 dark:text-slate-300">
                        Verify a new international phone number with a 6-digit SMS code to transfer your Easy Call account safely.
                      </p>
                      <div className="flex gap-2">
                        <select
                          value={phoneCountryIso}
                          onChange={(e) => setPhoneCountryIso(e.target.value)}
                          className="w-36 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-900 dark:text-white"
                        >
                          {countries.map((c) => (
                            <option key={c.iso} value={c.iso}>
                              {c.flag} {c.iso} ({c.code})
                            </option>
                          ))}
                        </select>
                        <input
                          type="tel"
                          value={phoneLocalNumber}
                          onChange={(e) =>
                            setPhoneLocalNumber(e.target.value.replace(/[^0-9]/g, '').slice(0, 15))
                          }
                          placeholder={t('phoneNumberPlaceholder')}
                          className="flex-1 min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-white"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={phoneBusy || phoneLocalNumber.length < 5}
                        onClick={async () => {
                          const country =
                            countries.find((c) => c.iso === phoneCountryIso) || countries[0];
                          const dial = country ? country.code : '+1';
                          const e164 = buildE164(dial, phoneLocalNumber);
                          if (!e164) {
                            setError('Please enter a valid mobile phone number.');
                            return;
                          }
                          setPhoneBusy(true);
                          setError(null);
                          try {
                            const res = await apiFetch<{
                              ok: boolean;
                              newPhoneE164: string;
                              previewCode?: string;
                            }>('/api/account/phone/request-otp', {
                              method: 'POST',
                              body: JSON.stringify({ newPhoneE164: e164 }),
                            });
                            setPendingNewPhoneE164(res.newPhoneE164);
                            setPhonePreviewCode(res.previewCode || null);
                            setPhoneStep('otp');
                          } catch (err) {
                            setError(
                              err instanceof Error ? err.message : 'Unable to send SMS OTP.'
                            );
                          } finally {
                            setPhoneBusy(false);
                          }
                        }}
                        className="w-full min-h-[42px] rounded-xl ec-accent-btn text-xs font-semibold disabled:opacity-50"
                      >
                        {phoneBusy ? '...' : t('sendOtp')}
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        {t('otpSentTo')} <strong className="font-mono">{pendingNewPhoneE164}</strong>
                      </p>
                      {phonePreviewCode && (
                        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                          {t('previewOtpNotice')}{' '}
                          <strong className="font-mono text-sm">{phonePreviewCode}</strong>
                        </div>
                      )}
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={phoneOtpCode}
                        onChange={(e) =>
                          setPhoneOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        placeholder="6-digit OTP code"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-white"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setPhoneStep('input')}
                          className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                        >
                          {t('back')}
                        </button>
                        <button
                          type="button"
                          disabled={phoneBusy || phoneOtpCode.length !== 6}
                          onClick={async () => {
                            const country =
                              countries.find((c) => c.iso === phoneCountryIso) || countries[0];
                            setPhoneBusy(true);
                            setError(null);
                            try {
                              const res = await apiFetch<{
                                ok: boolean;
                                user: SelfUser;
                                token?: string;
                              }>('/api/account/phone/confirm', {
                                method: 'POST',
                                body: JSON.stringify({
                                  newPhoneE164: pendingNewPhoneE164,
                                  code: phoneOtpCode,
                                  countryIso: phoneCountryIso,
                                  countryCode: country ? country.code : '+1',
                                }),
                              });
                              if (res.token) setAuthToken(res.token);
                              onUserUpdated(res.user);
                              setPhoneModalOpen(false);
                              setPhoneLocalNumber('');
                              setPhoneOtpCode('');
                              setSavedToast('Phone number updated.');
                              window.setTimeout(() => setSavedToast(null), 2400);
                            } catch (err) {
                              setError(
                                err instanceof Error ? err.message : 'Unable to confirm phone change.'
                              );
                            } finally {
                              setPhoneBusy(false);
                            }
                          }}
                          className="flex-1 min-h-[40px] rounded-xl ec-accent-btn text-xs font-semibold disabled:opacity-50"
                        >
                          {phoneBusy ? '...' : t('verifyOtp')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Email Verification & Management */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <Mail className="mt-0.5 h-5 w-5 ec-accent-text shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('emailAddress')}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 truncate mt-0.5">
                      {selfUser.email || t('emailNotAdded')}
                    </p>
                    {selfUser.email && selfUser.emailVerified && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">
                        <Check className="h-3 w-3" />
                        {t('verifiedBadge')}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEmailModalOpen((v) => !v);
                      setEmailStep('input');
                      setEmailInput(selfUser.email || '');
                      setEmailCode('');
                      setEmailPreviewCode(null);
                      setError(null);
                    }}
                    className="min-h-[36px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold ec-accent-text hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {emailModalOpen
                      ? t('cancel')
                      : selfUser.email
                        ? t('changeEmail')
                        : t('addEmail')}
                  </button>
                  {selfUser.email && !emailModalOpen && (
                    <button
                      type="button"
                      disabled={emailBusy}
                      onClick={async () => {
                        setEmailBusy(true);
                        setError(null);
                        try {
                          const res = await apiFetch<{ ok: boolean; user: SelfUser }>(
                            '/api/account/email',
                            { method: 'DELETE' }
                          );
                          onUserUpdated(res.user);
                          setSavedToast('Email removed.');
                          window.setTimeout(() => setSavedToast(null), 2000);
                        } catch (err) {
                          setError(err instanceof Error ? err.message : 'Unable to remove email.');
                        } finally {
                          setEmailBusy(false);
                        }
                      }}
                      className="min-h-[36px] rounded-xl border border-rose-200 dark:border-rose-900 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    >
                      {t('removeEmail')}
                    </button>
                  )}
                </div>
              </div>

              {emailModalOpen && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-3">
                  {emailStep === 'input' ? (
                    <>
                      <input
                        type="email"
                        value={emailInput}
                        onChange={(e) => setEmailInput(e.target.value)}
                        placeholder="name@example.com"
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-white"
                      />
                      <button
                        type="button"
                        disabled={emailBusy || !emailInput.includes('@')}
                        onClick={async () => {
                          setEmailBusy(true);
                          setError(null);
                          try {
                            const res = await apiFetch<{
                              ok: boolean;
                              email: string;
                              previewCode?: string;
                            }>('/api/account/email/request-code', {
                              method: 'POST',
                              body: JSON.stringify({ email: emailInput.trim() }),
                            });
                            setEmailInput(res.email);
                            setEmailPreviewCode(res.previewCode || null);
                            setEmailStep('code');
                          } catch (err) {
                            setError(
                              err instanceof Error ? err.message : 'Unable to request email code.'
                            );
                          } finally {
                            setEmailBusy(false);
                          }
                        }}
                        className="w-full min-h-[40px] rounded-xl ec-accent-btn text-xs font-semibold disabled:opacity-50"
                      >
                        {emailBusy ? '...' : t('sendOtp')}
                      </button>
                    </>
                  ) : (
                    <>
                      <p className="text-xs text-slate-700 dark:text-slate-200">
                        Verification code for <strong className="font-mono">{emailInput}</strong>
                      </p>
                      {emailPreviewCode && (
                        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                          Preview verification code:{' '}
                          <strong className="font-mono text-sm">{emailPreviewCode}</strong>
                        </div>
                      )}
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={emailCode}
                        onChange={(e) =>
                          setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                        }
                        placeholder="Enter 6-digit code"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-white"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setEmailStep('input')}
                          className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                        >
                          {t('back')}
                        </button>
                        <button
                          type="button"
                          disabled={emailBusy || emailCode.length !== 6}
                          onClick={async () => {
                            setEmailBusy(true);
                            setError(null);
                            try {
                              const res = await apiFetch<{ ok: boolean; user: SelfUser }>(
                                '/api/account/email/verify',
                                {
                                  method: 'POST',
                                  body: JSON.stringify({ email: emailInput.trim(), code: emailCode }),
                                }
                              );
                              onUserUpdated(res.user);
                              setEmailModalOpen(false);
                              setEmailCode('');
                              setSavedToast('Email address verified.');
                              window.setTimeout(() => setSavedToast(null), 2400);
                            } catch (err) {
                              setError(
                                err instanceof Error ? err.message : 'Unable to verify email code.'
                              );
                            } finally {
                              setEmailBusy(false);
                            }
                          }}
                          className="flex-1 min-h-[40px] rounded-xl ec-accent-btn text-xs font-semibold disabled:opacity-50"
                        >
                          {emailBusy ? '...' : t('verifyEmail')}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Direct Account Shortcuts */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              <button
                type="button"
                onClick={onOpenProfile}
                className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-center gap-3">
                  <AtSign className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('profileTitle')} &amp; @{t('usernameLabel')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {selfUser.username ? `@${selfUser.username}` : 'Set a unique handle'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setSecuritySubViewTarget('overview');
                  setSection('security');
                }}
                className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-center gap-3">
                  <KeyRound className="h-4.5 w-4.5 text-emerald-500 shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('securityPasscodePin')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Passcode {securityOverview?.passcodeEnabled ? 'On' : 'Off'} · Recovery PIN{' '}
                      {selfUser.hasRecoveryPin ? 'On' : 'Off'}
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setSecuritySubViewTarget('devices');
                  setSection('security');
                }}
                className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-center gap-3">
                  <Smartphone className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('activeDevices')}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {securityOverview?.activeDeviceCount || 1} active device(s)
                    </p>
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setSection('privacy')}
                className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-center gap-3">
                  <Eye className="h-4.5 w-4.5 text-indigo-500 shrink-0" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t('privacySettings')}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => setSection('familyGuard')}
                className="flex w-full min-h-[52px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
              >
                <div className="flex items-center gap-3">
                  <FolderLock className="h-4.5 w-4.5 text-teal-500 shrink-0" />
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t('familyGuard')}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
              </button>
            </div>

            {/* Safe Logout & Secure Account Deletion */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              {!confirmLogoutAccount ? (
                <button
                  type="button"
                  onClick={() => setConfirmLogoutAccount(true)}
                  className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <LogOut className="h-4 w-4" />
                  <span>{t('logout')}</span>
                </button>
              ) : (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-2">
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    {t('logoutConfirmTitle')}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {t('logoutConfirmBody')}
                  </p>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setConfirmLogoutAccount(false)}
                      className="flex-1 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
                        onLoggedOut();
                      }}
                      className="flex-1 min-h-[38px] rounded-lg bg-slate-900 dark:bg-slate-700 text-xs font-semibold text-white"
                    >
                      {t('confirmLogout')}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="button"
                onClick={() => setDeleteModalOpen(true)}
                className="flex w-full min-h-[46px] items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100 dark:hover:bg-rose-950/50"
              >
                <Trash2 className="h-4 w-4" />
                <span>{t('deleteAccount')}</span>
              </button>
            </div>
          </div>
        )}

        {/* ACCOUNT INFORMATION SECTION */}
        {section === 'accountInfo' && (
          <div className="p-4 space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <Phone className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('registeredPhone')}
                    </p>
                    <p className="text-sm font-bold text-slate-900 dark:text-white font-mono">
                      {selfUser.phoneE164}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <Check className="h-3 w-3" />
                  {t('verifiedBadge')}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-3 min-w-0">
                  <Mail className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('emailAddress')}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {selfUser.email || t('emailNotAdded')}
                    </p>
                  </div>
                </div>
                {selfUser.email && selfUser.emailVerified && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                    <Check className="h-3 w-3" />
                    {t('verifiedBadge')}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <AtSign className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('usernameLabel')}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white font-mono">
                      {selfUser.username ? `@${selfUser.username}` : 'Not set'}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <QrCode className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('easyIdLabel')}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white font-mono">
                      {selfUser.qrToken}
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex items-center gap-3">
                  <Calendar className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                  <div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {t('memberSince')}
                    </p>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white tabular-nums">
                      {joinedLabel}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 dark:bg-sky-950/60 px-2.5 py-0.5 text-[11px] font-semibold ec-accent-text">
                  <ShieldCheck className="h-3 w-3" />
                  {t('accountStatusActive')}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSection('account')}
              className="w-full min-h-[44px] rounded-xl ec-accent-btn text-sm font-semibold"
            >
              {t('accountSettings')}
            </button>
          </div>
        )}

        {/* APPEARANCE & THEME SECTION */}
        {section === 'appearance' && (
          <div className="p-4 space-y-5">
            {/* Theme Mode */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center gap-2">
                {darkMode ? (
                  <Moon className="h-4.5 w-4.5 ec-accent-text" />
                ) : (
                  <Sun className="h-4.5 w-4.5 text-amber-500" />
                )}
                <p className="text-sm font-bold text-slate-900 dark:text-white">{t('themeMode')}</p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['system', t('systemTheme')],
                    ['light', t('lightMode')],
                    ['dark', t('darkMode')],
                  ] as Array<[ThemeMode, string]>
                ).map(([mode, label]) => {
                  const selected = activePersonalization.themeMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      disabled={savingPersonalization}
                      onClick={() => void patchPersonalization({ themeMode: mode })}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                        selected
                          ? 'ec-accent-soft ec-accent-text'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Accent Color */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Palette className="h-4.5 w-4.5 ec-accent-text" />
                <p className="text-sm font-bold text-slate-900 dark:text-white">{t('accentColor')}</p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {ACCENT_COLOR_OPTIONS.map((opt) => {
                  const selected = activePersonalization.accentColor === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={savingPersonalization}
                      onClick={() => void patchPersonalization({ accentColor: opt.id })}
                      className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                        selected
                          ? 'ec-accent-soft text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span
                        className="h-4 w-4 rounded-full shrink-0 border border-white/60 shadow-xs"
                        style={{ backgroundColor: opt.swatch }}
                      />
                      <span className="truncate">{t(opt.labelKey)}</span>
                      {selected && <Check className="h-3.5 w-3.5 ms-auto ec-accent-text shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Font Size */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <Type className="h-4.5 w-4.5 ec-accent-text" />
                <p className="text-sm font-bold text-slate-900 dark:text-white">{t('fontSize')}</p>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['small', t('fontSmall')],
                    ['medium', t('fontMedium')],
                    ['large', t('fontLarge')],
                  ] as Array<[FontScale, string]>
                ).map(([sz, label]) => {
                  const selected = activePersonalization.fontSize === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      disabled={savingPersonalization}
                      onClick={() => void patchPersonalization({ fontSize: sz })}
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors ${
                        selected
                          ? 'ec-accent-soft ec-accent-text'
                          : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Chat Wallpaper + Preview */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ImageIcon className="h-4.5 w-4.5 ec-accent-text" />
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    {t('chatWallpaper')}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingPersonalization}
                  onClick={() => wallpaperInputRef.current?.click()}
                  className="min-h-[34px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold ec-accent-text hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  {t('uploadCustomWallpaper')}
                </button>
                <input
                  ref={wallpaperInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/*"
                  onChange={(e) => void handleUploadWallpaper(e)}
                  className="hidden"
                />
              </div>

              {/* Mini Conversation Wallpaper Preview */}
              <div
                style={wallpaperSurface.style}
                className={`rounded-2xl border border-slate-200 dark:border-slate-700 p-3.5 space-y-2 ${wallpaperSurface.className}`}
              >
                <div className="flex justify-start">
                  <div className="max-w-[75%] rounded-2xl rounded-bl-sm bg-white/95 dark:bg-slate-800/95 px-3 py-2 text-xs text-slate-800 dark:text-slate-100 shadow-xs">
                    Hey! Ready for our call?
                  </div>
                </div>
                <div className="flex justify-end">
                  <div className="max-w-[75%] rounded-2xl rounded-br-sm ec-accent-btn px-3 py-2 text-xs shadow-xs">
                    Yes, calling now!
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {WALLPAPER_PRESET_OPTIONS.map((preset) => {
                  const selected =
                    activePersonalization.chatWallpaperType === 'preset' &&
                    activePersonalization.chatWallpaper === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={savingPersonalization}
                      onClick={() =>
                        void patchPersonalization({
                          chatWallpaper: preset.id,
                          chatWallpaperType: 'preset',
                        })
                      }
                      className={`rounded-xl border p-1.5 text-center transition-colors ${
                        selected
                          ? 'border-[#0284c7] ring-2 ring-sky-500/20'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <div
                        className="h-10 w-full rounded-lg border border-black/5"
                        style={{ background: preset.previewBg }}
                      />
                      <span className="mt-1 block text-[11px] font-semibold text-slate-700 dark:text-slate-300 truncate">
                        {t(preset.labelKey)}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* LANGUAGE SETTINGS SECTION */}
        {section === 'language' && (
          <div className="p-4 space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <Globe className="h-5 w-5 ec-accent-text shrink-0" />
                <div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">{t('language')}</p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {t('languageSubtitle')}
                  </p>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                {SUPPORTED_LANGUAGES.map((lang) => {
                  const selected = getLanguageMeta(language).code === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      disabled={saving}
                      onClick={() => void saveChanges({ language: lang.code }, `${lang.nativeName} selected.`)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-4 py-3 text-start transition-colors ${
                        selected
                          ? 'ec-accent-soft'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <div>
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          {lang.nativeName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {lang.englishName} · {lang.dir.toUpperCase()}
                        </p>
                      </div>
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                          selected
                            ? 'ec-accent-btn border-transparent'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {selected && <Check className="h-3 w-3" />}
                      </span>
                    </button>
                  );
                })}
              </div>

              <p className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                {t('languageSavedNote')}
              </p>
            </div>
          </div>
        )}

        {/* GROUPS SECTION */}
        {section === 'groups' && (
          <div className="p-4 space-y-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]">
                    <Users className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      Your Joined Groups
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {chatGroupsCount} {chatGroupsCount === 1 ? 'group' : 'groups'} active on this account
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onOpenCreateGroup}
                  className="min-h-[40px] rounded-xl bg-[#0088FF] px-3.5 text-xs font-semibold text-white hover:bg-[#0075DB]"
                >
                  New Group
                </button>
              </div>
            </div>

            {chatGroups.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-8 text-center">
                <Users className="mx-auto h-7 w-7 text-slate-300 dark:text-slate-600" />
                <p className="mt-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
                  No joined groups yet
                </p>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Create a group or join one via invite link to manage group alerts here.
                </p>
              </div>
            ) : (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
                <div className="px-4 py-3 bg-slate-50/80 dark:bg-slate-800/40">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Group Notification Preferences
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Choose All alerts, @Mentions only, or Mute per group, or open Group Info.
                  </p>
                </div>

                {chatGroups.map((grp) => {
                  const notifyMode: GroupNotifyMode =
                    grp.myNotifyMode || (grp.myMuted ? 'mute' : 'all');
                  const updateMode = async (nextMode: GroupNotifyMode) => {
                    try {
                      const res = await apiFetch<{ group: ChatGroup }>(
                        `/api/groups/${encodeURIComponent(grp.id)}/preferences`,
                        {
                          method: 'PATCH',
                          body: JSON.stringify({ notifyMode: nextMode }),
                        }
                      );
                      onGroupUpdated?.(res.group);
                    } catch {
                      // Ignore transient failure
                    }
                  };

                  return (
                    <div key={grp.id} className="px-4 py-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => (onOpenGroupInfo ? onOpenGroupInfo(grp) : onOpenGroupChat?.(grp))}
                          className="flex flex-1 min-w-0 items-center gap-3 text-start"
                        >
                          <Avatar src={grp.avatarUrl} name={grp.name} size="sm" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {grp.name}
                              </p>
                              {notifyMode === 'mute' && (
                                <BellOff className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              )}
                            </div>
                            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                              {grp.members.length} members · {grp.myRole || 'member'}
                            </p>
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {onOpenGroupChat && (
                            <button
                              type="button"
                              onClick={() => onOpenGroupChat(grp)}
                              className="min-h-[34px] rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              Open Chat
                            </button>
                          )}
                          {onOpenGroupInfo && (
                            <button
                              type="button"
                              onClick={() => onOpenGroupInfo(grp)}
                              className="min-h-[34px] rounded-lg bg-sky-50 dark:bg-sky-950/50 px-2.5 text-xs font-semibold text-[#0088FF] hover:bg-sky-100 dark:hover:bg-sky-900/40"
                            >
                              Info
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1">
                        {(
                          [
                            ['all', 'All'],
                            ['mentions', '@Mentions'],
                            ['mute', 'Muted'],
                          ] as Array<[GroupNotifyMode, string]>
                        ).map(([modeKey, label]) => {
                          const active = notifyMode === modeKey;
                          return (
                            <button
                              key={modeKey}
                              type="button"
                              onClick={() => void updateMode(modeKey)}
                              className={`min-h-[32px] rounded-lg text-xs font-semibold transition-colors ${
                                active
                                  ? 'bg-white dark:bg-slate-900 text-[#0088FF] shadow-xs'
                                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                              }`}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* FAMILY GUARD SECTION */}
        {section === 'familyGuard' && (
          <FamilyGuardPanel
            selfUser={selfUser}
            overview={familyOverview}
            friendsList={friendsList}
            onOverviewUpdated={(ov) => onFamilyOverviewUpdated?.(ov)}
            onOpenSecuritySettings={() => {
              setSecuritySubViewTarget('overview');
              setSection('security');
            }}
          />
        )}

        {/* STORAGE & DATA MANAGEMENT SECTION */}
        {section === 'storage' && (
          <StorageDataDashboard
            selfUser={selfUser}
            isAdminEligible={isAdminEligible}
            hiddenUnlockToken={hiddenUnlockToken}
            storageSettings={storageSettings}
            onStorageSettingsUpdated={(next) => {
              onStorageSettingsUpdated?.(next);
            }}
            onUserUpdated={onUserUpdated}
            onOpenMediaGallery={() => {
              onOpenMediaGallery?.();
            }}
            onOpenConversation={(convType, convId, msgId) => {
              onOpenConversationFromMedia?.(convType, convId, msgId);
            }}
            onOpenAdmin={onOpenAdmin}
            onMessagesRestored={() => {
              onMessagesRestored?.();
            }}
          />
        )}

        {/* HELP & SUPPORT SECTION */}
        {section === 'help' && (
          <div className="p-4 space-y-4">
            {/* Connection & Account Status Card */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-100 dark:bg-sky-950 text-[#0088FF] shrink-0">
                    <HelpCircle className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Easy Call Diagnostics
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Build {getActiveBuildId() || 'Web / Current'} · Account ID {selfUser.qrToken}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/70 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0">
                  <Wifi className="h-3 w-3" />
                  {typeof navigator !== 'undefined' && navigator.onLine ? 'Online' : 'Offline'}
                </span>
              </div>

              {(nativeDisplayStatus.supported || isOutdatedNativeApk()) && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      Android Incoming Call Pop-Up Permissions
                    </p>
                    {isOutdatedNativeApk() ? (
                      <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                        Older APK detected — install updated EASY_CALL_ANDROID.apk for Appear-on-Top Overlay & Lock-Screen calls.
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Notifications: {nativeDisplayStatus.notificationsEnabled ? 'Ready' : 'Needs access'} · Overlays:{' '}
                        {nativeDisplayStatus.canDrawOverlays ? 'Ready' : 'Needs access'} · Full-screen:{' '}
                        {nativeDisplayStatus.canUseFullScreenIntent ? 'Ready' : 'Needs access'} · Battery:{' '}
                        {nativeDisplayStatus.ignoringBatteryOptimizations ? 'Unrestricted' : 'Optimized'}
                      </p>
                    )}
                  </div>
                  {!isOutdatedNativeApk() && (
                    <button
                      type="button"
                      onClick={() => openNativeCallDisplayPermissions()}
                      className="rounded-lg bg-[#0088FF] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0075DB] shrink-0"
                    >
                      Check Permissions
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Interactive FAQ Topics */}
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden">
              {[
                {
                  id: 'calls',
                  title: 'Voice & Video Calling Troubleshooting',
                  body: 'Ensure microphone and camera permissions are granted in your browser or Android app settings. Enable Data Saver under Chats & Media on slower mobile networks to prioritize clear voice quality.',
                },
                {
                  id: 'privacy',
                  title: 'Last Seen, Read Receipts & Hidden Chats',
                  body: 'Control who can see your Last Seen, Online status, Profile photo, and About info inside Privacy Settings. You can also lock sensitive conversations inside Hidden Chats protected by your App Passcode.',
                },
                {
                  id: 'security',
                  title: 'Passcode Lock, Active Devices & Recovery PIN',
                  body: 'Review all signed-in browsers or Android devices under Device Management and sign out unfamiliar sessions remotely. Set a Recovery PIN to help verify and sign back into your account if you change devices.',
                },
                {
                  id: 'family',
                  title: 'How Family Guard Works',
                  body: 'Family Guard links trusted family members strictly by mutual consent. Linked guardians only receive safety alerts that members have permitted, without exposing private message contents.',
                },
                {
                  id: 'backups',
                  title: 'Media Downloads & Chat Backups',
                  body: 'Open Storage and Data to view space used by photos, videos, voice messages, and documents, adjust Wi-Fi vs mobile auto-download rules, clear cached media, or export and restore local chat backups.',
                },
              ].map((faq) => {
                const expanded = openHelpFaqId === faq.id;
                return (
                  <div key={faq.id}>
                    <button
                      type="button"
                      onClick={() => setOpenHelpFaqId(expanded ? null : faq.id)}
                      className="flex w-full min-h-[50px] items-center justify-between gap-3 px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {faq.title}
                      </span>
                      <ChevronDown
                        className={`h-4 w-4 text-slate-400 transition-transform shrink-0 ${
                          expanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                    {expanded && (
                      <div className="px-4 pb-3.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                        {faq.body}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Direct Navigation Shortcuts */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setPrivacySubViewTarget('dashboard');
                  setSection('privacy');
                }}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Eye className="h-4 w-4 text-[#0088FF]" />
                <span>Privacy Center</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSecuritySubViewTarget('devices');
                  setSection('security');
                }}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Smartphone className="h-4 w-4 text-emerald-500" />
                <span>Device Sessions</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('storage')}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Database className="h-4 w-4 text-amber-500" />
                <span>Storage &amp; Backups</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('notifications')}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Bell className="h-4 w-4 text-rose-500" />
                <span>Alert Preferences</span>
              </button>
            </div>

            {isAdminEligible && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="flex w-full min-h-[46px] items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                  <ShieldCheck className="h-4 w-4 text-[#0088FF]" />
                  <span>Open Easy Call Admin Console</span>
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  /* MAIN CATEGORIZED SETTINGS DASHBOARD */
  return (
    <div className="bg-[#F3F4F6] dark:bg-slate-950 min-h-[calc(100vh-120px)] pb-10 space-y-3 animate-view-enter">
      <SecureAccountDeletionModal
        open={deleteModalOpen}
        selfUser={selfUser}
        securityOverview={securityOverview}
        language={language}
        onClose={() => setDeleteModalOpen(false)}
        onDeleted={onAccountDeleted}
      />

      {/* Section: ACCOUNT & PROFILE */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="px-4 pt-3 pb-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {t('accountSettings')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSection('accountInfo')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <UserCircle className="h-5 w-5 ec-accent-text shrink-0" />
            <div className="min-w-0">
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                {t('accountInfo')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {selfUser.phoneE164} · {selfUser.username ? `@${selfUser.username}` : selfUser.qrToken}
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setSection('account')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <KeyRound className="h-5 w-5 text-emerald-500 shrink-0" />
            <div className="min-w-0">
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                {t('accountSettings')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {t('changePhoneNumber')} · {t('emailAddress')} · {t('logout')}
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={onOpenProfile}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Avatar
              src={selfUser.avatarUrl}
              name={selfUser.displayName || selfUser.phoneE164}
              size="xs"
            />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                {t('profileTitle')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t('editProfile')} · {t('usernameLabel')} · {t('statusLabel')}
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>
      </div>

      {/* Section: PERSONALIZATION & LANGUAGE */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="px-4 pt-3 pb-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {t('appearance')} &amp; {t('language')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSection('appearance')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Palette className="h-5 w-5 text-indigo-500 shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                {t('appearance')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activePersonalization.themeMode} · {activePersonalization.accentColor} ·{' '}
                {activePersonalization.fontSize} · {t('chatWallpaper')}
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setSection('language')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Globe className="h-5 w-5 ec-accent-text shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                {t('language')}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {getLanguageMeta(language).nativeName} ({getLanguageMeta(language).englishName})
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>
      </div>

      {/* Section: PRIVACY */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="px-4 pt-3 pb-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            {t('privacySettings')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setPrivacySubViewTarget('dashboard');
            setSection('privacy');
          }}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Eye className="h-5 w-5 text-[#0088FF] shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Privacy &amp; Hidden Chats
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Last seen {privacyOverview?.settings.lastSeenMode || 'contacts'} · Receipts{' '}
                {privacyOverview?.settings.readReceiptsEnabled === false ? 'Off' : 'On'} ·{' '}
                {privacyOverview?.hiddenChatsCount
                  ? `${privacyOverview.hiddenChatsCount} hidden`
                  : 'Calls & Groups'}
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => {
            setPrivacySubViewTarget('blocked');
            setSection('blocked');
          }}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Ban className="h-5 w-5 text-rose-500 shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Blocked contacts
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Search, block, or unblock restricted contacts
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {blockedUsers.length > 0 && (
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-100 dark:bg-rose-950/70 px-1.5 text-[11px] font-bold text-rose-600 dark:text-rose-300 tabular-nums">
                {blockedUsers.length}
              </span>
            )}
            <ChevronRight className="h-4 w-4 text-slate-400" />
          </div>
        </button>
      </div>

      {/* Section: SECURITY */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="px-4 pt-3 pb-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Security
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setSecuritySubViewTarget('overview');
            setSection('security');
          }}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Shield className="h-5 w-5 text-emerald-500 shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Account security, Passcode &amp; Devices
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Passcode {securityOverview?.passcodeEnabled ? 'On' : 'Off'} ·{' '}
                {securityOverview
                  ? `${securityOverview.activeDeviceCount} active device${
                      securityOverview.activeDeviceCount === 1 ? '' : 's'
                    }`
                  : 'Devices'}{' '}
                · Recovery PIN {selfUser.hasRecoveryPin ? 'On' : 'Off'}
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>
      </div>

      {/* Section: NOTIFICATIONS */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="px-4 pt-3 pb-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Notifications
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSection('notifications')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Bell className="h-5 w-5 text-indigo-500 shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Smart Notifications &amp; Sounds
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Messages {localNotifSettings.messagesEnabled ? 'On' : 'Muted'} · Groups{' '}
                {localNotifSettings.groupsEnabled
                  ? localNotifSettings.groupMentionsOnly
                    ? '@Mentions'
                    : 'On'
                  : 'Muted'}{' '}
                · Previews{' '}
                {localNotifSettings.messagePreviewMode === 'full'
                  ? 'Full'
                  : localNotifSettings.messagePreviewMode === 'sender_only'
                    ? 'Sender'
                    : localNotifSettings.messagePreviewMode === 'hide_content'
                      ? 'Hidden'
                      : 'Private'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {unreadNotificationsCount > 0 && (
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white tabular-nums">
                {unreadNotificationsCount}
              </span>
            )}
            <ChevronRight className="h-4 w-4 text-slate-400" />
          </div>
        </button>
      </div>

      {/* Section: CHATS & GROUPS */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="px-4 pt-3 pb-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Chats &amp; Groups
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSection('chats')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <MessageSquare className="h-5 w-5 text-[#0088FF] shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Chats, Wallpaper &amp; Media settings
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {darkMode ? 'Dark theme' : 'Light theme'} · Data saver {dataSaver ? 'On' : 'Off'} · Wallpaper
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setSection('groups')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Users className="h-5 w-5 text-sky-600 dark:text-sky-400 shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Group preferences
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {chatGroupsCount} joined · Group notification preferences
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>
      </div>

      {/* Section: FAMILY GUARD & STORAGE */}
      <div className="bg-white dark:bg-slate-900 border-y border-slate-100 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
        <div className="px-4 pt-3 pb-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Safety &amp; Storage
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSection('familyGuard')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5 min-w-0">
            <FolderLock className="h-5 w-5 text-teal-500 shrink-0" />
            <div className="min-w-0">
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Family Guard
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {familyOverview?.hasFamily && familyOverview.family
                  ? `${familyOverview.family.name} · ${
                      familyOverview.myRole === 'owner'
                        ? 'Owner'
                        : familyOverview.myRole === 'guardian'
                          ? 'Guardian'
                          : 'Member'
                    } · ${familyOverview.family.memberCount} linked`
                  : familyOverview && familyOverview.incomingInvitations.length > 0
                    ? `${familyOverview.incomingInvitations.length} pending family invitation${
                        familyOverview.incomingInvitations.length === 1 ? '' : 's'
                      }`
                    : 'Link trusted family accounts with consent & safety alerts'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {familyOverview &&
              familyOverview.incomingInvitations.length + familyOverview.unreadAlertsCount > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-teal-600 px-1.5 text-[11px] font-bold text-white tabular-nums">
                  {familyOverview.incomingInvitations.length + familyOverview.unreadAlertsCount}
                </span>
              )}
            <ChevronRight className="h-4 w-4 text-slate-400" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => setSection('storage')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <Database className="h-5 w-5 text-amber-500 shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Storage &amp; Data
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                {storageStats.kb} KB offline cache · Media gallery, downloads &amp; backups
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => setSection('help')}
          className="flex w-full min-h-[54px] items-center justify-between px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
        >
          <div className="flex items-center gap-3.5">
            <HelpCircle className="h-5 w-5 text-[#0088FF] shrink-0" />
            <div>
              <p className="text-[15px] font-medium text-slate-900 dark:text-white">
                Help and Support
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Diagnostics, calling help &amp; privacy FAQ
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
        </button>
      </div>
    </div>
  );
};
