import React, { useEffect, useMemo, useState } from 'react';
import {
  BellOff,
  Check,
  Link2,
  Loader2,
  Plus,
  Search,
  Users,
  X,
} from 'lucide-react';
import type {
  ChatGroup,
  GroupInvitationItem,
  GroupInvitePreview,
  SelfUser,
} from '../types/app';
import { apiFetch, resolveApiUrl } from '../lib/api';

interface GroupsTabViewProps {
  selfUser: SelfUser;
  chatGroups: ChatGroup[];
  unreadByGroupId?: Record<string, number>;
  invitations?: GroupInvitationItem[];
  initialInviteToken?: string | null;
  onClearInitialInviteToken?: () => void;
  onOpenGroupChat: (group: ChatGroup) => void;
  onCreateGroup: () => void;
  onRespondInvitation?: (inviteId: string, action: 'accept' | 'reject') => Promise<void>;
  onJoinedViaLink?: (group: ChatGroup) => void;
}

function formatGroupTimestamp(ts: number): string {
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

function extractInviteToken(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  try {
    if (trimmed.includes('://') || trimmed.includes('groupInvite=')) {
      const url = new URL(trimmed.startsWith('http') ? trimmed : `https://easycall.local/?${trimmed.replace(/^\?/, '')}`);
      const tok = url.searchParams.get('groupInvite');
      if (tok) return tok.trim();
    }
  } catch {
    // Fallback to raw token parsing
  }
  const match = trimmed.match(/EC-GRP-[A-Za-z0-9]+/i);
  return match ? match[0].toUpperCase() : trimmed;
}

function formatLastMessagePreview(group: ChatGroup, selfUserId: string): string {
  const lastMsg = group.lastMessage;
  if (!lastMsg) return group.description || 'No messages yet';
  if (lastMsg.msgType === 'system' || lastMsg.systemEvent) {
    return lastMsg.body;
  }
  const senderPrefix = lastMsg.senderId === selfUserId ? 'You' : lastMsg.senderName;
  if (lastMsg.deletedForEveryone) {
    return `${senderPrefix}: Message deleted`;
  }
  if (lastMsg.msgType === 'audio') {
    return `${senderPrefix}: Voice message`;
  }
  if (lastMsg.msgType === 'video') {
    return `${senderPrefix}: ${lastMsg.body || 'Video'}`;
  }
  if (lastMsg.msgType === 'file') {
    return `${senderPrefix}: ${lastMsg.mediaName || 'File attachment'}`;
  }
  if (lastMsg.hasImage && !lastMsg.body) {
    return `${senderPrefix}: Photo`;
  }
  return `${senderPrefix}: ${lastMsg.body}`;
}

export const GroupsTabView: React.FC<GroupsTabViewProps> = ({
  selfUser,
  chatGroups,
  unreadByGroupId = {},
  invitations = [],
  initialInviteToken = null,
  onClearInitialInviteToken,
  onOpenGroupChat,
  onCreateGroup,
  onRespondInvitation,
  onJoinedViaLink,
}) => {
  const [query, setQuery] = useState('');
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);

  // Join by invite link modal
  const [joinModalOpen, setJoinModalOpen] = useState(false);
  const [linkInput, setLinkInput] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [invitePreview, setInvitePreview] = useState<GroupInvitePreview | null>(null);
  const [joiningLink, setJoiningLink] = useState(false);

  const loadInvitePreview = async (raw: string) => {
    const token = extractInviteToken(raw);
    if (!token) {
      setPreviewError('Paste a group invite link or code.');
      return;
    }
    setPreviewLoading(true);
    setPreviewError(null);
    setInvitePreview(null);
    try {
      const res = await apiFetch<{ preview: GroupInvitePreview }>(
        `/api/group-invite-preview/${encodeURIComponent(token)}`
      );
      setInvitePreview(res.preview);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Invite link is invalid or revoked.');
    } finally {
      setPreviewLoading(false);
    }
  };

  useEffect(() => {
    if (!initialInviteToken) return;
    setLinkInput(initialInviteToken);
    setJoinModalOpen(true);
    void loadInvitePreview(initialInviteToken);
    onClearInitialInviteToken?.();
  }, [initialInviteToken, onClearInitialInviteToken]);

  const handleJoinByToken = async () => {
    const token = extractInviteToken(linkInput);
    if (!token || joiningLink) return;
    setJoiningLink(true);
    setPreviewError(null);
    try {
      const res = await apiFetch<{ group: ChatGroup }>(
        `/api/group-invite-join/${encodeURIComponent(token)}`,
        { method: 'POST' }
      );
      setJoinModalOpen(false);
      setLinkInput('');
      setInvitePreview(null);
      onJoinedViaLink?.(res.group);
      onOpenGroupChat(res.group);
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to join group.');
    } finally {
      setJoiningLink(false);
    }
  };

  const handleRespond = async (inviteId: string, action: 'accept' | 'reject') => {
    if (!onRespondInvitation || busyInviteId) return;
    setBusyInviteId(inviteId);
    try {
      await onRespondInvitation(inviteId, action);
    } finally {
      setBusyInviteId(null);
    }
  };

  const filteredGroups = useMemo(() => {
    const sorted = [...chatGroups].sort(
      (a, b) => (b.lastActivityAt || b.createdAt || 0) - (a.lastActivityAt || a.createdAt || 0)
    );
    const q = query.trim().toLowerCase();
    if (!q) return sorted;
    return sorted.filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.description || '').toLowerCase().includes(q) ||
        g.members.some((m) => (m.displayName || '').toLowerCase().includes(q))
    );
  }, [chatGroups, query]);

  return (
    <div className="bg-white dark:bg-slate-900 min-h-[calc(100vh-120px)] animate-view-enter">
      {/* Top Search + Join Link + Create Group Header */}
      <div className="border-b border-slate-100 dark:border-slate-800/80 px-4 py-2.5 bg-white dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search groups or members..."
              className="w-full h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 ps-10 pe-9 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[#0088FF] focus:bg-white dark:focus:bg-slate-900 focus:outline-none transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear group search"
                className="absolute end-2 top-1/2 -translate-y-1/2 flex h-7 w-7 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-700"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setLinkInput('');
              setInvitePreview(null);
              setPreviewError(null);
              setJoinModalOpen(true);
            }}
            title="Join group via invite link"
            aria-label="Join group via invite link"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-[#0088FF] hover:text-[#0088FF] transition-colors"
          >
            <Link2 className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onCreateGroup}
            className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-[#0088FF] px-3.5 text-xs font-semibold text-white hover:bg-[#0075DB] active:scale-[0.98] transition-all whitespace-nowrap"
          >
            <Plus className="h-4 w-4" />
            <span>Create Group</span>
          </button>
        </div>
      </div>

      {/* Pending Group Invitations Section */}
      {invitations.length > 0 && (
        <div className="border-b border-sky-100 dark:border-sky-900/60 bg-sky-50/70 dark:bg-sky-950/20 px-4 py-3 space-y-2.5">
          <p className="text-xs font-bold uppercase tracking-wide text-[#0088FF]">
            Group Invitations ({invitations.length})
          </p>
          <div className="space-y-2">
            {invitations.map((inv) => (
              <div
                key={inv.id}
                className="flex items-center justify-between gap-3 rounded-2xl border border-sky-200/80 dark:border-sky-900 bg-white dark:bg-slate-900 p-3 shadow-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 border border-sky-100 dark:border-sky-900 overflow-hidden">
                    {inv.groupAvatarUrl ? (
                      <img
                        src={resolveApiUrl(inv.groupAvatarUrl)}
                        alt={inv.groupName}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Users className="h-5 w-5 text-[#0088FF]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {inv.groupName}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      Invited by {inv.inviter.displayName || inv.inviter.phoneE164} · {inv.memberCount} members
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busyInviteId === inv.id}
                    onClick={() => void handleRespond(inv.id, 'accept')}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-xl bg-[#0088FF] px-3 text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Join</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyInviteId === inv.id}
                    onClick={() => void handleRespond(inv.id, 'reject')}
                    className="inline-flex min-h-[36px] items-center justify-center rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Group Count Strip */}
      <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-100/80 dark:border-slate-800/60 text-xs text-slate-500 dark:text-slate-400">
        <span className="font-semibold text-slate-700 dark:text-slate-200">
          Your Groups
        </span>
        <span className="tabular-nums">{filteredGroups.length} total</span>
      </div>

      {filteredGroups.length === 0 ? (
        <div className="py-16 px-6 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]">
            <Users className="h-6 w-6" />
          </div>
          <p className="text-base font-semibold text-slate-800 dark:text-slate-200">
            {query ? 'No matching groups found' : 'No groups yet'}
          </p>
          <p className="mx-auto max-w-xs text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {query
              ? 'Try another group name or clear the search filter.'
              : 'Create a group chat with your Easy Call contacts or join using an invite link.'}
          </p>
          {!query && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={onCreateGroup}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-[#0088FF] px-5 text-sm font-semibold text-white hover:bg-[#0075DB]"
              >
                <Plus className="h-4 w-4" />
                <span>Create Group</span>
              </button>
              <button
                type="button"
                onClick={() => setJoinModalOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-slate-200 dark:border-slate-700 px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <Link2 className="h-4 w-4 text-[#0088FF]" />
                <span>Join via Link</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="divide-y divide-slate-100/90 dark:divide-slate-800/70">
          {filteredGroups.map((group) => {
            const unread = unreadByGroupId[group.id] ?? group.unreadCount ?? 0;
            const previewMembers = group.members.slice(0, 4);
            const activityTs = group.lastActivityAt || group.createdAt;
            const count = group.memberCount ?? group.members.length;

            return (
              <button
                key={group.id}
                type="button"
                onClick={() => onOpenGroupChat(group)}
                className="flex w-full items-center gap-3 px-4 py-3 text-start hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
              >
                {/* Group Avatar or 2x2 Member Mosaic */}
                <div className="relative flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-2xl bg-sky-50 dark:bg-sky-950/60 border border-sky-100 dark:border-sky-900 overflow-hidden">
                  {group.avatarUrl ? (
                    <img
                      src={resolveApiUrl(group.avatarUrl)}
                      alt={group.name}
                      className="h-full w-full object-cover"
                    />
                  ) : previewMembers.length > 0 ? (
                    <div className="grid grid-cols-2 gap-0.5 p-1 h-full w-full place-items-center">
                      {previewMembers.map((member) => {
                        const avatarSrc = member.avatarUrl
                          ? member.avatarUrl.startsWith('/api/')
                            ? resolveApiUrl(member.avatarUrl)
                            : member.avatarUrl
                          : null;
                        return avatarSrc ? (
                          <img
                            key={member.id}
                            src={avatarSrc}
                            alt={member.displayName || 'Member'}
                            referrerPolicy="no-referrer"
                            className="h-[20px] w-[20px] rounded-full object-cover"
                          />
                        ) : (
                          <span
                            key={member.id}
                            className="flex h-[20px] w-[20px] items-center justify-center rounded-full bg-[#0088FF]/15 text-[9px] font-bold text-[#0088FF]"
                          >
                            {(member.displayName || 'M').charAt(0).toUpperCase()}
                          </span>
                        );
                      })}
                    </div>
                  ) : (
                    <Users className="h-5 w-5 text-[#0088FF]" />
                  )}
                </div>

                {/* Group Name, Last Message, Member Count & Unread */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <p className="text-[15px] font-semibold text-slate-900 dark:text-white truncate">
                        {group.name}
                      </p>
                      {group.myMuted && (
                        <BellOff className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                      )}
                    </div>
                    <span className="text-[11.5px] text-slate-400 dark:text-slate-500 shrink-0 tabular-nums">
                      {formatGroupTimestamp(activityTs)}
                    </span>
                  </div>

                  <div className="mt-0.5 flex items-center justify-between gap-2">
                    <p
                      className={`text-[13px] truncate ${
                        group.lastMessage?.deletedForEveryone || group.lastMessage?.msgType === 'system'
                          ? 'italic text-slate-400 dark:text-slate-500'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {formatLastMessagePreview(group, selfUser.id)}
                    </p>
                    {unread > 0 && (
                      <span
                        className={`inline-flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold text-white shrink-0 tabular-nums ${
                          group.myMuted ? 'bg-slate-400 dark:bg-slate-600' : 'bg-[#0088FF]'
                        }`}
                      >
                        {unread > 99 ? '99+' : unread}
                      </span>
                    )}
                  </div>

                  <p className="mt-0.5 text-[11.5px] text-slate-400 dark:text-slate-500 tabular-nums">
                    {count} {count === 1 ? 'member' : 'members'}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Join Group by Invite Link Modal */}
      {joinModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setJoinModalOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl space-y-4 pb-safe"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 className="h-5 w-5 text-[#0088FF]" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Join Group via Invite Link
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setJoinModalOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={linkInput}
                onChange={(e) => {
                  setLinkInput(e.target.value);
                  setPreviewError(null);
                }}
                placeholder="Paste invite link or EC-GRP-... code"
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
              <button
                type="button"
                disabled={previewLoading || !linkInput.trim()}
                onClick={() => void loadInvitePreview(linkInput)}
                className="min-h-[44px] rounded-xl bg-slate-900 dark:bg-slate-700 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                {previewLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Check'}
              </button>
            </div>

            {previewError && (
              <p className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400">
                {previewError}
              </p>
            )}

            {invitePreview && (
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 p-4 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-sky-100 dark:bg-sky-950/60 overflow-hidden">
                    {invitePreview.avatarUrl ? (
                      <img
                        src={resolveApiUrl(invitePreview.avatarUrl)}
                        alt={invitePreview.name}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <Users className="h-6 w-6 text-[#0088FF]" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                      {invitePreview.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {invitePreview.memberCount} members
                    </p>
                  </div>
                </div>
                {invitePreview.description && (
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {invitePreview.description}
                  </p>
                )}
                <button
                  type="button"
                  disabled={joiningLink}
                  onClick={() => void handleJoinByToken()}
                  className="w-full min-h-[44px] rounded-xl bg-[#0088FF] text-sm font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                >
                  {joiningLink
                    ? 'Joining...'
                    : invitePreview.alreadyMember
                    ? 'Open Group Chat'
                    : 'Join Group'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
