import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  CheckCheck,
  Clock,
  Crown,
  History,
  KeyRound,
  Lock,
  LogOut,
  MailPlus,
  RefreshCw,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import type {
  FamilyConsentSettings,
  FamilyGuardOverview,
  FamilyNotificationPrefs,
  FamilyRole,
  PublicUser,
  SelfUser,
} from '../types/app';
import { Avatar } from './Avatar';

interface FamilyGuardPanelProps {
  selfUser: SelfUser;
  overview: FamilyGuardOverview | null;
  friendsList: PublicUser[];
  onOverviewUpdated: (overview: FamilyGuardOverview) => void;
  onOpenSecuritySettings?: () => void;
}

type FamilyTab = 'overview' | 'invitations' | 'privacy' | 'alerts';

const DEFAULT_ACCEPT_CONSENT: FamilyConsentSettings = {
  shareDeviceCount: false,
  shareSecurityReview: false,
  shareNewDeviceAlerts: false,
  shareSuspiciousLoginAlerts: false,
  shareSecurityChanges: false,
  allowSecurityReminders: true,
  allowRecoveryGuidance: false,
  updatedAt: 0,
};

function formatDateTime(ts: number | null | undefined): string {
  if (!ts || ts <= 0) return 'Not recorded yet';
  return new Date(ts).toLocaleString();
}

function roleBadgeLabel(role: FamilyRole): string {
  if (role === 'owner') return 'Owner';
  if (role === 'guardian') return 'Guardian';
  return 'Member';
}

function roleBadgeClasses(role: FamilyRole): string {
  if (role === 'owner') {
    return 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border-amber-200 dark:border-amber-800';
  }
  if (role === 'guardian') {
    return 'bg-sky-100 text-sky-800 dark:bg-sky-950/60 dark:text-sky-300 border-sky-200 dark:border-sky-800';
  }
  return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-200 dark:border-slate-700';
}

export const FamilyGuardPanel: React.FC<FamilyGuardPanelProps> = ({
  selfUser,
  overview: propOverview,
  friendsList,
  onOverviewUpdated,
  onOpenSecuritySettings,
}) => {
  const [localOverview, setLocalOverview] = useState<FamilyGuardOverview | null>(propOverview);
  const [loading, setLoading] = useState(!propOverview);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FamilyTab>(() =>
    propOverview && !propOverview.hasFamily && propOverview.incomingInvitations.length > 0
      ? 'invitations'
      : 'overview'
  );

  // Create & rename family state
  const [createName, setCreateName] = useState('My Family');
  const [renameDraft, setRenameDraft] = useState('');

  // Invite form state
  const [inviteOpen, setInviteOpen] = useState(false);
  const [selectedFriendId, setSelectedFriendId] = useState('');
  const [manualIdentifier, setManualIdentifier] = useState('');
  const [proposedRole, setProposedRole] = useState<'member' | 'guardian'>('member');
  const [inviteMessage, setInviteMessage] = useState('');

  // Accept consent draft map per incoming invitation
  const [acceptDrafts, setAcceptDrafts] = useState<Record<string, FamilyConsentSettings>>({});
  const [expandedConsentInvId, setExpandedConsentInvId] = useState<string | null>(null);

  // Confirmation dialogs
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [confirmTransferId, setConfirmTransferId] = useState<string | null>(null);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [confirmUnlinkAll, setConfirmUnlinkAll] = useState(false);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [confirmReportInvId, setConfirmReportInvId] = useState<string | null>(null);

  const overview = localOverview;

  useEffect(() => {
    if (propOverview) {
      setLocalOverview(propOverview);
      setLoading(false);
    }
  }, [propOverview]);

  useEffect(() => {
    if (overview?.family?.name) {
      setRenameDraft(overview.family.name);
    }
  }, [overview?.family?.name]);

  const showToast = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((curr) => (curr === msg ? null : curr));
    }, 3200);
  };

  const applyOverview = (next: FamilyGuardOverview) => {
    setLocalOverview(next);
    onOverviewUpdated(next);
  };

  const fetchOverview = async () => {
    setLoading(true);
    try {
      const next = await apiFetch<FamilyGuardOverview>('/api/family/overview');
      applyOverview(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load Family Guard.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchOverview();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selfUser.id]);

  const linkedUserIds = useMemo(() => {
    const ids = new Set<string>([selfUser.id]);
    for (const m of overview?.members || []) ids.add(m.user.id);
    for (const p of overview?.pendingOutgoingInvitations || []) ids.add(p.invitee.id);
    return ids;
  }, [overview?.members, overview?.pendingOutgoingInvitations, selfUser.id]);

  const invitableFriends = useMemo(
    () => friendsList.filter((f) => !linkedUserIds.has(f.id)),
    [friendsList, linkedUserIds]
  );

  const managers = useMemo(
    () => (overview?.members || []).filter((m) => m.role === 'owner' || m.role === 'guardian'),
    [overview?.members]
  );

  const handleCreateFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyKey) return;
    setBusyKey('create');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>('/api/family/create', {
        method: 'POST',
        body: JSON.stringify({ name: createName.trim() || 'My Family' }),
      });
      applyOverview(res.overview);
      showToast('Family Guard created. You can now invite trusted family members.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create Family Guard.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRenameFamily = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyKey || !renameDraft.trim()) return;
    setBusyKey('rename');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>('/api/family/name', {
        method: 'PATCH',
        body: JSON.stringify({ name: renameDraft.trim() }),
      });
      applyOverview(res.overview);
      showToast('Family name updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to rename family.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyKey) return;
    if (!selectedFriendId && !manualIdentifier.trim()) {
      setError('Select an Easy Call contact or enter an Easy ID / phone number.');
      return;
    }
    setBusyKey('invite');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        '/api/family/invitations',
        {
          method: 'POST',
          body: JSON.stringify({
            targetUserId: selectedFriendId || undefined,
            targetIdentifier: !selectedFriendId ? manualIdentifier.trim() : undefined,
            proposedRole,
            message: inviteMessage.trim(),
          }),
        }
      );
      applyOverview(res.overview);
      setInviteOpen(false);
      setSelectedFriendId('');
      setManualIdentifier('');
      setInviteMessage('');
      setActiveTab('invitations');
      showToast('Invitation sent. Linking starts only if they accept.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send invitation.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRespondInvitation = async (
    invId: string,
    action: 'accept' | 'reject' | 'report'
  ) => {
    if (busyKey) return;
    setBusyKey(`resp:${invId}`);
    setError(null);
    try {
      const consent =
        action === 'accept' ? acceptDrafts[invId] || DEFAULT_ACCEPT_CONSENT : undefined;
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        `/api/family/invitations/${encodeURIComponent(invId)}/respond`,
        {
          method: 'POST',
          body: JSON.stringify({
            action,
            alsoBlock: action === 'report',
            consent,
          }),
        }
      );
      applyOverview(res.overview);
      setConfirmReportInvId(null);
      if (action === 'accept') {
        setActiveTab('overview');
        showToast('Joined Family Guard with your selected sharing permissions.');
      } else if (action === 'reject') {
        showToast('Invitation declined.');
      } else {
        showToast('Invitation reported and sender blocked.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not respond to invitation.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelInvitation = async (invId: string) => {
    if (busyKey) return;
    setBusyKey(`cancel:${invId}`);
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        `/api/family/invitations/${encodeURIComponent(invId)}`,
        { method: 'DELETE' }
      );
      applyOverview(res.overview);
      showToast('Pending invitation cancelled.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not cancel invitation.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateConsent = async (
    patch: Partial<FamilyConsentSettings> & { revokeAll?: boolean }
  ) => {
    if (busyKey) return;
    setBusyKey('consent');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        '/api/family/consent',
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      applyOverview(res.overview);
      setConfirmRevokeAll(false);
      showToast(
        patch.revokeAll
          ? 'All Family Guard sharing permissions revoked.'
          : 'Sharing permissions updated.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update permissions.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleChangeRole = async (memberId: string, role: 'guardian' | 'member') => {
    if (busyKey) return;
    setBusyKey(`role:${memberId}`);
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        `/api/family/members/${encodeURIComponent(memberId)}/role`,
        {
          method: 'PATCH',
          body: JSON.stringify({ role }),
        }
      );
      applyOverview(res.overview);
      showToast(`Role updated to ${role === 'guardian' ? 'Guardian' : 'Family Member'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to change role.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTransferOwnership = async (targetUserId: string) => {
    if (busyKey) return;
    setBusyKey(`transfer:${targetUserId}`);
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        '/api/family/ownership/transfer',
        {
          method: 'POST',
          body: JSON.stringify({ targetUserId }),
        }
      );
      applyOverview(res.overview);
      setConfirmTransferId(null);
      showToast('Family Ownership transferred.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to transfer ownership.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveMember = async (memberId: string) => {
    if (busyKey) return;
    setBusyKey(`remove:${memberId}`);
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        `/api/family/members/${encodeURIComponent(memberId)}`,
        { method: 'DELETE' }
      );
      applyOverview(res.overview);
      setConfirmRemoveId(null);
      showToast('Family member unlinked. Sharing stopped immediately.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlink member.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleLeaveFamily = async () => {
    if (busyKey) return;
    setBusyKey('leave');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>('/api/family/leave', {
        method: 'POST',
      });
      applyOverview(res.overview);
      setConfirmLeave(false);
      showToast('You left Family Guard. All sharing stopped immediately.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to leave Family Guard.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUnlinkWholeFamily = async () => {
    if (busyKey) return;
    setBusyKey('unlinkAll');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>('/api/family', {
        method: 'DELETE',
      });
      applyOverview(res.overview);
      setConfirmUnlinkAll(false);
      showToast('Family Guard dissolved and all members unlinked.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlink family.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSendReminder = async (
    targetUserId: string,
    kind: 'security_reminder' | 'recovery_guidance'
  ) => {
    if (busyKey) return;
    setBusyKey(`rem:${kind}:${targetUserId}`);
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        '/api/family/reminders',
        {
          method: 'POST',
          body: JSON.stringify({ targetUserId, kind }),
        }
      );
      applyOverview(res.overview);
      showToast(
        kind === 'recovery_guidance'
          ? 'Optional recovery setup guidance sent.'
          : 'Security checkup reminder sent.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send reminder.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkSecurityCheckup = async () => {
    if (busyKey) return;
    setBusyKey('checkup');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        '/api/family/security-review',
        { method: 'POST' }
      );
      applyOverview(res.overview);
      showToast('Security checkup recorded.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record security checkup.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleUpdateNotifPrefs = async (patch: Partial<FamilyNotificationPrefs>) => {
    if (busyKey) return;
    setBusyKey('notifPrefs');
    setError(null);
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        '/api/family/notification-prefs',
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      applyOverview(res.overview);
      showToast('Family notification preferences updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update preferences.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleMarkAlertsRead = async (alertId?: string) => {
    if (busyKey) return;
    setBusyKey(alertId ? `read:${alertId}` : 'readAll');
    try {
      const res = await apiFetch<{ ok: true; overview: FamilyGuardOverview }>(
        '/api/family/alerts/read',
        {
          method: 'POST',
          body: JSON.stringify({ alertId }),
        }
      );
      applyOverview(res.overview);
    } catch {
      // Ignore transient error
    } finally {
      setBusyKey(null);
    }
  };

  if (loading && !overview) {
    return (
      <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
        Loading Family Guard...
      </div>
    );
  }

  if (!overview) {
    return (
      <div className="p-4 space-y-3">
        <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 p-4 text-sm text-rose-700 dark:text-rose-300">
          {error || 'Unable to load Family Guard right now.'}
        </div>
        <button
          type="button"
          onClick={() => void fetchOverview()}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0088FF] px-4 text-xs font-semibold text-white"
        >
          <RefreshCw className="h-4 w-4" />
          Retry
        </button>
      </div>
    );
  }

  const incomingCount = overview.incomingInvitations.length;
  const outgoingCount = overview.pendingOutgoingInvitations.length;
  const inviteBadgeCount = incomingCount + outgoingCount;
  const isOwner = overview.myRole === 'owner';
  const isManager = overview.myRole === 'owner' || overview.myRole === 'guardian';

  return (
    <div className="p-4 space-y-4">
      {error && (
        <div className="flex items-start gap-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
          <Check className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Status Hero Banner */}
      <div className="rounded-2xl border border-teal-200 dark:border-teal-900 bg-gradient-to-br from-teal-50 via-sky-50/70 to-white dark:from-slate-800 dark:via-slate-800/70 dark:to-slate-900 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-600 text-white shadow-xs">
              <ShieldCheck className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
                  {overview.hasFamily && overview.family
                    ? overview.family.name
                    : 'Family Guard Safety'}
                </h3>
                {overview.hasFamily && overview.myRole ? (
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-bold ${roleBadgeClasses(
                      overview.myRole
                    )}`}
                  >
                    {overview.myRole === 'owner' && <Crown className="h-3 w-3" />}
                    {roleBadgeLabel(overview.myRole)}
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-slate-200/80 dark:bg-slate-700 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                    Not Linked
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                {overview.hasFamily && overview.family
                  ? `${overview.family.memberCount} linked member${
                      overview.family.memberCount === 1 ? '' : 's'
                    } · Consent-first security alerts`
                  : 'Connect trusted family accounts transparently with explicit permission.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void fetchOverview()}
            aria-label="Refresh Family Guard"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {/* Transparent Privacy Guarantee */}
        <div className="flex items-start gap-2 rounded-xl bg-white/80 dark:bg-slate-900/60 border border-slate-200/70 dark:border-slate-700/70 px-3 py-2">
          <Lock className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400 shrink-0 mt-0.5" />
          <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
            Transparent by design: Family Guard never reads private messages, calls, photos, hidden chats, passwords, PINs, or location. Only status items you explicitly enable are shared.
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-4 gap-1.5 rounded-2xl bg-slate-100 dark:bg-slate-800 p-1">
        {(
          [
            ['overview', 'Overview', 0],
            ['invitations', 'Invites', inviteBadgeCount],
            ['privacy', 'Privacy', 0],
            ['alerts', 'Alerts', overview.unreadAlertsCount],
          ] as Array<[FamilyTab, string, number]>
        ).map(([tabKey, label, badge]) => {
          const active = activeTab === tabKey;
          return (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              className={`relative flex min-h-[38px] items-center justify-center gap-1 rounded-xl px-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-white dark:bg-slate-900 text-[#0088FF] shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <span>{label}</span>
              {badge > 0 && (
                <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white tabular-nums">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* ================================================================= */}
      {/* TAB 1: OVERVIEW & LINKED FAMILY MEMBERS                           */}
      {/* ================================================================= */}
      {activeTab === 'overview' && (
        <div className="space-y-4">
          {!overview.hasFamily ? (
            <>
              {incomingCount > 0 && (
                <div className="rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-amber-900 dark:text-amber-200">
                      You have {incomingCount} pending family invitation{incomingCount === 1 ? '' : 's'}
                    </p>
                    <p className="text-xs text-amber-800 dark:text-amber-300">
                      Review who invited you and choose what safety info to share before accepting.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('invitations')}
                    className="min-h-[40px] rounded-xl bg-amber-600 px-4 text-xs font-semibold text-white hover:bg-amber-700"
                  >
                    Review Invitation{incomingCount === 1 ? '' : 's'}
                  </button>
                </div>
              )}

              <form
                onSubmit={handleCreateFamily}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
              >
                <div className="flex items-center gap-2.5">
                  <Users className="h-5 w-5 text-[#0088FF]" />
                  <div>
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                      Create a Family Guard Group
                    </h4>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Start a trusted family circle as Owner, then invite relatives with their consent.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Family name
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder="e.g., Rahman Family"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={busyKey === 'create'}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#0088FF] px-4 text-sm font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                >
                  <Shield className="h-4 w-4" />
                  <span>{busyKey === 'create' ? 'Creating...' : 'Create Family Guard'}</span>
                </button>
              </form>
            </>
          ) : (
            <>
              {/* Quick Actions Bar */}
              <div className="flex flex-wrap items-center gap-2">
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => setInviteOpen((v) => !v)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-3.5 text-xs font-semibold text-white hover:bg-[#0075DB]"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>Invite Member</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyKey === 'checkup'}
                  onClick={() => void handleMarkSecurityCheckup()}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                  <span>{busyKey === 'checkup' ? 'Recording...' : 'Record Security Checkup'}</span>
                </button>
                {onOpenSecuritySettings && (
                  <button
                    type="button"
                    onClick={onOpenSecuritySettings}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <KeyRound className="h-4 w-4 text-[#0088FF]" />
                    <span>My Device Security</span>
                  </button>
                )}
              </div>

              {/* Inline Invite Form (Owner only) */}
              {isOwner && inviteOpen && (
                <form
                  onSubmit={handleSendInvite}
                  className="rounded-2xl border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-slate-800/70 p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      Invite Registered Easy Call User
                    </p>
                    <button
                      type="button"
                      onClick={() => setInviteOpen(false)}
                      className="rounded-full p-1 text-slate-500 hover:bg-slate-200/60"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  {invitableFriends.length > 0 && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Choose from Easy Call Contacts
                      </label>
                      <select
                        value={selectedFriendId}
                        onChange={(e) => setSelectedFriendId(e.target.value)}
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-white"
                      >
                        <option value="">-- Or enter Easy ID / phone below --</option>
                        {invitableFriends.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.displayName} ({f.qrToken || f.phoneE164 || 'Easy Call'})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {!selectedFriendId && (
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Easy ID or Registered Phone Number
                      </label>
                      <input
                        type="text"
                        value={manualIdentifier}
                        onChange={(e) => setManualIdentifier(e.target.value)}
                        placeholder="e.g., EC-ABCD12 or +8801..."
                        className="w-full min-h-[42px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-white"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setProposedRole('member')}
                      className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold ${
                        proposedRole === 'member'
                          ? 'border-[#0088FF] bg-white dark:bg-slate-900 text-[#0088FF]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Invite as Member
                    </button>
                    <button
                      type="button"
                      onClick={() => setProposedRole('guardian')}
                      className={`min-h-[40px] rounded-xl border px-3 text-xs font-semibold ${
                        proposedRole === 'guardian'
                          ? 'border-[#0088FF] bg-white dark:bg-slate-900 text-[#0088FF]'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Invite as Guardian
                    </button>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Optional note
                    </label>
                    <input
                      type="text"
                      maxLength={200}
                      value={inviteMessage}
                      onChange={(e) => setInviteMessage(e.target.value)}
                      placeholder="Join our Family Guard for security checkups & login alerts"
                      className="w-full min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs text-slate-900 dark:text-white"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busyKey === 'invite'}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[#0088FF] px-4 text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{busyKey === 'invite' ? 'Sending...' : 'Send Family Invitation'}</span>
                  </button>
                </form>
              )}

              {/* Linked Family Members List */}
              <div className="space-y-3">
                <div className="flex items-center justify-between px-1">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Linked Family Members ({overview.members.length})
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {managers.length} Guardian/Owner
                  </p>
                </div>

                {overview.members.map((m) => {
                  const s = m.sharedSecurity;
                  const canViewShared = m.isSelf || isManager;
                  return (
                    <div
                      key={m.user.id}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar src={m.user.avatarUrl} name={m.user.displayName} size="md" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                                {m.user.displayName}
                                {m.isSelf ? ' (You)' : ''}
                              </p>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${roleBadgeClasses(
                                  m.role
                                )}`}
                              >
                                {m.role === 'owner' && <Crown className="h-2.5 w-2.5" />}
                                {roleBadgeLabel(m.role)}
                              </span>
                            </div>
                            <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                              EASY ID: {m.user.qrToken || m.user.id.slice(0, 8)}
                            </p>
                          </div>
                        </div>

                        {m.isSelf && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('privacy')}
                            className="shrink-0 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-semibold text-[#0088FF] hover:bg-slate-50 dark:hover:bg-slate-800"
                          >
                            My Permissions
                          </button>
                        )}
                      </div>

                      {/* Consented Device & Security Status */}
                      {canViewShared && (
                        <div className="rounded-xl bg-slate-50 dark:bg-slate-800/60 p-3 space-y-1.5 text-xs">
                          {s.activeDeviceCount === null &&
                          s.lastSecurityReviewAt === null &&
                          s.suspiciousWarningActive === null ? (
                            <p className="text-slate-500 dark:text-slate-400">
                              Private: {m.isSelf ? 'You have' : 'This member has'} not shared device or security review indicators.
                            </p>
                          ) : (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              {s.activeDeviceCount !== null && (
                                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                                  <Smartphone className="h-3.5 w-3.5 text-[#0088FF] shrink-0" />
                                  <span>
                                    Active devices: <strong className="tabular-nums">{s.activeDeviceCount}</strong>
                                  </span>
                                </div>
                              )}
                              {s.lastSecurityReviewAt !== null && (
                                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                                  <Clock className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                                  <span className="truncate">
                                    Checkup: {formatDateTime(s.lastSecurityReviewAt)}
                                  </span>
                                </div>
                              )}
                              {s.passcodeEnabled !== null && (
                                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                                  <Lock className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                  <span>Passcode Lock: {s.passcodeEnabled ? 'On' : 'Off'}</span>
                                </div>
                              )}
                              {s.hasRecoveryPin !== null && (
                                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200">
                                  <KeyRound className="h-3.5 w-3.5 text-indigo-500 shrink-0" />
                                  <span>Recovery PIN: {s.hasRecoveryPin ? 'Set' : 'Not set'}</span>
                                </div>
                              )}
                              {s.suspiciousWarningActive !== null && (
                                <div className="flex items-center gap-2 text-slate-700 dark:text-slate-200 sm:col-span-2">
                                  <ShieldAlert
                                    className={`h-3.5 w-3.5 shrink-0 ${
                                      s.suspiciousWarningActive ? 'text-rose-500' : 'text-emerald-500'
                                    }`}
                                  />
                                  <span>
                                    Recent suspicious login:{' '}
                                    {s.suspiciousWarningActive ? 'Flagged in last 7 days' : 'None detected'}
                                  </span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Manager / Owner Controls (Strictly Respects Member Consent) */}
                      {!m.isSelf && isManager && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {m.consentPermissions.allowSecurityReminders && (
                            <button
                              type="button"
                              disabled={busyKey === `rem:security_reminder:${m.user.id}`}
                              onClick={() => void handleSendReminder(m.user.id, 'security_reminder')}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                            >
                              <Bell className="h-3 w-3 text-[#0088FF]" />
                              <span>Send Checkup Reminder</span>
                            </button>
                          )}
                          {m.consentPermissions.allowRecoveryGuidance && (
                            <button
                              type="button"
                              disabled={busyKey === `rem:recovery_guidance:${m.user.id}`}
                              onClick={() => void handleSendReminder(m.user.id, 'recovery_guidance')}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                            >
                              <KeyRound className="h-3 w-3 text-teal-600" />
                              <span>Send Recovery Guidance</span>
                            </button>
                          )}

                          {isOwner && (
                            <>
                              <button
                                type="button"
                                disabled={busyKey === `role:${m.user.id}`}
                                onClick={() =>
                                  void handleChangeRole(
                                    m.user.id,
                                    m.role === 'guardian' ? 'member' : 'guardian'
                                  )
                                }
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 text-[11px] font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50"
                              >
                                {m.role === 'guardian' ? 'Set as Member' : 'Promote to Guardian'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmTransferId(m.user.id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 px-2.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100"
                              >
                                <Crown className="h-3 w-3" />
                                <span>Make Owner</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(m.user.id)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-rose-50 dark:bg-rose-950/50 px-2.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                              >
                                <UserMinus className="h-3 w-3" />
                                <span>Unlink</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}

                      {/* Confirm Ownership Transfer */}
                      {confirmTransferId === m.user.id && (
                        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2">
                          <p className="text-xs text-amber-900 dark:text-amber-200">
                            Transfer Family Owner role to <strong>{m.user.displayName}</strong>? You will become a Guardian.
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmTransferId(null)}
                              className="flex-1 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `transfer:${m.user.id}`}
                              onClick={() => void handleTransferOwnership(m.user.id)}
                              className="flex-1 min-h-[36px] rounded-lg bg-amber-600 text-xs font-semibold text-white"
                            >
                              Confirm Transfer
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Confirm Member Unlink */}
                      {confirmRemoveId === m.user.id && (
                        <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-2">
                          <p className="text-xs text-rose-900 dark:text-rose-200">
                            Unlink <strong>{m.user.displayName}</strong> from Family Guard? Sharing stops immediately.
                          </p>
                          <div className="flex gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveId(null)}
                              className="flex-1 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={busyKey === `remove:${m.user.id}`}
                              onClick={() => void handleRemoveMember(m.user.id)}
                              className="flex-1 min-h-[36px] rounded-lg bg-rose-600 text-xs font-semibold text-white"
                            >
                              Confirm Unlink
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Manage Family & Unlink / Leave Section */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Manage Family
                </p>

                {isOwner && (
                  <form onSubmit={handleRenameFamily} className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={60}
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      placeholder="Family name"
                      className="flex-1 min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={busyKey === 'rename'}
                      className="min-h-[40px] rounded-xl bg-slate-900 dark:bg-slate-700 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      Save Name
                    </button>
                  </form>
                )}

                {!isOwner ? (
                  !confirmLeave ? (
                    <button
                      type="button"
                      onClick={() => setConfirmLeave(true)}
                      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/70"
                    >
                      <LogOut className="h-4 w-4" />
                      <span>Leave Family Guard</span>
                    </button>
                  ) : (
                    <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-2">
                      <p className="text-xs text-rose-800 dark:text-rose-200">
                        Leave this Family Guard? All safety sharing and alerts for this family stop immediately.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmLeave(false)}
                          className="flex-1 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === 'leave'}
                          onClick={() => void handleLeaveFamily()}
                          className="flex-1 min-h-[38px] rounded-lg bg-rose-600 text-xs font-semibold text-white"
                        >
                          Confirm Leave
                        </button>
                      </div>
                    </div>
                  )
                ) : !confirmUnlinkAll ? (
                  <button
                    type="button"
                    onClick={() => setConfirmUnlinkAll(true)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100/70"
                  >
                    <Trash2 className="h-4 w-4" />
                    <span>Unlink Family &amp; Dissolve Group</span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-2">
                    <p className="text-xs text-rose-800 dark:text-rose-200">
                      Dissolve this Family Guard group and unlink all members? Every member will be notified and all sharing stops immediately.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmUnlinkAll(false)}
                        className="flex-1 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === 'unlinkAll'}
                        onClick={() => void handleUnlinkWholeFamily()}
                        className="flex-1 min-h-[38px] rounded-lg bg-rose-600 text-xs font-semibold text-white"
                      >
                        Confirm Unlink All
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: INVITATIONS (INCOMING & OUTGOING + EXPLICIT CONSENT)       */}
      {/* ================================================================= */}
      {activeTab === 'invitations' && (
        <div className="space-y-4">
          {/* Incoming invitations */}
          <div className="space-y-2.5">
            <p className="px-1 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Incoming Invitations ({incomingCount})
            </p>
            {incomingCount === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No pending family invitations for your account.
              </div>
            ) : (
              overview.incomingInvitations.map((inv) => {
                const draft = acceptDrafts[inv.id] || DEFAULT_ACCEPT_CONSENT;
                const setDraft = (patch: Partial<FamilyConsentSettings>) =>
                  setAcceptDrafts((prev) => ({
                    ...prev,
                    [inv.id]: { ...(prev[inv.id] || DEFAULT_ACCEPT_CONSENT), ...patch },
                  }));
                const showOptions = expandedConsentInvId === inv.id;

                return (
                  <div
                    key={inv.id}
                    className="rounded-2xl border border-sky-200 dark:border-sky-900 bg-white dark:bg-slate-900 p-4 space-y-3 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <Avatar src={inv.inviter.avatarUrl} name={inv.inviter.displayName} size="md" />
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                            {inv.familyName}
                          </p>
                          <p className="text-xs text-slate-600 dark:text-slate-300">
                            Invited by <strong>{inv.inviter.displayName}</strong> as{' '}
                            <span className="font-semibold text-[#0088FF]">
                              {inv.proposedRole === 'guardian' ? 'Guardian' : 'Family Member'}
                            </span>
                          </p>
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            Expires {new Date(inv.expiresAt).toLocaleDateString()}
                          </p>
                        </div>
                      </div>
                    </div>

                    {inv.message && (
                      <p className="rounded-xl bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs italic text-slate-600 dark:text-slate-300">
                        &ldquo;{inv.message}&rdquo;
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        setExpandedConsentInvId(showOptions ? null : inv.id)
                      }
                      className="text-xs font-semibold text-[#0088FF] hover:underline"
                    >
                      {showOptions
                        ? 'Hide sharing permissions'
                        : 'Choose what safety info to share (all optional)'}
                    </button>

                    {showOptions && (
                      <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3 space-y-2 text-xs">
                        {(
                          [
                            ['shareDeviceCount', 'Share active logged-in device count'],
                            ['shareSecurityReview', 'Share security checkup & lock status'],
                            ['shareNewDeviceAlerts', 'Alert Owner/Guardians on new device sign-in'],
                            ['shareSuspiciousLoginAlerts', 'Alert on suspicious sign-in detection'],
                            ['shareSecurityChanges', 'Alert on Passcode/Recovery setting changes'],
                            ['allowSecurityReminders', 'Allow security checkup reminders'],
                            ['allowRecoveryGuidance', 'Allow optional recovery setup guidance'],
                          ] as Array<[keyof FamilyConsentSettings, string]>
                        ).map(([key, label]) => (
                          <label key={key} className="flex items-center justify-between gap-2 cursor-pointer">
                            <span className="text-slate-700 dark:text-slate-200">{label}</span>
                            <input
                              type="checkbox"
                              checked={Boolean(draft[key])}
                              onChange={(e) => setDraft({ [key]: e.target.checked })}
                              className="h-4 w-4 accent-[#0088FF]"
                            />
                          </label>
                        ))}
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busyKey === `resp:${inv.id}` || overview.hasFamily}
                        onClick={() => void handleRespondInvitation(inv.id, 'accept')}
                        className="flex-1 min-h-[40px] rounded-xl bg-[#0088FF] px-3 text-xs font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
                      >
                        {overview.hasFamily ? 'Leave current family to join' : 'Accept & Join'}
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `resp:${inv.id}`}
                        onClick={() => void handleRespondInvitation(inv.id, 'reject')}
                        className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Decline
                      </button>
                      <button
                        type="button"
                        disabled={busyKey === `resp:${inv.id}`}
                        onClick={() => setConfirmReportInvId(inv.id)}
                        className="min-h-[40px] rounded-xl border border-rose-200 dark:border-rose-900 px-3 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                      >
                        Report &amp; Block
                      </button>
                    </div>

                    {confirmReportInvId === inv.id && (
                      <div className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 p-3 space-y-2">
                        <p className="text-xs text-rose-900 dark:text-rose-200">
                          Report this unwanted invitation and block {inv.inviter.displayName} from contacting or inviting you again?
                        </p>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmReportInvId(null)}
                            className="flex-1 min-h-[36px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `resp:${inv.id}`}
                            onClick={() => void handleRespondInvitation(inv.id, 'report')}
                            className="flex-1 min-h-[36px] rounded-lg bg-rose-600 text-xs font-semibold text-white"
                          >
                            Confirm Report &amp; Block
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Pending outgoing invitations (visible to Owner & Guardians) */}
          {overview.hasFamily && isManager && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Pending Sent Invitations ({outgoingCount})
                </p>
                {isOwner && (
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('overview');
                      setInviteOpen(true);
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0088FF]"
                  >
                    <MailPlus className="h-3.5 w-3.5" />
                    Send New
                  </button>
                )}
              </div>

              {outgoingCount === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No pending outgoing invitations.
                </div>
              ) : (
                overview.pendingOutgoingInvitations.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3.5"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={inv.invitee.avatarUrl} name={inv.invitee.displayName} size="sm" />
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {inv.invitee.displayName}
                        </p>
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Role: {inv.proposedRole === 'guardian' ? 'Guardian' : 'Member'} · Expires{' '}
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                    {isOwner && (
                      <button
                        type="button"
                        disabled={busyKey === `cancel:${inv.id}`}
                        onClick={() => void handleCancelInvitation(inv.id)}
                        className="shrink-0 min-h-[36px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 3: PRIVACY & CONSENT PERMISSIONS                              */}
      {/* ================================================================= */}
      {activeTab === 'privacy' && (
        <div className="space-y-4">
          {!overview.hasFamily || !overview.myConsent ? (
            <div className="rounded-2xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-10 text-center text-xs text-slate-500 dark:text-slate-400">
              Join or create a Family Guard group to manage your family sharing permissions.
            </div>
          ) : (
            <>
              {/* Transparency: Who oversees my Family Guard */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Who Can See What I Share
                </p>
                <div className="flex flex-wrap gap-2">
                  {managers.map((mgr) => (
                    <div
                      key={mgr.user.id}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2.5 py-1.5"
                    >
                      <Avatar src={mgr.user.avatarUrl} name={mgr.user.displayName} size="xs" />
                      <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                        {mgr.user.displayName}
                        {mgr.isSelf ? ' (You)' : ''} · {roleBadgeLabel(mgr.role)}
                      </span>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Guardians cannot change your account settings, read messages, listen to calls, or override these switches.
                </p>
              </div>

              {/* Granular Consent Controls */}
              <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                {(
                  [
                    [
                      'shareDeviceCount',
                      'Share active logged-in device count',
                      'Lets Family Owner & Guardians see how many devices are signed in',
                    ],
                    [
                      'shareSecurityReview',
                      'Share security checkup & protection status',
                      'Shares checkup timestamp and whether App Passcode / Recovery PIN is configured (never the PIN)',
                    ],
                    [
                      'shareNewDeviceAlerts',
                      'New device sign-in alerts',
                      'Notify Owner & Guardians when your account signs in from a new device',
                    ],
                    [
                      'shareSuspiciousLoginAlerts',
                      'Suspicious login alerts',
                      'Notify Owner & Guardians if Easy Call flags an unusual sign-in',
                    ],
                    [
                      'shareSecurityChanges',
                      'Important security change alerts',
                      'Notify Owner & Guardians if Passcode Lock, Biometric, or Recovery PIN settings change',
                    ],
                    [
                      'allowSecurityReminders',
                      'Allow security checkup reminders',
                      'Let Owner & Guardians send helpful security checkup reminders',
                    ],
                    [
                      'allowRecoveryGuidance',
                      'Allow optional recovery guidance',
                      'Let Owner & Guardians share optional guidance on setting up a Recovery PIN',
                    ],
                  ] as Array<[keyof Omit<FamilyConsentSettings, 'updatedAt'>, string, string]>
                ).map(([key, title, desc]) => (
                  <label
                    key={key}
                    className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5"
                  >
                    <div>
                      <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                        {title}
                      </span>
                      <span className="block text-xs text-slate-500 dark:text-slate-400">{desc}</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(overview.myConsent?.[key])}
                      disabled={busyKey === 'consent'}
                      onChange={(e) => void handleUpdateConsent({ [key]: e.target.checked })}
                      className="h-5 w-5 shrink-0 accent-[#0088FF]"
                    />
                  </label>
                ))}
              </div>

              {/* One-tap Revoke All Permissions */}
              {!confirmRevokeAll ? (
                <button
                  type="button"
                  onClick={() => setConfirmRevokeAll(true)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-100/70"
                >
                  <ShieldAlert className="h-4 w-4" />
                  <span>Revoke All Sharing Permissions</span>
                </button>
              ) : (
                <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 p-3 space-y-2">
                  <p className="text-xs text-amber-900 dark:text-amber-200">
                    Turn off every sharing permission while staying linked in the family group?
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeAll(false)}
                      className="flex-1 min-h-[38px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === 'consent'}
                      onClick={() => void handleUpdateConsent({ revokeAll: true })}
                      className="flex-1 min-h-[38px] rounded-lg bg-amber-600 text-xs font-semibold text-white"
                    >
                      Revoke All
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: DEDICATED FAMILY ALERTS, PREFS & ACTIVITY AUDIT LOG        */}
      {/* ================================================================= */}
      {activeTab === 'alerts' && (
        <div className="space-y-4">
          {/* Family Alerts Feed */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 px-4 py-3">
              <div className="flex items-center gap-2">
                <Bell className="h-4 w-4 text-[#0088FF]" />
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Family Security Alerts
                </p>
              </div>
              {overview.unreadAlertsCount > 0 && (
                <button
                  type="button"
                  disabled={busyKey === 'readAll'}
                  onClick={() => void handleMarkAlertsRead()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#0088FF] hover:underline"
                >
                  <CheckCheck className="h-3.5 w-3.5" />
                  Mark all read
                </button>
              )}
            </div>

            {overview.alerts.length === 0 ? (
              <p className="px-4 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
                No Family Guard alerts yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {overview.alerts.map((al) => (
                  <div
                    key={al.id}
                    onClick={() => {
                      if (!al.isRead) void handleMarkAlertsRead(al.id);
                    }}
                    className={`px-4 py-3 transition-colors ${
                      al.isRead
                        ? ''
                        : 'bg-sky-50/70 dark:bg-sky-950/25 cursor-pointer hover:bg-sky-50 dark:hover:bg-sky-950/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-bold text-slate-900 dark:text-white">{al.title}</p>
                      {!al.isRead && (
                        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-[#0088FF]" />
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{al.body}</p>
                    <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                      {new Date(al.createdAt).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Notification Channel Preferences */}
          <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="px-4 py-3 bg-slate-50/70 dark:bg-slate-800/40">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Family Notification Preferences
              </p>
            </div>
            {(
              [
                ['notifyInvitations', 'Family invitation alerts'],
                ['notifyMembershipChanges', 'Member join, leave & role alerts'],
                ['notifySecurityAlerts', 'Consented login & security alerts'],
                ['notifyPermissionChanges', 'Permission & consent change alerts'],
                ['notifyReminders', 'Security reminders & recovery guidance'],
              ] as Array<[keyof Omit<FamilyNotificationPrefs, 'updatedAt'>, string]>
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3"
              >
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {label}
                </span>
                <input
                  type="checkbox"
                  checked={Boolean(overview.notificationPrefs[key])}
                  disabled={busyKey === 'notifPrefs'}
                  onChange={(e) => void handleUpdateNotifPrefs({ [key]: e.target.checked })}
                  className="h-4 w-4 accent-[#0088FF]"
                />
              </label>
            ))}
          </div>

          {/* Transparent Family Activity Audit Log */}
          {overview.hasFamily && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-800 px-4 py-3">
                <History className="h-4 w-4 text-slate-500" />
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  Family Activity Log
                </p>
              </div>
              {overview.activityLogs.length === 0 ? (
                <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No activity recorded yet.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {overview.activityLogs.map((log) => (
                    <div key={log.id} className="px-4 py-2.5">
                      <p className="text-xs text-slate-800 dark:text-slate-200">{log.summary}</p>
                      <p className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                        {log.actorName} · {new Date(log.createdAt).toLocaleString()}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
