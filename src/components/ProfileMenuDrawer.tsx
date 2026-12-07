import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  ChevronRight,
  Contact,
  Copy,
  Database,
  Edit3,
  Eye,
  FolderLock,
  FolderOpen,
  Globe,
  HelpCircle,
  Lock,
  LogOut,
  MessageCircle,
  MonitorSmartphone,
  Moon,
  Palette,
  PhoneCall,
  QrCode,
  Settings,
  Sun,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { getLanguageMeta, translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch, setAuthToken } from '../lib/api';
import type {
  ActiveTab,
  FamilyGuardOverview,
  PrivacyOverview,
  SecurityOverview,
  SelfUser,
} from '../types/app';
import { Avatar } from './Avatar';
import type { PhotoViewerTarget } from './PhotoViewerModal';
import type { PrivacySubView } from './PrivacySettingsPanel';
import type { SettingsSectionTarget } from './SettingsDashboardView';

interface ProfileMenuDrawerProps {
  open: boolean;
  selfUser: SelfUser;
  language: string;
  darkMode: boolean;
  wsConnected?: boolean;
  activeTab: ActiveTab;
  unreadChatsCount: number;
  incomingRequestsCount: number;
  groupsBadgeCount: number;
  missedCallsCount: number;
  unreadNotificationsCount: number;
  securityOverview?: SecurityOverview | null;
  familyOverview?: FamilyGuardOverview | null;
  privacyOverview?: PrivacyOverview | null;
  onClose: () => void;
  onToggleDarkMode: () => void;
  onNavigateTab: (tab: 'home' | 'contacts' | 'groups' | 'calls') => void;
  onOpenNewContacts: () => void;
  onOpenNewGroup: () => void;
  onOpenMyFiles: () => void;
  onOpenProfile: (editMode?: boolean) => void;
  onOpenSettingsSection: (
    section: SettingsSectionTarget,
    options?: {
      securitySubView?: 'overview' | 'devices';
      privacySubView?: PrivacySubView;
    }
  ) => void;
  onOpenMyQr: () => void;
  onPreviewPhoto: (target: PhotoViewerTarget) => void;
  onLoggedOut: () => void;
}

export const ProfileMenuDrawer: React.FC<ProfileMenuDrawerProps> = ({
  open,
  selfUser,
  language,
  darkMode,
  wsConnected = true,
  activeTab,
  unreadChatsCount,
  incomingRequestsCount,
  groupsBadgeCount,
  missedCallsCount,
  unreadNotificationsCount,
  securityOverview = null,
  familyOverview = null,
  privacyOverview = null,
  onClose,
  onToggleDarkMode,
  onNavigateTab,
  onOpenNewContacts,
  onOpenNewGroup,
  onOpenMyFiles,
  onOpenProfile,
  onOpenSettingsSection,
  onOpenMyQr,
  onPreviewPhoto,
  onLoggedOut,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  useEffect(() => {
    if (!open) {
      setConfirmLogout(false);
      setCopiedId(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const displayName = selfUser.displayName || selfUser.phoneE164 || 'Easy Call User';
  const handleOrId = selfUser.username
    ? `@${selfUser.username}`
    : selfUser.qrToken || selfUser.id.slice(0, 10);
  const aboutText = (selfUser.bio || selfUser.statusText || '').trim();
  const langMeta = getLanguageMeta(language);
  const familyPendingCount = familyOverview
    ? familyOverview.incomingInvitations.length + familyOverview.unreadAlertsCount
    : 0;
  const activeDevices = securityOverview?.activeDeviceCount || 1;

  const handleCopyIdentity = async () => {
    try {
      await navigator.clipboard.writeText(handleOrId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard errors
    }
  };

  const handleConfirmLogout = async () => {
    setLoggingOut(true);
    try {
      try {
        const devToken = window.localStorage.getItem('easycall_device_notif_token') || '';
        if (devToken) {
          await apiFetch('/api/devices/token', {
            method: 'DELETE',
            body: JSON.stringify({ token: devToken }),
          }).catch(() => {});
        }
      } catch {
        // Ignore storage error
      }
      await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
      setAuthToken(null);
      onClose();
      onLoggedOut();
    } finally {
      setLoggingOut(false);
    }
  };

  const navigateSettings = (
    section: SettingsSectionTarget,
    options?: {
      securitySubView?: 'overview' | 'devices';
      privacySubView?: PrivacySubView;
    }
  ) => {
    onClose();
    onOpenSettingsSection(section, options);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex bg-black/45 backdrop-blur-[2px] animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Profile Menu"
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-[88%] max-w-[368px] flex-col bg-[#F4F6FA] dark:bg-slate-950 shadow-2xl border-e border-slate-200/80 dark:border-slate-800 overflow-hidden"
      >
        {/* Top Profile Identity Header */}
        <div className="bg-white dark:bg-slate-900 border-b border-slate-200/70 dark:border-slate-800 px-4 pt-safe pb-4">
          <div className="flex items-center justify-between pt-3 pb-2.5">
            <span className="font-display text-xs font-bold tracking-wide text-[#0088FF]">
              EASY CALL
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenMyQr();
                }}
                aria-label={t('myQrCode')}
                title={t('myQrCode')}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <QrCode className="h-[19px] w-[19px]" />
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('close')}
                className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex items-start gap-3.5">
            <button
              type="button"
              onClick={() => {
                onPreviewPhoto({
                  url: selfUser.avatarUrl,
                  name: displayName,
                  subtitle: handleOrId,
                });
              }}
              aria-label={t('viewPhoto')}
              className="relative rounded-full shrink-0 focus-visible:outline-2 focus-visible:outline-[#0088FF]"
            >
              <Avatar
                src={selfUser.avatarUrl}
                name={displayName}
                size="lg"
                online={wsConnected}
              />
            </button>

            <div className="min-w-0 flex-1">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenProfile(false);
                }}
                className="text-start w-full group"
              >
                <p className="font-display text-[17px] font-bold text-slate-900 dark:text-white truncate group-hover:text-[#0088FF] transition-colors">
                  {displayName}
                </p>
              </button>

              <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                <span className="font-medium text-[#0088FF] truncate font-mono">
                  {handleOrId}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyIdentity()}
                  aria-label="Copy Username or User ID"
                  title="Copy"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
                >
                  {copiedId ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                </button>
              </div>

              <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                {selfUser.phoneE164}
              </p>

              {aboutText && (
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 line-clamp-1">
                  {aboutText}
                </p>
              )}
            </div>
          </div>

          <div className="mt-3.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenProfile(false);
              }}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-[#0088FF] px-3 text-xs font-semibold text-white hover:bg-[#0075DB] transition-colors"
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>{t('profileTitle')}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenProfile(true);
              }}
              className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            >
              <Edit3 className="h-3.5 w-3.5 text-[#0088FF]" />
              <span>{t('editProfile')}</span>
            </button>
          </div>
        </div>

        {/* Scrollable Profile-Centered App Navigation & Management Sections */}
        <div className="flex-1 overflow-y-auto py-3 space-y-3 pb-safe">
          {/* Group 1: Chats, Contacts, Groups, Calls */}
          <div className="bg-white dark:bg-slate-900 border-y border-slate-200/70 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
            <div className="px-4 pt-2.5 pb-1">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Communication
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateTab('home');
              }}
              className={`flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start transition-colors ${
                activeTab === 'home'
                  ? 'bg-sky-50/70 dark:bg-sky-950/30'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <MessageCircle className="h-[18px] w-[18px] text-[#0088FF] shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  {t('navChats')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {unreadChatsCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0088FF] px-1.5 text-[10.5px] font-bold text-white tabular-nums">
                    {unreadChatsCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateTab('contacts');
              }}
              className={`flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start transition-colors ${
                activeTab === 'contacts'
                  ? 'bg-sky-50/70 dark:bg-sky-950/30'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Contact className="h-[18px] w-[18px] text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  {t('navContacts')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {incomingRequestsCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#22C55E] px-1.5 text-[10.5px] font-bold text-white tabular-nums">
                    {incomingRequestsCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenNewContacts();
              }}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <UserPlus className="h-[18px] w-[18px] text-emerald-500 shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  New Contacts
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateTab('groups');
              }}
              className={`flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start transition-colors ${
                activeTab === 'groups'
                  ? 'bg-sky-50/70 dark:bg-sky-950/30'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Users className="h-[18px] w-[18px] text-indigo-500 shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  {t('navGroups')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {groupsBadgeCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0088FF] px-1.5 text-[10.5px] font-bold text-white tabular-nums">
                    {groupsBadgeCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenNewGroup();
              }}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Users className="h-[18px] w-[18px] text-[#0088FF] shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  New Group
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onNavigateTab('calls');
              }}
              className={`flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start transition-colors ${
                activeTab === 'calls'
                  ? 'bg-sky-50/70 dark:bg-sky-950/30'
                  : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <PhoneCall className="h-[18px] w-[18px] text-amber-500 shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  Call History
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {missedCallsCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[10.5px] font-bold text-white tabular-nums">
                    {missedCallsCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </span>
            </button>
          </div>

          {/* Group 2: Security & Privacy */}
          <div className="bg-white dark:bg-slate-900 border-y border-slate-200/70 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
            <div className="px-4 pt-2.5 pb-1">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Security &amp; Privacy
              </p>
            </div>

            <button
              type="button"
              onClick={() => navigateSettings('privacy', { privacySubView: 'dashboard' })}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Eye className="h-[18px] w-[18px] text-[#0088FF] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-slate-900 dark:text-white">
                    Security &amp; Privacy
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    Last seen {privacyOverview?.settings.lastSeenMode || 'contacts'} · Blocked &amp; hidden chats
                  </span>
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => navigateSettings('security', { securitySubView: 'overview' })}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Lock className="h-[18px] w-[18px] text-emerald-500 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-slate-900 dark:text-white">
                    Passcode Lock
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    {securityOverview?.passcodeEnabled ? 'Enabled' : 'Off'} · Recovery PIN{' '}
                    {selfUser.hasRecoveryPin ? 'On' : 'Off'}
                  </span>
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => navigateSettings('security', { securitySubView: 'devices' })}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <MonitorSmartphone className="h-[18px] w-[18px] text-indigo-500 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-slate-900 dark:text-white">
                    Manage Devices
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    {activeDevices} active session{activeDevices === 1 ? '' : 's'}
                  </span>
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => navigateSettings('familyGuard')}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <FolderLock className="h-[18px] w-[18px] text-teal-500 shrink-0" />
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-slate-900 dark:text-white">
                    {t('familyGuard')}
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {familyOverview?.hasFamily && familyOverview.family
                      ? `${familyOverview.family.name} · ${familyOverview.family.memberCount} linked`
                      : 'Trusted family safety & alerts'}
                  </span>
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {familyPendingCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-teal-600 px-1.5 text-[10.5px] font-bold text-white tabular-nums">
                    {familyPendingCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </span>
            </button>
          </div>

          {/* Group 3: Files, Storage & App Settings */}
          <div className="bg-white dark:bg-slate-900 border-y border-slate-200/70 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
            <div className="px-4 pt-2.5 pb-1">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Files &amp; Settings
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMyFiles();
              }}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <FolderOpen className="h-[18px] w-[18px] text-[#0088FF] shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  My Files
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => navigateSettings('storage')}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Database className="h-[18px] w-[18px] text-amber-500 shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  Storage &amp; Data
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => navigateSettings('notifications')}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Bell className="h-[18px] w-[18px] text-rose-500 shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  {t('notifications')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0">
                {unreadNotificationsCount > 0 && (
                  <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[10.5px] font-bold text-white tabular-nums">
                    {unreadNotificationsCount}
                  </span>
                )}
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigateSettings('language')}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Globe className="h-[18px] w-[18px] text-[#0088FF] shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  {t('language')}
                </span>
              </span>
              <span className="flex items-center gap-1.5 shrink-0 text-xs text-slate-500 dark:text-slate-400">
                <span>{langMeta.nativeName}</span>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </span>
            </button>

            <div className="flex w-full min-h-[46px] items-center justify-between px-4 py-1.5 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
              <button
                type="button"
                onClick={() => navigateSettings('appearance')}
                className="flex flex-1 items-center gap-3 min-w-0 text-start py-1"
              >
                {darkMode ? (
                  <Moon className="h-[18px] w-[18px] text-indigo-400 shrink-0" />
                ) : (
                  <Sun className="h-[18px] w-[18px] text-amber-500 shrink-0" />
                )}
                <span className="min-w-0">
                  <span className="block text-[14px] font-medium text-slate-900 dark:text-white">
                    Theme
                  </span>
                  <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                    {darkMode ? t('darkMode') : t('lightMode')} · Wallpaper &amp; colors
                  </span>
                </span>
              </button>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  role="switch"
                  aria-checked={darkMode}
                  aria-label="Toggle Dark Theme"
                  onClick={onToggleDarkMode}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                    darkMode ? 'bg-[#0088FF]' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform ${
                      darkMode ? 'translate-x-5.5 rtl:-translate-x-5.5' : 'translate-x-1 rtl:-translate-x-1'
                    }`}
                  />
                </button>
                <button
                  type="button"
                  onClick={() => navigateSettings('appearance')}
                  aria-label="Theme settings"
                  className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <Palette className="h-4 w-4" />
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => navigateSettings('menu')}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <Settings className="h-[18px] w-[18px] text-slate-600 dark:text-slate-300 shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  {t('navSettings')}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>
          </div>

          {/* Group 4: Help & Logout */}
          <div className="bg-white dark:bg-slate-900 border-y border-slate-200/70 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800/80">
            <button
              type="button"
              onClick={() => navigateSettings('help')}
              className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
            >
              <span className="flex items-center gap-3 min-w-0">
                <HelpCircle className="h-[18px] w-[18px] text-[#0088FF] shrink-0" />
                <span className="text-[14px] font-medium text-slate-900 dark:text-white">
                  Help &amp; Support
                </span>
              </span>
              <ChevronRight className="h-4 w-4 text-slate-400 shrink-0" />
            </button>

            {!confirmLogout ? (
              <button
                type="button"
                onClick={() => setConfirmLogout(true)}
                className="flex w-full min-h-[46px] items-center justify-between px-4 py-2 text-start hover:bg-rose-50/70 dark:hover:bg-rose-950/30 transition-colors"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <LogOut className="h-[18px] w-[18px] text-rose-500 shrink-0" />
                  <span className="text-[14px] font-medium text-rose-600 dark:text-rose-400">
                    {t('logout')}
                  </span>
                </span>
              </button>
            ) : (
              <div className="p-3.5 bg-rose-50/60 dark:bg-rose-950/25 space-y-2.5">
                <p className="text-xs font-semibold text-rose-900 dark:text-rose-200">
                  {t('logoutConfirmTitle')}
                </p>
                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('logoutConfirmBody')}
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={loggingOut}
                    onClick={() => void handleConfirmLogout()}
                    className="flex-1 min-h-[38px] rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    {loggingOut ? '...' : t('confirmLogout')}
                  </button>
                  <button
                    type="button"
                    disabled={loggingOut}
                    onClick={() => setConfirmLogout(false)}
                    className="min-h-[38px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
                  >
                    {t('cancel')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
};
