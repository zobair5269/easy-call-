import crypto from 'node:crypto';
import {
  areFriends,
  db,
  getPublicUserView,
  isBlockedBetween,
  type UserRow,
} from './db.ts';
import { normalizePhoneE164 } from './security.ts';
import { createAppNotification } from './notifications.ts';
import { sendToUser } from './ws.ts';

export type FamilyRole = 'owner' | 'guardian' | 'member';

const FAMILY_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ALERT_DEDUP_WINDOW_MS = 120_000;

export interface FamilyGroupRow {
  id: string;
  name: string;
  owner_id: string;
  created_at: number;
  updated_at: number;
}

export interface FamilyMemberRow {
  family_id: string;
  user_id: string;
  role: FamilyRole;
  joined_at: number;
  invited_by: string | null;
  consent_share_device_count: number;
  consent_share_security_review: number;
  consent_new_device_alerts: number;
  consent_suspicious_login_alerts: number;
  consent_security_changes: number;
  consent_security_reminders: number;
  consent_recovery_guidance: number;
  consent_updated_at: number;
  last_security_review_at: number;
}

export interface FamilyInvitationRow {
  id: string;
  family_id: string;
  inviter_id: string;
  invitee_id: string;
  proposed_role: 'guardian' | 'member';
  message: string;
  status: string;
  expires_at: number;
  created_at: number;
  responded_at: number | null;
}

export interface FamilyNotifPrefsRow {
  user_id: string;
  notify_invitations: number;
  notify_membership_changes: number;
  notify_security_alerts: number;
  notify_permission_changes: number;
  notify_reminders: number;
  updated_at: number;
}

export interface FamilyConsentDto {
  shareDeviceCount: boolean;
  shareSecurityReview: boolean;
  shareNewDeviceAlerts: boolean;
  shareSuspiciousLoginAlerts: boolean;
  shareSecurityChanges: boolean;
  allowSecurityReminders: boolean;
  allowRecoveryGuidance: boolean;
  updatedAt: number;
}

export interface FamilyNotifPrefsDto {
  notifyInvitations: boolean;
  notifyMembershipChanges: boolean;
  notifySecurityAlerts: boolean;
  notifyPermissionChanges: boolean;
  notifyReminders: boolean;
  updatedAt: number;
}

export function ensureFamilyNotifPrefs(userId: string): FamilyNotifPrefsRow {
  let row = db
    .prepare('SELECT * FROM family_notification_prefs WHERE user_id = ?')
    .get(userId) as FamilyNotifPrefsRow | undefined;
  if (!row) {
    const now = Date.now();
    db.prepare(
      `INSERT OR IGNORE INTO family_notification_prefs (
         user_id, notify_invitations, notify_membership_changes,
         notify_security_alerts, notify_permission_changes, notify_reminders, updated_at
       ) VALUES (?, 1, 1, 1, 1, 1, ?)`
    ).run(userId, now);
    row = db
      .prepare('SELECT * FROM family_notification_prefs WHERE user_id = ?')
      .get(userId) as unknown as FamilyNotifPrefsRow;
  }
  return row;
}

function mapNotifPrefs(row: FamilyNotifPrefsRow): FamilyNotifPrefsDto {
  return {
    notifyInvitations: Boolean(row.notify_invitations),
    notifyMembershipChanges: Boolean(row.notify_membership_changes),
    notifySecurityAlerts: Boolean(row.notify_security_alerts),
    notifyPermissionChanges: Boolean(row.notify_permission_changes),
    notifyReminders: Boolean(row.notify_reminders),
    updatedAt: Number(row.updated_at) || 0,
  };
}

function mapConsent(row: FamilyMemberRow): FamilyConsentDto {
  return {
    shareDeviceCount: Boolean(row.consent_share_device_count),
    shareSecurityReview: Boolean(row.consent_share_security_review),
    shareNewDeviceAlerts: Boolean(row.consent_new_device_alerts),
    shareSuspiciousLoginAlerts: Boolean(row.consent_suspicious_login_alerts),
    shareSecurityChanges: Boolean(row.consent_security_changes),
    allowSecurityReminders: Boolean(row.consent_security_reminders),
    allowRecoveryGuidance: Boolean(row.consent_recovery_guidance),
    updatedAt: Number(row.consent_updated_at) || Number(row.joined_at) || 0,
  };
}

export function getMemberRowForUser(userId: string): FamilyMemberRow | undefined {
  return db
    .prepare('SELECT * FROM family_members WHERE user_id = ?')
    .get(userId) as FamilyMemberRow | undefined;
}

export function getFamilyGroupById(familyId: string): FamilyGroupRow | undefined {
  return db
    .prepare('SELECT * FROM family_groups WHERE id = ?')
    .get(familyId) as FamilyGroupRow | undefined;
}

export function expireOldFamilyInvitations(now = Date.now()): void {
  db.prepare(
    `UPDATE family_invitations
     SET status = 'expired'
     WHERE status = 'pending' AND expires_at <= ?`
  ).run(now);
}

function logFamilyActivity(params: {
  familyId: string;
  actorUserId: string;
  targetUserId?: string | null;
  action: string;
  summary: string;
  now?: number;
}): void {
  const now = params.now ?? Date.now();
  db.prepare(
    `INSERT INTO family_activity_logs (id, family_id, actor_user_id, target_user_id, action, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    crypto.randomUUID(),
    params.familyId,
    params.actorUserId,
    params.targetUserId ?? null,
    params.action,
    params.summary.slice(0, 240),
    now
  );
}

type PrefBucket =
  | 'invitations'
  | 'membership'
  | 'security'
  | 'permissions'
  | 'reminders';

function prefBucketForCategory(category: string): PrefBucket {
  if (category === 'invitation') return 'invitations';
  if (
    category === 'invite_accepted' ||
    category === 'invite_rejected' ||
    category === 'member_joined' ||
    category === 'member_left' ||
    category === 'member_removed' ||
    category === 'role_changed' ||
    category === 'ownership_transferred'
  ) {
    return 'membership';
  }
  if (category === 'permission_change') return 'permissions';
  if (category === 'security_reminder') return 'reminders';
  return 'security';
}

function isPrefEnabled(prefs: FamilyNotifPrefsRow, bucket: PrefBucket): boolean {
  if (bucket === 'invitations') return Boolean(prefs.notify_invitations);
  if (bucket === 'membership') return Boolean(prefs.notify_membership_changes);
  if (bucket === 'permissions') return Boolean(prefs.notify_permission_changes);
  if (bucket === 'reminders') return Boolean(prefs.notify_reminders);
  return Boolean(prefs.notify_security_alerts);
}

function insertFamilyAlert(params: {
  familyId: string | null;
  recipientUserId: string;
  subjectUserId?: string | null;
  category: string;
  title: string;
  body: string;
  dedupKey?: string;
  mirrorToAppNotifications?: boolean;
  appNotificationType?: string;
  now?: number;
}): boolean {
  const now = params.now ?? Date.now();
  const prefs = ensureFamilyNotifPrefs(params.recipientUserId);
  const bucket = prefBucketForCategory(params.category);
  if (!isPrefEnabled(prefs, bucket)) {
    return false;
  }

  const dedupKey = (params.dedupKey || '').slice(0, 140);
  if (dedupKey) {
    const dup = db
      .prepare(
        `SELECT 1 FROM family_alerts
         WHERE recipient_user_id = ? AND dedup_key = ? AND created_at > ?
         LIMIT 1`
      )
      .get(params.recipientUserId, dedupKey, now - ALERT_DEDUP_WINDOW_MS);
    if (dup) {
      return false;
    }
  }

  const alertId = crypto.randomUUID();
  db.prepare(
    `INSERT INTO family_alerts (
       id, family_id, recipient_user_id, subject_user_id, category, title, body, is_read, dedup_key, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(
    alertId,
    params.familyId,
    params.recipientUserId,
    params.subjectUserId ?? null,
    params.category,
    params.title.slice(0, 120),
    params.body.slice(0, 320),
    dedupKey,
    now
  );

  if (params.mirrorToAppNotifications) {
    const appType = params.appNotificationType || 'family_alert';
    const subjectRow = params.subjectUserId
      ? (db
          .prepare('SELECT display_name, avatar_id FROM users WHERE id = ?')
          .get(params.subjectUserId) as { display_name?: string; avatar_id?: string | null } | undefined)
      : undefined;
    createAppNotification({
      userId: params.recipientUserId,
      type: appType,
      category: 'family_guard',
      title: params.title.slice(0, 120),
      body: params.body.slice(0, 320),
      relatedUserId: params.subjectUserId ?? null,
      avatarUrl: subjectRow?.avatar_id ? `/api/uploads/${subjectRow.avatar_id}` : null,
      senderName: subjectRow?.display_name || 'Family Guard',
      dedupKey: dedupKey ? `fg:${dedupKey}:${params.recipientUserId}` : null,
      meta: {
        targetType: 'family',
        familyId: params.familyId,
      },
      createdAt: now,
    });
  }

  sendToUser(params.recipientUserId, {
    type: 'family:alert',
    alert: {
      id: alertId,
      familyId: params.familyId,
      category: params.category,
      title: params.title,
      body: params.body,
      subjectUserId: params.subjectUserId ?? null,
      createdAt: now,
    },
  });
  return true;
}

function broadcastFamilyRefresh(familyId: string, excludeUserId?: string): void {
  const rows = db
    .prepare('SELECT user_id FROM family_members WHERE family_id = ?')
    .all(familyId) as Array<{ user_id: string }>;
  for (const r of rows) {
    if (excludeUserId && r.user_id === excludeUserId) continue;
    sendToUser(r.user_id, { type: 'family:updated', familyId });
  }
}

function notifyFamilyManagers(params: {
  familyId: string;
  subjectUserId: string;
  category: string;
  title: string;
  body: string;
  dedupSuffix?: string;
  excludeSubject?: boolean;
  includeAllMembers?: boolean;
  mirrorToAppNotifications?: boolean;
  appNotificationType?: string;
  now?: number;
}): void {
  const now = params.now ?? Date.now();
  const members = db
    .prepare('SELECT user_id, role FROM family_members WHERE family_id = ?')
    .all(params.familyId) as Array<{ user_id: string; role: FamilyRole }>;

  for (const m of members) {
    if (params.excludeSubject && m.user_id === params.subjectUserId) continue;
    if (!params.includeAllMembers && m.role !== 'owner' && m.role !== 'guardian') continue;
    insertFamilyAlert({
      familyId: params.familyId,
      recipientUserId: m.user_id,
      subjectUserId: params.subjectUserId,
      category: params.category,
      title: params.title,
      body: params.body,
      dedupKey: params.dedupSuffix
        ? `${params.category}:${params.subjectUserId}:${params.dedupSuffix}`
        : '',
      mirrorToAppNotifications: params.mirrorToAppNotifications,
      appNotificationType: params.appNotificationType,
      now,
    });
  }
}

export function recordMemberSecurityReview(userId: string): void {
  const now = Date.now();
  const res = db
    .prepare('UPDATE family_members SET last_security_review_at = ? WHERE user_id = ?')
    .run(now, userId);
  if (res && Number(res.changes || 0) > 0) {
    const row = getMemberRowForUser(userId);
    if (row && row.consent_share_security_review) {
      broadcastFamilyRefresh(row.family_id, userId);
    }
  }
}

export function emitConsentedFamilySecurityEvent(params: {
  userId: string;
  eventType: 'new_device_login' | 'suspicious_login' | 'security_change' | 'recovery_event';
  title: string;
  body: string;
  dedupSuffix?: string;
  now?: number;
}): void {
  const member = getMemberRowForUser(params.userId);
  if (!member) return;

  const hasConsent =
    params.eventType === 'new_device_login'
      ? Boolean(member.consent_new_device_alerts)
      : params.eventType === 'suspicious_login'
        ? Boolean(member.consent_suspicious_login_alerts)
        : Boolean(member.consent_security_changes);

  if (!hasConsent) {
    return;
  }

  const subjectUser = db
    .prepare('SELECT display_name, phone_e164 FROM users WHERE id = ?')
    .get(params.userId) as { display_name: string; phone_e164: string } | undefined;
  const label = subjectUser?.display_name?.trim() || 'Family member';
  const now = params.now ?? Date.now();

  notifyFamilyManagers({
    familyId: member.family_id,
    subjectUserId: params.userId,
    category: params.eventType,
    title: `${label}: ${params.title}`,
    body: params.body,
    dedupSuffix: params.dedupSuffix,
    excludeSubject: true,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_alert',
    now,
  });
}

function getActiveDeviceCount(userId: string, now: number): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`
    )
    .get(userId, now) as { cnt: number } | undefined;
  return Number(row?.cnt || 0);
}

function hasRecentSuspiciousAlert(userId: string, now: number): boolean {
  const cutoff = now - 7 * 24 * 60 * 60 * 1000;
  const row = db
    .prepare(
      `SELECT 1 FROM notifications
       WHERE user_id = ? AND type = 'security' AND title LIKE '%Suspicious%' AND created_at > ?
       LIMIT 1`
    )
    .get(userId, cutoff);
  return Boolean(row);
}

export function getFamilyGuardOverview(viewerId: string) {
  const now = Date.now();
  expireOldFamilyInvitations(now);

  const myMember = getMemberRowForUser(viewerId) || null;
  const myNotifPrefs = mapNotifPrefs(ensureFamilyNotifPrefs(viewerId));

  // Pending incoming invitations for viewer
  const incomingInviteRows = db
    .prepare(
      `SELECT fi.*, fg.name AS family_name, fg.owner_id AS family_owner_id
       FROM family_invitations fi
       INNER JOIN family_groups fg ON fg.id = fi.family_id
       WHERE fi.invitee_id = ? AND fi.status = 'pending' AND fi.expires_at > ?
       ORDER BY fi.created_at DESC`
    )
    .all(viewerId, now) as unknown as Array<
    FamilyInvitationRow & { family_name: string; family_owner_id: string }
  >;

  const incomingInvitations = incomingInviteRows
    .filter((inv) => !isBlockedBetween(viewerId, inv.inviter_id))
    .map((inv) => {
      const inviterUser = db
        .prepare('SELECT * FROM users WHERE id = ?')
        .get(inv.inviter_id) as UserRow | undefined;
      return {
        id: inv.id,
        familyId: inv.family_id,
        familyName: inv.family_name,
        proposedRole: inv.proposed_role,
        message: inv.message,
        status: inv.status,
        expiresAt: inv.expires_at,
        createdAt: inv.created_at,
        inviter: inviterUser
          ? getPublicUserView(inviterUser, false)
          : {
              id: inv.inviter_id,
              countryIso: '',
              countryCode: '',
              displayName: 'Easy Call User',
              bio: '',
              avatarUrl: null,
              qrToken: '',
              lastSeenAt: 0,
            },
      };
    });

  // Recent alerts for viewer (persisted even if unlinked)
  const alertRows = db
    .prepare(
      `SELECT * FROM family_alerts
       WHERE recipient_user_id = ?
       ORDER BY created_at DESC
       LIMIT 40`
    )
    .all(viewerId) as Array<{
    id: string;
    family_id: string | null;
    recipient_user_id: string;
    subject_user_id: string | null;
    category: string;
    title: string;
    body: string;
    is_read: number;
    created_at: number;
  }>;

  const alerts = alertRows.map((a) => ({
    id: a.id,
    familyId: a.family_id,
    subjectUserId: a.subject_user_id,
    category: a.category,
    title: a.title,
    body: a.body,
    isRead: Boolean(a.is_read),
    createdAt: a.created_at,
  }));
  const unreadAlertsCount = alerts.filter((a) => !a.isRead).length;

  if (!myMember) {
    return {
      hasFamily: false,
      family: null,
      myRole: null as FamilyRole | null,
      myConsent: null as FamilyConsentDto | null,
      members: [],
      pendingOutgoingInvitations: [],
      incomingInvitations,
      alerts,
      unreadAlertsCount,
      activityLogs: [],
      notificationPrefs: myNotifPrefs,
    };
  }

  const family = getFamilyGroupById(myMember.family_id);
  if (!family) {
    return {
      hasFamily: false,
      family: null,
      myRole: null as FamilyRole | null,
      myConsent: null as FamilyConsentDto | null,
      members: [],
      pendingOutgoingInvitations: [],
      incomingInvitations,
      alerts,
      unreadAlertsCount,
      activityLogs: [],
      notificationPrefs: myNotifPrefs,
    };
  }

  const viewerRole = myMember.role;
  const viewerIsManager = viewerRole === 'owner' || viewerRole === 'guardian';

  const memberRows = db
    .prepare(
      `SELECT fm.*, u.*
       FROM family_members fm
       INNER JOIN users u ON u.id = fm.user_id
       WHERE fm.family_id = ?
       ORDER BY CASE fm.role WHEN 'owner' THEN 0 WHEN 'guardian' THEN 1 ELSE 2 END, fm.joined_at ASC`
    )
    .all(family.id) as unknown as Array<FamilyMemberRow & UserRow>;

  const members = memberRows.map((m) => {
    const isSelf = m.user_id === viewerId;
    const secRow = db
      .prepare('SELECT app_passcode_hash FROM user_security_settings WHERE user_id = ?')
      .get(m.user_id) as { app_passcode_hash: string | null } | undefined;

    const canSeeShared = isSelf || viewerIsManager;
    const sharedDeviceCount =
      canSeeShared && m.consent_share_device_count
        ? getActiveDeviceCount(m.user_id, now)
        : null;
    const sharedReviewAt =
      canSeeShared && m.consent_share_security_review
        ? Number(m.last_security_review_at) || 0
        : null;
    const sharedPasscodeEnabled =
      canSeeShared && m.consent_share_security_review
        ? Boolean(secRow?.app_passcode_hash)
        : null;
    const sharedRecoveryPinSet =
      canSeeShared && m.consent_share_security_review
        ? Boolean(m.recovery_pin_hash)
        : null;
    const sharedSuspiciousWarning =
      canSeeShared && m.consent_suspicious_login_alerts
        ? hasRecentSuspiciousAlert(m.user_id, now)
        : null;

    const consent = mapConsent(m);

    return {
      user: getPublicUserView(m, false),
      role: m.role,
      joinedAt: m.joined_at,
      isSelf,
      // Transparently show which safety fields/reminders this member has enabled
      consentPermissions: consent,
      sharedSecurity: {
        activeDeviceCount: sharedDeviceCount,
        lastSecurityReviewAt: sharedReviewAt,
        passcodeEnabled: sharedPasscodeEnabled,
        hasRecoveryPin: sharedRecoveryPinSet,
        suspiciousWarningActive: sharedSuspiciousWarning,
        isSharingAny:
          consent.shareDeviceCount ||
          consent.shareSecurityReview ||
          consent.shareNewDeviceAlerts ||
          consent.shareSuspiciousLoginAlerts ||
          consent.shareSecurityChanges,
      },
    };
  });

  // Pending outgoing invitations (visible to owner & guardians)
  const outgoingInviteRows = viewerIsManager
    ? (db
        .prepare(
          `SELECT * FROM family_invitations
           WHERE family_id = ? AND status = 'pending' AND expires_at > ?
           ORDER BY created_at DESC`
        )
        .all(family.id, now) as unknown as FamilyInvitationRow[])
    : [];

  const pendingOutgoingInvitations = outgoingInviteRows.map((inv) => {
    const inviteeUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(inv.invitee_id) as UserRow | undefined;
    return {
      id: inv.id,
      familyId: inv.family_id,
      proposedRole: inv.proposed_role,
      message: inv.message,
      status: inv.status,
      expiresAt: inv.expires_at,
      createdAt: inv.created_at,
      invitee: inviteeUser
        ? getPublicUserView(inviteeUser, false)
        : {
            id: inv.invitee_id,
            countryIso: '',
            countryCode: '',
            displayName: 'Easy Call User',
            bio: '',
            avatarUrl: null,
            qrToken: '',
            lastSeenAt: 0,
          },
    };
  });

  const activityRows = db
    .prepare(
      `SELECT fal.*, u.display_name AS actor_name, u.phone_e164 AS actor_phone
       FROM family_activity_logs fal
       LEFT JOIN users u ON u.id = fal.actor_user_id
       WHERE fal.family_id = ?
       ORDER BY fal.created_at DESC
       LIMIT 30`
    )
    .all(family.id) as Array<{
    id: string;
    family_id: string;
    actor_user_id: string;
    target_user_id: string | null;
    action: string;
    summary: string;
    created_at: number;
    actor_name: string | null;
    actor_phone: string | null;
  }>;

  const activityLogs = activityRows.map((row) => ({
    id: row.id,
    action: row.action,
    summary: row.summary,
    actorName: row.actor_name || row.actor_phone || 'Member',
    createdAt: row.created_at,
  }));

  return {
    hasFamily: true,
    family: {
      id: family.id,
      name: family.name,
      ownerId: family.owner_id,
      memberCount: members.length,
      createdAt: family.created_at,
      updatedAt: family.updated_at,
    },
    myRole: myMember.role,
    myConsent: mapConsent(myMember),
    members,
    pendingOutgoingInvitations,
    incomingInvitations,
    alerts,
    unreadAlertsCount,
    activityLogs,
    notificationPrefs: myNotifPrefs,
  };
}

export function createFamilyGroupForUser(
  user: UserRow,
  rawName: string
): { ok: true; familyId: string } | { ok: false; status: number; error: string } {
  const existing = getMemberRowForUser(user.id);
  if (existing) {
    return {
      ok: false,
      status: 409,
      error: 'You already belong to a Family Guard group. Leave or unlink your current family first.',
    };
  }

  const name = rawName.trim().slice(0, 60) || 'My Family';
  const now = Date.now();
  const familyId = crypto.randomUUID();

  db.prepare(
    `INSERT INTO family_groups (id, name, owner_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(familyId, name, user.id, now, now);

  db.prepare(
    `INSERT INTO family_members (
       family_id, user_id, role, joined_at, invited_by,
       consent_share_device_count, consent_share_security_review,
       consent_new_device_alerts, consent_suspicious_login_alerts,
       consent_security_changes, consent_security_reminders,
       consent_recovery_guidance, consent_updated_at, last_security_review_at
     ) VALUES (?, ?, 'owner', ?, ?, 0, 0, 0, 0, 0, 1, 0, ?, ?)`
  ).run(familyId, user.id, now, user.id, now, now);

  ensureFamilyNotifPrefs(user.id);
  logFamilyActivity({
    familyId,
    actorUserId: user.id,
    action: 'family_created',
    summary: `${user.display_name || 'Owner'} created Family Guard "${name}".`,
    now,
  });

  return { ok: true, familyId };
}

export function renameFamilyGroupForOwner(
  userId: string,
  rawName: string
): { ok: true } | { ok: false; status: number; error: string } {
  const member = getMemberRowForUser(userId);
  if (!member) {
    return { ok: false, status: 404, error: 'You are not in a Family Guard group.' };
  }
  if (member.role !== 'owner') {
    return { ok: false, status: 403, error: 'Only the Family Owner can rename the family.' };
  }
  const name = rawName.trim().slice(0, 60);
  if (name.length < 2) {
    return { ok: false, status: 400, error: 'Family name must be at least 2 characters.' };
  }
  const now = Date.now();
  db.prepare('UPDATE family_groups SET name = ?, updated_at = ? WHERE id = ?').run(
    name,
    now,
    member.family_id
  );
  logFamilyActivity({
    familyId: member.family_id,
    actorUserId: userId,
    action: 'family_renamed',
    summary: `Family name updated to "${name}".`,
    now,
  });
  broadcastFamilyRefresh(member.family_id);
  return { ok: true };
}

export function sendFamilyInvitation(params: {
  inviter: UserRow;
  targetUserId?: string;
  targetIdentifier?: string;
  proposedRole: 'guardian' | 'member';
  message?: string;
}): { ok: true; invitationId: string } | { ok: false; status: number; error: string } {
  const now = Date.now();
  expireOldFamilyInvitations(now);

  const member = getMemberRowForUser(params.inviter.id);
  if (!member) {
    return { ok: false, status: 400, error: 'Create a Family Guard group before sending invitations.' };
  }
  if (member.role !== 'owner') {
    return { ok: false, status: 403, error: 'Only the Family Owner can invite guardians or family members.' };
  }

  const family = getFamilyGroupById(member.family_id);
  if (!family) {
    return { ok: false, status: 404, error: 'Family group not found.' };
  }

  let targetUser: UserRow | undefined;
  if (params.targetUserId) {
    targetUser = db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(params.targetUserId) as UserRow | undefined;
  } else if (params.targetIdentifier) {
    const clean = params.targetIdentifier.trim();
    const cleanedQr = clean.replace(/^easycall:\/\/user\//i, '').trim();
    const normalizedPhone = normalizePhoneE164(clean);
    const byQr = cleanedQr
      ? (db
          .prepare('SELECT * FROM users WHERE UPPER(qr_token) = UPPER(?) LIMIT 1')
          .get(cleanedQr) as UserRow | undefined)
      : undefined;
    if (byQr) {
      targetUser = byQr;
    } else if (normalizedPhone) {
      const candidate = db
        .prepare('SELECT * FROM users WHERE phone_e164 = ? LIMIT 1')
        .get(normalizedPhone) as UserRow | undefined;
      if (
        candidate &&
        (candidate.discoverable_by_phone === 1 || areFriends(params.inviter.id, candidate.id))
      ) {
        targetUser = candidate;
      }
    }
  }

  if (!targetUser) {
    return { ok: false, status: 404, error: 'Easy Call account not found.' };
  }
  if (targetUser.id === params.inviter.id) {
    return { ok: false, status: 400, error: 'You cannot invite your own account.' };
  }
  if (isBlockedBetween(params.inviter.id, targetUser.id)) {
    return { ok: false, status: 403, error: 'Cannot invite this user because a block is active.' };
  }

  const existingMembership = getMemberRowForUser(targetUser.id);
  if (existingMembership) {
    if (existingMembership.family_id === family.id) {
      return { ok: false, status: 409, error: 'This user is already linked to your Family Guard.' };
    }
    return { ok: false, status: 409, error: 'This user is already in another Family Guard group.' };
  }

  const dupInvite = db
    .prepare(
      `SELECT 1 FROM family_invitations
       WHERE family_id = ? AND invitee_id = ? AND status = 'pending' AND expires_at > ?`
    )
    .get(family.id, targetUser.id, now);
  if (dupInvite) {
    return { ok: false, status: 409, error: 'A pending invitation has already been sent to this user.' };
  }

  const invitationId = crypto.randomUUID();
  const expiresAt = now + FAMILY_INVITE_TTL_MS;
  const cleanMsg = (params.message || '').trim().slice(0, 200);
  const roleLabel = params.proposedRole === 'guardian' ? 'Guardian' : 'Family Member';
  const inviterName = params.inviter.display_name?.trim() || 'An Easy Call user';

  db.prepare(
    `INSERT INTO family_invitations (
       id, family_id, inviter_id, invitee_id, proposed_role, message, status, expires_at, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  ).run(
    invitationId,
    family.id,
    params.inviter.id,
    targetUser.id,
    params.proposedRole,
    cleanMsg,
    expiresAt,
    now
  );

  insertFamilyAlert({
    familyId: family.id,
    recipientUserId: targetUser.id,
    subjectUserId: params.inviter.id,
    category: 'invitation',
    title: `Family Guard invitation to "${family.name}"`,
    body: `${inviterName} invited you to join "${family.name}" as ${roleLabel}. You control what safety information is shared.`,
    dedupKey: `invite:${family.id}:${targetUser.id}`,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_invite',
    now,
  });

  logFamilyActivity({
    familyId: family.id,
    actorUserId: params.inviter.id,
    targetUserId: targetUser.id,
    action: 'invite_sent',
    summary: `Sent a ${roleLabel} invitation to ${targetUser.display_name || 'Easy Call user'}.`,
    now,
  });

  sendToUser(targetUser.id, { type: 'family:updated', familyId: family.id });
  sendToUser(params.inviter.id, { type: 'family:updated', familyId: family.id });
  return { ok: true, invitationId };
}

export function respondToFamilyInvitation(params: {
  user: UserRow;
  invitationId: string;
  action: 'accept' | 'reject' | 'report';
  alsoBlock?: boolean;
  reportReason?: string;
  consent?: Partial<FamilyConsentDto>;
}): { ok: true } | { ok: false; status: number; error: string } {
  const now = Date.now();
  expireOldFamilyInvitations(now);

  const inv = db
    .prepare('SELECT * FROM family_invitations WHERE id = ?')
    .get(params.invitationId) as FamilyInvitationRow | undefined;

  if (!inv) {
    return { ok: false, status: 404, error: 'Family invitation not found.' };
  }
  if (inv.invitee_id !== params.user.id) {
    return { ok: false, status: 403, error: 'You are not authorized to respond to this invitation.' };
  }
  if (inv.status === 'expired' || inv.expires_at <= now) {
    db.prepare(`UPDATE family_invitations SET status = 'expired' WHERE id = ?`).run(inv.id);
    return { ok: false, status: 410, error: 'This family invitation has expired.' };
  }
  if (inv.status !== 'pending') {
    return { ok: false, status: 409, error: `This invitation was already ${inv.status}.` };
  }

  const family = getFamilyGroupById(inv.family_id);
  const userName = params.user.display_name?.trim() || 'Easy Call user';

  if (params.action === 'reject') {
    db.prepare(
      `UPDATE family_invitations SET status = 'rejected', responded_at = ? WHERE id = ?`
    ).run(now, inv.id);

    if (family) {
      logFamilyActivity({
        familyId: family.id,
        actorUserId: params.user.id,
        targetUserId: params.user.id,
        action: 'invite_rejected',
        summary: `${userName} declined the family invitation.`,
        now,
      });
      insertFamilyAlert({
        familyId: family.id,
        recipientUserId: family.owner_id,
        subjectUserId: params.user.id,
        category: 'invite_rejected',
        title: 'Family invitation declined',
        body: `${userName} declined the invitation to "${family.name}".`,
        dedupKey: `invite_rej:${inv.id}`,
        now,
      });
      broadcastFamilyRefresh(family.id, params.user.id);
    }
    sendToUser(params.user.id, { type: 'family:updated' });
    return { ok: true };
  }

  if (params.action === 'report') {
    db.prepare(
      `UPDATE family_invitations SET status = 'reported', responded_at = ? WHERE id = ?`
    ).run(now, inv.id);

    const reason = (params.reportReason || 'Unwanted Family Guard invitation').trim().slice(0, 80);
    db.prepare(
      `INSERT INTO reports (id, reporter_id, reported_id, reason, details, family_invitation_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      params.user.id,
      inv.inviter_id,
      reason,
      `Reported family invitation ${inv.id} for "${family?.name || inv.family_id}"`,
      inv.id,
      now
    );

    if (params.alsoBlock !== false) {
      db.prepare(
        `INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)`
      ).run(params.user.id, inv.inviter_id, now);
    }

    if (family) {
      broadcastFamilyRefresh(family.id, params.user.id);
    }
    sendToUser(params.user.id, { type: 'family:updated' });
    return { ok: true };
  }

  // Action === 'accept'
  if (!family) {
    return { ok: false, status: 404, error: 'This family group no longer exists.' };
  }
  if (isBlockedBetween(params.user.id, inv.inviter_id)) {
    return { ok: false, status: 403, error: 'Cannot accept an invitation from a blocked account.' };
  }
  const existingMember = getMemberRowForUser(params.user.id);
  if (existingMember) {
    return {
      ok: false,
      status: 409,
      error: 'You already belong to a Family Guard group. Leave your current family first.',
    };
  }

  const c = params.consent || {};
  db.prepare(
    `UPDATE family_invitations SET status = 'accepted', responded_at = ? WHERE id = ?`
  ).run(now, inv.id);

  db.prepare(
    `INSERT INTO family_members (
       family_id, user_id, role, joined_at, invited_by,
       consent_share_device_count, consent_share_security_review,
       consent_new_device_alerts, consent_suspicious_login_alerts,
       consent_security_changes, consent_security_reminders,
       consent_recovery_guidance, consent_updated_at, last_security_review_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    family.id,
    params.user.id,
    inv.proposed_role === 'guardian' ? 'guardian' : 'member',
    now,
    inv.inviter_id,
    c.shareDeviceCount ? 1 : 0,
    c.shareSecurityReview ? 1 : 0,
    c.shareNewDeviceAlerts ? 1 : 0,
    c.shareSuspiciousLoginAlerts ? 1 : 0,
    c.shareSecurityChanges ? 1 : 0,
    c.allowSecurityReminders === false ? 0 : 1,
    c.allowRecoveryGuidance ? 1 : 0,
    now,
    now
  );

  ensureFamilyNotifPrefs(params.user.id);

  const roleLabel = inv.proposed_role === 'guardian' ? 'Guardian' : 'Family Member';
  logFamilyActivity({
    familyId: family.id,
    actorUserId: params.user.id,
    targetUserId: params.user.id,
    action: 'invite_accepted',
    summary: `${userName} accepted the invitation and joined as ${roleLabel}.`,
    now,
  });

  notifyFamilyManagers({
    familyId: family.id,
    subjectUserId: params.user.id,
    category: 'invite_accepted',
    title: 'Family invitation accepted',
    body: `${userName} joined "${family.name}" as ${roleLabel}.`,
    dedupSuffix: inv.id,
    excludeSubject: true,
    includeAllMembers: true,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_update',
    now,
  });

  broadcastFamilyRefresh(family.id);
  return { ok: true };
}

export function cancelFamilyInvitation(
  actorId: string,
  invitationId: string
): { ok: true } | { ok: false; status: number; error: string } {
  const inv = db
    .prepare('SELECT * FROM family_invitations WHERE id = ?')
    .get(invitationId) as FamilyInvitationRow | undefined;
  if (!inv) {
    return { ok: false, status: 404, error: 'Invitation not found.' };
  }
  const actorMember = getMemberRowForUser(actorId);
  if (
    inv.inviter_id !== actorId &&
    !(actorMember && actorMember.family_id === inv.family_id && actorMember.role === 'owner')
  ) {
    return { ok: false, status: 403, error: 'Only the inviter or Family Owner can cancel this invitation.' };
  }
  if (inv.status !== 'pending') {
    return { ok: false, status: 409, error: 'Only pending invitations can be cancelled.' };
  }

  const now = Date.now();
  db.prepare(`UPDATE family_invitations SET status = 'cancelled', responded_at = ? WHERE id = ?`).run(
    now,
    inv.id
  );
  logFamilyActivity({
    familyId: inv.family_id,
    actorUserId: actorId,
    targetUserId: inv.invitee_id,
    action: 'invite_cancelled',
    summary: 'Cancelled a pending family invitation.',
    now,
  });

  sendToUser(inv.invitee_id, { type: 'family:updated', familyId: inv.family_id });
  broadcastFamilyRefresh(inv.family_id);
  return { ok: true };
}

export function updateMyFamilyConsent(
  user: UserRow,
  patch: Partial<FamilyConsentDto> & { revokeAll?: boolean }
): { ok: true; consent: FamilyConsentDto } | { ok: false; status: number; error: string } {
  const member = getMemberRowForUser(user.id);
  if (!member) {
    return { ok: false, status: 404, error: 'You are not currently in a Family Guard group.' };
  }

  const now = Date.now();
  const next = patch.revokeAll
    ? {
        shareDeviceCount: 0,
        shareSecurityReview: 0,
        shareNewDeviceAlerts: 0,
        shareSuspiciousLoginAlerts: 0,
        shareSecurityChanges: 0,
        allowSecurityReminders: 0,
        allowRecoveryGuidance: 0,
      }
    : {
        shareDeviceCount:
          typeof patch.shareDeviceCount === 'boolean'
            ? patch.shareDeviceCount
              ? 1
              : 0
            : member.consent_share_device_count,
        shareSecurityReview:
          typeof patch.shareSecurityReview === 'boolean'
            ? patch.shareSecurityReview
              ? 1
              : 0
            : member.consent_share_security_review,
        shareNewDeviceAlerts:
          typeof patch.shareNewDeviceAlerts === 'boolean'
            ? patch.shareNewDeviceAlerts
              ? 1
              : 0
            : member.consent_new_device_alerts,
        shareSuspiciousLoginAlerts:
          typeof patch.shareSuspiciousLoginAlerts === 'boolean'
            ? patch.shareSuspiciousLoginAlerts
              ? 1
              : 0
            : member.consent_suspicious_login_alerts,
        shareSecurityChanges:
          typeof patch.shareSecurityChanges === 'boolean'
            ? patch.shareSecurityChanges
              ? 1
              : 0
            : member.consent_security_changes,
        allowSecurityReminders:
          typeof patch.allowSecurityReminders === 'boolean'
            ? patch.allowSecurityReminders
              ? 1
              : 0
            : member.consent_security_reminders,
        allowRecoveryGuidance:
          typeof patch.allowRecoveryGuidance === 'boolean'
            ? patch.allowRecoveryGuidance
              ? 1
              : 0
            : member.consent_recovery_guidance,
      };

  db.prepare(
    `UPDATE family_members
     SET consent_share_device_count = ?,
         consent_share_security_review = ?,
         consent_new_device_alerts = ?,
         consent_suspicious_login_alerts = ?,
         consent_security_changes = ?,
         consent_security_reminders = ?,
         consent_recovery_guidance = ?,
         consent_updated_at = ?
     WHERE user_id = ? AND family_id = ?`
  ).run(
    next.shareDeviceCount,
    next.shareSecurityReview,
    next.shareNewDeviceAlerts,
    next.shareSuspiciousLoginAlerts,
    next.shareSecurityChanges,
    next.allowSecurityReminders,
    next.allowRecoveryGuidance,
    now,
    user.id,
    member.family_id
  );

  const userName = user.display_name?.trim() || 'Family member';
  const summary = patch.revokeAll
    ? `${userName} withdrew all Family Guard sharing permissions.`
    : `${userName} updated their Family Guard sharing & consent permissions.`;

  logFamilyActivity({
    familyId: member.family_id,
    actorUserId: user.id,
    targetUserId: user.id,
    action: 'permissions_updated',
    summary,
    now,
  });

  notifyFamilyManagers({
    familyId: member.family_id,
    subjectUserId: user.id,
    category: 'permission_change',
    title: patch.revokeAll ? 'Family permissions revoked' : 'Family sharing permissions updated',
    body: summary,
    dedupSuffix: patch.revokeAll ? 'revoke_all' : String(Math.floor(now / 15_000)),
    excludeSubject: true,
    now,
  });

  broadcastFamilyRefresh(member.family_id);
  const updatedRow = getMemberRowForUser(user.id)!;
  return { ok: true, consent: mapConsent(updatedRow) };
}

export function updateMemberRoleAsOwner(
  owner: UserRow,
  targetUserId: string,
  nextRole: 'guardian' | 'member'
): { ok: true } | { ok: false; status: number; error: string } {
  const actorMember = getMemberRowForUser(owner.id);
  if (!actorMember || actorMember.role !== 'owner') {
    return { ok: false, status: 403, error: 'Only the Family Owner can change member roles.' };
  }
  if (targetUserId === owner.id) {
    return { ok: false, status: 400, error: 'Use Transfer Ownership to step down as Family Owner.' };
  }
  const targetMember = db
    .prepare('SELECT * FROM family_members WHERE family_id = ? AND user_id = ?')
    .get(actorMember.family_id, targetUserId) as FamilyMemberRow | undefined;
  if (!targetMember) {
    return { ok: false, status: 404, error: 'Member not found in your family.' };
  }
  if (targetMember.role === nextRole) {
    return { ok: true };
  }

  const now = Date.now();
  db.prepare(
    `UPDATE family_members SET role = ? WHERE family_id = ? AND user_id = ?`
  ).run(nextRole, actorMember.family_id, targetUserId);

  const targetUser = db.prepare('SELECT display_name FROM users WHERE id = ?').get(targetUserId) as
    | { display_name: string }
    | undefined;
  const targetLabel = targetUser?.display_name || 'Member';
  const roleLabel = nextRole === 'guardian' ? 'Guardian' : 'Family Member';

  logFamilyActivity({
    familyId: actorMember.family_id,
    actorUserId: owner.id,
    targetUserId,
    action: 'role_updated',
    summary: `Changed ${targetLabel}'s role to ${roleLabel}.`,
    now,
  });

  insertFamilyAlert({
    familyId: actorMember.family_id,
    recipientUserId: targetUserId,
    subjectUserId: owner.id,
    category: 'role_changed',
    title: 'Your Family Guard role changed',
    body: `Your role in Family Guard was updated to ${roleLabel}.`,
    dedupKey: `role:${targetUserId}:${nextRole}`,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_update',
    now,
  });

  broadcastFamilyRefresh(actorMember.family_id);
  return { ok: true };
}

export function transferFamilyOwnership(
  owner: UserRow,
  targetUserId: string
): { ok: true } | { ok: false; status: number; error: string } {
  const actorMember = getMemberRowForUser(owner.id);
  if (!actorMember || actorMember.role !== 'owner') {
    return { ok: false, status: 403, error: 'Only the current Family Owner can transfer ownership.' };
  }
  if (targetUserId === owner.id) {
    return { ok: false, status: 400, error: 'You are already the Family Owner.' };
  }
  const targetMember = db
    .prepare('SELECT * FROM family_members WHERE family_id = ? AND user_id = ?')
    .get(actorMember.family_id, targetUserId) as FamilyMemberRow | undefined;
  if (!targetMember) {
    return { ok: false, status: 404, error: 'Selected member does not belong to this family.' };
  }

  const now = Date.now();
  db.prepare(`UPDATE family_groups SET owner_id = ?, updated_at = ? WHERE id = ?`).run(
    targetUserId,
    now,
    actorMember.family_id
  );
  db.prepare(`UPDATE family_members SET role = 'owner' WHERE family_id = ? AND user_id = ?`).run(
    actorMember.family_id,
    targetUserId
  );
  db.prepare(`UPDATE family_members SET role = 'guardian' WHERE family_id = ? AND user_id = ?`).run(
    actorMember.family_id,
    owner.id
  );

  const targetUser = db.prepare('SELECT display_name FROM users WHERE id = ?').get(targetUserId) as
    | { display_name: string }
    | undefined;
  const targetLabel = targetUser?.display_name || 'Member';
  const ownerLabel = owner.display_name || 'Previous owner';

  logFamilyActivity({
    familyId: actorMember.family_id,
    actorUserId: owner.id,
    targetUserId,
    action: 'ownership_transferred',
    summary: `${ownerLabel} transferred Family Ownership to ${targetLabel}.`,
    now,
  });

  notifyFamilyManagers({
    familyId: actorMember.family_id,
    subjectUserId: targetUserId,
    category: 'ownership_transferred',
    title: 'Family Guard ownership transferred',
    body: `${targetLabel} is now the Family Owner.`,
    dedupSuffix: String(now),
    includeAllMembers: true,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_update',
    now,
  });

  broadcastFamilyRefresh(actorMember.family_id);
  return { ok: true };
}

export function removeFamilyMemberAsOwner(
  owner: UserRow,
  targetUserId: string
): { ok: true } | { ok: false; status: number; error: string } {
  const actorMember = getMemberRowForUser(owner.id);
  if (!actorMember || actorMember.role !== 'owner') {
    return { ok: false, status: 403, error: 'Only the Family Owner can remove linked members.' };
  }
  if (targetUserId === owner.id) {
    return { ok: false, status: 400, error: 'Use Unlink Family or Transfer Ownership instead.' };
  }
  const targetMember = db
    .prepare('SELECT * FROM family_members WHERE family_id = ? AND user_id = ?')
    .get(actorMember.family_id, targetUserId) as FamilyMemberRow | undefined;
  if (!targetMember) {
    return { ok: false, status: 404, error: 'Member not found in your family.' };
  }

  const now = Date.now();
  const family = getFamilyGroupById(actorMember.family_id);
  const targetUser = db.prepare('SELECT display_name FROM users WHERE id = ?').get(targetUserId) as
    | { display_name: string }
    | undefined;
  const targetLabel = targetUser?.display_name || 'Member';

  db.prepare('DELETE FROM family_members WHERE family_id = ? AND user_id = ?').run(
    actorMember.family_id,
    targetUserId
  );

  logFamilyActivity({
    familyId: actorMember.family_id,
    actorUserId: owner.id,
    targetUserId,
    action: 'member_removed',
    summary: `${targetLabel} was unlinked from Family Guard.`,
    now,
  });

  insertFamilyAlert({
    familyId: null,
    recipientUserId: targetUserId,
    subjectUserId: owner.id,
    category: 'member_removed',
    title: 'Removed from Family Guard',
    body: `Your account was unlinked from "${family?.name || 'Family Guard'}". Sharing has stopped immediately.`,
    dedupKey: `removed:${actorMember.family_id}:${targetUserId}`,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_update',
    now,
  });

  notifyFamilyManagers({
    familyId: actorMember.family_id,
    subjectUserId: targetUserId,
    category: 'member_removed',
    title: 'Family member unlinked',
    body: `${targetLabel} is no longer linked to "${family?.name || 'Family Guard'}".`,
    dedupSuffix: `${targetUserId}:${now}`,
    excludeSubject: true,
    now,
  });

  sendToUser(targetUserId, { type: 'family:updated' });
  broadcastFamilyRefresh(actorMember.family_id);
  return { ok: true };
}

export function leaveFamilyGroup(
  user: UserRow
): { ok: true } | { ok: false; status: number; error: string } {
  const member = getMemberRowForUser(user.id);
  if (!member) {
    return { ok: false, status: 404, error: 'You are not currently linked to a family group.' };
  }

  const family = getFamilyGroupById(member.family_id);
  const now = Date.now();

  if (member.role === 'owner') {
    const othersCountRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM family_members WHERE family_id = ? AND user_id != ?')
      .get(member.family_id, user.id) as { cnt: number };
    if (Number(othersCountRow?.cnt || 0) > 0) {
      return {
        ok: false,
        status: 400,
        error: 'Transfer Family Ownership to another member first, or Unlink Family to dissolve the group.',
      };
    }
    // Sole owner leaving dissolves empty family cleanly
    db.prepare('DELETE FROM family_groups WHERE id = ?').run(member.family_id);
    sendToUser(user.id, { type: 'family:updated' });
    return { ok: true };
  }

  const userName = user.display_name?.trim() || 'Family member';
  db.prepare('DELETE FROM family_members WHERE family_id = ? AND user_id = ?').run(
    member.family_id,
    user.id
  );

  logFamilyActivity({
    familyId: member.family_id,
    actorUserId: user.id,
    targetUserId: user.id,
    action: 'member_left',
    summary: `${userName} left Family Guard and withdrew sharing permissions.`,
    now,
  });

  notifyFamilyManagers({
    familyId: member.family_id,
    subjectUserId: user.id,
    category: 'member_left',
    title: 'Family member left',
    body: `${userName} left "${family?.name || 'Family Guard'}". All sharing stopped immediately.`,
    dedupSuffix: `${user.id}:${now}`,
    excludeSubject: true,
    includeAllMembers: true,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_update',
    now,
  });

  sendToUser(user.id, { type: 'family:updated' });
  broadcastFamilyRefresh(member.family_id);
  return { ok: true };
}

export function unlinkWholeFamilyAsOwner(
  owner: UserRow
): { ok: true } | { ok: false; status: number; error: string } {
  const member = getMemberRowForUser(owner.id);
  if (!member) {
    return { ok: false, status: 404, error: 'You are not currently in a Family Guard group.' };
  }
  if (member.role !== 'owner') {
    return { ok: false, status: 403, error: 'Only the Family Owner can dissolve and unlink the whole family.' };
  }

  const family = getFamilyGroupById(member.family_id);
  const allMembers = db
    .prepare('SELECT user_id FROM family_members WHERE family_id = ?')
    .all(member.family_id) as Array<{ user_id: string }>;
  const now = Date.now();

  for (const m of allMembers) {
    if (m.user_id !== owner.id) {
      insertFamilyAlert({
        familyId: null,
        recipientUserId: m.user_id,
        subjectUserId: owner.id,
        category: 'member_removed',
        title: 'Family Guard unlinked',
        body: `"${family?.name || 'Family Guard'}" was unlinked by the Family Owner. Sharing has stopped.`,
        dedupKey: `unlink_all:${member.family_id}:${m.user_id}`,
        mirrorToAppNotifications: true,
        appNotificationType: 'family_update',
        now,
      });
    }
  }

  db.prepare('DELETE FROM family_groups WHERE id = ?').run(member.family_id);

  for (const m of allMembers) {
    sendToUser(m.user_id, { type: 'family:updated' });
  }
  return { ok: true };
}

export function sendConsentedSafetyReminder(params: {
  actor: UserRow;
  targetUserId: string;
  kind: 'security_reminder' | 'recovery_guidance';
}): { ok: true } | { ok: false; status: number; error: string } {
  const actorMember = getMemberRowForUser(params.actor.id);
  if (!actorMember || (actorMember.role !== 'owner' && actorMember.role !== 'guardian')) {
    return { ok: false, status: 403, error: 'Only Family Owners or Guardians can send safety reminders.' };
  }
  if (params.targetUserId === params.actor.id) {
    return { ok: false, status: 400, error: 'Select another family member.' };
  }
  const targetMember = db
    .prepare('SELECT * FROM family_members WHERE family_id = ? AND user_id = ?')
    .get(actorMember.family_id, params.targetUserId) as FamilyMemberRow | undefined;
  if (!targetMember) {
    return { ok: false, status: 404, error: 'Family member not found.' };
  }

  if (params.kind === 'security_reminder' && !targetMember.consent_security_reminders) {
    return { ok: false, status: 403, error: 'This member has disabled family security reminders.' };
  }
  if (params.kind === 'recovery_guidance' && !targetMember.consent_recovery_guidance) {
    return { ok: false, status: 403, error: 'This member has not opted in to recovery guidance.' };
  }

  const actorName = params.actor.display_name?.trim() || 'Family Guardian';
  const now = Date.now();
  const isRecovery = params.kind === 'recovery_guidance';

  insertFamilyAlert({
    familyId: actorMember.family_id,
    recipientUserId: params.targetUserId,
    subjectUserId: params.actor.id,
    category: 'security_reminder',
    title: isRecovery
      ? 'Optional Account Recovery Guidance'
      : 'Family Security Checkup Reminder',
    body: isRecovery
      ? `${actorName} suggests setting up a 4–8 digit Account Recovery PIN and App Passcode Lock in Settings > Security.`
      : `${actorName} sent a reminder to review your active devices and security settings in Settings > Security.`,
    dedupKey: `${params.kind}:${params.actor.id}:${params.targetUserId}`,
    mirrorToAppNotifications: true,
    appNotificationType: 'family_alert',
    now,
  });

  logFamilyActivity({
    familyId: actorMember.family_id,
    actorUserId: params.actor.id,
    targetUserId: params.targetUserId,
    action: params.kind,
    summary: isRecovery
      ? `${actorName} shared optional account recovery guidance.`
      : `${actorName} sent a security checkup reminder.`,
    now,
  });

  broadcastFamilyRefresh(actorMember.family_id);
  return { ok: true };
}

export function updateFamilyNotifPrefs(
  userId: string,
  patch: Partial<FamilyNotifPrefsDto>
): FamilyNotifPrefsDto {
  const current = ensureFamilyNotifPrefs(userId);
  const now = Date.now();
  const next = {
    notifyInvitations:
      typeof patch.notifyInvitations === 'boolean'
        ? patch.notifyInvitations
          ? 1
          : 0
        : current.notify_invitations,
    notifyMembershipChanges:
      typeof patch.notifyMembershipChanges === 'boolean'
        ? patch.notifyMembershipChanges
          ? 1
          : 0
        : current.notify_membership_changes,
    notifySecurityAlerts:
      typeof patch.notifySecurityAlerts === 'boolean'
        ? patch.notifySecurityAlerts
          ? 1
          : 0
        : current.notify_security_alerts,
    notifyPermissionChanges:
      typeof patch.notifyPermissionChanges === 'boolean'
        ? patch.notifyPermissionChanges
          ? 1
          : 0
        : current.notify_permission_changes,
    notifyReminders:
      typeof patch.notifyReminders === 'boolean'
        ? patch.notifyReminders
          ? 1
          : 0
        : current.notify_reminders,
  };

  db.prepare(
    `UPDATE family_notification_prefs
     SET notify_invitations = ?,
         notify_membership_changes = ?,
         notify_security_alerts = ?,
         notify_permission_changes = ?,
         notify_reminders = ?,
         updated_at = ?
     WHERE user_id = ?`
  ).run(
    next.notifyInvitations,
    next.notifyMembershipChanges,
    next.notifySecurityAlerts,
    next.notifyPermissionChanges,
    next.notifyReminders,
    now,
    userId
  );

  return mapNotifPrefs(ensureFamilyNotifPrefs(userId));
}

export function markFamilyAlertsRead(userId: string, alertId?: string): void {
  if (alertId) {
    db.prepare(
      `UPDATE family_alerts SET is_read = 1 WHERE id = ? AND recipient_user_id = ?`
    ).run(alertId, userId);
  } else {
    db.prepare(`UPDATE family_alerts SET is_read = 1 WHERE recipient_user_id = ?`).run(userId);
  }
}

