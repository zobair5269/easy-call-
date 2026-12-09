import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Camera,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Edit3,
  EyeOff,
  FileText,
  Film,
  FolderLock,
  FolderOpen,
  Forward,
  ImagePlus,
  Info,
  Loader2,
  Lock,
  Mic,
  MoreVertical,
  Paperclip,
  Phone,
  Pin,
  PinOff,
  Reply,
  RotateCcw,
  Search,
  Send,
  Smile,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import {
  ApiRequestError,
  apiFetch,
  prepareImageForUploadQuality,
  resolveApiUrl,
  uploadChatMediaWithProgress,
  type UploadedChatMediaResult,
} from '../lib/api';
import { playMessageSentCue } from '../lib/notificationSound';
import type {
  ChatGroup,
  ChatMessage,
  PersonalizationSettings,
  PrivacyOverview,
  PublicUser,
  SelfUser,
  StorageDataSettings,
} from '../types/app';
import { Avatar } from './Avatar';
import {
  getLocalMessagesForGroup,
  getLocalMessagesForPeer,
  getMessageDraft,
  loadBestLocalHistory,
  mergeThreadMessages,
  migrateSelfUserId,
  removeHiddenChatFromLocalHistory,
  saveLocalMessagesForGroup,
  saveLocalMessagesForPeer,
  saveMessageDraft,
} from '../lib/localHistory';
import { formatLastSeen } from '../lib/formatLastSeen';
import { getWallpaperSurfaceProps } from '../lib/personalization';
import type { PhotoViewerTarget } from './PhotoViewerModal';
import { ChatMediaAttachment } from './ChatMediaAttachment';
import { ChatMediaPanel } from './ChatMediaPanel';
import { MediaViewerModal, type MediaViewerTarget } from './MediaViewerModal';
import { ChatEmojiPicker, QUICK_REACTION_EMOJIS } from './ChatEmojiPicker';
import { MediaPreviewComposer, type StagedMediaDraft } from './MediaPreviewComposer';
import { ForwardMessageModal } from './ForwardMessageModal';

interface ChatDrawerProps {
  friend: PublicUser | null;
  group?: ChatGroup | null;
  selfUser: SelfUser;
  language: string;
  incomingMessages: ChatMessage[];
  statusEvent?: {
    peerId: string;
    status: 'delivered' | 'read';
    messageIds: string[];
    seq: number;
  } | null;
  peerIsTyping?: boolean;
  groupTypingNames?: string[];
  forwardContacts?: PublicUser[];
  forwardGroups?: ChatGroup[];
  chatPreferences?: {
    isPinned: boolean;
    isArchived: boolean;
    isMuted: boolean;
    isHidden?: boolean;
    hidePreviews?: boolean;
    screenshotProtection?: boolean;
  };
  hiddenUnlockToken?: string | null;
  privacyOverview?: PrivacyOverview | null;
  personalization?: PersonalizationSettings | null;
  storageSettings?: StorageDataSettings | null;
  initialJumpMessageId?: string | null;
  onClearJumpMessage?: () => void;
  onSendTyping?: (targetUserId: string, isTyping: boolean) => void;
  onSendGroupTyping?: (groupId: string, isTyping: boolean) => void;
  onUpdateChatPreferences?: (
    peerId: string,
    patch: {
      isPinned?: boolean;
      isArchived?: boolean;
      isMuted?: boolean;
      isHidden?: boolean;
      hidePreviews?: boolean;
      screenshotProtection?: boolean;
    }
  ) => Promise<void> | void;
  onOpenHiddenChatsVault?: () => void;
  onOpenGroupInfo?: (group: ChatGroup) => void;
  onGroupUpdated?: (group: ChatGroup) => void;
  onMessagesChanged?: () => void;
  onClose: () => void;
  onStartCall: (friend: PublicUser, type: 'audio' | 'video') => void;
  onPreviewPhoto: (target: PhotoViewerTarget) => void;
  onUserBlocked?: (userId: string) => Promise<void> | void;
}

function formatDateDivider(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) return 'Today';
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
    const sameYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      ...(sameYear ? {} : { year: 'numeric' }),
    });
  } catch {
    return '';
  }
}

function formatRecDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

function makeClientMsgId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cm_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export const ChatDrawer: React.FC<ChatDrawerProps> = ({
  friend,
  group = null,
  selfUser,
  language,
  incomingMessages,
  statusEvent = null,
  peerIsTyping = false,
  groupTypingNames = [],
  forwardContacts = [],
  forwardGroups = [],
  chatPreferences,
  hiddenUnlockToken = null,
  privacyOverview = null,
  personalization = null,
  storageSettings = null,
  initialJumpMessageId = null,
  onClearJumpMessage,
  onSendTyping,
  onSendGroupTyping,
  onUpdateChatPreferences,
  onOpenHiddenChatsVault,
  onOpenGroupInfo,
  onGroupUpdated,
  onMessagesChanged,
  onClose,
  onStartCall,
  onPreviewPhoto,
  onUserBlocked,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pinnedMessages, setPinnedMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextBefore, setNextBefore] = useState<number | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hiddenChatLocked, setHiddenChatLocked] = useState(false);
  const [prefs, setPrefs] = useState<{
    isPinned: boolean;
    isArchived: boolean;
    isMuted: boolean;
    isHidden?: boolean;
    hidePreviews?: boolean;
    screenshotProtection?: boolean;
  }>({
    isPinned: false,
    isArchived: false,
    isMuted: false,
    isHidden: false,
    hidePreviews: false,
    screenshotProtection: false,
  });

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [noticeToast, setNoticeToast] = useState<string | null>(null);

  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);

  // In-chat search state
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<ChatMessage[] | null>(null);
  const [searchingChat, setSearchingChat] = useState(false);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);

  // Reply, Edit, Forward, Emoji, Context Action Menu
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [editingTarget, setEditingTarget] = useState<ChatMessage | null>(null);
  const [forwardTarget, setForwardTarget] = useState<ChatMessage | null>(null);
  const [actionMsgId, setActionMsgId] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);

  // Staged media preview + upload progress
  const [stagedMedia, setStagedMedia] = useState<StagedMediaDraft | null>(null);
  const [mediaUploading, setMediaUploading] = useState(false);
  const [mediaProgress, setMediaProgress] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [viewerTarget, setViewerTarget] = useState<MediaViewerTarget | null>(null);
  const [sharedMediaOpen, setSharedMediaOpen] = useState(false);

  // Voice recording state
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [voiceUploading, setVoiceUploading] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartAtRef = useRef<number>(0);
  const recordCancelFlagRef = useRef(false);

  // Pending retry blobs for failed voice/media messages
  const pendingRetryBlobsRef = useRef<
    Map<
      string,
      {
        blob: Blob;
        kind: 'image' | 'video' | 'audio' | 'file';
        fileName: string;
        body: string;
        durationSec: number;
        replyToId?: string;
        uploaded?: UploadedChatMediaResult;
      }
    >
  >(new Map());

  // Refs for scroll & timers
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const messageRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const participantsContainerRef = useRef<HTMLDivElement | null>(null);
  const emojiContainerRef = useRef<HTMLDivElement | null>(null);
  const attachContainerRef = useRef<HTMLDivElement | null>(null);
  const actionPopoverRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const typingIdleTimerRef = useRef<number | null>(null);
  const lastTypingSentAtRef = useRef<number>(0);
  const isNearBottomRef = useRef(true);
  const shouldScrollBottomRef = useRef(true);

  const isGroup = Boolean(group);
  const myGroupRole = group?.myRole || 'member';
  const isGroupAdmin = myGroupRole === 'owner' || myGroupRole === 'admin';
  const groupCanSend = !group || group.permissions?.whoCanSend !== 'admins' || isGroupAdmin;
  const groupCanSendMedia = !group || group.permissions?.whoCanSendMedia !== 'admins' || isGroupAdmin;

  const draftSelfKey = selfUser.phoneE164 || selfUser.id;
  const draftPeerKey = useMemo(() => {
    if (group) return { id: `group:${group.id}`, phoneE164: '' };
    if (friend) return friend;
    return null;
  }, [group, friend]);

  const textRef = useRef(text);
  textRef.current = text;

  const showToast = useCallback((msg: string) => {
    setNoticeToast(msg);
    window.setTimeout(() => {
      setNoticeToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  const stopVoiceRecordingCleanup = useCallback((discard: boolean) => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    recordCancelFlagRef.current = discard;
    const rec = mediaRecorderRef.current;
    const isActiveRecorder = Boolean(rec && rec.state !== 'inactive');
    if (isActiveRecorder && rec) {
      try {
        rec.stop();
      } catch {
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
          mediaStreamRef.current = null;
        }
      }
    } else if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }
    if (discard && mediaStreamRef.current && !isActiveRecorder) {
      mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
      mediaStreamRef.current = null;
    }
    setRecording(false);
    setRecordingSec(0);
  }, []);

  const isPeerHiddenRef = useRef(false);
  isPeerHiddenRef.current = Boolean(prefs.isHidden || chatPreferences?.isHidden);

  const persistPeerMessagesIfAllowed = useCallback(
    (peer: PublicUser, list: ChatMessage[]) => {
      if (isPeerHiddenRef.current) return;
      saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, peer, list);
    },
    [selfUser.id, selfUser.phoneE164]
  );

  // Sync chatPreferences prop
  useEffect(() => {
    if (chatPreferences) {
      setPrefs((prev) => ({ ...prev, ...chatPreferences }));
    }
  }, [chatPreferences]);

  // Initial load on peer/group open
  useEffect(() => {
    setMenuOpen(false);
    setConfirmBlockOpen(false);
    setBlocking(false);
    setParticipantsOpen(false);
    setSearchOpen(false);
    setSearchQuery('');
    setSearchResults(null);
    setReplyTarget(null);
    setEditingTarget(null);
    setForwardTarget(null);
    setActionMsgId(null);
    setEmojiOpen(false);
    setAttachMenuOpen(false);
    setStagedMedia(null);
    setSharedMediaOpen(false);
    setHasMore(false);
    setNextBefore(null);
    setPinnedMessages([]);
    setHiddenChatLocked(false);
    shouldScrollBottomRef.current = true;

    if (!group && !friend) {
      setText('');
      return;
    }

    let active = true;
    setError(null);

    if (group) {
      const cached = getLocalMessagesForGroup(selfUser.phoneE164, group.id);
      setMessages(cached);
      setText(getMessageDraft(draftSelfKey, { id: `group:${group.id}`, phoneE164: '' }));
      let latestCached = cached;
      void loadBestLocalHistory(selfUser.phoneE164).then((bestSnap) => {
        if (!active) return;
        const migrated = migrateSelfUserId(bestSnap, selfUser.id);
        const bestMsgs = migrated.threads[`group:${group.id}`]?.messages || [];
        if (bestMsgs.length > latestCached.length) {
          latestCached = mergeThreadMessages(bestMsgs, latestCached);
          setMessages((prev) => mergeThreadMessages(prev, latestCached));
        }
      });

      apiFetch<{
        messages: ChatMessage[];
        hasMore?: boolean;
        nextBefore?: number | null;
        pinnedMessages?: ChatMessage[];
      }>(`/api/groups/${group.id}/messages?limit=40`)
        .then((res) => {
          if (!active) return;
          const merged = mergeThreadMessages(res.messages || [], latestCached);
          setMessages(merged);
          setHasMore(Boolean(res.hasMore));
          setNextBefore(res.nextBefore ?? null);
          setPinnedMessages(res.pinnedMessages || []);
          saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, merged);
          onMessagesChanged?.();
        })
        .catch((err) => {
          if (active && latestCached.length === 0) {
            setError(err instanceof Error ? err.message : 'Unable to load group chat.');
          }
        });

      return () => {
        active = false;
        stopVoiceRecordingCleanup(true);
        if (typingIdleTimerRef.current !== null) {
          window.clearTimeout(typingIdleTimerRef.current);
          typingIdleTimerRef.current = null;
        }
        onSendGroupTyping?.(group.id, false);
        saveMessageDraft(draftSelfKey, { id: `group:${group.id}`, phoneE164: '' }, textRef.current);
      };
    }

    if (friend) {
      const skipCached = Boolean(chatPreferences?.isHidden);
      const cached = skipCached ? [] : getLocalMessagesForPeer(selfUser.phoneE164, friend);
      setMessages(cached);
      setText(skipCached ? '' : getMessageDraft(draftSelfKey, friend));
      let latestCached = cached;
      if (!skipCached) {
        void loadBestLocalHistory(selfUser.phoneE164).then((bestSnap) => {
          if (!active) return;
          const migrated = migrateSelfUserId(bestSnap, selfUser.id);
          const bestMsgs =
            (friend.phoneE164 ? migrated.threads[friend.phoneE164]?.messages : undefined) ||
            migrated.threads[friend.id]?.messages ||
            [];
          if (bestMsgs.length > latestCached.length) {
            latestCached = mergeThreadMessages(bestMsgs, latestCached);
            setMessages((prev) => mergeThreadMessages(prev, latestCached));
          }
        });
      }

      apiFetch<{
        messages: ChatMessage[];
        hasMore?: boolean;
        nextBefore?: number | null;
        preferences?: {
          isPinned: boolean;
          isArchived: boolean;
          isMuted: boolean;
          isHidden?: boolean;
          hidePreviews?: boolean;
          screenshotProtection?: boolean;
        };
      }>(`/api/messages/${friend.id}?limit=40`, {
        headers: hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
      })
        .then((res) => {
          if (!active) return;
          const isHiddenNow = Boolean(res.preferences?.isHidden);
          const merged = isHiddenNow
            ? res.messages || []
            : mergeThreadMessages(res.messages || [], latestCached);
          setMessages(merged);
          setHasMore(Boolean(res.hasMore));
          setNextBefore(res.nextBefore ?? null);
          setHiddenChatLocked(false);
          if (res.preferences) {
            setPrefs(res.preferences);
            if (res.preferences.isHidden) {
              removeHiddenChatFromLocalHistory(selfUser.phoneE164, friend.id);
            } else {
              saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, merged);
            }
          } else if (!skipCached) {
            saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, merged);
          }
          apiFetch(`/api/messages/${encodeURIComponent(friend.id)}/read`, {
            method: 'POST',
            headers: hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
          })
            .then(() => {
              if (active) onMessagesChanged?.();
            })
            .catch(() => {});
        })
        .catch((err) => {
          if (!active) return;
          if (err instanceof ApiRequestError && err.status === 423) {
            setHiddenChatLocked(true);
            setMessages([]);
            return;
          }
          if (latestCached.length === 0) {
            setError(err instanceof Error ? err.message : 'Unable to load chat.');
          }
        });

      return () => {
        active = false;
        stopVoiceRecordingCleanup(true);
        if (typingIdleTimerRef.current !== null) {
          window.clearTimeout(typingIdleTimerRef.current);
          typingIdleTimerRef.current = null;
        }
        onSendTyping?.(friend.id, false);
        if (!isPeerHiddenRef.current) {
          saveMessageDraft(draftSelfKey, friend, textRef.current);
        }
      };
    }
  }, [group?.id, friend?.id, selfUser.id, selfUser.phoneE164, draftSelfKey, hiddenUnlockToken, onSendTyping, onSendGroupTyping, stopVoiceRecordingCleanup]);

  // Apply real-time WS updates (`incomingMessages` includes newly sent/received AND status/edit/delete/reaction patches)
  useEffect(() => {
    if (!group && !friend) return;
    const relevant = group
      ? incomingMessages.filter((m) => m.groupId === group.id)
      : friend
      ? incomingMessages.filter(
          (m) =>
            !m.groupId &&
            ((m.senderId === friend.id && m.receiverId === selfUser.id) ||
              (m.senderId === selfUser.id && m.receiverId === friend.id))
        )
      : [];

    if (relevant.length === 0) return;

    setMessages((prev) => {
      const next = mergeThreadMessages(relevant, prev);
      const changed =
        next.length !== prev.length ||
        next.some((m, idx) => {
          const old = prev[idx];
          return (
            !old ||
            old.id !== m.id ||
            old.status !== m.status ||
            old.body !== m.body ||
            old.editedAt !== m.editedAt ||
            old.deletedForEveryone !== m.deletedForEveryone ||
            Boolean(old.isPinned) !== Boolean(m.isPinned) ||
            JSON.stringify(old.reactions || []) !== JSON.stringify(m.reactions || [])
          );
        });
      if (!changed) return prev;
      if (isNearBottomRef.current && next.length > prev.length) {
        shouldScrollBottomRef.current = true;
      }
      if (group) {
        saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
      } else if (friend) {
        persistPeerMessagesIfAllowed(friend, next);
      }
      return next;
    });

    if (group) {
      setPinnedMessages((prev) => {
        let updated = [...prev];
        for (const inc of relevant) {
          if (inc.deletedForEveryone || inc.isPinned === false) {
            updated = updated.filter((p) => p.id !== inc.id);
          } else if (inc.isPinned) {
            const idx = updated.findIndex((p) => p.id === inc.id);
            if (idx >= 0) updated[idx] = inc;
            else updated = [inc, ...updated];
          }
        }
        return updated;
      });
    }
  }, [incomingMessages, group, friend, selfUser.id, selfUser.phoneE164, persistPeerMessagesIfAllowed]);

  // Apply real-time delivery / read status receipt events for active 1:1 thread
  useEffect(() => {
    if (!statusEvent || !friend || group) return;
    if (statusEvent.peerId !== friend.id) return;
    const rank = { sending: 0, sent: 1, delivered: 2, read: 3 } as const;
    const targetRank = rank[statusEvent.status];
    const idSet = new Set(statusEvent.messageIds || []);

    setMessages((prev) => {
      let modified = false;
      const next = prev.map((m) => {
        if (m.senderId !== selfUser.id || m.receiverId !== friend.id) return m;
        const matches = idSet.size === 0 || idSet.has(m.id);
        if (!matches) return m;
        const curRank = rank[m.status] ?? 1;
        if (targetRank <= curRank) return m;
        modified = true;
        return { ...m, status: statusEvent.status };
      });
      if (!modified) return prev;
      persistPeerMessagesIfAllowed(friend, next);
      return next;
    });
  }, [statusEvent, friend, group, selfUser.id, persistPeerMessagesIfAllowed]);

  // Scroll to bottom when requested
  useEffect(() => {
    if (shouldScrollBottomRef.current) {
      shouldScrollBottomRef.current = false;
      endRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, peerIsTyping, groupTypingNames.length]);

  // Outside click closers
  useEffect(() => {
    const handleOutside = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (menuOpen && menuContainerRef.current && !menuContainerRef.current.contains(target)) {
        setMenuOpen(false);
        setConfirmBlockOpen(false);
      }
      if (
        participantsOpen &&
        participantsContainerRef.current &&
        !participantsContainerRef.current.contains(target)
      ) {
        setParticipantsOpen(false);
      }
      if (emojiOpen && emojiContainerRef.current && !emojiContainerRef.current.contains(target)) {
        setEmojiOpen(false);
      }
      if (attachMenuOpen && attachContainerRef.current && !attachContainerRef.current.contains(target)) {
        setAttachMenuOpen(false);
      }
      if (actionMsgId && actionPopoverRef.current && !actionPopoverRef.current.contains(target)) {
        setActionMsgId(null);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen, participantsOpen, emojiOpen, attachMenuOpen, actionMsgId]);

  // In-chat server search (both 1:1 & Group)
  useEffect(() => {
    if (!searchOpen || (!friend && !group)) {
      setSearchResults(null);
      setSearchingChat(false);
      return;
    }
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      setSearchingChat(false);
      return;
    }
    let cancelled = false;
    setSearchingChat(true);
    const searchUrl = group
      ? `/api/groups/${group.id}/messages?q=${encodeURIComponent(q)}`
      : `/api/messages/${friend!.id}?q=${encodeURIComponent(q)}`;
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ messages: ChatMessage[] }>(searchUrl, {
          headers:
            !group && hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
        });
        if (!cancelled) {
          setSearchResults(res.messages || []);
        }
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearchingChat(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searchOpen, searchQuery, friend, group, hiddenUnlockToken]);

  // Retry failed queued messages automatically when connection comes back online
  const retryFailedMessage = useCallback(
    async (failedMsg: ChatMessage) => {
      if (!friend && !group) return;
      const clientMsgId = failedMsg.clientMsgId || failedMsg.id;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === failedMsg.id ? { ...m, status: 'sending', localFailed: false, localError: undefined } : m
        )
      );

      try {
        const mediaBundle = pendingRetryBlobsRef.current.get(clientMsgId);
        let uploadedId: string | undefined;
        let msgType = failedMsg.msgType || 'text';
        let mediaName = failedMsg.mediaName || undefined;
        let mediaDurationSec = failedMsg.mediaDurationSec || 0;

        if (mediaBundle) {
          const uploaded =
            mediaBundle.uploaded ||
            (await uploadChatMediaWithProgress(mediaBundle.blob, {
              kind: mediaBundle.kind,
              fileName: mediaBundle.fileName,
              onProgress: (pct) => {
                setMessages((prev) =>
                  prev.map((m) => (m.id === failedMsg.id ? { ...m, uploadProgress: pct } : m))
                );
              },
            }));
          mediaBundle.uploaded = uploaded;
          uploadedId = uploaded.uploadId;
          msgType = uploaded.msgType;
          mediaName = uploaded.fileName;
          mediaDurationSec = mediaBundle.durationSec;
        }

        const postUrl = group ? `/api/groups/${group.id}/messages` : `/api/messages/${friend!.id}`;
        const res = await apiFetch<{ message: ChatMessage }>(postUrl, {
          method: 'POST',
          maxRetries: 2,
          body: JSON.stringify({
            body: failedMsg.body,
            clientMsgId,
            mediaUploadId: uploadedId,
            msgType,
            mediaName,
            mediaDurationSec,
            replyToId: failedMsg.replyTo?.id || undefined,
          }),
        });
        pendingRetryBlobsRef.current.delete(clientMsgId);
        setMessages((prev) => {
          const next = mergeThreadMessages([res.message], prev.filter((p) => p.id !== failedMsg.id));
          if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
          else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
          return next;
        });
        playMessageSentCue();
        onMessagesChanged?.();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Still offline. Tap to retry.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === failedMsg.id
              ? { ...m, status: 'sending', localFailed: true, localError: msg, uploadProgress: undefined }
              : m
          )
        );
      }
    },
    [friend, group, selfUser.id, selfUser.phoneE164, onMessagesChanged]
  );

  useEffect(() => {
    const onBackOnline = () => {
      const failedText = messages.filter((m) => m.localFailed);
      for (const item of failedText) {
        void retryFailedMessage(item);
      }
    };
    window.addEventListener('online', onBackOnline);
    return () => window.removeEventListener('online', onBackOnline);
  }, [messages, retryFailedMessage]);

  useEffect(() => {
    if (!initialJumpMessageId) return;
    if (messages.some((m) => m.id === initialJumpMessageId)) {
      const timer = window.setTimeout(() => {
        const el = messageRowRefs.current[initialJumpMessageId];
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          setHighlightedMsgId(initialJumpMessageId);
          window.setTimeout(() => {
            setHighlightedMsgId((curr) => (curr === initialJumpMessageId ? null : curr));
          }, 1800);
        }
        onClearJumpMessage?.();
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [initialJumpMessageId, messages, onClearJumpMessage]);

  if (!group && !friend) return null;

  const memberById = new Map<string, PublicUser>();
  if (group) {
    for (const member of group.members) {
      memberById.set(member.id, member);
    }
  }

  const handleLoadOlder = async () => {
    if ((!friend && !group) || !nextBefore || loadingOlder) return;
    const container = scrollContainerRef.current;
    const prevScrollHeight = container ? container.scrollHeight : 0;
    const prevScrollTop = container ? container.scrollTop : 0;

    setLoadingOlder(true);
    try {
      const url = group
        ? `/api/groups/${group.id}/messages?limit=40&before=${nextBefore}`
        : `/api/messages/${friend!.id}?limit=40&before=${nextBefore}`;
      const res = await apiFetch<{
        messages: ChatMessage[];
        hasMore?: boolean;
        nextBefore?: number | null;
      }>(url, {
        headers:
          !group && hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
      });

      setMessages((prev) => {
        const next = mergeThreadMessages(res.messages || [], prev);
        if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        else if (friend) persistPeerMessagesIfAllowed(friend, next);
        return next;
      });
      setHasMore(Boolean(res.hasMore));
      setNextBefore(res.nextBefore ?? null);

      window.requestAnimationFrame(() => {
        if (container) {
          const delta = container.scrollHeight - prevScrollHeight;
          container.scrollTop = prevScrollTop + delta;
        }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load older messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleBlockUser = async () => {
    if (!friend || blocking) return;
    setBlocking(true);
    setError(null);
    try {
      await apiFetch('/api/blocks', {
        method: 'POST',
        body: JSON.stringify({ userId: friend.id }),
      });
      setMenuOpen(false);
      setConfirmBlockOpen(false);
      await onUserBlocked?.(friend.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to block user.');
      setMenuOpen(false);
      setConfirmBlockOpen(false);
    } finally {
      setBlocking(false);
    }
  };

  const handleTogglePreference = async (
    key: 'isPinned' | 'isArchived' | 'isMuted' | 'isHidden' | 'hidePreviews'
  ) => {
    if (!friend) return;
    const nextVal = !prefs[key];
    setMenuOpen(false);
    setError(null);

    if (key === 'isHidden' && nextVal && privacyOverview && !privacyOverview.passcodeEnabled) {
      setError('Enable App Passcode Lock in Settings > Security before hiding chats.');
      return;
    }

    setPrefs((prev) => ({ ...prev, [key]: nextVal }));
    try {
      if (key === 'isHidden') {
        const res = await apiFetch<{
          ok: boolean;
          isPinned: boolean;
          isArchived: boolean;
          isMuted: boolean;
          isHidden: boolean;
          hidePreviews: boolean;
          screenshotProtection: boolean;
        }>(`/api/chats/${friend.id}/preferences`, {
          method: 'PATCH',
          headers: hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
          body: JSON.stringify({ isHidden: nextVal }),
        });
        setPrefs({
          isPinned: res.isPinned,
          isArchived: res.isArchived,
          isMuted: res.isMuted,
          isHidden: res.isHidden,
          hidePreviews: res.hidePreviews,
          screenshotProtection: res.screenshotProtection,
        });
        if (nextVal) {
          removeHiddenChatFromLocalHistory(selfUser.phoneE164, friend.id);
          saveMessageDraft(draftSelfKey, friend, '');
          showToast('Chat moved to Hidden Chats');
          onMessagesChanged?.();
          onClose();
          return;
        } else {
          showToast('Chat moved back to Chats');
          onMessagesChanged?.();
          return;
        }
      }

      if (onUpdateChatPreferences) {
        await onUpdateChatPreferences(friend.id, { [key]: nextVal });
      } else {
        await apiFetch(`/api/chats/${friend.id}/preferences`, {
          method: 'PATCH',
          body: JSON.stringify({ [key]: nextVal }),
        });
      }
      showToast(
        key === 'isPinned'
          ? nextVal
            ? 'Chat pinned'
            : 'Chat unpinned'
          : key === 'isArchived'
          ? nextVal
            ? 'Chat archived'
            : 'Chat unarchived'
          : key === 'hidePreviews'
          ? nextVal
            ? 'Alert previews hidden'
            : 'Alert previews visible'
          : nextVal
          ? 'Notifications muted'
          : 'Notifications unmuted'
      );
      onMessagesChanged?.();
    } catch (err) {
      setPrefs((prev) => ({ ...prev, [key]: !nextVal }));
      setError(
        err instanceof Error ? err.message : 'Could not update chat preference.'
      );
    }
  };

  const emitTyping = (value: string) => {
    if (privacyOverview?.settings.typingIndicatorEnabled === false) {
      return;
    }
    const hasContent = value.trim().length > 0;
    if (typingIdleTimerRef.current !== null) {
      window.clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = null;
    }

    if (isGroup && group) {
      if (!onSendGroupTyping || !groupCanSend) return;
      if (!hasContent) {
        lastTypingSentAtRef.current = 0;
        onSendGroupTyping(group.id, false);
        return;
      }
      const now = Date.now();
      if (now - lastTypingSentAtRef.current > 1500) {
        lastTypingSentAtRef.current = now;
        onSendGroupTyping(group.id, true);
      }
      typingIdleTimerRef.current = window.setTimeout(() => {
        lastTypingSentAtRef.current = 0;
        onSendGroupTyping(group.id, false);
      }, 2500);
      return;
    }

    if (!friend || !onSendTyping) return;
    if (!hasContent) {
      lastTypingSentAtRef.current = 0;
      onSendTyping(friend.id, false);
      return;
    }
    const now = Date.now();
    if (now - lastTypingSentAtRef.current > 1500) {
      lastTypingSentAtRef.current = now;
      onSendTyping(friend.id, true);
    }
    typingIdleTimerRef.current = window.setTimeout(() => {
      lastTypingSentAtRef.current = 0;
      onSendTyping(friend.id, false);
    }, 2500);
  };

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    if (isGroup && !groupCanSend) {
      setError('Only group admins can send messages in this group.');
      return;
    }

    // Handle Edit Mode (both 1:1 and Group)
    if (editingTarget && (friend || group)) {
      setSending(true);
      setError(null);
      try {
        const editUrl = group
          ? `/api/groups/${group.id}/messages/${editingTarget.id}`
          : `/api/messages/${editingTarget.id}`;
        const res = await apiFetch<{ message: ChatMessage }>(editUrl, {
          method: 'PATCH',
          body: JSON.stringify({ body: trimmed }),
        });
        setMessages((prev) => {
          const next = mergeThreadMessages([res.message], prev);
          if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
          else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
          return next;
        });
        setEditingTarget(null);
        textRef.current = '';
        setText('');
        if (group) onSendGroupTyping?.(group.id, false);
        else if (friend) onSendTyping?.(friend.id, false);
        onMessagesChanged?.();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to edit message.');
      } finally {
        setSending(false);
      }
      return;
    }

    if (!group && !friend) return;

    const clientMsgId = makeClientMsgId();
    const replySnapshot = replyTarget
      ? {
          id: replyTarget.id,
          senderId: replyTarget.senderId,
          senderName: replyTarget.senderName,
          body: replyTarget.body,
          msgType: replyTarget.msgType || 'text',
          mediaName: replyTarget.mediaName,
          deletedForEveryone: replyTarget.deletedForEveryone,
        }
      : null;

    const optimisticMsg: ChatMessage = {
      id: clientMsgId,
      clientMsgId,
      senderId: selfUser.id,
      receiverId: friend ? friend.id : selfUser.id,
      groupId: group ? group.id : null,
      senderName: selfUser.displayName || selfUser.phoneE164,
      senderAvatarUrl: selfUser.avatarUrl,
      msgType: 'text',
      body: trimmed,
      imageUrl: null,
      replyTo: replySnapshot,
      status: 'sending',
      createdAt: Date.now(),
    };

    shouldScrollBottomRef.current = true;
    setMessages((prev) => {
      const next = [...prev, optimisticMsg];
      if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
      else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
      return next;
    });
    textRef.current = '';
    setText('');
    setReplyTarget(null);
    setEmojiOpen(false);
    if (draftPeerKey) saveMessageDraft(draftSelfKey, draftPeerKey, '');
    if (group) onSendGroupTyping?.(group.id, false);
    else if (friend) onSendTyping?.(friend.id, false);
    if (typingIdleTimerRef.current !== null) {
      window.clearTimeout(typingIdleTimerRef.current);
      typingIdleTimerRef.current = null;
    }

    try {
      const postUrl = group ? `/api/groups/${group.id}/messages` : `/api/messages/${friend!.id}`;
      const res = await apiFetch<{ message: ChatMessage }>(postUrl, {
        method: 'POST',
        body: JSON.stringify({
          body: trimmed,
          clientMsgId,
          replyToId: replySnapshot?.id,
        }),
      });
      setMessages((prev) => {
        const next = mergeThreadMessages([res.message], prev);
        if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
        return next;
      });
      playMessageSentCue();
      onMessagesChanged?.();
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Message failed to send.';
      setMessages((prev) => {
        const next = prev.map((m) =>
          m.id === clientMsgId ? { ...m, localFailed: true, localError: errMsg } : m
        );
        if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
        return next;
      });
    }
  };

  // Media/File picker -> opens preview modal (1:1 & Group)
  const handlePickMediaFile = (kind: 'image' | 'video' | 'file') => (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setAttachMenuOpen(false);
    if (!file) return;
    if (isGroup && !groupCanSendMedia) {
      setError('Only group admins can send media or files in this group.');
      return;
    }
    setMediaError(null);
    setMediaProgress(0);
    setStagedMedia({ kind, file });
  };

  const handleConfirmSendStagedMedia = async (caption: string) => {
    if (!stagedMedia || (!friend && !group) || mediaUploading) return;
    const { kind, file } = stagedMedia;
    setMediaUploading(true);
    setMediaProgress(1);
    setMediaError(null);

    const clientMsgId = makeClientMsgId();
    const replySnapshot = replyTarget
      ? {
          id: replyTarget.id,
          senderId: replyTarget.senderId,
          senderName: replyTarget.senderName,
          body: replyTarget.body,
          msgType: replyTarget.msgType || 'text',
          mediaName: replyTarget.mediaName,
          deletedForEveryone: replyTarget.deletedForEveryone,
        }
      : null;

    let uploadBlob: Blob = file;
    let uploadName = file.name;

    try {
      if (kind === 'image') {
        const prepared = await prepareImageForUploadQuality(
          file,
          storageSettings?.uploadQuality || (selfUser.dataSaver ? 'data_saver' : 'standard')
        );
        uploadBlob = prepared.blob;
        uploadName = prepared.fileName;
      }

      const uploaded = await uploadChatMediaWithProgress(uploadBlob, {
        kind,
        fileName: uploadName,
        onProgress: (pct) => setMediaProgress(pct),
      });

      const postUrl = group ? `/api/groups/${group.id}/messages` : `/api/messages/${friend!.id}`;
      const res = await apiFetch<{ message: ChatMessage }>(postUrl, {
        method: 'POST',
        body: JSON.stringify({
          body: caption,
          clientMsgId,
          mediaUploadId: uploaded.uploadId,
          msgType: uploaded.msgType,
          mediaName: uploaded.fileName,
          replyToId: replySnapshot?.id,
        }),
      });

      shouldScrollBottomRef.current = true;
      setMessages((prev) => {
        const next = mergeThreadMessages([res.message], prev);
        if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
        return next;
      });
      setReplyTarget(null);
      setStagedMedia(null);
      playMessageSentCue();
      onMessagesChanged?.();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Upload failed. Check your connection.';
      setMediaError(msg);
      pendingRetryBlobsRef.current.set(clientMsgId, {
        blob: uploadBlob,
        kind,
        fileName: uploadName,
        body: caption,
        durationSec: 0,
        replyToId: replySnapshot?.id,
      });
    } finally {
      setMediaUploading(false);
    }
  };

  // Voice recording handlers (both 1:1 and Group)
  const startVoiceRecording = async () => {
    if ((!friend && !group) || recording || voiceUploading) return;
    if (isGroup && (!groupCanSend || !groupCanSendMedia)) {
      setError('Only group admins can send voice messages right now.');
      return;
    }
    setError(null);
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function' || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported on this browser or device.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const chosenMime = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);

      recordChunksRef.current = [];
      recordCancelFlagRef.current = false;
      recordStartAtRef.current = Date.now();

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const chunks = recordChunksRef.current.splice(0);
        const discard = recordCancelFlagRef.current;
        const durationSec = Math.max(
          1,
          Math.round(((Date.now() - recordStartAtRef.current) / 1000) * 10) / 10
        );
        if (mediaStreamRef.current) {
          mediaStreamRef.current.getTracks().forEach((tr) => tr.stop());
          mediaStreamRef.current = null;
        }
        if (discard || chunks.length === 0) return;

        const mimeType = recorder.mimeType || chosenMime || 'audio/webm';
        const audioBlob = new Blob(chunks, { type: mimeType });
        if (audioBlob.size === 0) return;
        const ext = mimeType.includes('ogg')
          ? 'ogg'
          : mimeType.includes('mp4') || mimeType.includes('m4a') || mimeType.includes('aac')
            ? 'm4a'
            : mimeType.includes('mpeg') || mimeType.includes('mp3')
              ? 'mp3'
              : mimeType.includes('wav')
                ? 'wav'
                : 'webm';
        const fileName = `voice-note.${ext}`;

        const clientMsgId = makeClientMsgId();
        const replySnapshot = replyTarget
          ? {
              id: replyTarget.id,
              senderId: replyTarget.senderId,
              senderName: replyTarget.senderName,
              body: replyTarget.body,
              msgType: replyTarget.msgType || 'text',
              mediaName: replyTarget.mediaName,
              deletedForEveryone: replyTarget.deletedForEveryone,
            }
          : null;

        const optimisticVoice: ChatMessage = {
          id: clientMsgId,
          clientMsgId,
          senderId: selfUser.id,
          receiverId: friend ? friend.id : selfUser.id,
          groupId: group ? group.id : null,
          senderName: selfUser.displayName || selfUser.phoneE164,
          senderAvatarUrl: selfUser.avatarUrl,
          msgType: 'audio',
          body: '',
          imageUrl: null,
          mediaDurationSec: durationSec,
          mediaName: fileName,
          replyTo: replySnapshot,
          status: 'sending',
          createdAt: Date.now(),
          uploadProgress: 5,
        };

        shouldScrollBottomRef.current = true;
        setVoiceUploading(true);
        setMessages((prev) => [...prev, optimisticVoice]);
        setReplyTarget(null);

        let uploadedVoice: UploadedChatMediaResult | undefined;
        try {
          uploadedVoice = await uploadChatMediaWithProgress(audioBlob, {
            kind: 'audio',
            fileName,
            onProgress: (pct) => {
              setMessages((prev) =>
                prev.map((m) => (m.id === clientMsgId ? { ...m, uploadProgress: pct } : m))
              );
            },
          });

          const postUrl = group ? `/api/groups/${group.id}/messages` : `/api/messages/${friend!.id}`;
          const res = await apiFetch<{ message: ChatMessage }>(postUrl, {
            method: 'POST',
            maxRetries: 2,
            body: JSON.stringify({
              body: '',
              clientMsgId,
              mediaUploadId: uploadedVoice.uploadId,
              msgType: 'audio',
              mediaName: uploadedVoice.fileName,
              mediaDurationSec: durationSec,
              replyToId: replySnapshot?.id,
            }),
          });

          setMessages((prev) => {
            const next = mergeThreadMessages([res.message], prev);
            if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
            else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
            return next;
          });
          playMessageSentCue();
          onMessagesChanged?.();
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : 'Failed to send voice note.';
          pendingRetryBlobsRef.current.set(clientMsgId, {
            blob: audioBlob,
            kind: 'audio',
            fileName,
            body: '',
            durationSec,
            replyToId: replySnapshot?.id,
            uploaded: uploadedVoice,
          });
          setMessages((prev) =>
            prev.map((m) =>
              m.id === clientMsgId
                ? { ...m, localFailed: true, localError: errMsg, uploadProgress: undefined }
                : m
            )
          );
        } finally {
          setVoiceUploading(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecording(true);
      setRecordingSec(0);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec(Math.floor((Date.now() - recordStartAtRef.current) / 1000));
      }, 300);
    } catch {
      setError('Microphone permission is required to record voice messages.');
    }
  };

  // Message actions (React, Copy, Reply, Edit, Forward, Pin, Delete for me/everyone)
  const handleReaction = async (message: ChatMessage, emoji: string) => {
    setActionMsgId(null);
    if (!friend && !group) return;
    try {
      const url = group
        ? `/api/groups/${group.id}/messages/${message.id}/reaction`
        : `/api/messages/${message.id}/reaction`;
      const res = await apiFetch<{ message: ChatMessage }>(url, {
        method: 'POST',
        body: JSON.stringify({ emoji }),
      });
      setMessages((prev) => {
        const next = mergeThreadMessages([res.message], prev);
        if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update reaction.');
    }
  };

  const handleTogglePinMessage = async (message: ChatMessage) => {
    setActionMsgId(null);
    if (!group || !isGroupAdmin) return;
    const nextPinned = !message.isPinned;
    try {
      const res = await apiFetch<{ message: ChatMessage; pinnedMessages: ChatMessage[] }>(
        `/api/groups/${group.id}/messages/${message.id}/pin`,
        {
          method: 'POST',
          body: JSON.stringify({ pinned: nextPinned }),
        }
      );
      setPinnedMessages(res.pinnedMessages || []);
      setMessages((prev) => {
        const next = mergeThreadMessages([res.message], prev);
        saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        return next;
      });
      showToast(nextPinned ? 'Message pinned to group' : 'Message unpinned');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update pin.');
    }
  };

  const handleCopyMessage = async (message: ChatMessage) => {
    setActionMsgId(null);
    if (!message.body) return;
    try {
      await navigator.clipboard.writeText(message.body);
      showToast('Message copied');
    } catch {
      showToast('Unable to copy text');
    }
  };

  const handleDeleteMessage = async (message: ChatMessage, scope: 'me' | 'everyone') => {
    setActionMsgId(null);
    if (!friend && !group) return;
    if (message.localFailed) {
      setMessages((prev) => {
        const next = prev.filter((m) => m.id !== message.id);
        if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
        return next;
      });
      return;
    }

    try {
      const url = group
        ? `/api/groups/${group.id}/messages/${message.id}?scope=${scope}`
        : `/api/messages/${message.id}?scope=${scope}`;
      const res = await apiFetch<{ ok: boolean; scope: string; message?: ChatMessage }>(url, {
        method: 'DELETE',
      });
      if (scope === 'me') {
        setMessages((prev) => {
          const next = prev.filter((m) => m.id !== message.id);
          if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
          else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
          return next;
        });
        showToast('Deleted for you');
      } else if (res.message) {
        setMessages((prev) => {
          const next = mergeThreadMessages([res.message!], prev);
          if (group) saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
          else if (friend) saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
          return next;
        });
        if (group) {
          setPinnedMessages((prev) => prev.filter((p) => p.id !== message.id));
        }
        showToast('Deleted for everyone');
      }
      onMessagesChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete message.');
    }
  };

  const handleForwardToTargets = async (
    msg: ChatMessage,
    targetPeerIds: string[],
    targetGroupIds: string[]
  ) => {
    const rawUrl = msg.mediaUrl || msg.imageUrl || '';
    const uploadMatch = rawUrl.match(/\/api\/uploads\/([0-9a-f-]{36})/i);
    const mediaUploadId = uploadMatch ? uploadMatch[1] : undefined;

    for (const targetPeerId of targetPeerIds) {
      const res = await apiFetch<{ message: ChatMessage }>(`/api/messages/${targetPeerId}`, {
        method: 'POST',
        body: JSON.stringify({
          body: msg.body,
          msgType: msg.msgType || (mediaUploadId ? 'image' : 'text'),
          mediaUploadId,
          mediaName: msg.mediaName || undefined,
          mediaDurationSec: msg.mediaDurationSec || 0,
          forwardedFromId: msg.id,
        }),
      });
      if (friend && targetPeerId === friend.id) {
        shouldScrollBottomRef.current = true;
        setMessages((prev) => {
          const next = mergeThreadMessages([res.message], prev);
          saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
          return next;
        });
      }
    }

    for (const targetGroupId of targetGroupIds) {
      const res = await apiFetch<{ message: ChatMessage }>(
        `/api/groups/${targetGroupId}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            body: msg.body,
            msgType: msg.msgType || (mediaUploadId ? 'image' : 'text'),
            mediaUploadId,
            mediaName: msg.mediaName || undefined,
            mediaDurationSec: msg.mediaDurationSec || 0,
            forwardedFromId: msg.id,
          }),
        }
      );
      if (group && targetGroupId === group.id) {
        shouldScrollBottomRef.current = true;
        setMessages((prev) => {
          const next = mergeThreadMessages([res.message], prev);
          saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
          return next;
        });
      }
    }

    const totalCount = targetPeerIds.length + targetGroupIds.length;
    if (totalCount > 0) {
      playMessageSentCue();
    }
    showToast(`Forwarded to ${totalCount} chat${totalCount > 1 ? 's' : ''}`);
    onMessagesChanged?.();
  };

  const scrollToMessageId = (id: string) => {
    const el = messageRowRefs.current[id];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightedMsgId(id);
      window.setTimeout(() => {
        setHighlightedMsgId((curr) => (curr === id ? null : curr));
      }, 1600);
    }
  };

  const participantNamesSummary = group
    ? group.members
        .map((m) => (m.id === selfUser.id ? 'You' : m.displayName || m.phoneE164 || 'Member'))
        .join(', ')
    : '';

  const visibleMessages = searchOpen && searchResults !== null ? searchResults : messages;

  const renderReplyLabel = (reply: NonNullable<ChatMessage['replyTo']>) => {
    if (reply.deletedForEveryone) return 'Message deleted';
    if (reply.body) return reply.body;
    if (reply.msgType === 'audio') return 'Voice message';
    if (reply.msgType === 'video') return 'Video';
    if (reply.msgType === 'file') return reply.mediaName || 'File';
    return 'Photo';
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-lg flex-col bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 pt-safe">
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>

          {group ? (
            <div ref={participantsContainerRef} className="relative flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() => (onOpenGroupInfo ? onOpenGroupInfo(group) : setParticipantsOpen((p) => !p))}
                className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-50 dark:bg-sky-950/60 border border-sky-100 dark:border-sky-900 text-[#0088FF] shrink-0 overflow-hidden"
                aria-label="Open group info"
              >
                {group.avatarUrl ? (
                  <img
                    src={resolveApiUrl(group.avatarUrl)}
                    alt={group.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Users className="h-5 w-5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => (onOpenGroupInfo ? onOpenGroupInfo(group) : setParticipantsOpen((p) => !p))}
                className="min-w-0 flex-1 text-start"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <p className="font-display font-bold text-slate-900 dark:text-white truncate">
                    {group.name}
                  </p>
                  {group.myMuted && (
                    <BellOff className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-label="Muted" />
                  )}
                </div>
                <p
                  className={`text-xs truncate ${
                    groupTypingNames.length > 0
                      ? 'text-[#0088FF] font-semibold'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {groupTypingNames.length > 0
                    ? `${groupTypingNames.slice(0, 2).join(', ')} ${
                        groupTypingNames.length === 1 ? 'is' : 'are'
                      } typing...`
                    : `${group.memberCount ?? group.members.length} members · ${participantNamesSummary}`}
                </p>
              </button>

              {participantsOpen && !onOpenGroupInfo && (
                <div className="absolute start-0 top-full mt-2 z-50 w-72 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 shadow-xl max-h-64 overflow-y-auto">
                  <p className="px-2 py-1 text-xs font-bold text-slate-500 dark:text-slate-400">
                    Group Participants ({group.members.length})
                  </p>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800">
                    {group.members.map((m) => (
                      <div key={m.id} className="flex items-center gap-2.5 px-2 py-2">
                        <Avatar
                          src={m.avatarUrl}
                          name={m.displayName || m.phoneE164 || 'Member'}
                          size="xs"
                          online={m.showOnlineStatus !== false ? m.online : undefined}
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {m.id === selfUser.id ? `${m.displayName || 'You'} (You)` : m.displayName}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <button
                type="button"
                onClick={() =>
                  onPreviewPhoto({
                    url: friend!.avatarUrl,
                    name: friend!.displayName,
                    subtitle: formatLastSeen(friend!, language),
                  })
                }
                aria-label={`View ${friend!.displayName} photo`}
                className="rounded-full shrink-0 focus-visible:outline-2 focus-visible:outline-[#0088FF]"
              >
                <Avatar
                  src={friend!.avatarUrl}
                  name={friend!.displayName}
                  size="md"
                  online={friend!.showOnlineStatus !== false ? friend!.online : undefined}
                />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="font-display font-bold text-slate-900 dark:text-white truncate">
                    {friend!.displayName}
                  </p>
                  {prefs.isMuted && (
                    <BellOff className="h-3.5 w-3.5 text-slate-400 shrink-0" aria-label="Muted" />
                  )}
                </div>
                <p
                  className={`text-xs truncate ${
                    peerIsTyping
                      ? 'text-[#0088FF] font-semibold animate-pulse'
                      : friend!.online && friend!.showOnlineStatus !== false
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {peerIsTyping ? 'Typing...' : formatLastSeen(friend!, language)}
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setSearchOpen((s) => !s);
                setSearchQuery('');
                setSearchResults(null);
              }}
              aria-label="Search messages"
              title="Search messages"
              className={`flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 ${
                searchOpen ? 'text-[#0088FF] bg-sky-50 dark:bg-sky-950/50' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Search className="h-4.5 w-4.5" />
            </button>

            {isGroup && group && (
              <>
                <button
                  type="button"
                  onClick={() => setSharedMediaOpen(true)}
                  aria-label="Shared Media"
                  title="Shared Media"
                  className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <FolderOpen className="h-4.5 w-4.5" />
                </button>
                {onOpenGroupInfo && (
                  <button
                    type="button"
                    onClick={() => onOpenGroupInfo(group)}
                    aria-label="Group Info"
                    title="Group Info & Settings"
                    className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Info className="h-5 w-5" />
                  </button>
                )}
              </>
            )}

            {!isGroup && friend && (
              <>
                <button
                  type="button"
                  onClick={() => onStartCall(friend, 'audio')}
                  aria-label={t('audioCall')}
                  className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/50"
                >
                  <Phone className="h-4.5 w-4.5 fill-[#0088FF]" />
                </button>
                <button
                  type="button"
                  onClick={() => onStartCall(friend, 'video')}
                  aria-label={t('videoCall')}
                  className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/50"
                >
                  <Video className="h-5 w-5" />
                </button>
                <div ref={menuContainerRef} className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen((prev) => !prev);
                      setConfirmBlockOpen(false);
                    }}
                    aria-label="More chat options"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <MoreVertical className="h-5 w-5" />
                  </button>

                  {menuOpen && (
                    <div
                      role="menu"
                      aria-label="Chat options"
                      className="absolute end-0 top-full mt-1.5 z-50 w-60 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-xl"
                    >
                      {!confirmBlockOpen ? (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuOpen(false);
                              setSharedMediaOpen(true);
                            }}
                            className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <FolderOpen className="h-4 w-4 text-[#0088FF] shrink-0" />
                            <span>Shared Media</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handleTogglePreference('isPinned')}
                            className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            {prefs.isPinned ? (
                              <PinOff className="h-4 w-4 text-[#0088FF] shrink-0" />
                            ) : (
                              <Pin className="h-4 w-4 text-[#0088FF] shrink-0" />
                            )}
                            <span>{prefs.isPinned ? 'Unpin Chat' : 'Pin Chat'}</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handleTogglePreference('isMuted')}
                            className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            {prefs.isMuted ? (
                              <Bell className="h-4 w-4 text-emerald-500 shrink-0" />
                            ) : (
                              <BellOff className="h-4 w-4 text-amber-500 shrink-0" />
                            )}
                            <span>{prefs.isMuted ? 'Unmute Notifications' : 'Mute Notifications'}</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handleTogglePreference('isArchived')}
                            className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            {prefs.isArchived ? (
                              <ArchiveRestore className="h-4 w-4 text-indigo-500 shrink-0" />
                            ) : (
                              <Archive className="h-4 w-4 text-indigo-500 shrink-0" />
                            )}
                            <span>{prefs.isArchived ? 'Unarchive Chat' : 'Archive Chat'}</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handleTogglePreference('hidePreviews')}
                            className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <EyeOff className="h-4 w-4 text-sky-500 shrink-0" />
                            <span>
                              {prefs.hidePreviews ? 'Show Alert Previews' : 'Hide Alert Previews'}
                            </span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => void handleTogglePreference('isHidden')}
                            className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            <FolderLock className="h-4 w-4 text-amber-500 shrink-0" />
                            <span>{prefs.isHidden ? 'Unhide Chat' : 'Hide Chat'}</span>
                          </button>

                          <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => setConfirmBlockOpen(true)}
                            className="flex w-full min-h-[42px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Ban className="h-4 w-4 shrink-0" />
                            <span>Block User</span>
                          </button>
                        </>
                      ) : (
                        <div className="p-2.5 space-y-2.5">
                          <p className="text-xs font-bold text-slate-900 dark:text-white">
                            Block {friend.displayName}?
                          </p>
                          <p className="text-[11.5px] leading-snug text-slate-500 dark:text-slate-400">
                            You will no longer receive calls or messages from this contact.
                          </p>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={blocking}
                              onClick={() => setConfirmBlockOpen(false)}
                              className="flex-1 min-h-[38px] rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={blocking}
                              onClick={() => void handleBlockUser()}
                              className="flex-1 min-h-[38px] rounded-xl bg-rose-600 px-2.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                            >
                              {blocking ? 'Blocking...' : 'Block'}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={t('close')}
              className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* In-Chat Search Bar (1:1 & Group) */}
        {searchOpen && (
          <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 flex items-center gap-2">
            <Search className="h-4 w-4 text-slate-400 shrink-0" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isGroup ? 'Search messages in this group...' : 'Search inside this conversation...'}
              className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
            />
            {searchingChat && <Loader2 className="h-4 w-4 animate-spin text-[#0088FF] shrink-0" />}
            {searchResults !== null && !searchingChat && (
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {searchResults.length} found
              </span>
            )}
            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setSearchQuery('');
                setSearchResults(null);
              }}
              aria-label="Close message search"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* Group Pinned Message Banner */}
        {isGroup && pinnedMessages.length > 0 && !searchOpen && (
          <div className="border-b border-amber-200/80 dark:border-amber-900/50 bg-amber-50/80 dark:bg-amber-950/25 px-3.5 py-2 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => scrollToMessageId(pinnedMessages[0].id)}
              className="flex items-center gap-2 min-w-0 flex-1 text-start"
            >
              <Pin className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-amber-800 dark:text-amber-300">
                  Pinned Message{pinnedMessages.length > 1 ? ` (${pinnedMessages.length})` : ''}
                </p>
                <p className="text-xs text-slate-700 dark:text-slate-200 truncate">
                  {pinnedMessages[0].body || pinnedMessages[0].mediaName || 'Media attachment'}
                </p>
              </div>
            </button>
            {group && onOpenGroupInfo && (
              <button
                type="button"
                onClick={() => onOpenGroupInfo(group)}
                className="text-[11px] font-semibold text-[#0088FF] shrink-0 hover:underline"
              >
                View
              </button>
            )}
          </div>
        )}

        {/* Transient Toast */}
        {noticeToast && (
          <div className="bg-slate-900/90 dark:bg-slate-800 text-white text-center text-xs font-semibold py-1.5 px-3">
            {noticeToast}
          </div>
        )}

        {/* Messages */}
        {(() => {
          const wallpaperProps = getWallpaperSurfaceProps(
            personalization || undefined,
            resolveApiUrl
          );
          return (
            <div
              ref={scrollContainerRef}
              onScroll={(e) => {
                const el = e.currentTarget;
                isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
              }}
              style={wallpaperProps.style}
              className={`flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-2.5 ${wallpaperProps.className}`}
            >
              {hasMore && !searchOpen && (
                <div className="flex justify-center pb-2">
                  <button
                    type="button"
                    disabled={loadingOlder}
                    onClick={() => void handleLoadOlder()}
                    className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-[#0088FF] shadow-xs hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
                  >
                    {loadingOlder && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    <span>{loadingOlder ? 'Loading...' : 'Load older messages'}</span>
                  </button>
                </div>
              )}

              {hiddenChatLocked && (
                <div className="mx-auto my-10 max-w-xs rounded-2xl border border-amber-200 dark:border-amber-900 bg-white dark:bg-slate-900 p-5 text-center shadow-sm space-y-3">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-300">
                    <Lock className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-bold text-slate-900 dark:text-white">
                    Hidden Chat Locked
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Unlock the Hidden Chats vault with your App Passcode or biometrics to read or unhide this conversation.
                  </p>
                  {onOpenHiddenChatsVault && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenHiddenChatsVault();
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-4 text-xs font-semibold text-white hover:bg-[#0075DB]"
                    >
                      <FolderLock className="h-3.5 w-3.5" />
                      <span>Open Hidden Chats Vault</span>
                    </button>
                  )}
                </div>
              )}

              {!hiddenChatLocked && visibleMessages.length === 0 && (
                <div className="py-12 text-center">
                  <p className="inline-block rounded-full bg-white/80 dark:bg-slate-900/80 backdrop-blur-xs px-4 py-1.5 text-sm text-slate-600 dark:text-slate-300 shadow-2xs">
                    {searchOpen && searchQuery.trim()
                      ? `No messages matching "${searchQuery.trim()}"`
                      : group
                      ? `Start chatting in ${group.name}`
                      : `Say hello to ${friend!.displayName}`}
                  </p>
                </div>
              )}

              {visibleMessages.map((m, idx) => {
            const mine = m.senderId === selfUser.id;
            const senderObj = group ? memberById.get(m.senderId) : undefined;
            const senderDisplay =
              m.senderName || senderObj?.displayName || senderObj?.phoneE164 || 'Member';
            const senderAvatar = m.senderAvatarUrl ?? senderObj?.avatarUrl ?? null;

            const prevMsg = idx > 0 ? visibleMessages[idx - 1] : null;
            const dateLabel = formatDateDivider(m.createdAt);
            const prevDateLabel = prevMsg ? formatDateDivider(prevMsg.createdAt) : '';
            const showDateSep = dateLabel && dateLabel !== prevDateLabel;
            const menuIsOpenHere = actionMsgId === m.id;
            const isHighlighted = highlightedMsgId === m.id;

            const isSystemMsg = m.msgType === 'system';

            return (
              <React.Fragment key={m.id}>
                {showDateSep && (
                  <div className="flex justify-center py-2">
                    <span className="rounded-full bg-slate-200/80 dark:bg-slate-800/90 px-3 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                      {dateLabel}
                    </span>
                  </div>
                )}

                {isSystemMsg ? (
                  <div
                    ref={(el) => {
                      messageRowRefs.current[m.id] = el;
                    }}
                    className="flex justify-center py-1"
                  >
                    <span className="rounded-xl bg-slate-200/70 dark:bg-slate-800/80 px-3 py-1 text-[11.5px] font-medium text-slate-600 dark:text-slate-300 text-center max-w-[85%]">
                      {m.body}
                    </span>
                  </div>
                ) : (
                <div
                  ref={(el) => {
                    messageRowRefs.current[m.id] = el;
                  }}
                  className={`group relative flex items-end gap-1.5 transition-colors rounded-2xl ${
                    mine ? 'justify-end' : 'justify-start'
                  } ${isHighlighted ? 'bg-sky-100/70 dark:bg-sky-900/30 p-1' : ''}`}
                >
                  {group && !mine && (
                    <Avatar src={senderAvatar} name={senderDisplay} size="xs" />
                  )}

                  {mine && !m.deletedForEveryone && (
                    <button
                      type="button"
                      onClick={() => setActionMsgId((curr) => (curr === m.id ? null : m.id))}
                      aria-label="Message actions"
                      className="opacity-70 sm:opacity-0 group-hover:opacity-100 focus:opacity-100 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-opacity"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  )}

                  <div className={`max-w-[80%] flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div
                      onDoubleClick={() => {
                        if (!m.deletedForEveryone && !m.localFailed) {
                          void handleReaction(m, '❤️');
                        }
                      }}
                      className={`w-full rounded-2xl px-3.5 py-2 text-sm shadow-xs ${
                        m.deletedForEveryone
                          ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-500 dark:text-slate-400 border border-slate-200/80 dark:border-slate-700/80 italic'
                          : mine
                          ? 'bg-[#0088FF] text-white'
                          : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800'
                      }`}
                    >
                      {group && !mine && (
                        <p className="mb-1 text-[11px] font-bold text-[#0088FF] truncate">
                          {senderDisplay}
                        </p>
                      )}

                      {!m.deletedForEveryone && m.forwardedFromId && (
                        <p
                          className={`mb-1 flex items-center gap-1 text-[10.5px] font-medium italic ${
                            mine ? 'text-sky-100' : 'text-slate-400'
                          }`}
                        >
                          <Forward className="h-3 w-3" />
                          <span>Forwarded</span>
                        </p>
                      )}

                      {!m.deletedForEveryone && m.replyTo && (
                        <button
                          type="button"
                          onClick={() => scrollToMessageId(m.replyTo!.id)}
                          className={`mb-1.5 flex w-full flex-col rounded-xl border-s-2 px-2.5 py-1.5 text-start text-xs ${
                            mine
                              ? 'border-white/80 bg-white/15 text-white'
                              : 'border-[#0088FF] bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          <span className="text-[10.5px] font-bold truncate">
                            {m.replyTo.senderId === selfUser.id
                              ? 'You'
                              : m.replyTo.senderName || friend?.displayName || 'Member'}
                          </span>
                          <span className="truncate opacity-90 text-[11.5px]">
                            {renderReplyLabel(m.replyTo)}
                          </span>
                        </button>
                      )}

                      {m.deletedForEveryone ? (
                        <p className="text-xs py-0.5">This message was deleted</p>
                      ) : (
                        <>
                          <ChatMediaAttachment
                            message={m}
                            mine={mine}
                            hideMediaByDefault={privacyOverview?.settings.mediaVisibility === false}
                            storageSettings={storageSettings}
                            conversationType={isGroup ? 'group' : 'direct'}
                            conversationId={isGroup && group ? group.id : friend?.id}
                            conversationTitle={isGroup && group ? group.name : friend?.displayName}
                            onOpenViewer={setViewerTarget}
                          />
                          {typeof m.uploadProgress === 'number' &&
                            m.uploadProgress < 100 &&
                            !m.localFailed && (
                              <div className="mb-1.5">
                                <div className="h-1 w-full rounded-full bg-white/25 overflow-hidden">
                                  <div
                                    className="h-full bg-white transition-all"
                                    style={{ width: `${m.uploadProgress}%` }}
                                  />
                                </div>
                              </div>
                            )}
                          {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                        </>
                      )}

                      <div
                        className={`mt-1 flex items-center justify-end gap-1 text-[10.5px] ${
                          m.deletedForEveryone
                            ? 'text-slate-400'
                            : mine
                            ? 'text-sky-100'
                            : 'text-slate-400'
                        }`}
                      >
                        {!m.deletedForEveryone && m.isPinned && (
                          <Pin className="h-2.5 w-2.5 me-0.5" aria-label="Pinned" />
                        )}
                        {!m.deletedForEveryone && m.editedAt && (
                          <span className="italic me-0.5">Edited</span>
                        )}
                        <span className="tabular-nums">
                          {new Date(m.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {mine && !m.deletedForEveryone && (
                          m.localFailed ? (
                            <AlertCircle className="h-3.5 w-3.5 text-rose-200" aria-label="Failed" />
                          ) : m.status === 'sending' ? (
                            <Clock className="h-3 w-3 opacity-80" aria-label="Sending" />
                          ) : !isGroup && m.status === 'read' ? (
                            <span className="inline-flex items-center gap-0.5" title="Seen">
                              <CheckCheck className="h-3.5 w-3.5 text-emerald-200" />
                            </span>
                          ) : m.status === 'delivered' || m.status === 'read' ? (
                            <CheckCheck className="h-3.5 w-3.5 opacity-80" aria-label="Delivered" />
                          ) : (
                            <Check className="h-3.5 w-3.5 opacity-80" aria-label="Sent" />
                          )
                        )}
                      </div>
                    </div>

                    {/* Failed-to-send Retry button */}
                    {mine && m.localFailed && (
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-rose-600 dark:text-rose-400">
                        <span>{m.localError || 'Not sent'}</span>
                        <button
                          type="button"
                          onClick={() => void retryFailedMessage(m)}
                          className="inline-flex items-center gap-1 rounded-full bg-rose-100 dark:bg-rose-950/60 px-2 py-0.5 font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-200"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Retry</span>
                        </button>
                      </div>
                    )}

                    {/* Reactions strip */}
                    {!m.deletedForEveryone && m.reactions && m.reactions.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {m.reactions.map((r) => (
                          <button
                            key={r.emoji}
                            type="button"
                            onClick={() => void handleReaction(m, r.emoji)}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs shadow-2xs transition-colors ${
                              r.reactedByMe
                                ? 'border-[#0088FF] bg-sky-50 dark:bg-sky-950/60 text-[#0088FF] font-semibold'
                                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
                            }`}
                          >
                            <span>{r.emoji}</span>
                            {r.count > 1 && <span className="text-[10.5px] tabular-nums">{r.count}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {!mine && !m.deletedForEveryone && (
                    <button
                      type="button"
                      onClick={() => setActionMsgId((curr) => (curr === m.id ? null : m.id))}
                      aria-label="Message actions"
                      className="opacity-70 sm:opacity-0 group-hover:opacity-100 focus:opacity-100 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 transition-opacity"
                    >
                      <MoreVertical className="h-4 w-4" />
                    </button>
                  )}

                  {/* Context / Action Menu Popover */}
                  {menuIsOpenHere && (
                    <div
                      ref={actionPopoverRef}
                      className={`absolute bottom-full mb-1.5 z-50 w-56 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-2xl ${
                        mine ? 'end-0' : 'start-0'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 px-1.5 py-1 border-b border-slate-100 dark:border-slate-800 mb-1">
                        {QUICK_REACTION_EMOJIS.map((em) => (
                          <button
                            key={em}
                            type="button"
                            onClick={() => void handleReaction(m, em)}
                            className="flex h-7 w-7 items-center justify-center rounded-full text-base hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-90 transition-transform"
                          >
                            {em}
                          </button>
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          setActionMsgId(null);
                          setEditingTarget(null);
                          setReplyTarget(m);
                          inputRef.current?.focus();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Reply className="h-3.5 w-3.5 text-[#0088FF]" />
                        <span>Reply</span>
                      </button>

                      {m.body && (
                        <button
                          type="button"
                          onClick={() => void handleCopyMessage(m)}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Copy className="h-3.5 w-3.5 text-slate-500" />
                          <span>Copy text</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setActionMsgId(null);
                          setForwardTarget(m);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        <Forward className="h-3.5 w-3.5 text-emerald-500" />
                        <span>Forward</span>
                      </button>

                      {isGroup && isGroupAdmin && !m.localFailed && (
                        <button
                          type="button"
                          onClick={() => void handleTogglePinMessage(m)}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          {m.isPinned ? (
                            <PinOff className="h-3.5 w-3.5 text-amber-500" />
                          ) : (
                            <Pin className="h-3.5 w-3.5 text-amber-500" />
                          )}
                          <span>{m.isPinned ? 'Unpin message' : 'Pin message'}</span>
                        </button>
                      )}

                      {mine && m.msgType !== 'audio' && !m.localFailed && (!isGroup || groupCanSend) && (
                        <button
                          type="button"
                          onClick={() => {
                            setActionMsgId(null);
                            setReplyTarget(null);
                            setEditingTarget(m);
                            textRef.current = m.body || '';
                            setText(m.body || '');
                            inputRef.current?.focus();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          <Edit3 className="h-3.5 w-3.5 text-amber-500" />
                          <span>Edit</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleDeleteMessage(m, 'me')}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>Delete for me</span>
                      </button>

                      {(mine || (isGroup && isGroupAdmin)) && !m.localFailed && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(m, 'everyone')}
                          className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete for everyone</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
                )}
              </React.Fragment>
            );
          })}
          <div ref={endRef} />
            </div>
          );
        })()}

        {error && (
          <div className="flex items-center justify-between gap-2 bg-rose-50 dark:bg-rose-950/50 px-4 py-2 text-xs text-rose-700 dark:text-rose-300">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setError(null)}
              className="font-bold underline shrink-0"
            >
              OK
            </button>
          </div>
        )}

        {/* Reply / Edit Context Banner (1:1 & Group) */}
        {(replyTarget || editingTarget) && (
          <div className="flex items-center justify-between gap-2 border-t border-slate-200 dark:border-slate-800 bg-sky-50/70 dark:bg-sky-950/30 px-4 py-2">
            <div className="flex items-center gap-2 min-w-0">
              {editingTarget ? (
                <Edit3 className="h-4 w-4 text-amber-500 shrink-0" />
              ) : (
                <Reply className="h-4 w-4 text-[#0088FF] shrink-0" />
              )}
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-[#0088FF]">
                  {editingTarget
                    ? 'Editing message'
                    : `Replying to ${
                        replyTarget!.senderId === selfUser.id
                          ? 'yourself'
                          : replyTarget!.senderName || friend?.displayName || 'Member'
                      }`}
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                  {editingTarget
                    ? editingTarget.body
                    : replyTarget!.body ||
                      (replyTarget!.msgType === 'audio'
                        ? 'Voice message'
                        : replyTarget!.msgType === 'video'
                        ? 'Video'
                        : replyTarget!.msgType === 'file'
                        ? replyTarget!.mediaName || 'File'
                        : 'Photo')}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTarget(null);
                if (editingTarget) {
                  setEditingTarget(null);
                  textRef.current = '';
                  setText('');
                }
              }}
              aria-label="Cancel reply or edit"
              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* @Mention Quick Picker for Groups */}
        {isGroup && group && groupCanSend && (() => {
          const match = text.match(/(?:^|\s)@([^\s@]*)$/);
          if (!match) return null;
          const q = match[1].toLowerCase();
          const candidates = [
            { id: '__all__', displayName: 'all', sub: 'Notify all members' },
            ...group.members
              .filter((m) => m.id !== selfUser.id)
              .map((m) => ({
                id: m.id,
                displayName: m.displayName || m.phoneE164 || 'Member',
                sub: m.role === 'owner' ? 'Owner' : m.role === 'admin' ? 'Admin' : 'Member',
              })),
          ].filter((c) => !q || c.displayName.toLowerCase().includes(q)).slice(0, 5);
          if (candidates.length === 0) return null;
          return (
            <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto">
              {candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  onClick={() => {
                    const replaced = text.replace(/@([^\s@]*)$/, `@${cand.displayName} `);
                    textRef.current = replaced;
                    setText(replaced);
                    emitTyping(replaced);
                    inputRef.current?.focus();
                  }}
                  className="shrink-0 rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-200/70 dark:border-sky-800 px-2.5 py-1 text-xs font-semibold text-[#0088FF] hover:bg-sky-100"
                >
                  @{cand.displayName}
                </button>
              ))}
            </div>
          );
        })()}

        {/* Composer */}
        {isGroup && !groupCanSend ? (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 px-4 py-3.5 text-center text-xs font-medium text-slate-500 dark:text-slate-400 pb-safe">
            Only group admins can send messages in this group.
          </div>
        ) : recording ? (
          <div className="flex items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-2.5 pb-safe">
            <button
              type="button"
              onClick={() => stopVoiceRecordingCleanup(true)}
              aria-label="Cancel recording"
              className="flex min-h-[44px] items-center gap-1.5 rounded-full bg-rose-50 dark:bg-rose-950/50 px-3.5 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100"
            >
              <Trash2 className="h-4 w-4" />
              <span>Cancel</span>
            </button>

            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
              <span className="h-2.5 w-2.5 rounded-full bg-rose-500 animate-ping" />
              <span className="tabular-nums">{formatRecDuration(recordingSec)}</span>
              <span className="text-xs font-normal text-slate-500 dark:text-slate-400 hidden sm:inline">
                Recording voice...
              </span>
            </div>

            <button
              type="button"
              onClick={() => stopVoiceRecordingCleanup(false)}
              aria-label="Send voice message"
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#0088FF] text-white hover:bg-[#0075DB] active:scale-95 transition-transform"
            >
              <Send className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <form
            onSubmit={sendMessage}
            className="relative flex items-center gap-1.5 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 sm:px-3 py-2.5 pb-safe"
          >
            {/* Emoji Button (1:1 & Group) */}
            <div ref={emojiContainerRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEmojiOpen((o) => !o);
                  setAttachMenuOpen(false);
                }}
                aria-label="Open emoji picker"
                className={`flex min-h-[42px] min-w-[38px] items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 ${
                  emojiOpen ? 'text-[#0088FF]' : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <Smile className="h-5 w-5" />
              </button>
              {emojiOpen && (
                <div className="absolute bottom-full start-0 mb-2 z-50">
                  <ChatEmojiPicker
                    onSelect={(emoji) => {
                      const nextVal = textRef.current + emoji;
                      textRef.current = nextVal;
                      setText(nextVal);
                      emitTyping(nextVal);
                      if (draftPeerKey) {
                        saveMessageDraft(draftSelfKey, draftPeerKey, nextVal);
                      }
                      inputRef.current?.focus();
                    }}
                  />
                </div>
              )}
            </div>

            {/* Attachments Menu Button (1:1 & Group when media allowed) */}
            {(!isGroup || groupCanSendMedia) && (
              <div ref={attachContainerRef} className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setAttachMenuOpen((o) => !o);
                    setEmojiOpen(false);
                  }}
                  aria-label="Attach photo, video, or file"
                  className={`flex min-h-[42px] min-w-[38px] items-center justify-center rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 ${
                    attachMenuOpen ? 'text-[#0088FF]' : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Paperclip className="h-5 w-5" />
                </button>

                {attachMenuOpen && (
                  <div className="absolute bottom-full start-0 mb-2 z-50 w-52 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 shadow-2xl space-y-0.5">
                    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800">
                      <ImagePlus className="h-4 w-4 text-[#0088FF]" />
                      <span>Photo from Gallery</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/*"
                        onChange={handlePickMediaFile('image')}
                        className="hidden"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800">
                      <Camera className="h-4 w-4 text-emerald-500" />
                      <span>Take Photo (Camera)</span>
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={handlePickMediaFile('image')}
                        className="hidden"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800">
                      <Film className="h-4 w-4 text-indigo-500" />
                      <span>Video</span>
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/quicktime"
                        onChange={handlePickMediaFile('video')}
                        className="hidden"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800">
                      <FileText className="h-4 w-4 text-amber-500" />
                      <span>Document / File</span>
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rtf,.json,.md"
                        onChange={handlePickMediaFile('file')}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}
              </div>
            )}

            <input
              ref={inputRef}
              type="text"
              value={text}
              onChange={(e) => {
                const nextVal = e.target.value;
                textRef.current = nextVal;
                setText(nextVal);
                emitTyping(nextVal);
                if (draftPeerKey && !editingTarget) {
                  saveMessageDraft(draftSelfKey, draftPeerKey, nextVal);
                }
              }}
              placeholder={editingTarget ? 'Edit your message...' : t('typeMessage')}
              className="flex-1 min-w-0 min-h-[42px] rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:bg-white dark:focus:bg-slate-900 focus:outline-none"
            />

            {!text.trim() && !editingTarget && (!isGroup || groupCanSendMedia) ? (
              <button
                type="button"
                disabled={voiceUploading}
                onClick={() => void startVoiceRecording()}
                aria-label="Record voice message"
                title="Record voice message"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#0088FF] text-white hover:bg-[#0075DB] disabled:opacity-50 shrink-0 active:scale-95 transition-transform"
              >
                <Mic className="h-5 w-5" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={sending || !text.trim()}
                aria-label={editingTarget ? 'Save edit' : t('send')}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-[#0088FF] text-white hover:bg-[#0075DB] disabled:opacity-50 shrink-0 active:scale-95 transition-transform"
              >
                {editingTarget ? <Check className="h-5 w-5" /> : <Send className="h-5 w-5" />}
              </button>
            )}
          </form>
        )}
      </div>

      {/* Modals inside ChatDrawer */}
      <MediaPreviewComposer
        draft={stagedMedia}
        uploading={mediaUploading}
        progress={mediaProgress}
        error={mediaError}
        onCancel={() => {
          if (!mediaUploading) {
            setStagedMedia(null);
            setMediaError(null);
          }
        }}
        onSend={(caption) => void handleConfirmSendStagedMedia(caption)}
      />

      <MediaViewerModal target={viewerTarget} onClose={() => setViewerTarget(null)} />

      <ChatMediaPanel
        open={sharedMediaOpen}
        conversationType={isGroup ? 'group' : 'direct'}
        conversationId={isGroup && group ? group.id : friend!.id}
        conversationTitle={isGroup && group ? group.name : friend!.displayName}
        hiddenUnlockToken={hiddenUnlockToken}
        onClose={() => setSharedMediaOpen(false)}
        onJumpToMessage={(messageId) => scrollToMessageId(messageId)}
        onMediaDeleted={() => {
          onMessagesChanged?.();
          if (group) {
            apiFetch<{ messages: ChatMessage[] }>(`/api/groups/${group.id}/messages?limit=40`)
              .then((res) => {
                setMessages(res.messages || []);
              })
              .catch(() => {});
          } else if (friend) {
            apiFetch<{ messages: ChatMessage[] }>(`/api/messages/${friend.id}?limit=40`, {
              headers: hiddenUnlockToken ? { 'x-hidden-chat-unlock': hiddenUnlockToken } : undefined,
            })
              .then((res) => {
                setMessages(res.messages || []);
              })
              .catch(() => {});
          }
        }}
      />

      <ForwardMessageModal
        message={forwardTarget}
        contacts={forwardContacts}
        groups={forwardGroups}
        selfUserId={selfUser.id}
        onClose={() => setForwardTarget(null)}
        onForwardToTargets={handleForwardToTargets}
      />
    </div>
  );
};
