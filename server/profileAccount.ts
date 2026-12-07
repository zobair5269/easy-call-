import crypto from 'node:crypto';
import fs from 'node:fs';
import { db, type UserRow } from './db.ts';
import {
  generateOtpCode,
  hashOtp,
  normalizePhoneE164,
  resolveSafeUploadPath,
  verifyOtpHash,
  verifyPin,
} from './security.ts';
import { createAppNotification, getNotificationSettings } from './notifications.ts';
import { cleanupUserBackupFilesOnAccountDelete } from './mediaStorage.ts';
import { revokeAllSessionsForDeletedUser, rotateSessionTokenForId } from './session.ts';

export type ThemeMode = 'system' | 'light' | 'dark';
export type AccentColor = 'sky' | 'teal' | 'indigo' | 'emerald' | 'rose';
export type FontScale = 'small' | 'medium' | 'large';
export type WallpaperPreset = 'default' | 'ocean' | 'mint' | 'lavender' | 'sunset' | 'graphite';

export interface PersonalizationSettingsDto {
  themeMode: ThemeMode;
  accentColor: AccentColor;
  fontSize: FontScale;
  chatWallpaper: string;
  chatWallpaperType: 'preset' | 'image';
  updatedAt: number;
}

const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'support',
  'easycall',
  'easy_call',
  'system',
  'help',
  'security',
  'official',
  'root',
  'null',
  'undefined',
  'about',
  'settings',
  'profile',
  'account',
  'privacy',
  'family',
  'familyguard',
  'notifications',
  'groups',
  'calls',
  'chats',
  'contacts',
  'staff',
  'moderator',
  'mod',
  'owner',
  'all',
]);

const ALLOWED_THEMES = new Set<ThemeMode>(['system', 'light', 'dark']);
const ALLOWED_ACCENTS = new Set<AccentColor>(['sky', 'teal', 'indigo', 'emerald', 'rose']);
const ALLOWED_FONTS = new Set<FontScale>(['small', 'medium', 'large']);
const ALLOWED_WALLPAPERS = new Set<WallpaperPreset>([
  'default',
  'ocean',
  'mint',
  'lavender',
  'sunset',
  'graphite',
]);
const ALLOWED_LANGUAGES = new Set(['en', 'bn', 'ar']);

export function normalizeAppLanguage(raw: unknown, fallback = 'en'): string {
  if (typeof raw !== 'string') return fallback;
  const clean = raw.trim().toLowerCase().slice(0, 8);
  return ALLOWED_LANGUAGES.has(clean) ? clean : fallback;
}

export function normalizeUsernameInput(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function validateAndCheckUsername(
  rawInput: string,
  excludeUserId?: string
): {
  valid: boolean;
  available: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeUsernameInput(rawInput);

  if (!normalized) {
    return {
      valid: false,
      available: false,
      normalized: '',
      error: 'Enter a username (3–24 characters).',
    };
  }

  if (normalized.length < 3 || normalized.length > 24) {
    return {
      valid: false,
      available: false,
      normalized,
      error: 'Username must be between 3 and 24 characters.',
    };
  }

  if (!/^[a-z0-9][a-z0-9_]*[a-z0-9]$/.test(normalized) && !/^[a-z0-9]{3}$/.test(normalized)) {
    return {
      valid: false,
      available: false,
      normalized,
      error:
        'Use letters, numbers, and underscores only. Cannot start or end with an underscore.',
    };
  }

  if (normalized.includes('__')) {
    return {
      valid: false,
      available: false,
      normalized,
      error: 'Username cannot contain consecutive underscores (__).',
    };
  }

  if (RESERVED_USERNAMES.has(normalized)) {
    return {
      valid: false,
      available: false,
      normalized,
      error: 'This username is reserved.',
    };
  }

  const existing = excludeUserId
    ? (db
        .prepare(`SELECT id FROM users WHERE lower(username) = ? AND id != ? LIMIT 1`)
        .get(normalized, excludeUserId) as { id: string } | undefined)
    : (db
        .prepare(`SELECT id FROM users WHERE lower(username) = ? LIMIT 1`)
        .get(normalized) as { id: string } | undefined);

  if (existing) {
    return {
      valid: true,
      available: false,
      normalized,
      error: 'This username is already taken.',
    };
  }

  return {
    valid: true,
    available: true,
    normalized,
  };
}

interface PersonalizationRow {
  user_id: string;
  theme_mode: string;
  accent_color: string;
  font_size: string;
  chat_wallpaper: string;
  chat_wallpaper_type: string;
  updated_at: number;
}

export function ensurePersonalizationRow(userId: string): PersonalizationRow {
  let row = db
    .prepare('SELECT * FROM user_personalization WHERE user_id = ?')
    .get(userId) as PersonalizationRow | undefined;
  if (!row) {
    const now = Date.now();
    db.prepare(
      `INSERT OR IGNORE INTO user_personalization (
         user_id, theme_mode, accent_color, font_size, chat_wallpaper, chat_wallpaper_type, updated_at
       ) VALUES (?, 'system', 'sky', 'medium', 'default', 'preset', ?)`
    ).run(userId, now);
    row = db
      .prepare('SELECT * FROM user_personalization WHERE user_id = ?')
      .get(userId) as unknown as PersonalizationRow;
  }
  return row;
}

function mapPersonalization(row: PersonalizationRow): PersonalizationSettingsDto {
  const themeMode = ALLOWED_THEMES.has(row.theme_mode as ThemeMode)
    ? (row.theme_mode as ThemeMode)
    : 'system';
  const accentColor = ALLOWED_ACCENTS.has(row.accent_color as AccentColor)
    ? (row.accent_color as AccentColor)
    : 'sky';
  const fontSize = ALLOWED_FONTS.has(row.font_size as FontScale)
    ? (row.font_size as FontScale)
    : 'medium';
  const chatWallpaperType = row.chat_wallpaper_type === 'image' ? 'image' : 'preset';
  let chatWallpaper = row.chat_wallpaper || 'default';
  if (
    chatWallpaperType === 'preset' &&
    !ALLOWED_WALLPAPERS.has(chatWallpaper as WallpaperPreset)
  ) {
    chatWallpaper = 'default';
  }
  return {
    themeMode,
    accentColor,
    fontSize,
    chatWallpaper,
    chatWallpaperType,
    updatedAt: Number(row.updated_at || 0),
  };
}

export function getPersonalizationSettings(userId: string): PersonalizationSettingsDto {
  return mapPersonalization(ensurePersonalizationRow(userId));
}

export function updatePersonalizationSettings(
  userId: string,
  patch: Partial<{
    themeMode: string;
    accentColor: string;
    fontSize: string;
    chatWallpaper: string;
    chatWallpaperType: string;
  }>
): { ok: true; settings: PersonalizationSettingsDto } | { ok: false; status: number; error: string } {
  const current = mapPersonalization(ensurePersonalizationRow(userId));
  let themeMode = current.themeMode;
  let accentColor = current.accentColor;
  let fontSize = current.fontSize;
  let chatWallpaper = current.chatWallpaper;
  let chatWallpaperType = current.chatWallpaperType;

  if (typeof patch.themeMode === 'string') {
    if (!ALLOWED_THEMES.has(patch.themeMode as ThemeMode)) {
      return { ok: false, status: 400, error: 'Invalid theme mode.' };
    }
    themeMode = patch.themeMode as ThemeMode;
  }
  if (typeof patch.accentColor === 'string') {
    if (!ALLOWED_ACCENTS.has(patch.accentColor as AccentColor)) {
      return { ok: false, status: 400, error: 'Invalid accent color.' };
    }
    accentColor = patch.accentColor as AccentColor;
  }
  if (typeof patch.fontSize === 'string') {
    if (!ALLOWED_FONTS.has(patch.fontSize as FontScale)) {
      return { ok: false, status: 400, error: 'Invalid font size.' };
    }
    fontSize = patch.fontSize as FontScale;
  }

  if (typeof patch.chatWallpaper === 'string') {
    const trimmed = patch.chatWallpaper.trim();
    if (ALLOWED_WALLPAPERS.has(trimmed as WallpaperPreset)) {
      chatWallpaperType = 'preset';
      chatWallpaper = trimmed;
    } else if (/^\/api\/uploads\/([0-9a-f-]{36})(\?mt=[^\s]+)?$/i.test(trimmed)) {
      const match = trimmed.match(/^\/api\/uploads\/([0-9a-f-]{36})/i);
      const uploadId = match ? match[1] : '';
      const uploadRow = db
        .prepare('SELECT id FROM uploads WHERE id = ? AND owner_id = ?')
        .get(uploadId, userId);
      if (!uploadRow) {
        return { ok: false, status: 403, error: 'Wallpaper image upload not owned by your account.' };
      }
      chatWallpaperType = 'image';
      chatWallpaper = trimmed;
    } else {
      return { ok: false, status: 400, error: 'Invalid chat wallpaper selection.' };
    }
  }

  const now = Date.now();
  db.prepare(
    `UPDATE user_personalization
     SET theme_mode = ?, accent_color = ?, font_size = ?,
         chat_wallpaper = ?, chat_wallpaper_type = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(themeMode, accentColor, fontSize, chatWallpaper, chatWallpaperType, now, userId);

  return {
    ok: true,
    settings: getPersonalizationSettings(userId),
  };
}

export function normalizeEmailInput(raw: string): string {
  return raw.trim().toLowerCase().slice(0, 120);
}

export function isValidEmailAddress(email: string): boolean {
  if (!email || email.length > 120) return false;
  return /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
}

export function createAccountChallenge(params: {
  userId: string;
  purpose: 'verify_email' | 'change_phone' | 'delete_account';
  target: string;
  ttlMs?: number;
}): { challengeId: string; code: string; expiresAt: number } {
  const code = generateOtpCode();
  const challengeId = crypto.randomUUID();
  const now = Date.now();
  const expiresAt = now + (params.ttlMs ?? 10 * 60_000);
  const hashScope = `${params.userId}:${params.purpose}:${params.target}`;

  db.prepare(
    `DELETE FROM account_verification_challenges
     WHERE user_id = ? AND purpose = ?`
  ).run(params.userId, params.purpose);

  db.prepare(
    `INSERT INTO account_verification_challenges (
       id, user_id, purpose, target, code_hash, attempts, expires_at, created_at
     ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(challengeId, params.userId, params.purpose, params.target, hashOtp(hashScope, code), expiresAt, now);

  return { challengeId, code, expiresAt };
}

export function verifyAccountChallenge(params: {
  userId: string;
  purpose: 'verify_email' | 'change_phone' | 'delete_account';
  target: string;
  code: string;
}): { ok: true } | { ok: false; status: number; error: string } {
  const code = params.code.trim();
  if (!/^\d{6}$/.test(code)) {
    return { ok: false, status: 400, error: 'A valid 6-digit verification code is required.' };
  }

  const row = db
    .prepare(
      `SELECT * FROM account_verification_challenges
       WHERE user_id = ? AND purpose = ? AND target = ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .get(params.userId, params.purpose, params.target) as
    | { id: string; code_hash: string; attempts: number; expires_at: number }
    | undefined;

  const now = Date.now();
  if (!row || row.expires_at < now) {
    return { ok: false, status: 400, error: 'Verification code expired. Request a new code.' };
  }
  if (row.attempts >= 5) {
    return {
      ok: false,
      status: 429,
      error: 'Maximum verification attempts exceeded. Request a new code.',
    };
  }

  const hashScope = `${params.userId}:${params.purpose}:${params.target}`;
  if (!verifyOtpHash(hashScope, code, row.code_hash)) {
    db.prepare('UPDATE account_verification_challenges SET attempts = attempts + 1 WHERE id = ?').run(
      row.id
    );
    return { ok: false, status: 401, error: 'Incorrect verification code.' };
  }

  db.prepare('DELETE FROM account_verification_challenges WHERE id = ?').run(row.id);
  return { ok: true };
}

export function applyVerifiedPhoneNumberChange(params: {
  user: UserRow;
  newPhoneE164: string;
  countryIso: string;
  countryCode: string;
  sessionId?: string | null;
}): { ok: true; updatedUser: UserRow; rotatedToken: string | null } | { ok: false; status: number; error: string } {
  const normalized = normalizePhoneE164(params.newPhoneE164);
  if (!normalized) {
    return { ok: false, status: 400, error: 'Invalid international E.164 phone number.' };
  }
  if (normalized === params.user.phone_e164) {
    return { ok: false, status: 400, error: 'New phone number is the same as your current number.' };
  }

  const clash = db
    .prepare('SELECT id FROM users WHERE phone_e164 = ? AND id != ? LIMIT 1')
    .get(normalized, params.user.id);
  if (clash) {
    return { ok: false, status: 409, error: 'This phone number is already linked to another Easy Call account.' };
  }

  const cleanIso = (params.countryIso || params.user.country_iso || 'US').slice(0, 4).toUpperCase();
  const cleanCode = (params.countryCode || params.user.country_code || '+1').slice(0, 8);
  const now = Date.now();

  db.prepare(
    `UPDATE users
     SET phone_e164 = ?, country_iso = ?, country_code = ?, phone_verified_at = ?
     WHERE id = ?`
  ).run(normalized, cleanIso, cleanCode, now, params.user.id);

  const updatedUser = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(params.user.id) as unknown as UserRow;

  const rotatedToken = rotateSessionTokenForId(updatedUser, params.sessionId);

  if (getNotificationSettings(params.user.id).accountSecurityAlerts) {
    createAppNotification({
      userId: params.user.id,
      type: 'security_phone_changed',
      category: 'security',
      title: 'Phone number changed',
      body: `Your Easy Call phone number was updated to ${normalized}.`,
      sessionId: params.sessionId || null,
      dedupKey: `sec_phone:${params.user.id}:${Math.floor(now / 10_000)}`,
      meta: { targetType: 'security', subView: 'overview' },
      createdAt: now,
    });
  }

  return { ok: true, updatedUser, rotatedToken };
}

export function verifyReauthForAccountDeletion(params: {
  user: UserRow;
  method: string;
  otpCode?: string;
  pin?: string;
}): { ok: true } | { ok: false; status: number; error: string } {
  const method = params.method;
  if (method === 'otp') {
    return verifyAccountChallenge({
      userId: params.user.id,
      purpose: 'delete_account',
      target: params.user.phone_e164,
      code: typeof params.otpCode === 'string' ? params.otpCode : '',
    });
  }

  if (method === 'recovery_pin') {
    if (!params.user.recovery_pin_hash) {
      return { ok: false, status: 400, error: 'Recovery PIN is not set on this account.' };
    }
    const pin = typeof params.pin === 'string' ? params.pin.trim() : '';
    if (!/^\d{4,8}$/.test(pin) || !verifyPin(pin, params.user.recovery_pin_hash)) {
      return { ok: false, status: 401, error: 'Incorrect Account Recovery PIN.' };
    }
    return { ok: true };
  }

  if (method === 'app_passcode') {
    const secRow = db
      .prepare('SELECT app_passcode_hash FROM user_security_settings WHERE user_id = ?')
      .get(params.user.id) as { app_passcode_hash?: string | null } | undefined;
    if (!secRow?.app_passcode_hash) {
      return { ok: false, status: 400, error: 'App Passcode Lock is not enabled on this account.' };
    }
    const pin = typeof params.pin === 'string' ? params.pin.trim() : '';
    if (!/^\d{4}$|^\d{6}$/.test(pin) || !verifyPin(pin, secRow.app_passcode_hash)) {
      return { ok: false, status: 401, error: 'Incorrect App Passcode.' };
    }
    return { ok: true };
  }

  return { ok: false, status: 400, error: 'Valid reauthentication method (OTP, Recovery PIN, or App Passcode) is required.' };
}

export function cleanupOwnedGroupsAndFamilyBeforeDelete(userId: string): {
  affectedGroupIds: string[];
  affectedFamilyMemberIds: string[];
} {
  const affectedGroupIds: string[] = [];
  const affectedFamilyMemberIds: string[] = [];
  const now = Date.now();

  // 1. Transfer ownership of chat_groups created by this user so other members retain their group
  const ownedGroups = db
    .prepare('SELECT id FROM chat_groups WHERE creator_id = ?')
    .all(userId) as Array<{ id: string }>;

  for (const g of ownedGroups) {
    const successor = db
      .prepare(
        `SELECT user_id FROM chat_group_members
         WHERE group_id = ? AND user_id != ?
         ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, joined_at ASC
         LIMIT 1`
      )
      .get(g.id, userId) as { user_id: string } | undefined;

    if (successor) {
      db.prepare('UPDATE chat_groups SET creator_id = ?, updated_at = ? WHERE id = ?').run(
        successor.user_id,
        now,
        g.id
      );
      db.prepare(`UPDATE chat_group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?`).run(
        g.id,
        successor.user_id
      );
      db.prepare('DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?').run(g.id, userId);
      affectedGroupIds.push(g.id);
    } else {
      db.prepare('DELETE FROM chat_groups WHERE id = ?').run(g.id);
    }
  }

  // Record remaining groups where user is a member so those groups can refresh member counts
  const memberGroups = db
    .prepare('SELECT group_id FROM chat_group_members WHERE user_id = ?')
    .all(userId) as Array<{ group_id: string }>;
  for (const mg of memberGroups) {
    if (!affectedGroupIds.includes(mg.group_id)) {
      affectedGroupIds.push(mg.group_id);
    }
  }

  // 2. Safely transfer or clean up Family Guard ownership before user row deletion
  const ownedFamilies = db
    .prepare('SELECT id FROM family_groups WHERE owner_id = ?')
    .all(userId) as Array<{ id: string }>;

  for (const fam of ownedFamilies) {
    const remainingMembers = db
      .prepare(
        `SELECT user_id FROM family_members
         WHERE family_id = ? AND user_id != ?
         ORDER BY CASE role WHEN 'guardian' THEN 0 ELSE 1 END, joined_at ASC`
      )
      .all(fam.id, userId) as Array<{ user_id: string }>;

    if (remainingMembers.length > 0) {
      const successorId = remainingMembers[0].user_id;
      db.prepare('UPDATE family_groups SET owner_id = ?, updated_at = ? WHERE id = ?').run(
        successorId,
        now,
        fam.id
      );
      db.prepare(`UPDATE family_members SET role = 'owner' WHERE family_id = ? AND user_id = ?`).run(
        fam.id,
        successorId
      );
      db.prepare('DELETE FROM family_members WHERE family_id = ? AND user_id = ?').run(
        fam.id,
        userId
      );
      for (const m of remainingMembers) {
        affectedFamilyMemberIds.push(m.user_id);
      }
    } else {
      db.prepare('DELETE FROM family_groups WHERE id = ?').run(fam.id);
    }
  }

  // Check if user was a non-owner member in a family
  const memberFamily = db
    .prepare('SELECT family_id FROM family_members WHERE user_id = ?')
    .get(userId) as { family_id: string } | undefined;
  if (memberFamily) {
    const peerMembers = db
      .prepare('SELECT user_id FROM family_members WHERE family_id = ? AND user_id != ?')
      .all(memberFamily.family_id, userId) as Array<{ user_id: string }>;
    for (const pm of peerMembers) {
      if (!affectedFamilyMemberIds.includes(pm.user_id)) {
        affectedFamilyMemberIds.push(pm.user_id);
      }
    }
  }

  return { affectedGroupIds, affectedFamilyMemberIds };
}

export function deleteUserAccountSafely(userId: string): {
  revokedSids: string[];
  affectedGroupIds: string[];
  affectedFamilyMemberIds: string[];
} {
  const uploads = db
    .prepare('SELECT file_name FROM uploads WHERE owner_id = ?')
    .all(userId) as Array<{ file_name: string }>;

  for (const u of uploads) {
    const safePath = resolveSafeUploadPath(u.file_name);
    if (safePath && fs.existsSync(safePath)) {
      try {
        fs.unlinkSync(safePath);
      } catch {
        // Best-effort file unlink
      }
    }
  }
  cleanupUserBackupFilesOnAccountDelete(userId);

  const { affectedGroupIds, affectedFamilyMemberIds } =
    cleanupOwnedGroupsAndFamilyBeforeDelete(userId);
  const revokedSids = revokeAllSessionsForDeletedUser(userId);

  db.prepare('DELETE FROM device_tokens WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM hidden_chat_unlocks WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);

  return {
    revokedSids,
    affectedGroupIds,
    affectedFamilyMemberIds,
  };
}
