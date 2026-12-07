import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  Camera,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  FileText,
  Film,
  FolderLock,
  FolderOpen,
  MessageSquarePlus,
  Mic,
  MoreVertical,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  Pin,
  PinOff,
  Plus,
  QrCode,
  Search,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch } from '../lib/api';
import type {
  CallRecordItem,
  ChatGroup,
  FriendRequestItem,
  HomeFeedItem,
  PrivacyOverview,
  PublicUser,
  SelfUser,
  StoryAuthorGroup,
  StoryItem,
} from '../types/app';
import { Avatar } from './Avatar';
import { FriendsOfFriendsStoriesModal } from './FriendsOfFriendsStoriesModal';
import { formatLastSeen } from '../lib/formatLastSeen';
import type { PhotoViewerTarget } from './PhotoViewerModal';
import {
  SearchFilterBar,
  SearchResultsPanel,
  filterSearchCollections,
  type SearchFilterCategory,
} from './SearchFilterView';

interface HomeTabProps {
  selfUser: SelfUser;
  language: string;
  homeFeed: HomeFeedItem[];
  chatGroups?: ChatGroup[];
  recentCalls: CallRecordItem[];
  friendsList: PublicUser[];
  incomingRequests?: FriendRequestItem[];
  myStories: StoryItem[];
  storyGroups: StoryAuthorGroup[];
  searchOpen: boolean;
  openNewMessageSeq?: number;
  typingByUserId?: Record<string, boolean>;
  hiddenChatsCount?: number;
  privacyOverview?: PrivacyOverview | null;
  onCloseSearch: () => void;
  onRespondFriendRequest?: (requestId: string, action: 'accept' | 'reject') => Promise<void> | void;
  onStartCall: (peer: PublicUser, callType: 'audio' | 'video') => void;
  onOpenChat: (peer: PublicUser) => void;
  onOpenGroupChat?: (group: ChatGroup) => void;
  onUpdateChatPreferences?: (
    peerId: string,
    patch: { isPinned?: boolean; isArchived?: boolean; isMuted?: boolean; isHidden?: boolean; hidePreviews?: boolean }
  ) => Promise<void> | void;
  onOpenHiddenChats?: () => void;
  onOpenStoryCreator: () => void;
  onOpenStoryViewer: (target: 'self' | string, scope?: 'self' | 'friends' | 'fof') => void;
  onPreviewPhoto: (target: PhotoViewerTarget) => void;
  onOpenNewContacts?: () => void;
  onOpenGroupCreator?: () => void;
  onOpenQrScanner?: () => void;
}

function formatImoTimestamp(ts: number): string {
  try {
    const d = new Date(ts);
    const now = new Date();
    if (d.toDateString() === now.toDateString()) {
      return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
    }
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) {
      return 'Yesterday';
    }
    const diffDays = (now.getTime() - d.getTime()) / (1000 * 60 * 60 * 24);
    if (diffDays < 7) {
      return d.toLocaleDateString([], { weekday: 'short' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function formatVoiceDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return ` (${mins}:${rem.toString().padStart(2, '0')})`;
}

function loadPinnedChatIds(userId: string): string[] {
  try {
    const raw = window.localStorage.getItem(`easycall_pinned_chats_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function savePinnedChatIds(userId: string, ids: string[]): void {
  try {
    window.localStorage.setItem(`easycall_pinned_chats_${userId}`, JSON.stringify(ids));
  } catch {
    // Ignore storage errors
  }
}

export const HomeTab: React.FC<HomeTabProps> = ({
  selfUser,
  language,
  homeFeed,
  chatGroups = [],
  recentCalls,
  friendsList,
  incomingRequests = [],
  myStories,
  storyGroups,
  searchOpen,
  openNewMessageSeq = 0,
  typingByUserId = {},
  hiddenChatsCount = 0,
  privacyOverview = null,
  onCloseSearch,
  onRespondFriendRequest,
  onStartCall,
  onOpenChat,
  onOpenGroupChat,
  onUpdateChatPreferences,
  onOpenHiddenChats,
  onOpenStoryCreator,
  onOpenStoryViewer,
  onPreviewPhoto,
  onOpenNewContacts,
  onOpenGroupCreator,
  onOpenQrScanner,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchFilter, setSearchFilter] = useState<SearchFilterCategory>('all');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [fofFolderOpen, setFofFolderOpen] = useState(false);
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [newMessageFilter, setNewMessageFilter] = useState('');
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [openRowMenuId, setOpenRowMenuId] = useState<string | null>(null);
  const [pinnedIds, setPinnedIds] = useState<string[]>(() => loadPinnedChatIds(selfUser.id));
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const trimmedQuery = query.trim();

  useEffect(() => {
    setPinnedIds(loadPinnedChatIds(selfUser.id));
  }, [selfUser.id]);

  useEffect(() => {
    if (!openRowMenuId) return;
    const closeMenu = () => setOpenRowMenuId(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, [openRowMenuId]);

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (openNewMessageSeq > 0) {
      setNewMessageFilter('');
      setNewMessageOpen(true);
    }
  }, [openNewMessageSeq]);

  useEffect(() => {
    if (trimmedQuery.length < 2) {
      setSearchResults([]);
      setSearching(false);
      setSearchError(null);
      return;
    }

    let cancelled = false;
    setSearching(true);
    setSearchError(null);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ results: PublicUser[] }>(
          `/api/users/search?q=${encodeURIComponent(trimmedQuery)}`
        );
        if (!cancelled) {
          setSearchResults(res.results || []);
        }
      } catch (err) {
        if (!cancelled) {
          setSearchError(err instanceof Error ? err.message : 'Search failed.');
        }
      } finally {
        if (!cancelled) {
          setSearching(false);
        }
      }
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery]);

  const toggleGroupPin = (pinKey: string) => {
    setPinnedIds((prev) => {
      const next = prev.includes(pinKey)
        ? prev.filter((id) => id !== pinKey)
        : [pinKey, ...prev];
      savePinnedChatIds(selfUser.id, next);
      return next;
    });
  };

  const directFriendGroups = useMemo(
    () => storyGroups.filter((g) => g.relation !== 'friend_of_friend'),
    [storyGroups]
  );

  const fofGroups = useMemo(
    () => storyGroups.filter((g) => g.relation === 'friend_of_friend'),
    [storyGroups]
  );

  const fofHasUnviewed = useMemo(
    () => fofGroups.some((g) => g.hasUnviewed),
    [fofGroups]
  );

  const quickStripPeers = useMemo(() => {
    const seen = new Set<string>([selfUser.id]);
    for (const grp of directFriendGroups) {
      seen.add(grp.author.id);
    }
    const list: Array<{ peer: PublicUser; unreadCount: number }> = [];
    for (const item of homeFeed) {
      if (!item.archived && !seen.has(item.peer.id)) {
        seen.add(item.peer.id);
        list.push({ peer: item.peer, unreadCount: item.unreadCount });
      }
    }
    for (const friend of friendsList) {
      if (!seen.has(friend.id)) {
        seen.add(friend.id);
        list.push({ peer: friend, unreadCount: 0 });
      }
    }
    return list.slice(0, 14);
  }, [homeFeed, friendsList, directFriendGroups, selfUser.id]);

  type CombinedFeedRow =
    | { kind: 'peer'; pinKey: string; sortAt: number; item: HomeFeedItem }
    | { kind: 'group'; pinKey: string; sortAt: number; group: ChatGroup };

  const { pinnedRows, unpinnedRows, archivedRows } = useMemo(() => {
    const localPinnedSet = new Set(pinnedIds);
    const activeRows: CombinedFeedRow[] = [];
    const archived: Array<{ kind: 'peer'; pinKey: string; sortAt: number; item: HomeFeedItem }> = [];

    for (const item of homeFeed) {
      const row = {
        kind: 'peer' as const,
        pinKey: `peer:${item.peer.id}`,
        sortAt: Number(item.lastActivityAt) || 0,
        item,
      };
      if (item.archived) {
        archived.push(row);
      } else {
        activeRows.push(row);
      }
    }
    for (const group of chatGroups) {
      activeRows.push({
        kind: 'group',
        pinKey: `group:${group.id}`,
        sortAt: Number(group.lastActivityAt) || group.createdAt || 0,
        group,
      });
    }

    activeRows.sort((a, b) => b.sortAt - a.sortAt);
    archived.sort((a, b) => b.sortAt - a.sortAt);

    const isRowPinned = (r: CombinedFeedRow) =>
      r.kind === 'peer' ? Boolean(r.item.pinned) : localPinnedSet.has(r.pinKey);

    return {
      pinnedRows: activeRows.filter(isRowPinned),
      unpinnedRows: activeRows.filter((r) => !isRowPinned(r)),
      archivedRows: archived,
    };
  }, [homeFeed, chatGroups, pinnedIds]);

  const filteredSearch = useMemo(
    () =>
      filterSearchCollections({
        query: trimmedQuery,
        homeFeed,
        chatGroups,
        friendsList,
        remoteResults: searchResults,
        selfUserId: selfUser.id,
      }),
    [trimmedQuery, homeFeed, chatGroups, friendsList, searchResults, selfUser.id]
  );

  const pickerContacts = useMemo(() => {
    const byId = new Map<string, PublicUser>();
    for (const f of friendsList) {
      if (f.id !== selfUser.id) byId.set(f.id, f);
    }
    for (const item of homeFeed) {
      if (item.peer.id !== selfUser.id && !byId.has(item.peer.id)) {
        byId.set(item.peer.id, item.peer);
      }
    }
    const list = Array.from(byId.values()).sort((a, b) =>
      (a.displayName || a.phoneE164 || '').localeCompare(b.displayName || b.phoneE164 || '')
    );
    const q = newMessageFilter.trim().toLowerCase();
    const qNoAt = q.startsWith('@') ? q.slice(1) : q;
    if (!q) return list;
    return list.filter(
      (c) =>
        (c.displayName || '').toLowerCase().includes(q) ||
        (c.phoneE164 || '').toLowerCase().includes(q) ||
        (c.username || '').toLowerCase().includes(qNoAt)
    );
  }, [friendsList, homeFeed, selfUser.id, newMessageFilter]);

  const showFilteredResults =
    trimmedQuery.length >= 1 || ((searchOpen || searchFocused) && searchFilter !== 'all');

  const renderFeedRow = (row: CombinedFeedRow, isPinned: boolean) => {
    if (row.kind === 'group') {
      const group = row.group;
      const lastMsg = group.lastMessage;
      const previewMembers = group.members.slice(0, 4);
      return (
        <div
          key={`group-${group.id}`}
          className="group flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
        >
          <button
            type="button"
            onClick={() => onOpenGroupChat?.(group)}
            className="flex flex-1 items-center gap-3 min-w-0 text-start"
          >
            <div className="relative flex h-[50px] w-[50px] shrink-0 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/60 text-[#0088FF] border border-sky-100 dark:border-sky-900">
              {previewMembers.length > 0 ? (
                <div className="grid grid-cols-2 gap-0.5 p-1.5 h-full w-full place-items-center">
                  {previewMembers.map((m) => (
                    <span
                      key={m.id}
                      className="flex h-4 w-4 items-center justify-center rounded-full bg-[#0088FF]/15 text-[8px] font-bold text-[#0088FF]"
                    >
                      {(m.displayName || 'M').charAt(0).toUpperCase()}
                    </span>
                  ))}
                </div>
              ) : (
                <Users className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                  {group.name}
                </p>
                <span className="text-[11.5px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                  {formatImoTimestamp(group.lastActivityAt)}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between gap-2 text-[13px] min-w-0">
                <span className="truncate text-slate-500 dark:text-slate-400">
                  {lastMsg
                    ? `${lastMsg.senderId === selfUser.id ? 'You' : lastMsg.senderName}: ${
                        lastMsg.hasImage && !lastMsg.body ? 'Photo' : lastMsg.body
                      }`
                    : `${group.members.length} members`}
                </span>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => toggleGroupPin(row.pinKey)}
            aria-label={isPinned ? `Unpin ${group.name}` : `Pin ${group.name}`}
            title={isPinned ? 'Unpin conversation' : 'Pin conversation'}
            className={`flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full transition-colors shrink-0 ${
              isPinned
                ? 'text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40'
                : 'text-slate-300 dark:text-slate-600 hover:text-slate-600 dark:hover:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {isPinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          </button>
        </div>
      );
    }

    const item = row.item;
    const { peer, lastCall, lastMessage, lastActivityAt, unreadCount } = item;
    const missedCount = item.missedCount || 0;
    const callNewer = lastCall && (!lastMessage || lastCall.startedAt >= lastMessage.createdAt);
    const showPeerOnline = peer.showOnlineStatus !== false ? peer.online : undefined;
    const peerIsTyping = Boolean(typingByUserId[peer.id]);
    const isMuted = Boolean(item.muted);
    const isArchived = Boolean(item.archived);
    const menuOpen = openRowMenuId === peer.id;

    let subtitleNode: React.ReactNode = (
      <span className="truncate text-slate-500 dark:text-slate-400">
        {formatLastSeen(peer, language) || peer.phoneE164 || peer.countryIso}
      </span>
    );

    if (peerIsTyping) {
      subtitleNode = (
        <span className="inline-flex items-center gap-1.5 font-medium text-[#0088FF] truncate">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#0088FF] animate-pulse" />
          <span>Typing...</span>
        </span>
      );
    } else if ((callNewer && lastCall) || (missedCount > 0 && !lastMessage)) {
      const isCanceled = lastCall?.status === 'cancelled';
      const isMissed =
        missedCount > 0 || lastCall?.status === 'missed' || lastCall?.status === 'rejected';
      const label = isCanceled
        ? 'Canceled call'
        : isMissed
        ? missedCount > 1
          ? `Missed call (${missedCount})`
          : 'Missed call'
        : lastCall?.callType === 'video'
        ? 'Video Call'
        : 'Audio Call';

      subtitleNode = (
        <span className="inline-flex items-center gap-1.5 text-slate-500 dark:text-slate-400 truncate">
          {isMissed ? (
            <PhoneMissed className="h-3.5 w-3.5 text-rose-500 shrink-0" />
          ) : lastCall?.direction === 'incoming' ? (
            <PhoneIncoming className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
          ) : (
            <PhoneOutgoing className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />
          )}
          <span className={isMissed ? 'text-rose-500 dark:text-rose-400 font-medium' : ''}>
            {label}
          </span>
        </span>
      );
    } else if (lastMessage) {
      const isMine = lastMessage.senderId === selfUser.id;
      const maskPreview =
        Boolean(item.hidePreviews) || privacyOverview?.settings.showMessagePreviews === false;
      const tickIcon =
        isMine && !lastMessage.deletedForEveryone ? (
          lastMessage.status === 'read' ? (
            <CheckCheck className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />
          ) : lastMessage.status === 'delivered' ? (
            <CheckCheck className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          ) : (
            <Check className="h-3.5 w-3.5 text-slate-400 shrink-0" />
          )
        ) : null;

      let previewIcon: React.ReactNode = null;
      let previewText = lastMessage.body;

      if (maskPreview && !isMine) {
        previewText = 'Message preview hidden';
      } else if (lastMessage.deletedForEveryone) {
        previewText = 'Message deleted';
      } else if (lastMessage.msgType === 'audio') {
        previewIcon = <Mic className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />;
        previewText = `Voice message${formatVoiceDuration(lastMessage.mediaDurationSec)}`;
      } else if (lastMessage.msgType === 'video') {
        previewIcon = <Film className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />;
        previewText = lastMessage.body || 'Video';
      } else if (lastMessage.msgType === 'file') {
        previewIcon = <FileText className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />;
        previewText = lastMessage.mediaName || lastMessage.body || 'Document';
      } else if (lastMessage.msgType === 'image' || (lastMessage.hasImage && !lastMessage.body)) {
        previewIcon = <Camera className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />;
        previewText = lastMessage.body || 'Photo';
      }

      subtitleNode = (
        <span
          className={`inline-flex items-center gap-1 truncate ${
            lastMessage.deletedForEveryone
              ? 'italic text-slate-400 dark:text-slate-500'
              : unreadCount > 0
                ? 'font-medium text-slate-700 dark:text-slate-200'
                : 'text-slate-500 dark:text-slate-400'
          }`}
        >
          {tickIcon}
          {previewIcon}
          <span className="truncate">{previewText}</span>
        </span>
      );
    }

    return (
      <div
        key={peer.id}
        className="relative flex items-center justify-between gap-1 px-4 py-2.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
      >
        <div className="flex flex-1 items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() =>
              onPreviewPhoto({
                url: peer.avatarUrl,
                name: peer.displayName || peer.phoneE164 || 'User',
                subtitle: formatLastSeen(peer, language),
              })
            }
            aria-label={`View ${peer.displayName || 'User'} photo`}
            className="rounded-full shrink-0 focus-visible:outline-2 focus-visible:outline-[#0088FF]"
          >
            <Avatar
              src={peer.avatarUrl}
              name={peer.displayName || peer.phoneE164 || 'User'}
              size="md"
              online={showPeerOnline}
            />
          </button>

          <button
            type="button"
            onClick={() => onOpenChat(peer)}
            className="min-w-0 flex-1 text-start py-0.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                  {peer.displayName || peer.phoneE164}
                </p>
                {isMuted && (
                  <span title="Notifications muted" className="text-slate-400 dark:text-slate-500 shrink-0">
                    <BellOff className="h-3.5 w-3.5" />
                  </span>
                )}
              </div>
              <span
                className={`text-[11.5px] shrink-0 tabular-nums ${
                  unreadCount > 0 ? 'font-semibold text-[#0088FF]' : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {formatImoTimestamp(lastActivityAt)}
              </span>
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2 text-[13px] min-w-0">
              <div className="truncate min-w-0 flex items-center">{subtitleNode}</div>
              <div className="flex items-center gap-1 shrink-0">
                {missedCount > 0 && (
                  <span
                    title={`${missedCount} missed call(s)`}
                    className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1.5 text-[11px] font-bold text-white tabular-nums"
                  >
                    {missedCount}
                  </span>
                )}
                {unreadCount > 0 && (
                  <span
                    className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white tabular-nums ${
                      isMuted ? 'bg-slate-400 dark:bg-slate-600' : 'bg-[#0088FF]'
                    }`}
                  >
                    {unreadCount}
                  </span>
                )}
              </div>
            </div>
          </button>
        </div>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => onStartCall(peer, 'audio')}
            aria-label={`${t('audioCall')} ${peer.displayName}`}
            title={`${t('audioCall')} ${peer.displayName}`}
            className="flex min-h-[42px] min-w-[40px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40 shrink-0 active:scale-95 transition-transform"
          >
            <Phone className="h-[18px] w-[18px]" />
          </button>

          {onUpdateChatPreferences && (
            <div className="relative">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenRowMenuId((prev) => (prev === peer.id ? null : peer.id));
                }}
                aria-label={`Chat options for ${peer.displayName || peer.phoneE164}`}
                className="flex min-h-[40px] min-w-[34px] items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <MoreVertical className="h-4 w-4" />
              </button>

              {menuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute end-0 top-10 z-30 w-44 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1 text-xs"
                >
                  {!isArchived && (
                    <button
                      type="button"
                      onClick={() => {
                        setOpenRowMenuId(null);
                        void onUpdateChatPreferences(peer.id, { isPinned: !isPinned });
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      {isPinned ? (
                        <PinOff className="h-3.5 w-3.5 text-[#0088FF]" />
                      ) : (
                        <Pin className="h-3.5 w-3.5 text-[#0088FF]" />
                      )}
                      <span>{isPinned ? 'Unpin chat' : 'Pin chat'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setOpenRowMenuId(null);
                      void onUpdateChatPreferences(peer.id, { isMuted: !isMuted });
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {isMuted ? (
                      <Bell className="h-3.5 w-3.5 text-[#0088FF]" />
                    ) : (
                      <BellOff className="h-3.5 w-3.5 text-slate-500" />
                    )}
                    <span>{isMuted ? 'Unmute alerts' : 'Mute alerts'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setOpenRowMenuId(null);
                      void onUpdateChatPreferences(peer.id, { isArchived: !isArchived });
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {isArchived ? (
                      <ArchiveRestore className="h-3.5 w-3.5 text-[#0088FF]" />
                    ) : (
                      <Archive className="h-3.5 w-3.5 text-slate-500" />
                    )}
                    <span>{isArchived ? 'Unarchive chat' : 'Archive chat'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setOpenRowMenuId(null);
                      void onUpdateChatPreferences(peer.id, { isHidden: true });
                    }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <FolderLock className="h-3.5 w-3.5 text-amber-500" />
                    <span>Hide chat</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="bg-[#F4F6FA] dark:bg-slate-950 pb-4 animate-view-enter">
      {/* Top Search & Stories White Card */}
      <div className="bg-white dark:bg-slate-900 border-b border-slate-200/70 dark:border-slate-800">
        {/* Clean imo-style Search Bar */}
        <div className="px-4 pt-2.5 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="w-full h-10 rounded-full border border-slate-200/90 dark:border-slate-700 bg-[#F4F6FA] dark:bg-slate-800/80 ps-10 pe-9 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#0088FF] focus:bg-white dark:focus:bg-slate-900 focus:outline-none transition-colors"
            />
            {(query || searchFocused) && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSearchFilter('all');
                  setSearchFocused(false);
                  onCloseSearch();
                }}
                aria-label="Clear search"
                className="absolute end-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {(searchOpen || searchFocused || trimmedQuery.length > 0) && (
            <SearchFilterBar
              activeFilter={searchFilter}
              onChangeFilter={setSearchFilter}
              counts={{
                recent: filteredSearch.recentItems.length,
                groups: filteredSearch.groupItems.length,
                friends: filteredSearch.friendItems.length,
              }}
            />
          )}
        </div>

      {/* Pending Friend Requests Banner */}
      {incomingRequests.length > 0 && onRespondFriendRequest && (
        <div className="border-b border-slate-100 dark:border-slate-800 px-4 py-3 bg-sky-50/70 dark:bg-sky-950/25 space-y-2">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-[#0088FF]" />
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              {t('friendRequests')} ({incomingRequests.length})
            </span>
          </div>
          <div className="space-y-2">
            {incomingRequests.map((req) => (
              <div
                key={req.requestId}
                className="flex items-center justify-between gap-2 rounded-xl bg-white dark:bg-slate-900 px-3 py-2 border border-slate-200/80 dark:border-slate-800"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <Avatar src={req.user.avatarUrl} name={req.user.displayName} size="xs" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {req.user.displayName}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {req.user.phoneE164 || req.user.countryIso}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={respondingId === req.requestId}
                    onClick={async () => {
                      setRespondingId(req.requestId);
                      try {
                        await onRespondFriendRequest(req.requestId, 'accept');
                      } finally {
                        setRespondingId(null);
                      }
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0088FF] px-2.5 text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    {t('acceptRequest')}
                  </button>
                  <button
                    type="button"
                    disabled={respondingId === req.requestId}
                    onClick={async () => {
                      setRespondingId(req.requestId);
                      try {
                        await onRespondFriendRequest(req.requestId, 'reject');
                      } finally {
                        setRespondingId(null);
                      }
                    }}
                    className="inline-flex h-8 items-center rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    {t('rejectRequest')}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Search Results vs Stories Inside Top Card */}
      {!showFilteredResults && (
        <>
          {/* Stories & Active Contacts Strip */}
          <div className="flex items-start gap-3.5 overflow-x-auto px-4 pt-1.5 pb-3 no-scrollbar">
            <button
              type="button"
              onClick={onOpenStoryCreator}
              className="flex flex-col items-center gap-1.5 w-[62px] shrink-0 group"
            >
              <div className="relative flex h-[52px] w-[52px] items-center justify-center rounded-full border border-dashed border-[#0088FF]/45 bg-sky-50/70 dark:bg-sky-950/35 text-[#0088FF] group-active:scale-95 transition-transform">
                <Camera className="h-5 w-5" />
                <span className="absolute -bottom-0.5 -end-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-[#0088FF] text-white border-2 border-white dark:border-slate-900 shadow-xs">
                  <Plus className="h-3 w-3 stroke-[3]" />
                </span>
              </div>
              <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate w-full text-center">
                Add Story
              </span>
            </button>

            {myStories.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenStoryViewer('self', 'self')}
                className="flex flex-col items-center gap-1.5 w-[62px] shrink-0 group"
              >
                <div className="relative rounded-full bg-gradient-to-tr from-[#0088FF] to-[#22C55E] p-[2.5px]">
                  <div className="rounded-full bg-white dark:bg-slate-900 p-[1.5px]">
                    <Avatar
                      src={selfUser.avatarUrl}
                      name={selfUser.displayName || selfUser.phoneE164}
                      size="md"
                    />
                  </div>
                  <span className="absolute -top-0.5 -end-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0088FF] px-1 text-[10.5px] font-bold text-white border-2 border-white dark:border-slate-900 tabular-nums">
                    {myStories.length}
                  </span>
                </div>
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate w-full text-center">
                  My Story
                </span>
              </button>
            )}

            {directFriendGroups.map((group) => {
              const unviewedCount = group.stories.filter((s) => !s.viewedByMe).length;
              const hasUnviewed = unviewedCount > 0;
              return (
                <button
                  key={`story-${group.author.id}`}
                  type="button"
                  onClick={() => onOpenStoryViewer(group.author.id, 'friends')}
                  className="flex flex-col items-center gap-1.5 w-[62px] shrink-0 group"
                >
                  <div
                    className={`relative rounded-full p-[2.5px] ${
                      hasUnviewed
                        ? 'bg-gradient-to-tr from-[#0088FF] via-sky-400 to-[#22C55E]'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div className="rounded-full bg-white dark:bg-slate-900 p-[1.5px]">
                      <Avatar
                        src={group.author.avatarUrl}
                        name={group.author.displayName || group.author.phoneE164 || 'User'}
                        size="md"
                      />
                    </div>
                    {unviewedCount > 0 && (
                      <span className="absolute -top-0.5 -end-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#22C55E] px-1 text-[10.5px] font-bold text-white border-2 border-white dark:border-slate-900 tabular-nums">
                        {unviewedCount}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate w-full text-center">
                    {group.author.displayName || group.author.phoneE164}
                  </span>
                </button>
              );
            })}

            {fofGroups.length > 0 && (() => {
              const fofUnviewedCount = fofGroups.reduce(
                (sum, g) => sum + g.stories.filter((s) => !s.viewedByMe).length,
                0
              );
              return (
                <button
                  type="button"
                  onClick={() => setFofFolderOpen(true)}
                  aria-label="Friends of Friends stories folder"
                  className="flex flex-col items-center gap-1.5 w-[66px] shrink-0 group"
                >
                  <div
                    className={`relative rounded-full p-[2.5px] ${
                      fofUnviewedCount > 0 || fofHasUnviewed
                        ? 'bg-gradient-to-tr from-[#0088FF] to-[#22C55E]'
                        : 'bg-slate-300 dark:bg-slate-700'
                    }`}
                  >
                    <div className="flex h-[50px] w-[50px] items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/70 text-[#0088FF] border-2 border-white dark:border-slate-900">
                      <FolderOpen className="h-5 w-5" />
                    </div>
                    {fofUnviewedCount > 0 && (
                      <span className="absolute -top-0.5 -end-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0088FF] px-1 text-[10.5px] font-bold text-white border-2 border-white dark:border-slate-900 tabular-nums">
                        {fofUnviewedCount}
                      </span>
                    )}
                  </div>
                  <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate w-full text-center">
                    More Stories
                  </span>
                </button>
              );
            })()}

            {quickStripPeers.map(({ peer, unreadCount }) => (
              <button
                key={peer.id}
                type="button"
                onClick={() => onOpenChat(peer)}
                className="flex flex-col items-center gap-1.5 w-[62px] shrink-0 group"
              >
                <div className="relative pt-[2.5px]">
                  <Avatar
                    src={peer.avatarUrl}
                    name={peer.displayName || peer.phoneE164 || 'User'}
                    size="md"
                    online={peer.showOnlineStatus !== false ? peer.online : undefined}
                  />
                  {unreadCount > 0 && (
                    <span className="absolute top-0 -end-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#0088FF] px-1 text-[10.5px] font-bold text-white border-2 border-white dark:border-slate-900 tabular-nums">
                      {unreadCount}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-medium text-slate-600 dark:text-slate-300 truncate w-full text-center">
                  {peer.displayName || peer.phoneE164}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      </div>

      {showFilteredResults ? (
        <SearchResultsPanel
          selfUserId={selfUser.id}
          language={language}
          query={query}
          activeFilter={searchFilter}
          searchingRemote={searching}
          searchError={searchError}
          recentItems={filteredSearch.recentItems}
          groupItems={filteredSearch.groupItems}
          friendItems={filteredSearch.friendItems}
          directoryItems={filteredSearch.directoryItems}
          onOpenChat={onOpenChat}
          onOpenGroupChat={onOpenGroupChat}
          onStartCall={onStartCall}
          videoCallLabel={t('videoCall')}
          audioCallLabel={t('audioCall')}
        />
      ) : (
        <div className="mt-2.5">

          {/* Hidden Chats Protected Vault Entry */}
          {hiddenChatsCount > 0 && onOpenHiddenChats && (
            <div className="border-y border-slate-100 dark:border-slate-800/80 bg-amber-50/70 dark:bg-amber-950/25">
              <button
                type="button"
                onClick={onOpenHiddenChats}
                className="flex w-full items-center justify-between px-4 py-2.5 text-start hover:bg-amber-100/60 dark:hover:bg-amber-950/35 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/60 text-amber-600 dark:text-amber-300">
                    <FolderLock className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-slate-800 dark:text-slate-200">
                      Hidden Chats
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Passcode-protected vault
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-300">
                  <span className="tabular-nums">{hiddenChatsCount}</span>
                  <ChevronRight className="h-4 w-4" />
                </div>
              </button>
            </div>
          )}

          {/* Archived Chats Collapsible Section */}
          {archivedRows.length > 0 && (
            <div className="border-b border-slate-200/70 dark:border-slate-800 bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setArchivedExpanded((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                    <Archive className="h-4 w-4" />
                  </div>
                  <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                    Archived Chats
                  </span>
                </div>
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0088FF]">
                  <span className="tabular-nums">{archivedRows.length}</span>
                  {archivedExpanded ? (
                    <ChevronDown className="h-4 w-4" />
                  ) : (
                    <ChevronRight className="h-4 w-4" />
                  )}
                </div>
              </button>
              {archivedExpanded && (
                <div className="divide-y divide-slate-100/90 dark:divide-slate-800/70 border-t border-slate-100 dark:border-slate-800/80 bg-white dark:bg-slate-900">
                  {archivedRows.map((row) => renderFeedRow(row, false))}
                </div>
              )}
            </div>
          )}

          {/* Pinned Conversations Section */}
          {pinnedRows.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border-b border-slate-200/70 dark:border-slate-800">
              <div className="flex items-center gap-1.5 px-4 pt-2.5 pb-1 text-[11px] font-semibold text-[#0088FF]">
                <Pin className="h-3 w-3" />
                <span>Pinned Conversations</span>
              </div>
              <div className="divide-y divide-slate-100/90 dark:divide-slate-800/70">
                {pinnedRows.map((row) => renderFeedRow(row, true))}
              </div>
            </div>
          )}

          {/* Main Conversations Feed */}
          {pinnedRows.length === 0 &&
          unpinnedRows.length === 0 &&
          archivedRows.length === 0 &&
          recentCalls.length === 0 ? (
            <div className="mx-3 mt-1 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 px-6 py-8 text-center shadow-2xs space-y-4">
              {/* Custom Vector Illustration */}
              <div className="mx-auto flex items-center justify-center">
                <svg
                  viewBox="0 0 120 96"
                  className="h-20 w-24"
                  fill="none"
                  aria-hidden="true"
                >
                  <circle cx="60" cy="48" r="42" className="fill-sky-50 dark:fill-sky-950/60" />
                  <rect
                    x="22"
                    y="24"
                    width="54"
                    height="36"
                    rx="14"
                    className="fill-[#0088FF]"
                  />
                  <path d="M32 58 L26 67 L40 60 Z" className="fill-[#0088FF]" />
                  <circle cx="38" cy="42" r="3" className="fill-white" />
                  <circle cx="49" cy="42" r="3" className="fill-white" />
                  <circle cx="60" cy="42" r="3" className="fill-white" />
                  <rect
                    x="52"
                    y="44"
                    width="46"
                    height="30"
                    rx="12"
                    className="fill-white dark:fill-slate-800 stroke-sky-200 dark:stroke-slate-700"
                    strokeWidth="2"
                  />
                  <path
                    d="M88 72 L94 80 L80 74 Z"
                    className="fill-white dark:fill-slate-800"
                  />
                  <rect x="62" y="54" width="26" height="4" rx="2" className="fill-[#22C55E]" />
                  <rect x="62" y="62" width="18" height="3.5" rx="1.75" className="fill-slate-300 dark:fill-slate-600" />
                </svg>
              </div>

              <div className="space-y-1">
                <p className="font-display text-base font-bold text-slate-900 dark:text-white">
                  No conversations yet
                </p>
                <p className="mx-auto max-w-xs text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  Send your first message, start a crystal-clear voice or video call, or add contacts using @username or QR code.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setNewMessageFilter('');
                    setNewMessageOpen(true);
                  }}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#0088FF] px-5 text-sm font-semibold text-white shadow-xs hover:bg-[#0075DB] active:scale-[0.98] transition-all"
                >
                  <MessageSquarePlus className="h-4 w-4" />
                  <span>New Message</span>
                </button>
                {onOpenNewContacts && (
                  <button
                    type="button"
                    onClick={onOpenNewContacts}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
                  >
                    <UserPlus className="h-4 w-4 text-[#0088FF]" />
                    <span>Add Contacts</span>
                  </button>
                )}
              </div>
            </div>
          ) : unpinnedRows.length > 0 ? (
            <div className="bg-white dark:bg-slate-900 border-y border-slate-200/70 dark:border-slate-800">
              {pinnedRows.length > 0 && (
                <div className="px-4 pt-2.5 pb-1 text-[11px] font-semibold text-slate-400 dark:text-slate-500">
                  Recent Chats
                </div>
              )}
              <div className="divide-y divide-slate-100/90 dark:divide-slate-800/70">
                {unpinnedRows.map((row) => renderFeedRow(row, false))}
              </div>
            </div>
          ) : pinnedRows.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 border-y border-slate-200/70 dark:border-slate-800 divide-y divide-slate-100/90 dark:divide-slate-800/70">
              {recentCalls.map((c) => {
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
                const isMissed = c.status === 'missed' || c.status === 'rejected';
                const isCanceled = c.status === 'cancelled';
                return (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenChat(peerObj)}
                      className="flex flex-1 items-center gap-3 min-w-0 text-start"
                    >
                      <Avatar src={c.peerAvatarUrl} name={c.peerName} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                            {c.peerName}
                          </p>
                          <span className="text-[11.5px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                            {formatImoTimestamp(c.startedAt)}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[13px] text-slate-500 dark:text-slate-400">
                          {isMissed ? (
                            <PhoneMissed className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                          ) : c.direction === 'incoming' ? (
                            <PhoneIncoming className="h-3.5 w-3.5 text-emerald-500 shrink-0" />
                          ) : (
                            <PhoneOutgoing className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />
                          )}
                          <span className={isMissed ? 'text-rose-500 dark:text-rose-400' : ''}>
                            {isCanceled
                              ? 'Canceled call'
                              : isMissed
                              ? 'Missed call'
                              : c.callType === 'video'
                              ? 'Video Call'
                              : 'Audio Call'}
                          </span>
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => onStartCall(peerObj, 'audio')}
                      aria-label={`${t('audioCall')} ${c.peerName}`}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40 shrink-0"
                    >
                      <Phone className="h-[19px] w-[19px]" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      )}

      {/* New Message Contact Picker Sheet */}
      {newMessageOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setNewMessageOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[84vh] w-full max-w-md flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-4 py-3.5">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                New Chat
              </h3>
              <button
                type="button"
                onClick={() => setNewMessageOpen(false)}
                aria-label={t('close')}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800">
              <div className="relative">
                <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={newMessageFilter}
                  onChange={(e) => setNewMessageFilter(e.target.value)}
                  placeholder="Filter by name, @username, or phone..."
                  className="w-full h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 ps-9 pe-3 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
                />
              </div>
            </div>

            {/* Quick Creation Shortcuts */}
            {(onOpenGroupCreator || onOpenNewContacts || onOpenQrScanner) && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-b border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40">
                {onOpenGroupCreator && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewMessageOpen(false);
                      onOpenGroupCreator();
                    }}
                    className="flex w-full min-h-[48px] items-center gap-3 px-4 py-2.5 text-start hover:bg-slate-100/70 dark:hover:bg-slate-800/60"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-sky-100 dark:bg-sky-950 text-[#0088FF] shrink-0">
                      <Users className="h-4.5 w-4.5" />
                    </div>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      New Group Chat
                    </span>
                  </button>
                )}
                {onOpenNewContacts && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewMessageOpen(false);
                      onOpenNewContacts();
                    }}
                    className="flex w-full min-h-[48px] items-center gap-3 px-4 py-2.5 text-start hover:bg-slate-100/70 dark:hover:bg-slate-800/60"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 shrink-0">
                      <UserPlus className="h-4.5 w-4.5" />
                    </div>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Add or Sync Contacts
                    </span>
                  </button>
                )}
                {onOpenQrScanner && (
                  <button
                    type="button"
                    onClick={() => {
                      setNewMessageOpen(false);
                      onOpenQrScanner();
                    }}
                    className="flex w-full min-h-[48px] items-center gap-3 px-4 py-2.5 text-start hover:bg-slate-100/70 dark:hover:bg-slate-800/60"
                  >
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400 shrink-0">
                      <QrCode className="h-4.5 w-4.5" />
                    </div>
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t('scanQrCode')}
                    </span>
                  </button>
                )}
              </div>
            )}

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
              {pickerContacts.length === 0 ? (
                <div className="py-10 px-6 text-center space-y-3">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    No matching contacts available yet.
                  </p>
                  {onOpenNewContacts && (
                    <button
                      type="button"
                      onClick={() => {
                        setNewMessageOpen(false);
                        onOpenNewContacts();
                      }}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-full bg-[#0088FF] px-4 text-xs font-semibold text-white hover:bg-[#0075DB]"
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>Add or Sync Contacts</span>
                    </button>
                  )}
                </div>
              ) : (
                pickerContacts.map((person) => (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => {
                      setNewMessageOpen(false);
                      onOpenChat(person);
                    }}
                    className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <Avatar
                      src={person.avatarUrl}
                      name={person.displayName || person.phoneE164 || 'User'}
                      size="sm"
                      online={person.showOnlineStatus !== false ? person.online : undefined}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {person.displayName || person.phoneE164}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {person.username ? `@${person.username} · ` : ''}
                        {person.phoneE164 || formatLastSeen(person, language)}
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <FriendsOfFriendsStoriesModal
        open={fofFolderOpen}
        groups={fofGroups}
        onClose={() => setFofFolderOpen(false)}
        onSelectAuthor={(authorId) => onOpenStoryViewer(authorId, 'fof')}
      />
    </div>
  );
};
