import crypto from 'node:crypto';
import {
  areFriends,
  db,
  getPublicUserView,
  isBlockedBetween,
  isFriendOrSyncedContact,
  type UserRow,
} from './db.ts';
import { hashWithServerSecret } from './security.ts';
import {
  createAppNotification,
  getNotificationSettings,
  syncPreviewModeFromPrivacyFlag,
} from './notifications.ts';

export type PrivacyAudience = 'everyone' | 'contacts' | 'nobody';
export type PrivacyCategory =
  | 'last_seen'
  | 'online_status'
  | 'profile_photo'
  | 'about'
  | 'groups'
  | 'calls';
export type CallNotificationPrivacyMode = 'full' | 'minimal' | 'hide_caller';

export const PRIVACY_CATEGORIES: PrivacyCategory[] = [
  'last_seen',
  'online_status',
  'profile_photo',
  'about',
  'groups',
  'calls',
];

export interface PrivacySettingsDto {
  lastSeenMode: PrivacyAudience;
  onlineStatusMode: PrivacyAudience;
  profilePhotoMode: PrivacyAudience;
  aboutMode: PrivacyAudience;
  readReceiptsEnabled: boolean;
  typingIndicatorEnabled: boolean;
  groupAddMode: PrivacyAudience;
  callPrivacyMode: PrivacyAudience;
  allowUnknownCallers: boolean;
  callNotificationPrivacy: CallNotificationPrivacyMode;
  showMessagePreviews: boolean;
  mediaVisibility: boolean;
  hideHiddenChatPreviews: boolean;
  privacyChangeAlerts: boolean;
  updatedAt: number;
}

interface PrivacySettingsRow {
  user_id: string;
  last_seen_mode: string;
  online_status_mode: string;
  profile_photo_mode: string;
  about_mode: string;
  read_receipts_enabled: number;
  typing_indicator_enabled: number;
  group_add_mode: string;
  call_privacy_mode: string;
  allow_unknown_callers: number;
  call_notification_privacy: string;
  show_message_previews: number;
  media_visibility: number;
  hide_hidden_chat_previews: number;
  privacy_change_alerts: number;
  updated_at: number;
}

export interface PrivacyExceptionEntry {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  phoneE164?: string;
}

export interface CategoryExceptionsDto {
  neverShare: PrivacyExceptionEntry[];
  alwaysAllow: PrivacyExceptionEntry[];
}

export function normalizeAudience(val: unknown, fallback: PrivacyAudience = 'everyone'): PrivacyAudience {
  if (val === 'everyone' || val === 'contacts' || val === 'nobody') {
    return val;
  }
  return fallback;
}

export function normalizeCallNotificationPrivacy(
  val: unknown,
  fallback: CallNotificationPrivacyMode = 'full'
): CallNotificationPrivacyMode {
  if (val === 'full' || val === 'minimal' || val === 'hide_caller') {
    return val;
  }
  return fallback;
}

export function ensurePrivacySettingsRow(userId: string): PrivacySettingsRow {
  const existing = db
    .prepare('SELECT * FROM user_privacy_settings WHERE user_id = ?')
    .get(userId) as PrivacySettingsRow | undefined;
  if (existing) return existing;

  const userRow = db
    .prepare('SELECT show_online_status FROM users WHERE id = ?')
    .get(userId) as { show_online_status?: number } | undefined;
  const legacyOnline = userRow ? Boolean(userRow.show_online_status) : true;
  const defaultOnlineAudience: PrivacyAudience = legacyOnline ? 'everyone' : 'nobody';
  const now = Date.now();

  db.prepare(
    `INSERT OR IGNORE INTO user_privacy_settings (
       user_id, last_seen_mode, online_status_mode, profile_photo_mode, about_mode,
       read_receipts_enabled, typing_indicator_enabled, group_add_mode, call_privacy_mode,
       allow_unknown_callers, call_notification_privacy, show_message_previews,
       media_visibility, hide_hidden_chat_previews, privacy_change_alerts, updated_at
     ) VALUES (?, ?, ?, 'everyone', 'everyone', 1, 1, 'everyone', 'everyone', 1, 'full', 1, 1, 1, 1, ?)`
  ).run(userId, defaultOnlineAudience, defaultOnlineAudience, now);

  return db
    .prepare('SELECT * FROM user_privacy_settings WHERE user_id = ?')
    .get(userId) as unknown as PrivacySettingsRow;
}

export function getPrivacySettings(userId: string): PrivacySettingsDto {
  const row = ensurePrivacySettingsRow(userId);
  return {
    lastSeenMode: normalizeAudience(row.last_seen_mode),
    onlineStatusMode: normalizeAudience(row.online_status_mode),
    profilePhotoMode: normalizeAudience(row.profile_photo_mode),
    aboutMode: normalizeAudience(row.about_mode),
    readReceiptsEnabled: Boolean(row.read_receipts_enabled),
    typingIndicatorEnabled: Boolean(row.typing_indicator_enabled),
    groupAddMode: normalizeAudience(row.group_add_mode),
    callPrivacyMode: normalizeAudience(row.call_privacy_mode),
    allowUnknownCallers: Boolean(row.allow_unknown_callers),
    callNotificationPrivacy: normalizeCallNotificationPrivacy(row.call_notification_privacy),
    showMessagePreviews: Boolean(row.show_message_previews),
    mediaVisibility: Boolean(row.media_visibility),
    hideHiddenChatPreviews: Boolean(row.hide_hidden_chat_previews),
    privacyChangeAlerts: Boolean(row.privacy_change_alerts),
    updatedAt: Number(row.updated_at || 0),
  };
}

export function syncLegacyOnlineFlagFromPrivacy(userId: string, settings: PrivacySettingsDto): void {
  const allowAnyPresence =
    settings.lastSeenMode !== 'nobody' || settings.onlineStatusMode !== 'nobody';
  db.prepare('UPDATE users SET show_online_status = ? WHERE id = ?').run(
    allowAnyPresence ? 1 : 0,
    userId
  );
}

export function syncPrivacyPresenceFromLegacyFlag(userId: string, showOnline: boolean): void {
  ensurePrivacySettingsRow(userId);
  const mode: PrivacyAudience = showOnline ? 'everyone' : 'nobody';
  db.prepare(
    `UPDATE user_privacy_settings
     SET last_seen_mode = ?, online_status_mode = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(mode, mode, Date.now(), userId);
}

export function updatePrivacySettings(
  userId: string,
  patch: Partial<PrivacySettingsDto>
): { settings: PrivacySettingsDto; changedLabels: string[] } {
  const current = getPrivacySettings(userId);
  const next: PrivacySettingsDto = {
    lastSeenMode:
      patch.lastSeenMode !== undefined
        ? normalizeAudience(patch.lastSeenMode, current.lastSeenMode)
        : current.lastSeenMode,
    onlineStatusMode:
      patch.onlineStatusMode !== undefined
        ? normalizeAudience(patch.onlineStatusMode, current.onlineStatusMode)
        : current.onlineStatusMode,
    profilePhotoMode:
      patch.profilePhotoMode !== undefined
        ? normalizeAudience(patch.profilePhotoMode, current.profilePhotoMode)
        : current.profilePhotoMode,
    aboutMode:
      patch.aboutMode !== undefined
        ? normalizeAudience(patch.aboutMode, current.aboutMode)
        : current.aboutMode,
    readReceiptsEnabled:
      typeof patch.readReceiptsEnabled === 'boolean'
        ? patch.readReceiptsEnabled
        : current.readReceiptsEnabled,
    typingIndicatorEnabled:
      typeof patch.typingIndicatorEnabled === 'boolean'
        ? patch.typingIndicatorEnabled
        : current.typingIndicatorEnabled,
    groupAddMode:
      patch.groupAddMode !== undefined
        ? normalizeAudience(patch.groupAddMode, current.groupAddMode)
        : current.groupAddMode,
    callPrivacyMode:
      patch.callPrivacyMode !== undefined
        ? normalizeAudience(patch.callPrivacyMode, current.callPrivacyMode)
        : current.callPrivacyMode,
    allowUnknownCallers:
      typeof patch.allowUnknownCallers === 'boolean'
        ? patch.allowUnknownCallers
        : current.allowUnknownCallers,
    callNotificationPrivacy:
      patch.callNotificationPrivacy !== undefined
        ? normalizeCallNotificationPrivacy(patch.callNotificationPrivacy, current.callNotificationPrivacy)
        : current.callNotificationPrivacy,
    showMessagePreviews:
      typeof patch.showMessagePreviews === 'boolean'
        ? patch.showMessagePreviews
        : current.showMessagePreviews,
    mediaVisibility:
      typeof patch.mediaVisibility === 'boolean'
        ? patch.mediaVisibility
        : current.mediaVisibility,
    hideHiddenChatPreviews:
      typeof patch.hideHiddenChatPreviews === 'boolean'
        ? patch.hideHiddenChatPreviews
        : current.hideHiddenChatPreviews,
    privacyChangeAlerts:
      typeof patch.privacyChangeAlerts === 'boolean'
        ? patch.privacyChangeAlerts
        : current.privacyChangeAlerts,
    updatedAt: Date.now(),
  };

  db.prepare(
    `INSERT INTO user_privacy_settings (
       user_id, last_seen_mode, online_status_mode, profile_photo_mode, about_mode,
       read_receipts_enabled, typing_indicator_enabled, group_add_mode, call_privacy_mode,
       allow_unknown_callers, call_notification_privacy, show_message_previews,
       media_visibility, hide_hidden_chat_previews, privacy_change_alerts, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       last_seen_mode = excluded.last_seen_mode,
       online_status_mode = excluded.online_status_mode,
       profile_photo_mode = excluded.profile_photo_mode,
       about_mode = excluded.about_mode,
       read_receipts_enabled = excluded.read_receipts_enabled,
       typing_indicator_enabled = excluded.typing_indicator_enabled,
       group_add_mode = excluded.group_add_mode,
       call_privacy_mode = excluded.call_privacy_mode,
       allow_unknown_callers = excluded.allow_unknown_callers,
       call_notification_privacy = excluded.call_notification_privacy,
       show_message_previews = excluded.show_message_previews,
       media_visibility = excluded.media_visibility,
       hide_hidden_chat_previews = excluded.hide_hidden_chat_previews,
       privacy_change_alerts = excluded.privacy_change_alerts,
       updated_at = excluded.updated_at`
  ).run(
    userId,
    next.lastSeenMode,
    next.onlineStatusMode,
    next.profilePhotoMode,
    next.aboutMode,
    next.readReceiptsEnabled ? 1 : 0,
    next.typingIndicatorEnabled ? 1 : 0,
    next.groupAddMode,
    next.callPrivacyMode,
    next.allowUnknownCallers ? 1 : 0,
    next.callNotificationPrivacy,
    next.showMessagePreviews ? 1 : 0,
    next.mediaVisibility ? 1 : 0,
    next.hideHiddenChatPreviews ? 1 : 0,
    next.privacyChangeAlerts ? 1 : 0,
    next.updatedAt
  );

  syncLegacyOnlineFlagFromPrivacy(userId, next);
  if (typeof patch.showMessagePreviews === 'boolean') {
    syncPreviewModeFromPrivacyFlag(userId, next.showMessagePreviews);
  }

  const changedLabels: string[] = [];
  if (next.lastSeenMode !== current.lastSeenMode) changedLabels.push(`Last Seen (${next.lastSeenMode})`);
  if (next.onlineStatusMode !== current.onlineStatusMode) changedLabels.push(`Online Status (${next.onlineStatusMode})`);
  if (next.profilePhotoMode !== current.profilePhotoMode) changedLabels.push(`Profile Photo (${next.profilePhotoMode})`);
  if (next.aboutMode !== current.aboutMode) changedLabels.push(`About Info (${next.aboutMode})`);
  if (next.readReceiptsEnabled !== current.readReceiptsEnabled) {
    changedLabels.push(`Read Receipts (${next.readReceiptsEnabled ? 'On' : 'Off'})`);
  }
  if (next.typingIndicatorEnabled !== current.typingIndicatorEnabled) {
    changedLabels.push(`Typing Indicator (${next.typingIndicatorEnabled ? 'On' : 'Off'})`);
  }
  if (next.groupAddMode !== current.groupAddMode) changedLabels.push(`Group Privacy (${next.groupAddMode})`);
  if (next.callPrivacyMode !== current.callPrivacyMode || next.allowUnknownCallers !== current.allowUnknownCallers) {
    changedLabels.push(`Call Privacy (${next.callPrivacyMode})`);
  }
  if (next.callNotificationPrivacy !== current.callNotificationPrivacy) {
    changedLabels.push(`Call Notification Privacy (${next.callNotificationPrivacy})`);
  }
  if (next.showMessagePreviews !== current.showMessagePreviews) {
    changedLabels.push(`Message Previews (${next.showMessagePreviews ? 'On' : 'Off'})`);
  }
  if (next.mediaVisibility !== current.mediaVisibility) {
    changedLabels.push(`Media Visibility (${next.mediaVisibility ? 'On' : 'Off'})`);
  }

  return { settings: next, changedLabels };
}

export function createPrivacySecurityAlertNotification(userId: string, changedLabels: string[]): boolean {
  if (changedLabels.length === 0) return false;
  const settings = getPrivacySettings(userId);
  if (!settings.privacyChangeAlerts) return false;
  const notifSettings = getNotificationSettings(userId);
  if (!notifSettings.accountSecurityAlerts) return false;
  const now = Date.now();
  const summary = changedLabels.slice(0, 3).join(', ');
  const created = createAppNotification({
    userId,
    type: 'privacy_alert',
    category: 'security',
    title: 'Privacy Settings Updated',
    body: `Updated: ${summary}.`,
    senderName: 'Easy Call Privacy',
    meta: { targetType: 'privacy' },
    createdAt: now,
  });
  return Boolean(created);
}

export function getPrivacyExceptionsByOwner(ownerId: string): Record<PrivacyCategory, CategoryExceptionsDto> {
  const result: Record<PrivacyCategory, CategoryExceptionsDto> = {
    last_seen: { neverShare: [], alwaysAllow: [] },
    online_status: { neverShare: [], alwaysAllow: [] },
    profile_photo: { neverShare: [], alwaysAllow: [] },
    about: { neverShare: [], alwaysAllow: [] },
    groups: { neverShare: [], alwaysAllow: [] },
    calls: { neverShare: [], alwaysAllow: [] },
  };

  const rows = db
    .prepare(
      `SELECT pe.category, pe.rule, u.id, u.display_name, u.phone_e164, u.avatar_id
       FROM privacy_exceptions pe
       INNER JOIN users u ON u.id = pe.target_user_id
       WHERE pe.owner_id = ?
       ORDER BY u.display_name ASC, u.phone_e164 ASC`
    )
    .all(ownerId) as Array<{
    category: string;
    rule: string;
    id: string;
    display_name: string;
    phone_e164: string;
    avatar_id: string | null;
  }>;

  for (const r of rows) {
    if (!PRIVACY_CATEGORIES.includes(r.category as PrivacyCategory)) continue;
    const cat = r.category as PrivacyCategory;
    const entry: PrivacyExceptionEntry = {
      userId: r.id,
      displayName: r.display_name || r.phone_e164,
      avatarUrl: r.avatar_id ? `/api/uploads/${r.avatar_id}` : null,
      phoneE164: r.phone_e164,
    };
    if (r.rule === 'never_share') {
      result[cat].neverShare.push(entry);
    } else if (r.rule === 'always_allow') {
      result[cat].alwaysAllow.push(entry);
    }
  }

  return result;
}

export function setCategoryPrivacyExceptions(
  ownerId: string,
  category: PrivacyCategory,
  neverShareIds: string[],
  alwaysAllowIds: string[]
): CategoryExceptionsDto {
  const neverSet = new Set(
    neverShareIds
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter((x) => Boolean(x) && x !== ownerId)
      .slice(0, 200)
  );
  const allowSet = new Set(
    alwaysAllowIds
      .map((x) => (typeof x === 'string' ? x.trim() : ''))
      .filter((x) => Boolean(x) && x !== ownerId && !neverSet.has(x))
      .slice(0, 200)
  );

  const checkUser = db.prepare('SELECT 1 FROM users WHERE id = ?');
  const now = Date.now();

  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM privacy_exceptions WHERE owner_id = ? AND category = ?').run(
      ownerId,
      category
    );
    const insertStmt = db.prepare(
      `INSERT OR IGNORE INTO privacy_exceptions (owner_id, category, target_user_id, rule, created_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const uid of neverSet) {
      if (checkUser.get(uid)) {
        insertStmt.run(ownerId, category, uid, 'never_share', now);
      }
    }
    for (const uid of allowSet) {
      if (checkUser.get(uid)) {
        insertStmt.run(ownerId, category, uid, 'always_allow', now);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback failure
    }
    throw err;
  }

  return getPrivacyExceptionsByOwner(ownerId)[category];
}

function getExceptionRule(
  ownerId: string,
  category: PrivacyCategory,
  viewerId: string
): 'never_share' | 'always_allow' | null {
  const row = db
    .prepare(
      `SELECT rule FROM privacy_exceptions
       WHERE owner_id = ? AND category = ? AND target_user_id = ?
       LIMIT 1`
    )
    .get(ownerId, category, viewerId) as { rule: string } | undefined;
  if (row?.rule === 'never_share' || row?.rule === 'always_allow') {
    return row.rule;
  }
  return null;
}

export function isSavedOrMutualContact(ownerId: string, viewerId: string): boolean {
  if (ownerId === viewerId) return true;
  if (areFriends(ownerId, viewerId)) return true;
  if (isFriendOrSyncedContact(ownerId, viewerId)) return true;
  return false;
}

export function evaluateAudienceForViewer(
  ownerId: string,
  viewerId: string,
  category: PrivacyCategory,
  mode: PrivacyAudience
): boolean {
  if (!viewerId || !ownerId) return false;
  if (ownerId === viewerId) return true;
  if (isBlockedBetween(ownerId, viewerId)) return false;

  const ex = getExceptionRule(ownerId, category, viewerId);
  if (ex === 'never_share') return false;
  if (ex === 'always_allow') return true;

  if (mode === 'everyone') return true;
  if (mode === 'nobody') return false;
  return isSavedOrMutualContact(ownerId, viewerId);
}

export interface ViewerPrivacyVisibility {
  canSeeLastSeen: boolean;
  canSeeOnline: boolean;
  canSeeProfilePhoto: boolean;
  canSeeAbout: boolean;
}

export function resolveViewerVisibility(viewerId: string, targetRow: UserRow): ViewerPrivacyVisibility {
  if (viewerId === targetRow.id) {
    return {
      canSeeLastSeen: true,
      canSeeOnline: true,
      canSeeProfilePhoto: true,
      canSeeAbout: true,
    };
  }
  if (isBlockedBetween(viewerId, targetRow.id)) {
    return {
      canSeeLastSeen: false,
      canSeeOnline: false,
      canSeeProfilePhoto: false,
      canSeeAbout: false,
    };
  }
  const settings = getPrivacySettings(targetRow.id);
  const legacyOnlineAllowed = Boolean(targetRow.show_online_status);
  const effectiveLastSeenMode: PrivacyAudience =
    !legacyOnlineAllowed && settings.lastSeenMode === 'everyone' ? 'nobody' : settings.lastSeenMode;
  const effectiveOnlineMode: PrivacyAudience =
    !legacyOnlineAllowed && settings.onlineStatusMode === 'everyone'
      ? 'nobody'
      : settings.onlineStatusMode;

  return {
    canSeeLastSeen: evaluateAudienceForViewer(targetRow.id, viewerId, 'last_seen', effectiveLastSeenMode),
    canSeeOnline: evaluateAudienceForViewer(targetRow.id, viewerId, 'online_status', effectiveOnlineMode),
    canSeeProfilePhoto: evaluateAudienceForViewer(
      targetRow.id,
      viewerId,
      'profile_photo',
      settings.profilePhotoMode
    ),
    canSeeAbout: evaluateAudienceForViewer(targetRow.id, viewerId, 'about', settings.aboutMode),
  };
}

export function applyPrivacyToPublicUser<T extends ReturnType<typeof getPublicUserView>>(
  viewerId: string,
  targetRow: UserRow,
  baseView: T,
  isOnlineFn: (userId: string) => boolean
): T & { online: boolean; showOnlineStatus: boolean } {
  const vis = resolveViewerVisibility(viewerId, targetRow);
  const onlineNow = vis.canSeeOnline ? isOnlineFn(targetRow.id) : false;
  return {
    ...baseView,
    avatarUrl: vis.canSeeProfilePhoto ? baseView.avatarUrl : null,
    bio: vis.canSeeAbout ? baseView.bio : '',
    statusText: vis.canSeeAbout ? baseView.statusText || '' : '',
    statusUpdatedAt: vis.canSeeAbout ? Number(baseView.statusUpdatedAt || 0) : 0,
    lastSeenAt: vis.canSeeLastSeen ? Number(targetRow.last_seen_at || 0) : 0,
    online: onlineNow,
    showOnlineStatus: vis.canSeeOnline,
  };
}

export function shouldExchangeReadReceipts(userAId: string, userBId: string): boolean {
  if (!userAId || !userBId || userAId === userBId) return true;
  if (isBlockedBetween(userAId, userBId)) return false;
  const aSettings = getPrivacySettings(userAId);
  const bSettings = getPrivacySettings(userBId);
  return aSettings.readReceiptsEnabled && bSettings.readReceiptsEnabled;
}

export function canEmitTypingIndicator(senderId: string, targetUserId?: string): boolean {
  const senderSettings = getPrivacySettings(senderId);
  if (!senderSettings.typingIndicatorEnabled) return false;
  if (targetUserId) {
    if (isBlockedBetween(senderId, targetUserId)) return false;
    const recipientSettings = getPrivacySettings(targetUserId);
    if (!recipientSettings.typingIndicatorEnabled) return false;
  }
  return true;
}

export function canAddUserToGroupByPrivacy(
  actorId: string,
  targetUserId: string
): { allowed: boolean; reason?: string } {
  if (actorId === targetUserId) return { allowed: true };
  if (isBlockedBetween(actorId, targetUserId)) {
    return { allowed: false, reason: 'Blocked contacts cannot be added to groups.' };
  }
  const settings = getPrivacySettings(targetUserId);
  const ok = evaluateAudienceForViewer(targetUserId, actorId, 'groups', settings.groupAddMode);
  if (ok) return { allowed: true };

  if (settings.groupAddMode === 'nobody') {
    return {
      allowed: false,
      reason: 'This contact only joins groups via invite links or approval.',
    };
  }
  return {
    allowed: false,
    reason: 'This contact restricts who can add them to groups.',
  };
}

export function canCallTargetUser(
  callerId: string,
  targetUserId: string
): { allowed: boolean; reason?: string } {
  if (!callerId || !targetUserId || callerId === targetUserId) {
    return { allowed: false, reason: 'Invalid call recipient.' };
  }
  if (isBlockedBetween(callerId, targetUserId)) {
    return { allowed: false, reason: 'This user cannot be called.' };
  }

  const settings = getPrivacySettings(targetUserId);
  const ex = getExceptionRule(targetUserId, 'calls', callerId);
  if (ex === 'never_share') {
    return { allowed: false, reason: 'This user is not accepting calls from you.' };
  }
  if (ex === 'always_allow') {
    return { allowed: true };
  }

  const isContact = isSavedOrMutualContact(targetUserId, callerId);
  if (!settings.allowUnknownCallers && !isContact) {
    return { allowed: false, reason: 'This user only accepts calls from saved contacts.' };
  }

  if (settings.callPrivacyMode === 'nobody') {
    return { allowed: false, reason: 'This user is not accepting incoming calls right now.' };
  }
  if (settings.callPrivacyMode === 'contacts' && !isContact) {
    return { allowed: false, reason: 'Only Easy Call contacts can call this user.' };
  }

  return { allowed: true };
}

export function isChatHiddenByUser(ownerId: string, peerId: string): boolean {
  const row = db
    .prepare('SELECT is_hidden FROM chat_preferences WHERE owner_id = ? AND peer_id = ?')
    .get(ownerId, peerId) as { is_hidden?: number } | undefined;
  return Boolean(row?.is_hidden);
}

export function getHiddenPeerIdSet(ownerId: string): Set<string> {
  const rows = db
    .prepare('SELECT peer_id FROM chat_preferences WHERE owner_id = ? AND is_hidden = 1')
    .all(ownerId) as Array<{ peer_id: string }>;
  return new Set(rows.map((r) => r.peer_id));
}

export function hashHiddenChatToken(rawToken: string): string {
  return hashWithServerSecret(`hidden-chat-unlock-v1:${rawToken}`);
}

export function issueHiddenChatUnlockToken(
  userId: string,
  sessionId: string | null
): { unlockToken: string; expiresAt: number } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashHiddenChatToken(rawToken);
  const now = Date.now();
  const expiresAt = now + 10 * 60_000;

  db.prepare('DELETE FROM hidden_chat_unlocks WHERE user_id = ? OR expires_at <= ?').run(userId, now);
  db.prepare(
    `INSERT INTO hidden_chat_unlocks (token_hash, user_id, session_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(tokenHash, userId, sessionId || null, expiresAt, now);

  return { unlockToken: rawToken, expiresAt };
}

export function verifyHiddenChatUnlockToken(
  userId: string,
  sessionId: string | null,
  rawToken: string | undefined | null
): boolean {
  if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
    return false;
  }
  // Hidden chat vault requires an active Phase 4 App Passcode Lock
  const secRow = db
    .prepare('SELECT app_passcode_hash FROM user_security_settings WHERE user_id = ?')
    .get(userId) as { app_passcode_hash?: string | null } | undefined;
  if (!secRow?.app_passcode_hash) {
    return false;
  }

  const now = Date.now();
  const tokenHash = hashHiddenChatToken(rawToken.trim());
  const row = db
    .prepare(
      `SELECT user_id, session_id, expires_at FROM hidden_chat_unlocks
       WHERE token_hash = ? AND user_id = ? AND expires_at > ?`
    )
    .get(tokenHash, userId, now) as
    | { user_id: string; session_id: string | null; expires_at: number }
    | undefined;
  if (!row) return false;
  if (row.session_id && sessionId && row.session_id !== sessionId) {
    return false;
  }
  return true;
}

export function revokeHiddenChatUnlocksForUser(userId: string): void {
  db.prepare('DELETE FROM hidden_chat_unlocks WHERE user_id = ?').run(userId);
}
