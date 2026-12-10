import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  FolderOpen,
  MessageSquarePlus,
  PhoneCall,
  QrCode,
  ScanLine,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AdminBuilderPage } from './components/AdminBuilderPage';
import { AppLockScreen } from './components/AppLockScreen';
import { Avatar } from './components/Avatar';
import { CallDisplayPermissionModal } from './components/CallDisplayPermissionModal';
import { CallOverlay, type ActiveCallSession } from './components/CallOverlay';
import { CallsTab } from './components/CallsTab';
import { ChatDrawer } from './components/ChatDrawer';
import { ContactSyncPromptModal } from './components/ContactSyncPromptModal';
import { ContactsPanel } from './components/ContactsPanel';
import { ContactsTabView } from './components/ContactsTabView';
import { GroupCreatorModal } from './components/GroupCreatorModal';
import { GroupInfoDrawer } from './components/GroupInfoDrawer';
import { GroupsTabView } from './components/GroupsTabView';
import { HomeTab } from './components/HomeTab';
import { MediaGalleryModal } from './components/MediaGalleryModal';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { PhotoViewerModal, type PhotoViewerTarget } from './components/PhotoViewerModal';
import { ProfileMenuDrawer } from './components/ProfileMenuDrawer';
import { ProfileTabView } from './components/ProfileTabView';
import { QrModal } from './components/QrModal';
import {
  SettingsDashboardView,
  type SettingsSectionTarget,
} from './components/SettingsDashboardView';
import type { PrivacySubView } from './components/PrivacySettingsPanel';
import { StoryCreatorModal } from './components/StoryCreatorModal';
import { StoryViewerModal } from './components/StoryViewerModal';
import { UpdateNotificationBanner } from './components/UpdateNotificationBanner';
import { UserProfileModal } from './components/UserProfileModal';
import { WelcomeAuth } from './components/WelcomeAuth';
import { getLanguageMeta, translate, type TranslationKeys } from './i18n/translations';
import {
  ApiRequestError,
  apiFetch,
  buildWsUrl,
  getAuthToken,
  initApiConfig,
  readTokenFromIdb,
  resolveApiUrl,
  setAuthToken,
} from './lib/api';
import {
  applyLiveOtaUpdate,
  checkForLiveOtaUpdate,
  dismissOtaUpdateForSession,
  getActiveBuildId,
} from './lib/otaUpdate';
import {
  clearNativeSessionAuth,
  consumeNativePendingAcceptCallId,
  consumeNativePendingNotificationTarget,
  getNativeCallDisplayStatus,
  getNativeDeviceContactsWithNames,
  getNativeFcmToken,
  getNativeSessionAuth,
  hasMissingRequiredCallPermissions,
  hasNativeAndroidBridge,
  isOutdatedNativeApk,
  setNativeCallAudioMode,
  setNativeRingtone,
  setNativeSpeakerphone,
  stopNativeRinging,
  syncNativeNotificationPrefs,
  syncNativeSessionAuth,
  type NativeCallDisplayStatus,
  type PendingNativeNotificationTarget,
} from './lib/nativeBridge';
import { playNotificationCue } from './lib/notificationSound';
import {
  buildHistoryRestorePayload,
  clearCachedSelfProfile,
  clearLocalHistory,
  loadBestLocalHistory,
  loadCachedSelfProfile,
  loadLocalHistory,
  mergeCalls,
  mergeFriends,
  mergeHomeFeed,
  mergeLocalSnapshots,
  mergeThreadMessages,
  migrateSelfUserId,
  removeHiddenChatFromLocalHistory,
  removePeerFromLocalHistory,
  saveCachedSelfProfile,
  saveLocalHistory,
  type StoredThread,
} from './lib/localHistory';
import {
  applyPersonalizationToDom,
  loadStoredLanguage,
  loadStoredPersonalization,
  normalizePersonalization,
  resolveSystemDarkPreference,
  saveStoredLanguage,
  saveStoredPersonalization,
} from './lib/personalization';
import { getSelectedRingtoneId, ringtone } from './lib/ringtone';
import { pruneExpiredMyStories, pruneExpiredStoryGroups } from './lib/storyUtils';
import { WssMediaRelay } from './lib/wssMediaRelay';
import type {
  ActiveTab,
  AppNotification,
  CallRecordItem,
  ChatGroup,
  ChatMessage,
  FamilyGuardOverview,
  FriendRequestItem,
  GroupInvitationItem,
  HomeFeedItem,
  MessagePreviewMode,
  NotificationCategory,
  NotificationListResponse,
  NotificationSettings,
  PersonalizationSettings,
  PrivacyOverview,
  PublicUser,
  SecurityOverview,
  SelfUser,
  StorageDataSettings,
  StoryAuthorGroup,
  StoryItem,
  StoryReactionEvent,
  StoryViewerItem,
} from './types/app';

export default function App() {
  const [isAdminRoute, setIsAdminRoute] = useState(
    () => typeof window !== 'undefined' && window.location.pathname.startsWith('/admin')
  );

  useEffect(() => {
    const onPop = () => {
      setIsAdminRoute(window.location.pathname.startsWith('/admin'));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  if (isAdminRoute) {
    return (
      <AdminBuilderPage
        onBackToApp={() => {
          window.history.pushState({}, '', '/');
          setIsAdminRoute(false);
        }}
      />
    );
  }

  return (
    <MainEasyCallApp
      onOpenAdmin={() => {
        window.history.pushState({}, '', '/admin');
        setIsAdminRoute(true);
      }}
    />
  );
}

function MainEasyCallApp({ onOpenAdmin }: { onOpenAdmin: () => void }) {
  const [booting, setBooting] = useState(() => !loadCachedSelfProfile());
  const [sessionReconnectError, setSessionReconnectError] = useState<string | null>(null);
  const [user, setUser] = useState<SelfUser | null>(() => loadCachedSelfProfile());
  const [securityOverview, setSecurityOverview] = useState<SecurityOverview | null>(null);
  const [appLocked, setAppLocked] = useState<boolean>(() => {
    try {
      const cached = loadCachedSelfProfile();
      if (cached && typeof window !== 'undefined') {
        return window.localStorage.getItem(`easycall_lock_enabled_${cached.id}`) === '1';
      }
    } catch {
      // Ignore storage error
    }
    return false;
  });
  const [securityDeepLink, setSecurityDeepLink] = useState<'overview' | 'devices' | null>(null);
  const [familyOverview, setFamilyOverview] = useState<FamilyGuardOverview | null>(null);
  const [settingsSectionTarget, setSettingsSectionTarget] = useState<SettingsSectionTarget | null>(
    null
  );
  const [privacyOverview, setPrivacyOverview] = useState<PrivacyOverview | null>(null);
  const privacyOverviewRef = useRef<PrivacyOverview | null>(null);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings | null>(
    null
  );
  const notificationSettingsRef = useRef<NotificationSettings | null>(null);
  const [unreadByCategory, setUnreadByCategory] = useState<
    Record<'all' | NotificationCategory, number> | undefined
  >(undefined);
  const registeredTokenForUserRef = useRef<string | null>(null);
  const [hiddenChatsCount, setHiddenChatsCount] = useState<number>(0);
  const [hiddenUnlockToken, setHiddenUnlockToken] = useState<string | null>(null);
  const hiddenUnlockTokenRef = useRef<string | null>(null);
  const [privacyDeepLink, setPrivacyDeepLink] = useState<PrivacySubView | null>(null);
  const [storageSettings, setStorageSettings] = useState<StorageDataSettings | null>(null);
  const [mediaGalleryOpen, setMediaGalleryOpen] = useState(false);
  const [jumpToMessageId, setJumpToMessageId] = useState<string | null>(null);
  const [securityAlertBanner, setSecurityAlertBanner] = useState<{
    notificationId?: string;
    title: string;
    body: string;
    suspicious?: boolean;
  } | null>(null);
  const securityOverviewRef = useRef<SecurityOverview | null>(null);
  const sessionUnlockedRef = useRef<boolean>(false);
  const sessionRestoringRef = useRef<boolean>(false);
  const lastActivityAtRef = useRef<number>(Date.now());
  const hiddenAtRef = useRef<number | null>(null);
  const handleSessionResetRef = useRef<(clearHistoryToo: boolean) => void>(() => {});
  const [isAdminEligible, setIsAdminEligible] = useState(false);
  const [pendingUpdateBuildId, setPendingUpdateBuildId] = useState<string | null>(null);
  const [applyingOtaUpdate, setApplyingOtaUpdate] = useState(false);
  const [otaUpdateError, setOtaUpdateError] = useState<string | null>(null);
  const lastOtaCheckAtRef = useRef<number>(0);
  const [language, setLanguageState] = useState<string>(() => loadStoredLanguage() || 'en');
  const setLanguage = useCallback((nextLang: string) => {
    const normalized = nextLang === 'bn' || nextLang === 'ar' ? nextLang : 'en';
    setLanguageState(normalized);
    saveStoredLanguage(normalized);
  }, []);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    resolveSystemDarkPreference()
  );
  const [personalization, setPersonalization] = useState<PersonalizationSettings>(() =>
    loadStoredPersonalization()
  );
  const darkMode =
    personalization.themeMode === 'dark' ||
    (personalization.themeMode === 'system' && systemPrefersDark);

  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  const activeTabRef = useRef<ActiveTab>(activeTab);
  activeTabRef.current = activeTab;
  const lastPrimaryTabRef = useRef<'home' | 'contacts' | 'calls' | 'groups'>('home');
  const [subPage, setSubPage] = useState<'calls' | 'newContacts' | null>(null);
  const subPageRef = useRef<'calls' | 'newContacts' | null>(subPage);
  subPageRef.current = subPage;
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [profileInitialEditOpen, setProfileInitialEditOpen] = useState(false);
  const [newChatTrigger, setNewChatTrigger] = useState(0);
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [unreadByGroupId, setUnreadByGroupId] = useState<Record<string, number>>({});

  useEffect(() => {
    if (
      activeTab === 'home' ||
      activeTab === 'contacts' ||
      activeTab === 'calls' ||
      activeTab === 'groups'
    ) {
      lastPrimaryTabRef.current = activeTab;
    }
  }, [activeTab]);

  useEffect(() => {
    privacyOverviewRef.current = privacyOverview;
  }, [privacyOverview]);

  useEffect(() => {
    notificationSettingsRef.current = notificationSettings;
    if (notificationSettings) {
      syncNativeNotificationPrefs(notificationSettings as unknown as Record<string, unknown>);
    }
  }, [notificationSettings]);

  useEffect(() => {
    hiddenUnlockTokenRef.current = hiddenUnlockToken;
  }, [hiddenUnlockToken]);

  useEffect(() => {
    securityOverviewRef.current = securityOverview;
    if (securityOverview && !securityOverview.passcodeEnabled) {
      setHiddenUnlockToken(null);
    }
    if (user && securityOverview) {
      try {
        window.localStorage.setItem(
          `easycall_lock_enabled_${user.id}`,
          securityOverview.passcodeEnabled ? '1' : '0'
        );
      } catch {
        // Ignore storage errors
      }
    }
  }, [securityOverview, user]);

  const [homeFeed, setHomeFeed] = useState<HomeFeedItem[]>(() => {
    const cached = loadCachedSelfProfile();
    return cached ? loadLocalHistory(cached.phoneE164).homeFeed : [];
  });
  const [friendsList, setFriendsList] = useState<PublicUser[]>(() => {
    const cached = loadCachedSelfProfile();
    return cached ? loadLocalHistory(cached.phoneE164).friendsList : [];
  });
  const [calls, setCalls] = useState<CallRecordItem[]>(() => {
    const cached = loadCachedSelfProfile();
    return cached ? loadLocalHistory(cached.phoneE164).calls : [];
  });
  const [myStories, setMyStories] = useState<StoryItem[]>([]);
  const [storyGroups, setStoryGroups] = useState<StoryAuthorGroup[]>([]);
  const [lastStoryReaction, setLastStoryReaction] = useState<StoryReactionEvent | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [incomingRequests, setIncomingRequests] = useState<FriendRequestItem[]>([]);
  const [outgoingRequests, setOutgoingRequests] = useState<FriendRequestItem[]>([]);

  const [qrOpen, setQrOpen] = useState(false);
  const [qrInitialTab, setQrInitialTab] = useState<'my' | 'scan'>('my');
  const [storyCreatorOpen, setStoryCreatorOpen] = useState(false);
  const [storyViewerTarget, setStoryViewerTarget] = useState<'self' | string | null>(null);
  const [storyViewerScope, setStoryViewerScope] = useState<'self' | 'friends' | 'fof'>('friends');
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [activeChatFriend, setActiveChatFriend] = useState<PublicUser | null>(null);
  const activeChatFriendRef = useRef<PublicUser | null>(null);
  useEffect(() => {
    activeChatFriendRef.current = activeChatFriend;
  }, [activeChatFriend]);
  const [chatGroups, setChatGroups] = useState<ChatGroup[]>([]);
  const chatGroupsRef = useRef<ChatGroup[]>(chatGroups);
  useEffect(() => {
    chatGroupsRef.current = chatGroups;
  }, [chatGroups]);
  const [groupInvitations, setGroupInvitations] = useState<GroupInvitationItem[]>([]);
  const [initialGroupInviteToken, setInitialGroupInviteToken] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const tok = new URLSearchParams(window.location.search).get('groupInvite');
    return tok && tok.trim() ? tok.trim() : null;
  });
  const [initialProfileTarget, setInitialProfileTarget] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const target = new URLSearchParams(window.location.search).get('profile');
    return target && target.trim() ? target.trim() : null;
  });
  const [activeChatGroup, setActiveChatGroup] = useState<ChatGroup | null>(null);
  const activeChatGroupIdRef = useRef<string | null>(null);
  useEffect(() => {
    activeChatGroupIdRef.current = activeChatGroup?.id || null;
  }, [activeChatGroup]);
  const [groupInfoTarget, setGroupInfoTarget] = useState<ChatGroup | null>(null);
  const [groupCreatorOpen, setGroupCreatorOpen] = useState(false);
  const [photoPreview, setPhotoPreview] = useState<PhotoViewerTarget | null>(null);
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([]);
  const [typingByUserId, setTypingByUserId] = useState<Record<string, boolean>>({});
  const typingTimersRef = useRef<Record<string, number>>({});
  const [groupTypingByGroupId, setGroupTypingByGroupId] = useState<
    Record<string, Record<string, string>>
  >({});
  const groupTypingTimersRef = useRef<Record<string, number>>({});
  const [lastChatStatusEvent, setLastChatStatusEvent] = useState<{
    peerId: string;
    status: 'delivered' | 'read';
    messageIds: string[];
    seq: number;
  } | null>(null);
  const [incomingMsgToast, setIncomingMsgToast] = useState<{
    id: string;
    sender: PublicUser;
    actionPeer?: PublicUser;
    isHidden?: boolean;
    group?: ChatGroup | null;
    preview: string;
  } | null>(null);
  const msgToastTimerRef = useRef<number | null>(null);
  const notifiedMessageIdsRef = useRef<Set<string>>(new Set());
  const homeFeedRef = useRef<HomeFeedItem[]>(homeFeed);
  useEffect(() => {
    homeFeedRef.current = homeFeed;
  }, [homeFeed]);
  const friendsListRef = useRef<PublicUser[]>(friendsList);
  useEffect(() => {
    friendsListRef.current = friendsList;
  }, [friendsList]);
  const openChatWithPeerRef = useRef<(peer: PublicUser) => void>(() => {});
  const openGroupChatRef = useRef<(group: ChatGroup) => void>(() => {});
  const [nativeDisplayStatus, setNativeDisplayStatus] = useState<NativeCallDisplayStatus>(() =>
    getNativeCallDisplayStatus()
  );
  const [callPermModalOpen, setCallPermModalOpen] = useState(false);
  const [contactSyncPromptOpen, setContactSyncPromptOpen] = useState(false);
  const [profileModalTarget, setProfileModalTarget] = useState<{
    userId: string;
    initialUser: PublicUser | null;
  } | null>(null);
  const callPermCheckedKeyRef = useRef<string | null>(null);
  const callPermSessionDismissedRef = useRef<boolean>(false);
  const locallyViewedStoryIdsRef = useRef<Set<string>>(new Set());
  const justAuthenticatedRef = useRef<boolean>(false);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const contactsSyncedUserIdRef = useRef<string | null>(null);
  const historyRestoredPhoneRef = useRef<string | null>(null);
  const blockedIdsRef = useRef<Set<string>>(new Set());
  const lastForegroundRefreshRef = useRef<number>(0);
  const lastContactsSyncAtRef = useRef<number>(0);

  // WebRTC & Signaling State
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingOfferRef = useRef<{ callId: string; fromUserId: string; sdp: RTCSessionDescriptionInit } | null>(null);
  const callSessionRef = useRef<ActiveCallSession | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: 'stun:stun.l.google.com:19302' }]);
  const relayRef = useRef<WssMediaRelay | null>(null);
  const relayFallbackTimerRef = useRef<number | null>(null);
  const relayActiveRef = useRef(false);
  const pendingAcceptCallIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? (() => {
          const params = new URLSearchParams(window.location.search);
          const cid = params.get('incomingCallId')?.trim() || '';
          const act = params.get('callAction')?.trim() || '';
          return cid && act === 'accept' ? cid : null;
        })()
      : null
  );
  const pendingDeclineCallIdRef = useRef<string | null>(
    typeof window !== 'undefined'
      ? (() => {
          const params = new URLSearchParams(window.location.search);
          const cid = params.get('incomingCallId')?.trim() || '';
          const act = params.get('callAction')?.trim() || '';
          return cid && act === 'decline' ? cid : null;
        })()
      : null
  );
  const reconnectWsRef = useRef<(() => void) | null>(null);
  const lastPongAtRef = useRef<number>(Date.now());
  const pongCheckTimerRef = useRef<number | null>(null);
  const acceptIncomingCallRef = useRef<(explicitSession?: ActiveCallSession) => Promise<void>>(async () => {});
  const pendingOutIceRef = useRef<
    Array<{ callId: string; targetUserId: string; candidate: RTCIceCandidateInit }>
  >([]);
  const mutedRef = useRef(false);
  const cameraOffRef = useRef(false);
  const speakerOnRef = useRef(false);
  const dataSaverRef = useRef(false);
  const handledCallIdsRef = useRef<Set<string>>(new Set());
  const cancelledPendingOutgoingRef = useRef(false);
  const stopRingFollowupTimerRef = useRef<number | null>(null);
  const hadCallSessionRef = useRef(false);

  const [callSession, setCallSession] = useState<ActiveCallSession | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [relayVideoFrame, setRelayVideoFrame] = useState<string | null>(null);
  const [relayActive, setRelayActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [speakerOn, setSpeakerOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [callDurationSec, setCallDurationSec] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [callNotice, setCallNotice] = useState<string | null>(null);
  const [wsConnected, setWsConnected] = useState(false);

  const t = useCallback((key: TranslationKeys) => translate(language, key), [language]);

  // Track system dark preference when themeMode is 'system'
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Apply Dark Mode, Accent Color, and Font Scale on <html> + persist locally
  useEffect(() => {
    applyPersonalizationToDom(personalization, systemPrefersDark);
    saveStoredPersonalization(personalization);
  }, [personalization, systemPrefersDark]);

  const handleToggleDarkMode = useCallback(() => {
    const nextMode = darkMode ? 'light' : 'dark';
    setPersonalization((prev) => ({
      ...prev,
      themeMode: nextMode,
      updatedAt: Date.now(),
    }));
    if (getAuthToken()) {
      void apiFetch<{ ok: boolean; personalization: PersonalizationSettings }>(
        '/api/personalization',
        {
          method: 'PATCH',
          body: JSON.stringify({ themeMode: nextMode }),
        }
      )
        .then((res) => {
          if (res?.personalization) {
            setPersonalization(normalizePersonalization(res.personalization));
          }
        })
        .catch(() => {});
    }
  }, [darkMode]);

  // Apply Language & RTL/LTR direction on <html>
  useEffect(() => {
    const meta = getLanguageMeta(language);
    document.documentElement.lang = meta.code;
    document.documentElement.dir = meta.dir;
  }, [language]);

  // Track real network connectivity (verify against /api/health so Android WebView doesn't get stuck offline)
  useEffect(() => {
    let cancelled = false;
    const probeServer = async () => {
      try {
        await initApiConfig();
        const res = await fetch(resolveApiUrl('/api/health'), { cache: 'no-store' });
        if (!cancelled && res.ok) {
          setIsOnline(true);
        }
      } catch {
        // Leave current state
      }
    };
    const up = () => {
      setIsOnline(true);
      probeServer();
    };
    const down = () => {
      setIsOnline(false);
      window.setTimeout(probeServer, 1200);
    };
    window.addEventListener('online', up);
    window.addEventListener('offline', down);
    window.addEventListener('easycall:resume', up);
    window.addEventListener('focus', probeServer);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      probeServer();
    }
    return () => {
      cancelled = true;
      window.removeEventListener('online', up);
      window.removeEventListener('offline', down);
      window.removeEventListener('easycall:resume', up);
      window.removeEventListener('focus', probeServer);
    };
  }, []);

  // Silent background check for newly deployed OTA updates on app launch & resume
  useEffect(() => {
    let cancelled = false;
    const runOtaCheck = async (force = false) => {
      if (applyingOtaUpdate) return;
      const now = Date.now();
      if (!force && now - lastOtaCheckAtRef.current < 60_000) return;
      lastOtaCheckAtRef.current = now;
      const result = await checkForLiveOtaUpdate();
      if (!cancelled) {
        if (result.available && result.buildId) {
          setPendingUpdateBuildId(result.buildId);
          setOtaUpdateError(null);
        } else {
          setPendingUpdateBuildId(null);
        }
      }
    };

    void runOtaCheck(true);

    const onResumeCheck = () => {
      if (document.visibilityState === 'hidden') return;
      void runOtaCheck(false);
    };
    window.addEventListener('easycall:resume', onResumeCheck);
    window.addEventListener('visibilitychange', onResumeCheck);
    window.addEventListener('online', onResumeCheck);
    return () => {
      cancelled = true;
      window.removeEventListener('easycall:resume', onResumeCheck);
      window.removeEventListener('visibilitychange', onResumeCheck);
      window.removeEventListener('online', onResumeCheck);
    };
  }, [applyingOtaUpdate]);

  const handleApplyOtaUpdate = useCallback(async () => {
    if (!pendingUpdateBuildId || applyingOtaUpdate) return;
    setApplyingOtaUpdate(true);
    setOtaUpdateError(null);
    try {
      await applyLiveOtaUpdate(pendingUpdateBuildId);
    } catch (err) {
      setApplyingOtaUpdate(false);
      setOtaUpdateError(err instanceof Error ? err.message : 'Update failed. Please retry.');
    }
  }, [pendingUpdateBuildId, applyingOtaUpdate]);

  const handleDismissOtaUpdate = useCallback(() => {
    if (pendingUpdateBuildId) {
      dismissOtaUpdateForSession(pendingUpdateBuildId);
    }
    setPendingUpdateBuildId(null);
    setOtaUpdateError(null);
  }, [pendingUpdateBuildId]);

  const handleDismissCallPermModal = useCallback(() => {
    setCallPermModalOpen(false);
    const latest = getNativeCallDisplayStatus();
    if (!hasMissingRequiredCallPermissions(latest)) {
      try {
        const buildKey = getActiveBuildId() || '1';
        window.localStorage.setItem(`easycall_req_perms_granted_${buildKey}`, '1');
      } catch {
        // Ignore storage errors
      }
    } else {
      callPermSessionDismissedRef.current = true;
    }
  }, []);

  // Automatically check notification & full-screen intent permissions on app open
  useEffect(() => {
    if (!user || booting || sessionReconnectError || pendingUpdateBuildId) {
      return;
    }

    const buildKey = getActiveBuildId() || '1';
    const checkKey = `${user.id}:${buildKey}`;
    let timer: number | null = null;

    const statusNow = getNativeCallDisplayStatus();
    setNativeDisplayStatus(statusNow);

    const needsPermOrApkUpdate =
      hasMissingRequiredCallPermissions(statusNow) || isOutdatedNativeApk();

    if (!needsPermOrApkUpdate) {
      try {
        window.localStorage.setItem(`easycall_req_perms_granted_${buildKey}`, '1');
      } catch {
        // Ignore storage errors
      }
      return;
    }

    if (
      needsPermOrApkUpdate &&
      callPermCheckedKeyRef.current !== checkKey &&
      !callPermSessionDismissedRef.current
    ) {
      callPermCheckedKeyRef.current = checkKey;
      timer = window.setTimeout(() => {
        const latest = getNativeCallDisplayStatus();
        setNativeDisplayStatus(latest);
        if (
          (hasMissingRequiredCallPermissions(latest) || isOutdatedNativeApk()) &&
          !callSessionRef.current
        ) {
          setCallPermModalOpen(true);
        } else if (!hasMissingRequiredCallPermissions(latest) && !isOutdatedNativeApk()) {
          try {
            window.localStorage.setItem(`easycall_req_perms_granted_${buildKey}`, '1');
          } catch {
            // Ignore storage errors
          }
        }
      }, 650);
    }

    return () => {
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [user, booting, sessionReconnectError, pendingUpdateBuildId]);

  // Prompt once after login/registration to sync phone contacts when automatic native sync is unavailable or ungranted
  useEffect(() => {
    if (
      !user ||
      booting ||
      sessionReconnectError ||
      pendingUpdateBuildId ||
      callPermModalOpen ||
      user.autoContactSync === false
    ) {
      return;
    }

    const storageKey = `easycall_contact_prompt_${user.id}`;
    let storedState = '';
    try {
      storedState = window.localStorage.getItem(storageKey) || '';
    } catch {
      storedState = '';
    }
    if (storedState) return;

    const timer = window.setTimeout(() => {
      if (callSessionRef.current) return;
      if (hasNativeAndroidBridge()) {
        const nativeContacts = getNativeDeviceContactsWithNames();
        if (nativeContacts.length > 0) {
          try {
            window.localStorage.setItem(storageKey, 'native_synced');
          } catch {
            // Ignore storage errors
          }
          return;
        }
        setContactSyncPromptOpen(true);
        return;
      }

      if (justAuthenticatedRef.current || !storedState) {
        justAuthenticatedRef.current = false;
        setContactSyncPromptOpen(true);
      }
    }, 950);

    return () => {
      window.clearTimeout(timer);
    };
  }, [user, booting, sessionReconnectError, pendingUpdateBuildId, callPermModalOpen]);

  // Keep call-display permission status live when returning from Android Settings
  useEffect(() => {
    if (!user) return;
    let closeTimer: number | null = null;

    const refreshPermStatus = () => {
      if (document.visibilityState === 'hidden') return;
      const latest = getNativeCallDisplayStatus();
      setNativeDisplayStatus(latest);
      if (!hasMissingRequiredCallPermissions(latest)) {
        try {
          const buildKey = getActiveBuildId() || '1';
          window.localStorage.setItem(`easycall_req_perms_granted_${buildKey}`, '1');
        } catch {
          // Ignore storage errors
        }
        if (callPermModalOpen) {
          if (closeTimer !== null) window.clearTimeout(closeTimer);
          closeTimer = window.setTimeout(() => {
            setCallPermModalOpen(false);
          }, 900);
        }
      }
    };

    window.addEventListener('easycall:resume', refreshPermStatus);
    window.addEventListener('easycall:permissions-updated', refreshPermStatus);
    window.addEventListener('focus', refreshPermStatus);
    document.addEventListener('visibilitychange', refreshPermStatus);
    return () => {
      if (closeTimer !== null) window.clearTimeout(closeTimer);
      window.removeEventListener('easycall:resume', refreshPermStatus);
      window.removeEventListener('easycall:permissions-updated', refreshPermStatus);
      window.removeEventListener('focus', refreshPermStatus);
      document.removeEventListener('visibilitychange', refreshPermStatus);
    };
  }, [user, callPermModalOpen]);

  useEffect(() => {
    if (wsConnected) {
      setIsOnline(true);
    }
  }, [wsConnected]);

  // Sync callSessionRef & active duration timer
  useEffect(() => {
    callSessionRef.current = callSession;
    if (!callSession || callSession.phase !== 'connected') {
      if (!callSession) setCallDurationSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setCallDurationSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [callSession]);

  const refreshSecurityOverview = useCallback(
    async (applyLockGateOnBoot = false) => {
      const tokenAtStart = getAuthToken();
      try {
        const res = await apiFetch<{ overview: SecurityOverview }>('/api/security/overview', {
          maxRetries: 1,
          timeoutMs: 8000,
        });
        setSecurityOverview(res.overview);
        if (!res.overview.passcodeEnabled) {
          setAppLocked(false);
        } else if (applyLockGateOnBoot && !sessionUnlockedRef.current && !justAuthenticatedRef.current) {
          setAppLocked(true);
        }
      } catch (err) {
        if (err instanceof ApiRequestError && err.accountDeleted) {
          handleSessionResetRef.current(true);
        } else if (
          err instanceof ApiRequestError &&
          err.sessionInvalid &&
          !sessionRestoringRef.current &&
          getAuthToken() === tokenAtStart
        ) {
          void restoreSessionRef.current();
        }
      }
    },
    []
  );

  const refreshFamilyOverview = useCallback(async () => {
    try {
      const ov = await apiFetch<FamilyGuardOverview>('/api/family/overview', {
        maxRetries: 1,
        timeoutMs: 8000,
      });
      setFamilyOverview(ov);
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const refreshPrivacyOverview = useCallback(async () => {
    try {
      const res = await apiFetch<{ overview: PrivacyOverview }>('/api/privacy/overview', {
        maxRetries: 1,
        timeoutMs: 8000,
      });
      if (res?.overview) {
        setPrivacyOverview(res.overview);
        if (typeof res.overview.hiddenChatsCount === 'number') {
          setHiddenChatsCount(res.overview.hiddenChatsCount);
        }
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const refreshNotificationSettings = useCallback(async () => {
    try {
      const res = await apiFetch<{ settings: NotificationSettings }>('/api/notifications/settings', {
        maxRetries: 1,
        timeoutMs: 8000,
      });
      if (res?.settings) {
        setNotificationSettings(res.settings);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const refreshPersonalization = useCallback(async () => {
    try {
      const res = await apiFetch<{ personalization: PersonalizationSettings }>(
        '/api/personalization',
        {
          maxRetries: 1,
          timeoutMs: 8000,
        }
      );
      if (res?.personalization) {
        setPersonalization(normalizePersonalization(res.personalization));
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const refreshStorageSettings = useCallback(async () => {
    try {
      const res = await apiFetch<{ settings: StorageDataSettings }>('/api/storage/settings', {
        maxRetries: 1,
        timeoutMs: 8000,
      });
      if (res?.settings) {
        setStorageSettings(res.settings);
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  const restoreSession = useCallback(async () => {
    sessionRestoringRef.current = true;
    setSessionReconnectError(null);
    await initApiConfig();
    apiFetch<{ iceServers: RTCIceServer[] }>('/api/rtc-config')
      .then((res) => {
        if (Array.isArray(res.iceServers) && res.iceServers.length > 0) {
          iceServersRef.current = res.iceServers;
        }
      })
      .catch(() => {});

    const tokenAtStart = getAuthToken();
    try {
      const hasCached = Boolean(loadCachedSelfProfile());
      let res: { user: SelfUser; token?: string };
      try {
        res = await apiFetch<{ user: SelfUser; token?: string }>('/api/users/me', {
          maxRetries: hasCached ? 2 : 3,
          timeoutMs: 9000,
        });
      } catch (firstErr) {
        let retryTok = getAuthToken();
        if (!retryTok || retryTok === tokenAtStart) {
          const nativeTok = hasNativeAndroidBridge() ? getNativeSessionAuth() : '';
          if (nativeTok && nativeTok !== tokenAtStart) {
            retryTok = nativeTok;
          } else {
            const idbTok = await readTokenFromIdb();
            if (idbTok && idbTok !== tokenAtStart) {
              retryTok = idbTok;
            }
          }
        }
        if (
          firstErr instanceof ApiRequestError &&
          firstErr.sessionInvalid &&
          !firstErr.accountDeleted &&
          retryTok &&
          retryTok !== tokenAtStart
        ) {
          setAuthToken(retryTok);
          res = await apiFetch<{ user: SelfUser; token?: string }>('/api/users/me', {
            maxRetries: 1,
            timeoutMs: 9000,
          });
        } else {
          throw firstErr;
        }
      }
      const resolvedTok = res.token || getAuthToken();
      if (res.token) {
        setAuthToken(res.token, res.user.id);
      }
      if (resolvedTok) {
        const apiBase = resolveApiUrl('');
        if (/^https?:\/\//i.test(apiBase)) {
          syncNativeSessionAuth(apiBase, resolvedTok, res.user.id);
        }
      }
      saveCachedSelfProfile(res.user);
      setSessionReconnectError(null);
      setUser(res.user);
      setLanguage(res.user.language || loadStoredLanguage() || 'en');
      await Promise.all([
        refreshSecurityOverview(true),
        refreshFamilyOverview(),
        refreshPrivacyOverview(),
        refreshNotificationSettings(),
        refreshPersonalization(),
      ]);
    } catch (err) {
      if (err instanceof ApiRequestError && (err.accountDeleted || err.sessionInvalid)) {
        clearCachedSelfProfile();
        clearNativeSessionAuth();
        setAuthToken(null);
        setUser(null);
        setAppLocked(false);
        setSecurityOverview(null);
        setFamilyOverview(null);
        setPrivacyOverview(null);
        setNotificationSettings(null);
        setUnreadByCategory(undefined);
        setHiddenChatsCount(0);
        setHiddenUnlockToken(null);
        setSessionReconnectError(null);
      } else if (!loadCachedSelfProfile() && getAuthToken()) {
        setSessionReconnectError(
          err instanceof Error ? err.message : 'Unable to reach EASY CALL server.'
        );
      }
    } finally {
      sessionRestoringRef.current = false;
      setBooting(false);
    }
  }, [
    refreshSecurityOverview,
    refreshFamilyOverview,
    refreshPrivacyOverview,
    refreshNotificationSettings,
    refreshPersonalization,
    setLanguage,
  ]);

  const restoreSessionRef = useRef<() => Promise<void>>(async () => {});
  restoreSessionRef.current = restoreSession;

  // Load ICE servers & attempt persistent session restore on launch
  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  // If launch hit a temporary network / cold-start timeout while token is saved, auto-retry on resume
  useEffect(() => {
    if (user || !sessionReconnectError) return;
    const retry = () => {
      if (getAuthToken()) {
        void restoreSession();
      }
    };
    window.addEventListener('online', retry);
    window.addEventListener('easycall:resume', retry);
    window.addEventListener('focus', retry);
    return () => {
      window.removeEventListener('online', retry);
      window.removeEventListener('easycall:resume', retry);
      window.removeEventListener('focus', retry);
    };
  }, [user, sessionReconnectError, restoreSession]);

  useEffect(() => {
    if (user && initialGroupInviteToken) {
      setSubPage(null);
      setActiveTab('groups');
    }
  }, [user, initialGroupInviteToken]);

  useEffect(() => {
    if (!user || !initialProfileTarget) return;
    setProfileModalTarget({ userId: initialProfileTarget, initialUser: null });
    setInitialProfileTarget(null);
    if (typeof window !== 'undefined' && window.location.search.includes('profile=')) {
      const url = new URL(window.location.href);
      url.searchParams.delete('profile');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  }, [user, initialProfileTarget]);

  const refreshAllData = useCallback(async () => {
    if (!user) return;
    const tokenAtStart = getAuthToken();
    try {
      const [
        feedRes,
        friendsRes,
        callRes,
        notifRes,
        reqRes,
        snapRes,
        storiesRes,
        blocksRes,
        groupsRes,
        groupInvitesRes,
        storageSettingsRes,
      ] = await Promise.all([
        apiFetch<{ items: HomeFeedItem[]; hiddenChatsCount?: number }>('/api/home-feed'),
        apiFetch<{ friends: PublicUser[] }>('/api/friends'),
        apiFetch<{ calls: CallRecordItem[] }>('/api/calls'),
        apiFetch<NotificationListResponse>('/api/notifications?limit=150'),
        apiFetch<{ incoming: FriendRequestItem[]; outgoing?: FriendRequestItem[] }>(
          '/api/friend-requests'
        ),
        apiFetch<{ threads: Record<string, StoredThread> }>('/api/history/snapshot').catch(
          () => ({
            threads: {} as Record<string, StoredThread>,
          })
        ),
        apiFetch<{ myStories: StoryItem[]; groups: StoryAuthorGroup[] }>('/api/stories').catch(
          () => ({
            myStories: [] as StoryItem[],
            groups: [] as StoryAuthorGroup[],
          })
        ),
        apiFetch<{ blocked: PublicUser[] }>('/api/blocks').catch(() => ({
          blocked: [] as PublicUser[],
        })),
        apiFetch<{ groups: ChatGroup[] }>('/api/groups').catch(() => ({
          groups: [] as ChatGroup[],
        })),
        apiFetch<{ invitations: GroupInvitationItem[] }>('/api/group-invitations').catch(() => ({
          invitations: [] as GroupInvitationItem[],
        })),
        apiFetch<{ settings: StorageDataSettings }>('/api/storage/settings').catch(() => ({
          settings: null as StorageDataSettings | null,
        })),
      ]);
      if (storageSettingsRes?.settings) {
        setStorageSettings(storageSettingsRes.settings);
      }

      const nextBlocked = new Set((blocksRes.blocked || []).map((b) => b.id));
      for (const c of callRes.calls || []) {
        if (c.canCallback === false && c.peerId) {
          nextBlocked.add(c.peerId);
        }
      }
      blockedIdsRef.current = nextBlocked;

      const srvHiddenCount =
        typeof feedRes.hiddenChatsCount === 'number' ? feedRes.hiddenChatsCount : 0;
      setHiddenChatsCount(srvHiddenCount);
      const srvFeedPeerIds = new Set((feedRes.items || []).map((item) => item.peer.id));
      const srvFeedPeerPhones = new Set(
        (feedRes.items || []).map((item) => item.peer.phoneE164).filter(Boolean)
      );

      const bestLocal = await loadBestLocalHistory(user.phoneE164);
      const localSnap = migrateSelfUserId(bestLocal, user.id);
      const filteredLocalFeed = localSnap.homeFeed.filter((item) => {
        if (nextBlocked.has(item.peer.id)) return false;
        if (
          srvHiddenCount > 0 &&
          !srvFeedPeerIds.has(item.peer.id) &&
          (!item.peer.phoneE164 || !srvFeedPeerPhones.has(item.peer.phoneE164))
        ) {
          return false;
        }
        return true;
      });
      const filteredLocalFriends = localSnap.friendsList.filter((f) => !nextBlocked.has(f.id));
      const mergedFeed = mergeHomeFeed(feedRes.items || [], filteredLocalFeed);
      const mergedFriends = mergeFriends(friendsRes.friends || [], filteredLocalFriends);
      const mergedCalls = mergeCalls(callRes.calls || [], localSnap.calls).map((c) =>
        nextBlocked.has(c.peerId) ? { ...c, canCallback: false } : c
      );

      const mergedThreads: Record<string, StoredThread> = { ...localSnap.threads };
      if (snapRes?.threads && typeof snapRes.threads === 'object') {
        for (const [peerKey, srvThread] of Object.entries(snapRes.threads)) {
          if (!srvThread || !Array.isArray(srvThread.messages)) continue;
          const prevThread = mergedThreads[peerKey] || mergedThreads[srvThread.peerId];
          const oldPeerId = prevThread?.peerId;
          const nextPeerId = srvThread.peerId;
          const normalizedPrevMessages =
            prevThread?.messages && oldPeerId && nextPeerId && oldPeerId !== nextPeerId
              ? prevThread.messages.map((m) => ({
                  ...m,
                  senderId: m.senderId === oldPeerId ? nextPeerId : m.senderId,
                  receiverId: m.receiverId === oldPeerId ? nextPeerId : m.receiverId,
                }))
              : prevThread?.messages || [];
          mergedThreads[peerKey] = {
            peerId: nextPeerId,
            peerPhone: srvThread.peerPhone || peerKey,
            messages: mergeThreadMessages(srvThread.messages, normalizedPrevMessages),
          };
        }
      }
      if (srvHiddenCount > 0) {
        const srvThreadKeys = new Set(Object.keys(snapRes?.threads || {}));
        for (const [key, thread] of Object.entries(mergedThreads)) {
          if (key.startsWith('group:')) continue;
          if (
            !srvThreadKeys.has(key) &&
            (!thread?.peerId || !srvFeedPeerIds.has(thread.peerId)) &&
            (!thread?.peerPhone || !srvFeedPeerPhones.has(thread.peerPhone))
          ) {
            delete mergedThreads[key];
          }
        }
      }

      const nowTs = Date.now();
      const loadedGroups = groupsRes.groups || [];
      setHomeFeed(mergedFeed);
      setFriendsList(mergedFriends);
      setCalls(mergedCalls);
      setMyStories(pruneExpiredMyStories(storiesRes.myStories || [], nowTs));
      const nextStoryGroups = pruneExpiredStoryGroups(storiesRes.groups || [], nowTs).map(
        (grp) => {
          const nextStories = grp.stories.map((st) =>
            st.viewedByMe || locallyViewedStoryIdsRef.current.has(st.id)
              ? { ...st, viewedByMe: true }
              : st
          );
          return {
            ...grp,
            stories: nextStories,
            hasUnviewed: nextStories.some((st) => !st.viewedByMe),
          };
        }
      );
      setStoryGroups(nextStoryGroups);
      setNotifications(notifRes.notifications || []);
      setUnreadByCategory(notifRes.unreadByCategory);
      setIncomingRequests(reqRes.incoming || []);
      setOutgoingRequests(reqRes.outgoing || []);
      setChatGroups(loadedGroups);
      setGroupInvitations(groupInvitesRes.invitations || []);
      setActiveChatGroup((prev) =>
        prev ? loadedGroups.find((g) => g.id === prev.id) || null : null
      );
      setGroupInfoTarget((prev) =>
        prev ? loadedGroups.find((g) => g.id === prev.id) || null : null
      );
      const nextUnreadByGroup: Record<string, number> = {};
      for (const g of loadedGroups) {
        if (activeChatGroupIdRef.current === g.id) continue;
        if (typeof g.unreadCount === 'number' && g.unreadCount > 0) {
          nextUnreadByGroup[g.id] = g.unreadCount;
        }
      }
      setUnreadByGroupId(nextUnreadByGroup);

      saveLocalHistory({
        selfUserId: user.id,
        knownSelfIds: Array.from(new Set([...(localSnap.knownSelfIds || []), user.id])),
        selfProfileSummary: {
          displayName: user.displayName || localSnap.selfProfileSummary?.displayName || '',
          bio: user.bio || localSnap.selfProfileSummary?.bio || '',
        },
        phoneE164: user.phoneE164,
        homeFeed: mergedFeed,
        friendsList: mergedFriends,
        calls: mergedCalls,
        threads: mergedThreads,
        updatedAt: Date.now(),
      });
    } catch (err) {
      if (err instanceof ApiRequestError && err.accountDeleted) {
        handleSessionResetRef.current(true);
      } else if (
        err instanceof ApiRequestError &&
        err.sessionInvalid &&
        !sessionRestoringRef.current &&
        getAuthToken() === tokenAtStart
      ) {
        void restoreSessionRef.current();
      }
      // Ignore transient refresh failure; keep any loaded local history intact
    }
  }, [user]);

  const respondFriendRequest = useCallback(
    async (requestId: string, action: 'accept' | 'reject') => {
      await apiFetch(`/api/friend-requests/${encodeURIComponent(requestId)}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      setIncomingRequests((prev) => prev.filter((r) => r.requestId !== requestId));
      await refreshAllData();
    },
    [refreshAllData]
  );

  const handleUserBlocked = useCallback(
    async (blockedUserId: string) => {
      if (!blockedUserId) return;
      blockedIdsRef.current.add(blockedUserId);
      setActiveChatFriend((prev) => (prev?.id === blockedUserId ? null : prev));
      setFriendsList((prev) => prev.filter((f) => f.id !== blockedUserId));
      setHomeFeed((prev) => prev.filter((item) => item.peer.id !== blockedUserId));
      setStoryGroups((prev) => prev.filter((g) => g.author.id !== blockedUserId));
      setLiveMessages((prev) =>
        prev.filter((m) => m.senderId !== blockedUserId && m.receiverId !== blockedUserId)
      );
      setCalls((prev) =>
        prev.map((c) => (c.peerId === blockedUserId ? { ...c, canCallback: false } : c))
      );
      if (user?.phoneE164) {
        removePeerFromLocalHistory(user.phoneE164, blockedUserId);
      }
      await refreshAllData();
    },
    [user?.phoneE164, refreshAllData]
  );

  const handleUserUnblocked = useCallback(
    async (unblockedUserId: string) => {
      if (!unblockedUserId) return;
      blockedIdsRef.current.delete(unblockedUserId);
      setCalls((prev) =>
        prev.map((c) => (c.peerId === unblockedUserId ? { ...c, canCallback: true } : c))
      );
      await refreshAllData();
    },
    [refreshAllData]
  );

  // Periodically prune expired stories & refresh stories/groups when app returns to foreground
  useEffect(() => {
    if (!user) return;
    const pruneExpired = () => {
      const now = Date.now();
      setMyStories((prev) => pruneExpiredMyStories(prev, now));
      setStoryGroups((prev) => pruneExpiredStoryGroups(prev, now));
    };

    const syncOnForeground = () => {
      pruneExpired();
      const now = Date.now();
      if (now - lastForegroundRefreshRef.current >= 3000) {
        lastForegroundRefreshRef.current = now;
        void refreshAllData();
        void refreshSecurityOverview(false);
        void refreshFamilyOverview();
        void refreshPrivacyOverview();
      }
      if (
        user.autoContactSync !== false &&
        hasNativeAndroidBridge() &&
        now - lastContactsSyncAtRef.current >= 60_000
      ) {
        const contacts = getNativeDeviceContactsWithNames();
        if (contacts.length > 0) {
          lastContactsSyncAtRef.current = now;
          apiFetch('/api/contacts/match', {
            method: 'POST',
            body: JSON.stringify({ contacts }),
          })
            .then(() => refreshAllData())
            .catch(() => {});
        }
      }
    };

    pruneExpired();
    const intervalId = window.setInterval(pruneExpired, 30_000);
    const onVisibilityOrResume = () => {
      if (document.visibilityState === 'visible') {
        syncOnForeground();
      }
    };
    const onPermissionsUpdated = () => {
      lastContactsSyncAtRef.current = 0;
      syncOnForeground();
    };
    window.addEventListener('focus', syncOnForeground);
    window.addEventListener('easycall:resume', syncOnForeground);
    window.addEventListener('easycall:permissions-updated', onPermissionsUpdated);
    document.addEventListener('visibilitychange', onVisibilityOrResume);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', syncOnForeground);
      window.removeEventListener('easycall:resume', syncOnForeground);
      window.removeEventListener('easycall:permissions-updated', onPermissionsUpdated);
      document.removeEventListener('visibilitychange', onVisibilityOrResume);
    };
  }, [user, refreshAllData, refreshSecurityOverview, refreshFamilyOverview, refreshPrivacyOverview]);

  // Phase 4: Auto-Lock inactivity & minimize / screen-off enforcement (never blocks active/incoming calls)
  useEffect(() => {
    if (!user) return;
    const markActivity = () => {
      lastActivityAtRef.current = Date.now();
    };
    const activityEvents = ['pointerdown', 'keydown', 'touchstart', 'scroll'] as const;
    for (const ev of activityEvents) {
      window.addEventListener(ev, markActivity, { passive: true });
    }

    const handleHidden = () => {
      const ov = securityOverviewRef.current;
      if (!ov?.passcodeEnabled) return;
      hiddenAtRef.current = Date.now();
      if ((ov.lockOnMinimize || ov.lockOnScreenOff || ov.autoLockSeconds === 0) && !callSessionRef.current) {
        sessionUnlockedRef.current = false;
        setHiddenUnlockToken(null);
        setAppLocked(true);
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        handleHidden();
      } else {
        const ov = securityOverviewRef.current;
        if (
          ov?.passcodeEnabled &&
          hiddenAtRef.current !== null &&
          ov.autoLockSeconds > 0 &&
          Date.now() - hiddenAtRef.current >= ov.autoLockSeconds * 1000 &&
          !callSessionRef.current
        ) {
          sessionUnlockedRef.current = false;
          setHiddenUnlockToken(null);
          setAppLocked(true);
        }
        hiddenAtRef.current = null;
        lastActivityAtRef.current = Date.now();
      }
    };

    const idleInterval = window.setInterval(() => {
      const ov = securityOverviewRef.current;
      if (!ov?.passcodeEnabled || appLocked || callSessionRef.current) return;
      if (
        ov.autoLockSeconds > 0 &&
        Date.now() - lastActivityAtRef.current >= ov.autoLockSeconds * 1000
      ) {
        sessionUnlockedRef.current = false;
        setHiddenUnlockToken(null);
        setAppLocked(true);
      }
    }, 2000);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', handleHidden);

    return () => {
      window.clearInterval(idleInterval);
      for (const ev of activityEvents) {
        window.removeEventListener(ev, markActivity);
      }
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', handleHidden);
    };
  }, [user, appLocked]);

  // Close StoryViewerModal automatically if its active target no longer has non-expired stories
  useEffect(() => {
    if (!storyViewerTarget) return;
    if (storyViewerTarget === 'self') {
      if (myStories.length === 0) setStoryViewerTarget(null);
      return;
    }
    const targetGroup = storyGroups.find((g) => g.author.id === storyViewerTarget);
    if (!targetGroup || targetGroup.stories.length === 0) {
      setStoryViewerTarget(null);
    }
  }, [storyViewerTarget, myStories, storyGroups]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    cameraOffRef.current = cameraOff;
  }, [cameraOff]);

  useEffect(() => {
    speakerOnRef.current = speakerOn;
  }, [speakerOn]);

  useEffect(() => {
    const onNativeAudioRoute = (ev: Event) => {
      const detail = (ev as CustomEvent<{ speakerOn?: boolean; route?: string }>).detail;
      if (!detail || typeof detail.speakerOn !== 'boolean') return;
      speakerOnRef.current = detail.speakerOn;
      setSpeakerOn(detail.speakerOn);
    };
    window.addEventListener('easycall:audio-route', onNativeAudioRoute);
    return () => window.removeEventListener('easycall:audio-route', onNativeAudioRoute);
  }, []);

  const syncNativeFcmDeviceToken = useCallback(async () => {
    if (!user || !hasNativeAndroidBridge()) return;
    const fcmToken = getNativeFcmToken();
    if (!fcmToken) return;
    const cacheKey = `${user.id}:${fcmToken}`;
    if (registeredTokenForUserRef.current === cacheKey) return;
    try {
      await apiFetch('/api/devices/token', {
        method: 'POST',
        body: JSON.stringify({
          platform: 'android',
          token: fcmToken,
        }),
      });
      registeredTokenForUserRef.current = cacheKey;
    } catch {
      // Retry automatically on next WS ready / resume
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      registeredTokenForUserRef.current = null;
      return;
    }
    void syncNativeFcmDeviceToken();
    const onFcmTokenUpdated = () => {
      registeredTokenForUserRef.current = null;
      void syncNativeFcmDeviceToken();
    };
    window.addEventListener('easycall:fcm-token', onFcmTokenUpdated);
    return () => window.removeEventListener('easycall:fcm-token', onFcmTokenUpdated);
  }, [user, syncNativeFcmDeviceToken]);

  const applyDefaultCallAudioRoute = useCallback(
    (callType: 'audio' | 'video', applyNative = false) => {
      const wantSpeaker = callType === 'video';
      speakerOnRef.current = wantSpeaker;
      setSpeakerOn(wantSpeaker);
      if (applyNative) {
        setNativeCallAudioMode(true, wantSpeaker);
      }
    },
    []
  );

  useEffect(() => {
    dataSaverRef.current = Boolean(user?.dataSaver);
  }, [user?.dataSaver]);

  useEffect(() => {
    if (user) {
      saveCachedSelfProfile(user);
      let activeLocalSnap = migrateSelfUserId(loadLocalHistory(user.phoneE164), user.id);
      if (activeLocalSnap.homeFeed.length > 0) setHomeFeed(activeLocalSnap.homeFeed);
      if (activeLocalSnap.friendsList.length > 0) setFriendsList(activeLocalSnap.friendsList);
      if (activeLocalSnap.calls.length > 0) setCalls(activeLocalSnap.calls);

      let cancelled = false;
      let contactsTimer: number | null = null;
      setNativeRingtone(getSelectedRingtoneId());

      void (async () => {
        await initApiConfig();
        if (cancelled) return;

        const bestSnap = await loadBestLocalHistory(user.phoneE164);
        if (cancelled) return;
        const migratedBest = migrateSelfUserId(bestSnap, user.id);
        const hasBestData =
          migratedBest.calls.length > 0 ||
          Object.keys(migratedBest.threads).length > 0 ||
          migratedBest.friendsList.length > 0 ||
          migratedBest.homeFeed.length > 0;
        if (hasBestData) {
          activeLocalSnap = migratedBest;
          saveLocalHistory({
            ...activeLocalSnap,
            selfUserId: user.id,
            selfProfileSummary: {
              displayName: user.displayName || activeLocalSnap.selfProfileSummary?.displayName || '',
              bio: user.bio || activeLocalSnap.selfProfileSummary?.bio || '',
            },
          });
          if (activeLocalSnap.homeFeed.length > 0) setHomeFeed(activeLocalSnap.homeFeed);
          if (activeLocalSnap.friendsList.length > 0) setFriendsList(activeLocalSnap.friendsList);
          if (activeLocalSnap.calls.length > 0) setCalls(activeLocalSnap.calls);
        }

        const activeTok = getAuthToken();
        if (activeTok) {
          const apiBase = resolveApiUrl('');
          if (/^https?:\/\//i.test(apiBase)) {
            syncNativeSessionAuth(apiBase, activeTok, user.id);
          }
        }

        if (historyRestoredPhoneRef.current !== user.phoneE164) {
          historyRestoredPhoneRef.current = user.phoneE164;
          const hasLocalData =
            activeLocalSnap.calls.length > 0 ||
            Object.keys(activeLocalSnap.threads).length > 0 ||
            activeLocalSnap.friendsList.length > 0 ||
            activeLocalSnap.homeFeed.length > 0;
          const payload = buildHistoryRestorePayload(activeLocalSnap, user.id);
          const restoreDisplayName =
            user.displayName || activeLocalSnap.selfProfileSummary?.displayName || '';
          const restoreBio = user.bio || activeLocalSnap.selfProfileSummary?.bio || '';
          if (
            (hasLocalData &&
              (payload.calls.length > 0 ||
                payload.messages.length > 0 ||
                payload.peers.length > 0)) ||
            Boolean(restoreDisplayName) ||
            Boolean(restoreBio)
          ) {
            try {
              await apiFetch<{ restoredCalls?: number; restoredMessages?: number }>(
                '/api/history/restore',
                {
                  method: 'POST',
                  timeoutMs: 10000,
                  body: JSON.stringify({
                    ...payload,
                    selfProfile: {
                      displayName: restoreDisplayName,
                      bio: restoreBio,
                    },
                  }),
                }
              );
              if (
                !cancelled &&
                ((!user.displayName && restoreDisplayName) || (!user.bio && restoreBio))
              ) {
                setUser((prev) =>
                  prev && prev.id === user.id
                    ? {
                        ...prev,
                        displayName: prev.displayName || restoreDisplayName,
                        bio: prev.bio || restoreBio,
                      }
                    : prev
                );
              }
            } catch {
              if (historyRestoredPhoneRef.current === user.phoneE164) {
                historyRestoredPhoneRef.current = null;
              }
            }
          }
        }

        if (!cancelled) {
          void refreshAllData();
        }

        if (
          user.autoContactSync !== false &&
          hasNativeAndroidBridge() &&
          contactsSyncedUserIdRef.current !== user.id
        ) {
          contactsTimer = window.setTimeout(() => {
            if (cancelled) return;
            const contacts = getNativeDeviceContactsWithNames();
            if (contacts.length > 0) {
              contactsSyncedUserIdRef.current = user.id;
              lastContactsSyncAtRef.current = Date.now();
              apiFetch('/api/contacts/match', {
                method: 'POST',
                body: JSON.stringify({ contacts }),
              })
                .then(() => refreshAllData())
                .catch(() => {
                  contactsSyncedUserIdRef.current = null;
                });
            }
          }, 700);
        }

        const tok = getAuthToken();
        fetch(resolveApiUrl('/api/admin/status'), {
          headers: tok ? { 'X-User-Token': tok } : {},
          credentials: 'include',
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((st) => {
            if (!cancelled && st) {
              setIsAdminEligible(Boolean(st.isAdminUser || st.authenticated));
            }
          })
          .catch(() => {});
      })();

      return () => {
        cancelled = true;
        if (contactsTimer !== null) window.clearTimeout(contactsTimer);
      };
    } else {
      contactsSyncedUserIdRef.current = null;
      historyRestoredPhoneRef.current = null;
      setIsAdminEligible(false);
    }
  }, [user, refreshAllData]);

  const stopAllRinging = useCallback((withNativeFollowup = true) => {
    ringtone.stop();
    stopNativeRinging();
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.getNotifications?.())
        .then((notifs) => {
          if (!Array.isArray(notifs)) return;
          for (const n of notifs) {
            if (typeof n.tag === 'string' && n.tag.startsWith('call-')) {
              n.close();
            }
          }
        })
        .catch(() => {});
    }
    if (stopRingFollowupTimerRef.current !== null) {
      window.clearTimeout(stopRingFollowupTimerRef.current);
      stopRingFollowupTimerRef.current = null;
    }
    if (withNativeFollowup) {
      stopRingFollowupTimerRef.current = window.setTimeout(() => {
        stopRingFollowupTimerRef.current = null;
        if (!callSessionRef.current || callSessionRef.current.phase !== 'ringing') {
          ringtone.stop();
          stopNativeRinging();
        }
      }, 350);
    }
  }, []);

  const markCallIdHandled = useCallback((callId: string | null | undefined) => {
    if (!callId || callId === 'pending') return;
    const set = handledCallIdsRef.current;
    set.add(callId);
    if (set.size > 100) {
      const oldest = set.values().next().value;
      if (oldest) set.delete(oldest);
    }
  }, []);

  const cleanupCallMedia = useCallback(() => {
    stopAllRinging(true);
    setNativeCallAudioMode(false, false);
    if (relayFallbackTimerRef.current !== null) {
      window.clearTimeout(relayFallbackTimerRef.current);
      relayFallbackTimerRef.current = null;
    }
    if (relayRef.current) {
      relayRef.current.stop();
      relayRef.current = null;
    }
    relayActiveRef.current = false;
    setRelayActive(false);
    pendingOutIceRef.current = [];
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((tr) => tr.stop());
      localStreamRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
    pendingOfferRef.current = null;
    callSessionRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setRelayVideoFrame(null);
    setCallSession(null);
    setMuted(false);
    setCameraOff(false);
    speakerOnRef.current = false;
    setSpeakerOn(false);
    setCallDurationSec(0);
    setMediaError(null);
  }, [stopAllRinging]);

  const checkPendingIncomingCall = useCallback(async () => {
    if (!user) return;
    const nativeAcceptId = consumeNativePendingAcceptCallId();
    if (nativeAcceptId) {
      pendingAcceptCallIdRef.current = nativeAcceptId;
    }

    const isHiddenInNativeApk =
      hasNativeAndroidBridge() &&
      (document.visibilityState === 'hidden' || document.hidden);

    if (callSessionRef.current) {
      if (
        pendingAcceptCallIdRef.current &&
        callSessionRef.current.callId === pendingAcceptCallIdRef.current &&
        callSessionRef.current.direction === 'incoming' &&
        callSessionRef.current.phase === 'ringing'
      ) {
        pendingAcceptCallIdRef.current = null;
        void acceptIncomingCallRef.current(callSessionRef.current);
        return;
      }
      if (
        !isHiddenInNativeApk &&
        callSessionRef.current.direction === 'incoming' &&
        callSessionRef.current.phase === 'ringing'
      ) {
        const currentCallId = callSessionRef.current.callId;
        try {
          const res = await apiFetch<{
            incoming: { callId: string } | null;
          }>('/api/calls/active-incoming');
          if (!res.incoming || res.incoming.callId !== currentCallId) {
            markCallIdHandled(currentCallId);
            cleanupCallMedia();
            return;
          }
          if (hasNativeAndroidBridge()) {
            stopNativeRinging();
            ringtone.startIncoming();
          }
        } catch {
          // Keep current session on transient network error
        }
      }
      return;
    }

    try {
      const res = await apiFetch<{
        incoming: {
          callId: string;
          callType: 'audio' | 'video';
          startedAt: number;
          caller: PublicUser;
        } | null;
      }>('/api/calls/active-incoming');
      if (res.incoming && !callSessionRef.current) {
        const inc = res.incoming;
        if (handledCallIdsRef.current.has(inc.callId)) {
          stopAllRinging(false);
          return;
        }
        const shouldAutoAccept = pendingAcceptCallIdRef.current === inc.callId;
        applyDefaultCallAudioRoute(inc.callType, shouldAutoAccept);
        if (shouldAutoAccept) {
          pendingAcceptCallIdRef.current = null;
          stopAllRinging(true);
        } else if (!isHiddenInNativeApk) {
          stopNativeRinging();
          ringtone.startIncoming();
        }
        const nextSession: ActiveCallSession = {
          callId: inc.callId,
          direction: 'incoming',
          callType: inc.callType,
          peer: inc.caller,
          phase: shouldAutoAccept ? 'connecting' : 'ringing',
          startedAt: inc.startedAt || Date.now(),
        };
        callSessionRef.current = nextSession;
        setCallSession(nextSession);
        if (shouldAutoAccept) {
          void acceptIncomingCallRef.current(nextSession);
        }
      }
    } catch {
      // Ignore transient check errors
    }
  }, [user, stopAllRinging, markCallIdHandled, cleanupCallMedia, applyDefaultCallAudioRoute]);

  useEffect(() => {
    if (!user) return;
    if (typeof window !== 'undefined' && window.location.search.includes('incomingCallId=')) {
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('incomingCallId');
        cleanUrl.searchParams.delete('callAction');
        window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
      } catch {
        // Ignore history errors
      }
    }
    if (pendingDeclineCallIdRef.current) {
      const declineId = pendingDeclineCallIdRef.current;
      pendingDeclineCallIdRef.current = null;
      markCallIdHandled(declineId);
      stopAllRinging(true);
      apiFetch(`/api/calls/${encodeURIComponent(declineId)}/decline`, { method: 'POST' }).catch(() => {});
    }
    if (
      !hasNativeAndroidBridge() &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      try {
        if (!window.localStorage.getItem('easycall_web_notif_prompted')) {
          window.localStorage.setItem('easycall_web_notif_prompted', '1');
          window.setTimeout(() => {
            Notification.requestPermission().catch(() => {});
          }, 1200);
        }
      } catch {
        // Ignore storage / Notification permission errors
      }
    }

    checkPendingIncomingCall();

    const verifyWsLiveness = () => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reconnectWsRef.current?.();
        return;
      }
      const probeSentAt = Date.now();
      try {
        ws.send(JSON.stringify({ type: 'ping' }));
      } catch {
        reconnectWsRef.current?.();
        return;
      }
      if (pongCheckTimerRef.current !== null) {
        window.clearTimeout(pongCheckTimerRef.current);
      }
      pongCheckTimerRef.current = window.setTimeout(() => {
        pongCheckTimerRef.current = null;
        if (lastPongAtRef.current < probeSentAt) {
          reconnectWsRef.current?.();
        }
      }, 1200);
    };

    const onNativeAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ action?: string; callId?: string }>).detail;
      if (detail?.action === 'accept' && detail.callId) {
        stopAllRinging(true);
        pendingAcceptCallIdRef.current = detail.callId;
        verifyWsLiveness();
        checkPendingIncomingCall();
      }
    };

    const onSwMessage = (ev: MessageEvent) => {
      const data = ev.data as { type?: string; action?: string; callId?: string } | undefined;
      if (!data || data.type !== 'easycall:sw-call-action' || !data.callId) return;
      if (data.action === 'accept') {
        stopAllRinging(true);
        pendingAcceptCallIdRef.current = data.callId;
        verifyWsLiveness();
        void checkPendingIncomingCall();
      } else if (data.action === 'decline') {
        stopAllRinging(true);
        markCallIdHandled(data.callId);
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'call:reject', callId: data.callId }));
        }
        apiFetch(`/api/calls/${encodeURIComponent(data.callId)}/decline`, { method: 'POST' }).catch(
          () => {}
        );
        if (callSessionRef.current?.callId === data.callId) {
          cleanupCallMedia();
        }
        refreshAllData();
      } else {
        verifyWsLiveness();
        void checkPendingIncomingCall();
      }
    };

    const reportWsPresence = (active: boolean) => {
      const ws = wsRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'presence:state', active }));
        } catch {
          // Ignore send failures
        }
      }
    };

    const onVisibleOrResume = () => {
      if (document.visibilityState !== 'hidden') {
        if (hasNativeAndroidBridge()) {
          const activeTok = getAuthToken();
          const apiBase = resolveApiUrl('');
          if (activeTok && /^https?:\/\//i.test(apiBase)) {
            syncNativeSessionAuth(apiBase, activeTok, user.id);
          }
          void syncNativeFcmDeviceToken();
        }
        reportWsPresence(true);
        verifyWsLiveness();
        refreshAllData();
        checkPendingIncomingCall();
      } else {
        reportWsPresence(false);
      }
    };

    const onPageHide = () => {
      reportWsPresence(false);
    };

    window.addEventListener('easycall:native-action', onNativeAction);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    window.addEventListener('easycall:resume', onVisibleOrResume);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibleOrResume);
    return () => {
      window.removeEventListener('easycall:native-action', onNativeAction);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
      window.removeEventListener('easycall:resume', onVisibleOrResume);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibleOrResume);
    };
  }, [
    user,
    refreshAllData,
    checkPendingIncomingCall,
    stopAllRinging,
    syncNativeFcmDeviceToken,
    markCallIdHandled,
    cleanupCallMedia,
  ]);

  useEffect(() => {
    if (callSession) {
      hadCallSessionRef.current = true;
      if (callSession.phase === 'connecting' || callSession.phase === 'connected') {
        stopAllRinging(false);
      }
    } else if (hadCallSessionRef.current) {
      hadCallSessionRef.current = false;
      stopAllRinging(true);
    }
  }, [callSession, stopAllRinging]);

  const acquireUserMedia = useCallback(
    async (callType: 'audio' | 'video', desiredFacing: 'user' | 'environment' = 'user') => {
      const lowBandwidth = Boolean(user?.dataSaver);
      const videoConstraints: MediaTrackConstraints | boolean =
        callType === 'video'
          ? {
              facingMode: desiredFacing,
              width: { ideal: lowBandwidth ? 320 : 1280 },
              height: { ideal: lowBandwidth ? 240 : 720 },
              frameRate: { ideal: lowBandwidth ? 15 : 30 },
            }
          : false;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            sampleRate: 48000,
            channelCount: 1,
          },
          video: videoConstraints,
        });
        localStreamRef.current = stream;
        setLocalStream(stream);
        setMediaError(null);
        return stream;
      } catch {
        // Fallback to basic audio constraints if custom sampleRate/camera constraints fail
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          localStreamRef.current = audioOnly;
          setLocalStream(audioOnly);
          if (callType === 'video') {
            setMediaError('Camera unavailable. Continuing with audio.');
          } else {
            setMediaError(null);
          }
          return audioOnly;
        } catch {
          // Fall through
        }
        setMediaError('Microphone/camera permission unavailable on this device.');
        return null;
      }
    },
    [user?.dataSaver]
  );

  const activateMediaRelay = useCallback(
    (callId: string, targetUserId: string, callType: 'audio' | 'video', notifyPeer = true) => {
      if (relayActiveRef.current || !callSessionRef.current || callSessionRef.current.callId !== callId) {
        return;
      }
      relayActiveRef.current = true;
      setRelayActive(true);
      if (relayFallbackTimerRef.current !== null) {
        window.clearTimeout(relayFallbackTimerRef.current);
        relayFallbackTimerRef.current = null;
      }
      ringtone.stop();
      stopNativeRinging();
      setNativeCallAudioMode(true, speakerOnRef.current);

      if (notifyPeer && wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'relay:activate',
            callId,
            targetUserId,
          })
        );
      }

      const relay = new WssMediaRelay();
      relayRef.current = relay;
      relay.start({
        localStream: localStreamRef.current,
        isVideo: callType === 'video',
        dataSaver: dataSaverRef.current,
        isMuted: () => mutedRef.current,
        isCameraOff: () => cameraOffRef.current,
        onSendAudio: (pcm, sr) => {
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: 'relay:audio',
                callId,
                targetUserId,
                sr,
                pcm,
              })
            );
          }
        },
        onSendVideo: (jpg) => {
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(
              JSON.stringify({
                type: 'relay:video',
                callId,
                targetUserId,
                jpg,
              })
            );
          }
        },
      });
      if (!hasNativeAndroidBridge()) {
        relay.setOutputGain(speakerOnRef.current ? 1 : 0.45);
      }

      setCallSession((prev) =>
        prev && prev.callId === callId && prev.phase !== 'connected'
          ? { ...prev, phase: 'connected' }
          : prev
      );
    },
    []
  );

  const scheduleRelayFallback = useCallback(
    (callId: string, targetUserId: string, callType: 'audio' | 'video') => {
      if (relayFallbackTimerRef.current !== null) {
        window.clearTimeout(relayFallbackTimerRef.current);
      }
      relayFallbackTimerRef.current = window.setTimeout(async () => {
        relayFallbackTimerRef.current = null;
        if (callSessionRef.current?.callId !== callId || relayActiveRef.current) return;
        const pc = pcRef.current;
        const p2pConnected =
          pc &&
          (pc.connectionState === 'connected' ||
            pc.iceConnectionState === 'connected' ||
            pc.iceConnectionState === 'completed');

        if (!p2pConnected) {
          activateMediaRelay(callId, targetUserId, callType, true);
          return;
        }

        // Verify actual RTP packets are flowing over P2P (some CGNAT routers report connected then blackhole UDP or drop video RTP)
        try {
          let inboundAudioBytes = 0;
          let inboundVideoBytes = 0;
          const stats = await pc.getStats();
          stats.forEach((report) => {
            if (report.type === 'inbound-rtp') {
              if (report.kind === 'audio') {
                inboundAudioBytes += Number(report.bytesReceived || 0);
              } else if (report.kind === 'video') {
                inboundVideoBytes += Number(report.bytesReceived || 0);
              }
            }
          });
          if (
            callSessionRef.current?.callId === callId &&
            (inboundAudioBytes === 0 || (callType === 'video' && inboundVideoBytes === 0))
          ) {
            activateMediaRelay(callId, targetUserId, callType, true);
          }
        } catch {
          // Ignore stats errors
        }
      }, 4200);
    },
    [activateMediaRelay]
  );

  const createPeerConnection = useCallback(
    (callId: string, targetUserId: string, callType: 'audio' | 'video', isCaller: boolean) => {
      const pc = new RTCPeerConnection({
        iceServers: iceServersRef.current,
        iceCandidatePoolSize: 4,
      });
      const rStream = new MediaStream();
      remoteStreamRef.current = rStream;
      setRemoteStream(rStream);

      const hasLocalAudio = Boolean(localStreamRef.current && localStreamRef.current.getAudioTracks().length > 0);
      const hasLocalVideo = Boolean(localStreamRef.current && localStreamRef.current.getVideoTracks().length > 0);
      if (localStreamRef.current) {
        for (const track of localStreamRef.current.getTracks()) {
          pc.addTrack(track, localStreamRef.current);
        }
      }
      if (!hasLocalAudio) {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          // Ignore if transceiver add unsupported
        }
      }
      if (callType === 'video' && !hasLocalVideo) {
        try {
          pc.addTransceiver('video', { direction: 'recvonly' });
        } catch {
          // Ignore if transceiver add unsupported
        }
      }

      pc.ontrack = (event) => {
        let changed = false;
        const existingIds = new Set(rStream.getTracks().map((t) => t.id));
        for (const stream of event.streams) {
          for (const track of stream.getTracks()) {
            if (!existingIds.has(track.id)) {
              rStream.addTrack(track);
              existingIds.add(track.id);
              changed = true;
            }
          }
        }
        if (event.track && !existingIds.has(event.track.id)) {
          rStream.addTrack(event.track);
          changed = true;
        }
        if (changed) {
          setRemoteStream(new MediaStream(rStream.getTracks()));
        }
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const cand = event.candidate.toJSON();
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(
            JSON.stringify({
              type: 'webrtc:ice-candidate',
              callId,
              targetUserId,
              candidate: cand,
            })
          );
        } else {
          pendingOutIceRef.current.push({ callId, targetUserId, candidate: cand });
        }
      };

      const handleStateUpdate = () => {
        if (pcRef.current !== pc || callSessionRef.current?.callId !== callId) {
          return;
        }
        const connState = pc.connectionState;
        const iceState = pc.iceConnectionState;

        if (connState === 'connected' || iceState === 'completed' || (iceState === 'connected' && connState !== 'failed')) {
          ringtone.stop();
          stopNativeRinging();
          setNativeCallAudioMode(true, speakerOnRef.current);
          setCallSession((prev) => (prev ? { ...prev, phase: 'connected' } : prev));
        } else if (connState === 'failed' || iceState === 'failed' || iceState === 'disconnected') {
          if (!relayActiveRef.current) {
            activateMediaRelay(callId, targetUserId, callType, true);
          }
          if (isCaller && wsRef.current?.readyState === WebSocket.OPEN) {
            pc.createOffer({ iceRestart: true })
              .then(async (offer) => {
                await pc.setLocalDescription(offer);
                wsRef.current?.send(
                  JSON.stringify({
                    type: 'webrtc:offer',
                    callId,
                    targetUserId,
                    sdp: pc.localDescription,
                  })
                );
              })
              .catch(() => {});
          }
        }
      };

      pc.onconnectionstatechange = handleStateUpdate;
      pc.oniceconnectionstatechange = handleStateUpdate;

      pcRef.current = pc;
      return pc;
    },
    [activateMediaRelay]
  );

  // Connect & maintain WebSocket
  useEffect(() => {
    if (!user) {
      setWsConnected(false);
      return;
    }
    let disposed = false;
    let reconnectTimer: number | null = null;

    const connectWs = () => {
      if (disposed) return;
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      void initApiConfig().then(() => {
        if (disposed) return;
        const prev = wsRef.current;
        if (prev && (prev.readyState === WebSocket.OPEN || prev.readyState === WebSocket.CONNECTING)) {
          try {
            prev.onclose = null;
            prev.close();
          } catch {
            // Ignore close errors
          }
        }
        const ws = new WebSocket(buildWsUrl());
        wsRef.current = ws;

      ws.onopen = () => {
        lastPongAtRef.current = Date.now();
        if (!disposed) setWsConnected(true);
        try {
          ws.send(
            JSON.stringify({
              type: 'presence:state',
              active: typeof document === 'undefined' || document.visibilityState !== 'hidden',
            })
          );
        } catch {
          // Ignore send failures
        }
        const queuedIce = pendingOutIceRef.current.splice(0, pendingOutIceRef.current.length);
        for (const item of queuedIce) {
          try {
            ws.send(
              JSON.stringify({
                type: 'webrtc:ice-candidate',
                callId: item.callId,
                targetUserId: item.targetUserId,
                candidate: item.candidate,
              })
            );
          } catch {
            // Ignore transient send error
          }
        }
        const activeCall = callSessionRef.current;
        if (activeCall && activeCall.callId !== 'pending') {
          if (activeCall.direction === 'incoming' && activeCall.phase === 'connecting') {
            try {
              ws.send(JSON.stringify({ type: 'call:accept', callId: activeCall.callId }));
              ws.send(JSON.stringify({ type: 'call:sync', callId: activeCall.callId }));
            } catch {
              // Ignore transient send error
            }
          }
        }
      };

      ws.onmessage = async (event) => {
        lastPongAtRef.current = Date.now();
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }

        if (msg.type === 'pong') {
          return;
        }

        if (msg.type === 'session:revoked') {
          handleSessionResetRef.current(false);
          return;
        }

        if (msg.type === 'security:new_login') {
          setSecurityAlertBanner({
            notificationId: typeof msg.notificationId === 'string' ? msg.notificationId : undefined,
            title: typeof msg.title === 'string' ? msg.title : 'New device login alert',
            body:
              typeof msg.body === 'string'
                ? msg.body
                : 'A new login was detected on your Easy Call account.',
            suspicious: Boolean(msg.suspicious),
          });
          refreshAllData();
          void refreshSecurityOverview(false);
          return;
        }

        if (msg.type === 'security:sessions_updated') {
          void refreshSecurityOverview(false);
          return;
        }

        if (msg.type === 'family:updated' || msg.type === 'family:alert') {
          void refreshFamilyOverview();
          if (msg.type === 'family:alert') {
            refreshAllData();
          }
          return;
        }

        if (msg.type === 'privacy:updated') {
          void refreshPrivacyOverview();
          refreshAllData();
          return;
        }

        if (msg.type === 'notifications:settings_updated' && msg.settings) {
          setNotificationSettings(msg.settings as NotificationSettings);
          return;
        }

        if (msg.type === 'personalization:updated' && msg.personalization) {
          setPersonalization(normalizePersonalization(msg.personalization as PersonalizationSettings));
          return;
        }

        if (msg.type === 'storage:settings_updated' && msg.settings) {
          setStorageSettings(msg.settings as StorageDataSettings);
          return;
        }

        if (msg.type === 'notification:new' && msg.notification) {
          const incomingNotif = msg.notification as AppNotification;
          setNotifications((prev) => {
            const filtered = prev.filter((n) => n.id !== incomingNotif.id);
            return [incomingNotif, ...filtered].slice(0, 150);
          });
          const cat = incomingNotif.category || 'account';
          const isChatNotif =
            cat === 'messages' ||
            cat === 'voice_messages' ||
            cat === 'groups' ||
            incomingNotif.type === 'chat_message' ||
            incomingNotif.type === 'chat_voice' ||
            incomingNotif.type === 'group_message' ||
            incomingNotif.type === 'group_mention' ||
            incomingNotif.type === 'group_reply';
          if (!isChatNotif && !callSessionRef.current) {
            const cfg = notificationSettingsRef.current;
            const vib = cfg ? cfg.messageVibration : true;
            playNotificationCue('default', vib);
          }
          if (
            !isChatNotif &&
            !hasNativeAndroidBridge() &&
            typeof Notification !== 'undefined' &&
            Notification.permission === 'granted' &&
            !callSessionRef.current
          ) {
            const isHidden =
              typeof document !== 'undefined' && document.visibilityState === 'hidden';
            const isMissedCall =
              cat === 'missed_calls' || incomingNotif.type === 'missed_call';
            const shouldPostBar =
              isHidden ||
              (isMissedCall &&
                activeTabRef.current !== 'calls' &&
                subPageRef.current !== 'calls');
            if (shouldPostBar) {
              const suppress = Boolean(incomingNotif.meta?.suppressPreview);
              const notifTitle = incomingNotif.title || 'EASY CALL';
              const notifBody = suppress
                ? isMissedCall
                  ? 'You have a missed call'
                  : 'Open Easy Call to view details'
                : incomingNotif.body || '';
              const showBarNotif = async () => {
                try {
                  if ('serviceWorker' in navigator) {
                    const reg = await navigator.serviceWorker.getRegistration();
                    if (reg?.active) {
                      await reg.showNotification(notifTitle, {
                        body: notifBody,
                        icon: suppress
                          ? '/easycall-logo.png'
                          : incomingNotif.avatarUrl || '/easycall-logo.png',
                        tag: `ec-notif-${incomingNotif.id}`,
                      });
                      return;
                    }
                  }
                  const n = new Notification(notifTitle, {
                    body: notifBody,
                    icon: suppress
                      ? '/easycall-logo.png'
                      : incomingNotif.avatarUrl || '/easycall-logo.png',
                    tag: `ec-notif-${incomingNotif.id}`,
                  });
                  n.onclick = () => {
                    window.focus();
                    n.close();
                    if (isMissedCall) {
                      setSubPage(null);
                      setActiveTab('calls');
                    } else if (incomingNotif.relatedUserId) {
                      refreshAllData();
                    }
                  };
                } catch {
                  // Ignore Notification API restrictions
                }
              };
              void showBarNotif();
            }
          }
          return;
        }

        if (msg.type === 'ws:ready') {
          setWsConnected(true);
          refreshAllData();
          void syncNativeFcmDeviceToken();
          void refreshSecurityOverview(false);
          void refreshFamilyOverview();
          void refreshPrivacyOverview();
          void refreshNotificationSettings();
          void refreshPersonalization();
          void refreshStorageSettings();
          if (pendingOutIceRef.current.length > 0 && ws.readyState === WebSocket.OPEN) {
            const batch = pendingOutIceRef.current.splice(0);
            for (const item of batch) {
              ws.send(
                JSON.stringify({
                  type: 'webrtc:ice-candidate',
                  callId: item.callId,
                  targetUserId: item.targetUserId,
                  candidate: item.candidate,
                })
              );
            }
          }
          if (
            callSessionRef.current &&
            callSessionRef.current.callId !== 'pending' &&
            ws.readyState === WebSocket.OPEN
          ) {
            ws.send(
              JSON.stringify({
                type: 'call:sync',
                callId: callSessionRef.current.callId,
              })
            );
          }
        } else if (msg.type === 'presence:update') {
          const uid = String(msg.userId);
          const showOnlineStatus = msg.showOnlineStatus !== false;
          const online = showOnlineStatus ? Boolean(msg.online) : false;
          const lastSeenAt =
            typeof msg.lastSeenAt === 'number' && Number.isFinite(msg.lastSeenAt)
              ? msg.lastSeenAt
              : 0;
          setHomeFeed((prev) =>
            prev.map((item) =>
              item.peer.id === uid
                ? { ...item, peer: { ...item.peer, online, lastSeenAt, showOnlineStatus } }
                : item
            )
          );
          setFriendsList((prev) =>
            prev.map((f) => (f.id === uid ? { ...f, online, lastSeenAt, showOnlineStatus } : f))
          );
          setActiveChatFriend((prev) =>
            prev && prev.id === uid
              ? { ...prev, online, lastSeenAt, showOnlineStatus }
              : prev
          );
        } else if (
          msg.type === 'friend_request:new' ||
          msg.type === 'friend_request:accepted' ||
          msg.type === 'friends:refresh' ||
          msg.type === 'notifications:refresh' ||
          msg.type === 'calls:refresh' ||
          msg.type === 'stories:refresh' ||
          msg.type === 'groups:refresh' ||
          msg.type === 'group:invitation'
        ) {
          refreshAllData();
        } else if (msg.type === 'group:updated' && msg.group) {
          const updatedGroup = msg.group as ChatGroup;
          setChatGroups((prev) => {
            const exists = prev.some((g) => g.id === updatedGroup.id);
            return exists
              ? prev.map((g) => (g.id === updatedGroup.id ? updatedGroup : g))
              : [updatedGroup, ...prev];
          });
          setActiveChatGroup((prev) => (prev?.id === updatedGroup.id ? updatedGroup : prev));
          setGroupInfoTarget((prev) => (prev?.id === updatedGroup.id ? updatedGroup : prev));
          setUnreadByGroupId((prev) => {
            if (activeChatGroupIdRef.current === updatedGroup.id) {
              if (!prev[updatedGroup.id]) return prev;
              const next = { ...prev };
              delete next[updatedGroup.id];
              return next;
            }
            if (typeof updatedGroup.unreadCount === 'number') {
              return { ...prev, [updatedGroup.id]: updatedGroup.unreadCount };
            }
            return prev;
          });
        } else if (msg.type === 'group:member_removed' && typeof msg.groupId === 'string') {
          const removedGid = String(msg.groupId);
          setChatGroups((prev) => prev.filter((g) => g.id !== removedGid));
          setActiveChatGroup((prev) => (prev?.id === removedGid ? null : prev));
          setGroupInfoTarget((prev) => (prev?.id === removedGid ? null : prev));
          setUnreadByGroupId((prev) => {
            if (!prev[removedGid]) return prev;
            const next = { ...prev };
            delete next[removedGid];
            return next;
          });
          setLiveMessages((prev) => prev.filter((m) => m.groupId !== removedGid));
          refreshAllData();
        } else if (msg.type === 'story:reaction' && typeof msg.storyId === 'string') {
          const ev: StoryReactionEvent = {
            storyId: String(msg.storyId),
            authorId: String(msg.authorId || ''),
            reactorId: String(msg.reactorId || ''),
            reactorName: String(msg.reactorName || 'Friend'),
            reaction: 'heart',
            liked: Boolean(msg.liked),
            likeCount: Number(msg.likeCount) || 0,
            reactedAt: Number(msg.reactedAt) || Date.now(),
          };
          setLastStoryReaction(ev);
          setMyStories((prev) =>
            prev.map((st) => {
              if (st.id !== ev.storyId) return st;
              const nextViewers = Array.isArray(st.viewers)
                ? st.viewers.map((v) =>
                    v.id === ev.reactorId ? { ...v, liked: ev.liked } : v
                  )
                : st.viewers;
              return { ...st, likeCount: ev.likeCount, viewers: nextViewers };
            })
          );
          setStoryGroups((prev) =>
            prev.map((grp) => ({
              ...grp,
              stories: grp.stories.map((st) =>
                st.id === ev.storyId
                  ? {
                      ...st,
                      likeCount: ev.likeCount,
                      likedByMe: ev.reactorId === user.id ? ev.liked : st.likedByMe,
                    }
                  : st
              ),
            }))
          );
        } else if (msg.type === 'story:viewed' && typeof msg.storyId === 'string' && msg.viewer) {
          const targetStoryId = String(msg.storyId);
          const rawViewer = msg.viewer as Record<string, unknown>;
          const viewerId = String(rawViewer.id || '');
          if (viewerId) {
            const incomingViewer: StoryViewerItem = {
              id: viewerId,
              displayName: String(rawViewer.displayName || 'Friend'),
              avatarUrl: typeof rawViewer.avatarUrl === 'string' ? rawViewer.avatarUrl : null,
              viewedAt: Number(rawViewer.viewedAt) || Date.now(),
              liked: Boolean(rawViewer.liked),
              relation:
                rawViewer.relation === 'friend_of_friend' ? 'friend_of_friend' : 'friend',
            };
            const reportedCount = Number(msg.viewCount) || 0;
            setMyStories((prev) =>
              prev.map((st) => {
                if (st.id !== targetStoryId) return st;
                const existing = Array.isArray(st.viewers) ? st.viewers : [];
                const alreadyIdx = existing.findIndex((v) => v.id === incomingViewer.id);
                const nextViewers =
                  alreadyIdx >= 0
                    ? existing.map((v, idx) =>
                        idx === alreadyIdx ? { ...v, ...incomingViewer } : v
                      )
                    : [incomingViewer, ...existing];
                nextViewers.sort((a, b) => Number(b.viewedAt) - Number(a.viewedAt));
                return {
                  ...st,
                  viewers: nextViewers,
                  viewCount: Math.max(reportedCount, nextViewers.length),
                };
              })
            );
          }
        } else if (msg.type === 'story:viewer_seen' && typeof msg.storyId === 'string') {
          const seenId = String(msg.storyId);
          locallyViewedStoryIdsRef.current.add(seenId);
          setStoryGroups((prev) =>
            prev.map((grp) => {
              if (!grp.stories.some((st) => st.id === seenId)) return grp;
              const nextStories = grp.stories.map((st) =>
                st.id === seenId ? { ...st, viewedByMe: true } : st
              );
              return {
                ...grp,
                hasUnviewed: nextStories.some((st) => !st.viewedByMe),
                stories: nextStories,
              };
            })
          );
        } else if (msg.type === 'story:viewer_seen' && typeof msg.storyId === 'string') {
          const seenId = String(msg.storyId);
          locallyViewedStoryIdsRef.current.add(seenId);
          setStoryGroups((prev) =>
            prev.map((grp) => {
              if (!grp.stories.some((st) => st.id === seenId)) return grp;
              const nextStories = grp.stories.map((st) =>
                st.id === seenId ? { ...st, viewedByMe: true } : st
              );
              return {
                ...grp,
                hasUnviewed: nextStories.some((st) => !st.viewedByMe),
                stories: nextStories,
              };
            })
          );
        } else if (
          msg.type === 'chat:typing' &&
          !msg.groupId &&
          typeof msg.fromUserId === 'string'
        ) {
          const fromId = msg.fromUserId;
          if (blockedIdsRef.current.has(fromId)) {
            return;
          }
          const isTypingNow = Boolean(msg.isTyping);
          const prevTimer = typingTimersRef.current[fromId];
          if (prevTimer) {
            window.clearTimeout(prevTimer);
            delete typingTimersRef.current[fromId];
          }
          setTypingByUserId((prev) => {
            if (Boolean(prev[fromId]) === isTypingNow) return prev;
            return { ...prev, [fromId]: isTypingNow };
          });
          if (isTypingNow) {
            typingTimersRef.current[fromId] = window.setTimeout(() => {
              delete typingTimersRef.current[fromId];
              setTypingByUserId((prev) => (prev[fromId] ? { ...prev, [fromId]: false } : prev));
            }, 4500);
          }
        } else if (
          msg.type === 'chat:typing' &&
          typeof msg.groupId === 'string' &&
          typeof msg.fromUserId === 'string'
        ) {
          const gid = String(msg.groupId);
          const fromId = String(msg.fromUserId);
          if (fromId === user.id || blockedIdsRef.current.has(fromId)) {
            return;
          }
          const isTypingNow = Boolean(msg.isTyping);
          const timerKey = `${gid}:${fromId}`;
          const prevTimer = groupTypingTimersRef.current[timerKey];
          if (prevTimer) {
            window.clearTimeout(prevTimer);
            delete groupTypingTimersRef.current[timerKey];
          }
          const grp = chatGroupsRef.current.find((g) => g.id === gid);
          const member = grp?.members.find((m) => m.id === fromId);
          const senderName =
            (typeof msg.fromName === 'string' && msg.fromName) ||
            member?.displayName ||
            'Member';
          setGroupTypingByGroupId((prev) => {
            const existing = prev[gid] || {};
            if (!isTypingNow) {
              if (!existing[fromId]) return prev;
              const nextGroup = { ...existing };
              delete nextGroup[fromId];
              return { ...prev, [gid]: nextGroup };
            }
            return {
              ...prev,
              [gid]: { ...existing, [fromId]: senderName },
            };
          });
          if (isTypingNow) {
            groupTypingTimersRef.current[timerKey] = window.setTimeout(() => {
              delete groupTypingTimersRef.current[timerKey];
              setGroupTypingByGroupId((prev) => {
                const existing = prev[gid];
                if (!existing || !existing[fromId]) return prev;
                const nextGroup = { ...existing };
                delete nextGroup[fromId];
                return { ...prev, [gid]: nextGroup };
              });
            }, 4500);
          }
        } else if (
          msg.type === 'chat:status' &&
          typeof msg.peerId === 'string' &&
          (msg.status === 'delivered' || msg.status === 'read')
        ) {
          const peerId = msg.peerId;
          const nextStatus = msg.status;
          const messageIds = Array.isArray(msg.messageIds) ? msg.messageIds.map(String) : [];
          const idSet = new Set(messageIds);
          setLastChatStatusEvent({
            peerId,
            status: nextStatus,
            messageIds,
            seq: Date.now() + Math.random(),
          });
          const rank = { sending: 0, sent: 1, delivered: 2, read: 3 } as const;
          setLiveMessages((prev) =>
            prev.map((m) => {
              if (m.senderId !== user.id || m.receiverId !== peerId) return m;
              if (idSet.size > 0 && !idSet.has(m.id)) return m;
              if ((rank[m.status] ?? 1) >= rank[nextStatus]) return m;
              return { ...m, status: nextStatus };
            })
          );
          setHomeFeed((prev) =>
            prev.map((item) => {
              if (
                item.peer.id !== peerId ||
                !item.lastMessage ||
                item.lastMessage.senderId !== user.id
              ) {
                return item;
              }
              if (idSet.size > 0 && !idSet.has(item.lastMessage.id)) return item;
              const cur = item.lastMessage.status;
              if (cur === 'read' || (cur === 'delivered' && nextStatus === 'delivered')) {
                return item;
              }
              return { ...item, lastMessage: { ...item.lastMessage, status: nextStatus } };
            })
          );
        } else if (msg.type === 'chat:message_updated' && msg.message) {
          const updated = msg.message as ChatMessage;
          if (blockedIdsRef.current.has(updated.senderId)) {
            return;
          }
          setLiveMessages((prev) => {
            const idx = prev.findIndex(
              (x) =>
                x.id === updated.id ||
                (updated.clientMsgId && x.clientMsgId === updated.clientMsgId)
            );
            if (idx >= 0) {
              const copy = prev.slice();
              copy[idx] = { ...copy[idx], ...updated };
              return copy;
            }
            return [...prev, updated];
          });
          refreshAllData();
        } else if (msg.type === 'chat:preferences' && typeof msg.peerId === 'string') {
          const peerId = msg.peerId;
          if (msg.isHidden === true) {
            setHomeFeed((prev) => prev.filter((item) => item.peer.id !== peerId));
            removeHiddenChatFromLocalHistory(user.phoneE164, peerId);
            void refreshAllData();
            void refreshPrivacyOverview();
          } else if (msg.isHidden === false) {
            void refreshAllData();
            void refreshPrivacyOverview();
          } else {
            setHomeFeed((prev) =>
              prev.map((item) =>
                item.peer.id === peerId
                  ? {
                      ...item,
                      pinned: msg.isPinned !== undefined ? Boolean(msg.isPinned) : item.pinned,
                      archived:
                        msg.isArchived !== undefined ? Boolean(msg.isArchived) : item.archived,
                      muted: msg.isMuted !== undefined ? Boolean(msg.isMuted) : item.muted,
                      hidePreviews:
                        msg.hidePreviews !== undefined
                          ? Boolean(msg.hidePreviews)
                          : item.hidePreviews,
                      screenshotProtection:
                        msg.screenshotProtection !== undefined
                          ? Boolean(msg.screenshotProtection)
                          : item.screenshotProtection,
                    }
                  : item
              )
            );
          }
        } else if (msg.type === 'chat:message' && msg.message) {
          const m = msg.message as ChatMessage;
          if (blockedIdsRef.current.has(m.senderId)) {
            return;
          }
          if (!m.groupId && typingTimersRef.current[m.senderId]) {
            window.clearTimeout(typingTimersRef.current[m.senderId]);
            delete typingTimersRef.current[m.senderId];
          }
          if (!m.groupId) {
            setTypingByUserId((prev) =>
              prev[m.senderId] ? { ...prev, [m.senderId]: false } : prev
            );
          } else {
            const timerKey = `${m.groupId}:${m.senderId}`;
            if (groupTypingTimersRef.current[timerKey]) {
              window.clearTimeout(groupTypingTimersRef.current[timerKey]);
              delete groupTypingTimersRef.current[timerKey];
            }
            setGroupTypingByGroupId((prev) => {
              const existing = prev[m.groupId!];
              if (!existing || !existing[m.senderId]) return prev;
              const nextGroup = { ...existing };
              delete nextGroup[m.senderId];
              return { ...prev, [m.groupId!]: nextGroup };
            });
          }
          setLiveMessages((prev) => {
            const idx = prev.findIndex(
              (x) => x.id === m.id || (m.clientMsgId && x.clientMsgId === m.clientMsgId)
            );
            if (idx >= 0) {
              const copy = prev.slice();
              copy[idx] = { ...copy[idx], ...m };
              return copy;
            }
            return [...prev, m];
          });
          if (m.groupId && m.senderId !== user.id) {
            const viewingThisGroup =
              activeChatGroupIdRef.current === m.groupId &&
              typeof document !== 'undefined' &&
              document.visibilityState !== 'hidden';
            if (viewingThisGroup) {
              apiFetch(`/api/groups/${encodeURIComponent(m.groupId)}/read`, {
                method: 'POST',
              }).catch(() => {});
            } else {
              const gid = m.groupId;
              setUnreadByGroupId((prev) => ({
                ...prev,
                [gid]: (prev[gid] || 0) + 1,
              }));
              const matchedGroup = chatGroupsRef.current.find((g) => g.id === gid) || null;
              const notifCfg = notificationSettingsRef.current;
              const isMuted =
                Boolean(msg.isMutedByRecipient) ||
                (notifCfg ? !notifCfg.groupsEnabled : false) ||
                (Boolean(notifCfg?.groupMentionsOnly) &&
                  !msg.isMentioned &&
                  !msg.isReplyToRecipient);
              const isSystem = m.msgType === 'system' || Boolean(m.systemEvent);
              if (!isMuted && !isSystem && !notifiedMessageIdsRef.current.has(m.id)) {
                notifiedMessageIdsRef.current.add(m.id);
                if (notifiedMessageIdsRef.current.size > 200) {
                  const first = notifiedMessageIdsRef.current.values().next().value;
                  if (first) notifiedMessageIdsRef.current.delete(first);
                }
                const effectiveMode: MessagePreviewMode =
                  (msg.previewMode as MessagePreviewMode | undefined) ||
                  notifCfg?.messagePreviewMode ||
                  'full';
                const senderLabel = m.senderName || 'Member';
                const rawType = String(m.msgType || '').toLowerCase();
                const actionPhrase = m.deletedForEveryone
                  ? 'deleted a message'
                  : rawType === 'audio' || rawType === 'voice'
                    ? 'sent a voice message'
                    : rawType === 'image' || rawType === 'photo' || (m.imageUrl && !m.body)
                      ? 'sent a photo'
                      : rawType === 'video'
                        ? 'sent a video'
                        : rawType === 'file'
                          ? 'sent a file'
                          : 'sent a message';
                const fallbackPreview =
                  effectiveMode === 'hide_completely'
                    ? 'You have a new notification'
                    : effectiveMode === 'hide_content'
                      ? 'New message received'
                      : effectiveMode === 'sender_only'
                        ? `${senderLabel} sent a message`
                        : `${senderLabel} ${actionPhrase}`;
                const previewText =
                  typeof msg.notificationBody === 'string' && msg.notificationBody.trim()
                    ? msg.notificationBody
                    : fallbackPreview;
                const hideSenderDetails =
                  effectiveMode === 'hide_content' || effectiveMode === 'hide_completely';
                const notifTitleText =
                  typeof msg.notificationTitle === 'string' && msg.notificationTitle.trim()
                    ? msg.notificationTitle
                    : hideSenderDetails
                      ? 'Easy Call'
                      : msg.isMentioned && matchedGroup
                        ? `@Mention in ${matchedGroup.name}`
                        : matchedGroup?.name || senderLabel;

                const isPageHidden =
                  typeof document !== 'undefined' && document.visibilityState === 'hidden';
                const nativeHandlesBg = hasNativeAndroidBridge() && isPageHidden;
                if (!callSessionRef.current && !nativeHandlesBg) {
                  playNotificationCue(
                    notifCfg?.groupSound || 'default',
                    notifCfg?.groupVibration !== false
                  );
                }

                const senderObj: PublicUser = {
                  id: m.senderId,
                  displayName: hideSenderDetails
                    ? 'Easy Call'
                    : matchedGroup?.name || senderLabel,
                  avatarUrl: hideSenderDetails
                    ? null
                    : matchedGroup?.avatarUrl || m.senderAvatarUrl || null,
                  countryIso: '',
                  countryCode: '',
                  bio: '',
                  qrToken: '',
                  lastSeenAt: m.createdAt || Date.now(),
                };
                if (matchedGroup) {
                  setIncomingMsgToast({
                    id: m.id,
                    sender: senderObj,
                    group: matchedGroup,
                    preview: previewText,
                  });
                  if (msgToastTimerRef.current !== null) {
                    window.clearTimeout(msgToastTimerRef.current);
                  }
                  msgToastTimerRef.current = window.setTimeout(() => {
                    setIncomingMsgToast((curr) => (curr?.id === m.id ? null : curr));
                  }, 5000);

                  if (
                    isPageHidden &&
                    !hasNativeAndroidBridge() &&
                    typeof Notification !== 'undefined' &&
                    Notification.permission === 'granted' &&
                    !callSessionRef.current
                  ) {
                    const notifIcon = hideSenderDetails
                      ? '/easycall-logo.png'
                      : matchedGroup.avatarUrl || '/easycall-logo.png';
                    const postGroupWebNotif = async () => {
                      try {
                        if ('serviceWorker' in navigator) {
                          const reg = await navigator.serviceWorker.getRegistration();
                          if (reg?.active) {
                            await reg.showNotification(notifTitleText, {
                              body: previewText,
                              icon: notifIcon,
                              tag: `ec-grp-msg-${m.id}`,
                            });
                            return;
                          }
                        }
                        const notif = new Notification(notifTitleText, {
                          body: previewText,
                          icon: notifIcon,
                          tag: `ec-grp-msg-${m.id}`,
                        });
                        notif.onclick = () => {
                          window.focus();
                          notif.close();
                          openGroupChatRef.current(matchedGroup);
                        };
                      } catch {
                        // Ignore web Notification restrictions
                      }
                    };
                    void postGroupWebNotif();
                  }
                }
              }
            }
          } else if (!m.groupId && m.senderId !== user.id) {
            const viewingThisPeer =
              activeChatFriendRef.current?.id === m.senderId &&
              typeof document !== 'undefined' &&
              document.visibilityState !== 'hidden';
            if (viewingThisPeer) {
              apiFetch(`/api/messages/${encodeURIComponent(m.senderId)}/read`, {
                method: 'POST',
                headers: hiddenUnlockTokenRef.current
                  ? { 'x-hidden-chat-unlock': hiddenUnlockTokenRef.current }
                  : undefined,
              }).catch(() => {});
            } else {
              const matchedFeedItem = homeFeedRef.current.find((i) => i.peer.id === m.senderId);
              const notifCfg = notificationSettingsRef.current;
              const isMuted =
                Boolean(msg.isMutedByRecipient) ||
                Boolean(matchedFeedItem?.muted) ||
                (notifCfg ? !notifCfg.messagesEnabled : false);
              const isHiddenRecipient = Boolean(msg.isHiddenByRecipient);
              const hideHiddenPreviews =
                privacyOverviewRef.current?.settings.hideHiddenChatPreviews !== false;
              const effectiveMode: MessagePreviewMode =
                (msg.previewMode as MessagePreviewMode | undefined) ||
                notifCfg?.messagePreviewMode ||
                (privacyOverviewRef.current?.settings.showMessagePreviews === false
                  ? 'hide_content'
                  : 'full');
              const hideGlobalPreviews =
                privacyOverviewRef.current?.settings.showMessagePreviews === false ||
                effectiveMode !== 'full';
              const suppressPreview =
                Boolean(msg.suppressPreview) ||
                hideGlobalPreviews ||
                Boolean(matchedFeedItem?.hidePreviews) ||
                (isHiddenRecipient && hideHiddenPreviews);

              if (!isMuted && !notifiedMessageIdsRef.current.has(m.id)) {
                notifiedMessageIdsRef.current.add(m.id);
                if (notifiedMessageIdsRef.current.size > 200) {
                  const first = notifiedMessageIdsRef.current.values().next().value;
                  if (first) notifiedMessageIdsRef.current.delete(first);
                }
                const matchedFriend =
                  matchedFeedItem?.peer ||
                  friendsListRef.current.find((f) => f.id === m.senderId) || {
                    id: m.senderId,
                    displayName: m.senderName || 'New message',
                    avatarUrl: m.senderAvatarUrl || null,
                    countryIso: '',
                    countryCode: '',
                    bio: '',
                    qrToken: '',
                    lastSeenAt: m.createdAt || Date.now(),
                  };
                const rawDmType = String(m.msgType || '').toLowerCase();
                const rawPreviewText = m.deletedForEveryone
                  ? 'deleted a message'
                  : rawDmType === 'audio' || rawDmType === 'voice'
                    ? 'sent a voice message'
                    : rawDmType === 'image' || rawDmType === 'photo' || (m.imageUrl && !m.body)
                      ? 'sent a photo'
                      : 'sent you a message';
                const fallbackPreview = suppressPreview
                  ? isHiddenRecipient
                    ? 'New hidden message'
                    : effectiveMode === 'hide_completely'
                      ? 'You have a new notification'
                      : effectiveMode === 'sender_only'
                        ? `${matchedFriend.displayName} sent a message`
                        : 'New message received'
                  : rawPreviewText;
                const previewText =
                  typeof msg.notificationBody === 'string' && msg.notificationBody.trim()
                    ? msg.notificationBody
                    : fallbackPreview;

                const maskSender =
                  (isHiddenRecipient && hideHiddenPreviews) ||
                  effectiveMode === 'hide_content' ||
                  effectiveMode === 'hide_completely';

                const maskedTitle =
                  typeof msg.notificationTitle === 'string' && msg.notificationTitle.trim()
                    ? msg.notificationTitle
                    : maskSender
                      ? 'Easy Call'
                      : matchedFriend.displayName || matchedFriend.phoneE164 || 'Easy Call';

                const isPageHidden =
                  typeof document !== 'undefined' && document.visibilityState === 'hidden';
                const nativeHandlesBg = hasNativeAndroidBridge() && isPageHidden;
                if (!callSessionRef.current && !nativeHandlesBg) {
                  playNotificationCue(
                    notifCfg?.messageSound || 'default',
                    notifCfg?.messageVibration !== false
                  );
                }

                const toastSender: PublicUser = maskSender
                  ? {
                      ...matchedFriend,
                      displayName: maskedTitle,
                      phoneE164: undefined,
                      avatarUrl: null,
                    }
                  : matchedFriend;

                setIncomingMsgToast({
                  id: m.id,
                  sender: toastSender,
                  actionPeer: matchedFriend,
                  isHidden: isHiddenRecipient,
                  group: null,
                  preview: previewText,
                });
                if (msgToastTimerRef.current !== null) {
                  window.clearTimeout(msgToastTimerRef.current);
                }
                msgToastTimerRef.current = window.setTimeout(() => {
                  setIncomingMsgToast((curr) => (curr?.id === m.id ? null : curr));
                }, 5000);

                if (
                  isPageHidden &&
                  !hasNativeAndroidBridge() &&
                  typeof Notification !== 'undefined' &&
                  Notification.permission === 'granted' &&
                  !callSessionRef.current
                ) {
                  const notifIcon = maskSender
                    ? '/easycall-logo.png'
                    : matchedFriend.avatarUrl || '/easycall-logo.png';
                  const postDmWebNotif = async () => {
                    try {
                      if ('serviceWorker' in navigator) {
                        const reg = await navigator.serviceWorker.getRegistration();
                        if (reg?.active) {
                          await reg.showNotification(maskedTitle, {
                            body: previewText,
                            icon: notifIcon,
                            tag: `ec-msg-${m.id}`,
                          });
                          return;
                        }
                      }
                      const notif = new Notification(maskedTitle, {
                        body: previewText,
                        icon: notifIcon,
                        tag: `ec-msg-${m.id}`,
                      });
                      notif.onclick = () => {
                        window.focus();
                        notif.close();
                        if (isHiddenRecipient) {
                          setSubPage(null);
                          setActiveTab('settings');
                          setSettingsSectionTarget('privacy');
                          setPrivacyDeepLink('hiddenChats');
                        } else {
                          openChatWithPeerRef.current(matchedFriend);
                        }
                      };
                    } catch {
                      // Ignore web Notification restrictions
                    }
                  };
                  void postDmWebNotif();
                }
              }
            }
          }
          refreshAllData();
        } else if (msg.type === 'call:created') {
          const callId = String(msg.callId);
          if (!callSessionRef.current && cancelledPendingOutgoingRef.current) {
            cancelledPendingOutgoingRef.current = false;
            markCallIdHandled(callId);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'call:end', callId }));
            }
            apiFetch(`/api/calls/${encodeURIComponent(callId)}/end`, { method: 'POST' }).catch(() => {});
            return;
          }
          const deliveredNow = Boolean(msg.targetOnline);
          if (callSessionRef.current) {
            callSessionRef.current = {
              ...callSessionRef.current,
              callId,
              phase:
                callSessionRef.current.phase === 'calling' && deliveredNow
                  ? 'ringing'
                  : callSessionRef.current.phase,
            };
          }
          setCallSession((prev) =>
            prev
              ? {
                  ...prev,
                  callId,
                  phase: prev.phase === 'calling' && deliveredNow ? 'ringing' : prev.phase,
                }
              : prev
          );
        } else if (msg.type === 'call:ringing') {
          const callId = String(msg.callId);
          if (
            callSessionRef.current &&
            callSessionRef.current.callId === callId &&
            callSessionRef.current.phase === 'calling'
          ) {
            callSessionRef.current = { ...callSessionRef.current, phase: 'ringing' };
          }
          setCallSession((prev) =>
            prev && prev.callId === callId && prev.phase === 'calling'
              ? { ...prev, phase: 'ringing' }
              : prev
          );
        } else if (msg.type === 'call:unavailable') {
          cleanupCallMedia();
          refreshAllData();
          setCallNotice('This contact is currently offline. A missed call notification was saved.');
          window.setTimeout(() => setCallNotice(null), 5000);
        } else if (msg.type === 'call:error') {
          cleanupCallMedia();
          refreshAllData();
          setCallNotice(typeof msg.message === 'string' ? msg.message : 'Unable to connect call.');
          window.setTimeout(() => setCallNotice(null), 5000);
        } else if (msg.type === 'call:incoming') {
          const callId = String(msg.callId);
          const callType = msg.callType === 'video' ? 'video' : 'audio';
          const caller = msg.caller as PublicUser;
          if (handledCallIdsRef.current.has(callId)) {
            stopAllRinging(false);
            return;
          }
          if (blockedIdsRef.current.has(caller.id)) {
            markCallIdHandled(callId);
            ws.send(JSON.stringify({ type: 'call:reject', callId }));
            return;
          }
          if (callSessionRef.current) {
            if (callSessionRef.current.callId !== callId) {
              markCallIdHandled(callId);
              ws.send(JSON.stringify({ type: 'call:reject', callId }));
            }
            return;
          }
          const shouldAutoAccept = pendingAcceptCallIdRef.current === callId;
          applyDefaultCallAudioRoute(callType, shouldAutoAccept);
          const isHiddenInNativeApk =
            hasNativeAndroidBridge() &&
            (document.visibilityState === 'hidden' || document.hidden);
          if (shouldAutoAccept) {
            pendingAcceptCallIdRef.current = null;
            stopAllRinging(true);
          } else if (!isHiddenInNativeApk) {
            stopNativeRinging();
            ringtone.startIncoming();
          }
          const nextSession: ActiveCallSession = {
            callId,
            direction: 'incoming',
            callType,
            peer: caller,
            phase: shouldAutoAccept ? 'connecting' : 'ringing',
            startedAt: Date.now(),
          };
          callSessionRef.current = nextSession;
          setCallSession(nextSession);
          if (shouldAutoAccept) {
            void acceptIncomingCallRef.current(nextSession);
          } else if (!hasNativeAndroidBridge() && 'Notification' in window && Notification.permission === 'granted') {
            const notifPrivacy =
              msg.callNotificationPrivacy === 'hide_caller' ||
              msg.callNotificationPrivacy === 'minimal'
                ? msg.callNotificationPrivacy
                : 'full';
            const title =
              notifPrivacy === 'hide_caller' || notifPrivacy === 'minimal'
                ? 'Incoming call'
                : `Incoming ${callType} call`;
            const body =
              notifPrivacy === 'hide_caller'
                ? 'Open Easy Call to view caller'
                : notifPrivacy === 'minimal'
                  ? caller.displayName || 'Easy Call caller'
                  : `${caller.displayName} is calling you on EASY CALL`;
            const showIncomingNotif = async () => {
              try {
                if ('serviceWorker' in navigator) {
                  const reg = await navigator.serviceWorker.getRegistration();
                  if (reg?.active) {
                    const swNotifOptions: NotificationOptions & Record<string, unknown> = {
                      body,
                      icon: '/pwa-192x192.png',
                      badge: '/pwa-192x192.png',
                      tag: `call-${callId}`,
                      renotify: true,
                      requireInteraction: true,
                      vibrate: [400, 200, 400, 200, 400],
                      data: { callId, url: '/' },
                      actions: [
                        { action: 'accept', title: 'Answer' },
                        { action: 'decline', title: 'Decline' },
                      ],
                    };
                    await reg.showNotification(title, swNotifOptions);
                    return;
                  }
                }
                const n = new Notification(title, {
                  body,
                  icon: '/pwa-192x192.png',
                  tag: `call-${callId}`,
                  requireInteraction: true,
                });
                n.onclick = () => {
                  try {
                    window.focus();
                    n.close();
                  } catch {
                    // Ignore
                  }
                };
              } catch {
                // Ignore blocked Notification constructor
              }
            };
            void showIncomingNotif();
          }
        } else if (msg.type === 'call:accepted') {
          const callId = String(msg.callId);
          const current = callSessionRef.current;
          if (!current || current.callId !== callId) return;
          stopAllRinging(true);
          if (current.direction !== 'outgoing' || pcRef.current) return;
          setNativeCallAudioMode(true, speakerOnRef.current);
          setCallSession((prev) => (prev ? { ...prev, phase: 'connecting' } : prev));

          const pc = createPeerConnection(callId, current.peer.id, current.callType, true);
          scheduleRelayFallback(callId, current.peer.id, current.callType);
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(
            JSON.stringify({
              type: 'webrtc:offer',
              callId,
              targetUserId: current.peer.id,
              sdp: pc.localDescription,
            })
          );
        } else if (msg.type === 'call:rejected' || msg.type === 'call:ended') {
          const endedCallId = typeof msg.callId === 'string' ? msg.callId : '';
          if (endedCallId) {
            markCallIdHandled(endedCallId);
          }
          if (callSessionRef.current && endedCallId && callSessionRef.current.callId !== endedCallId) {
            refreshAllData();
            return;
          }
          cleanupCallMedia();
          refreshAllData();
        } else if (msg.type === 'webrtc:offer') {
          const callId = String(msg.callId || '');
          const fromUserId = String(msg.fromUserId || '');
          const sdp = msg.sdp as RTCSessionDescriptionInit;
          const current = callSessionRef.current;
          if (current && callId && current.callId !== callId) return;

          if (!pcRef.current) {
            pendingOfferRef.current = { callId, fromUserId, sdp };
            return;
          }
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
          for (const cand of pendingIceRef.current) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          pendingIceRef.current = [];
          const answer = await pcRef.current.createAnswer();
          await pcRef.current.setLocalDescription(answer);
          ws.send(
            JSON.stringify({
              type: 'webrtc:answer',
              callId,
              targetUserId: fromUserId,
              sdp: pcRef.current.localDescription,
            })
          );
        } else if (msg.type === 'webrtc:answer') {
          const callId = String(msg.callId || '');
          const current = callSessionRef.current;
          if (!current || (callId && current.callId !== callId)) return;
          const sdp = msg.sdp as RTCSessionDescriptionInit;
          if (pcRef.current) {
            await pcRef.current.setRemoteDescription(new RTCSessionDescription(sdp));
            for (const cand of pendingIceRef.current) {
              await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
            pendingIceRef.current = [];
          }
        } else if (msg.type === 'webrtc:ice-candidate' && msg.candidate) {
          const callId = String(msg.callId || '');
          const current = callSessionRef.current;
          if (current && callId && current.callId !== callId) return;
          const cand = msg.candidate as RTCIceCandidateInit;
          if (pcRef.current && pcRef.current.remoteDescription) {
            await pcRef.current.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          } else {
            pendingIceRef.current.push(cand);
          }
        } else if (msg.type === 'relay:activate') {
          const current = callSessionRef.current;
          if (current && current.callId === String(msg.callId) && !relayActiveRef.current) {
            activateMediaRelay(current.callId, current.peer.id, current.callType, false);
          }
        } else if (msg.type === 'relay:audio' && typeof msg.pcm === 'string') {
          const current = callSessionRef.current;
          if (current && current.callId === String(msg.callId)) {
            if (!relayActiveRef.current) {
              activateMediaRelay(current.callId, current.peer.id, current.callType, false);
            }
            relayRef.current?.playIncomingAudio(msg.pcm, Number(msg.sr) || 16000);
          }
        } else if (msg.type === 'relay:video' && typeof msg.jpg === 'string') {
          const current = callSessionRef.current;
          if (current && current.callId === String(msg.callId)) {
            if (!relayActiveRef.current) {
              activateMediaRelay(current.callId, current.peer.id, current.callType, false);
            }
            setRelayVideoFrame(msg.jpg);
          }
        }
      };

        ws.onclose = () => {
          if (!disposed) {
            setWsConnected(false);
            reconnectTimer = window.setTimeout(connectWs, 1200);
          }
        };

        ws.onerror = () => {
          // onclose handles reconnect
        };
      });
    };

    reconnectWsRef.current = connectWs;
    connectWs();

    const pingInterval = window.setInterval(() => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(
          JSON.stringify({
            type: 'ping',
            active: typeof document === 'undefined' || document.visibilityState !== 'hidden',
          })
        );
      }
    }, 15000);

    return () => {
      disposed = true;
      reconnectWsRef.current = null;
      setWsConnected(false);
      clearInterval(pingInterval);
      if (pongCheckTimerRef.current !== null) {
        clearTimeout(pongCheckTimerRef.current);
        pongCheckTimerRef.current = null;
      }
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [user, refreshAllData, refreshSecurityOverview, refreshFamilyOverview, cleanupCallMedia, createPeerConnection, activateMediaRelay, scheduleRelayFallback, markCallIdHandled, stopAllRinging, applyDefaultCallAudioRoute, syncNativeFcmDeviceToken]);

  const startOutgoingCall = async (peer: PublicUser, callType: 'audio' | 'video') => {
    if (callSessionRef.current) return;
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setCallNotice('Reconnecting to call server... Please try again in a moment.');
      window.setTimeout(() => setCallNotice(null), 4000);
      return;
    }
    void markMissedCallsSeen(peer.id);

    setCallNotice(null);
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }

    cancelledPendingOutgoingRef.current = false;
    applyDefaultCallAudioRoute(callType, true);
    const sessionDraft: ActiveCallSession = {
      callId: 'pending',
      direction: 'outgoing',
      callType,
      peer,
      phase: 'calling',
      startedAt: Date.now(),
    };
    callSessionRef.current = sessionDraft;
    setCallSession(sessionDraft);
    ringtone.startOutgoing();
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const u = new AC();
      u.resume().finally(() => u.close().catch(() => {}));
    } catch {
      // Ignore AudioContext unlock errors
    }

    await acquireUserMedia(callType, 'user');
    if (!callSessionRef.current) {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((tr) => tr.stop());
        localStreamRef.current = null;
      }
      return;
    }

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'call:initiate',
          targetUserId: peer.id,
          callType,
        })
      );
    } else {
      cleanupCallMedia();
      setCallNotice('Connection lost while starting call. Please try again.');
      window.setTimeout(() => setCallNotice(null), 4000);
    }
  };

  const acceptIncomingCall = useCallback(
    async (explicitSession?: ActiveCallSession) => {
      const current = explicitSession || callSessionRef.current;
      if (!current || pcRef.current) return;
      markCallIdHandled(current.callId);
      stopAllRinging(true);
      setNativeCallAudioMode(true, speakerOnRef.current);
      try {
        const AC =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const u = new AC();
        u.resume().finally(() => u.close().catch(() => {}));
      } catch {
        // Ignore AudioContext unlock errors
      }
      const connectingSession: ActiveCallSession = { ...current, phase: 'connecting' };
      callSessionRef.current = connectingSession;
      setCallSession(connectingSession);

      // Immediately accept via BOTH WebSocket and HTTP so caller never misses acceptance
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'call:accept', callId: current.callId }));
      } else {
        reconnectWsRef.current?.();
      }
      apiFetch(`/api/calls/${encodeURIComponent(current.callId)}/accept`, {
        method: 'POST',
      }).catch(() => {});

      await acquireUserMedia(current.callType, 'user');
      if (!callSessionRef.current || callSessionRef.current.callId !== current.callId) {
        if (localStreamRef.current) {
          localStreamRef.current.getTracks().forEach((tr) => tr.stop());
          localStreamRef.current = null;
        }
        return;
      }

      const pc = createPeerConnection(current.callId, current.peer.id, current.callType, false);
      scheduleRelayFallback(current.callId, current.peer.id, current.callType);

      if (pendingOfferRef.current && pendingOfferRef.current.callId === current.callId) {
        const { sdp, fromUserId } = pendingOfferRef.current;
        pendingOfferRef.current = null;
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
        for (const cand of pendingIceRef.current) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        pendingIceRef.current = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        wsRef.current?.send(
          JSON.stringify({
            type: 'webrtc:answer',
            callId: current.callId,
            targetUserId: fromUserId,
            sdp: pc.localDescription,
          })
        );
      } else if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'call:sync', callId: current.callId }));
      }
    },
    [acquireUserMedia, createPeerConnection, scheduleRelayFallback, markCallIdHandled, stopAllRinging]
  );

  useEffect(() => {
    acceptIncomingCallRef.current = acceptIncomingCall;
  }, [acceptIncomingCall]);

  const rejectIncomingCall = () => {
    const current = callSessionRef.current;
    stopAllRinging(true);
    if (current && current.callId !== 'pending') {
      markCallIdHandled(current.callId);
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'call:reject', callId: current.callId }));
      }
      apiFetch(`/api/calls/${encodeURIComponent(current.callId)}/decline`, {
        method: 'POST',
      }).catch(() => {});
    }
    cleanupCallMedia();
    refreshAllData();
  };

  const endActiveCall = () => {
    const current = callSessionRef.current;
    stopAllRinging(true);
    if (current) {
      if (current.callId === 'pending') {
        cancelledPendingOutgoingRef.current = true;
      } else {
        markCallIdHandled(current.callId);
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'call:end', callId: current.callId }));
        }
        apiFetch(`/api/calls/${encodeURIComponent(current.callId)}/end`, {
          method: 'POST',
        }).catch(() => {});
      }
    }
    cleanupCallMedia();
    refreshAllData();
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getAudioTracks()) {
        track.enabled = !next;
      }
    }
  };

  const toggleCamera = () => {
    const next = !cameraOff;
    setCameraOff(next);
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getVideoTracks()) {
        track.enabled = !next;
      }
    }
  };

  const flipCamera = async () => {
    const nextMode = facingMode === 'user' ? 'environment' : 'user';
    setFacingMode(nextMode);
    if (!localStreamRef.current) return;
    try {
      const newStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: nextMode },
        audio: false,
      });
      const newVideoTrack = newStream.getVideoTracks()[0];
      if (!newVideoTrack) return;
      const oldVideoTrack = localStreamRef.current.getVideoTracks()[0];
      if (oldVideoTrack) {
        localStreamRef.current.removeTrack(oldVideoTrack);
        oldVideoTrack.stop();
      }
      localStreamRef.current.addTrack(newVideoTrack);
      setLocalStream(new MediaStream(localStreamRef.current.getTracks()));

      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newVideoTrack);
      }
      if (relayActiveRef.current && relayRef.current && callSessionRef.current) {
        const cur = callSessionRef.current;
        relayRef.current.updateVideoStream(
          localStreamRef.current,
          cur.callType === 'video',
          dataSaverRef.current,
          () => cameraOffRef.current,
          (jpg) => {
            if (wsRef.current?.readyState === WebSocket.OPEN) {
              wsRef.current.send(
                JSON.stringify({
                  type: 'relay:video',
                  callId: cur.callId,
                  targetUserId: cur.peer.id,
                  jpg,
                })
              );
            }
          }
        );
      }
    } catch {
      // Device may only have one camera
    }
  };

  const unreadNotifsCount = Math.max(
    notifications.filter((n) => !n.isRead).length,
    incomingRequests.length
  );

  const totalUnreadChats = useMemo(
    () => homeFeed.reduce((sum, item) => sum + (item.unreadCount || 0), 0),
    [homeFeed]
  );

  const totalMissedCalls = useMemo(
    () => homeFeed.reduce((sum, item) => sum + (item.missedCount || 0), 0),
    [homeFeed]
  );

  const totalUnreadGroups = useMemo(
    () => Object.values(unreadByGroupId).reduce((sum, count) => sum + count, 0),
    [unreadByGroupId]
  );

  const groupCreatorContacts = useMemo(() => {
    const byId = new Map<string, PublicUser>();
    for (const f of friendsList) {
      if (f?.id && f.id !== user?.id && !blockedIdsRef.current.has(f.id)) {
        byId.set(f.id, f);
      }
    }
    for (const item of homeFeed) {
      const p = item.peer;
      if (p?.id && p.id !== user?.id && !blockedIdsRef.current.has(p.id) && !byId.has(p.id)) {
        byId.set(p.id, p);
      }
    }
    return Array.from(byId.values());
  }, [friendsList, homeFeed, user?.id]);

  const scopedStoryGroups = useMemo(() => {
    if (storyViewerScope === 'fof') {
      return storyGroups.filter((g) => g.relation === 'friend_of_friend');
    }
    return storyGroups.filter((g) => g.relation !== 'friend_of_friend');
  }, [storyGroups, storyViewerScope]);

  const sendChatTyping = useCallback((targetUserId: string, isTyping: boolean) => {
    if (privacyOverviewRef.current?.settings.typingIndicatorEnabled === false) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !targetUserId) return;
    try {
      ws.send(JSON.stringify({ type: 'chat:typing', targetUserId, isTyping }));
    } catch {
      // Ignore WS send failure
    }
  }, []);

  const sendGroupTyping = useCallback((groupId: string, isTyping: boolean) => {
    if (privacyOverviewRef.current?.settings.typingIndicatorEnabled === false) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !groupId) return;
    try {
      ws.send(JSON.stringify({ type: 'chat:typing', groupId, isTyping }));
    } catch {
      // Ignore WS send failure
    }
  }, []);

  const upsertGroupInState = useCallback((updatedGroup: ChatGroup) => {
    setChatGroups((prev) => {
      const exists = prev.some((g) => g.id === updatedGroup.id);
      return exists
        ? prev.map((g) => (g.id === updatedGroup.id ? updatedGroup : g))
        : [updatedGroup, ...prev];
    });
    setActiveChatGroup((prev) => (prev?.id === updatedGroup.id ? updatedGroup : prev));
    setGroupInfoTarget((prev) => (prev?.id === updatedGroup.id ? updatedGroup : prev));
  }, []);

  const updateChatPreferences = useCallback(
    async (
      peerId: string,
      patch: {
        isPinned?: boolean;
        isArchived?: boolean;
        isMuted?: boolean;
        isHidden?: boolean;
        hidePreviews?: boolean;
        screenshotProtection?: boolean;
      }
    ) => {
      setHomeFeed((prev) =>
        patch.isHidden === true
          ? prev.filter((item) => item.peer.id !== peerId)
          : prev.map((item) =>
              item.peer.id === peerId
                ? {
                    ...item,
                    pinned: patch.isPinned !== undefined ? patch.isPinned : item.pinned,
                    archived: patch.isArchived !== undefined ? patch.isArchived : item.archived,
                    muted: patch.isMuted !== undefined ? patch.isMuted : item.muted,
                    hidePreviews:
                      patch.hidePreviews !== undefined ? patch.hidePreviews : item.hidePreviews,
                    screenshotProtection:
                      patch.screenshotProtection !== undefined
                        ? patch.screenshotProtection
                        : item.screenshotProtection,
                  }
                : item
            )
      );
      try {
        const res = await apiFetch<{
          ok: boolean;
          isPinned: boolean;
          isArchived: boolean;
          isMuted: boolean;
          isHidden?: boolean;
          hidePreviews?: boolean;
          screenshotProtection?: boolean;
        }>(`/api/chats/${encodeURIComponent(peerId)}/preferences`, {
          method: 'PATCH',
          headers: hiddenUnlockTokenRef.current
            ? { 'x-hidden-chat-unlock': hiddenUnlockTokenRef.current }
            : undefined,
          body: JSON.stringify(patch),
        });
        if (res.isHidden) {
          if (user?.phoneE164) {
            removeHiddenChatFromLocalHistory(user.phoneE164, peerId);
          }
          setHiddenChatsCount((c) => c + 1);
          void refreshAllData();
          void refreshPrivacyOverview();
        } else if (patch.isHidden === false) {
          void refreshAllData();
          void refreshPrivacyOverview();
        } else {
          setHomeFeed((prev) =>
            prev.map((item) =>
              item.peer.id === peerId
                ? {
                    ...item,
                    pinned: res.isPinned,
                    archived: res.isArchived,
                    muted: res.isMuted,
                    hidePreviews: Boolean(res.hidePreviews),
                    screenshotProtection: Boolean(res.screenshotProtection),
                  }
                : item
            )
          );
        }
      } catch (err) {
        if (err instanceof Error && err.message) {
          setCallNotice(err.message);
          window.setTimeout(() => setCallNotice(null), 5000);
        }
        refreshAllData();
      }
    },
    [refreshAllData, refreshPrivacyOverview, user?.phoneE164]
  );

  const clearMissedFeedBadgesLocally = useCallback(
    (peerId?: string, clearUnreadToo = false) => {
      setHomeFeed((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (peerId && item.peer.id !== peerId) return item;
          const nextMissed = 0;
          const nextUnread = clearUnreadToo && peerId ? 0 : item.unreadCount;
          if ((item.missedCount || 0) === nextMissed && item.unreadCount === nextUnread) {
            return item;
          }
          changed = true;
          return { ...item, missedCount: nextMissed, unreadCount: nextUnread };
        });
        return changed ? next : prev;
      });
      setNotifications((prev) =>
        prev.map((n) => {
          const isMissed = n.category === 'missed_calls' || n.type === 'missed_call';
          if (!isMissed || n.isRead) return n;
          if (peerId && n.relatedUserId && n.relatedUserId !== peerId) return n;
          return { ...n, isRead: true };
        })
      );
      if (user?.phoneE164) {
        const snap = loadLocalHistory(user.phoneE164);
        snap.homeFeed = snap.homeFeed.map((item) => {
          if (peerId && item.peer.id !== peerId) return item;
          return {
            ...item,
            missedCount: 0,
            unreadCount: clearUnreadToo && peerId ? 0 : item.unreadCount,
          };
        });
        saveLocalHistory(snap);
      }
    },
    [user?.phoneE164]
  );

  const markMissedCallsSeen = useCallback(
    async (peerId?: string, clearUnreadToo = false) => {
      clearMissedFeedBadgesLocally(peerId, clearUnreadToo);
      try {
        await apiFetch('/api/calls/mark-seen', {
          method: 'POST',
          body: JSON.stringify(peerId ? { peerId } : {}),
        });
        void refreshAllData();
      } catch {
        // Keep optimistic UI state; next refresh will sync
      }
    },
    [clearMissedFeedBadgesLocally, refreshAllData]
  );

  const openChatWithPeer = useCallback(
    (peer: PublicUser) => {
      setActiveChatGroup(null);
      setActiveChatFriend(peer);
      setIncomingMsgToast((curr) => (curr && !curr.group && curr.sender.id === peer.id ? null : curr));
      void markMissedCallsSeen(peer.id, true);
    },
    [markMissedCallsSeen]
  );

  useEffect(() => {
    openChatWithPeerRef.current = openChatWithPeer;
  }, [openChatWithPeer]);

  const openGroupChat = useCallback((group: ChatGroup) => {
    setActiveChatFriend(null);
    setActiveChatGroup(group);
    setIncomingMsgToast((curr) => (curr?.group?.id === group.id ? null : curr));
    setUnreadByGroupId((prev) => {
      if (!prev[group.id]) return prev;
      const next = { ...prev };
      delete next[group.id];
      return next;
    });
    apiFetch(`/api/groups/${encodeURIComponent(group.id)}/read`, {
      method: 'POST',
    }).catch(() => {});
  }, []);

  useEffect(() => {
    openGroupChatRef.current = openGroupChat;
  }, [openGroupChat]);

  const respondGroupInvitation = useCallback(
    async (inviteId: string, action: 'accept' | 'reject') => {
      const res = await apiFetch<{ ok: boolean; group?: ChatGroup }>(
        `/api/group-invitations/${encodeURIComponent(inviteId)}/respond`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        }
      );
      setGroupInvitations((prev) => prev.filter((i) => i.id !== inviteId));
      if (action === 'accept' && res.group) {
        upsertGroupInState(res.group);
        openGroupChat(res.group);
      }
      await refreshAllData();
    },
    [upsertGroupInState, openGroupChat, refreshAllData]
  );

  const openCallHistoryView = useCallback(() => {
    setSubPage(null);
    setActiveTab('calls');
    void markMissedCallsSeen();
  }, [markMissedCallsSeen]);

  useEffect(() => {
    if (!user?.id) return;
    if (activeTab === 'calls' || subPage === 'calls') {
      void markMissedCallsSeen();
    }
  }, [user?.id, activeTab, subPage, markMissedCallsSeen]);

  const markNotificationReadLocal = useCallback(
    async (notificationId?: string | null) => {
      if (!notificationId) return;
      const target = notifications.find((n) => n.id === notificationId);
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, isRead: true } : n))
      );
      if (target && (target.category === 'missed_calls' || target.type === 'missed_call')) {
        clearMissedFeedBadgesLocally(target.relatedUserId || undefined);
      }
      await apiFetch(`/api/notifications/${encodeURIComponent(notificationId)}/read`, {
        method: 'POST',
      }).catch(() => {});
      if (target && (target.category === 'missed_calls' || target.type === 'missed_call')) {
        void refreshAllData();
      }
    },
    [notifications, clearMissedFeedBadgesLocally, refreshAllData]
  );

  const handleMarkAllNotificationsRead = useCallback(
    async (category?: 'all' | NotificationCategory) => {
      const catQuery = category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
      if (!category || category === 'all' || category === 'missed_calls') {
        clearMissedFeedBadgesLocally();
      }
      await apiFetch(`/api/notifications/read-all${catQuery}`, {
        method: 'POST',
        body: JSON.stringify(category && category !== 'all' ? { category } : {}),
      }).catch(() => {});
      setNotifications((prev) =>
        prev.map((n) =>
          !category || category === 'all' || n.category === category ? { ...n, isRead: true } : n
        )
      );
      void refreshAllData();
    },
    [clearMissedFeedBadgesLocally, refreshAllData]
  );

  const handleDeleteNotification = useCallback(
    async (notificationId: string) => {
      setNotifications((prev) => prev.filter((n) => n.id !== notificationId));
      await apiFetch(`/api/notifications/${encodeURIComponent(notificationId)}`, {
        method: 'DELETE',
      }).catch(() => {});
      void refreshAllData();
    },
    [refreshAllData]
  );

  const handleClearAllNotifications = useCallback(
    async (category?: 'all' | NotificationCategory) => {
      const catQuery = category && category !== 'all' ? `?category=${encodeURIComponent(category)}` : '';
      setNotifications((prev) =>
        !category || category === 'all' ? [] : prev.filter((n) => n.category !== category)
      );
      await apiFetch(`/api/notifications${catQuery}`, {
        method: 'DELETE',
      }).catch(() => {});
      void refreshAllData();
    },
    [refreshAllData]
  );

  const handleNotificationDeepLink = useCallback(
    async (target: {
      targetType?: string | null;
      targetId?: string | null;
      notificationId?: string | null;
      subView?: string | null;
      notificationType?: string | null;
    }) => {
      setNotificationsOpen(false);
      if (target.notificationId) {
        void markNotificationReadLocal(target.notificationId);
      }

      const kind = String(target.targetType || '').trim();
      const targetId = target.targetId ? String(target.targetId).trim() : '';

      if (kind === 'hidden_chats') {
        setSubPage(null);
        setActiveTab('settings');
        setSettingsSectionTarget('privacy');
        setPrivacyDeepLink('hiddenChats');
        return;
      }

      if (kind === 'chat' && targetId) {
        let peer: PublicUser | null =
          friendsListRef.current.find((f) => f.id === targetId) ||
          homeFeedRef.current.find((i) => i.peer.id === targetId)?.peer ||
          null;
        if (!peer) {
          try {
            const res = await apiFetch<{ user: PublicUser }>(
              `/api/users/${encodeURIComponent(targetId)}/profile`
            );
            peer = res.user || null;
          } catch {
            peer = null;
          }
        }
        if (peer) {
          openChatWithPeerRef.current(peer);
          return;
        }
      }

      if (kind === 'calls') {
        openCallHistoryView();
        return;
      }

      if (kind === 'group_invites' || target.notificationType === 'group_invite') {
        setSubPage(null);
        setActiveTab('groups');
        void refreshAllData();
        return;
      }

      if (kind === 'group' && targetId) {
        const matched = chatGroupsRef.current.find((g) => g.id === targetId);
        if (matched) {
          openGroupChatRef.current(matched);
          return;
        }
        try {
          const res = await apiFetch<{ group: ChatGroup }>(
            `/api/groups/${encodeURIComponent(targetId)}`
          );
          if (res.group) {
            upsertGroupInState(res.group);
            openGroupChatRef.current(res.group);
            return;
          }
        } catch {
          // Group may be unavailable
        }
        setSubPage(null);
        setActiveTab('groups');
        return;
      }

      if (kind === 'family') {
        setSubPage(null);
        setActiveTab('settings');
        setSettingsSectionTarget('familyGuard');
        void refreshFamilyOverview();
        return;
      }

      if (kind === 'security') {
        setSubPage(null);
        setActiveTab('settings');
        setSecurityDeepLink(target.subView === 'passcode' ? 'overview' : 'devices');
        return;
      }

      if (kind === 'privacy') {
        setSubPage(null);
        setActiveTab('settings');
        setSettingsSectionTarget('privacy');
        setPrivacyDeepLink('dashboard');
        void refreshPrivacyOverview();
        return;
      }

      if (kind === 'notifications') {
        setSubPage(null);
        setActiveTab('settings');
        setSettingsSectionTarget('notifications');
        return;
      }

      if (kind === 'stories' && targetId) {
        setSubPage(null);
        setActiveTab('home');
        setStoryViewerScope('friends');
        setStoryViewerTarget(targetId === user?.id ? 'self' : targetId);
        return;
      }

      if (targetId) {
        const matchedPeer =
          friendsListRef.current.find((f) => f.id === targetId) ||
          homeFeedRef.current.find((item) => item.peer.id === targetId)?.peer ||
          null;
        setProfileModalTarget({ userId: targetId, initialUser: matchedPeer });
      }
    },
    [
      markNotificationReadLocal,
      openCallHistoryView,
      refreshAllData,
      refreshFamilyOverview,
      refreshPrivacyOverview,
      upsertGroupInState,
      user?.id,
    ]
  );

  // Register device notification token for current account session
  useEffect(() => {
    if (!user?.id || typeof window === 'undefined') return;
    if (registeredTokenForUserRef.current === user.id) return;
    registeredTokenForUserRef.current = user.id;

    let devToken = '';
    try {
      devToken = window.localStorage.getItem('easycall_device_notif_token') || '';
      if (!devToken) {
        const prefix = hasNativeAndroidBridge() ? 'android' : 'web';
        const rand =
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        devToken = `${prefix}_${rand}`;
        window.localStorage.setItem('easycall_device_notif_token', devToken);
      }
    } catch {
      return;
    }

    apiFetch('/api/devices/token', {
      method: 'POST',
      body: JSON.stringify({
        platform: hasNativeAndroidBridge() ? 'android' : 'web',
        token: devToken,
      }),
    }).catch(() => {});
  }, [user?.id]);

  // Native Android notification tap deep-linking (cold launch & foreground resume)
  useEffect(() => {
    if (!user || booting) return;
    const processPendingNativeTarget = () => {
      const pending = consumeNativePendingNotificationTarget();
      if (pending) {
        void handleNotificationDeepLink({
          targetType: pending.targetType,
          targetId: pending.targetId,
          notificationId: pending.notificationId,
        });
      }
    };
    const onNativeNotificationOpen = (ev: Event) => {
      const detail = (ev as CustomEvent<PendingNativeNotificationTarget>).detail;
      if (detail && detail.targetType) {
        void handleNotificationDeepLink({
          targetType: detail.targetType,
          targetId: detail.targetId,
          notificationId: detail.notificationId,
        });
      } else {
        processPendingNativeTarget();
      }
    };
    processPendingNativeTarget();
    window.addEventListener('easycall:notification-open', onNativeNotificationOpen);
    window.addEventListener('easycall:resume', processPendingNativeTarget);
    return () => {
      window.removeEventListener('easycall:notification-open', onNativeNotificationOpen);
      window.removeEventListener('easycall:resume', processPendingNativeTarget);
    };
  }, [user, booting, handleNotificationDeepLink]);

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white dark:bg-slate-950">
        <div className="flex flex-col items-center gap-4">
          <img
            src="/easycall-logo.png"
            alt="EASY CALL"
            className="h-16 w-16 rounded-full object-cover shadow-md"
          />
          <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
            EASY CALL
          </p>
        </div>
      </div>
    );
  }

  if (!user && sessionReconnectError && getAuthToken()) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white dark:bg-slate-950 px-6">
        <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 text-center shadow-lg">
          <img
            src="/easycall-logo.png"
            alt="EASY CALL"
            className="mx-auto h-14 w-14 rounded-full object-cover shadow"
          />
          <h2 className="mt-4 font-display text-lg font-bold text-slate-900 dark:text-white">
            EASY CALL
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            {sessionReconnectError}
          </p>
          <button
            type="button"
            onClick={() => {
              setBooting(true);
              void restoreSession();
            }}
            className="mt-5 w-full min-h-[44px] rounded-xl bg-[#1D8BF1] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#1979D2]"
          >
            Reconnect Account
          </button>
          <button
            type="button"
            onClick={() => {
              clearCachedSelfProfile();
              clearNativeSessionAuth();
              setAuthToken(null);
              setSessionReconnectError(null);
            }}
            className="mt-2.5 w-full min-h-[40px] rounded-xl px-4 py-2 text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
          >
            Switch Account / Sign Out
          </button>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <UpdateNotificationBanner
          visible={Boolean(pendingUpdateBuildId)}
          updating={applyingOtaUpdate}
          error={otaUpdateError}
          onUpdate={() => void handleApplyOtaUpdate()}
          onDismiss={handleDismissOtaUpdate}
        />
        <WelcomeAuth
          language={language}
          onChangeLanguage={setLanguage}
          darkMode={darkMode}
          onToggleDarkMode={handleToggleDarkMode}
          onAuthenticated={(u, tok) => {
            justAuthenticatedRef.current = true;
            sessionUnlockedRef.current = true;
            setAppLocked(false);
            setAuthToken(tok, u.id);
            const apiBase = resolveApiUrl('');
            if (/^https?:\/\//i.test(apiBase)) {
              syncNativeSessionAuth(apiBase, tok, u.id);
            }
            saveCachedSelfProfile(u);
            setSessionReconnectError(null);
            setUser(u);
            setLanguage(u.language || loadStoredLanguage() || 'en');
            void refreshSecurityOverview(false);
            void refreshFamilyOverview();
            void refreshPrivacyOverview();
            void refreshNotificationSettings();
            void refreshPersonalization();
            setHiddenUnlockToken(null);
          }}
          onOpenAdmin={onOpenAdmin}
        />
      </>
    );
  }

  const chatBadgeCount = totalUnreadChats;
  const headerTitle =
    subPage === 'newContacts'
      ? t('contactsTitle')
      : subPage === 'calls'
        ? t('navCalls')
        : activeTab === 'contacts'
          ? t('navContacts')
          : activeTab === 'groups'
            ? t('navGroups')
            : activeTab === 'calls'
              ? t('navCalls')
              : activeTab === 'profile'
                ? t('navProfile')
                : activeTab === 'settings'
                  ? t('navSettings')
                  : t('navChats');

  const handleSessionReset = (clearHistoryToo: boolean) => {
    const prevUserId = user?.id || null;
    if (prevUserId && getAuthToken()) {
      try {
        const devToken = window.localStorage.getItem('easycall_device_notif_token') || '';
        if (devToken) {
          void apiFetch('/api/devices/token', {
            method: 'DELETE',
            body: JSON.stringify({ token: devToken }),
          }).catch(() => {});
        }
      } catch {
        // Ignore storage errors
      }
    }
    registeredTokenForUserRef.current = null;
    clearCachedSelfProfile();
    if (clearHistoryToo && user) {
      clearLocalHistory(user.phoneE164);
    } else if (!clearHistoryToo && user?.phoneE164) {
      try {
        const currentLocal = loadLocalHistory(user.phoneE164);
        const flushedSnap = mergeLocalSnapshots(user.phoneE164, currentLocal, {
          selfUserId: user.id,
          knownSelfIds: [user.id],
          selfProfileSummary: {
            displayName: user.displayName || currentLocal.selfProfileSummary?.displayName || '',
            bio: user.bio || currentLocal.selfProfileSummary?.bio || '',
          },
          phoneE164: user.phoneE164,
          homeFeed,
          friendsList,
          calls,
          threads: currentLocal.threads,
          updatedAt: Date.now(),
        });
        saveLocalHistory(flushedSnap);
      } catch {
        // Ignore snapshot flush error on logout
      }
    }
    cleanupCallMedia();
    clearNativeSessionAuth();
    setAuthToken(null);
    historyRestoredPhoneRef.current = null;
    callPermCheckedKeyRef.current = null;
    setCallPermModalOpen(false);
    blockedIdsRef.current.clear();
    setSubPage(null);
    setActiveTab('home');
    setProfileMenuOpen(false);
    setProfileInitialEditOpen(false);
    setQuickMenuOpen(false);
    setSearchOpen(false);
    setActiveChatFriend(null);
    setActiveChatGroup(null);
    setGroupInfoTarget(null);
    setUnreadByGroupId({});
    setGroupInvitations([]);
    setGroupCreatorOpen(false);
    setChatGroups([]);
    setStoryCreatorOpen(false);
    setStoryViewerTarget(null);
    setMyStories([]);
    setStoryGroups([]);
    sessionUnlockedRef.current = false;
    setAppLocked(false);
    setSecurityOverview(null);
    setSecurityDeepLink(null);
    setFamilyOverview(null);
    setSettingsSectionTarget(null);
    setPrivacyOverview(null);
    setNotificationSettings(null);
    setUnreadByCategory(undefined);
    setHiddenChatsCount(0);
    setHiddenUnlockToken(null);
    setPrivacyDeepLink(null);
    setSecurityAlertBanner(null);
    setUser(null);
    setHomeFeed([]);
    setFriendsList([]);
    setCalls([]);
    setLiveMessages([]);
    Object.values(typingTimersRef.current).forEach((id) => window.clearTimeout(id));
    typingTimersRef.current = {};
    setTypingByUserId({});
    Object.values(groupTypingTimersRef.current).forEach((id) => window.clearTimeout(id));
    groupTypingTimersRef.current = {};
    setGroupTypingByGroupId({});
    setLastChatStatusEvent(null);
    if (msgToastTimerRef.current !== null) {
      window.clearTimeout(msgToastTimerRef.current);
      msgToastTimerRef.current = null;
    }
    setIncomingMsgToast(null);
    notifiedMessageIdsRef.current.clear();
    setNotifications([]);
    setIncomingRequests([]);
    setOutgoingRequests([]);
  };
  handleSessionResetRef.current = handleSessionReset;

  // Root-level un-bypassable App Passcode Lock gate (never blocks active/incoming calls)
  if (appLocked && !callSession) {
    const gateOverview: SecurityOverview = securityOverview || {
      passcodeEnabled: true,
      passcodeLength: 4,
      autoLockSeconds: 60,
      lockOnMinimize: true,
      lockOnScreenOff: true,
      biometricEnabled: false,
      biometricCredentialCount: 0,
      biometricCredentialIds: [],
      newDeviceAlerts: true,
      activeDeviceCount: 1,
      currentSessionId: null,
      passcodeLockedUntil: 0,
    };
    return (
      <>
        <AppLockScreen
          user={user}
          overview={gateOverview}
          onUnlocked={(updatedOv) => {
            sessionUnlockedRef.current = true;
            lastActivityAtRef.current = Date.now();
            setAppLocked(false);
            if (updatedOv) {
              setSecurityOverview(updatedOv);
            } else {
              void refreshSecurityOverview(false);
            }
          }}
          onSignOut={async () => {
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
            handleSessionReset(false);
          }}
        />
        <CallOverlay
          language={language}
          session={callSession}
          localStream={localStream}
          remoteStream={remoteStream}
          muted={muted}
          cameraOff={cameraOff}
          speakerOn={speakerOn}
          dataSaver={user.dataSaver}
          durationSec={callDurationSec}
          mediaError={mediaError}
          relayVideoFrame={relayVideoFrame}
          relayActive={relayActive}
          onAccept={() => acceptIncomingCall()}
          onReject={rejectIncomingCall}
          onEnd={endActiveCall}
          onToggleMute={toggleMute}
          onToggleCamera={toggleCamera}
          onFlipCamera={flipCamera}
          onToggleSpeaker={() => {
            setSpeakerOn((prev) => {
              const next = !prev;
              setNativeSpeakerphone(next);
              if (!hasNativeAndroidBridge()) {
                relayRef.current?.setOutputGain(next ? 1 : 0.45);
              }
              return next;
            });
          }}
        />
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F6FA] dark:bg-slate-950 text-slate-900 dark:text-slate-100 pb-safe">
      <UpdateNotificationBanner
        visible={Boolean(pendingUpdateBuildId)}
        updating={applyingOtaUpdate}
        error={otaUpdateError}
        onUpdate={() => void handleApplyOtaUpdate()}
        onDismiss={handleDismissOtaUpdate}
      />

      {/* Modern imo-inspired Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-slate-100 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md pt-safe">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-3.5">
          <div className="flex items-center gap-3 min-w-0">
            {activeTab !== 'home' || subPage !== null ? (
              <button
                type="button"
                onClick={() => {
                  setProfileInitialEditOpen(false);
                  if (subPage !== null) {
                    setSubPage(null);
                  } else {
                    setSubPage(null);
                    setActiveTab('home');
                  }
                }}
                aria-label={t('back')}
                className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setProfileMenuOpen(true)}
                aria-label="Open Profile Menu"
                className="relative flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[#0088FF] shrink-0"
              >
                <Avatar
                  src={user.avatarUrl}
                  name={user.displayName || user.phoneE164}
                  size="xs"
                />
                <span
                  title={wsConnected ? 'Connected' : 'Connecting'}
                  className={`absolute bottom-0.5 end-0.5 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-slate-900 ${
                    wsConnected ? 'bg-[#22C55E]' : 'bg-amber-400'
                  }`}
                />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="font-display text-[19px] font-bold tracking-tight text-slate-900 dark:text-white truncate">
                {headerTitle}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (activeTab === 'contacts' && !subPage) {
                  setSearchOpen(true);
                } else {
                  setSubPage(null);
                  setActiveTab('home');
                  setSearchOpen(true);
                }
              }}
              aria-label="Search chats and contacts"
              title="Search"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Search className="h-[19px] w-[19px]" />
            </button>

            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              aria-label={t('notifications')}
              title={t('notifications')}
              className="relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <Bell className="h-[19px] w-[19px]" />
              {unreadNotifsCount > 0 && (
                <span className="absolute top-1.5 end-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[9.5px] font-bold text-white tabular-nums">
                  {unreadNotifsCount > 99 ? '99+' : unreadNotifsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                if (activeTab === 'groups' && !subPage) {
                  setGroupCreatorOpen(true);
                } else if (activeTab === 'contacts' && !subPage) {
                  setSubPage('newContacts');
                } else {
                  setSubPage(null);
                  setActiveTab('home');
                  setNewChatTrigger((n) => n + 1);
                }
              }}
              aria-label={t('newChat')}
              title={t('newChat')}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40"
            >
              <MessageSquarePlus className="h-[20px] w-[20px]" />
            </button>
          </div>
        </div>
      </header>

      {!isOnline && !wsConnected && (
        <div className="bg-amber-500 px-4 py-1.5 text-center text-xs font-semibold text-white">
          {t('offlineBanner')}
        </div>
      )}

      {securityAlertBanner && !callSession && (
        <div className="mx-auto max-w-3xl px-3 pt-2">
          <div
            className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs shadow-xs ${
              securityAlertBanner.suspicious
                ? 'border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/60 text-rose-900 dark:text-rose-200'
                : 'border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="min-w-0">
                <p className="font-bold">{securityAlertBanner.title}</p>
                <p className="text-[11px] opacity-90 truncate">{securityAlertBanner.body}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (securityAlertBanner.notificationId) {
                    void apiFetch(
                      `/api/notifications/${encodeURIComponent(
                        securityAlertBanner.notificationId
                      )}/read`,
                      { method: 'POST' }
                    ).catch(() => {});
                  }
                  setSecurityAlertBanner(null);
                  setSubPage(null);
                  setActiveTab('settings');
                  setSecurityDeepLink('devices');
                }}
                className="rounded-lg bg-slate-900 dark:bg-white px-2.5 py-1 text-[11px] font-semibold text-white dark:text-slate-900"
              >
                Review Devices
              </button>
              <button
                type="button"
                onClick={() => setSecurityAlertBanner(null)}
                className="text-[11px] font-bold underline"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {callNotice && (
        <div className="mx-auto max-w-3xl px-3 pt-2">
          <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50 px-3.5 py-2.5 text-xs sm:text-sm font-medium text-amber-900 dark:text-amber-200 shadow-xs">
            <span>{callNotice}</span>
            <button
              type="button"
              onClick={() => setCallNotice(null)}
              className="text-xs font-bold underline shrink-0"
            >
              OK
            </button>
          </div>
        </div>
      )}

      {incomingMsgToast && !callSession && (
        <div className="fixed top-3 inset-x-0 z-40 mx-auto max-w-md px-3 pointer-events-none">
          <div className="pointer-events-auto flex items-center justify-between gap-2.5 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-3 py-2.5 shadow-xl">
            <button
              type="button"
              onClick={() => {
                const targetGroup = incomingMsgToast.group;
                const actionPeer = incomingMsgToast.actionPeer || incomingMsgToast.sender;
                const isHidden = Boolean(incomingMsgToast.isHidden);
                setIncomingMsgToast(null);
                if (targetGroup) {
                  openGroupChat(targetGroup);
                } else if (isHidden) {
                  setSubPage(null);
                  setActiveTab('settings');
                  setSettingsSectionTarget('privacy');
                  setPrivacyDeepLink('hiddenChats');
                } else {
                  openChatWithPeer(actionPeer);
                }
              }}
              className="flex flex-1 items-center gap-2.5 min-w-0 text-start"
            >
              <Avatar
                src={incomingMsgToast.sender.avatarUrl}
                name={
                  incomingMsgToast.sender.displayName ||
                  incomingMsgToast.sender.phoneE164 ||
                  'User'
                }
                size="sm"
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {incomingMsgToast.sender.displayName || incomingMsgToast.sender.phoneE164}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  {incomingMsgToast.preview}
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setIncomingMsgToast(null)}
              aria-label="Dismiss message notification"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className="mx-auto max-w-3xl shadow-xs">
        {subPage === 'newContacts' ? (
          <ContactsPanel
            language={language}
            incomingRequests={incomingRequests}
            outgoingRequests={outgoingRequests}
            onRefreshAll={refreshAllData}
            onOpenQrScanner={() => {
              setQrInitialTab('scan');
              setQrOpen(true);
            }}
          />
        ) : subPage === 'calls' || activeTab === 'calls' ? (
          <CallsTab
            language={language}
            calls={calls}
            onPreviewPhoto={setPhotoPreview}
            onClearHistory={async () => {
              await apiFetch('/api/calls', { method: 'DELETE' }).catch(() => {});
              setCalls([]);
              if (user) {
                const snap = loadLocalHistory(user.phoneE164);
                snap.calls = [];
                snap.homeFeed = snap.homeFeed.map((item) => ({ ...item, lastCall: null }));
                saveLocalHistory(snap);
              }
              refreshAllData();
            }}
            onCallback={startOutgoingCall}
          />
        ) : activeTab === 'contacts' ? (
          <ContactsTabView
            selfUser={user}
            language={language}
            friendsList={friendsList}
            homeFeed={homeFeed}
            chatGroups={chatGroups}
            incomingRequests={incomingRequests}
            unreadNotificationsCount={unreadNotifsCount}
            missedCallsCount={totalMissedCalls}
            searchOpen={searchOpen}
            onCloseSearch={() => setSearchOpen(false)}
            onOpenNewContacts={() => setSubPage('newContacts')}
            onOpenQrScanner={() => {
              setQrInitialTab('scan');
              setQrOpen(true);
            }}
            onOpenMyQr={() => {
              setQrInitialTab('my');
              setQrOpen(true);
            }}
            onOpenCallHistory={openCallHistoryView}
            onOpenNotifications={() => setNotificationsOpen(true)}
            onOpenChat={openChatWithPeer}
            onOpenGroupChat={openGroupChat}
            onStartCall={startOutgoingCall}
            onRespondFriendRequest={respondFriendRequest}
            onPreviewPhoto={setPhotoPreview}
          />
        ) : activeTab === 'groups' ? (
          <GroupsTabView
            selfUser={user}
            chatGroups={chatGroups}
            unreadByGroupId={unreadByGroupId}
            invitations={groupInvitations}
            initialInviteToken={initialGroupInviteToken}
            onClearInitialInviteToken={() => {
              setInitialGroupInviteToken(null);
              if (typeof window !== 'undefined' && window.location.search.includes('groupInvite=')) {
                const url = new URL(window.location.href);
                url.searchParams.delete('groupInvite');
                window.history.replaceState({}, '', url.pathname + url.search + url.hash);
              }
            }}
            onOpenGroupChat={openGroupChat}
            onCreateGroup={() => setGroupCreatorOpen(true)}
            onRespondInvitation={respondGroupInvitation}
            onJoinedViaLink={(grp) => {
              upsertGroupInState(grp);
              openGroupChat(grp);
              void refreshAllData();
            }}
          />
        ) : activeTab === 'profile' ? (
          <ProfileTabView
            selfUser={user}
            language={language}
            darkMode={darkMode}
            privacyOverview={privacyOverview}
            initialEditOpen={profileInitialEditOpen}
            onClearInitialEditOpen={() => setProfileInitialEditOpen(false)}
            onToggleDarkMode={handleToggleDarkMode}
            onUserUpdated={(updated) => {
              saveCachedSelfProfile(updated);
              setUser(updated);
              setLanguage(updated.language || loadStoredLanguage() || 'en');
            }}
            onOpenMyQr={() => {
              setQrInitialTab('my');
              setQrOpen(true);
            }}
            onOpenScanQr={() => {
              setQrInitialTab('scan');
              setQrOpen(true);
            }}
            onOpenSettings={(targetSection) => {
              setSubPage(null);
              if (targetSection) {
                setSettingsSectionTarget(targetSection);
              }
              setActiveTab('settings');
            }}
            onLoggedOut={() => handleSessionReset(false)}
            onPreviewPhoto={setPhotoPreview}
          />
        ) : activeTab === 'settings' ? (
          <SettingsDashboardView
            selfUser={user}
            language={language}
            darkMode={darkMode}
            isAdminEligible={isAdminEligible}
            unreadNotificationsCount={unreadNotifsCount}
            chatGroupsCount={chatGroups.length}
            chatGroups={chatGroups}
            blockedIdsRef={blockedIdsRef}
            friendsList={friendsList}
            securityOverview={securityOverview}
            familyOverview={familyOverview}
            privacyOverview={privacyOverview}
            notificationSettings={notificationSettings}
            personalization={personalization}
            storageSettings={storageSettings}
            hiddenUnlockToken={hiddenUnlockToken}
            initialSecuritySubView={securityDeepLink}
            initialSectionTarget={settingsSectionTarget}
            initialPrivacySubView={privacyDeepLink}
            onClearSecurityDeepLink={() => setSecurityDeepLink(null)}
            onClearSectionTarget={() => setSettingsSectionTarget(null)}
            onClearPrivacyDeepLink={() => setPrivacyDeepLink(null)}
            onSecurityOverviewUpdated={(ov) => {
              setSecurityOverview(ov);
              if (ov.passcodeEnabled) {
                sessionUnlockedRef.current = true;
              }
            }}
            onFamilyOverviewUpdated={(ov) => setFamilyOverview(ov)}
            onPrivacyOverviewUpdated={(ov) => {
              setPrivacyOverview(ov);
              setHiddenChatsCount(ov.hiddenChatsCount);
            }}
            onNotificationSettingsUpdated={(nextSettings) => setNotificationSettings(nextSettings)}
            onPersonalizationUpdated={(nextPersonalization) =>
              setPersonalization(normalizePersonalization(nextPersonalization))
            }
            onStorageSettingsUpdated={(nextStorage) => setStorageSettings(nextStorage)}
            onHiddenUnlockTokenChange={(tok) => setHiddenUnlockToken(tok)}
            onLockNow={() => {
              sessionUnlockedRef.current = false;
              setHiddenUnlockToken(null);
              setAppLocked(true);
            }}
            onToggleDarkMode={handleToggleDarkMode}
            onUserUpdated={(updated) => {
              saveCachedSelfProfile(updated);
              setUser(updated);
              setLanguage(updated.language || loadStoredLanguage() || 'en');
            }}
            onUserBlocked={handleUserBlocked}
            onUserUnblocked={handleUserUnblocked}
            onOpenChat={openChatWithPeer}
            onOpenProfile={() => {
              setSubPage(null);
              setActiveTab('profile');
            }}
            onOpenMediaGallery={() => setMediaGalleryOpen(true)}
            onOpenConversationFromMedia={(convType, convId, msgId) => {
              if (convType === 'group') {
                const grp = chatGroups.find((g) => g.id === convId);
                if (grp) {
                  setJumpToMessageId(msgId || null);
                  openGroupChat(grp);
                }
              } else {
                const peer =
                  friendsList.find((f) => f.id === convId) ||
                  homeFeed.find((h) => h.peer.id === convId)?.peer;
                if (peer) {
                  setJumpToMessageId(msgId || null);
                  openChatWithPeer(peer);
                }
              }
            }}
            onMessagesRestored={() => {
              void refreshAllData();
            }}
            onOpenNotificationsDrawer={() => setNotificationsOpen(true)}
            onOpenCreateGroup={() => setGroupCreatorOpen(true)}
            onOpenGroupChat={openGroupChat}
            onOpenGroupInfo={(grp) => setGroupInfoTarget(grp)}
            onGroupUpdated={upsertGroupInState}
            onOpenAdmin={onOpenAdmin}
            onLoggedOut={() => handleSessionReset(false)}
            onAccountDeleted={() => handleSessionReset(true)}
          />
        ) : (
          <HomeTab
            selfUser={user}
            language={language}
            homeFeed={homeFeed}
            chatGroups={chatGroups}
            recentCalls={calls}
            friendsList={friendsList}
            incomingRequests={incomingRequests}
            myStories={myStories}
            storyGroups={storyGroups}
            searchOpen={searchOpen}
            openNewMessageSeq={newChatTrigger}
            typingByUserId={typingByUserId}
            hiddenChatsCount={hiddenChatsCount}
            privacyOverview={privacyOverview}
            onCloseSearch={() => setSearchOpen(false)}
            onRespondFriendRequest={respondFriendRequest}
            onStartCall={startOutgoingCall}
            onOpenChat={openChatWithPeer}
            onOpenGroupChat={openGroupChat}
            onUpdateChatPreferences={updateChatPreferences}
            onOpenHiddenChats={() => {
              setSubPage(null);
              setActiveTab('settings');
              setSettingsSectionTarget('privacy');
              setPrivacyDeepLink('hiddenChats');
            }}
            onOpenStoryCreator={() => setStoryCreatorOpen(true)}
            onOpenStoryViewer={(target, scope) => {
              setStoryViewerScope(scope || (target === 'self' ? 'self' : 'friends'));
              setStoryViewerTarget(target);
            }}
            onPreviewPhoto={setPhotoPreview}
            onOpenNewContacts={() => setSubPage('newContacts')}
            onOpenGroupCreator={() => setGroupCreatorOpen(true)}
            onOpenQrScanner={() => {
              setQrInitialTab('scan');
              setQrOpen(true);
            }}
          />
        )}
      </main>

      {/* Profile Menu Drawer (Profile-centered primary navigation opened by tapping top-left avatar) */}
      <ProfileMenuDrawer
        open={profileMenuOpen}
        selfUser={user}
        language={language}
        darkMode={darkMode}
        wsConnected={wsConnected}
        activeTab={activeTab}
        unreadChatsCount={chatBadgeCount}
        incomingRequestsCount={incomingRequests.length}
        groupsBadgeCount={totalUnreadGroups + groupInvitations.length}
        missedCallsCount={totalMissedCalls}
        unreadNotificationsCount={unreadNotifsCount}
        securityOverview={securityOverview}
        familyOverview={familyOverview}
        privacyOverview={privacyOverview}
        onClose={() => setProfileMenuOpen(false)}
        onToggleDarkMode={handleToggleDarkMode}
        onNavigateTab={(tab) => {
          if (tab === 'calls') {
            openCallHistoryView();
          } else {
            setSubPage(null);
            setActiveTab(tab);
          }
        }}
        onOpenNewContacts={() => setSubPage('newContacts')}
        onOpenNewGroup={() => setGroupCreatorOpen(true)}
        onOpenMyFiles={() => setMediaGalleryOpen(true)}
        onOpenProfile={(editMode) => {
          setSubPage(null);
          setProfileInitialEditOpen(Boolean(editMode));
          setActiveTab('profile');
        }}
        onOpenSettingsSection={(targetSection, options) => {
          setSubPage(null);
          if (options?.securitySubView) {
            setSecurityDeepLink(options.securitySubView);
          }
          if (options?.privacySubView) {
            setPrivacyDeepLink(options.privacySubView);
          }
          setSettingsSectionTarget(targetSection);
          setActiveTab('settings');
        }}
        onOpenMyQr={() => {
          setQrInitialTab('my');
          setQrOpen(true);
        }}
        onPreviewPhoto={setPhotoPreview}
        onLoggedOut={() => handleSessionReset(false)}
      />

      {/* Quick Actions Bottom Sheet */}
      {quickMenuOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/45 backdrop-blur-xs"
          onClick={() => setQuickMenuOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl rounded-t-3xl bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 p-4 pb-safe shadow-2xl space-y-1"
          >
            <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-slate-300 dark:bg-slate-700" />
            <div className="flex items-center justify-between px-2 pb-2">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Quick Actions</p>
              <button
                type="button"
                onClick={() => setQuickMenuOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                setQuickMenuOpen(false);
                setGroupCreatorOpen(true);
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-xl px-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-start"
            >
              <Users className="h-5 w-5 text-[#0088FF]" />
              <span className="text-sm font-medium text-slate-900 dark:text-white">
                New Group Chat
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setQuickMenuOpen(false);
                setSubPage('newContacts');
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-xl px-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-start"
            >
              <UserPlus className="h-5 w-5 text-[#0088FF]" />
              <span className="text-sm font-medium text-slate-900 dark:text-white">
                New Contacts & Friend Requests
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setQuickMenuOpen(false);
                setQrInitialTab('scan');
                setQrOpen(true);
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-xl px-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-start"
            >
              <ScanLine className="h-5 w-5 text-emerald-500" />
              <span className="text-sm font-medium text-slate-900 dark:text-white">
                {t('scanQrCode')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setQuickMenuOpen(false);
                setQrInitialTab('my');
                setQrOpen(true);
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-xl px-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-start"
            >
              <QrCode className="h-5 w-5 text-amber-500" />
              <span className="text-sm font-medium text-slate-900 dark:text-white">
                {t('myQrCode')}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setQuickMenuOpen(false);
                openCallHistoryView();
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-xl px-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-start"
            >
              <PhoneCall className="h-5 w-5 text-[#0088FF]" />
              <span className="text-sm font-medium text-slate-900 dark:text-white">
                Call History
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setQuickMenuOpen(false);
                setMediaGalleryOpen(true);
              }}
              className="flex w-full min-h-[48px] items-center gap-3.5 rounded-xl px-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-start"
            >
              <FolderOpen className="h-5 w-5 text-sky-500" />
              <span className="text-sm font-medium text-slate-900 dark:text-white">
                Media Gallery
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setQuickMenuOpen(false);
                setNotificationsOpen(true);
              }}
              className="flex w-full min-h-[48px] items-center justify-between rounded-xl px-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-start"
            >
              <span className="flex items-center gap-3.5">
                <Bell className="h-5 w-5 text-indigo-500" />
                <span className="text-sm font-medium text-slate-900 dark:text-white">
                  {t('notifications')}
                </span>
              </span>
              {unreadNotifsCount > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white">
                  {unreadNotifsCount}
                </span>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Modals & Overlays */}
      <StoryCreatorModal
        open={storyCreatorOpen}
        onClose={() => setStoryCreatorOpen(false)}
        onCreated={refreshAllData}
      />

      <StoryViewerModal
        target={storyViewerTarget}
        selfUser={user}
        myStories={myStories}
        storyGroups={scopedStoryGroups}
        lastStoryReaction={lastStoryReaction}
        onStoryViewed={(storyId) => {
          locallyViewedStoryIdsRef.current.add(storyId);
          setStoryGroups((prev) =>
            prev.map((grp) => {
              if (!grp.stories.some((st) => st.id === storyId)) return grp;
              const nextStories = grp.stories.map((st) =>
                st.id === storyId ? { ...st, viewedByMe: true } : st
              );
              return {
                ...grp,
                hasUnviewed: nextStories.some((st) => !st.viewedByMe),
                stories: nextStories,
              };
            })
          );
        }}
        onStoryReacted={(storyId, liked, likeCount) => {
          setStoryGroups((prev) =>
            prev.map((grp) => ({
              ...grp,
              stories: grp.stories.map((st) =>
                st.id === storyId ? { ...st, likedByMe: liked, likeCount } : st
              ),
            }))
          );
        }}
        onStoryDeleted={(storyId) => {
          setMyStories((prev) => prev.filter((st) => st.id !== storyId));
        }}
        onClose={() => setStoryViewerTarget(null)}
        onAddMoreStory={() => setStoryCreatorOpen(true)}
        onRefreshStories={refreshAllData}
      />

      <GroupCreatorModal
        open={groupCreatorOpen}
        contacts={groupCreatorContacts}
        onClose={() => setGroupCreatorOpen(false)}
        onCreated={(grp, skippedPrivacyCount) => {
          setChatGroups((prev) => [grp, ...prev.filter((g) => g.id !== grp.id)]);
          setActiveChatFriend(null);
          setActiveChatGroup(grp);
          if (skippedPrivacyCount && skippedPrivacyCount > 0) {
            setCallNotice(
              `${skippedPrivacyCount} contact${
                skippedPrivacyCount === 1 ? ' was' : 's were'
              } not added because of their Group Privacy settings. Share the invite link instead.`
            );
            window.setTimeout(() => setCallNotice(null), 6000);
          }
          void refreshAllData();
        }}
      />

      <QrModal
        open={qrOpen}
        initialTab={qrInitialTab}
        selfUser={user}
        language={language}
        incomingRequests={incomingRequests}
        onRespondFriendRequest={respondFriendRequest}
        onClose={() => setQrOpen(false)}
        onRequestSent={refreshAllData}
      />

      <NotificationsDrawer
        open={notificationsOpen}
        language={language}
        notifications={notifications}
        unreadByCategory={unreadByCategory}
        incomingRequests={incomingRequests}
        onClose={() => setNotificationsOpen(false)}
        onMarkRead={(notificationId) => markNotificationReadLocal(notificationId)}
        onMarkAllRead={(category) => handleMarkAllNotificationsRead(category)}
        onDeleteNotification={(notificationId) => handleDeleteNotification(notificationId)}
        onClearAllNotifications={(category) => handleClearAllNotifications(category)}
        onOpenChat={(targetUserId, notificationId) =>
          void handleNotificationDeepLink({
            targetType: 'chat',
            targetId: targetUserId,
            notificationId,
          })
        }
        onOpenHiddenChats={(notificationId) =>
          void handleNotificationDeepLink({
            targetType: 'hidden_chats',
            notificationId,
          })
        }
        onOpenCalls={(notificationId) =>
          void handleNotificationDeepLink({
            targetType: 'calls',
            notificationId,
          })
        }
        onOpenStories={(authorId, notificationId) =>
          void handleNotificationDeepLink({
            targetType: 'stories',
            targetId: authorId,
            notificationId,
          })
        }
        onOpenProfile={(targetUserId, notificationId) =>
          void handleNotificationDeepLink({
            targetType: 'profile',
            targetId: targetUserId,
            notificationId,
          })
        }
        onOpenGroup={(targetGroupId, notificationType, notificationId) =>
          void handleNotificationDeepLink({
            targetType: notificationType === 'group_invite' ? 'group_invites' : 'group',
            targetId: targetGroupId,
            notificationType,
            notificationId,
          })
        }
        onOpenSecurityDevices={(notificationId, subView) =>
          void handleNotificationDeepLink({
            targetType: 'security',
            subView,
            notificationId,
          })
        }
        onOpenFamilyGuard={(notificationId) =>
          void handleNotificationDeepLink({
            targetType: 'family',
            notificationId,
          })
        }
        onOpenPrivacySettings={(notificationId) =>
          void handleNotificationDeepLink({
            targetType: 'privacy',
            notificationId,
          })
        }
        onRespondFriendRequest={respondFriendRequest}
      />

      <UserProfileModal
        userId={profileModalTarget?.userId || null}
        selfUserId={user.id}
        initialUser={profileModalTarget?.initialUser || null}
        language={language}
        onClose={() => setProfileModalTarget(null)}
        onOpenChat={(peer) => {
          setProfileModalTarget(null);
          openChatWithPeer(peer);
        }}
        onStartCall={(peer, callType) => {
          setProfileModalTarget(null);
          startOutgoingCall(peer, callType);
        }}
        onFriendUpdated={() => void refreshAllData()}
        onUserBlocked={handleUserBlocked}
        onPreviewPhoto={setPhotoPreview}
      />

      <ContactSyncPromptModal
        open={contactSyncPromptOpen && !callSession && !callPermModalOpen}
        language={language}
        onClose={(declined) => {
          setContactSyncPromptOpen(false);
          try {
            window.localStorage.setItem(
              `easycall_contact_prompt_${user.id}`,
              declined ? 'declined' : 'synced'
            );
          } catch {
            // Ignore storage errors
          }
        }}
        onSynced={() => {
          try {
            window.localStorage.setItem(`easycall_contact_prompt_${user.id}`, 'synced');
          } catch {
            // Ignore storage errors
          }
          void refreshAllData();
        }}
      />

      <ChatDrawer
        friend={activeChatFriend}
        group={activeChatGroup}
        selfUser={user}
        language={language}
        incomingMessages={liveMessages}
        statusEvent={lastChatStatusEvent}
        peerIsTyping={activeChatFriend ? Boolean(typingByUserId[activeChatFriend.id]) : false}
        groupTypingNames={
          activeChatGroup ? Object.values(groupTypingByGroupId[activeChatGroup.id] || {}) : []
        }
        forwardContacts={groupCreatorContacts}
        forwardGroups={chatGroups}
        chatPreferences={
          activeChatFriend
            ? (() => {
                const feedEntry = homeFeed.find((item) => item.peer.id === activeChatFriend.id);
                return feedEntry
                  ? {
                      isPinned: Boolean(feedEntry.pinned),
                      isArchived: Boolean(feedEntry.archived),
                      isMuted: Boolean(feedEntry.muted),
                      isHidden: false,
                      hidePreviews: Boolean(feedEntry.hidePreviews),
                      screenshotProtection: Boolean(feedEntry.screenshotProtection),
                    }
                  : undefined;
              })()
            : undefined
        }
        hiddenUnlockToken={hiddenUnlockToken}
        privacyOverview={privacyOverview}
        personalization={personalization}
        storageSettings={storageSettings}
        initialJumpMessageId={jumpToMessageId}
        onClearJumpMessage={() => setJumpToMessageId(null)}
        onSendTyping={sendChatTyping}
        onSendGroupTyping={sendGroupTyping}
        onUpdateChatPreferences={updateChatPreferences}
        onOpenHiddenChatsVault={() => {
          setActiveChatFriend(null);
          setSubPage(null);
          setActiveTab('settings');
          setSettingsSectionTarget('privacy');
          setPrivacyDeepLink('hiddenChats');
        }}
        onOpenGroupInfo={(grp) => setGroupInfoTarget(grp)}
        onGroupUpdated={upsertGroupInState}
        onMessagesChanged={refreshAllData}
        onClose={() => {
          setActiveChatFriend(null);
          setActiveChatGroup(null);
          refreshAllData();
        }}
        onStartCall={(f, type) => {
          setActiveChatFriend(null);
          setActiveChatGroup(null);
          startOutgoingCall(f, type);
        }}
        onPreviewPhoto={setPhotoPreview}
        onUserBlocked={handleUserBlocked}
      />

      <GroupInfoDrawer
        open={Boolean(groupInfoTarget)}
        group={groupInfoTarget}
        selfUser={user}
        contacts={groupCreatorContacts}
        pinnedMessages={
          groupInfoTarget
            ? liveMessages.filter(
                (m) =>
                  m.groupId === groupInfoTarget.id && m.isPinned && !m.deletedForEveryone
              )
            : []
        }
        onClose={() => setGroupInfoTarget(null)}
        onGroupUpdated={upsertGroupInState}
        onGroupLeftOrDeleted={(gid) => {
          setGroupInfoTarget(null);
          setActiveChatGroup((prev) => (prev?.id === gid ? null : prev));
          setChatGroups((prev) => prev.filter((g) => g.id !== gid));
          setUnreadByGroupId((prev) => {
            if (!prev[gid]) return prev;
            const next = { ...prev };
            delete next[gid];
            return next;
          });
          setLiveMessages((prev) => prev.filter((m) => m.groupId !== gid));
          void refreshAllData();
        }}
        onViewMemberProfile={(member) => {
          setGroupInfoTarget(null);
          setProfileModalTarget({ userId: member.id, initialUser: member });
        }}
        onMessageMember={(member) => {
          setGroupInfoTarget(null);
          openChatWithPeer(member);
        }}
        onCallMember={(member, callType) => {
          setGroupInfoTarget(null);
          setActiveChatGroup(null);
          setActiveChatFriend(null);
          startOutgoingCall(member, callType);
        }}
        onJumpToMessage={(messageId) => {
          if (groupInfoTarget) {
            setJumpToMessageId(messageId || null);
            openGroupChat(groupInfoTarget);
          }
        }}
        onPreviewPhoto={(url, name) => setPhotoPreview({ url, name })}
      />

      <MediaGalleryModal
        open={mediaGalleryOpen}
        hiddenUnlockToken={hiddenUnlockToken}
        onClose={() => setMediaGalleryOpen(false)}
        onOpenConversation={(convType, convId, msgId) => {
          setMediaGalleryOpen(false);
          if (convType === 'group') {
            const grp = chatGroups.find((g) => g.id === convId);
            if (grp) {
              setJumpToMessageId(msgId || null);
              openGroupChat(grp);
            }
          } else {
            const peer =
              friendsList.find((f) => f.id === convId) ||
              homeFeed.find((h) => h.peer.id === convId)?.peer;
            if (peer) {
              setJumpToMessageId(msgId || null);
              openChatWithPeer(peer);
            } else {
              apiFetch<{ user: PublicUser }>(`/api/users/${encodeURIComponent(convId)}`)
                .then((res) => {
                  if (res?.user) {
                    setJumpToMessageId(msgId || null);
                    openChatWithPeer(res.user);
                  }
                })
                .catch(() => {});
            }
          }
        }}
      />

      <PhotoViewerModal photo={photoPreview} onClose={() => setPhotoPreview(null)} />

      <CallDisplayPermissionModal
        open={callPermModalOpen && !callSession}
        status={nativeDisplayStatus}
        onDismiss={handleDismissCallPermModal}
      />

      <CallOverlay
        language={language}
        session={callSession}
        localStream={localStream}
        remoteStream={remoteStream}
        muted={muted}
        cameraOff={cameraOff}
        speakerOn={speakerOn}
        dataSaver={user.dataSaver}
        durationSec={callDurationSec}
        mediaError={mediaError}
        relayVideoFrame={relayVideoFrame}
        relayActive={relayActive}
        onAccept={() => acceptIncomingCall()}
        onReject={rejectIncomingCall}
        onEnd={endActiveCall}
        onToggleMute={toggleMute}
        onToggleCamera={toggleCamera}
        onFlipCamera={flipCamera}
        onToggleSpeaker={() => {
          const next = !speakerOnRef.current;
          speakerOnRef.current = next;
          setSpeakerOn(next);
          setNativeSpeakerphone(next);
          if (!hasNativeAndroidBridge()) {
            relayRef.current?.setOutputGain(next ? 1 : 0.45);
          }
        }}
      />
    </div>
  );
}
