import React, { useMemo, useState } from 'react';
import { Check, Forward, Search, Users, X } from 'lucide-react';
import type { ChatGroup, ChatMessage, PublicUser } from '../types/app';
import { resolveApiUrl } from '../lib/api';
import { Avatar } from './Avatar';

interface ForwardMessageModalProps {
  message: ChatMessage | null;
  contacts: PublicUser[];
  groups?: ChatGroup[];
  selfUserId: string;
  onClose: () => void;
  onForwardToPeers?: (message: ChatMessage, targetPeerIds: string[]) => Promise<void>;
  onForwardToTargets?: (
    message: ChatMessage,
    targetPeerIds: string[],
    targetGroupIds: string[]
  ) => Promise<void>;
}

export const ForwardMessageModal: React.FC<ForwardMessageModalProps> = ({
  message,
  contacts,
  groups = [],
  selfUserId,
  onClose,
  onForwardToPeers,
  onForwardToTargets,
}) => {
  const [query, setQuery] = useState('');
  const [selectedPeerIds, setSelectedPeerIds] = useState<string[]>([]);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const q = query.trim().toLowerCase();

  const filteredContacts = useMemo(() => {
    const list = contacts.filter((c) => c.id !== selfUserId);
    if (!q) return list;
    return list.filter(
      (c) =>
        (c.displayName || '').toLowerCase().includes(q) ||
        (c.phoneE164 || '').toLowerCase().includes(q)
    );
  }, [contacts, selfUserId, q]);

  const filteredGroups = useMemo(() => {
    const allowed = groups.filter((g) => {
      const canSend =
        g.permissions?.whoCanSend !== 'admins' ||
        g.myRole === 'owner' ||
        g.myRole === 'admin';
      return canSend;
    });
    if (!q) return allowed;
    return allowed.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, q]);

  if (!message) return null;

  const totalSelected = selectedPeerIds.length + selectedGroupIds.length;

  const togglePeer = (id: string) => {
    setSelectedPeerIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleGroup = (id: string) => {
    setSelectedGroupIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConfirm = async () => {
    if (totalSelected === 0 || sending) return;
    setSending(true);
    setError(null);
    try {
      if (onForwardToTargets) {
        await onForwardToTargets(message, selectedPeerIds, selectedGroupIds);
      } else if (onForwardToPeers && selectedPeerIds.length > 0) {
        await onForwardToPeers(message, selectedPeerIds);
      }
      setSelectedPeerIds([]);
      setSelectedGroupIds([]);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to forward message.');
    } finally {
      setSending(false);
    }
  };

  const previewLabel = message.body
    ? message.body
    : message.msgType === 'audio'
    ? 'Voice message'
    : message.msgType === 'video'
    ? 'Video'
    : message.msgType === 'file'
    ? message.mediaName || 'File attachment'
    : 'Photo';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-md flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe"
      >
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-4 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            <Forward className="h-4 w-4 text-[#0088FF] shrink-0" />
            <h3 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
              Forward Message
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="bg-slate-50 dark:bg-slate-950/60 px-4 py-2 border-b border-slate-100 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            {previewLabel}
          </p>
        </div>

        <div className="px-4 py-2.5 border-b border-slate-100 dark:border-slate-800">
          <div className="relative">
            <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search contacts or groups..."
              className="w-full h-10 rounded-full border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 ps-9 pe-3 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {filteredGroups.length > 0 && (
            <div>
              <p className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                Groups
              </p>
              {filteredGroups.map((grp) => {
                const checked = selectedGroupIds.includes(grp.id);
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => toggleGroup(grp.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 overflow-hidden">
                        {grp.avatarUrl ? (
                          <img
                            src={resolveApiUrl(grp.avatarUrl)}
                            alt={grp.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <Users className="h-4 w-4 text-[#0088FF]" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {grp.name}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          {grp.memberCount ?? grp.members.length} members
                        </p>
                      </div>
                    </div>
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        checked
                          ? 'border-[#0088FF] bg-[#0088FF] text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {filteredContacts.length > 0 && (
            <div>
              <p className="px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                Contacts
              </p>
              {filteredContacts.map((person) => {
                const checked = selectedPeerIds.includes(person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => togglePeer(person.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-2.5 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        src={person.avatarUrl}
                        name={person.displayName || person.phoneE164 || 'User'}
                        size="sm"
                        online={person.showOnlineStatus !== false ? person.online : undefined}
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {person.displayName || person.phoneE164}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {person.phoneE164 || person.countryIso}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                        checked
                          ? 'border-[#0088FF] bg-[#0088FF] text-white'
                          : 'border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      {checked && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {filteredContacts.length === 0 && filteredGroups.length === 0 && (
            <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              No matching contacts or groups found.
            </p>
          )}
        </div>

        {error && (
          <p className="px-4 py-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40">
            {error}
          </p>
        )}

        <div className="border-t border-slate-100 dark:border-slate-800 px-4 py-3 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={totalSelected === 0 || sending}
            onClick={() => void handleConfirm()}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-5 text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
          >
            <Forward className="h-4 w-4" />
            <span>
              {sending
                ? 'Forwarding...'
                : totalSelected > 0
                ? `Forward (${totalSelected})`
                : 'Forward'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
