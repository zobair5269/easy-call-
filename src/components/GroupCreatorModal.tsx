import React, { useMemo, useRef, useState } from 'react';
import { Camera, Check, Loader2, Trash2, Users, X } from 'lucide-react';
import { apiFetch, fileToCompressedDataUrl, resolveApiUrl } from '../lib/api';
import type { ChatGroup, PublicUser } from '../types/app';
import { Avatar } from './Avatar';

interface GroupCreatorModalProps {
  open: boolean;
  contacts: PublicUser[];
  onClose: () => void;
  onCreated: (group: ChatGroup, skippedPrivacyCount?: number) => void;
}

export const GroupCreatorModal: React.FC<GroupCreatorModalProps> = ({
  open,
  contacts,
  onClose,
  onCreated,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [avatarUploadId, setAvatarUploadId] = useState<string | null>(null);
  const [avatarPreviewUrl, setAvatarPreviewUrl] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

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

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingPhoto(true);
    setError(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(file, 640);
      const uploaded = await apiFetch<{ uploadId: string; url: string }>('/api/uploads/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, purpose: 'group_avatar' }),
      });
      setAvatarUploadId(uploaded.uploadId);
      setAvatarPreviewUrl(uploaded.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload group photo.');
    } finally {
      setUploadingPhoto(false);
    }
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
      const res = await apiFetch<{ group: ChatGroup; skippedPrivacyUserIds?: string[] }>(
        '/api/groups',
        {
          method: 'POST',
          body: JSON.stringify({
            name: trimmedName,
            description: description.trim(),
            avatarId: avatarUploadId,
            memberIds: selectedIds,
          }),
        }
      );
      setName('');
      setDescription('');
      setAvatarUploadId(null);
      setAvatarPreviewUrl(null);
      setSelectedIds([]);
      setFilter('');
      onCreated(res.group, res.skippedPrivacyUserIds?.length || 0);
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
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col pb-safe"
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#0088FF]" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              New Group
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 space-y-4 overflow-y-auto flex-1 flex flex-col">
          {/* Group Avatar + Name */}
          <div className="flex items-center gap-3.5">
            <div className="relative shrink-0">
              <button
                type="button"
                disabled={uploadingPhoto}
                onClick={() => photoInputRef.current?.click()}
                className="flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 overflow-hidden hover:border-[#0088FF] transition-colors"
                title="Upload group photo"
              >
                {uploadingPhoto ? (
                  <Loader2 className="h-5 w-5 animate-spin text-[#0088FF]" />
                ) : avatarPreviewUrl ? (
                  <img
                    src={resolveApiUrl(avatarPreviewUrl)}
                    alt="Group preview"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Camera className="h-6 w-6 text-slate-400" />
                )}
              </button>
              {avatarPreviewUrl && !uploadingPhoto && (
                <button
                  type="button"
                  onClick={() => {
                    setAvatarUploadId(null);
                    setAvatarPreviewUrl(null);
                  }}
                  aria-label="Remove group photo"
                  className="absolute -top-1.5 -end-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-rose-600 text-white shadow-sm hover:bg-rose-700"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              )}
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoChange}
                className="hidden"
              />
            </div>

            <div className="flex-1 min-w-0">
              <label
                htmlFor="group-name-input"
                className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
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
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="group-desc-input"
              className="block text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1"
            >
              Description (optional)
            </label>
            <textarea
              id="group-desc-input"
              rows={2}
              maxLength={300}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this group about?"
              className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none resize-none"
            />
          </div>

          <div className="space-y-2 flex-1 min-h-0 flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                Select Members
              </span>
              <span className="text-xs font-semibold text-[#0088FF] tabular-nums">
                {selectedIds.length} selected
              </span>
            </div>

            {contacts.length > 4 && (
              <input
                type="text"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="Search contacts..."
                className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-xs text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
            )}

            <div className="overflow-y-auto max-h-56 divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800">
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
                            ? 'border-[#0088FF] bg-[#0088FF] text-white'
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
            disabled={submitting || uploadingPhoto || selectedIds.length === 0 || !name.trim()}
            className="w-full min-h-[46px] rounded-xl bg-[#0088FF] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#0075DB] disabled:opacity-50 flex items-center justify-center gap-2 shrink-0"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Creating Group...</span>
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
