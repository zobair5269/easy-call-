import React from 'react';
import {
  Loader2,
  MessageCircle,
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOutgoing,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import type { ChatGroup, HomeFeedItem, PublicUser } from '../types/app';
import { Avatar } from './Avatar';
import { formatLastSeen } from '../lib/formatLastSeen';

export type SearchFilterCategory = 'all' | 'recent' | 'groups' | 'friends';

export function matchesPersonSearchQuery(person: PublicUser, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  const qNoAt = q.startsWith('@') ? q.slice(1) : q;
  const uname = (person.username || '').toLowerCase();
  if (uname && (uname.includes(qNoAt) || `@${uname}`.includes(q))) {
    return true;
  }
  const fields = [
    person.displayName,
    person.savedName,
    person.profileName,
    person.phoneE164,
    person.qrToken,
    person.countryIso,
  ];
  return fields.some((f) => (f || '').toLowerCase().includes(q));
}

export function matchesGroupSearchQuery(group: ChatGroup, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  if ((group.name || '').toLowerCase().includes(q)) return true;
  if ((group.lastMessage?.body || '').toLowerCase().includes(q)) return true;
  return group.members.some((m) => matchesPersonSearchQuery(m, q));
}

export function filterSearchCollections(params: {
  query: string;
  homeFeed: HomeFeedItem[];
  chatGroups: ChatGroup[];
  friendsList: PublicUser[];
  remoteResults: PublicUser[];
  selfUserId: string;
}) {
  const q = params.query.trim();
  const qLower = q.toLowerCase();

  const recentItems = params.homeFeed
    .filter((item) => {
      if (item.peer.id === params.selfUserId) return false;
      if (!q) return true;
      return (
        matchesPersonSearchQuery(item.peer, q) ||
        (item.lastMessage?.body || '').toLowerCase().includes(qLower)
      );
    })
    .slice()
    .sort((a, b) => (Number(b.lastActivityAt) || 0) - (Number(a.lastActivityAt) || 0));

  const groupItems = params.chatGroups
    .filter((group) => matchesGroupSearchQuery(group, q))
    .slice()
    .sort(
      (a, b) =>
        (Number(b.lastActivityAt) || b.createdAt || 0) -
        (Number(a.lastActivityAt) || a.createdAt || 0)
    );

  const friendItems = params.friendsList
    .filter((friend) => friend.id !== params.selfUserId && matchesPersonSearchQuery(friend, q))
    .slice()
    .sort((a, b) =>
      (a.displayName || a.phoneE164 || '').localeCompare(b.displayName || b.phoneE164 || '')
    );

  const shownIds = new Set<string>([params.selfUserId]);
  for (const r of recentItems) shownIds.add(r.peer.id);
  for (const f of friendItems) shownIds.add(f.id);

  const directoryItems = params.remoteResults.filter((u) => !shownIds.has(u.id));

  return {
    recentItems,
    groupItems,
    friendItems,
    directoryItems,
  };
}

interface SearchFilterBarProps {
  activeFilter: SearchFilterCategory;
  onChangeFilter: (filter: SearchFilterCategory) => void;
  counts: {
    recent: number;
    groups: number;
    friends: number;
  };
}

export const SearchFilterBar: React.FC<SearchFilterBarProps> = ({
  activeFilter,
  onChangeFilter,
  counts,
}) => {
  const filters: Array<{
    id: SearchFilterCategory;
    label: string;
    count?: number;
    icon?: React.ReactNode;
  }> = [
    { id: 'all', label: 'All' },
    {
      id: 'recent',
      label: 'Recent Chats',
      count: counts.recent,
      icon: <MessageCircle className="h-3.5 w-3.5 shrink-0" />,
    },
    {
      id: 'groups',
      label: 'Group Chats',
      count: counts.groups,
      icon: <Users className="h-3.5 w-3.5 shrink-0" />,
    },
    {
      id: 'friends',
      label: 'Friends',
      count: counts.friends,
      icon: <UserCheck className="h-3.5 w-3.5 shrink-0" />,
    },
  ];

  return (
    <div
      role="tablist"
      aria-label="Filter search results"
      className="mt-2 flex items-center gap-1 overflow-x-auto no-scrollbar rounded-xl bg-slate-200/70 dark:bg-slate-800/80 p-1"
    >
      {filters.map((f) => {
        const selected = activeFilter === f.id;
        return (
          <button
            key={f.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChangeFilter(f.id)}
            className={`inline-flex min-h-[34px] flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1 text-xs whitespace-nowrap transition-all ${
              selected
                ? 'bg-white dark:bg-slate-900 font-semibold text-[#1D8BF1] shadow-xs'
                : 'font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {f.icon}
            <span>{f.label}</span>
            {typeof f.count === 'number' && (
              <span
                className={`text-[11px] tabular-nums ${
                  selected
                    ? 'text-[#1D8BF1]'
                    : 'text-slate-400 dark:text-slate-500'
                }`}
              >
                {f.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

function formatSearchTime(ts: number): string {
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
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

interface SearchResultsPanelProps {
  selfUserId: string;
  language: string;
  query: string;
  activeFilter: SearchFilterCategory;
  searchingRemote: boolean;
  searchError: string | null;
  recentItems: HomeFeedItem[];
  groupItems: ChatGroup[];
  friendItems: PublicUser[];
  directoryItems: PublicUser[];
  onOpenChat: (peer: PublicUser) => void;
  onOpenGroupChat?: (group: ChatGroup) => void;
  onStartCall: (peer: PublicUser, callType: 'audio' | 'video') => void;
  videoCallLabel: string;
  audioCallLabel: string;
}

export const SearchResultsPanel: React.FC<SearchResultsPanelProps> = ({
  selfUserId,
  language,
  query,
  activeFilter,
  searchingRemote,
  searchError,
  recentItems,
  groupItems,
  friendItems,
  directoryItems,
  onOpenChat,
  onOpenGroupChat,
  onStartCall,
  videoCallLabel,
  audioCallLabel,
}) => {
  const trimmedQuery = query.trim();

  const showRecent = activeFilter === 'all' || activeFilter === 'recent';
  const showGroups = activeFilter === 'all' || activeFilter === 'groups';
  const showFriends = activeFilter === 'all' || activeFilter === 'friends';
  const showDirectory = activeFilter === 'all' && trimmedQuery.length >= 2;

  const visibleRecent = showRecent ? recentItems : [];
  const visibleGroups = showGroups ? groupItems : [];
  const visibleFriends = showFriends ? friendItems : [];
  const visibleDirectory = showDirectory ? directoryItems : [];

  const totalVisible =
    visibleRecent.length +
    visibleGroups.length +
    visibleFriends.length +
    visibleDirectory.length;

  const renderPersonActions = (person: PublicUser) => (
    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={() => onStartCall(person, 'video')}
        aria-label={`${videoCallLabel} ${person.displayName}`}
        className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
      >
        <Video className="h-4 w-4" />
      </button>
      <button
        type="button"
        onClick={() => onStartCall(person, 'audio')}
        aria-label={`${audioCallLabel} ${person.displayName}`}
        className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-full text-[#1D8BF1] hover:bg-sky-50 dark:hover:bg-sky-950/40"
      >
        <Phone className="h-4.5 w-4.5 fill-[#1D8BF1]" />
      </button>
    </div>
  );

  return (
    <div className="border-b-[8px] border-[#F3F4F6] dark:border-slate-950 bg-white dark:bg-slate-900">
      {showGroups && visibleGroups.length > 0 && (
        <div>
          <div className="px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/70">
            Group Chats ({visibleGroups.length})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {visibleGroups.map((group) => {
              const lastMsg = group.lastMessage;
              return (
                <button
                  key={group.id}
                  type="button"
                  onClick={() => onOpenGroupChat?.(group)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-sky-100 dark:bg-sky-900/50 text-[#1D8BF1]">
                    <Users className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                        {group.name}
                      </p>
                      <span className="text-[11.5px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                        {formatSearchTime(group.lastActivityAt || group.createdAt)}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {lastMsg
                        ? `${lastMsg.senderId === selfUserId ? 'You' : lastMsg.senderName}: ${
                            lastMsg.hasImage && !lastMsg.body ? 'Photo' : lastMsg.body
                          }`
                        : `${group.members.length} participants`}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {showRecent && visibleRecent.length > 0 && (
        <div>
          <div className="px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/70">
            Recent Chats ({visibleRecent.length})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {visibleRecent.map((item) => {
              const { peer, lastCall, lastMessage, lastActivityAt, unreadCount, missedCount = 0 } =
                item;
              const callNewer =
                lastCall && (!lastMessage || lastCall.startedAt >= lastMessage.createdAt);
              const isMissed =
                missedCount > 0 || lastCall?.status === 'missed' || lastCall?.status === 'rejected';

              return (
                <div
                  key={`recent-${peer.id}`}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <button
                    type="button"
                    onClick={() => onOpenChat(peer)}
                    className="flex flex-1 items-center gap-3 min-w-0 text-start"
                  >
                    <Avatar
                      src={peer.avatarUrl}
                      name={peer.displayName || peer.phoneE164 || 'User'}
                      size="md"
                      online={peer.showOnlineStatus !== false ? Boolean(peer.online) : undefined}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                          {peer.displayName || peer.phoneE164}
                        </p>
                        <span className="text-[11.5px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                          {formatSearchTime(lastActivityAt)}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="inline-flex items-center gap-1 truncate">
                          {callNewer && lastCall ? (
                            <>
                              {isMissed ? (
                                <PhoneMissed className="h-3.5 w-3.5 text-rose-500 shrink-0" />
                              ) : lastCall.direction === 'incoming' ? (
                                <PhoneIncoming className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <PhoneOutgoing className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                              )}
                              <span className={isMissed ? 'text-rose-500 font-medium' : ''}>
                                {isMissed
                                  ? 'Missed call'
                                  : lastCall.callType === 'video'
                                    ? 'Video Call'
                                    : 'Audio Call'}
                              </span>
                            </>
                          ) : lastMessage ? (
                            lastMessage.deletedForEveryone
                              ? 'Message deleted'
                              : lastMessage.msgType === 'audio'
                                ? 'Voice message'
                                : lastMessage.msgType === 'video'
                                  ? lastMessage.body
                                    ? `Video: ${lastMessage.body}`
                                    : 'Video'
                                  : lastMessage.msgType === 'file'
                                    ? lastMessage.mediaName || lastMessage.body || 'Document'
                                    : (lastMessage.msgType === 'image' || lastMessage.hasImage) &&
                                        !lastMessage.body
                                      ? 'Photo'
                                      : lastMessage.body
                          ) : (
                            formatLastSeen(peer, language) || peer.phoneE164 || peer.countryIso
                          )}
                        </span>
                        {unreadCount > 0 && (
                          <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#22C55E] px-1.5 text-[11px] font-bold text-white shrink-0">
                            {unreadCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  {renderPersonActions(peer)}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showFriends && visibleFriends.length > 0 && (
        <div>
          <div className="px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/70">
            Friends ({visibleFriends.length})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {visibleFriends.map((person) => {
              const handle = person.username ? `@${person.username}` : '';
              const baseSub =
                person.savedName &&
                person.profileName &&
                person.savedName !== person.profileName
                  ? `${person.profileName} · ${person.phoneE164 || person.countryIso}`
                  : formatLastSeen(person, language) || person.phoneE164 || person.countryIso;
              const subtitle = handle ? `${handle} · ${baseSub}` : baseSub;

              return (
                <div
                  key={`friend-${person.id}`}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                >
                  <button
                    type="button"
                    onClick={() => onOpenChat(person)}
                    className="flex flex-1 items-center gap-3 min-w-0 text-start"
                  >
                    <Avatar
                      src={person.avatarUrl}
                      name={person.displayName || person.phoneE164 || 'User'}
                      size="md"
                      online={person.showOnlineStatus !== false ? Boolean(person.online) : undefined}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                        {person.displayName || person.phoneE164}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {subtitle}
                      </p>
                    </div>
                  </button>
                  {renderPersonActions(person)}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {showDirectory && visibleDirectory.length > 0 && (
        <div>
          <div className="px-4 py-2 text-[11.5px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-900/70">
            EASY CALL Directory ({visibleDirectory.length})
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {visibleDirectory.map((person) => (
              <div
                key={`dir-${person.id}`}
                className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
              >
                <button
                  type="button"
                  onClick={() => onOpenChat(person)}
                  className="flex flex-1 items-center gap-3 min-w-0 text-start"
                >
                  <Avatar
                    src={person.avatarUrl}
                    name={person.displayName || person.phoneE164 || 'User'}
                    size="md"
                    online={person.showOnlineStatus !== false ? Boolean(person.online) : undefined}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                      {person.displayName || person.phoneE164}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                      {person.username ? `@${person.username} · ` : ''}
                      {person.phoneE164 || person.countryIso}
                    </p>
                  </div>
                </button>
                {renderPersonActions(person)}
              </div>
            ))}
          </div>
        </div>
      )}

      {showDirectory && searchingRemote && (
        <div className="flex items-center justify-center gap-2 py-5 text-xs text-slate-500 dark:text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin text-[#1D8BF1]" />
          <span>Searching EASY CALL accounts...</span>
        </div>
      )}

      {showDirectory && searchError && (
        <p className="py-4 text-center text-xs text-rose-600 dark:text-rose-400 px-4">
          {searchError}
        </p>
      )}

      {totalVisible === 0 && !(showDirectory && searchingRemote) && !searchError && (
        <div className="py-10 text-center px-4 space-y-1">
          <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            {trimmedQuery
              ? `No ${
                  activeFilter === 'recent'
                    ? 'recent chats'
                    : activeFilter === 'groups'
                      ? 'group chats'
                      : activeFilter === 'friends'
                        ? 'friends'
                        : 'results'
                } found for "${trimmedQuery}"`
              : activeFilter === 'recent'
                ? 'No recent chats yet'
                : activeFilter === 'groups'
                  ? 'No group chats yet'
                  : 'No friends added yet'}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {activeFilter === 'all'
              ? 'Search by name, saved contact name, group name, or phone number.'
              : 'Try another filter or clear the search query.'}
          </p>
        </div>
      )}
    </div>
  );
};
