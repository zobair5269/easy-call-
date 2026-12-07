import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Camera,
  Check,
  Copy,
  Crown,
  Download,
  Edit3,
  FileText,
  Flag,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  LogOut,
  MessageCircle,
  Mic,
  MoreVertical,
  Phone,
  Pin,
  RefreshCw,
  Shield,
  ShieldCheck,
  UserMinus,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { apiFetch, fileToCompressedDataUrl, resolveApiUrl } from '../lib/api';
import type {
  ChatGroup,
  ChatMessage,
  GroupMemberInfo,
  GroupNotifyMode,
  GroupPermissions,
  PublicUser,
  SelfUser,
} from '../types/app';
import { Avatar } from './Avatar';
import { ChatMediaPanel } from './ChatMediaPanel';

interface PendingGroupInviteRow {
  id: string;
  inviterId: string;
  createdAt: number;
  invitee: PublicUser;
}

interface GroupInfoDrawerProps {
  open: boolean;
  group: ChatGroup | null;
  selfUser: SelfUser;
  contacts: PublicUser[];
  pinnedMessages?: ChatMessage[];
  onClose: () => void;
  onGroupUpdated: (group: ChatGroup) => void;
  onGroupLeftOrDeleted: (groupId: string) => void;
  onViewMemberProfile: (member: PublicUser) => void;
  onMessageMember: (member: PublicUser) => void;
  onCallMember: (member: PublicUser, callType: 'audio' | 'video') => void;
  onJumpToMessage?: (messageId: string) => void;
  onPreviewPhoto?: (url: string, title: string) => void;
}

type InfoTab = 'members' | 'media' | 'settings';
type MediaFilter = 'all' | 'visual' | 'audio' | 'files';

export const GroupInfoDrawer: React.FC<GroupInfoDrawerProps> = ({
  open,
  group,
  selfUser,
  contacts,
  pinnedMessages = [],
  onClose,
  onGroupUpdated,
  onGroupLeftOrDeleted,
  onViewMemberProfile,
  onMessageMember,
  onCallMember,
  onJumpToMessage,
  onPreviewPhoto,
}) => {
  const [activeTab, setActiveTab] = useState<InfoTab>('members');
  const [editingInfo, setEditingInfo] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [savingInfo, setSavingInfo] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [sharedMedia, setSharedMedia] = useState<ChatMessage[]>([]);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [mediaFilter, setMediaFilter] = useState<MediaFilter>('all');
  const [fullMediaOpen, setFullMediaOpen] = useState(false);

  const [pendingInvites, setPendingInvites] = useState<PendingGroupInviteRow[]>([]);
  const [pickerMode, setPickerMode] = useState<'add' | 'invite' | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [pickerIds, setPickerIds] = useState<string[]>([]);
  const [pickerBusy, setPickerBusy] = useState(false);

  const [activeMemberMenuId, setActiveMemberMenuId] = useState<string | null>(null);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [revokingLink, setRevokingLink] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const [confirmLeaveOpen, setConfirmLeaveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Spam or unwanted messages');
  const [reportDetails, setReportDetails] = useState('');
  const [reporting, setReporting] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2400);
  }, []);

  useEffect(() => {
    if (!open || !group) return;
    setEditName(group.name);
    setEditDesc(group.description || '');
    setEditingInfo(false);
    setActiveMemberMenuId(null);
    setError(null);
  }, [open, group?.id]);

  const myRole = group?.myRole || 'member';
  const isOwner = myRole === 'owner';
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const perms: GroupPermissions = group?.permissions || {
    whoCanSend: 'all',
    whoCanEditInfo: 'admins',
    whoCanAddMembers: 'admins',
    whoCanInvite: 'admins',
    whoCanSendMedia: 'all',
  };

  const canEditInfo = isAdmin || perms.whoCanEditInfo === 'all';
  const canAddMembers = isAdmin || perms.whoCanAddMembers === 'all';
  const canInvite = isAdmin || perms.whoCanInvite === 'all';

  const loadSharedMedia = useCallback(async () => {
    if (!group) return;
    setLoadingMedia(true);
    try {
      const res = await apiFetch<{ messages: ChatMessage[] }>(
        `/api/groups/${encodeURIComponent(group.id)}/messages?mediaOnly=1`
      );
      setSharedMedia(res.messages || []);
    } catch {
      // Keep previous
    } finally {
      setLoadingMedia(false);
    }
  }, [group?.id]);

  const loadPendingInvites = useCallback(async () => {
    if (!group || !canInvite) return;
    try {
      const res = await apiFetch<{ invitations: PendingGroupInviteRow[] }>(
        `/api/groups/${encodeURIComponent(group.id)}/invitations`
      );
      setPendingInvites(res.invitations || []);
    } catch {
      // Ignore if unauthorized
    }
  }, [group?.id, canInvite]);

  useEffect(() => {
    if (!open || !group) return;
    if (activeTab === 'media') {
      void loadSharedMedia();
    } else if (activeTab === 'settings' && canInvite) {
      void loadPendingInvites();
    }
  }, [open, group?.id, activeTab, canInvite, loadSharedMedia, loadPendingInvites]);

  const eligibleContacts = useMemo(() => {
    if (!group) return [];
    const memberIds = new Set(group.members.map((m) => m.id));
    const q = pickerQuery.trim().toLowerCase();
    return contacts.filter((c) => {
      if (memberIds.has(c.id) || c.id === selfUser.id) return false;
      if (!q) return true;
      return (
        (c.displayName || '').toLowerCase().includes(q) ||
        (c.phoneE164 || '').toLowerCase().includes(q)
      );
    });
  }, [group, contacts, selfUser.id, pickerQuery]);

  const filteredMedia = useMemo(() => {
    return sharedMedia.filter((m) => {
      if (mediaFilter === 'visual') return m.msgType === 'image' || m.msgType === 'video' || Boolean(m.imageUrl);
      if (mediaFilter === 'audio') return m.msgType === 'audio';
      if (mediaFilter === 'files') return m.msgType === 'file';
      return true;
    });
  }, [sharedMedia, mediaFilter]);

  if (!open || !group) return null;

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canEditInfo) return;
    setUploadingAvatar(true);
    setError(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(file, 640);
      const uploaded = await apiFetch<{ uploadId: string }>('/api/uploads/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, purpose: 'group_avatar' }),
      });
      const updated = await apiFetch<{ group: ChatGroup }>(
        `/api/groups/${encodeURIComponent(group.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ avatarId: uploaded.uploadId }),
        }
      );
      onGroupUpdated(updated.group);
      showToast('Group photo updated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update group photo.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = editName.trim();
    if (!trimmed) {
      setError('Group name cannot be empty.');
      return;
    }
    setSavingInfo(true);
    setError(null);
    try {
      const res = await apiFetch<{ group: ChatGroup }>(
        `/api/groups/${encodeURIComponent(group.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            name: trimmed,
            description: editDesc.trim(),
          }),
        }
      );
      onGroupUpdated(res.group);
      setEditingInfo(false);
      showToast('Group information saved');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update group info.');
    } finally {
      setSavingInfo(false);
    }
  };

  const handleUpdatePermission = async (patch: Partial<GroupPermissions>) => {
    if (!isAdmin) return;
    setError(null);
    try {
      const res = await apiFetch<{ group: ChatGroup }>(
        `/api/groups/${encodeURIComponent(group.id)}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ permissions: patch }),
        }
      );
      onGroupUpdated(res.group);
      showToast('Group permissions updated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update permissions.');
    }
  };

  const handleChangeNotifyMode = async (notifyMode: GroupNotifyMode) => {
    setError(null);
    try {
      const res = await apiFetch<{ group: ChatGroup }>(
        `/api/groups/${encodeURIComponent(group.id)}/preferences`,
        {
          method: 'PATCH',
          body: JSON.stringify({ notifyMode }),
        }
      );
      onGroupUpdated(res.group);
      showToast(
        notifyMode === 'mute'
          ? 'Group notifications muted'
          : notifyMode === 'mentions'
          ? 'Mentions-only alerts enabled'
          : 'All group notifications enabled'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save notification setting.');
    }
  };

  const handlePickerConfirm = async () => {
    if (!pickerMode || pickerIds.length === 0 || pickerBusy) return;
    setPickerBusy(true);
    setError(null);
    try {
      if (pickerMode === 'add') {
        const res = await apiFetch<{ group: ChatGroup; skippedPrivacyUserIds?: string[] }>(
          `/api/groups/${encodeURIComponent(group.id)}/members`,
          {
            method: 'POST',
            body: JSON.stringify({ userIds: pickerIds }),
          }
        );
        onGroupUpdated(res.group);
        const skippedCount = res.skippedPrivacyUserIds?.length || 0;
        const addedCount = Math.max(0, pickerIds.length - skippedCount);
        if (skippedCount > 0) {
          showToast(
            `Added ${addedCount}. ${skippedCount} skipped due to Group Privacy settings — send an invite instead.`
          );
        } else {
          showToast(`Added ${pickerIds.length} member${pickerIds.length === 1 ? '' : 's'}`);
        }
      } else {
        const res = await apiFetch<{ group: ChatGroup; sentCount: number }>(
          `/api/groups/${encodeURIComponent(group.id)}/invitations`,
          {
            method: 'POST',
            body: JSON.stringify({ userIds: pickerIds }),
          }
        );
        onGroupUpdated(res.group);
        showToast(`Sent ${res.sentCount} invitation${res.sentCount === 1 ? '' : 's'}`);
        void loadPendingInvites();
      }
      setPickerMode(null);
      setPickerIds([]);
      setPickerQuery('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setPickerBusy(false);
    }
  };

  const handleToggleAdmin = async (member: GroupMemberInfo) => {
    const nextRole = member.role === 'admin' ? 'member' : 'admin';
    setBusyActionId(member.id);
    setError(null);
    try {
      const res = await apiFetch<{ group: ChatGroup }>(
        `/api/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(member.id)}/role`,
        {
          method: 'PATCH',
          body: JSON.stringify({ role: nextRole }),
        }
      );
      onGroupUpdated(res.group);
      setActiveMemberMenuId(null);
      showToast(nextRole === 'admin' ? `${member.displayName} is now an admin` : 'Admin role removed');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update role.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRemoveMember = async (member: GroupMemberInfo) => {
    setBusyActionId(member.id);
    setError(null);
    try {
      const res = await apiFetch<{ group: ChatGroup | null }>(
        `/api/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(member.id)}`,
        { method: 'DELETE' }
      );
      if (res.group) {
        onGroupUpdated(res.group);
      }
      setActiveMemberMenuId(null);
      showToast(`Removed ${member.displayName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove member.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleLeaveGroup = async () => {
    setLeaving(true);
    setError(null);
    try {
      await apiFetch(
        `/api/groups/${encodeURIComponent(group.id)}/members/${encodeURIComponent(selfUser.id)}`,
        { method: 'DELETE' }
      );
      setConfirmLeaveOpen(false);
      onGroupLeftOrDeleted(group.id);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave group.');
    } finally {
      setLeaving(false);
    }
  };

  const handleRevokeInviteLink = async () => {
    if (!isAdmin || revokingLink) return;
    setRevokingLink(true);
    setError(null);
    try {
      const res = await apiFetch<{ group: ChatGroup }>(
        `/api/groups/${encodeURIComponent(group.id)}/invite-link/revoke`,
        { method: 'POST' }
      );
      onGroupUpdated(res.group);
      showToast('New invite link generated (old link revoked)');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke invite link.');
    } finally {
      setRevokingLink(false);
    }
  };

  const handleCopyInviteLink = async () => {
    if (!group.inviteToken) return;
    try {
      const shareUrl = `${window.location.origin}/?groupInvite=${encodeURIComponent(group.inviteToken)}`;
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      showToast(`Invite code: ${group.inviteToken}`);
    }
  };

  const handleCancelInvite = async (inviteId: string) => {
    try {
      await apiFetch(
        `/api/groups/${encodeURIComponent(group.id)}/invitations/${encodeURIComponent(inviteId)}`,
        { method: 'DELETE' }
      );
      setPendingInvites((prev) => prev.filter((i) => i.id !== inviteId));
      showToast('Invitation cancelled');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel invitation.');
    }
  };

  const handleUnpin = async (messageId: string) => {
    try {
      await apiFetch(
        `/api/groups/${encodeURIComponent(group.id)}/messages/${encodeURIComponent(messageId)}/pin`,
        {
          method: 'POST',
          body: JSON.stringify({ pinned: false }),
        }
      );
      showToast('Message unpinned');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unpin message.');
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setReporting(true);
    setError(null);
    try {
      await apiFetch(`/api/groups/${encodeURIComponent(group.id)}/report`, {
        method: 'POST',
        body: JSON.stringify({
          reason: reportReason,
          details: reportDetails.trim(),
        }),
      });
      setReportOpen(false);
      setReportDetails('');
      showToast('Group report submitted to safety review.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setReporting(false);
    }
  };

  const adminsCount = group.members.filter((m) => m.role === 'owner' || m.role === 'admin').length;
  const createdLabel = new Date(group.createdAt).toLocaleDateString([], {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-lg flex-col bg-slate-50 dark:bg-slate-950 border-s border-slate-200 dark:border-slate-800 shadow-2xl">
        {/* Top Bar */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 py-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back to group chat"
              className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
              Group Info
            </h2>
          </div>

          {canEditInfo && !editingInfo && (
            <button
              type="button"
              onClick={() => setEditingInfo(true)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-semibold text-[#0088FF] hover:bg-sky-50 dark:hover:bg-sky-950/50"
            >
              <Edit3 className="h-3.5 w-3.5" />
              <span>Edit</span>
            </button>
          )}
        </div>

        {/* Toast & Error */}
        {toast && (
          <div className="bg-emerald-600 px-4 py-2 text-xs font-semibold text-white text-center shrink-0">
            {toast}
          </div>
        )}
        {error && (
          <div className="bg-rose-50 dark:bg-rose-950/50 border-b border-rose-200 dark:border-rose-900 px-4 py-2 text-xs text-rose-700 dark:text-rose-300 shrink-0">
            {error}
          </div>
        )}

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Group Header Card */}
          <div className="bg-white dark:bg-slate-900 border-b border-slate-200/80 dark:border-slate-800 px-5 py-5">
            <div className="flex flex-col items-center text-center">
              <div className="relative">
                <div className="flex h-20 w-20 items-center justify-center rounded-3xl bg-sky-50 dark:bg-sky-950/60 border border-sky-100 dark:border-sky-900 overflow-hidden shadow-xs">
                  {uploadingAvatar ? (
                    <Loader2 className="h-6 w-6 animate-spin text-[#0088FF]" />
                  ) : group.avatarUrl ? (
                    <img
                      src={resolveApiUrl(group.avatarUrl)}
                      alt={group.name}
                      onClick={() => onPreviewPhoto?.(resolveApiUrl(group.avatarUrl!), group.name)}
                      className="h-full w-full object-cover cursor-pointer"
                    />
                  ) : (
                    <Users className="h-9 w-9 text-[#0088FF]" />
                  )}
                </div>
                {canEditInfo && (
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                    aria-label="Change group photo"
                    className="absolute -bottom-1 -end-1 flex h-8 w-8 items-center justify-center rounded-full bg-[#0088FF] text-white border-2 border-white dark:border-slate-900 shadow-sm hover:bg-[#0075DB]"
                  >
                    <Camera className="h-3.5 w-3.5" />
                  </button>
                )}
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={handleAvatarChange}
                  className="hidden"
                />
              </div>

              {editingInfo ? (
                <form onSubmit={handleSaveInfo} className="mt-4 w-full space-y-2.5 text-start">
                  <input
                    type="text"
                    maxLength={80}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    placeholder="Group name"
                    className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm font-semibold text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
                  />
                  <textarea
                    rows={2}
                    maxLength={300}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder="Add a group description..."
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2 text-xs text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none resize-none"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingInfo(false);
                        setEditName(group.name);
                        setEditDesc(group.description || '');
                      }}
                      className="min-h-[38px] rounded-xl px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingInfo || !editName.trim()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-4 text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                    >
                      {savingInfo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                      <span>Save</span>
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <h3 className="mt-3 text-lg font-bold text-slate-900 dark:text-white">
                    {group.name}
                  </h3>
                  {group.description ? (
                    <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {group.description}
                    </p>
                  ) : null}
                  <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {group.members.length} members · {adminsCount} {adminsCount === 1 ? 'admin' : 'admins'} · Created {createdLabel}
                  </p>
                </>
              )}

              {/* Quick Action Row */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                {canAddMembers && (
                  <button
                    type="button"
                    onClick={() => {
                      setPickerIds([]);
                      setPickerQuery('');
                      setPickerMode('add');
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-3.5 text-xs font-semibold text-white hover:bg-[#0075DB]"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Add Members</span>
                  </button>
                )}
                {canInvite && (
                  <button
                    type="button"
                    onClick={() => {
                      setPickerIds([]);
                      setPickerQuery('');
                      setPickerMode('invite');
                    }}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                  >
                    <Link2 className="h-3.5 w-3.5 text-[#0088FF]" />
                    <span>Invite</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void handleChangeNotifyMode(group.myMuted ? 'all' : 'mute')
                  }
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700"
                >
                  {group.myMuted ? (
                    <>
                      <Bell className="h-3.5 w-3.5 text-[#0088FF]" />
                      <span>Unmute</span>
                    </>
                  ) : (
                    <>
                      <BellOff className="h-3.5 w-3.5 text-slate-500" />
                      <span>Mute</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Segment Tabs */}
          <div className="sticky top-0 z-10 grid grid-cols-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            {(
              [
                ['members', `Members (${group.members.length})`],
                ['media', 'Shared Media'],
                ['settings', 'Settings'],
              ] as Array<[InfoTab, string]>
            ).map(([tabKey, label]) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveTab(tabKey)}
                className={`min-h-[44px] text-xs font-semibold border-b-2 transition-colors ${
                  activeTab === tabKey
                    ? 'border-[#0088FF] text-[#0088FF]'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* MEMBERS TAB */}
          {activeTab === 'members' && (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
              {group.members.map((member) => {
                const isSelf = member.id === selfUser.id;
                const canChangeRole =
                  !isSelf &&
                  member.role !== 'owner' &&
                  (isOwner || (isAdmin && member.role === 'member'));
                const canRemoveThis =
                  !isSelf &&
                  member.role !== 'owner' &&
                  (isOwner || (isAdmin && member.role === 'member'));
                const menuOpen = activeMemberMenuId === member.id;
                const joinedDate = member.joinedAt
                  ? new Date(member.joinedAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })
                  : '';

                return (
                  <div key={member.id} className="px-4 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          if (!isSelf) onViewMemberProfile(member);
                        }}
                        className="flex items-center gap-3 min-w-0 flex-1 text-start"
                      >
                        <Avatar
                          src={member.avatarUrl}
                          name={member.displayName || member.phoneE164 || 'Member'}
                          size="md"
                          online={member.showOnlineStatus !== false ? member.online : undefined}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                              {isSelf ? `${member.displayName || 'You'} (You)` : member.displayName || member.phoneE164}
                            </p>
                            {member.role === 'owner' && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400 shrink-0">
                                <Crown className="h-3 w-3" />
                                Owner
                              </span>
                            )}
                            {member.role === 'admin' && (
                              <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#0088FF] shrink-0">
                                <ShieldCheck className="h-3 w-3" />
                                Admin
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                            {member.phoneE164 ? `${member.phoneE164} · ` : ''}
                            {joinedDate ? `Joined ${joinedDate}` : 'Easy Call member'}
                          </p>
                        </div>
                      </button>

                      {!isSelf && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => onMessageMember(member)}
                            title="1:1 Message"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-[#0088FF]"
                          >
                            <MessageCircle className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setActiveMemberMenuId(menuOpen ? null : member.id)
                            }
                            aria-label="Member actions"
                            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>
                        </div>
                      )}
                    </div>

                    {menuOpen && !isSelf && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 p-2.5 border border-slate-200/80 dark:border-slate-700">
                        <button
                          type="button"
                          onClick={() => onViewMemberProfile(member)}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                        >
                          <Users className="h-3.5 w-3.5 text-[#0088FF]" />
                          <span>View Profile</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCallMember(member, 'audio')}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                        >
                          <Phone className="h-3.5 w-3.5 text-emerald-600" />
                          <span>Voice Call</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onCallMember(member, 'video')}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 px-2.5 text-xs font-medium text-slate-700 dark:text-slate-200"
                        >
                          <Video className="h-3.5 w-3.5 text-[#0088FF]" />
                          <span>Video Call</span>
                        </button>
                        {canChangeRole && (
                          <button
                            type="button"
                            disabled={busyActionId === member.id}
                            onClick={() => void handleToggleAdmin(member)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800 px-2.5 text-xs font-semibold text-[#0088FF] disabled:opacity-50"
                          >
                            <Shield className="h-3.5 w-3.5" />
                            <span>{member.role === 'admin' ? 'Remove Admin' : 'Make Admin'}</span>
                          </button>
                        )}
                        {canRemoveThis && (
                          <button
                            type="button"
                            disabled={busyActionId === member.id}
                            onClick={() => void handleRemoveMember(member)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-2.5 text-xs font-semibold text-rose-600 dark:text-rose-400 disabled:opacity-50"
                          >
                            <UserMinus className="h-3.5 w-3.5" />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* SHARED MEDIA & PINNED MESSAGES TAB */}
          {activeTab === 'media' && (
            <div className="p-4 space-y-4">
              {pinnedMessages.length > 0 && (
                <div className="rounded-2xl border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-amber-800 dark:text-amber-300">
                    <Pin className="h-3.5 w-3.5" />
                    <span>Pinned Messages ({pinnedMessages.length})</span>
                  </div>
                  <div className="space-y-2">
                    {pinnedMessages.map((pm) => (
                      <div
                        key={pm.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-200/60 dark:border-slate-800 px-3 py-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onJumpToMessage?.(pm.id);
                          }}
                          className="min-w-0 flex-1 text-start"
                        >
                          <p className="text-[11px] font-semibold text-[#0088FF]">
                            {pm.senderName || 'Member'}
                          </p>
                          <p className="text-xs text-slate-700 dark:text-slate-200 truncate">
                            {pm.body || pm.mediaName || (pm.msgType === 'audio' ? 'Voice message' : 'Media attachment')}
                          </p>
                        </button>
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => void handleUnpin(pm.id)}
                            className="text-[11px] font-semibold text-slate-500 hover:text-rose-600 px-2 py-1"
                          >
                            Unpin
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pb-1">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {(
                    [
                      ['all', 'All'],
                      ['visual', 'Photos & Video'],
                      ['audio', 'Voice'],
                      ['files', 'Documents'],
                    ] as Array<[MediaFilter, string]>
                  ).map(([fKey, label]) => (
                    <button
                      key={fKey}
                      type="button"
                      onClick={() => setMediaFilter(fKey)}
                      className={`min-h-[34px] shrink-0 rounded-xl px-3 text-xs font-semibold transition-colors ${
                        mediaFilter === fKey
                          ? 'bg-[#0088FF] text-white'
                          : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setFullMediaOpen(true)}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl bg-sky-50 dark:bg-sky-950/60 px-2.5 text-xs font-semibold text-[#0088FF] hover:bg-sky-100"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  <span>Manage All</span>
                </button>
              </div>

              {loadingMedia ? (
                <div className="py-10 flex items-center justify-center text-slate-400">
                  <Loader2 className="h-5 w-5 animate-spin" />
                </div>
              ) : filteredMedia.length === 0 ? (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  No shared media in this category yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredMedia.map((m) => {
                    const mediaSrc = m.mediaUrl || m.imageUrl;
                    const resolved = mediaSrc ? resolveApiUrl(mediaSrc) : null;
                    if ((m.msgType === 'image' || Boolean(m.imageUrl)) && resolved) {
                      return (
                        <div
                          key={m.id}
                          className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5"
                        >
                          <button
                            type="button"
                            onClick={() => onPreviewPhoto?.(resolved, m.senderName || group.name)}
                            className="flex items-center gap-3 min-w-0 flex-1 text-start"
                          >
                            <img
                              src={resolved}
                              alt="Shared media"
                              className="h-14 w-14 rounded-xl object-cover shrink-0 bg-slate-100 dark:bg-slate-800"
                            />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1">
                                <ImageIcon className="h-3.5 w-3.5 text-[#0088FF]" />
                                <span>{m.mediaName || 'Photo'}</span>
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {m.senderName} · {new Date(m.createdAt).toLocaleDateString()}
                              </p>
                            </div>
                          </button>
                        </div>
                      );
                    }

                    if (m.msgType === 'video' && resolved) {
                      return (
                        <div
                          key={m.id}
                          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {m.senderName} · Video
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {new Date(m.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <video src={resolved} controls playsInline className="w-full max-h-48 rounded-xl bg-black" />
                        </div>
                      );
                    }

                    if (m.msgType === 'audio' && resolved) {
                      return (
                        <div
                          key={m.id}
                          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
                              <Mic className="h-3.5 w-3.5 text-[#0088FF]" />
                              <span>{m.senderName} · Voice message</span>
                            </span>
                            <span className="text-[11px] text-slate-400">
                              {new Date(m.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <audio src={resolved} controls className="w-full h-9" />
                        </div>
                      );
                    }

                    return (
                      <div
                        key={m.id}
                        className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0088FF] shrink-0">
                            <FileText className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                              {m.mediaName || 'Document'}
                            </p>
                            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                              {m.senderName} · {new Date(m.createdAt).toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                        {resolved && (
                          <a
                            href={`${resolved}${resolved.includes('?') ? '&' : '?'}download=1&name=${encodeURIComponent(m.mediaName || 'file')}`}
                            download={m.mediaName || 'file'}
                            className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-[#0088FF] hover:text-white"
                          >
                            <Download className="h-4 w-4" />
                          </a>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* SETTINGS TAB (Notifications, Invites, Permissions, Report, Leave) */}
          {activeTab === 'settings' && (
            <div className="p-4 space-y-4">
              {/* Group Notification Mode */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                  Notification Preferences
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['all', 'All Alerts'],
                      ['mentions', '@Mentions'],
                      ['mute', 'Muted'],
                    ] as Array<[GroupNotifyMode, string]>
                  ).map(([mode, label]) => {
                    const selected = (group.myNotifyMode || (group.myMuted ? 'mute' : 'all')) === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => void handleChangeNotifyMode(mode)}
                        className={`min-h-[40px] rounded-xl border text-xs font-semibold transition-colors ${
                          selected
                            ? 'border-[#0088FF] bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]'
                            : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Invite Link & Pending Invites */}
              {canInvite && (
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                      Group Invite Link
                    </p>
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={revokingLink}
                        onClick={() => void handleRevokeInviteLink()}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${revokingLink ? 'animate-spin' : ''}`} />
                        <span>Revoke & Reset</span>
                      </button>
                    )}
                  </div>

                  {group.inviteToken ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800 px-3 py-2.5 border border-slate-200/80 dark:border-slate-700">
                      <code className="text-xs font-mono text-slate-700 dark:text-slate-200 truncate">
                        {group.inviteToken}
                      </code>
                      <button
                        type="button"
                        onClick={() => void handleCopyInviteLink()}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#0088FF] px-3 text-xs font-semibold text-white hover:bg-[#0075DB] shrink-0"
                      >
                        {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
                      </button>
                    </div>
                  ) : null}

                  {pendingInvites.length > 0 && (
                    <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                        Pending Invitations ({pendingInvites.length})
                      </p>
                      {pendingInvites.map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 px-3 py-2"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Avatar
                              src={inv.invitee.avatarUrl}
                              name={inv.invitee.displayName || 'User'}
                              size="sm"
                            />
                            <span className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                              {inv.invitee.displayName || inv.invitee.phoneE164}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleCancelInvite(inv.id)}
                            className="text-xs font-semibold text-rose-600 hover:underline shrink-0"
                          >
                            Cancel
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Group Permissions */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Group Permissions
                  </p>
                  {!isAdmin && (
                    <span className="text-[11px] text-slate-400">Managed by admins</span>
                  )}
                </div>

                {(
                  [
                    ['whoCanSend', 'Send Messages', 'all', 'admins', 'Everyone', 'Admins Only'],
                    ['whoCanSendMedia', 'Send Media & Files', 'all', 'admins', 'Everyone', 'Admins Only'],
                    ['whoCanEditInfo', 'Edit Group Info', 'all', 'admins', 'Everyone', 'Admins Only'],
                    ['whoCanAddMembers', 'Add Members Directly', 'all', 'admins', 'Everyone', 'Admins Only'],
                    ['whoCanInvite', 'Invite Members', 'all', 'admins', 'Everyone', 'Admins Only'],
                  ] as const
                ).map(([field, title, optA, optB, labelA, labelB]) => {
                  const val = perms[field];
                  return (
                    <div
                      key={field}
                      className="flex items-center justify-between gap-3 py-1 border-b last:border-b-0 border-slate-100 dark:border-slate-800"
                    >
                      <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                        {title}
                      </span>
                      <select
                        disabled={!isAdmin}
                        value={val}
                        onChange={(e) =>
                          void handleUpdatePermission({
                            [field]: e.target.value as 'all' | 'admins',
                          })
                        }
                        className="h-9 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 text-xs font-semibold text-slate-800 dark:text-slate-200 disabled:opacity-65"
                      >
                        <option value={optA}>{labelA}</option>
                        <option value={optB}>{labelB}</option>
                      </select>
                    </div>
                  );
                })}
              </div>

              {/* Safety & Leave */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden divide-y divide-slate-100 dark:divide-slate-800">
                <button
                  type="button"
                  onClick={() => setReportOpen((v) => !v)}
                  className="flex w-full min-h-[48px] items-center gap-3 px-4 text-start text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/50"
                >
                  <Flag className="h-4 w-4 text-amber-500" />
                  <span>Report Group</span>
                </button>

                {reportOpen && (
                  <form onSubmit={handleSubmitReport} className="p-4 bg-slate-50 dark:bg-slate-950/50 space-y-2.5">
                    <select
                      value={reportReason}
                      onChange={(e) => setReportReason(e.target.value)}
                      className="w-full h-10 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="Spam or unwanted messages">Spam or unwanted messages</option>
                      <option value="Harassment or abuse">Harassment or abuse</option>
                      <option value="Scam or impersonation">Scam or impersonation</option>
                      <option value="Inappropriate content">Inappropriate content</option>
                    </select>
                    <textarea
                      rows={2}
                      maxLength={500}
                      value={reportDetails}
                      onChange={(e) => setReportDetails(e.target.value)}
                      placeholder="Optional details..."
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-900 dark:text-white resize-none"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setReportOpen(false)}
                        className="px-3 py-1.5 text-xs font-semibold text-slate-500"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={reporting}
                        className="rounded-xl bg-amber-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                      >
                        {reporting ? 'Submitting...' : 'Submit Report'}
                      </button>
                    </div>
                  </form>
                )}

                <button
                  type="button"
                  onClick={() => setConfirmLeaveOpen(true)}
                  className="flex w-full min-h-[48px] items-center gap-3 px-4 text-start text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50/70 dark:hover:bg-rose-950/30"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Leave Group</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Add Members / Invite Contacts Modal */}
      {pickerMode && (
        <div
          className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/55 p-0 sm:p-4"
          onClick={() => setPickerMode(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[82vh] w-full max-w-md flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {pickerMode === 'add' ? 'Add Members' : 'Invite to Group'}
              </h3>
              <button
                type="button"
                onClick={() => setPickerMode(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-3 border-b border-slate-100 dark:border-slate-800">
              <input
                type="text"
                value={pickerQuery}
                onChange={(e) => setPickerQuery(e.target.value)}
                placeholder="Search contacts..."
                className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {eligibleContacts.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                  All matching contacts are already in this group.
                </p>
              ) : (
                eligibleContacts.map((person) => {
                  const checked = pickerIds.includes(person.id);
                  return (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() =>
                        setPickerIds((prev) =>
                          prev.includes(person.id)
                            ? prev.filter((id) => id !== person.id)
                            : [...prev, person.id]
                        )
                      }
                      className="flex w-full min-h-[54px] items-center justify-between gap-3 px-4 py-2 text-start hover:bg-slate-50 dark:hover:bg-slate-800/50"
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
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {person.phoneE164 || person.countryIso}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`flex h-5 w-5 items-center justify-center rounded-full border shrink-0 ${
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
            <div className="border-t border-slate-100 dark:border-slate-800 p-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPickerMode(null)}
                className="min-h-[42px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pickerIds.length === 0 || pickerBusy}
                onClick={() => void handlePickerConfirm()}
                className="min-h-[42px] rounded-xl bg-[#0088FF] px-5 text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
              >
                {pickerBusy
                  ? 'Working...'
                  : pickerMode === 'add'
                  ? `Add (${pickerIds.length})`
                  : `Send Invite (${pickerIds.length})`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Leave Group Confirmation Modal */}
      {confirmLeaveOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4"
          onClick={() => setConfirmLeaveOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Leave "{group.name}"?
            </h3>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {isOwner && group.members.length > 1
                ? 'Since you are the owner, ownership will automatically transfer to the longest-standing admin or member.'
                : 'You will stop receiving messages from this group until someone invites or adds you again.'}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmLeaveOpen(false)}
                className="min-h-[40px] rounded-xl px-4 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={leaving}
                onClick={() => void handleLeaveGroup()}
                className="min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {leaving ? 'Leaving...' : 'Leave Group'}
              </button>
            </div>
          </div>
        </div>
      )}
      <ChatMediaPanel
        open={fullMediaOpen}
        conversationType="group"
        conversationId={group.id}
        conversationTitle={group.name}
        onClose={() => setFullMediaOpen(false)}
        onJumpToMessage={(messageId) => {
          setFullMediaOpen(false);
          onJumpToMessage?.(messageId);
        }}
        onMediaDeleted={() => {
          void loadSharedMedia();
        }}
      />
    </div>
  );
};
