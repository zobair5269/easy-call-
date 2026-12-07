import React, { useMemo, useState } from 'react';
import {
  Bell,
  Check,
  CheckCheck,
  ChevronRight,
  Lock,
  MessageCircle,
  Mic,
  PhoneMissed,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import type {
  AppNotification,
  FriendRequestItem,
  NotificationCategory,
} from '../types/app';
import { Avatar } from './Avatar';

interface NotificationsDrawerProps {
  open: boolean;
  language: string;
  notifications: AppNotification[];
  unreadByCategory?: Record<'all' | NotificationCategory, number>;
  incomingRequests?: FriendRequestItem[];
  onClose: () => void;
  onMarkRead?: (notificationId: string) => Promise<void> | void;
  onMarkAllRead: (category?: 'all' | NotificationCategory) => Promise<void> | void;
  onDeleteNotification?: (notificationId: string) => Promise<void> | void;
  onClearAllNotifications?: (category?: 'all' | NotificationCategory) => Promise<void> | void;
  onOpenChat?: (userId: string, notificationId?: string) => void;
  onOpenHiddenChats?: (notificationId?: string) => void;
  onOpenCalls?: (notificationId?: string) => void;
  onOpenStories?: (authorId: string, notificationId?: string) => void;
  onOpenProfile?: (userId: string, notificationId?: string) => void;
  onOpenGroup?: (groupId: string, notificationType?: string, notificationId?: string) => void;
  onOpenSecurityDevices?: (notificationId?: string, subView?: string | null) => void;
  onOpenFamilyGuard?: (notificationId?: string) => void;
  onOpenPrivacySettings?: (notificationId?: string) => void;
  onRespondFriendRequest?: (requestId: string, action: 'accept' | 'reject') => Promise<void> | void;
}

type FilterTab = 'all' | NotificationCategory;

const CATEGORY_TABS: Array<{ id: FilterTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'messages', label: 'Messages' },
  { id: 'voice_messages', label: 'Voice' },
  { id: 'missed_calls', label: 'Missed Calls' },
  { id: 'groups', label: 'Groups' },
  { id: 'family_guard', label: 'Family' },
  { id: 'security', label: 'Security' },
  { id: 'account', label: 'Account' },
];

function inferCategory(n: AppNotification): NotificationCategory {
  if (n.category) return n.category;
  const t = String(n.type || '');
  if (t === 'chat_voice' || t.includes('voice')) return 'voice_messages';
  if (t === 'missed_call' || t.includes('call')) return 'missed_calls';
  if (t.startsWith('group') || n.groupId) return 'groups';
  if (t.startsWith('family')) return 'family_guard';
  if (t === 'security' || t === 'privacy_alert' || t.includes('passcode') || t.includes('device')) {
    return 'security';
  }
  if (t === 'chat_message') return 'messages';
  return 'account';
}

function renderCategoryBadge(cat: NotificationCategory, n: AppNotification) {
  switch (cat) {
    case 'messages':
      return {
        label: 'Message',
        icon: n.meta?.isHiddenChat ? Lock : MessageCircle,
        bg: 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300',
      };
    case 'voice_messages':
      return {
        label: 'Voice',
        icon: Mic,
        bg: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300',
      };
    case 'missed_calls':
      return {
        label: 'Missed Call',
        icon: PhoneMissed,
        bg: 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300',
      };
    case 'groups':
      return {
        label: 'Group',
        icon: Users,
        bg: 'bg-blue-100 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300',
      };
    case 'family_guard':
      return {
        label: 'Family Guard',
        icon: Shield,
        bg: 'bg-teal-100 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300',
      };
    case 'security':
      return {
        label: 'Security',
        icon: ShieldAlert,
        bg: 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
      };
    default:
      if (n.type === 'story_posted') {
        return {
          label: 'Story',
          icon: Sparkles,
          bg: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-950/60 dark:text-fuchsia-300',
        };
      }
      return {
        label: 'Account',
        icon: UserPlus,
        bg: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300',
      };
  }
}

function formatNotifTime(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  try {
    return new Date(ts).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ts).toLocaleDateString();
  }
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({
  open,
  language,
  notifications,
  unreadByCategory,
  incomingRequests = [],
  onClose,
  onMarkRead,
  onMarkAllRead,
  onDeleteNotification,
  onClearAllNotifications,
  onOpenChat,
  onOpenHiddenChats,
  onOpenCalls,
  onOpenStories,
  onOpenProfile,
  onOpenGroup,
  onOpenSecurityDevices,
  onOpenFamilyGuard,
  onOpenPrivacySettings,
  onRespondFriendRequest,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activeCategory, setActiveCategory] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const computedUnreadByCategory = useMemo(() => {
    const counts: Record<FilterTab, number> = {
      all: 0,
      messages: 0,
      voice_messages: 0,
      missed_calls: 0,
      groups: 0,
      family_guard: 0,
      security: 0,
      account: 0,
    };
    for (const n of notifications) {
      if (!n.isRead) {
        const cat = inferCategory(n);
        counts.all += 1;
        counts[cat] += 1;
      }
    }
    if (unreadByCategory) {
      // Keep local reactivity while syncing server counts if notifications list is filtered
      return {
        ...unreadByCategory,
        all: counts.all,
        messages: counts.messages,
        voice_messages: counts.voice_messages,
        missed_calls: counts.missed_calls,
        groups: counts.groups,
        family_guard: counts.family_guard,
        security: counts.security,
        account: counts.account,
      };
    }
    return counts;
  }, [notifications, unreadByCategory]);

  const filteredNotifications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notifications.filter((n) => {
      const cat = inferCategory(n);
      if (activeCategory !== 'all' && cat !== activeCategory) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        (n.senderName && n.senderName.toLowerCase().includes(q)) ||
        (n.type && n.type.toLowerCase().includes(q))
      );
    });
  }, [notifications, activeCategory, searchQuery]);

  const filteredRequests = useMemo(() => {
    if (activeCategory !== 'all' && activeCategory !== 'account') return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return incomingRequests;
    return incomingRequests.filter(
      (req) =>
        req.user.displayName.toLowerCase().includes(q) ||
        (req.user.phoneE164 && req.user.phoneE164.toLowerCase().includes(q))
    );
  }, [incomingRequests, activeCategory, searchQuery]);

  if (!open) return null;

  const handleRespond = async (requestId: string, action: 'accept' | 'reject') => {
    if (!onRespondFriendRequest || busyId) return;
    setBusyId(requestId);
    try {
      await onRespondFriendRequest(requestId, action);
    } finally {
      setBusyId(null);
    }
  };

  const hasUnreadInScope =
    activeCategory === 'all'
      ? notifications.some((n) => !n.isRead)
      : filteredNotifications.some((n) => !n.isRead);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-md flex-col bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 px-4 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <Bell className="h-5 w-5 text-[#0088FF] shrink-0" />
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white truncate">
              {t('notifications')}
            </h2>
            {computedUnreadByCategory.all > 0 && (
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white tabular-nums">
                {computedUnreadByCategory.all}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {hasUnreadInScope && (
              <button
                type="button"
                onClick={() => void onMarkAllRead(activeCategory)}
                title="Mark all as read"
                className="inline-flex min-h-[36px] items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/50"
              >
                <CheckCheck className="h-4 w-4" />
                <span className="hidden sm:inline">{t('markAllRead')}</span>
              </button>
            )}
            {onClearAllNotifications && filteredNotifications.length > 0 && (
              <button
                type="button"
                onClick={() => setConfirmClear((v) => !v)}
                aria-label="Clear notifications"
                title="Clear notifications"
                className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-xl text-slate-500 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('close')}
              className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Inline Clear Confirmation */}
        {confirmClear && onClearAllNotifications && (
          <div className="flex items-center justify-between gap-2 border-b border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-4 py-2.5 text-xs">
            <span className="font-medium text-rose-800 dark:text-rose-200">
              {activeCategory === 'all'
                ? 'Clear all notifications?'
                : `Clear all ${CATEGORY_TABS.find((c) => c.id === activeCategory)?.label} notifications?`}
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  setConfirmClear(false);
                  await onClearAllNotifications(activeCategory);
                }}
                className="rounded-lg bg-rose-600 px-2.5 py-1 font-semibold text-white hover:bg-rose-700"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1 font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Search Input + Category Filter Tabs */}
        <div className="border-b border-slate-200 dark:border-slate-800 px-4 py-2.5 space-y-2.5 bg-slate-50/60 dark:bg-slate-950/40">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search notifications, senders, alerts..."
              className="w-full min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 ps-9 pe-8 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#0088FF] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute end-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            {CATEGORY_TABS.map((tab) => {
              const selected = activeCategory === tab.id;
              const unread = computedUnreadByCategory[tab.id] || 0;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(tab.id);
                    setConfirmClear(false);
                  }}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                    selected
                      ? 'bg-[#0088FF] text-white shadow-xs'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  {unread > 0 && (
                    <span
                      className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                        selected
                          ? 'bg-white/25 text-white'
                          : 'bg-rose-500 text-white'
                      }`}
                    >
                      {unread > 99 ? '99+' : unread}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Feed */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filteredRequests.length > 0 && (
            <div className="p-4 space-y-3 bg-teal-50/50 dark:bg-teal-950/20">
              <p className="text-xs font-bold uppercase tracking-wide text-teal-800 dark:text-teal-300">
                {t('friendRequests')} ({filteredRequests.length})
              </p>
              <div className="space-y-2.5">
                {filteredRequests.map((req) => (
                  <div
                    key={req.requestId}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-teal-200/80 dark:border-teal-900 bg-white dark:bg-slate-900 p-3 shadow-xs"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={req.user.avatarUrl} name={req.user.displayName} size="md" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {req.user.displayName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {req.user.phoneE164 || req.user.countryIso}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === req.requestId}
                        onClick={() => handleRespond(req.requestId, 'accept')}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {t('acceptRequest')}
                      </button>
                      <button
                        type="button"
                        disabled={busyId === req.requestId}
                        onClick={() => handleRespond(req.requestId, 'reject')}
                        className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" />
                        {t('rejectRequest')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {filteredNotifications.length === 0 && filteredRequests.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
              <Bell className="h-10 w-10 text-slate-300 dark:text-slate-700 mb-3" />
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">
                {searchQuery.trim()
                  ? 'No notifications match your search.'
                  : activeCategory === 'all'
                    ? t('noNotifications')
                    : `No ${CATEGORY_TABS.find((c) => c.id === activeCategory)?.label.toLowerCase()} notifications yet.`}
              </p>
            </div>
          ) : (
            filteredNotifications.map((n) => {
              const cat = inferCategory(n);
              const badge = renderCategoryBadge(cat, n);
              const BadgeIcon = badge.icon;

              const matchingReq =
                n.type === 'friend_request' && n.relatedUserId
                  ? incomingRequests.find((r) => r.user.id === n.relatedUserId)
                  : undefined;

              const targetType = String(n.meta?.targetType || n.targetType || '');
              const targetId =
                (typeof n.meta?.targetId === 'string' && n.meta.targetId) ||
                n.targetId ||
                n.groupId ||
                n.relatedUserId ||
                '';

              const canOpenHiddenChats = Boolean(
                targetType === 'hidden_chats' && onOpenHiddenChats
              );
              const canOpenChat = Boolean(
                !canOpenHiddenChats &&
                  (targetType === 'chat' || n.type === 'chat_message' || n.type === 'chat_voice') &&
                  targetId &&
                  onOpenChat
              );
              const canOpenCalls = Boolean(
                (targetType === 'calls' || cat === 'missed_calls') && onOpenCalls
              );
              const canOpenGroup = Boolean(
                (targetType === 'group' ||
                  targetType === 'group_invites' ||
                  n.groupId ||
                  cat === 'groups') &&
                  (n.groupId || targetId) &&
                  onOpenGroup
              );
              const canOpenSecurity = Boolean(
                (targetType === 'security' || n.type === 'security' || cat === 'security') &&
                  targetType !== 'privacy' &&
                  n.type !== 'privacy_alert' &&
                  onOpenSecurityDevices
              );
              const canOpenFamily = Boolean(
                (targetType === 'family' ||
                  cat === 'family_guard' ||
                  n.type === 'family_invite' ||
                  n.type === 'family_alert' ||
                  n.type === 'family_update') &&
                  onOpenFamilyGuard
              );
              const canOpenPrivacy = Boolean(
                (targetType === 'privacy' || n.type === 'privacy_alert') && onOpenPrivacySettings
              );
              const canOpenStories = Boolean(
                (targetType === 'stories' || n.type === 'story_posted') &&
                  (targetId || n.relatedUserId) &&
                  onOpenStories
              );
              const canOpenProfile = Boolean(
                !canOpenHiddenChats &&
                  !canOpenChat &&
                  !canOpenCalls &&
                  !canOpenGroup &&
                  !canOpenSecurity &&
                  !canOpenFamily &&
                  !canOpenPrivacy &&
                  !canOpenStories &&
                  (n.relatedUserId || targetId) &&
                  onOpenProfile
              );

              const isActionable =
                canOpenHiddenChats ||
                canOpenChat ||
                canOpenCalls ||
                canOpenGroup ||
                canOpenSecurity ||
                canOpenFamily ||
                canOpenPrivacy ||
                canOpenStories ||
                canOpenProfile;

              const ctaLabel = canOpenHiddenChats
                ? 'Open Hidden Chats'
                : canOpenChat
                  ? 'Open chat'
                  : canOpenCalls
                    ? 'View Call History'
                    : canOpenGroup
                      ? n.type === 'group_invite'
                        ? 'View invitation'
                        : 'Open group'
                      : canOpenSecurity
                        ? n.meta?.subView === 'passcode'
                          ? 'Review Passcode'
                          : 'Review active devices'
                        : canOpenFamily
                          ? 'Open Family Guard'
                          : canOpenPrivacy
                            ? 'Review Privacy Settings'
                            : canOpenStories
                              ? 'View story'
                              : canOpenProfile
                                ? 'View profile'
                                : null;

              const triggerClick = () => {
                if (canOpenHiddenChats) {
                  onOpenHiddenChats?.(n.id);
                } else if (canOpenChat && targetId) {
                  onOpenChat?.(targetId, n.id);
                } else if (canOpenCalls) {
                  onOpenCalls?.(n.id);
                } else if (canOpenGroup && (n.groupId || targetId)) {
                  onOpenGroup?.(n.groupId || targetId, n.type, n.id);
                } else if (canOpenSecurity) {
                  onOpenSecurityDevices?.(
                    n.id,
                    typeof n.meta?.subView === 'string' ? n.meta.subView : null
                  );
                } else if (canOpenFamily) {
                  onOpenFamilyGuard?.(n.id);
                } else if (canOpenPrivacy) {
                  onOpenPrivacySettings?.(n.id);
                } else if (canOpenStories && (targetId || n.relatedUserId)) {
                  onOpenStories?.(targetId || n.relatedUserId!, n.id);
                } else if (canOpenProfile && (n.relatedUserId || targetId)) {
                  onOpenProfile?.(n.relatedUserId || targetId, n.id);
                }
              };

              return (
                <div
                  key={n.id}
                  role={isActionable ? 'button' : undefined}
                  tabIndex={isActionable ? 0 : undefined}
                  onClick={isActionable ? triggerClick : undefined}
                  onKeyDown={
                    isActionable
                      ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            triggerClick();
                          }
                        }
                      : undefined
                  }
                  className={`group px-4 py-3.5 transition-colors ${
                    n.isRead ? '' : 'bg-sky-50/70 dark:bg-sky-950/20'
                  } ${
                    isActionable
                      ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      : ''
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {/* Leading Avatar or Category Icon */}
                    <div className="relative shrink-0 mt-0.5">
                      {n.avatarUrl ? (
                        <Avatar
                          src={n.avatarUrl}
                          name={n.senderName || n.title}
                          size="md"
                        />
                      ) : (
                        <div
                          className={`flex h-10 w-10 items-center justify-center rounded-full ${badge.bg}`}
                        >
                          <BadgeIcon className="h-5 w-5" />
                        </div>
                      )}
                      {!n.isRead && (
                        <span
                          aria-label="Unread"
                          className="absolute -top-0.5 -end-0.5 h-2.5 w-2.5 rounded-full bg-[#0088FF] ring-2 ring-white dark:ring-slate-900"
                        />
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white leading-snug">
                          {n.title}
                        </p>
                        <div
                          className="flex items-center gap-0.5 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {!n.isRead && onMarkRead && (
                            <button
                              type="button"
                              onClick={() => void onMarkRead(n.id)}
                              aria-label="Mark as read"
                              title="Mark as read"
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-sky-100 hover:text-[#0088FF] dark:hover:bg-sky-950/60"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {onDeleteNotification && (
                            <button
                              type="button"
                              onClick={() => void onDeleteNotification(n.id)}
                              aria-label="Delete notification"
                              title="Delete notification"
                              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-100 hover:text-rose-600 dark:hover:bg-rose-950/60 dark:hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <p className="mt-0.5 text-[13px] text-slate-600 dark:text-slate-300 leading-snug break-words">
                        {n.body}
                      </p>

                      {matchingReq && onRespondFriendRequest && (
                        <div
                          className="mt-2.5 flex items-center gap-2"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={busyId === matchingReq.requestId}
                            onClick={() => handleRespond(matchingReq.requestId, 'accept')}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl bg-teal-700 px-3 py-1 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {t('acceptRequest')}
                          </button>
                          <button
                            type="button"
                            disabled={busyId === matchingReq.requestId}
                            onClick={() => handleRespond(matchingReq.requestId, 'reject')}
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                          >
                            <X className="h-3.5 w-3.5" />
                            {t('rejectRequest')}
                          </button>
                        </div>
                      )}

                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span
                            className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${badge.bg}`}
                          >
                            {badge.label}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {formatNotifTime(n.createdAt)}
                          </span>
                        </div>
                        {ctaLabel && (
                          <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-[#0088FF]">
                            {ctaLabel}
                            <ChevronRight className="h-3.5 w-3.5" />
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
