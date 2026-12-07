import crypto from 'node:crypto';
import { db } from './db.ts';
import { getPrivacySettings } from './privacy.ts';

export type NotificationCategory =
  | 'messages'
  | 'voice_messages'
  | 'missed_calls'
  | 'groups'
  | 'family_guard'
  | 'security'
  | 'account';

export type MessagePreviewMode =
  | 'full'
  | 'sender_only'
  | 'hide_content'
  | 'hide_completely';

export type NotificationSoundPreset = 'default' | 'soft_chime' | 'crystal' | 'silent';

export const NOTIFICATION_CATEGORIES: NotificationCategory[] = [
  'messages',
  'voice_messages',
  'missed_calls',
  'groups',
  'family_guard',
  'security',
  'account',
];

export interface NotificationSettingsDto {
  messagesEnabled: boolean;
  messageSound: NotificationSoundPreset;
  messageVibration: boolean;
  messagePreviewMode: MessagePreviewMode;
  groupsEnabled: boolean;
  groupSound: NotificationSoundPreset;
  groupVibration: boolean;
  groupMentionsOnly: boolean;
  groupMentionAlerts: boolean;
  callVibration: boolean;
  missedCallNotifications: boolean;
  familySecurityAlerts: boolean;
  newDeviceAlerts: boolean;
  accountSecurityAlerts: boolean;
  updatedAt: number;
}

export interface NotificationMeta {
  targetType?:
    | 'chat'
    | 'hidden_chats'
    | 'group'
    | 'group_invites'
    | 'calls'
    | 'family'
    | 'security'
    | 'privacy'
    | 'profile'
    | 'contacts'
    | 'stories'
    | 'notifications';
  targetId?: string | null;
  subView?: string | null;
  messageId?: string | null;
  msgType?: string | null;
  callId?: string | null;
  callType?: string | null;
  isHiddenChat?: boolean;
  suppressPreview?: boolean;
  previewMode?: MessagePreviewMode;
  [key: string]: unknown;
}

export interface AppNotificationDto {
  id: string;
  type: string;
  category: NotificationCategory;
  title: string;
  body: string;
  relatedUserId: string | null;
  groupId: string | null;
  sessionId: string | null;
  avatarUrl: string | null;
  senderName: string | null;
  targetType: string | null;
  targetId: string | null;
  meta: NotificationMeta;
  isRead: boolean;
  createdAt: number;
}

interface NotificationSettingsRow {
  user_id: string;
  messages_enabled: number;
  message_sound: string;
  message_vibration: number;
  message_preview_mode: string;
  groups_enabled: number;
  group_sound: string;
  group_vibration: number;
  group_mentions_only: number;
  group_mention_alerts: number;
  call_vibration: number;
  missed_call_notifications: number;
  account_security_alerts: number;
  updated_at: number;
}

interface NotificationDbRow {
  id: string;
  user_id: string;
  type: string;
  category?: string | null;
  title: string;
  body: string;
  related_user_id: string | null;
  group_id: string | null;
  session_id: string | null;
  avatar_url?: string | null;
  sender_name?: string | null;
  meta_json?: string | null;
  is_read: number;
  created_at: number;
}

type RealtimeEmitter = (userId: string, payload: unknown) => boolean;
let emitRealtime: RealtimeEmitter | null = null;

export function registerNotificationRealtimeEmitter(fn: RealtimeEmitter): void {
  emitRealtime = fn;
}

function normalizeSoundPreset(
  val: unknown,
  fallback: NotificationSoundPreset = 'default'
): NotificationSoundPreset {
  if (val === 'default' || val === 'soft_chime' || val === 'crystal' || val === 'silent') {
    return val;
  }
  return fallback;
}

export function normalizeMessagePreviewMode(
  val: unknown,
  fallback: MessagePreviewMode = 'full'
): MessagePreviewMode {
  if (
    val === 'full' ||
    val === 'sender_only' ||
    val === 'hide_content' ||
    val === 'hide_completely'
  ) {
    return val;
  }
  return fallback;
}

export function normalizeNotificationCategory(
  type: string,
  explicit?: string | null
): NotificationCategory {
  if (explicit && NOTIFICATION_CATEGORIES.includes(explicit as NotificationCategory)) {
    return explicit as NotificationCategory;
  }
  if (type === 'missed_call') return 'missed_calls';
  if (type === 'chat_voice') return 'voice_messages';
  if (type === 'chat_message' || type === 'chat_media') return 'messages';
  if (type.startsWith('group_')) return 'groups';
  if (type.startsWith('family_')) return 'family_guard';
  if (type === 'security' || type === 'privacy_alert' || type.startsWith('security_')) {
    return 'security';
  }
  return 'account';
}

export function ensureNotificationSettingsRow(userId: string): NotificationSettingsRow {
  const existing = db
    .prepare('SELECT * FROM user_notification_settings WHERE user_id = ?')
    .get(userId) as NotificationSettingsRow | undefined;
  if (existing) return existing;

  const privacy = getPrivacySettings(userId);
  const initialPreview: MessagePreviewMode = privacy.showMessagePreviews ? 'full' : 'hide_content';
  const now = Date.now();

  db.prepare(
    `INSERT OR IGNORE INTO user_notification_settings (
       user_id, messages_enabled, message_sound, message_vibration, message_preview_mode,
       groups_enabled, group_sound, group_vibration, group_mentions_only, group_mention_alerts,
       call_vibration, missed_call_notifications, account_security_alerts, updated_at
     ) VALUES (?, 1, 'default', 1, ?, 1, 'default', 1, 0, 1, 1, 1, 1, ?)`
  ).run(userId, initialPreview, now);

  return db
    .prepare('SELECT * FROM user_notification_settings WHERE user_id = ?')
    .get(userId) as unknown as NotificationSettingsRow;
}

export function getNotificationSettings(userId: string): NotificationSettingsDto {
  const row = ensureNotificationSettingsRow(userId);
  const secRow = db
    .prepare('SELECT new_device_alerts FROM user_security_settings WHERE user_id = ?')
    .get(userId) as { new_device_alerts?: number } | undefined;
  const famPrefs = db
    .prepare('SELECT notify_security_alerts FROM family_notification_prefs WHERE user_id = ?')
    .get(userId) as { notify_security_alerts?: number } | undefined;
  const privacy = getPrivacySettings(userId);

  let effectivePreviewMode = normalizeMessagePreviewMode(row.message_preview_mode, 'full');
  if (!privacy.showMessagePreviews && effectivePreviewMode === 'full') {
    effectivePreviewMode = 'hide_content';
  }

  return {
    messagesEnabled: Boolean(row.messages_enabled),
    messageSound: normalizeSoundPreset(row.message_sound),
    messageVibration: Boolean(row.message_vibration),
    messagePreviewMode: effectivePreviewMode,
    groupsEnabled: Boolean(row.groups_enabled),
    groupSound: normalizeSoundPreset(row.group_sound),
    groupVibration: Boolean(row.group_vibration),
    groupMentionsOnly: Boolean(row.group_mentions_only),
    groupMentionAlerts: Boolean(row.group_mention_alerts),
    callVibration: Boolean(row.call_vibration),
    missedCallNotifications: Boolean(row.missed_call_notifications),
    familySecurityAlerts: famPrefs ? Boolean(famPrefs.notify_security_alerts) : true,
    newDeviceAlerts: secRow ? Boolean(secRow.new_device_alerts) : true,
    accountSecurityAlerts: Boolean(row.account_security_alerts),
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function updateNotificationSettings(
  userId: string,
  patch: Partial<NotificationSettingsDto>
): NotificationSettingsDto {
  const current = getNotificationSettings(userId);
  const now = Date.now();

  const next: NotificationSettingsDto = {
    messagesEnabled:
      typeof patch.messagesEnabled === 'boolean' ? patch.messagesEnabled : current.messagesEnabled,
    messageSound:
      patch.messageSound !== undefined
        ? normalizeSoundPreset(patch.messageSound, current.messageSound)
        : current.messageSound,
    messageVibration:
      typeof patch.messageVibration === 'boolean'
        ? patch.messageVibration
        : current.messageVibration,
    messagePreviewMode:
      patch.messagePreviewMode !== undefined
        ? normalizeMessagePreviewMode(patch.messagePreviewMode, current.messagePreviewMode)
        : current.messagePreviewMode,
    groupsEnabled:
      typeof patch.groupsEnabled === 'boolean' ? patch.groupsEnabled : current.groupsEnabled,
    groupSound:
      patch.groupSound !== undefined
        ? normalizeSoundPreset(patch.groupSound, current.groupSound)
        : current.groupSound,
    groupVibration:
      typeof patch.groupVibration === 'boolean' ? patch.groupVibration : current.groupVibration,
    groupMentionsOnly:
      typeof patch.groupMentionsOnly === 'boolean'
        ? patch.groupMentionsOnly
        : current.groupMentionsOnly,
    groupMentionAlerts:
      typeof patch.groupMentionAlerts === 'boolean'
        ? patch.groupMentionAlerts
        : current.groupMentionAlerts,
    callVibration:
      typeof patch.callVibration === 'boolean' ? patch.callVibration : current.callVibration,
    missedCallNotifications:
      typeof patch.missedCallNotifications === 'boolean'
        ? patch.missedCallNotifications
        : current.missedCallNotifications,
    familySecurityAlerts:
      typeof patch.familySecurityAlerts === 'boolean'
        ? patch.familySecurityAlerts
        : current.familySecurityAlerts,
    newDeviceAlerts:
      typeof patch.newDeviceAlerts === 'boolean' ? patch.newDeviceAlerts : current.newDeviceAlerts,
    accountSecurityAlerts:
      typeof patch.accountSecurityAlerts === 'boolean'
        ? patch.accountSecurityAlerts
        : current.accountSecurityAlerts,
    updatedAt: now,
  };

  db.prepare(
    `INSERT INTO user_notification_settings (
       user_id, messages_enabled, message_sound, message_vibration, message_preview_mode,
       groups_enabled, group_sound, group_vibration, group_mentions_only, group_mention_alerts,
       call_vibration, missed_call_notifications, account_security_alerts, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       messages_enabled = excluded.messages_enabled,
       message_sound = excluded.message_sound,
       message_vibration = excluded.message_vibration,
       message_preview_mode = excluded.message_preview_mode,
       groups_enabled = excluded.groups_enabled,
       group_sound = excluded.group_sound,
       group_vibration = excluded.group_vibration,
       group_mentions_only = excluded.group_mentions_only,
       group_mention_alerts = excluded.group_mention_alerts,
       call_vibration = excluded.call_vibration,
       missed_call_notifications = excluded.missed_call_notifications,
       account_security_alerts = excluded.account_security_alerts,
       updated_at = excluded.updated_at`
  ).run(
    userId,
    next.messagesEnabled ? 1 : 0,
    next.messageSound,
    next.messageVibration ? 1 : 0,
    next.messagePreviewMode,
    next.groupsEnabled ? 1 : 0,
    next.groupSound,
    next.groupVibration ? 1 : 0,
    next.groupMentionsOnly ? 1 : 0,
    next.groupMentionAlerts ? 1 : 0,
    next.callVibration ? 1 : 0,
    next.missedCallNotifications ? 1 : 0,
    next.accountSecurityAlerts ? 1 : 0,
    now
  );

  // Sync cross-system flags cleanly without breaking Phase 4, 5, or 6 settings
  if (typeof patch.newDeviceAlerts === 'boolean') {
    db.prepare(
      `INSERT INTO user_security_settings (user_id, new_device_alerts, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         new_device_alerts = excluded.new_device_alerts,
         updated_at = excluded.updated_at`
    ).run(userId, next.newDeviceAlerts ? 1 : 0, now);
  }

  if (typeof patch.familySecurityAlerts === 'boolean') {
    db.prepare(
      `INSERT INTO family_notification_prefs (
         user_id, notify_invitations, notify_membership_changes,
         notify_security_alerts, notify_permission_changes, notify_reminders, updated_at
       ) VALUES (?, 1, 1, ?, 1, 1, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         notify_security_alerts = excluded.notify_security_alerts,
         updated_at = excluded.updated_at`
    ).run(userId, next.familySecurityAlerts ? 1 : 0, now);
  }

  if (patch.messagePreviewMode !== undefined) {
    const showPreviewFlag = next.messagePreviewMode === 'full' ? 1 : 0;
    db.prepare(
      `UPDATE user_privacy_settings SET show_message_previews = ?, updated_at = ? WHERE user_id = ?`
    ).run(showPreviewFlag, now, userId);
  }

  return getNotificationSettings(userId);
}

export function resetNotificationSettings(userId: string): NotificationSettingsDto {
  return updateNotificationSettings(userId, {
    messagesEnabled: true,
    messageSound: 'default',
    messageVibration: true,
    messagePreviewMode: 'full',
    groupsEnabled: true,
    groupSound: 'default',
    groupVibration: true,
    groupMentionsOnly: false,
    groupMentionAlerts: true,
    callVibration: true,
    missedCallNotifications: true,
    familySecurityAlerts: true,
    newDeviceAlerts: true,
    accountSecurityAlerts: true,
  });
}

export function syncPreviewModeFromPrivacyFlag(userId: string, showMessagePreviews: boolean): void {
  const row = ensureNotificationSettingsRow(userId);
  const current = normalizeMessagePreviewMode(row.message_preview_mode, 'full');
  let next = current;
  if (!showMessagePreviews && current === 'full') {
    next = 'hide_content';
  } else if (showMessagePreviews && (current === 'hide_content' || current === 'hide_completely')) {
    next = 'full';
  }
  if (next !== current) {
    db.prepare(
      'UPDATE user_notification_settings SET message_preview_mode = ?, updated_at = ? WHERE user_id = ?'
    ).run(next, Date.now(), userId);
  }
}

export function buildSafeMessageNotificationPreview(params: {
  senderName: string;
  senderAvatarUrl: string | null;
  groupName?: string | null;
  msgType: string;
  body: string;
  mediaName?: string | null;
  mediaDurationSec?: number;
  isHiddenChat?: boolean;
  hideHiddenChatPreviews?: boolean;
  chatHidePreviews?: boolean;
  previewMode: MessagePreviewMode;
  isMention?: boolean;
  isReply?: boolean;
}): {
  title: string;
  body: string;
  avatarUrl: string | null;
  senderLabel: string | null;
  suppressPreview: boolean;
  hideSender: boolean;
} {
  const sender = (params.senderName || 'Contact').trim();
  const groupName = (params.groupName || '').trim();
  const isGroup = Boolean(groupName);
  const isHiddenMasked = Boolean(params.isHiddenChat && params.hideHiddenChatPreviews !== false);

  if (isHiddenMasked || params.previewMode === 'hide_completely') {
    return {
      title: 'Easy Call',
      body: isHiddenMasked ? 'New message in protected chat' : 'New message received',
      avatarUrl: null,
      senderLabel: null,
      suppressPreview: true,
      hideSender: true,
    };
  }

  const headerTitle = isGroup ? groupName : sender;
  const hideContent =
    Boolean(params.chatHidePreviews) ||
    params.previewMode === 'hide_content' ||
    params.previewMode === 'sender_only' ||
    Boolean(params.isHiddenChat);

  if (hideContent) {
    let maskedBody = 'New message';
    if (params.previewMode === 'sender_only' || Boolean(params.chatHidePreviews)) {
      maskedBody = isGroup
        ? `${sender} sent a message`
        : params.msgType === 'audio'
          ? 'Sent a voice message'
          : 'Sent a message';
    } else if (params.msgType === 'audio') {
      maskedBody = isGroup ? `${sender} sent a voice message` : 'New voice message';
    }
    return {
      title: headerTitle,
      body: maskedBody,
      avatarUrl: params.senderAvatarUrl || null,
      senderLabel: sender,
      suppressPreview: true,
      hideSender: false,
    };
  }

  let contentSnippet = (params.body || '').trim();
  if (params.msgType === 'audio') {
    const dur =
      params.mediaDurationSec && params.mediaDurationSec > 0
        ? ` (${Math.round(params.mediaDurationSec)}s)`
        : '';
    contentSnippet = `Voice message${dur}`;
  } else if (params.msgType === 'image') {
    contentSnippet = contentSnippet ? `Photo: ${contentSnippet}` : 'Sent a photo';
  } else if (params.msgType === 'video') {
    contentSnippet = contentSnippet ? `Video: ${contentSnippet}` : 'Sent a video';
  } else if (params.msgType === 'file') {
    const fname = (params.mediaName || '').trim();
    contentSnippet = fname ? `Document: ${fname}` : contentSnippet || 'Sent a document';
  } else if (!contentSnippet) {
    contentSnippet = 'New message';
  }

  let finalBody = contentSnippet;
  if (isGroup) {
    if (params.isMention) {
      finalBody = `${sender} mentioned you: ${contentSnippet}`;
    } else if (params.isReply) {
      finalBody = `${sender} replied: ${contentSnippet}`;
    } else {
      finalBody = `${sender}: ${contentSnippet}`;
    }
  } else if (params.isReply) {
    finalBody = `Replied: ${contentSnippet}`;
  }

  return {
    title: headerTitle.slice(0, 120),
    body: finalBody.slice(0, 240),
    avatarUrl: params.senderAvatarUrl || null,
    senderLabel: sender,
    suppressPreview: false,
    hideSender: false,
  };
}

function parseMetaJson(raw: string | null | undefined): NotificationMeta {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as NotificationMeta;
    }
  } catch {
    // Ignore malformed metadata
  }
  return {};
}

function inferDefaultTarget(row: NotificationDbRow, category: NotificationCategory, meta: NotificationMeta) {
  let targetType = meta.targetType || null;
  let targetId = meta.targetId || null;
  if (!targetType) {
    if (category === 'missed_calls' || row.type === 'missed_call') {
      targetType = 'calls';
    } else if (category === 'family_guard' || row.type.startsWith('family_')) {
      targetType = 'family';
    } else if (row.type === 'privacy_alert') {
      targetType = 'privacy';
    } else if (category === 'security' || row.type === 'security' || row.type.startsWith('security_')) {
      targetType = 'security';
    } else if (row.type === 'group_invite') {
      targetType = 'group_invites';
      targetId = row.group_id;
    } else if (row.group_id) {
      targetType = 'group';
      targetId = row.group_id;
    } else if (category === 'messages' || category === 'voice_messages') {
      targetType = meta.isHiddenChat ? 'hidden_chats' : 'chat';
      targetId = meta.isHiddenChat ? null : row.related_user_id;
    } else if (row.type === 'story_new') {
      targetType = 'stories';
      targetId = row.related_user_id;
    } else if (row.related_user_id) {
      targetType = 'profile';
      targetId = row.related_user_id;
    } else {
      targetType = 'notifications';
    }
  }
  return { targetType, targetId };
}

export function mapNotificationRowToDto(row: NotificationDbRow): AppNotificationDto {
  const category = normalizeNotificationCategory(row.type, row.category);
  const meta = parseMetaJson(row.meta_json);
  const { targetType, targetId } = inferDefaultTarget(row, category, meta);
  return {
    id: row.id,
    type: row.type,
    category,
    title: row.title,
    body: row.body,
    relatedUserId: row.related_user_id || null,
    groupId: row.group_id || null,
    sessionId: row.session_id || null,
    avatarUrl: row.avatar_url || null,
    senderName: row.sender_name || null,
    targetType,
    targetId,
    meta,
    isRead: Boolean(row.is_read),
    createdAt: Number(row.created_at) || 0,
  };
}

export function createAppNotification(params: {
  userId: string;
  type: string;
  category?: NotificationCategory;
  title: string;
  body: string;
  relatedUserId?: string | null;
  groupId?: string | null;
  sessionId?: string | null;
  avatarUrl?: string | null;
  senderName?: string | null;
  dedupKey?: string | null;
  meta?: NotificationMeta;
  createdAt?: number;
  emitRealtimeEvent?: boolean;
}): AppNotificationDto | null {
  const now = params.createdAt ?? Date.now();
  const category = normalizeNotificationCategory(params.type, params.category);
  const dedupKey = params.dedupKey ? params.dedupKey.trim().slice(0, 180) : null;
  const id = crypto.randomUUID();
  const title = params.title.trim().slice(0, 140) || 'Notification';
  const body = params.body.trim().slice(0, 360) || '';
  const metaJson = JSON.stringify(params.meta || {});

  const info = db
    .prepare(
      `INSERT OR IGNORE INTO notifications (
         id, user_id, type, category, title, body, related_user_id, group_id, session_id,
         dedup_key, avatar_url, sender_name, meta_json, is_read, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .run(
      id,
      params.userId,
      params.type,
      category,
      title,
      body,
      params.relatedUserId || null,
      params.groupId || null,
      params.sessionId || null,
      dedupKey,
      params.avatarUrl || null,
      params.senderName ? params.senderName.trim().slice(0, 80) : null,
      metaJson,
      now
    );

  if (Number(info?.changes || 0) === 0) {
    return null;
  }

  const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id) as
    | NotificationDbRow
    | undefined;
  const dto = row ? mapNotificationRowToDto(row) : null;

  if (dto && emitRealtime && params.emitRealtimeEvent !== false) {
    emitRealtime(params.userId, {
      type: 'notification:new',
      notification: dto,
      dedupKey: dedupKey || `notif:${dto.id}`,
      openTargetType: dto.targetType,
      openTargetId: dto.targetId,
    });
    emitRealtime(params.userId, { type: 'notifications:refresh' });
  }

  return dto;
}

export function listNotificationsForUser(
  userId: string,
  options?: {
    category?: string | null;
    q?: string | null;
    limit?: number;
  }
) {
  const rawCat = (options?.category || '').trim();
  const filterCategory = NOTIFICATION_CATEGORIES.includes(rawCat as NotificationCategory)
    ? (rawCat as NotificationCategory)
    : null;
  const search = (options?.q || '').trim().toLowerCase();
  const limit = Math.min(200, Math.max(1, Number(options?.limit) || 100));

  let rows: NotificationDbRow[];
  if (filterCategory && search) {
    const like = `%${search}%`;
    rows = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ? AND category = ?
           AND (LOWER(title) LIKE ? OR LOWER(body) LIKE ? OR LOWER(COALESCE(sender_name, '')) LIKE ?)
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(userId, filterCategory, like, like, like, limit) as unknown as NotificationDbRow[];
  } else if (filterCategory) {
    rows = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ? AND category = ?
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(userId, filterCategory, limit) as unknown as NotificationDbRow[];
  } else if (search) {
    const like = `%${search}%`;
    rows = db
      .prepare(
        `SELECT * FROM notifications
         WHERE user_id = ?
           AND (LOWER(title) LIKE ? OR LOWER(body) LIKE ? OR LOWER(COALESCE(sender_name, '')) LIKE ?)
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(userId, like, like, like, limit) as unknown as NotificationDbRow[];
  } else {
    rows = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(userId, limit) as unknown as NotificationDbRow[];
  }

  const countRows = db
    .prepare(
      `SELECT category, COUNT(*) AS total, SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END) AS unread
       FROM notifications WHERE user_id = ? GROUP BY category`
    )
    .all(userId) as Array<{ category: string; total: number; unread: number }>;

  const categoryCounts: Record<'all' | NotificationCategory, number> = {
    all: 0,
    messages: 0,
    voice_messages: 0,
    missed_calls: 0,
    groups: 0,
    family_guard: 0,
    security: 0,
    account: 0,
  };
  const unreadByCategory: Record<'all' | NotificationCategory, number> = {
    all: 0,
    messages: 0,
    voice_messages: 0,
    missed_calls: 0,
    groups: 0,
    family_guard: 0,
    security: 0,
    account: 0,
  };

  for (const r of countRows) {
    const cat = NOTIFICATION_CATEGORIES.includes(r.category as NotificationCategory)
      ? (r.category as NotificationCategory)
      : 'account';
    const tot = Number(r.total) || 0;
    const un = Number(r.unread) || 0;
    categoryCounts[cat] += tot;
    categoryCounts.all += tot;
    unreadByCategory[cat] += un;
    unreadByCategory.all += un;
  }

  return {
    notifications: rows.map(mapNotificationRowToDto),
    unreadCount: unreadByCategory.all,
    categoryCounts,
    unreadByCategory,
  };
}
