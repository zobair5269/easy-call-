import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  Check,
  CheckCheck,
  ImagePlus,
  MoreVertical,
  Phone,
  Send,
  Users,
  Video,
  X,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch, fileToCompressedDataUrl, resolveApiUrl } from '../lib/api';
import type { ChatGroup, ChatMessage, PublicUser, SelfUser } from '../types/app';
import { Avatar } from './Avatar';
import {
  getLocalMessagesForGroup,
  getLocalMessagesForPeer,
  getMessageDraft,
  mergeThreadMessages,
  saveLocalMessagesForGroup,
  saveLocalMessagesForPeer,
  saveMessageDraft,
} from '../lib/localHistory';
import { formatLastSeen } from '../lib/formatLastSeen';
import type { PhotoViewerTarget } from './PhotoViewerModal';

interface ChatDrawerProps {
  friend: PublicUser | null;
  group?: ChatGroup | null;
  selfUser: SelfUser;
  language: string;
  incomingMessages: ChatMessage[];
  onClose: () => void;
  onStartCall: (friend: PublicUser, type: 'audio' | 'video') => void;
  onPreviewPhoto: (target: PhotoViewerTarget) => void;
  onUserBlocked?: (userId: string) => Promise<void> | void;
}

export const ChatDrawer: React.FC<ChatDrawerProps> = ({
  friend,
  group = null,
  selfUser,
  language,
  incomingMessages,
  onClose,
  onStartCall,
  onPreviewPhoto,
  onUserBlocked,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmBlockOpen, setConfirmBlockOpen] = useState(false);
  const [blocking, setBlocking] = useState(false);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);
  const participantsContainerRef = useRef<HTMLDivElement | null>(null);

  const isGroup = Boolean(group);
  const draftSelfKey = selfUser.phoneE164 || selfUser.id;
  const draftPeerKey = useMemo(() => {
    if (group) return { id: `group:${group.id}`, phoneE164: '' };
    if (friend) return friend;
    return null;
  }, [group, friend]);

  const textRef = useRef(text);
  textRef.current = text;

  useEffect(() => {
    setMenuOpen(false);
    setConfirmBlockOpen(false);
    setBlocking(false);
    setParticipantsOpen(false);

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

      apiFetch<{ messages: ChatMessage[] }>(`/api/groups/${group.id}/messages`)
        .then((res) => {
          if (!active) return;
          const merged = mergeThreadMessages(res.messages || [], cached);
          setMessages(merged);
          saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, merged);
        })
        .catch((err) => {
          if (active && cached.length === 0) {
            setError(err instanceof Error ? err.message : 'Unable to load group chat.');
          }
        });

      return () => {
        active = false;
        saveMessageDraft(draftSelfKey, { id: `group:${group.id}`, phoneE164: '' }, textRef.current);
      };
    }

    if (friend) {
      const cached = getLocalMessagesForPeer(selfUser.phoneE164, friend);
      setMessages(cached);
      setText(getMessageDraft(draftSelfKey, friend));

      apiFetch<{ messages: ChatMessage[] }>(`/api/messages/${friend.id}`)
        .then((res) => {
          if (!active) return;
          const merged = mergeThreadMessages(res.messages || [], cached);
          setMessages(merged);
          saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, merged);
        })
        .catch((err) => {
          if (active && cached.length === 0) {
            setError(err instanceof Error ? err.message : 'Unable to load chat.');
          }
        });

      return () => {
        active = false;
        saveMessageDraft(draftSelfKey, friend, textRef.current);
      };
    }
  }, [group, friend, selfUser.id, selfUser.phoneE164, draftSelfKey]);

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
      const ids = new Set(prev.map((p) => p.id));
      const added = relevant.filter((r) => !ids.has(r.id));
      if (added.length === 0) return prev;
      const next = [...prev, ...added];
      if (group) {
        saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
      } else if (friend) {
        saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
      }
      return next;
    });
  }, [incomingMessages, group, friend, selfUser.id, selfUser.phoneE164]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  useEffect(() => {
    if (!menuOpen && !participantsOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (
        menuOpen &&
        menuContainerRef.current &&
        !menuContainerRef.current.contains(ev.target as Node)
      ) {
        setMenuOpen(false);
        setConfirmBlockOpen(false);
      }
      if (
        participantsOpen &&
        participantsContainerRef.current &&
        !participantsContainerRef.current.contains(ev.target as Node)
      ) {
        setParticipantsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen, participantsOpen]);

  if (!group && !friend) return null;

  const memberById = new Map<string, PublicUser>();
  if (group) {
    for (const member of group.members) {
      memberById.set(member.id, member);
    }
  }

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

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setError(null);
    try {
      const endpoint = group
        ? `/api/groups/${group.id}/messages`
        : `/api/messages/${friend!.id}`;
      const res = await apiFetch<{ message: ChatMessage }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ body: trimmed }),
      });
      setMessages((prev) => {
        const next = prev.some((p) => p.id === res.message.id) ? prev : [...prev, res.message];
        if (group) {
          saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        } else if (friend) {
          saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
        }
        return next;
      });
      textRef.current = '';
      setText('');
      if (draftPeerKey) {
        saveMessageDraft(draftSelfKey, draftPeerKey, '');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send.');
    } finally {
      setSending(false);
    }
  };

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSending(true);
    setError(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(file, 1024);
      const uploaded = await apiFetch<{ uploadId: string }>('/api/uploads/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, purpose: 'chat' }),
      });
      const endpoint = group
        ? `/api/groups/${group.id}/messages`
        : `/api/messages/${friend!.id}`;
      const res = await apiFetch<{ message: ChatMessage }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({ body: '', imageId: uploaded.uploadId }),
      });
      setMessages((prev) => {
        const next = prev.some((p) => p.id === res.message.id) ? prev : [...prev, res.message];
        if (group) {
          saveLocalMessagesForGroup(selfUser.phoneE164, selfUser.id, group.id, next);
        } else if (friend) {
          saveLocalMessagesForPeer(selfUser.phoneE164, selfUser.id, friend, next);
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send photo.');
    } finally {
      setSending(false);
    }
  };

  const participantNamesSummary = group
    ? group.members
        .map((m) => (m.id === selfUser.id ? 'You' : m.displayName || m.phoneE164 || 'Member'))
        .join(', ')
    : '';

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-sm">
      <div className="flex h-full w-full max-w-lg flex-col bg-white dark:bg-slate-900 border-s border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 px-4 py-3">
          {group ? (
            <div ref={participantsContainerRef} className="relative flex items-center gap-3 min-w-0 flex-1">
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-[#1D8BF1]/15 text-[#1D8BF1] shrink-0">
                <Users className="h-5 w-5" />
              </div>
              <button
                type="button"
                onClick={() => setParticipantsOpen((p) => !p)}
                className="min-w-0 text-start"
              >
                <p className="font-display font-bold text-slate-900 dark:text-white truncate">
                  {group.name}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {group.members.length} participants · {participantNamesSummary}
                </p>
              </button>

              {participantsOpen && (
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
            <div className="flex items-center gap-3 min-w-0">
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
                className="rounded-full shrink-0 focus-visible:outline-2 focus-visible:outline-[#1D8BF1]"
              >
                <Avatar
                  src={friend!.avatarUrl}
                  name={friend!.displayName}
                  size="md"
                  online={friend!.showOnlineStatus !== false ? friend!.online : undefined}
                />
              </button>
              <div className="min-w-0">
                <p className="font-display font-bold text-slate-900 dark:text-white truncate">
                  {friend!.displayName}
                </p>
                <p
                  className={`text-xs truncate ${
                    friend!.online && friend!.showOnlineStatus !== false
                      ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {formatLastSeen(friend!, language)}
                </p>
              </div>
            </div>
          )}

          <div className="flex items-center gap-1 shrink-0">
            {!isGroup && friend && (
              <>
                <button
                  type="button"
                  onClick={() => onStartCall(friend, 'audio')}
                  aria-label={t('audioCall')}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#1D8BF1] hover:bg-sky-50 dark:hover:bg-sky-950/50"
                >
                  <Phone className="h-5 w-5 fill-[#1D8BF1]" />
                </button>
                <button
                  type="button"
                  onClick={() => onStartCall(friend, 'video')}
                  aria-label={t('videoCall')}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-[#1D8BF1] hover:bg-sky-50 dark:hover:bg-sky-950/50"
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
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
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
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => setConfirmBlockOpen(true)}
                          className="flex w-full min-h-[44px] items-center gap-2.5 rounded-xl px-3 py-2 text-start text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                        >
                          <Ban className="h-4 w-4 shrink-0" />
                          <span>Block User</span>
                        </button>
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
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50 dark:bg-slate-950">
          {messages.length === 0 && (
            <p className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              {group ? `Start chatting in ${group.name}` : `Say hello to ${friend!.displayName}`}
            </p>
          )}
          {messages.map((m) => {
            const mine = m.senderId === selfUser.id;
            const senderObj = group ? memberById.get(m.senderId) : undefined;
            const senderDisplay =
              m.senderName || senderObj?.displayName || senderObj?.phoneE164 || 'Member';
            const senderAvatar = m.senderAvatarUrl ?? senderObj?.avatarUrl ?? null;

            return (
              <div
                key={m.id}
                className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}
              >
                {group && !mine && (
                  <Avatar src={senderAvatar} name={senderDisplay} size="xs" />
                )}
                <div
                  className={`max-w-[80%] rounded-2xl px-4 py-2.5 text-sm shadow-xs ${
                    mine
                      ? 'bg-[#1D8BF1] text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {group && !mine && (
                    <p className="mb-1 text-[11px] font-bold text-[#1D8BF1] truncate">
                      {senderDisplay}
                    </p>
                  )}
                  {m.imageUrl && (
                    <img
                      src={resolveApiUrl(m.imageUrl)}
                      alt="Shared photo"
                      referrerPolicy="no-referrer"
                      className="mb-2 max-h-60 rounded-xl object-cover"
                    />
                  )}
                  {m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
                  <div
                    className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${
                      mine ? 'text-sky-100' : 'text-slate-400'
                    }`}
                  >
                    <span className="tabular-nums">
                      {new Date(m.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    {mine &&
                      (m.status === 'read' || m.status === 'delivered' ? (
                        <CheckCheck className="h-3.5 w-3.5" />
                      ) : (
                        <Check className="h-3.5 w-3.5" />
                      ))}
                  </div>
                </div>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>

        {error && (
          <div className="bg-rose-50 dark:bg-rose-950/50 px-4 py-2 text-xs text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={sendMessage}
          className="flex items-center gap-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 pb-safe"
        >
          <label
            title={t('shareImage')}
            className="flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
          >
            <ImagePlus className="h-5 w-5" />
            <input type="file" accept="image/*" onChange={handleImagePick} className="hidden" />
          </label>
          <input
            type="text"
            value={text}
            onChange={(e) => {
              const nextVal = e.target.value;
              textRef.current = nextVal;
              setText(nextVal);
              if (draftPeerKey) {
                saveMessageDraft(draftSelfKey, draftPeerKey, nextVal);
              }
            }}
            placeholder={t('typeMessage')}
            className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#1D8BF1] focus:outline-none"
          />
          <button
            type="submit"
            disabled={sending || !text.trim()}
            aria-label={t('send')}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#1D8BF1] text-white hover:bg-sky-600 disabled:opacity-50 shrink-0"
          >
            <Send className="h-5 w-5" />
          </button>
        </form>
      </div>
    </div>
  );
};
