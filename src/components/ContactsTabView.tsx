import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownAZ,
  Bell,
  Check,
  Phone,
  PhoneCall,
  QrCode,
  Search,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch } from '../lib/api';
import type { ChatGroup, FriendRequestItem, HomeFeedItem, PublicUser, SelfUser } from '../types/app';
import { Avatar } from './Avatar';
import { formatLastSeen } from '../lib/formatLastSeen';
import type { PhotoViewerTarget } from './PhotoViewerModal';
import {
  SearchFilterBar,
  SearchResultsPanel,
  filterSearchCollections,
  type SearchFilterCategory,
} from './SearchFilterView';

interface ContactsTabViewProps {
  selfUser: SelfUser;
  language: string;
  friendsList: PublicUser[];
  homeFeed: HomeFeedItem[];
  chatGroups?: ChatGroup[];
  incomingRequests: FriendRequestItem[];
  unreadNotificationsCount: number;
  missedCallsCount?: number;
  searchOpen: boolean;
  onCloseSearch: () => void;
  onOpenNewContacts: () => void;
  onOpenQrScanner: () => void;
  onOpenMyQr: () => void;
  onOpenCallHistory: () => void;
  onOpenNotifications: () => void;
  onOpenChat: (peer: PublicUser) => void;
  onOpenGroupChat?: (group: ChatGroup) => void;
  onStartCall: (peer: PublicUser, callType: 'audio' | 'video') => void;
  onRespondFriendRequest: (requestId: string, action: 'accept' | 'reject') => Promise<void> | void;
  onPreviewPhoto: (target: PhotoViewerTarget) => void;
}

const INDEX_LETTERS = [
  '#', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L',
  'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z',
];

function getBucketKey(name: string): string {
  const ch = (name || '').trim().charAt(0).toUpperCase();
  return ch >= 'A' && ch <= 'Z' ? ch : '#';
}

export const ContactsTabView: React.FC<ContactsTabViewProps> = ({
  selfUser,
  language,
  friendsList,
  homeFeed,
  chatGroups = [],
  incomingRequests,
  unreadNotificationsCount,
  missedCallsCount = 0,
  searchOpen,
  onCloseSearch,
  onOpenNewContacts,
  onOpenQrScanner,
  onOpenMyQr,
  onOpenCallHistory,
  onOpenNotifications,
  onOpenChat,
  onOpenGroupChat,
  onStartCall,
  onRespondFriendRequest,
  onPreviewPhoto,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [sortMode, setSortMode] = useState<'name' | 'recent'>('name');
  const [query, setQuery] = useState('');
  const [searchFocused, setSearchFocused] = useState(false);
  const [searchFilter, setSearchFilter] = useState<SearchFilterCategory>('all');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const trimmedQuery = query.trim();

  useEffect(() => {
    if (searchOpen) {
      window.setTimeout(() => searchInputRef.current?.focus(), 60);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (trimmedQuery.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ results: PublicUser[] }>(
          `/api/users/search?q=${encodeURIComponent(trimmedQuery)}`
        );
        if (!cancelled) setSearchResults(res.results || []);
      } catch {
        // Ignore
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [trimmedQuery]);

  const allContacts = useMemo(() => {
    const byId = new Map<string, PublicUser>();
    for (const f of friendsList) {
      if (f.id !== selfUser.id) byId.set(f.id, f);
    }
    for (const item of homeFeed) {
      if (item.peer.id !== selfUser.id && !byId.has(item.peer.id)) {
        byId.set(item.peer.id, item.peer);
      }
    }
    const list = Array.from(byId.values());
    if (sortMode === 'name') {
      list.sort((a, b) =>
        (a.displayName || a.phoneE164 || '').localeCompare(b.displayName || b.phoneE164 || '')
      );
    } else {
      list.sort((a, b) => (b.lastSeenAt || 0) - (a.lastSeenAt || 0));
    }
    if (trimmedQuery.length > 0) {
      const q = trimmedQuery.toLowerCase();
      return list.filter(
        (c) =>
          (c.displayName || '').toLowerCase().includes(q) ||
          (c.profileName || '').toLowerCase().includes(q) ||
          (c.username || '').toLowerCase().includes(q) ||
          (c.phoneE164 || '').toLowerCase().includes(q)
      );
    }
    return list;
  }, [friendsList, homeFeed, selfUser.id, sortMode, trimmedQuery]);

  const firstIndexByLetter = useMemo(() => {
    const map: Record<string, string> = {};
    for (const c of allContacts) {
      const bucket = getBucketKey(c.displayName || c.phoneE164 || '#');
      if (!map[bucket]) {
        map[bucket] = c.id;
      }
    }
    return map;
  }, [allContacts]);

  const jumpToLetter = (letter: string) => {
    const targetId = firstIndexByLetter[letter];
    if (!targetId) return;
    const el = rowRefs.current[targetId];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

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

  const showFilteredPanel =
    trimmedQuery.length >= 1 || ((searchOpen || searchFocused) && searchFilter !== 'all');

  return (
    <div className="relative bg-white dark:bg-slate-900 min-h-[calc(100vh-120px)] animate-view-enter">
      {/* Persistent Search Contacts Bar */}
      <div className="border-b border-slate-100 dark:border-slate-800/80 px-4 py-2.5 bg-white dark:bg-slate-900">
        <div className="relative flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contacts by name or number..."
              className="w-full h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 ps-10 pe-9 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#0088FF] focus:bg-white dark:focus:bg-slate-900 focus:outline-none transition-colors"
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
          <button
            type="button"
            onClick={onOpenNewContacts}
            aria-label="Add or sync contacts"
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#0088FF] px-3.5 text-xs font-semibold text-white hover:bg-[#0075DB] active:scale-[0.98] transition-all whitespace-nowrap"
          >
            <UserPlus className="h-4 w-4" />
            <span className="hidden sm:inline">Add Contact</span>
          </button>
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

      {/* Pending Incoming Requests Quick Card */}
      {incomingRequests.length > 0 && (
        <div className="border-b border-slate-100 dark:border-slate-800 px-4 py-3 bg-sky-50/70 dark:bg-sky-950/25 space-y-2">
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            {t('friendRequests')} ({incomingRequests.length})
          </p>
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
                  className="inline-flex h-8 items-center rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                >
                  {t('rejectRequest')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filtered Search Results */}
      {showFilteredPanel && (
        <SearchResultsPanel
          selfUserId={selfUser.id}
          language={language}
          query={query}
          activeFilter={searchFilter}
          searchingRemote={searching}
          searchError={null}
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
      )}

      {/* Compact Action Strip (Sync Contacts, QR, Call History, Notifications) */}
      <div className="grid grid-cols-4 gap-2 px-4 py-3 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/50 dark:bg-slate-950/40">
        <button
          type="button"
          onClick={onOpenNewContacts}
          className="relative flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <UserPlus className="h-5 w-5 text-[#0088FF]" />
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap truncate max-w-full">
            Add &amp; Sync
          </span>
          {incomingRequests.length > 0 && (
            <span className="absolute top-1.5 end-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#22C55E] px-1 text-[10px] font-bold text-white tabular-nums">
              {incomingRequests.length}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenQrScanner}
          className="flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <QrCode className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap truncate max-w-full">
            Scan QR
          </span>
        </button>

        <button
          type="button"
          onClick={onOpenCallHistory}
          className="relative flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <PhoneCall className="h-5 w-5 text-amber-600 dark:text-amber-400" />
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap truncate max-w-full">
            Call Log
          </span>
          {missedCallsCount > 0 && (
            <span className="absolute top-1.5 end-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white tabular-nums">
              {missedCallsCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenNotifications}
          className="relative flex min-h-[60px] flex-col items-center justify-center gap-1 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/70 dark:border-slate-800 px-2 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <Bell className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
          <span className="text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap truncate max-w-full">
            Alerts
          </span>
          {unreadNotificationsCount > 0 && (
            <span className="absolute top-1.5 end-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white tabular-nums">
              {unreadNotificationsCount}
            </span>
          )}
        </button>
      </div>

      {/* Contacts Section Header + Sort Toggle */}
      <div className="flex items-center justify-between px-4 pt-3 pb-1.5 border-b border-slate-100/80 dark:border-slate-800/60">
        <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="font-semibold text-slate-700 dark:text-slate-200">
            Registered Contacts
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{allContacts.length}</span>
          <span aria-hidden="true">·</span>
          <span>{sortMode === 'name' ? 'A–Z' : 'Recent'}</span>
        </div>
        <button
          type="button"
          onClick={() => setSortMode((m) => (m === 'name' ? 'recent' : 'name'))}
          aria-label="Toggle sort order"
          title="Toggle sort order"
          className="flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <ArrowDownAZ className="h-4.5 w-4.5" />
        </button>
      </div>

      {/* Contacts List + Optional Right A-Z Rail */}
      <div className="relative">
        <div className={`divide-y divide-slate-100/90 dark:divide-slate-800/70 ${allContacts.length >= 6 ? 'pe-6' : ''}`}>
          {/* Self Card */}
          <div className="flex items-center justify-between gap-2 px-4 py-2.5">
            <button
              type="button"
              onClick={onOpenMyQr}
              className="flex flex-1 items-center gap-3 min-w-0 text-start"
            >
              <Avatar
                src={selfUser.avatarUrl}
                name={selfUser.displayName || selfUser.phoneE164}
                size="md"
                online
              />
              <div className="min-w-0 flex-1">
                <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                  {selfUser.displayName || selfUser.phoneE164} (You)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 tabular-nums">
                  {selfUser.phoneE164} · My QR
                </p>
              </div>
            </button>
            <button
              type="button"
              onClick={onOpenMyQr}
              aria-label={t('myQrCode')}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40 shrink-0"
            >
              <QrCode className="h-5 w-5" />
            </button>
          </div>

          {/* Registered Easy Call Contacts */}
          {allContacts.length === 0 ? (
            <div className="py-12 px-6 text-center space-y-2.5">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                No Easy Call contacts yet
              </p>
              <p className="mx-auto max-w-xs text-xs text-slate-500 dark:text-slate-400">
                Sync your phone contacts or add friends by phone number or QR code to message and call them here.
              </p>
              <button
                type="button"
                onClick={onOpenNewContacts}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-[#0088FF] px-4 text-xs font-semibold text-white hover:bg-[#0075DB]"
              >
                <UserPlus className="h-4 w-4" />
                <span>Find or Sync Contacts</span>
              </button>
            </div>
          ) : (
            allContacts.map((person) => {
              const lastSeenLabel = formatLastSeen(person, language);
              const isOnline = Boolean(person.online && person.showOnlineStatus !== false);
              return (
                <div
                  key={person.id}
                  ref={(el) => {
                    rowRefs.current[person.id] = el;
                  }}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="flex flex-1 items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        onPreviewPhoto({
                          url: person.avatarUrl,
                          name: person.displayName || person.phoneE164 || 'User',
                          subtitle: lastSeenLabel || person.phoneE164,
                        })
                      }
                      aria-label={`View ${person.displayName || 'User'} photo`}
                      className="rounded-full shrink-0 focus-visible:outline-2 focus-visible:outline-[#0088FF]"
                    >
                      <Avatar
                        src={person.avatarUrl}
                        name={person.displayName || person.phoneE164 || 'User'}
                        size="md"
                        online={person.showOnlineStatus !== false ? person.online : undefined}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onOpenChat(person)}
                      className="min-w-0 flex-1 text-start py-0.5"
                    >
                      <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                        {person.displayName || person.phoneE164}
                      </p>
                      <p className="text-xs truncate mt-0.5 text-slate-500 dark:text-slate-400">
                        {person.phoneE164 && (
                          <span className="font-mono tabular-nums">{person.phoneE164}</span>
                        )}
                        {person.phoneE164 && (lastSeenLabel || isOnline) && (
                          <span aria-hidden="true"> · </span>
                        )}
                        <span
                          className={
                            isOnline
                              ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                              : ''
                          }
                        >
                          {lastSeenLabel || (!person.phoneE164 ? person.countryIso : '')}
                        </span>
                      </p>
                    </button>
                  </div>

                  {/* Direct Voice & Video Call Shortcuts */}
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onStartCall(person, 'audio')}
                      aria-label={`${t('audioCall')} ${person.displayName}`}
                      title={t('audioCall')}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/40 active:scale-95 transition-transform"
                    >
                      <Phone className="h-[18px] w-[18px]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartCall(person, 'video')}
                      aria-label={`${t('videoCall')} ${person.displayName}`}
                      title={t('videoCall')}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 active:scale-95 transition-transform"
                    >
                      <Video className="h-[19px] w-[19px]" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right A–Z Index Rail (shown cleanly when list has 6+ contacts) */}
        {allContacts.length >= 6 && (
          <div
            aria-label="Alphabetical quick jump"
            className="absolute end-1 top-2 z-10 flex flex-col items-center gap-[1px] select-none"
          >
            {INDEX_LETTERS.map((letter) => {
              const hasMatch = Boolean(firstIndexByLetter[letter]);
              return (
                <button
                  key={letter}
                  type="button"
                  disabled={!hasMatch}
                  onClick={() => jumpToLetter(letter)}
                  className={`w-4 text-[9.5px] leading-[13px] font-semibold text-center ${
                    hasMatch
                      ? 'text-slate-600 dark:text-slate-300 hover:text-[#0088FF]'
                      : 'text-slate-300 dark:text-slate-700 cursor-default'
                  }`}
                >
                  {letter}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
