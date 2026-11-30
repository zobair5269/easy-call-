import React, { useMemo, useState } from 'react';
import { Check, Loader2, Users, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { ChatGroup, PublicUser } from '../types/app';
import { Avatar } from './Avatar';

interface GroupCreatorModalProps {
  open: boolean;
  contacts: PublicUser[];
  onClose: () => void;
  onCreated: (group: ChatGroup) => void;
}

export const GroupCreatorModal: React.FC<GroupCreatorModalProps> = ({
  open,
  contacts,
  onClose,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filteredContacts = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter(
      (c) =>
        (c.displayName || '').toLowerCase().includes(q) ||
        (c.phoneE164 || '').toLowerCase().includes(q)
    );
  }, [contacts, filter]);

  if (!open) return null;

  const toggleMember = (userId: string) => {
    setSelectedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Please enter a group name.');
      return;
    }
    if (selectedIds.length === 0) {
      setError('Select at least one contact for the group.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ group: ChatGroup }>('/api/groups', {
        method: 'POST',
        body: JSON.stringify({
          name: trimmedName,
          memberIds: selectedIds,
        }),
      });
      setName('');
      setSelectedIds([]);
      setFilter('');
      onCreated(res.group);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create group.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[88vh] flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#1D8BF1]" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              New Group Chat
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4 overflow-y-auto flex-1 flex flex-col">
          <div>
            <label
              htmlFor="group-name-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5"
            >
              Group Name
            </label>
            <input
              id="group-name-input"
              type="text"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Family, Team, Friends..."
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#1D8BF1] focus:outline-none"
            />
          </div>

          <div className="space-y-2 flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Participants
              </span>
              <span className="text-xs font-semibold text-[#1D8BF1]">
                {selectedIds.length} selected
              </span>
            </div>

            {contacts.length > 5 && (
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Filter contacts..."
                className="w-full h-9 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white focus:border-[#1D8BF1] focus:outline-none"
              />
            )}

            <div className="overflow-y-auto max-h-60 divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800">
              {filteredContacts.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No contacts available yet. Add contacts first to start a group.
                </p>
              ) : (
                filteredContacts.map((person) => {
                  const checked = selectedIds.includes(person.id);
                  return (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => toggleMember(person.id)}
                      className="flex w-full min-h-[52px] items-center justify-between gap-3 px-3 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/60"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar
                          src={person.avatarUrl}
                          name={person.displayName || person.phoneE164 || 'User'}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {person.displayName || person.phoneE164}
                          </p>
                          {person.phoneE164 && (
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {person.phoneE164}
                            </p>
                          )}
                        </div>
                      </div>
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border shrink-0 transition-colors ${
                          checked
                            ? 'border-[#1D8BF1] bg-[#1D8BF1] text-white'
                            : 'border-slate-300 dark:border-slate-600'
                        }`}
                      >
                        {checked && <Check className="h-3.5 w-3.5" />}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {error && (
            <p className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting || selectedIds.length === 0 || !name.trim()}
            className="w-full min-h-[46px] rounded-xl bg-[#1D8BF1] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#1979D2] disabled:opacity-50 flex items-center justify-center gap-2 shrink-0"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Creating...</span>
              </>
            ) : (
              <span>Create Group</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
