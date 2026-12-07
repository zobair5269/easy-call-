import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_DIR, db, isBlockedBetween, UPLOAD_DIR } from './db.ts';
import { getHiddenPeerIdSet, isChatHiddenByUser } from './privacy.ts';
import {
  createSignedMediaToken,
  detectAudioMimeFromMagicBytes,
  detectImageMimeFromMagicBytes,
  detectVideoMimeFromMagicBytes,
  resolveSafeUploadPath,
  sanitizeUploadFileName,
  validateSafeChatDocument,
} from './security.ts';

export type AutoDownloadRule = 'wifi_mobile' | 'wifi' | 'never';
export type UploadQuality = 'original' | 'standard' | 'data_saver';
export type MediaGalleryCategory = 'photos' | 'videos' | 'documents' | 'voice';

export interface StorageDataSettingsDto {
  autoPhotos: AutoDownloadRule;
  autoVideos: AutoDownloadRule;
  autoDocuments: AutoDownloadRule;
  autoVoice: AutoDownloadRule;
  lowDataMode: boolean;
  uploadQuality: UploadQuality;
  updatedAt: number;
}

export interface DataUsageSummaryDto {
  mobileBytes: number;
  wifiBytes: number;
  mediaUploadBytes: number;
  mediaDownloadBytes: number;
  otherBytes: number;
  totalBytes: number;
  resetAt: number;
  updatedAt: number;
  trackingNote: string;
}

export interface MediaGalleryItemDto {
  id: string;
  messageId: string;
  uploadId: string | null;
  category: MediaGalleryCategory;
  msgType: 'image' | 'video' | 'audio' | 'file';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  mediaUrl: string;
  body: string;
  senderId: string;
  senderName: string;
  conversationType: 'direct' | 'group';
  conversationId: string;
  conversationTitle: string;
  isHiddenChat: boolean;
  createdAt: number;
  mine: boolean;
  canDeleteForEveryone: boolean;
}

export interface ChatBackupDto {
  id: string;
  status: 'in_progress' | 'completed' | 'failed';
  includeText: boolean;
  includePhotos: boolean;
  includeVideos: boolean;
  includeDocuments: boolean;
  includeVoice: boolean;
  messageCount: number;
  mediaCount: number;
  sizeBytes: number;
  fileName: string;
  errorMessage: string;
  createdAt: number;
  completedAt: number | null;
  lastRestoredAt: number | null;
}

export function resolveSafeBackupPath(fileName: string): string | null {
  if (!fileName) return null;
  const safeBase = path.basename(fileName);
  if (!safeBase || safeBase !== fileName) return null;
  const resolved = path.resolve(BACKUP_DIR, safeBase);
  if (!resolved.startsWith(BACKUP_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function normalizeAutoRule(val: unknown, fallback: AutoDownloadRule): AutoDownloadRule {
  if (val === 'wifi_mobile' || val === 'wifi' || val === 'never') {
    return val;
  }
  return fallback;
}

function normalizeUploadQuality(val: unknown, fallback: UploadQuality): UploadQuality {
  if (val === 'original' || val === 'standard' || val === 'data_saver') {
    return val;
  }
  return fallback;
}

export function ensureStorageSettingsRow(userId: string) {
  const existing = db
    .prepare('SELECT * FROM user_storage_settings WHERE user_id = ?')
    .get(userId) as
    | {
        user_id: string;
        auto_photos: string;
        auto_videos: string;
        auto_documents: string;
        auto_voice: string;
        low_data_mode: number;
        upload_quality: string;
        updated_at: number;
      }
    | undefined;
  if (existing) return existing;

  const userRow = db
    .prepare('SELECT data_saver FROM users WHERE id = ?')
    .get(userId) as { data_saver?: number } | undefined;
  const legacyDataSaver = userRow ? Boolean(userRow.data_saver) : false;
  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO user_storage_settings (
      user_id, auto_photos, auto_videos, auto_documents, auto_voice, low_data_mode, upload_quality, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    userId,
    legacyDataSaver ? 'wifi' : 'wifi_mobile',
    'wifi',
    legacyDataSaver ? 'never' : 'wifi',
    legacyDataSaver ? 'wifi' : 'wifi_mobile',
    legacyDataSaver ? 1 : 0,
    legacyDataSaver ? 'data_saver' : 'standard',
    now
  );

  return db
    .prepare('SELECT * FROM user_storage_settings WHERE user_id = ?')
    .get(userId) as {
    user_id: string;
    auto_photos: string;
    auto_videos: string;
    auto_documents: string;
    auto_voice: string;
    low_data_mode: number;
    upload_quality: string;
    updated_at: number;
  };
}

export function getStorageAndDataSettings(userId: string): StorageDataSettingsDto {
  const row = ensureStorageSettingsRow(userId);
  return {
    autoPhotos: normalizeAutoRule(row.auto_photos, 'wifi_mobile'),
    autoVideos: normalizeAutoRule(row.auto_videos, 'wifi'),
    autoDocuments: normalizeAutoRule(row.auto_documents, 'wifi'),
    autoVoice: normalizeAutoRule(row.auto_voice, 'wifi_mobile'),
    lowDataMode: Boolean(row.low_data_mode),
    uploadQuality: normalizeUploadQuality(row.upload_quality, 'standard'),
    updatedAt: Number(row.updated_at || 0),
  };
}

export function updateStorageAndDataSettings(
  userId: string,
  patch: Partial<StorageDataSettingsDto>
): StorageDataSettingsDto {
  const current = getStorageAndDataSettings(userId);
  const next: StorageDataSettingsDto = {
    autoPhotos:
      patch.autoPhotos !== undefined
        ? normalizeAutoRule(patch.autoPhotos, current.autoPhotos)
        : current.autoPhotos,
    autoVideos:
      patch.autoVideos !== undefined
        ? normalizeAutoRule(patch.autoVideos, current.autoVideos)
        : current.autoVideos,
    autoDocuments:
      patch.autoDocuments !== undefined
        ? normalizeAutoRule(patch.autoDocuments, current.autoDocuments)
        : current.autoDocuments,
    autoVoice:
      patch.autoVoice !== undefined
        ? normalizeAutoRule(patch.autoVoice, current.autoVoice)
        : current.autoVoice,
    lowDataMode:
      typeof patch.lowDataMode === 'boolean' ? patch.lowDataMode : current.lowDataMode,
    uploadQuality:
      patch.uploadQuality !== undefined
        ? normalizeUploadQuality(patch.uploadQuality, current.uploadQuality)
        : current.uploadQuality,
    updatedAt: Date.now(),
  };

  db.prepare(
    `UPDATE user_storage_settings
     SET auto_photos = ?, auto_videos = ?, auto_documents = ?, auto_voice = ?,
         low_data_mode = ?, upload_quality = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(
    next.autoPhotos,
    next.autoVideos,
    next.autoDocuments,
    next.autoVoice,
    next.lowDataMode ? 1 : 0,
    next.uploadQuality,
    next.updatedAt,
    userId
  );

  if (typeof patch.lowDataMode === 'boolean') {
    db.prepare('UPDATE users SET data_saver = ? WHERE id = ?').run(next.lowDataMode ? 1 : 0, userId);
  }

  return next;
}

export function ensureDataUsageRow(userId: string) {
  const existing = db
    .prepare('SELECT * FROM user_data_usage WHERE user_id = ?')
    .get(userId) as
    | {
        user_id: string;
        mobile_bytes: number;
        wifi_bytes: number;
        media_upload_bytes: number;
        media_download_bytes: number;
        other_bytes: number;
        reset_at: number;
        updated_at: number;
      }
    | undefined;
  if (existing) return existing;

  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO user_data_usage (
      user_id, mobile_bytes, wifi_bytes, media_upload_bytes, media_download_bytes, other_bytes, reset_at, updated_at
    ) VALUES (?, 0, 0, 0, 0, 0, ?, ?)`
  ).run(userId, now, now);

  return db
    .prepare('SELECT * FROM user_data_usage WHERE user_id = ?')
    .get(userId) as {
    user_id: string;
    mobile_bytes: number;
    wifi_bytes: number;
    media_upload_bytes: number;
    media_download_bytes: number;
    other_bytes: number;
    reset_at: number;
    updated_at: number;
  };
}

export function getDataUsageSummary(userId: string): DataUsageSummaryDto {
  const row = ensureDataUsageRow(userId);
  const mobileBytes = Number(row.mobile_bytes || 0);
  const wifiBytes = Number(row.wifi_bytes || 0);
  const mediaUploadBytes = Number(row.media_upload_bytes || 0);
  const mediaDownloadBytes = Number(row.media_download_bytes || 0);
  const otherBytes = Number(row.other_bytes || 0);
  return {
    mobileBytes,
    wifiBytes,
    mediaUploadBytes,
    mediaDownloadBytes,
    otherBytes,
    totalBytes: mediaUploadBytes + mediaDownloadBytes + otherBytes,
    resetAt: Number(row.reset_at || 0),
    updatedAt: Number(row.updated_at || 0),
    trackingNote:
      'Tracks real media uploads, downloads, and backup transfers made inside Easy Call. Web browsers may not always distinguish Wi-Fi from mobile data when hardware network metadata is restricted.',
  };
}

export function recordDataUsageBytes(
  userId: string,
  params: {
    bytes: number;
    category: 'media_upload' | 'media_download' | 'other';
    networkType?: 'wifi' | 'mobile' | 'unknown';
  }
): DataUsageSummaryDto {
  ensureDataUsageRow(userId);
  const safeBytes = Math.max(0, Math.min(500 * 1024 * 1024, Math.round(Number(params.bytes) || 0)));
  if (safeBytes === 0) {
    return getDataUsageSummary(userId);
  }
  const now = Date.now();
  const net = params.networkType === 'mobile' ? 'mobile' : params.networkType === 'wifi' ? 'wifi' : 'unknown';

  const addMobile = net === 'mobile' ? safeBytes : 0;
  const addWifi = net === 'wifi' ? safeBytes : 0;
  const addUp = params.category === 'media_upload' ? safeBytes : 0;
  const addDown = params.category === 'media_download' ? safeBytes : 0;
  const addOther = params.category === 'other' ? safeBytes : 0;

  db.prepare(
    `UPDATE user_data_usage
     SET mobile_bytes = mobile_bytes + ?,
         wifi_bytes = wifi_bytes + ?,
         media_upload_bytes = media_upload_bytes + ?,
         media_download_bytes = media_download_bytes + ?,
         other_bytes = other_bytes + ?,
         updated_at = ?
     WHERE user_id = ?`
  ).run(addMobile, addWifi, addUp, addDown, addOther, now, userId);

  return getDataUsageSummary(userId);
}

export function resetDataUsageStats(userId: string): DataUsageSummaryDto {
  ensureDataUsageRow(userId);
  const now = Date.now();
  db.prepare(
    `UPDATE user_data_usage
     SET mobile_bytes = 0,
         wifi_bytes = 0,
         media_upload_bytes = 0,
         media_download_bytes = 0,
         other_bytes = 0,
         reset_at = ?,
         updated_at = ?
     WHERE user_id = ?`
  ).run(now, now, userId);
  return getDataUsageSummary(userId);
}

interface RawMediaMsgRow {
  id: string;
  sender_id: string;
  receiver_id: string;
  group_id: string | null;
  body: string;
  image_id: string | null;
  msg_type: string | null;
  media_upload_id: string | null;
  media_mime: string | null;
  media_name: string | null;
  media_size: number;
  media_duration_sec: number;
  created_at: number;
  upload_mime: string | null;
  upload_file_name: string | null;
  upload_size_bytes: number | null;
  sender_name: string | null;
  sender_phone: string | null;
  receiver_name: string | null;
  receiver_phone: string | null;
  group_name: string | null;
  my_group_role: string | null;
}

function mapCategory(msgType: string): MediaGalleryCategory | null {
  if (msgType === 'image') return 'photos';
  if (msgType === 'video') return 'videos';
  if (msgType === 'audio') return 'voice';
  if (msgType === 'file') return 'documents';
  return null;
}

export function listAuthorizedMediaForUser(
  viewerId: string,
  opts: {
    category?: 'all' | MediaGalleryCategory;
    conversationType?: 'direct' | 'group';
    conversationId?: string;
    q?: string;
    sort?: 'date_desc' | 'size_desc';
    minSizeBytes?: number;
    includeHiddenChats?: boolean;
    hiddenUnlocked?: boolean;
    limit?: number;
    offset?: number;
  } = {}
): {
  locked?: boolean;
  items: MediaGalleryItemDto[];
  counts: { all: number; photos: number; videos: number; documents: number; voice: number };
  sizes: { totalBytes: number; photosBytes: number; videosBytes: number; documentsBytes: number; voiceBytes: number };
  conversations: Array<{
    conversationType: 'direct' | 'group';
    conversationId: string;
    conversationTitle: string;
    itemCount: number;
  }>;
} {
  if (opts.conversationType === 'direct' && opts.conversationId) {
    if (isChatHiddenByUser(viewerId, opts.conversationId) && !opts.hiddenUnlocked) {
      return {
        locked: true,
        items: [],
        counts: { all: 0, photos: 0, videos: 0, documents: 0, voice: 0 },
        sizes: { totalBytes: 0, photosBytes: 0, videosBytes: 0, documentsBytes: 0, voiceBytes: 0 },
        conversations: [],
      };
    }
    if (isBlockedBetween(viewerId, opts.conversationId)) {
      return {
        items: [],
        counts: { all: 0, photos: 0, videos: 0, documents: 0, voice: 0 },
        sizes: { totalBytes: 0, photosBytes: 0, videosBytes: 0, documentsBytes: 0, voiceBytes: 0 },
        conversations: [],
      };
    }
  }

  if (opts.conversationType === 'group' && opts.conversationId) {
    const member = db
      .prepare('SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?')
      .get(opts.conversationId, viewerId);
    if (!member) {
      return {
        items: [],
        counts: { all: 0, photos: 0, videos: 0, documents: 0, voice: 0 },
        sizes: { totalBytes: 0, photosBytes: 0, videosBytes: 0, documentsBytes: 0, voiceBytes: 0 },
        conversations: [],
      };
    }
  }

  const hiddenPeerIds = getHiddenPeerIdSet(viewerId);
  const allowHidden = Boolean(opts.includeHiddenChats && opts.hiddenUnlocked);

  const rows = db
    .prepare(
      `SELECT m.id, m.sender_id, m.receiver_id, m.group_id, m.body, m.image_id, m.msg_type,
              m.media_upload_id, m.media_mime, m.media_name, m.media_size, m.media_duration_sec, m.created_at,
              u.mime_type AS upload_mime, u.file_name AS upload_file_name, u.size_bytes AS upload_size_bytes,
              su.display_name AS sender_name, su.phone_e164 AS sender_phone,
              ru.display_name AS receiver_name, ru.phone_e164 AS receiver_phone,
              cg.name AS group_name, gm.role AS my_group_role
       FROM messages m
       LEFT JOIN uploads u ON u.id = COALESCE(m.media_upload_id, m.image_id)
       LEFT JOIN users su ON su.id = m.sender_id
       LEFT JOIN users ru ON ru.id = m.receiver_id
       LEFT JOIN chat_groups cg ON cg.id = m.group_id
       LEFT JOIN chat_group_members gm ON gm.group_id = m.group_id AND gm.user_id = ?
       WHERE m.deleted_for_everyone_at IS NULL
         AND COALESCE(m.media_upload_id, m.image_id) IS NOT NULL
         AND NOT EXISTS (
           SELECT 1 FROM message_hidden mh WHERE mh.message_id = m.id AND mh.user_id = ?
         )
         AND (
           (m.group_id IS NULL AND (m.sender_id = ? OR m.receiver_id = ?))
           OR (m.group_id IS NOT NULL AND gm.user_id IS NOT NULL)
         )
       ORDER BY m.created_at DESC`
    )
    .all(viewerId, viewerId, viewerId, viewerId) as unknown as RawMediaMsgRow[];

  const blockedCache = new Map<string, boolean>();
  const allAuthorized: MediaGalleryItemDto[] = [];
  const convMap = new Map<
    string,
    { conversationType: 'direct' | 'group'; conversationId: string; conversationTitle: string; itemCount: number }
  >();

  for (const r of rows) {
    const uploadId = r.media_upload_id || r.image_id;
    if (!uploadId) continue;

    const rawType = (r.msg_type || (r.image_id ? 'image' : '')).toLowerCase();
    const msgType: 'image' | 'video' | 'audio' | 'file' =
      rawType === 'image' || rawType === 'video' || rawType === 'audio' || rawType === 'file'
        ? rawType
        : 'file';
    const category = mapCategory(msgType);
    if (!category) continue;

    const isGroup = Boolean(r.group_id);
    const conversationType: 'direct' | 'group' = isGroup ? 'group' : 'direct';
    const conversationId = isGroup
      ? r.group_id!
      : r.sender_id === viewerId
        ? r.receiver_id
        : r.sender_id;

    let isHiddenChat = false;
    if (!isGroup) {
      let blocked = blockedCache.get(conversationId);
      if (blocked === undefined) {
        blocked = isBlockedBetween(viewerId, conversationId);
        blockedCache.set(conversationId, blocked);
      }
      if (blocked) continue;
      isHiddenChat = hiddenPeerIds.has(conversationId);
      if (isHiddenChat && !(allowHidden || (opts.conversationType === 'direct' && opts.conversationId === conversationId && opts.hiddenUnlocked))) {
        continue;
      }
    }

    if (opts.conversationType && opts.conversationType !== conversationType) continue;
    if (opts.conversationId && opts.conversationId !== conversationId) continue;

    const conversationTitle = isGroup
      ? r.group_name || 'Group Chat'
      : r.sender_id === viewerId
        ? r.receiver_name || r.receiver_phone || 'Contact'
        : r.sender_name || r.sender_phone || 'Contact';

    const convKey = `${conversationType}:${conversationId}`;
    const prevConv = convMap.get(convKey);
    if (prevConv) {
      prevConv.itemCount += 1;
    } else {
      convMap.set(convKey, {
        conversationType,
        conversationId,
        conversationTitle,
        itemCount: 1,
      });
    }

    let sizeBytes = Number(r.media_size || r.upload_size_bytes || 0);
    if (sizeBytes <= 0 && r.upload_file_name) {
      const safePath = resolveSafeUploadPath(r.upload_file_name);
      if (safePath && fs.existsSync(safePath)) {
        try {
          sizeBytes = fs.statSync(safePath).size;
        } catch {
          // Ignore stat error
        }
      }
    }

    const mimeType = r.media_mime || r.upload_mime || 'application/octet-stream';
    const fallbackName =
      msgType === 'image'
        ? 'photo.jpg'
        : msgType === 'video'
          ? 'video.mp4'
          : msgType === 'audio'
            ? 'voice-note.webm'
            : 'document';
    const fileName = r.media_name || fallbackName;
    const mt = createSignedMediaToken(uploadId, viewerId);
    const mine = r.sender_id === viewerId;
    const isGroupAdmin = r.my_group_role === 'owner' || r.my_group_role === 'admin';

    allAuthorized.push({
      id: r.id,
      messageId: r.id,
      uploadId,
      category,
      msgType,
      fileName,
      mimeType,
      sizeBytes,
      durationSec: Number(r.media_duration_sec || 0),
      mediaUrl: `/api/uploads/${uploadId}?mt=${encodeURIComponent(mt)}`,
      body: r.body || '',
      senderId: r.sender_id,
      senderName: mine ? 'You' : r.sender_name || r.sender_phone || 'Member',
      conversationType,
      conversationId,
      conversationTitle,
      isHiddenChat,
      createdAt: Number(r.created_at || 0),
      mine,
      canDeleteForEveryone: mine || (isGroup && isGroupAdmin),
    });
  }

  const counts = {
    all: allAuthorized.length,
    photos: 0,
    videos: 0,
    documents: 0,
    voice: 0,
  };
  const sizes = {
    totalBytes: 0,
    photosBytes: 0,
    videosBytes: 0,
    documentsBytes: 0,
    voiceBytes: 0,
  };

  for (const item of allAuthorized) {
    sizes.totalBytes += item.sizeBytes;
    if (item.category === 'photos') {
      counts.photos += 1;
      sizes.photosBytes += item.sizeBytes;
    } else if (item.category === 'videos') {
      counts.videos += 1;
      sizes.videosBytes += item.sizeBytes;
    } else if (item.category === 'documents') {
      counts.documents += 1;
      sizes.documentsBytes += item.sizeBytes;
    } else if (item.category === 'voice') {
      counts.voice += 1;
      sizes.voiceBytes += item.sizeBytes;
    }
  }

  let filtered = allAuthorized;
  if (opts.category && opts.category !== 'all') {
    filtered = filtered.filter((item) => item.category === opts.category);
  }
  if (opts.minSizeBytes && opts.minSizeBytes > 0) {
    filtered = filtered.filter((item) => item.sizeBytes >= opts.minSizeBytes!);
  }
  if (opts.q && opts.q.trim()) {
    const q = opts.q.trim().toLowerCase();
    filtered = filtered.filter(
      (item) =>
        item.fileName.toLowerCase().includes(q) ||
        item.conversationTitle.toLowerCase().includes(q) ||
        item.senderName.toLowerCase().includes(q) ||
        item.body.toLowerCase().includes(q)
    );
  }

  if (opts.sort === 'size_desc') {
    filtered = [...filtered].sort((a, b) => b.sizeBytes - a.sizeBytes || b.createdAt - a.createdAt);
  }

  const offset = Math.max(0, Math.floor(opts.offset || 0));
  const limit = Math.max(1, Math.min(250, Math.floor(opts.limit || 120)));
  const sliced = filtered.slice(offset, offset + limit);

  return {
    items: sliced,
    counts,
    sizes,
    conversations: Array.from(convMap.values()).sort((a, b) => b.itemCount - a.itemCount),
  };
}

export function getServerStorageSummary(viewerId: string, hiddenUnlocked = false) {
  const gallery = listAuthorizedMediaForUser(viewerId, {
    sort: 'size_desc',
    limit: 25,
    includeHiddenChats: hiddenUnlocked,
    hiddenUnlocked,
  });

  const ownSpecialRow = db
    .prepare(
      `SELECT COALESCE(SUM(size_bytes), 0) AS total_bytes
       FROM uploads
       WHERE owner_id = ? AND purpose IN ('avatar', 'wallpaper', 'group_avatar', 'story', 'story_video')`
    )
    .get(viewerId) as { total_bytes?: number } | undefined;

  const backupStatsRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt, COALESCE(SUM(size_bytes), 0) AS total_bytes
       FROM chat_backups
       WHERE owner_id = ? AND status = 'completed'`
    )
    .get(viewerId) as { cnt?: number; total_bytes?: number } | undefined;

  const profileAndWallpaperBytes = Number(ownSpecialRow?.total_bytes || 0);
  const backupBytes = Number(backupStatsRow?.total_bytes || 0);
  const backupCount = Number(backupStatsRow?.cnt || 0);

  return {
    totalBytes: gallery.sizes.totalBytes + profileAndWallpaperBytes + backupBytes,
    photosBytes: gallery.sizes.photosBytes,
    videosBytes: gallery.sizes.videosBytes,
    documentsBytes: gallery.sizes.documentsBytes,
    voiceBytes: gallery.sizes.voiceBytes,
    profileAndWallpaperBytes,
    backupBytes,
    backupCount,
    itemCount: gallery.counts.all,
    largeFiles: gallery.items,
  };
}

function mapBackupRow(row: {
  id: string;
  status: string;
  include_text: number;
  include_photos: number;
  include_videos: number;
  include_documents: number;
  include_voice: number;
  message_count: number;
  media_count: number;
  size_bytes: number;
  file_name: string;
  error_message: string;
  created_at: number;
  completed_at: number | null;
  last_restored_at: number | null;
}): ChatBackupDto {
  return {
    id: row.id,
    status:
      row.status === 'in_progress' || row.status === 'failed' ? row.status : 'completed',
    includeText: Boolean(row.include_text),
    includePhotos: Boolean(row.include_photos),
    includeVideos: Boolean(row.include_videos),
    includeDocuments: Boolean(row.include_documents),
    includeVoice: Boolean(row.include_voice),
    messageCount: Number(row.message_count || 0),
    mediaCount: Number(row.media_count || 0),
    sizeBytes: Number(row.size_bytes || 0),
    fileName: row.file_name || '',
    errorMessage: row.error_message || '',
    createdAt: Number(row.created_at || 0),
    completedAt: row.completed_at ? Number(row.completed_at) : null,
    lastRestoredAt: row.last_restored_at ? Number(row.last_restored_at) : null,
  };
}

export function listUserBackups(ownerId: string): ChatBackupDto[] {
  const rows = db
    .prepare('SELECT * FROM chat_backups WHERE owner_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(ownerId) as unknown as Array<Parameters<typeof mapBackupRow>[0]>;
  return rows.map(mapBackupRow);
}

interface BackupMediaBlobEntry {
  uploadId: string;
  mimeType: string;
  storedFileName: string;
  sizeBytes: number;
  purpose: string;
  base64: string;
}

interface BackupMessageRecord {
  id: string;
  senderId: string;
  receiverId: string;
  groupId: string | null;
  clientMsgId: string | null;
  msgType: string;
  systemEvent: string | null;
  body: string;
  imageId: string | null;
  mediaUploadId: string | null;
  mediaMime: string | null;
  mediaName: string | null;
  mediaSize: number;
  mediaDurationSec: number;
  replyToId: string | null;
  forwardedFromId: string | null;
  editedAt: number | null;
  createdAt: number;
}

interface EasyCallBackupArchive {
  format: 'easycall-backup-v1';
  backupId: string;
  ownerId: string;
  ownerPhoneE164: string;
  ownerDisplayName: string;
  createdAt: number;
  options: {
    includeText: boolean;
    includePhotos: boolean;
    includeVideos: boolean;
    includeDocuments: boolean;
    includeVoice: boolean;
  };
  messages: BackupMessageRecord[];
  mediaBlobs: BackupMediaBlobEntry[];
}

const MAX_BACKUP_MEDIA_BUDGET_BYTES = 45 * 1024 * 1024;

export function createChatBackupForUser(
  ownerId: string,
  opts: {
    includeText?: boolean;
    includePhotos?: boolean;
    includeVideos?: boolean;
    includeDocuments?: boolean;
    includeVoice?: boolean;
    includeHiddenChats?: boolean;
    hiddenUnlocked?: boolean;
  }
): ChatBackupDto {
  const includeText = opts.includeText !== false;
  const includePhotos = opts.includePhotos !== false;
  const includeVideos = Boolean(opts.includeVideos);
  const includeDocuments = opts.includeDocuments !== false;
  const includeVoice = opts.includeVoice !== false;

  if (!includeText && !includePhotos && !includeVideos && !includeDocuments && !includeVoice) {
    throw new Error('Select at least one data type to include in your backup.');
  }

  const userRow = db
    .prepare('SELECT id, phone_e164, display_name FROM users WHERE id = ?')
    .get(ownerId) as { id: string; phone_e164: string; display_name: string } | undefined;
  if (!userRow) {
    throw new Error('Account not found.');
  }

  const backupId = crypto.randomUUID();
  const createdAt = Date.now();
  const safeStamp = new Date(createdAt).toISOString().slice(0, 10);
  const fileName = `easycall-backup-${safeStamp}-${backupId.slice(0, 8)}.ecbak`;
  const safePath = resolveSafeBackupPath(fileName);
  if (!safePath) {
    throw new Error('Backup storage path validation failed.');
  }

  db.prepare(
    `INSERT INTO chat_backups (
      id, owner_id, status, include_text, include_photos, include_videos, include_documents, include_voice,
      message_count, media_count, size_bytes, file_name, error_message, created_at
    ) VALUES (?, ?, 'in_progress', ?, ?, ?, ?, ?, 0, 0, 0, ?, '', ?)`
  ).run(
    backupId,
    ownerId,
    includeText ? 1 : 0,
    includePhotos ? 1 : 0,
    includeVideos ? 1 : 0,
    includeDocuments ? 1 : 0,
    includeVoice ? 1 : 0,
    fileName,
    createdAt
  );

  try {
    const hiddenPeerIds = getHiddenPeerIdSet(ownerId);
    const allowHidden = Boolean(opts.includeHiddenChats && opts.hiddenUnlocked);

    const msgRows = db
      .prepare(
        `SELECT m.id, m.sender_id, m.receiver_id, m.group_id, m.client_msg_id,
                m.msg_type, m.system_event, m.body, m.image_id, m.media_upload_id,
                m.media_mime, m.media_name, m.media_size, m.media_duration_sec,
                m.reply_to_id, m.forwarded_from_id, m.edited_at, m.created_at
         FROM messages m
         WHERE m.deleted_for_everyone_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM message_hidden mh WHERE mh.message_id = m.id AND mh.user_id = ?
           )
           AND (
             (m.group_id IS NULL AND (m.sender_id = ? OR m.receiver_id = ?))
             OR (m.group_id IS NOT NULL AND EXISTS (
               SELECT 1 FROM chat_group_members gm WHERE gm.group_id = m.group_id AND gm.user_id = ?
             ))
           )
         ORDER BY m.created_at ASC`
      )
      .all(ownerId, ownerId, ownerId, ownerId) as unknown as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      group_id: string | null;
      client_msg_id: string | null;
      msg_type: string | null;
      system_event: string | null;
      body: string;
      image_id: string | null;
      media_upload_id: string | null;
      media_mime: string | null;
      media_name: string | null;
      media_size: number;
      media_duration_sec: number;
      reply_to_id: string | null;
      forwarded_from_id: string | null;
      edited_at: number | null;
      created_at: number;
    }>;

    const messages: BackupMessageRecord[] = [];
    const wantedUploadIds = new Set<string>();

    for (const r of msgRows) {
      if (!r.group_id) {
        const peerId = r.sender_id === ownerId ? r.receiver_id : r.sender_id;
        if (hiddenPeerIds.has(peerId) && !allowHidden) {
          continue;
        }
      }

      const rawType = (r.msg_type || (r.image_id ? 'image' : 'text')).toLowerCase();
      const uploadId = r.media_upload_id || r.image_id;
      const shouldInclude =
        (rawType === 'text' || rawType === 'system')
          ? includeText
          : rawType === 'image'
            ? includePhotos
            : rawType === 'video'
              ? includeVideos
              : rawType === 'file'
                ? includeDocuments
                : rawType === 'audio'
                  ? includeVoice
                  : includeText;

      if (!shouldInclude) continue;

      messages.push({
        id: r.id,
        senderId: r.sender_id,
        receiverId: r.receiver_id,
        groupId: r.group_id,
        clientMsgId: r.client_msg_id,
        msgType: rawType,
        systemEvent: r.system_event,
        body: r.body || '',
        imageId: r.image_id,
        mediaUploadId: r.media_upload_id,
        mediaMime: r.media_mime,
        mediaName: r.media_name,
        mediaSize: Number(r.media_size || 0),
        mediaDurationSec: Number(r.media_duration_sec || 0),
        replyToId: r.reply_to_id,
        forwardedFromId: r.forwarded_from_id,
        editedAt: r.edited_at ? Number(r.edited_at) : null,
        createdAt: Number(r.created_at || 0),
      });

      if (uploadId) {
        wantedUploadIds.add(uploadId);
      }
    }

    const mediaBlobs: BackupMediaBlobEntry[] = [];
    let mediaBytesAccum = 0;

    if (wantedUploadIds.size > 0) {
      const stmt = db.prepare(
        'SELECT id, mime_type, file_name, size_bytes, purpose FROM uploads WHERE id = ?'
      );
      for (const uid of wantedUploadIds) {
        const uRow = stmt.get(uid) as
          | {
              id: string;
              mime_type: string;
              file_name: string;
              size_bytes: number;
              purpose: string;
            }
          | undefined;
        if (!uRow) continue;
        const safeMediaPath = resolveSafeUploadPath(uRow.file_name);
        if (!safeMediaPath || !fs.existsSync(safeMediaPath)) continue;
        const buf = fs.readFileSync(safeMediaPath);
        if (mediaBytesAccum + buf.length > MAX_BACKUP_MEDIA_BUDGET_BYTES) {
          continue;
        }
        mediaBytesAccum += buf.length;
        mediaBlobs.push({
          uploadId: uRow.id,
          mimeType: uRow.mime_type,
          storedFileName: uRow.file_name,
          sizeBytes: buf.length,
          purpose: uRow.purpose,
          base64: buf.toString('base64'),
        });
      }
    }

    // Security guarantee: backup archive contains ZERO password hashes, PINs, OTP secrets, or session tokens.
    const archive: EasyCallBackupArchive = {
      format: 'easycall-backup-v1',
      backupId,
      ownerId: userRow.id,
      ownerPhoneE164: userRow.phone_e164,
      ownerDisplayName: userRow.display_name || userRow.phone_e164,
      createdAt,
      options: {
        includeText,
        includePhotos,
        includeVideos,
        includeDocuments,
        includeVoice,
      },
      messages,
      mediaBlobs,
    };

    const jsonBuf = Buffer.from(JSON.stringify(archive), 'utf8');
    fs.writeFileSync(safePath, jsonBuf);
    const completedAt = Date.now();

    db.prepare(
      `UPDATE chat_backups
       SET status = 'completed',
           message_count = ?,
           media_count = ?,
           size_bytes = ?,
           completed_at = ?
       WHERE id = ? AND owner_id = ?`
    ).run(messages.length, mediaBlobs.length, jsonBuf.length, completedAt, backupId, ownerId);

    const updated = db
      .prepare('SELECT * FROM chat_backups WHERE id = ? AND owner_id = ?')
      .get(backupId, ownerId) as Parameters<typeof mapBackupRow>[0];
    return mapBackupRow(updated);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Backup creation failed.';
    db.prepare(
      `UPDATE chat_backups SET status = 'failed', error_message = ? WHERE id = ? AND owner_id = ?`
    ).run(errMsg.slice(0, 240), backupId, ownerId);
    throw err;
  }
}

export function getOwnedBackupDownloadInfo(
  ownerId: string,
  backupId: string
): { backup: ChatBackupDto; filePath: string } | null {
  const row = db
    .prepare('SELECT * FROM chat_backups WHERE id = ? AND owner_id = ?')
    .get(backupId, ownerId) as Parameters<typeof mapBackupRow>[0] | undefined;
  if (!row || row.status !== 'completed') return null;
  const safePath = resolveSafeBackupPath(row.file_name);
  if (!safePath || !fs.existsSync(safePath)) return null;
  return {
    backup: mapBackupRow(row),
    filePath: safePath,
  };
}

export function restoreChatBackupForUser(
  ownerId: string,
  backupId: string
): {
  ok: true;
  restoredMessages: number;
  restoredMedia: number;
  skippedMessages: number;
  backup: ChatBackupDto;
} {
  const info = getOwnedBackupDownloadInfo(ownerId, backupId);
  if (!info) {
    throw new Error('Backup not found or unavailable.');
  }

  let parsed: EasyCallBackupArchive;
  try {
    parsed = JSON.parse(fs.readFileSync(info.filePath, 'utf8')) as EasyCallBackupArchive;
  } catch {
    throw new Error('Backup archive file is corrupted or unreadable.');
  }

  if (parsed.format !== 'easycall-backup-v1' || parsed.ownerId !== ownerId) {
    throw new Error('This backup does not match your Easy Call account.');
  }

  let restoredMedia = 0;
  let restoredMessages = 0;
  let skippedMessages = 0;

  if (Array.isArray(parsed.mediaBlobs)) {
    const existingUpload = db.prepare('SELECT 1 FROM uploads WHERE id = ?');
    const insertUpload = db.prepare(
      `INSERT OR IGNORE INTO uploads (id, owner_id, mime_type, file_name, size_bytes, purpose, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );
    for (const blobEntry of parsed.mediaBlobs) {
      if (!blobEntry || typeof blobEntry.uploadId !== 'string' || typeof blobEntry.base64 !== 'string') {
        continue;
      }
      if (!/^[0-9a-f-]{36}$/i.test(blobEntry.uploadId)) continue;
      const safeName = sanitizeUploadFileName(blobEntry.storedFileName || `${blobEntry.uploadId}.bin`);
      const safeMediaPath = resolveSafeUploadPath(safeName);
      if (!safeMediaPath) continue;

      const buf = Buffer.from(blobEntry.base64, 'base64');
      if (buf.length === 0 || buf.length > 26 * 1024 * 1024) continue;

      const purpose = String(blobEntry.purpose || 'chat_file');
      let validated = false;
      if (purpose === 'chat_image' || purpose === 'chat') {
        validated = Boolean(detectImageMimeFromMagicBytes(buf));
      } else if (purpose === 'chat_video') {
        validated = Boolean(detectVideoMimeFromMagicBytes(buf));
      } else if (purpose === 'chat_audio') {
        validated = Boolean(detectAudioMimeFromMagicBytes(buf, blobEntry.mimeType || ''));
      } else if (purpose === 'chat_file') {
        validated = Boolean(validateSafeChatDocument(buf, safeName));
      }
      if (!validated) continue;

      if (!fs.existsSync(safeMediaPath)) {
        fs.writeFileSync(safeMediaPath, buf);
      }
      if (!existingUpload.get(blobEntry.uploadId)) {
        insertUpload.run(
          blobEntry.uploadId,
          ownerId,
          String(blobEntry.mimeType || 'application/octet-stream'),
          safeName,
          buf.length,
          purpose,
          parsed.createdAt || Date.now()
        );
        restoredMedia += 1;
      }
    }
  }

  if (Array.isArray(parsed.messages)) {
    const checkMsg = db.prepare('SELECT 1 FROM messages WHERE id = ?');
    const checkUser = db.prepare('SELECT 1 FROM users WHERE id = ?');
    const checkGroupMember = db.prepare(
      'SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?'
    );
    const insertMsg = db.prepare(
      `INSERT OR IGNORE INTO messages (
        id, sender_id, receiver_id, group_id, body, image_id, status, created_at,
        client_msg_id, msg_type, media_upload_id, media_mime, media_name, media_size,
        media_duration_sec, reply_to_id, forwarded_from_id, edited_at, system_event
      ) VALUES (?, ?, ?, ?, ?, ?, 'read', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const msg of parsed.messages) {
      if (!msg || typeof msg.id !== 'string' || typeof msg.senderId !== 'string') {
        skippedMessages += 1;
        continue;
      }
      const isParticipant = msg.groupId
        ? Boolean(checkGroupMember.get(msg.groupId, ownerId))
        : msg.senderId === ownerId || msg.receiverId === ownerId;
      if (!isParticipant) {
        skippedMessages += 1;
        continue;
      }
      if (checkMsg.get(msg.id)) {
        skippedMessages += 1;
        continue;
      }
      if (!checkUser.get(msg.senderId) || !checkUser.get(msg.receiverId)) {
        skippedMessages += 1;
        continue;
      }

      try {
        const res = insertMsg.run(
          msg.id,
          msg.senderId,
          msg.receiverId,
          msg.groupId || null,
          typeof msg.body === 'string' ? msg.body : '',
          msg.imageId || null,
          Number(msg.createdAt || Date.now()),
          msg.clientMsgId || null,
          msg.msgType || 'text',
          msg.mediaUploadId || null,
          msg.mediaMime || null,
          msg.mediaName || null,
          Number(msg.mediaSize || 0),
          Number(msg.mediaDurationSec || 0),
          msg.replyToId || null,
          msg.forwardedFromId || null,
          msg.editedAt ? Number(msg.editedAt) : null,
          msg.systemEvent || null
        );
        if (Number(res.changes || 0) > 0) {
          restoredMessages += 1;
        } else {
          skippedMessages += 1;
        }
      } catch {
        skippedMessages += 1;
      }
    }
  }

  const now = Date.now();
  db.prepare('UPDATE chat_backups SET last_restored_at = ? WHERE id = ? AND owner_id = ?').run(
    now,
    backupId,
    ownerId
  );

  const updatedRow = db
    .prepare('SELECT * FROM chat_backups WHERE id = ? AND owner_id = ?')
    .get(backupId, ownerId) as Parameters<typeof mapBackupRow>[0];

  return {
    ok: true,
    restoredMessages,
    restoredMedia,
    skippedMessages,
    backup: mapBackupRow(updatedRow),
  };
}

export function deleteUserBackup(ownerId: string, backupId: string): boolean {
  const row = db
    .prepare('SELECT file_name FROM chat_backups WHERE id = ? AND owner_id = ?')
    .get(backupId, ownerId) as { file_name?: string } | undefined;
  if (!row) return false;
  if (row.file_name) {
    const safePath = resolveSafeBackupPath(row.file_name);
    if (safePath && fs.existsSync(safePath)) {
      try {
        fs.unlinkSync(safePath);
      } catch {
        // Best-effort unlink
      }
    }
  }
  const res = db
    .prepare('DELETE FROM chat_backups WHERE id = ? AND owner_id = ?')
    .run(backupId, ownerId);
  return Number(res.changes || 0) > 0;
}

export function cleanupUserBackupFilesOnAccountDelete(ownerId: string): void {
  const rows = db
    .prepare('SELECT file_name FROM chat_backups WHERE owner_id = ?')
    .all(ownerId) as Array<{ file_name?: string }>;
  for (const r of rows) {
    if (!r.file_name) continue;
    const safePath = resolveSafeBackupPath(r.file_name);
    if (safePath && fs.existsSync(safePath)) {
      try {
        fs.unlinkSync(safePath);
      } catch {
        // Best-effort cleanup
      }
    }
  }
}

export function isAuthorizedUploadFileOnDisk(fileName: string): boolean {
  const p = path.resolve(UPLOAD_DIR, path.basename(fileName));
  return p.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(p);
}
