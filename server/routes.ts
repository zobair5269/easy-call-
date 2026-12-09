import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response, Router } from 'express';
import express from 'express';
import {
  UPLOAD_DIR,
  areFriends,
  db,
  getFullSelfView,
  getPublicUserView,
  isBlockedBetween,
  isFriendOrSyncedContact,
  normalizePair,
  type UserRow,
} from './db.ts';
import {
  normalizeStoryBgStyle,
  normalizeStoryFontStyle,
  normalizeStoryTextSize,
} from '../src/lib/storyBackgrounds.ts';
import {
  COOKIE_MAX_AGE_MS,
  SESSION_TTL_MS,
  checkRateLimit,
  createSignedMediaToken,
  detectAudioMimeFromMagicBytes,
  detectImageMimeFromMagicBytes,
  detectVideoMimeFromMagicBytes,
  generateOtpCode,
  getClientIp,
  hashOtp,
  hashPin,
  normalizePhoneE164,
  resolveSafeUploadPath,
  sanitizeUploadFileName,
  validateSafeChatDocument,
  verifyOtpHash,
  verifyPin,
  verifySameOriginIfCookie,
  verifySignedMediaToken,
} from './security.ts';
import {
  createPersistentSession,
  hasDeviceFingerprintForUser,
  listDevicesForUser,
  resolveOrRestoreSessionUser,
  revokeAllSessionsForDeletedUser,
  revokeOtherSessionsForUser,
  revokeSessionByIdForUser,
  revokeSessionToken,
  rotateSessionTokenForId,
} from './session.ts';
import {
  computeDeviceFingerprint,
  extractDeviceMetadata,
  verifyWebAuthnAssertionSignature,
  verifyWebAuthnRegistrationClientData,
  type ParsedDeviceMetadata,
} from './deviceSecurity.ts';
import {
  acceptIncomingCallById,
  broadcastPresenceToFriends,
  disconnectRevokedSessions,
  endCallById,
  isUserOnline,
  notifyCallerRinging,
  recordUserActivity,
  registerBackgroundStream,
  rejectIncomingCallById,
  sendToUser,
  terminateCallsBetweenUsers,
  unregisterBackgroundStream,
} from './ws.ts';
import { dispatchFcmMessageNotification, getFcmStatus } from './fcm.ts';
import {
  PRIVACY_CATEGORIES,
  applyPrivacyToPublicUser,
  canAddUserToGroupByPrivacy,
  createPrivacySecurityAlertNotification,
  getHiddenPeerIdSet,
  getPrivacyExceptionsByOwner,
  getPrivacySettings,
  isChatHiddenByUser,
  issueHiddenChatUnlockToken,
  revokeHiddenChatUnlocksForUser,
  setCategoryPrivacyExceptions,
  shouldExchangeReadReceipts,
  syncPrivacyPresenceFromLegacyFlag,
  updatePrivacySettings,
  verifyHiddenChatUnlockToken,
  type PrivacyCategory,
} from './privacy.ts';
import {
  clearUserSyncedPhonebook,
  getContactPreferences,
  matchAndSyncPhonebookContacts,
  notifyFriendsOnManualLogin,
  recordManualLogout,
  resolveContactProfileByUsernameForViewer,
  resolveContactProfileForViewer,
  syncPhonebookWatchersForUser,
  updateContactPreferences,
} from './contactDiscovery.ts';
import {
  applyVerifiedPhoneNumberChange,
  createAccountChallenge,
  deleteUserAccountSafely,
  getPersonalizationSettings,
  isValidEmailAddress,
  normalizeAppLanguage,
  normalizeEmailInput,
  updatePersonalizationSettings,
  validateAndCheckUsername,
  verifyAccountChallenge,
  verifyReauthForAccountDeletion,
} from './profileAccount.ts';
import {
  cancelFamilyInvitation,
  createFamilyGroupForUser,
  emitConsentedFamilySecurityEvent,
  getFamilyGuardOverview,
  leaveFamilyGroup,
  markFamilyAlertsRead,
  recordMemberSecurityReview,
  removeFamilyMemberAsOwner,
  renameFamilyGroupForOwner,
  respondToFamilyInvitation,
  sendConsentedSafetyReminder,
  sendFamilyInvitation,
  transferFamilyOwnership,
  unlinkWholeFamilyAsOwner,
  updateFamilyNotifPrefs,
  updateMemberRoleAsOwner,
  updateMyFamilyConsent,
} from './familyGuard.ts';
import {
  buildSafeMessageNotificationPreview,
  createAppNotification,
  getNotificationSettings,
  listNotificationsForUser,
  mapNotificationRowToDto,
  resetNotificationSettings,
  updateNotificationSettings,
} from './notifications.ts';
import {
  createChatBackupForUser,
  deleteUserBackup,
  getDataUsageSummary,
  getOwnedBackupDownloadInfo,
  getServerStorageSummary,
  getStorageAndDataSettings,
  listAuthorizedMediaForUser,
  listUserBackups,
  recordDataUsageBytes,
  resetDataUsageStats,
  restoreChatBackupForUser,
  updateStorageAndDataSettings,
} from './mediaStorage.ts';

interface AuthedRequest extends Request {
  user?: UserRow;
  sessionId?: string;
  tokenHash?: string;
  usedCookieAuth?: boolean;
  authToken?: string;
  refreshedToken?: string;
}

const COUNTRY_DIAL_MAP: Record<string, { iso: string; code: string; name: string }> = {
  BD: { iso: 'BD', code: '+880', name: 'Bangladesh' },
  OM: { iso: 'OM', code: '+968', name: 'Oman' },
  AE: { iso: 'AE', code: '+971', name: 'United Arab Emirates' },
  QA: { iso: 'QA', code: '+974', name: 'Qatar' },
  SA: { iso: 'SA', code: '+966', name: 'Saudi Arabia' },
  IN: { iso: 'IN', code: '+91', name: 'India' },
  PK: { iso: 'PK', code: '+92', name: 'Pakistan' },
  GB: { iso: 'GB', code: '+44', name: 'United Kingdom' },
  US: { iso: 'US', code: '+1', name: 'United States' },
  CA: { iso: 'CA', code: '+1', name: 'Canada' },
  DE: { iso: 'DE', code: '+49', name: 'Germany' },
  FR: { iso: 'FR', code: '+33', name: 'France' },
  JP: { iso: 'JP', code: '+81', name: 'Japan' },
  CN: { iso: 'CN', code: '+86', name: 'China' },
  ES: { iso: 'ES', code: '+34', name: 'Spain' },
  BR: { iso: 'BR', code: '+55', name: 'Brazil' },
  RU: { iso: 'RU', code: '+7', name: 'Russia' },
  ID: { iso: 'ID', code: '+62', name: 'Indonesia' },
  TR: { iso: 'TR', code: '+90', name: 'Turkey' },
  MY: { iso: 'MY', code: '+60', name: 'Malaysia' },
  SG: { iso: 'SG', code: '+65', name: 'Singapore' },
  AU: { iso: 'AU', code: '+61', name: 'Australia' },
};

function setSessionCookie(req: Request, res: Response, token: string, maxAgeMs: number = COOKIE_MAX_AGE_MS) {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (process.env.APP_URL || '').startsWith('https://');
  const maxAgeSec = Math.min(Math.floor(COOKIE_MAX_AGE_MS / 1000), Math.floor(maxAgeMs / 1000));
  const parts = [
    `easycall_sid=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: Request, res: Response) {
  const isHttps =
    req.secure ||
    req.headers['x-forwarded-proto'] === 'https' ||
    (process.env.APP_URL || '').startsWith('https://');
  const parts = [
    'easycall_sid=',
    'Path=/',
    'Max-Age=0',
    'HttpOnly',
    isHttps ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isHttps) {
    parts.push('Secure');
    parts.push('Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization;
  let token: string | null = null;
  let usedCookie = false;

  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.cookies && typeof req.cookies.easycall_sid === 'string' && req.cookies.easycall_sid) {
    token = req.cookies.easycall_sid;
    usedCookie = true;
  }

  if (!token) {
    res.setHeader('X-EasyCall-Session', 'invalid');
    res.status(401).json({ error: 'Authentication required', sessionInvalid: true });
    return;
  }

  if (
    usedCookie &&
    ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method) &&
    !verifySameOriginIfCookie(req, true)
  ) {
    res.status(403).json({ error: 'Cross-origin mutation rejected' });
    return;
  }

  const now = Date.now();
  const deviceMeta = extractDeviceMetadata(req);
  const resolved = resolveOrRestoreSessionUser(token, deviceMeta, {
    allowTokenRefresh: req.path !== '/events/stream',
  });

  if (!resolved) {
    res.setHeader('X-EasyCall-Session', 'invalid');
    res.status(401).json({ error: 'Session expired or invalid', sessionInvalid: true });
    return;
  }

  if (resolved.accountDeleted) {
    res.setHeader('X-EasyCall-Session', 'invalid');
    res.setHeader('X-EasyCall-Account', 'deleted');
    res.status(401).json({ error: 'Account was deleted.', sessionInvalid: true, accountDeleted: true });
    return;
  }

  const user = resolved.user;
  const activeToken = resolved.refreshedToken || token;
  const isPassiveBgPoll =
    req.path === '/events/stream' ||
    req.path === '/calls/active-incoming' ||
    req.headers['x-easycall-background'] === '1';
  if (!isPassiveBgPoll) {
    recordUserActivity(user.id, now);
  }
  if (resolved.refreshedToken) {
    res.setHeader('X-EasyCall-Refreshed-Token', resolved.refreshedToken);
  }
  if (usedCookie || req.path === '/users/me' || resolved.refreshedToken) {
    setSessionCookie(req, res, activeToken, COOKIE_MAX_AGE_MS);
  }
  req.user = user;
  req.sessionId = resolved.sessionId;
  req.tokenHash = resolved.tokenHash;
  req.usedCookieAuth = usedCookie;
  req.authToken = token;
  req.refreshedToken = resolved.refreshedToken;
  next();
}

async function deliverSmsOtp(phoneE164: string, code: string): Promise<'twilio' | 'preview'> {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const fromPhone = process.env.TWILIO_PHONE_NUMBER?.trim();

  if (sid && authToken && fromPhone) {
    const body = new URLSearchParams({
      To: phoneE164,
      From: fromPhone,
      Body: `Your EASY CALL verification code is ${code}. Valid for 10 minutes.`,
    });
    const creds = Buffer.from(`${sid}:${authToken}`).toString('base64');
    const resp = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${creds}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      }
    );
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`SMS gateway error: ${resp.status} ${errText}`);
    }
    return 'twilio';
  }
  return 'preview';
}

function getSavedContactNamesByOwner(ownerId: string): {
  byUserId: Map<string, string>;
  byPhone: Map<string, string>;
} {
  const byUserId = new Map<string, string>();
  const byPhone = new Map<string, string>();
  const syncRows = db
    .prepare(`SELECT contact_user_id, saved_name FROM synced_contacts WHERE owner_id = ? AND saved_name != ''`)
    .all(ownerId) as Array<{ contact_user_id: string; saved_name: string }>;
  for (const r of syncRows) {
    if (r.saved_name) byUserId.set(r.contact_user_id, r.saved_name);
  }
  const phoneRows = db
    .prepare(`SELECT phone_e164, saved_name FROM saved_phonebook_contacts WHERE owner_id = ? AND saved_name != ''`)
    .all(ownerId) as Array<{ phone_e164: string; saved_name: string }>;
  for (const r of phoneRows) {
    if (r.saved_name) byPhone.set(r.phone_e164, r.saved_name);
  }
  return { byUserId, byPhone };
}

function applySavedNameView(
  ownerId: string,
  row: UserRow,
  includePhone: boolean,
  nameMaps?: ReturnType<typeof getSavedContactNamesByOwner>
) {
  const maps = nameMaps || getSavedContactNamesByOwner(ownerId);
  const base = getPublicUserView(row, includePhone);
  const savedName = maps.byUserId.get(row.id) || maps.byPhone.get(row.phone_e164) || '';
  if (!savedName) {
    return base;
  }
  return {
    ...base,
    displayName: savedName,
    savedName,
    profileName: base.displayName,
  };
}

function buildSelfUserPayload(row: UserRow) {
  return {
    ...getFullSelfView(row),
    ...getContactPreferences(row.id),
  };
}

function connectPhonebookWatchersForUser(targetUser: UserRow, isNewRegistration = false): void {
  syncPhonebookWatchersForUser(targetUser, { isNewRegistration });
}

const ALLOWED_AUTO_LOCK_SECONDS = new Set([0, 30, 60, 300, 900]);

interface SecuritySettingsRow {
  user_id: string;
  app_passcode_hash: string | null;
  app_passcode_length: number;
  auto_lock_seconds: number;
  lock_on_minimize: number;
  lock_on_screen_off: number;
  biometric_enabled: number;
  new_device_alerts: number;
  passcode_failed_attempts: number;
  passcode_locked_until: number;
  updated_at: number;
}

function ensureSecuritySettingsRow(userId: string): SecuritySettingsRow {
  const existing = db
    .prepare('SELECT * FROM user_security_settings WHERE user_id = ?')
    .get(userId) as SecuritySettingsRow | undefined;
  if (existing) return existing;

  const now = Date.now();
  db.prepare(
    `INSERT OR IGNORE INTO user_security_settings (
       user_id, app_passcode_hash, app_passcode_length, auto_lock_seconds,
       lock_on_minimize, lock_on_screen_off, biometric_enabled, new_device_alerts,
       passcode_failed_attempts, passcode_locked_until, updated_at
     ) VALUES (?, NULL, 4, 60, 1, 1, 0, 1, 0, 0, ?)`
  ).run(userId, now);

  return db
    .prepare('SELECT * FROM user_security_settings WHERE user_id = ?')
    .get(userId) as unknown as SecuritySettingsRow;
}

function buildSecurityOverview(userId: string, currentSessionId: string | null) {
  const settings = ensureSecuritySettingsRow(userId);
  const now = Date.now();
  const credRows = db
    .prepare('SELECT id FROM biometric_credentials WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId) as Array<{ id: string }>;
  const activeCountRow = db
    .prepare(
      `SELECT COUNT(*) AS cnt FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL AND expires_at > ?`
    )
    .get(userId, now) as { cnt: number } | undefined;

  return {
    passcodeEnabled: Boolean(settings.app_passcode_hash),
    passcodeLength: (settings.app_passcode_length === 6 ? 6 : 4) as 4 | 6,
    autoLockSeconds: (ALLOWED_AUTO_LOCK_SECONDS.has(settings.auto_lock_seconds)
      ? settings.auto_lock_seconds
      : 60) as 0 | 30 | 60 | 300 | 900,
    lockOnMinimize: Boolean(settings.lock_on_minimize),
    lockOnScreenOff: Boolean(settings.lock_on_screen_off),
    biometricEnabled: Boolean(settings.biometric_enabled && credRows.length > 0),
    biometricCredentialCount: credRows.length,
    biometricCredentialIds: credRows.map((c) => c.id),
    newDeviceAlerts: Boolean(settings.new_device_alerts),
    activeDeviceCount: Number(activeCountRow?.cnt || 0),
    currentSessionId,
    passcodeLockedUntil: settings.passcode_locked_until > now ? settings.passcode_locked_until : 0,
  };
}

function verifyUserPasscodeWithLockout(
  userId: string,
  candidatePasscode: string,
  ip: string
):
  | { ok: true }
  | {
      ok: false;
      status: number;
      error: string;
      retryAfterSec?: number;
      lockedUntil?: number;
      attemptsRemaining?: number;
    } {
  if (!checkRateLimit(`passcode-ip:${ip}`, 25, 5 * 60_000)) {
    return {
      ok: false,
      status: 429,
      error: 'Too many passcode attempts from this network. Try again shortly.',
      retryAfterSec: 60,
    };
  }

  const settings = ensureSecuritySettingsRow(userId);
  if (!settings.app_passcode_hash) {
    return { ok: false, status: 400, error: 'App passcode lock is not enabled.' };
  }

  const now = Date.now();
  if (settings.passcode_locked_until > now) {
    const retryAfterSec = Math.max(1, Math.ceil((settings.passcode_locked_until - now) / 1000));
    return {
      ok: false,
      status: 429,
      error: `Too many wrong passcodes. Try again in ${retryAfterSec}s.`,
      retryAfterSec,
      lockedUntil: settings.passcode_locked_until,
      attemptsRemaining: 0,
    };
  }

  if (!/^\d{4}$|^\d{6}$/.test(candidatePasscode)) {
    return { ok: false, status: 400, error: 'Passcode must be 4 or 6 digits.' };
  }

  if (verifyPin(candidatePasscode, settings.app_passcode_hash)) {
    db.prepare(
      `UPDATE user_security_settings
       SET passcode_failed_attempts = 0, passcode_locked_until = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(now, userId);
    return { ok: true };
  }

  const nextAttempts = (settings.passcode_failed_attempts || 0) + 1;
  if (nextAttempts >= 5) {
    const tier = nextAttempts - 5;
    const lockMs =
      tier === 0 ? 30_000 : tier === 1 ? 60_000 : tier === 2 ? 300_000 : 900_000;
    const lockedUntil = now + lockMs;
    const retryAfterSec = Math.ceil(lockMs / 1000);
    db.prepare(
      `UPDATE user_security_settings
       SET passcode_failed_attempts = ?, passcode_locked_until = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(nextAttempts, lockedUntil, now, userId);
    return {
      ok: false,
      status: 429,
      error: `Too many failed passcode attempts. Locked for ${retryAfterSec} seconds.`,
      retryAfterSec,
      lockedUntil,
      attemptsRemaining: 0,
    };
  }

  db.prepare(
    `UPDATE user_security_settings
     SET passcode_failed_attempts = ?, updated_at = ?
     WHERE user_id = ?`
  ).run(nextAttempts, now, userId);

  const attemptsRemaining = Math.max(0, 5 - nextAttempts);
  return {
    ok: false,
    status: 401,
    error: `Incorrect passcode. ${attemptsRemaining} attempt${attemptsRemaining === 1 ? '' : 's'} remaining before temporary lockout.`,
    attemptsRemaining,
  };
}

function detectSuspiciousLoginReason(params: {
  userId: string;
  currentSessionId: string;
  deviceMeta: ParsedDeviceMetadata;
  authMethod: 'otp' | 'recover';
  priorFailedAttempts: number;
  now: number;
}): string | null {
  if (params.authMethod === 'recover') {
    return 'Signed in with Account Recovery PIN';
  }
  if (params.priorFailedAttempts >= 2) {
    return 'Multiple failed verification attempts before sign-in';
  }
  if (params.deviceMeta.countryIso && params.deviceMeta.locationLabel) {
    const otherActive = db
      .prepare(
        `SELECT location_label FROM sessions
         WHERE user_id = ? AND id != ? AND revoked_at IS NULL AND expires_at > ? AND location_label != ''`
      )
      .all(params.userId, params.currentSessionId, params.now) as Array<{ location_label: string }>;
    const currentCountrySuffix = params.deviceMeta.locationLabel.split(',').pop()?.trim().toLowerCase() || '';
    for (const row of otherActive) {
      const otherCountry = row.location_label.split(',').pop()?.trim().toLowerCase() || '';
      if (otherCountry && currentCountrySuffix && otherCountry !== currentCountrySuffix) {
        return `Sign-in from another region (${params.deviceMeta.locationLabel})`;
      }
    }
  }
  return null;
}

function emitLoginSecurityAlert(params: {
  userId: string;
  sessionId: string;
  deviceMeta: ParsedDeviceMetadata;
  isNewDevice: boolean;
  suspiciousReason: string | null;
  now: number;
}): void {
  const settings = ensureSecuritySettingsRow(params.userId);
  const notifSettings = getNotificationSettings(params.userId);
  if (
    (!settings.new_device_alerts || !notifSettings.accountSecurityAlerts) &&
    !params.suspiciousReason
  ) {
    return;
  }

  const timeFormatted = new Date(params.now).toUTCString().replace(' GMT', ' UTC');
  const title = params.suspiciousReason
    ? 'Suspicious sign-in detected'
    : params.isNewDevice
      ? 'New device logged into your account'
      : 'New sign-in detected';

  const parts = [
    `${params.deviceMeta.deviceName} (${params.deviceMeta.osName})`,
    params.deviceMeta.locationLabel ? `Location: ${params.deviceMeta.locationLabel}` : null,
    params.suspiciousReason ? `Alert: ${params.suspiciousReason}` : null,
    `Time: ${timeFormatted}`,
  ].filter(Boolean);
  const body = parts.join(' • ');

  // Deduplicate identical device/title security alerts within 120 seconds
  const recentDup = db
    .prepare(
      `SELECT 1 FROM notifications
       WHERE user_id = ? AND category = 'security' AND title = ? AND body LIKE ? AND created_at > ?
       LIMIT 1`
    )
    .get(
      params.userId,
      title,
      `${params.deviceMeta.deviceName}%`,
      params.now - 120_000
    );
  if (recentDup) {
    return;
  }

  const created = createAppNotification({
    userId: params.userId,
    type: 'security',
    category: 'security',
    title,
    body,
    sessionId: params.sessionId,
    dedupKey: `login:${params.sessionId}`,
    meta: {
      targetType: 'security',
      subView: 'devices',
      sessionId: params.sessionId,
      suspicious: Boolean(params.suspiciousReason),
      isNewDevice: params.isNewDevice,
    },
    createdAt: params.now,
    emitRealtimeEvent: true,
  });

  if (created) {
    sendToUser(params.userId, {
      type: 'security:new_login',
      notificationId: created.id,
      sessionId: params.sessionId,
      title,
      body,
      deviceName: params.deviceMeta.deviceName,
      osName: params.deviceMeta.osName,
      locationLabel: params.deviceMeta.locationLabel,
      isNewDevice: params.isNewDevice,
      suspicious: Boolean(params.suspiciousReason),
      timestamp: params.now,
    });
  }
  sendToUser(params.userId, { type: 'security:sessions_updated' });
}

function getRequestOriginContext(req: Request): { rpId: string; allowedOrigins: string[] } {
  const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  const protoHeader = String(req.headers['x-forwarded-proto'] || (req.secure ? 'https' : 'http'))
    .split(',')[0]
    .trim();

  let rpId = hostHeader.split(':')[0] || 'localhost';
  const allowedOrigins = new Set<string>();
  if (originHeader) {
    allowedOrigins.add(originHeader);
    try {
      const parsed = new URL(originHeader);
      if (!hostHeader) rpId = parsed.hostname;
    } catch {
      // Ignore malformed origin
    }
  }
  if (hostHeader) {
    allowedOrigins.add(`${protoHeader}://${hostHeader}`);
    allowedOrigins.add(`https://${hostHeader}`);
  }
  if (process.env.APP_URL) {
    try {
      const appUrl = new URL(process.env.APP_URL);
      allowedOrigins.add(appUrl.origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  return { rpId, allowedOrigins: Array.from(allowedOrigins) };
}

export function createApiRouter(): Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'easy-call', ts: Date.now(), fcm: getFcmStatus() });
  });

  const readOtaManifest = (): {
    buildId: string;
    builtAt: number;
    entryJs: string;
    entryCss: string | null;
  } | null => {
    try {
      const distDir = path.resolve(process.cwd(), 'dist');
      const manifestPath = path.resolve(distDir, 'ota-manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        buildId?: unknown;
        builtAt?: unknown;
        entryJs?: unknown;
        entryCss?: unknown;
      };
      if (typeof parsed?.buildId !== 'string' || !parsed.buildId.trim()) return null;
      if (typeof parsed?.entryJs !== 'string' || !parsed.entryJs.trim()) return null;
      return {
        buildId: parsed.buildId.trim(),
        builtAt: typeof parsed.builtAt === 'number' ? parsed.builtAt : 0,
        entryJs: parsed.entryJs.trim(),
        entryCss: typeof parsed.entryCss === 'string' && parsed.entryCss.trim() ? parsed.entryCss.trim() : null,
      };
    } catch {
      return null;
    }
  };

  const resolveDistAssetText = (relWebPath: string | null): string | null => {
    if (!relWebPath) return null;
    const distDir = path.resolve(process.cwd(), 'dist');
    const cleanRel = relWebPath.replace(/^\/+/, '');
    if (!cleanRel || cleanRel.includes('..')) return null;
    const fullPath = path.resolve(distDir, cleanRel);
    if (!fullPath.startsWith(distDir + path.sep) || !fs.existsSync(fullPath)) return null;
    return fs.readFileSync(fullPath, 'utf8');
  };

  router.get('/ota/manifest', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const manifest = readOtaManifest();
    if (!manifest) {
      res.json({ available: false, buildId: null, builtAt: 0 });
      return;
    }
    res.json({
      available: true,
      buildId: manifest.buildId,
      builtAt: manifest.builtAt,
    });
  });

  router.get('/ota/bundle', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const manifest = readOtaManifest();
    if (!manifest) {
      res.status(404).json({ error: 'Update bundle not available.' });
      return;
    }
    const jsText = resolveDistAssetText(manifest.entryJs);
    if (!jsText) {
      res.status(404).json({ error: 'Update bundle script not found.' });
      return;
    }
    const cssText = resolveDistAssetText(manifest.entryCss) || '';
    const jsSha256 = crypto.createHash('sha256').update(jsText, 'utf8').digest('hex');
    res.json({
      buildId: manifest.buildId,
      builtAt: manifest.builtAt,
      jsText,
      cssText,
      jsSha256,
    });
  });

  router.get('/geo/detect', (req, res) => {
    const headerCountry = (
      req.headers['cf-ipcountry'] ||
      req.headers['x-appengine-country'] ||
      req.headers['x-country-code'] ||
      ''
    )
      .toString()
      .toUpperCase()
      .trim();

    if (headerCountry && COUNTRY_DIAL_MAP[headerCountry]) {
      res.json({
        source: 'network',
        ...COUNTRY_DIAL_MAP[headerCountry],
      });
      return;
    }

    const acceptLang = (req.headers['accept-language'] || '').toString();
    const regionMatch = acceptLang.match(/[a-z]{2,3}-([A-Z]{2})/);
    if (regionMatch && COUNTRY_DIAL_MAP[regionMatch[1]]) {
      res.json({
        source: 'locale',
        ...COUNTRY_DIAL_MAP[regionMatch[1]],
      });
      return;
    }

    res.json({
      source: 'fallback',
      iso: 'US',
      code: '+1',
      name: 'United States',
    });
  });

  router.get('/rtc-config', (_req, res) => {
    const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:stun3.l.google.com:19302' },
      { urls: 'stun:stun.cloudflare.com:3478' },
    ];
    if (process.env.TURN_URL) {
      iceServers.push({
        urls: process.env.TURN_URL,
        username: process.env.TURN_USERNAME || undefined,
        credential: process.env.TURN_CREDENTIAL || undefined,
      });
    }
    res.json({ iceServers });
  });

  router.post('/auth/request-otp', async (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`otp-ip:${ip}`, 15, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many OTP requests. Please wait a few minutes.' });
      return;
    }

    const rawPhone = typeof req.body?.phoneE164 === 'string' ? req.body.phoneE164 : '';
    const phoneE164 = normalizePhoneE164(rawPhone);
    if (!phoneE164) {
      res.status(400).json({ error: 'Please enter a valid international E.164 phone number.' });
      return;
    }

    if (!checkRateLimit(`otp-phone:${phoneE164}`, 5, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many codes sent to this number. Please try again shortly.' });
      return;
    }

    const code = generateOtpCode();
    const challengeId = crypto.randomUUID();
    const now = Date.now();
    const expiresAt = now + 10 * 60_000;

    db.prepare('DELETE FROM otp_challenges WHERE phone_e164 = ?').run(phoneE164);
    db.prepare(
      `INSERT INTO otp_challenges (id, phone_e164, code_hash, expires_at, attempts, created_at)
       VALUES (?, ?, ?, ?, 0, ?)`
    ).run(challengeId, phoneE164, hashOtp(phoneE164, code), expiresAt, now);

    try {
      const mode = await deliverSmsOtp(phoneE164, code);
      res.json({
        ok: true,
        challengeId,
        phoneE164,
        smsDeliveryMode: mode,
        previewCode: mode === 'preview' ? code : undefined,
        expiresInSec: 600,
      });
    } catch (err) {
      console.error('OTP delivery failed:', err);
      res.status(502).json({ error: 'Unable to send SMS verification code.' });
    }
  });

  router.post('/auth/verify-otp', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`verify-ip:${ip}`, 25, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many verification attempts. Wait a moment.' });
      return;
    }

    const rawPhone = typeof req.body?.phoneE164 === 'string' ? req.body.phoneE164 : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const countryIso =
      typeof req.body?.countryIso === 'string' ? req.body.countryIso.slice(0, 4).toUpperCase() : 'US';
    const countryCode =
      typeof req.body?.countryCode === 'string' ? req.body.countryCode.slice(0, 8) : '+1';
    const language =
      typeof req.body?.language === 'string' ? req.body.language.slice(0, 8) : 'en';
    const displayName =
      typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 60) : '';

    const phoneE164 = normalizePhoneE164(rawPhone);
    if (!phoneE164 || !/^\d{6}$/.test(code)) {
      res.status(400).json({ error: 'Valid phone number and 6-digit code are required.' });
      return;
    }

    const challenge = db
      .prepare('SELECT * FROM otp_challenges WHERE phone_e164 = ? ORDER BY created_at DESC LIMIT 1')
      .get(phoneE164) as
      | { id: string; code_hash: string; expires_at: number; attempts: number }
      | undefined;

    const now = Date.now();
    if (!challenge || challenge.expires_at < now) {
      res.status(400).json({ error: 'Verification code expired. Request a new code.' });
      return;
    }

    if (challenge.attempts >= 5) {
      res.status(429).json({ error: 'Maximum verification attempts exceeded. Request a new code.' });
      return;
    }

    if (!verifyOtpHash(phoneE164, code, challenge.code_hash)) {
      db.prepare('UPDATE otp_challenges SET attempts = attempts + 1 WHERE id = ?').run(challenge.id);
      res.status(401).json({ error: 'Incorrect verification code.' });
      return;
    }

    db.prepare('DELETE FROM otp_challenges WHERE id = ?').run(challenge.id);

    let user = db.prepare('SELECT * FROM users WHERE phone_e164 = ?').get(phoneE164) as
      | UserRow
      | undefined;
    let isNewUser = false;

    if (!user) {
      isNewUser = true;
      const id = crypto.randomUUID();
      const qrToken = `EC-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT INTO users (id, phone_e164, country_iso, country_code, display_name, language, qr_token, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, phoneE164, countryIso, countryCode, displayName, language, qrToken, now, now);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as unknown as UserRow;
    } else {
      db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);
      if (displayName && !user.display_name) {
        db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName, user.id);
      }
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
    }

    const deviceMeta = extractDeviceMetadata(req, req.body?.deviceHint);
    const deviceFingerprint = computeDeviceFingerprint(user.id, deviceMeta);
    const isNewDevice = isNewUser
      ? true
      : !hasDeviceFingerprintForUser(user.id, deviceFingerprint);

    const { rawToken, sessionId } = createPersistentSession(user, deviceMeta, {
      deviceFingerprint,
      isNewDevice,
    });

    connectPhonebookWatchersForUser(user, isNewUser);

    if (!isNewUser) {
      notifyFriendsOnManualLogin(user);
      const suspiciousReason = detectSuspiciousLoginReason({
        userId: user.id,
        currentSessionId: sessionId,
        deviceMeta,
        authMethod: 'otp',
        priorFailedAttempts: challenge.attempts || 0,
        now,
      });
      emitLoginSecurityAlert({
        userId: user.id,
        sessionId,
        deviceMeta,
        isNewDevice,
        suspiciousReason,
        now,
      });
      if (suspiciousReason || isNewDevice) {
        emitConsentedFamilySecurityEvent({
          userId: user.id,
          eventType: suspiciousReason ? 'suspicious_login' : 'new_device_login',
          title: suspiciousReason ? 'Suspicious sign-in detected' : 'New device login',
          body: suspiciousReason
            ? `${deviceMeta.deviceName} (${deviceMeta.osName}) — ${suspiciousReason}`
            : `Signed in on ${deviceMeta.deviceName} (${deviceMeta.osName})`,
          dedupSuffix: `${deviceMeta.deviceName}:${deviceMeta.osName}`,
          now,
        });
      }
    } else {
      ensureSecuritySettingsRow(user.id);
    }

    setSessionCookie(req, res, rawToken, SESSION_TTL_MS);
    res.json({
      token: rawToken,
      currentSessionId: sessionId,
      isNewUser,
      isNewDevice,
      user: buildSelfUserPayload(user),
    });
  });

  router.post('/auth/recover', (req, res) => {
    const ip = getClientIp(req);
    if (!checkRateLimit(`recover-ip:${ip}`, 10, 15 * 60_000)) {
      res.status(429).json({ error: 'Too many recovery attempts.' });
      return;
    }

    const rawPhone = typeof req.body?.phoneE164 === 'string' ? req.body.phoneE164 : '';
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const phoneE164 = normalizePhoneE164(rawPhone);
    if (!phoneE164 || !/^\d{4,8}$/.test(pin)) {
      res.status(400).json({ error: 'Phone number and 4–8 digit recovery PIN are required.' });
      return;
    }

    const user = db.prepare('SELECT * FROM users WHERE phone_e164 = ?').get(phoneE164) as
      | UserRow
      | undefined;
    if (!user || !user.recovery_pin_hash || !verifyPin(pin, user.recovery_pin_hash)) {
      res.status(401).json({ error: 'Invalid phone number or recovery PIN.' });
      return;
    }

    const now = Date.now();
    const deviceMeta = extractDeviceMetadata(req, req.body?.deviceHint);
    const deviceFingerprint = computeDeviceFingerprint(user.id, deviceMeta);
    const isNewDevice = !hasDeviceFingerprintForUser(user.id, deviceFingerprint);

    const { rawToken, sessionId } = createPersistentSession(user, deviceMeta, {
      deviceFingerprint,
      isNewDevice,
    });
    connectPhonebookWatchersForUser(user, false);
    notifyFriendsOnManualLogin(user);

    const suspiciousReason = detectSuspiciousLoginReason({
      userId: user.id,
      currentSessionId: sessionId,
      deviceMeta,
      authMethod: 'recover',
      priorFailedAttempts: 0,
      now,
    });
    emitLoginSecurityAlert({
      userId: user.id,
      sessionId,
      deviceMeta,
      isNewDevice,
      suspiciousReason,
      now,
    });
    if (suspiciousReason || isNewDevice) {
      emitConsentedFamilySecurityEvent({
        userId: user.id,
        eventType: suspiciousReason ? 'suspicious_login' : 'new_device_login',
        title: suspiciousReason
          ? 'Suspicious recovery sign-in detected'
          : 'New device recovery sign-in',
        body: suspiciousReason
          ? `${deviceMeta.deviceName} (${deviceMeta.osName}) — ${suspiciousReason}`
          : `Account recovered on ${deviceMeta.deviceName} (${deviceMeta.osName})`,
        dedupSuffix: `recover:${deviceMeta.deviceName}:${deviceMeta.osName}`,
        now,
      });
    }

    setSessionCookie(req, res, rawToken, SESSION_TTL_MS);
    res.json({
      token: rawToken,
      currentSessionId: sessionId,
      isNewDevice,
      user: buildSelfUserPayload(user),
    });
  });

  router.post('/auth/logout', (req: AuthedRequest, res) => {
    const authHeader = req.headers.authorization;
    const token =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : req.cookies?.easycall_sid;

    if (token) {
      const resolved = resolveOrRestoreSessionUser(token);
      const revokedSid = revokeSessionToken(token);
      if (resolved && 'user' in resolved) {
        recordManualLogout(resolved.user.id);
        if (revokedSid) {
          disconnectRevokedSessions(resolved.user.id, [revokedSid], 'logout');
        }
        sendToUser(resolved.user.id, { type: 'security:sessions_updated' });
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/users/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({
      user: buildSelfUserPayload(req.user!),
      token: req.refreshedToken || req.authToken,
      currentSessionId: req.sessionId || null,
    });
  });

  router.patch('/users/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body || {};

    const displayName =
      typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 60) : user.display_name;
    const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 160) : user.bio;
    const statusText =
      typeof body.statusText === 'string'
        ? body.statusText.trim().slice(0, 100)
        : user.status_text || '';
    const statusUpdatedAt =
      typeof body.statusText === 'string' && statusText !== (user.status_text || '')
        ? statusText
          ? Date.now()
          : 0
        : Number(user.status_updated_at || 0);

    let nextUsername: string | null = user.username || null;
    if (typeof body.username === 'string') {
      const trimmedRaw = body.username.trim();
      if (!trimmedRaw) {
        nextUsername = null;
      } else {
        const check = validateAndCheckUsername(trimmedRaw, user.id);
        if (!check.valid) {
          res.status(400).json({ error: check.error || 'Invalid username format.' });
          return;
        }
        if (!check.available) {
          res.status(409).json({ error: check.error || 'This username is already taken.' });
          return;
        }
        nextUsername = check.normalized;
      }
    }

    const language =
      typeof body.language === 'string'
        ? normalizeAppLanguage(body.language, user.language || 'en')
        : user.language || 'en';
    const discoverableByPhone =
      typeof body.discoverableByPhone === 'boolean'
        ? body.discoverableByPhone
          ? 1
          : 0
        : user.discoverable_by_phone;
    const discoverableByName =
      typeof body.discoverableByName === 'boolean'
        ? body.discoverableByName
          ? 1
          : 0
        : user.discoverable_by_name;
    const showOnlineStatus =
      typeof body.showOnlineStatus === 'boolean'
        ? body.showOnlineStatus
          ? 1
          : 0
        : user.show_online_status;
    const dataSaver =
      typeof body.dataSaver === 'boolean' ? (body.dataSaver ? 1 : 0) : user.data_saver;

    let recoveryPinHash = user.recovery_pin_hash;
    let recoveryPinUpdated = false;
    if (typeof body.recoveryPin === 'string' && body.recoveryPin.trim().length > 0) {
      const pin = body.recoveryPin.trim();
      if (!/^\d{4,8}$/.test(pin)) {
        res.status(400).json({ error: 'Recovery PIN must be 4 to 8 digits.' });
        return;
      }
      recoveryPinHash = hashPin(pin);
      recoveryPinUpdated = true;
    }

    try {
      db.prepare(
        `UPDATE users
         SET display_name = ?, username = ?, bio = ?, status_text = ?, status_updated_at = ?, language = ?,
             discoverable_by_phone = ?, discoverable_by_name = ?,
             show_online_status = ?, data_saver = ?, recovery_pin_hash = ?
         WHERE id = ?`
      ).run(
        displayName,
        nextUsername,
        bio,
        statusText,
        statusUpdatedAt,
        language,
        discoverableByPhone,
        discoverableByName,
        showOnlineStatus,
        dataSaver,
        recoveryPinHash,
        user.id
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.toLowerCase().includes('unique')) {
        res.status(409).json({ error: 'This username is already taken.' });
        return;
      }
      throw err;
    }

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
    if (typeof body.showOnlineStatus === 'boolean' && showOnlineStatus !== user.show_online_status) {
      syncPrivacyPresenceFromLegacyFlag(user.id, Boolean(showOnlineStatus));
      broadcastPresenceToFriends(user.id, isUserOnline(user.id));
    }
    if (typeof body.dataSaver === 'boolean') {
      updateStorageAndDataSettings(user.id, { lowDataMode: Boolean(body.dataSaver) });
      sendToUser(user.id, {
        type: 'storage:settings_updated',
        settings: getStorageAndDataSettings(user.id),
      });
    }
    updateContactPreferences(user.id, {
      autoContactSync:
        typeof body.autoContactSync === 'boolean' ? body.autoContactSync : undefined,
      notifyContactJoined:
        typeof body.notifyContactJoined === 'boolean' ? body.notifyContactJoined : undefined,
      notifyFriendLogin:
        typeof body.notifyFriendLogin === 'boolean' ? body.notifyFriendLogin : undefined,
    });
    if (updated.discoverable_by_phone && !user.discoverable_by_phone) {
      connectPhonebookWatchersForUser(updated, false);
    }
    let nextToken = req.refreshedToken || req.authToken;
    if (
      updated.display_name !== user.display_name ||
      updated.language !== user.language ||
      !nextToken
    ) {
      const rotated = rotateSessionTokenForId(updated, req.sessionId);
      if (rotated) {
        nextToken = rotated;
      } else {
        const fresh = createPersistentSession(updated, extractDeviceMetadata(req));
        nextToken = fresh.rawToken;
      }
      setSessionCookie(req, res, nextToken, COOKIE_MAX_AGE_MS);
    }
    if (recoveryPinUpdated) {
      if (getNotificationSettings(user.id).accountSecurityAlerts) {
        createAppNotification({
          userId: user.id,
          type: 'security_recovery_pin',
          category: 'security',
          title: 'Recovery PIN updated',
          body: 'Your Account Recovery PIN was updated.',
          sessionId: req.sessionId || null,
          dedupKey: `sec_rec_pin:${user.id}:${Math.floor(Date.now() / 10000)}`,
          meta: { targetType: 'security', subView: 'passcode' },
        });
      }
      emitConsentedFamilySecurityEvent({
        userId: user.id,
        eventType: 'recovery_event',
        title: 'Recovery PIN updated',
        body: 'Account Recovery PIN settings were updated.',
        dedupSuffix: 'rec_pin',
      });
    }
    res.json({ user: buildSelfUserPayload(updated), token: nextToken });
  });

  router.delete('/users/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const confirmPhrase =
      typeof req.body?.confirmPhrase === 'string' ? req.body.confirmPhrase.trim().toUpperCase() : '';
    const method = typeof req.body?.method === 'string' ? req.body.method.trim() : '';
    if (confirmPhrase !== 'DELETE') {
      res.status(400).json({ error: 'Type DELETE to confirm permanent account deletion.' });
      return;
    }
    const reauth = verifyReauthForAccountDeletion({
      user,
      method,
      otpCode: typeof req.body?.code === 'string' ? req.body.code : undefined,
      pin: typeof req.body?.pin === 'string' ? req.body.pin : undefined,
    });
    if (!reauth.ok) {
      res.status(reauth.status).json({ error: reauth.error });
      return;
    }

    const { revokedSids, affectedFamilyMemberIds } = deleteUserAccountSafely(user.id);
    disconnectRevokedSessions(user.id, revokedSids, 'account_deleted');
    for (const memberId of affectedFamilyMemberIds) {
      sendToUser(memberId, { type: 'family:updated' });
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.post('/uploads/image', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`upload:${user.id}`, 20, 10 * 60_000)) {
      res.status(429).json({ error: 'Upload rate limit reached.' });
      return;
    }

    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const purpose =
      req.body?.purpose === 'chat'
        ? 'chat'
        : req.body?.purpose === 'story'
          ? 'story'
          : req.body?.purpose === 'group_avatar'
            ? 'group_avatar'
            : req.body?.purpose === 'wallpaper'
              ? 'wallpaper'
              : 'avatar';
    const match = dataUrl.match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Only JPEG, PNG, or WebP images are permitted.' });
      return;
    }

    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length === 0 || buffer.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'Image must be smaller than 2 MB.' });
      return;
    }

    const detected = detectImageMimeFromMagicBytes(buffer);
    if (!detected) {
      res.status(400).json({ error: 'Invalid or unsafe image file content.' });
      return;
    }

    const uploadId = crypto.randomUUID();
    const fileName = `${uploadId}.${detected.ext}`;
    const safePath = resolveSafeUploadPath(fileName);
    if (!safePath) {
      res.status(500).json({ error: 'Storage path validation failed.' });
      return;
    }

    fs.writeFileSync(safePath, buffer);
    db.prepare(
      `INSERT INTO uploads (id, owner_id, mime_type, file_name, size_bytes, purpose, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(uploadId, user.id, detected.mime, fileName, buffer.length, purpose, Date.now());

    if (purpose === 'avatar') {
      if (user.avatar_id) {
        const prev = db
          .prepare('SELECT file_name FROM uploads WHERE id = ? AND owner_id = ?')
          .get(user.avatar_id, user.id) as { file_name: string } | undefined;
        if (prev) {
          const prevPath = resolveSafeUploadPath(prev.file_name);
          if (prevPath && fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
          db.prepare('DELETE FROM uploads WHERE id = ?').run(user.avatar_id);
        }
      }
      db.prepare('UPDATE users SET avatar_id = ? WHERE id = ?').run(uploadId, user.id);
    }

    res.json({
      uploadId,
      url:
        purpose === 'chat' || purpose === 'wallpaper'
          ? `/api/uploads/${uploadId}?mt=${encodeURIComponent(createSignedMediaToken(uploadId, user.id))}`
          : `/api/uploads/${uploadId}`,
    });
  });

  router.post(
    '/uploads/chat-media',
    requireAuth,
    express.raw({
      type: () => true,
      limit: '26mb',
    }),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!checkRateLimit(`upload-chat-media:${user.id}`, 40, 10 * 60_000)) {
        res.status(429).json({ error: 'Upload rate limit reached. Please wait a moment.' });
        return;
      }

      const rawKind = typeof req.query.kind === 'string' ? req.query.kind.trim().toLowerCase() : 'file';
      const kind: 'image' | 'video' | 'audio' | 'file' =
        rawKind === 'image' || rawKind === 'video' || rawKind === 'audio' ? rawKind : 'file';
      const originalName = sanitizeUploadFileName(
        typeof req.query.name === 'string' ? req.query.name : `media`
      );
      const hintMime = typeof req.query.mime === 'string' ? req.query.mime.trim().toLowerCase() : '';

      const buffer = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buffer || buffer.length === 0) {
        res.status(400).json({ error: 'Uploaded file cannot be empty.' });
        return;
      }

      let detectedMime = '';
      let ext = '';
      let displayFileName = originalName;
      let purpose = 'chat_file';

      if (kind === 'image') {
        if (buffer.length > 5 * 1024 * 1024) {
          res.status(400).json({ error: 'Image must be smaller than 5 MB.' });
          return;
        }
        const detected = detectImageMimeFromMagicBytes(buffer);
        if (!detected) {
          res.status(400).json({ error: 'Only JPEG, PNG, or WebP images are permitted.' });
          return;
        }
        detectedMime = detected.mime;
        ext = detected.ext;
        purpose = 'chat_image';
        if (!/\.(jpe?g|png|webp)$/i.test(displayFileName)) {
          displayFileName = `photo.${ext}`;
        }
      } else if (kind === 'video') {
        if (buffer.length > 25 * 1024 * 1024) {
          res.status(400).json({ error: 'Video must be smaller than 25 MB.' });
          return;
        }
        const detected = detectVideoMimeFromMagicBytes(buffer);
        if (!detected) {
          res.status(400).json({ error: 'Only MP4, MOV, or WebM videos are permitted.' });
          return;
        }
        detectedMime = detected.mime;
        ext = detected.ext;
        purpose = 'chat_video';
        if (!/\.(mp4|mov|webm)$/i.test(displayFileName)) {
          displayFileName = `video.${ext}`;
        }
      } else if (kind === 'audio') {
        if (buffer.length > 12 * 1024 * 1024) {
          res.status(400).json({ error: 'Voice message must be smaller than 12 MB.' });
          return;
        }
        const detected = detectAudioMimeFromMagicBytes(buffer, hintMime);
        if (!detected) {
          res.status(400).json({ error: 'Unsupported audio recording format.' });
          return;
        }
        detectedMime = detected.mime;
        ext = detected.ext;
        purpose = 'chat_audio';
        if (!/\.(webm|ogg|m4a|mp3|wav|aac|3gp|amr)$/i.test(displayFileName)) {
          displayFileName = `voice-note.${ext}`;
        }
      } else {
        if (buffer.length > 20 * 1024 * 1024) {
          res.status(400).json({ error: 'File must be smaller than 20 MB.' });
          return;
        }
        const doc = validateSafeChatDocument(buffer, originalName);
        if (!doc) {
          res.status(400).json({
            error:
              'Unsupported or unsafe file type. Allowed: PDF, DOC/DOCX, XLS/XLSX, PPT/PPTX, TXT, CSV, RTF, JSON, ZIP.',
          });
          return;
        }
        detectedMime = doc.mime;
        ext = doc.ext;
        displayFileName = doc.safeName;
        purpose = 'chat_file';
      }

      const uploadId = crypto.randomUUID();
      const storedFileName = `${uploadId}.${ext}`;
      const safePath = resolveSafeUploadPath(storedFileName);
      if (!safePath) {
        res.status(500).json({ error: 'Storage path validation failed.' });
        return;
      }

      fs.writeFileSync(safePath, buffer);
      db.prepare(
        `INSERT INTO uploads (id, owner_id, mime_type, file_name, size_bytes, purpose, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(uploadId, user.id, detectedMime, storedFileName, buffer.length, purpose, Date.now());

      const mt = createSignedMediaToken(uploadId, user.id);
      res.json({
        uploadId,
        msgType: kind,
        mimeType: detectedMime,
        fileName: displayFileName,
        sizeBytes: buffer.length,
        url: `/api/uploads/${uploadId}?mt=${encodeURIComponent(mt)}`,
      });
    }
  );

  router.post(
    '/uploads/story-video',
    requireAuth,
    express.raw({
      type: ['video/mp4', 'video/webm', 'video/quicktime', 'application/octet-stream'],
      limit: '25mb',
    }),
    (req: AuthedRequest, res) => {
      const user = req.user!;
      if (!checkRateLimit(`upload-video:${user.id}`, 10, 10 * 60_000)) {
        res.status(429).json({ error: 'Video upload rate limit reached.' });
        return;
      }

      const buffer = Buffer.isBuffer(req.body) ? req.body : null;
      if (!buffer || buffer.length === 0 || buffer.length > 25 * 1024 * 1024) {
        res.status(400).json({ error: 'Video must be non-empty and under 25 MB.' });
        return;
      }

      const detected = detectVideoMimeFromMagicBytes(buffer);
      if (!detected) {
        res.status(400).json({ error: 'Only MP4, MOV, or WebM videos are permitted.' });
        return;
      }

      const uploadId = crypto.randomUUID();
      const fileName = `${uploadId}.${detected.ext}`;
      const safePath = resolveSafeUploadPath(fileName);
      if (!safePath) {
        res.status(500).json({ error: 'Storage path validation failed.' });
        return;
      }

      fs.writeFileSync(safePath, buffer);
      db.prepare(
        `INSERT INTO uploads (id, owner_id, mime_type, file_name, size_bytes, purpose, created_at)
         VALUES (?, ?, ?, ?, ?, 'story_video', ?)`
      ).run(uploadId, user.id, detected.mime, fileName, buffer.length, Date.now());

      res.json({
        uploadId,
        url: `/api/uploads/${uploadId}`,
      });
    }
  );

  router.delete('/users/me/avatar', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.avatar_id) {
      const prev = db
        .prepare('SELECT file_name FROM uploads WHERE id = ? AND owner_id = ?')
        .get(user.avatar_id, user.id) as { file_name: string } | undefined;
      if (prev) {
        const prevPath = resolveSafeUploadPath(prev.file_name);
        if (prevPath && fs.existsSync(prevPath)) fs.unlinkSync(prevPath);
        db.prepare('DELETE FROM uploads WHERE id = ?').run(user.avatar_id);
      }
      db.prepare('UPDATE users SET avatar_id = NULL WHERE id = ?').run(user.id);
    }
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
    res.json({ user: buildSelfUserPayload(updated) });
  });

  router.get('/uploads/:id', (req, res) => {
    const id = req.params.id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      res.status(404).end();
      return;
    }
    const row = db
      .prepare('SELECT owner_id, mime_type, file_name, purpose FROM uploads WHERE id = ?')
      .get(id) as
      | { owner_id: string; mime_type: string; file_name: string; purpose: string }
      | undefined;
    if (!row) {
      res.status(404).end();
      return;
    }

    // Secure private chat & wallpaper uploads against public unrestricted links
    if (row.purpose === 'chat' || row.purpose.startsWith('chat_') || row.purpose === 'wallpaper') {
      let viewerId: string | null = null;
      const authHeader = req.headers.authorization;
      let sessionTok: string | null = null;
      if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
        sessionTok = authHeader.slice(7).trim();
      } else if (req.cookies && typeof req.cookies.easycall_sid === 'string' && req.cookies.easycall_sid) {
        sessionTok = req.cookies.easycall_sid;
      }
      if (sessionTok) {
        const resolved = resolveOrRestoreSessionUser(sessionTok);
        if (resolved && 'user' in resolved) {
          viewerId = resolved.user.id;
        }
      }
      if (!viewerId && typeof req.query.mt === 'string') {
        viewerId = verifySignedMediaToken(req.query.mt, id);
      }
      if (!viewerId) {
        res.status(401).json({ error: 'Authentication required to access private media.' });
        return;
      }

      if (row.purpose === 'wallpaper') {
        if (row.owner_id !== viewerId) {
          res.status(403).json({ error: 'You do not have access to this wallpaper.' });
          return;
        }
      } else if (row.owner_id !== viewerId) {
        const participantMsg = db
          .prepare(
            `SELECT id FROM messages
             WHERE (image_id = ? OR media_upload_id = ?)
               AND deleted_for_everyone_at IS NULL
               AND (
                 sender_id = ?
                 OR receiver_id = ?
                 OR (group_id IS NOT NULL AND EXISTS (
                   SELECT 1 FROM chat_group_members gm WHERE gm.group_id = messages.group_id AND gm.user_id = ?
                 ))
               )
             LIMIT 1`
          )
          .get(id, id, viewerId, viewerId, viewerId);
        if (!participantMsg) {
          res.status(403).json({ error: 'You do not have access to this media.' });
          return;
        }
      }
    }

    const safePath = resolveSafeUploadPath(row.file_name);
    if (!safePath || !fs.existsSync(safePath)) {
      res.status(404).end();
      return;
    }
    const stat = fs.statSync(safePath);
    const total = stat.size;
    res.setHeader('Content-Type', row.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    const forceDownload = req.query.download === '1' || row.purpose === 'chat_file';
    if (forceDownload) {
      const requestedName =
        typeof req.query.name === 'string' && req.query.name.trim()
          ? sanitizeUploadFileName(req.query.name)
          : row.file_name;
      res.setHeader('Content-Disposition', `attachment; filename="${requestedName.replace(/"/g, '')}"`);
    }

    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=') && total > 0) {
      const parts = rangeHeader.replace(/^bytes=/, '').split('-');
      const start = Math.max(0, parseInt(parts[0] || '0', 10) || 0);
      const parsedEnd = parts[1] ? parseInt(parts[1], 10) : total - 1;
      const end = Number.isFinite(parsedEnd) ? Math.min(total - 1, parsedEnd) : total - 1;
      if (start <= end && start < total) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(safePath, { start, end }).pipe(res);
        return;
      }
    }
    res.setHeader('Content-Length', String(total));
    fs.createReadStream(safePath).pipe(res);
  });

  router.get('/users/search', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`search:${user.id}`, 60, 60_000)) {
      res.status(429).json({ error: 'Search rate limit reached. Please slow down.' });
      return;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) {
      res.json({ results: [] });
      return;
    }

    const exactPhone = normalizePhoneE164(q);
    const cleanedCode = q.replace(/\s+/g, '');
    const isCountryCode = /^\+[1-9]\d{0,3}$/.test(cleanedCode);
    const digitsOnly = q.replace(/\D/g, '');
    const isPhoneQuery =
      Boolean(exactPhone) ||
      (digitsOnly.length >= 3 && q.replace(/[\s\-()+.]/g, '') === digitsOnly);

    let rows: UserRow[] = [];

    if (exactPhone) {
      const noPlus = exactPhone.slice(1);
      rows = db
        .prepare(
          `SELECT * FROM users
           WHERE id != ? AND (phone_e164 = ? OR phone_e164 LIKE ?)
           ORDER BY last_seen_at DESC
           LIMIT 20`
        )
        .all(user.id, exactPhone, `%${noPlus}%`) as unknown as UserRow[];
    } else if (isCountryCode) {
      const prefixPattern = `${cleanedCode}%`;
      rows = db
        .prepare(
          `SELECT * FROM users
           WHERE (country_code = ? OR phone_e164 LIKE ?) AND id != ?
           ORDER BY last_seen_at DESC
           LIMIT 25`
        )
        .all(cleanedCode, prefixPattern, user.id) as unknown as UserRow[];
    } else if (isPhoneQuery) {
      const strippedDigits = digitsOnly.replace(/^0+/, '') || digitsOnly;
      const containsDigits = `%${digitsOnly}%`;
      const containsStripped = `%${strippedDigits}%`;
      rows = db
        .prepare(
          `SELECT * FROM users
           WHERE id != ? AND (phone_e164 LIKE ? OR phone_e164 LIKE ?)
           ORDER BY last_seen_at DESC
           LIMIT 25`
        )
        .all(user.id, containsDigits, containsStripped) as unknown as UserRow[];
    } else {
      const cleanHandle = q.replace(/^@+/, '').toLowerCase();
      const pattern = `%${q}%`;
      const handlePattern = `%${cleanHandle}%`;
      rows = db
        .prepare(
          `SELECT * FROM users
           WHERE id != ? AND (
             display_name LIKE ? COLLATE NOCASE
             OR (username IS NOT NULL AND lower(username) LIKE ?)
             OR phone_e164 LIKE ?
             OR qr_token = ?
             OR id IN (SELECT contact_user_id FROM synced_contacts WHERE owner_id = ? AND saved_name LIKE ? COLLATE NOCASE)
             OR phone_e164 IN (SELECT phone_e164 FROM saved_phonebook_contacts WHERE owner_id = ? AND saved_name LIKE ? COLLATE NOCASE)
           )
           ORDER BY last_seen_at DESC
           LIMIT 25`
        )
        .all(
          user.id,
          pattern,
          handlePattern,
          pattern,
          q,
          user.id,
          pattern,
          user.id,
          pattern
        ) as unknown as UserRow[];
    }

    const nameMaps = getSavedContactNamesByOwner(user.id);
    const results = rows
      .filter((r) => !isBlockedBetween(user.id, r.id))
      .map((r) => {
        const friend = isFriendOrSyncedContact(user.id, r.id);
        const pendingOut =
          !friend &&
          Boolean(
            db
              .prepare(
                `SELECT 1 FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`
              )
              .get(user.id, r.id)
          );
        const pendingIn =
          !friend &&
          Boolean(
            db
              .prepare(
                `SELECT 1 FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`
              )
              .get(r.id, user.id)
          );
        const savedBase = applySavedNameView(user.id, r, friend || Boolean(r.discoverable_by_phone), nameMaps);
        const masked = applyPrivacyToPublicUser(user.id, r, savedBase, isUserOnline);
        return {
          ...masked,
          isFriend: friend,
          requestStatus: friend
            ? 'accepted'
            : pendingOut
              ? 'outgoing_pending'
              : pendingIn
                ? 'incoming_pending'
                : 'none',
        };
      });

    res.json({ results });
  });

  router.get('/users/by-qr/:qrToken', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rawToken = req.params.qrToken.trim();
    const cleaned = rawToken.replace(/^easycall:\/\/user\//i, '').trim();

    const target = db.prepare('SELECT * FROM users WHERE qr_token = ?').get(cleaned) as
      | UserRow
      | undefined;

    if (!target || target.id === user.id || isBlockedBetween(user.id, target.id)) {
      res.status(404).json({ error: 'User QR code not found.' });
      return;
    }

    const friend = isFriendOrSyncedContact(user.id, target.id);
    const pendingOut =
      !friend &&
      Boolean(
        db
          .prepare(
            `SELECT 1 FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`
          )
          .get(user.id, target.id)
      );
    const pendingIn =
      !friend &&
      Boolean(
        db
          .prepare(
            `SELECT 1 FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`
          )
          .get(target.id, user.id)
      );

    const qrBase = applySavedNameView(user.id, target, friend);
    const qrMasked = applyPrivacyToPublicUser(user.id, target, qrBase, isUserOnline);

    res.json({
      user: {
        ...qrMasked,
        isFriend: friend,
        requestStatus: friend
          ? 'accepted'
          : pendingOut
            ? 'outgoing_pending'
            : pendingIn
              ? 'incoming_pending'
              : 'none',
      },
    });
  });

  router.get('/users/:userId/profile', requireAuth, (req: AuthedRequest, res) => {
    const viewer = req.user!;
    const targetUserId = String(req.params.userId || '').trim();
    if (!targetUserId) {
      res.status(400).json({ error: 'User ID is required.' });
      return;
    }
    const profile = resolveContactProfileForViewer(viewer.id, targetUserId);
    if (!profile) {
      res.status(404).json({ error: 'User profile not found.' });
      return;
    }
    res.json({ user: profile });
  });

  router.post('/contacts/match', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`contacts-match:${user.id}`, 30, 10 * 60_000)) {
      res.status(429).json({ error: 'Contact sync rate limit exceeded.' });
      return;
    }

    const rawContacts = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    const rawNumbers = Array.isArray(req.body?.numbers) ? req.body.numbers : [];
    const result = matchAndSyncPhonebookContacts(user, rawContacts, rawNumbers);
    res.json(result);
  });

  router.post('/contacts/clear-synced', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    clearUserSyncedPhonebook(user.id);
    sendToUser(user.id, { type: 'friends:refresh' });
    res.json({ ok: true });
  });

  router.get('/friends', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const now = Date.now();
    const contactPrefs = getContactPreferences(user.id);
    if (contactPrefs.autoContactSync) {
      // Catch-up link any saved phonebook numbers whose owners registered on EASY CALL
      db.prepare(
        `INSERT OR IGNORE INTO synced_contacts (owner_id, contact_user_id, saved_name, created_at)
         SELECT sp.owner_id, u.id, sp.saved_name, ?
         FROM saved_phonebook_contacts sp
         INNER JOIN users u ON u.phone_e164 = sp.phone_e164
         WHERE sp.owner_id = ?
           AND u.id != ?
           AND u.discoverable_by_phone = 1
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = sp.owner_id AND b.blocked_id = u.id)
                OR (b.blocker_id = u.id AND b.blocked_id = sp.owner_id)
           )`
      ).run(now, user.id, user.id);
    }

    const rows = db
      .prepare(
        `SELECT DISTINCT u.* FROM users u
         WHERE u.id != ? AND (
           u.id IN (
             SELECT CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
             FROM friendships f WHERE f.user_a = ? OR f.user_b = ?
           )
           OR u.id IN (
             SELECT sc.contact_user_id FROM synced_contacts sc WHERE sc.owner_id = ?
           )
         )
         ORDER BY u.display_name ASC, u.phone_e164 ASC`
      )
      .all(user.id, user.id, user.id, user.id, user.id) as unknown as UserRow[];

    const nameMaps = getSavedContactNamesByOwner(user.id);
    const friends = rows
      .filter((r) => !isBlockedBetween(user.id, r.id))
      .map((r) => {
        const base = applySavedNameView(user.id, r, true, nameMaps);
        return applyPrivacyToPublicUser(user.id, r, base, isUserOnline);
      });

    friends.sort((a, b) =>
      String(a.displayName || '').localeCompare(String(b.displayName || ''))
    );

    res.json({ friends });
  });

  router.delete('/friends/:friendId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const friendId = req.params.friendId;
    const [a, b] = normalizePair(user.id, friendId);
    db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b);
    db.prepare('DELETE FROM synced_contacts WHERE owner_id = ? AND contact_user_id = ?').run(
      user.id,
      friendId
    );
    const friendRow = db
      .prepare('SELECT phone_e164 FROM users WHERE id = ?')
      .get(friendId) as { phone_e164: string } | undefined;
    if (friendRow?.phone_e164) {
      db.prepare('DELETE FROM saved_phonebook_contacts WHERE owner_id = ? AND phone_e164 = ?').run(
        user.id,
        friendRow.phone_e164
      );
    }
    res.json({ ok: true });
  });

  router.get('/friend-requests', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const incoming = db
      .prepare(
        `SELECT fr.id AS fr_id, fr.created_at AS fr_created_at, u.*
         FROM friend_requests fr
         INNER JOIN users u ON u.id = fr.from_user_id
         WHERE fr.to_user_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`
      )
      .all(user.id) as unknown as Array<{ fr_id: string; fr_created_at: number } & UserRow>;

    const outgoing = db
      .prepare(
        `SELECT fr.id AS fr_id, fr.created_at AS fr_created_at, u.*
         FROM friend_requests fr
         INNER JOIN users u ON u.id = fr.to_user_id
         WHERE fr.from_user_id = ? AND fr.status = 'pending'
         ORDER BY fr.created_at DESC`
      )
      .all(user.id) as unknown as Array<{ fr_id: string; fr_created_at: number } & UserRow>;

    res.json({
      incoming: incoming.map((r) => ({
        requestId: r.fr_id,
        createdAt: r.fr_created_at,
        user: getPublicUserView(r, false),
      })),
      outgoing: outgoing.map((r) => ({
        requestId: r.fr_id,
        createdAt: r.fr_created_at,
        user: getPublicUserView(r, false),
      })),
    });
  });

  router.post('/friend-requests', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`fr-send:${user.id}`, 20, 60 * 60_000)) {
      res.status(429).json({ error: 'Friend request rate limit exceeded.' });
      return;
    }

    const toUserId = typeof req.body?.toUserId === 'string' ? req.body.toUserId : '';
    if (!toUserId || toUserId === user.id) {
      res.status(400).json({ error: 'Invalid target user.' });
      return;
    }

    const target = db.prepare('SELECT * FROM users WHERE id = ?').get(toUserId) as
      | UserRow
      | undefined;
    if (!target || isBlockedBetween(user.id, toUserId)) {
      res.status(403).json({ error: 'Cannot send friend request to this user.' });
      return;
    }

    if (areFriends(user.id, toUserId)) {
      res.status(409).json({ error: 'Already connected as friends.' });
      return;
    }

    const reversePending = db
      .prepare(
        `SELECT id FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`
      )
      .get(toUserId, user.id) as { id: string } | undefined;

    if (reversePending) {
      res.status(409).json({
        error: 'This person already sent you a request. Accept it in Friend Requests.',
      });
      return;
    }

    const now = Date.now();
    const existing = db
      .prepare('SELECT id, status FROM friend_requests WHERE from_user_id = ? AND to_user_id = ?')
      .get(user.id, toUserId) as { id: string; status: string } | undefined;

    let requestId: string;
    if (existing) {
      if (existing.status === 'pending') {
        res.status(409).json({ error: 'Friend request already pending.' });
        return;
      }
      requestId = existing.id;
      db.prepare(`UPDATE friend_requests SET status = 'pending', updated_at = ? WHERE id = ?`).run(
        now,
        requestId
      );
    } else {
      requestId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO friend_requests (id, from_user_id, to_user_id, status, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', ?, ?)`
      ).run(requestId, user.id, toUserId, now, now);
    }

    const senderName = user.display_name || user.phone_e164;
    createAppNotification({
      userId: toUserId,
      type: 'friend_request',
      category: 'account',
      title: 'New Friend Request',
      body: `${senderName} wants to connect with you.`,
      relatedUserId: user.id,
      avatarUrl: user.avatar_id ? `/api/uploads/${user.avatar_id}` : null,
      senderName,
      dedupKey: `fr:${requestId}`,
      meta: { targetType: 'profile', targetId: user.id, requestId },
      createdAt: now,
    });

    sendToUser(toUserId, {
      type: 'friend_request:new',
      requestId,
      fromUser: getPublicUserView(user, false),
    });

    res.json({ ok: true, requestId });
  });

  router.post('/friend-requests/:id/respond', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'reject' ? 'reject' : null;
    if (!action) {
      res.status(400).json({ error: 'Action must be accept or reject.' });
      return;
    }

    const fr = db
      .prepare(`SELECT * FROM friend_requests WHERE id = ? AND to_user_id = ? AND status = 'pending'`)
      .get(req.params.id, user.id) as
      | { id: string; from_user_id: string; to_user_id: string }
      | undefined;

    if (!fr) {
      res.status(404).json({ error: 'Pending friend request not found.' });
      return;
    }

    const now = Date.now();
    if (action === 'reject') {
      db.prepare(`UPDATE friend_requests SET status = 'rejected', updated_at = ? WHERE id = ?`).run(
        now,
        fr.id
      );
      db.prepare(
        `UPDATE notifications SET is_read = 1 WHERE user_id = ? AND related_user_id = ? AND type = 'friend_request'`
      ).run(user.id, fr.from_user_id);
      sendToUser(user.id, { type: 'notifications:refresh' });
      sendToUser(fr.from_user_id, { type: 'friends:refresh' });
      res.json({ ok: true, status: 'rejected' });
      return;
    }

    if (isBlockedBetween(user.id, fr.from_user_id)) {
      res.status(403).json({ error: 'Cannot accept blocked user.' });
      return;
    }

    db.prepare(`UPDATE friend_requests SET status = 'accepted', updated_at = ? WHERE id = ?`).run(
      now,
      fr.id
    );
    const [a, b] = normalizePair(fr.from_user_id, fr.to_user_id);
    db.prepare(
      `INSERT OR IGNORE INTO friendships (user_a, user_b, created_at) VALUES (?, ?, ?)`
    ).run(a, b, now);
    db.prepare(
      `UPDATE notifications SET is_read = 1 WHERE user_id = ? AND related_user_id = ? AND type = 'friend_request'`
    ).run(user.id, fr.from_user_id);

    const accepterName = user.display_name || user.phone_e164;
    createAppNotification({
      userId: fr.from_user_id,
      type: 'friend_accepted',
      category: 'account',
      title: 'Friend Request Accepted',
      body: `${accepterName} accepted your friend request. You can now call and message.`,
      relatedUserId: user.id,
      avatarUrl: user.avatar_id ? `/api/uploads/${user.avatar_id}` : null,
      senderName: accepterName,
      dedupKey: `fr_acc:${fr.id}`,
      meta: { targetType: 'chat', targetId: user.id },
      createdAt: now,
    });

    sendToUser(fr.from_user_id, {
      type: 'friend_request:accepted',
      friend: getPublicUserView(user, true),
    });
    sendToUser(fr.from_user_id, { type: 'friends:refresh' });
    sendToUser(user.id, { type: 'friends:refresh' });
    sendToUser(user.id, { type: 'notifications:refresh' });

    res.json({ ok: true, status: 'accepted' });
  });

  router.get('/blocks', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT u.*, b.created_at AS blocked_at
         FROM blocks b
         INNER JOIN users u ON u.id = b.blocked_id
         WHERE b.blocker_id = ?
         ORDER BY b.created_at DESC`
      )
      .all(user.id) as unknown as Array<UserRow & { blocked_at: number }>;

    const nameMaps = getSavedContactNamesByOwner(user.id);
    res.json({
      blocked: rows.map((r) => ({
        ...applySavedNameView(user.id, r, false, nameMaps),
        bio: '',
        lastSeenAt: 0,
        online: false,
        showOnlineStatus: false,
        blockedAt: r.blocked_at,
      })),
    });
  });

  router.post('/blocks', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const blockedId = typeof req.body?.userId === 'string' ? req.body.userId.trim() : '';
    if (!blockedId || blockedId === user.id) {
      res.status(400).json({ error: 'Invalid user to block.' });
      return;
    }

    const targetExists = db.prepare('SELECT id FROM users WHERE id = ?').get(blockedId);
    if (!targetExists) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }

    const now = Date.now();
    db.prepare(`INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)`).run(
      user.id,
      blockedId,
      now
    );

    const [a, b] = normalizePair(user.id, blockedId);
    db.prepare('DELETE FROM friendships WHERE user_a = ? AND user_b = ?').run(a, b);
    db.prepare(
      `DELETE FROM friend_requests
       WHERE (from_user_id = ? AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = ?)`
    ).run(user.id, blockedId, blockedId, user.id);

    terminateCallsBetweenUsers(user.id, blockedId);
    sendToUser(user.id, { type: 'friends:refresh' });
    sendToUser(blockedId, { type: 'friends:refresh' });
    res.json({ ok: true });
  });

  router.delete('/blocks/:userId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const targetId = typeof req.params.userId === 'string' ? req.params.userId.trim() : '';
    if (!targetId) {
      res.status(400).json({ error: 'Invalid user ID.' });
      return;
    }
    db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(
      user.id,
      targetId
    );
    sendToUser(user.id, { type: 'friends:refresh' });
    sendToUser(user.id, { type: 'stories:refresh' });
    res.json({ ok: true, unblockedUserId: targetId });
  });

  router.post('/reports', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`report:${user.id}`, 10, 60 * 60_000)) {
      res.status(429).json({ error: 'Report rate limit reached.' });
      return;
    }

    const reportedId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 80) : '';
    const details =
      typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 500) : '';

    if (!reportedId || reportedId === user.id || !reason) {
      res.status(400).json({ error: 'Target user and reason are required.' });
      return;
    }

    db.prepare(
      `INSERT INTO reports (id, reporter_id, reported_id, reason, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), user.id, reportedId, reason, details, Date.now());

    res.json({ ok: true });
  });

  router.get('/calls', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT c.*,
                cu.display_name AS caller_name, cu.phone_e164 AS caller_phone, cu.avatar_id AS caller_avatar, cu.country_iso AS caller_country,
                ru.display_name AS callee_name, ru.phone_e164 AS callee_phone, ru.avatar_id AS callee_avatar, ru.country_iso AS callee_country
         FROM call_records c
         INNER JOIN users cu ON cu.id = c.caller_id
         INNER JOIN users ru ON ru.id = c.callee_id
         WHERE (c.caller_id = ? AND c.hidden_for_caller = 0)
            OR (c.callee_id = ? AND c.hidden_for_callee = 0)
         ORDER BY c.started_at DESC
         LIMIT 100`
      )
      .all(user.id, user.id) as Array<{
      id: string;
      caller_id: string;
      callee_id: string;
      call_type: 'audio' | 'video';
      status: string;
      started_at: number;
      ended_at: number | null;
      duration_sec: number;
      callee_seen: number;
      caller_name: string;
      caller_phone: string;
      caller_avatar: string | null;
      caller_country: string;
      callee_name: string;
      callee_phone: string;
      callee_avatar: string | null;
      callee_country: string;
    }>;

    const nameMaps = getSavedContactNamesByOwner(user.id);
    const calls = rows.map((r) => {
      const isOutgoing = r.caller_id === user.id;
      const peerId = isOutgoing ? r.callee_id : r.caller_id;
      const peerPhone = isOutgoing ? r.callee_phone : r.caller_phone;
      const savedName = nameMaps.byUserId.get(peerId) || nameMaps.byPhone.get(peerPhone) || '';
      const peerName =
        savedName ||
        (isOutgoing ? r.callee_name || r.callee_phone : r.caller_name || r.caller_phone);
      const peerAvatar = isOutgoing ? r.callee_avatar : r.caller_avatar;
      const peerCountry = isOutgoing ? r.callee_country : r.caller_country;
      const mappedStatus = !isOutgoing && r.status === 'cancelled' ? 'missed' : r.status;
      return {
        id: r.id,
        peerId,
        peerName,
        peerAvatarUrl: peerAvatar ? `/api/uploads/${peerAvatar}` : null,
        peerCountryIso: peerCountry,
        direction: isOutgoing ? 'outgoing' : 'incoming',
        callType: r.call_type,
        status: mappedStatus,
        startedAt: r.started_at,
        endedAt: r.ended_at,
        durationSec: r.duration_sec,
        calleeSeen: isOutgoing ? true : Boolean(r.callee_seen),
        canCallback: !isBlockedBetween(user.id, peerId),
      };
    });

    res.json({ calls });
  });

  router.post('/calls/mark-seen', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const peerId = typeof req.body?.peerId === 'string' ? req.body.peerId.trim() : '';
    let callsChanged = 0;
    let notifsChanged = 0;
    if (peerId) {
      const callInfo = db
        .prepare(
          `UPDATE call_records SET callee_seen = 1
           WHERE callee_id = ? AND caller_id = ? AND callee_seen = 0`
        )
        .run(user.id, peerId);
      callsChanged = Number(callInfo?.changes || 0);
      const notifInfo = db
        .prepare(
          `UPDATE notifications SET is_read = 1
           WHERE user_id = ? AND category = 'missed_calls' AND related_user_id = ? AND is_read = 0`
        )
        .run(user.id, peerId);
      notifsChanged = Number(notifInfo?.changes || 0);
    } else {
      const callInfo = db
        .prepare(
          `UPDATE call_records SET callee_seen = 1
           WHERE callee_id = ? AND callee_seen = 0`
        )
        .run(user.id);
      callsChanged = Number(callInfo?.changes || 0);
      const notifInfo = db
        .prepare(
          `UPDATE notifications SET is_read = 1
           WHERE user_id = ? AND category = 'missed_calls' AND is_read = 0`
        )
        .run(user.id);
      notifsChanged = Number(notifInfo?.changes || 0);
    }
    if (notifsChanged > 0) {
      sendToUser(user.id, { type: 'notifications:refresh' });
    }
    if (callsChanged > 0) {
      sendToUser(user.id, { type: 'calls:refresh' });
    }
    res.json({ ok: true });
  });

  interface MessageDbRow {
    id: string;
    sender_id: string;
    receiver_id: string;
    group_id: string | null;
    body: string;
    image_id: string | null;
    status: string;
    created_at: number;
    client_msg_id: string | null;
    msg_type: string;
    media_upload_id: string | null;
    media_mime: string | null;
    media_name: string | null;
    media_size: number;
    media_duration_sec: number;
    reply_to_id: string | null;
    forwarded_from_id: string | null;
    edited_at: number | null;
    deleted_for_everyone_at: number | null;
    system_event?: string | null;
  }

  function signChatUploadUrl(uploadId: string | null, viewerId: string): string | null {
    if (!uploadId) return null;
    return `/api/uploads/${uploadId}?mt=${encodeURIComponent(createSignedMediaToken(uploadId, viewerId))}`;
  }

  function buildMessageReactions(messageId: string, viewerId: string) {
    const rows = db
      .prepare('SELECT user_id, emoji FROM message_reactions WHERE message_id = ? ORDER BY created_at ASC')
      .all(messageId) as Array<{ user_id: string; emoji: string }>;
    if (rows.length === 0) return [];
    const byEmoji = new Map<string, { emoji: string; count: number; reactedByMe: boolean }>();
    for (const r of rows) {
      const entry = byEmoji.get(r.emoji) || { emoji: r.emoji, count: 0, reactedByMe: false };
      entry.count += 1;
      if (r.user_id === viewerId) entry.reactedByMe = true;
      byEmoji.set(r.emoji, entry);
    }
    return Array.from(byEmoji.values());
  }

  function buildChatMessageDto(row: MessageDbRow, viewerId: string) {
    const isDeleted = Boolean(row.deleted_for_everyone_at);
    const isSystem = row.msg_type === 'system';
    const msgType = (row.msg_type || (row.image_id ? 'image' : 'text')) as
      | 'text'
      | 'image'
      | 'video'
      | 'audio'
      | 'file'
      | 'system';
    const effectiveImageId =
      !isDeleted && !isSystem && (msgType === 'image' || row.image_id)
        ? row.image_id || row.media_upload_id
        : null;
    const effectiveMediaId = !isDeleted && !isSystem ? row.media_upload_id || row.image_id : null;

    let replyTo: {
      id: string;
      senderId: string;
      senderName?: string;
      body: string;
      msgType?: string;
      mediaName?: string | null;
      deletedForEveryone?: boolean;
    } | null = null;

    if (row.reply_to_id) {
      const parent = db
        .prepare(
          `SELECT m.id, m.sender_id, m.body, m.msg_type, m.media_name, m.deleted_for_everyone_at,
                  u.display_name AS sender_name, u.phone_e164 AS sender_phone
           FROM messages m
           LEFT JOIN users u ON u.id = m.sender_id
           WHERE m.id = ?`
        )
        .get(row.reply_to_id) as
        | {
            id: string;
            sender_id: string;
            body: string;
            msg_type: string;
            media_name: string | null;
            deleted_for_everyone_at: number | null;
            sender_name?: string | null;
            sender_phone?: string | null;
          }
        | undefined;
      if (parent) {
        const hiddenForViewer = db
          .prepare('SELECT 1 FROM message_hidden WHERE message_id = ? AND user_id = ?')
          .get(parent.id, viewerId);
        const parentDeleted = Boolean(parent.deleted_for_everyone_at) || Boolean(hiddenForViewer);
        replyTo = {
          id: parent.id,
          senderId: parent.sender_id,
          senderName: parent.sender_name || parent.sender_phone || undefined,
          body: parentDeleted ? '' : parent.body,
          msgType: parent.msg_type || 'text',
          mediaName: parentDeleted ? null : parent.media_name,
          deletedForEveryone: parentDeleted,
        };
      }
    }

    let senderName: string | undefined;
    let senderAvatarUrl: string | null | undefined;
    let isPinned = false;
    if (row.group_id) {
      const sender = db
        .prepare('SELECT display_name, phone_e164, avatar_id FROM users WHERE id = ?')
        .get(row.sender_id) as
        | { display_name: string; phone_e164: string; avatar_id: string | null }
        | undefined;
      senderName = sender ? sender.display_name || sender.phone_e164 || 'Member' : 'Member';
      senderAvatarUrl = sender?.avatar_id ? `/api/uploads/${sender.avatar_id}` : null;
      if (!isDeleted && !isSystem) {
        const pinRow = db
          .prepare('SELECT 1 FROM group_pinned_messages WHERE group_id = ? AND message_id = ?')
          .get(row.group_id, row.id);
        isPinned = Boolean(pinRow);
      }
    }

    let resolvedStatus: 'sent' | 'delivered' | 'read' =
      row.status === 'read' ? 'read' : row.status === 'delivered' ? 'delivered' : 'sent';
    if (
      !row.group_id &&
      resolvedStatus === 'read' &&
      row.sender_id === viewerId &&
      !shouldExchangeReadReceipts(row.sender_id, row.receiver_id)
    ) {
      resolvedStatus = 'delivered';
    }

    return {
      id: row.id,
      senderId: row.sender_id,
      receiverId: row.receiver_id,
      groupId: row.group_id,
      clientMsgId: row.client_msg_id || undefined,
      senderName,
      senderAvatarUrl,
      msgType: isDeleted ? 'text' : msgType,
      systemEvent: row.system_event || null,
      body: isDeleted ? '' : row.body,
      imageUrl: signChatUploadUrl(effectiveImageId, viewerId),
      mediaUrl: signChatUploadUrl(effectiveMediaId, viewerId),
      mediaMime: isDeleted ? null : row.media_mime,
      mediaName: isDeleted ? null : row.media_name,
      mediaSize: isDeleted ? 0 : Number(row.media_size || 0),
      mediaDurationSec: isDeleted ? 0 : Number(row.media_duration_sec || 0),
      replyTo,
      forwardedFromId: isDeleted ? null : row.forwarded_from_id,
      editedAt: row.edited_at || null,
      deletedForEveryone: isDeleted,
      isPinned,
      reactions: isDeleted || isSystem ? [] : buildMessageReactions(row.id, viewerId),
      status: resolvedStatus,
      createdAt: row.created_at,
    };
  }

  router.get('/home-feed', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const peerActivity = new Map<
      string,
      {
        lastActivityAt: number;
        lastCall?: {
          id: string;
          direction: 'incoming' | 'outgoing';
          callType: 'audio' | 'video';
          status: string;
          durationSec: number;
          startedAt: number;
        };
        lastMessage?: {
          id: string;
          senderId: string;
          body: string;
          hasImage: boolean;
          msgType: string;
          mediaName: string | null;
          mediaDurationSec: number;
          status: string;
          deletedForEveryone: boolean;
          createdAt: number;
        };
        unreadCount: number;
        missedCount: number;
      }
    >();

    const callRows = db
      .prepare(
        `SELECT id, caller_id, callee_id, call_type, status, started_at, duration_sec, callee_seen
         FROM call_records
         WHERE (caller_id = ? AND hidden_for_caller = 0)
            OR (callee_id = ? AND hidden_for_callee = 0)
         ORDER BY started_at DESC
         LIMIT 200`
      )
      .all(user.id, user.id) as Array<{
      id: string;
      caller_id: string;
      callee_id: string;
      call_type: 'audio' | 'video';
      status: string;
      started_at: number;
      duration_sec: number;
      callee_seen: number;
    }>;

    for (const c of callRows) {
      const isOutgoing = c.caller_id === user.id;
      const peerId = isOutgoing ? c.callee_id : c.caller_id;
      if (peerId === user.id) continue;
      const existing = peerActivity.get(peerId) || {
        lastActivityAt: 0,
        unreadCount: 0,
        missedCount: 0,
      };
      const mappedStatus = !isOutgoing && c.status === 'cancelled' ? 'missed' : c.status;
      if (!existing.lastCall) {
        existing.lastCall = {
          id: c.id,
          direction: isOutgoing ? 'outgoing' : 'incoming',
          callType: c.call_type,
          status: mappedStatus,
          durationSec: c.duration_sec,
          startedAt: c.started_at,
        };
      }
      if (
        !isOutgoing &&
        !c.callee_seen &&
        (c.status === 'missed' || c.status === 'rejected' || c.status === 'cancelled')
      ) {
        existing.missedCount += 1;
      }
      if (c.started_at > existing.lastActivityAt) {
        existing.lastActivityAt = c.started_at;
      }
      peerActivity.set(peerId, existing);
    }

    const msgRows = db
      .prepare(
        `SELECT m.id, m.sender_id, m.receiver_id, m.body, m.image_id, m.msg_type, m.media_name,
                m.media_duration_sec, m.status, m.deleted_for_everyone_at, m.created_at
         FROM messages m
         LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
         WHERE (m.sender_id = ? OR m.receiver_id = ?)
           AND m.group_id IS NULL
           AND mh.message_id IS NULL
         ORDER BY m.created_at DESC
         LIMIT 400`
      )
      .all(user.id, user.id, user.id) as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      body: string;
      image_id: string | null;
      msg_type: string;
      media_name: string | null;
      media_duration_sec: number;
      status: string;
      deleted_for_everyone_at: number | null;
      created_at: number;
    }>;

    const prefRows = db
      .prepare(
        `SELECT peer_id, is_pinned, is_archived, is_muted, is_hidden, hide_previews, screenshot_protection, last_read_at
         FROM chat_preferences WHERE owner_id = ?`
      )
      .all(user.id) as Array<{
      peer_id: string;
      is_pinned: number;
      is_archived: number;
      is_muted: number;
      is_hidden: number;
      hide_previews: number;
      screenshot_protection: number;
      last_read_at: number;
    }>;
    const prefByPeer = new Map(prefRows.map((p) => [p.peer_id, p]));

    for (const m of msgRows) {
      const peerId = m.sender_id === user.id ? m.receiver_id : m.sender_id;
      if (peerId === user.id) continue;
      const existing = peerActivity.get(peerId) || {
        lastActivityAt: 0,
        unreadCount: 0,
        missedCount: 0,
      };
      const isDeleted = Boolean(m.deleted_for_everyone_at);
      if (!existing.lastMessage) {
        const maskedStatus =
          m.status === 'read' &&
          m.sender_id === user.id &&
          !shouldExchangeReadReceipts(user.id, peerId)
            ? 'delivered'
            : m.status;
        existing.lastMessage = {
          id: m.id,
          senderId: m.sender_id,
          body: isDeleted ? '' : m.body,
          hasImage: !isDeleted && (Boolean(m.image_id) || m.msg_type === 'image'),
          msgType: isDeleted ? 'text' : m.msg_type || (m.image_id ? 'image' : 'text'),
          mediaName: isDeleted ? null : m.media_name,
          mediaDurationSec: isDeleted ? 0 : Number(m.media_duration_sec || 0),
          status: maskedStatus,
          deletedForEveryone: isDeleted,
          createdAt: m.created_at,
        };
      }
      const prefLastRead = Number(prefByPeer.get(peerId)?.last_read_at || 0);
      if (
        m.receiver_id === user.id &&
        m.status !== 'read' &&
        m.created_at > prefLastRead &&
        !isDeleted
      ) {
        existing.unreadCount += 1;
      }
      if (m.created_at > existing.lastActivityAt) {
        existing.lastActivityAt = m.created_at;
      }
      peerActivity.set(peerId, existing);
    }

    const friendRows = db
      .prepare(
        `SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS peer_id, created_at
         FROM friendships WHERE user_a = ? OR user_b = ?`
      )
      .all(user.id, user.id, user.id) as Array<{ peer_id: string; created_at: number }>;

    for (const f of friendRows) {
      if (f.peer_id === user.id || peerActivity.has(f.peer_id)) continue;
      peerActivity.set(f.peer_id, {
        lastActivityAt: f.created_at,
        unreadCount: 0,
        missedCount: 0,
      });
    }

    const items: Array<Record<string, unknown>> = [];
    const userStmt = db.prepare('SELECT * FROM users WHERE id = ?');
    const feedNameMaps = getSavedContactNamesByOwner(user.id);
    let hiddenChatsCount = 0;

    for (const [peerId, info] of peerActivity.entries()) {
      if (isBlockedBetween(user.id, peerId)) continue;
      const peerRow = userStmt.get(peerId) as UserRow | undefined;
      if (!peerRow) continue;
      const prefs = prefByPeer.get(peerId);
      if (prefs?.is_hidden) {
        hiddenChatsCount += 1;
        continue;
      }
      const savedBase = applySavedNameView(user.id, peerRow, true, feedNameMaps);
      items.push({
        peer: applyPrivacyToPublicUser(user.id, peerRow, savedBase, isUserOnline),
        lastActivityAt: info.lastActivityAt,
        lastCall: info.lastCall || null,
        lastMessage: info.lastMessage || null,
        unreadCount: info.unreadCount,
        missedCount: info.missedCount,
        pinned: Boolean(prefs?.is_pinned),
        archived: Boolean(prefs?.is_archived),
        muted: Boolean(prefs?.is_muted),
        hidePreviews: Boolean(prefs?.hide_previews),
        screenshotProtection: Boolean(prefs?.screenshot_protection),
      });
    }

    items.sort((a, b) => Number(b.lastActivityAt) - Number(a.lastActivityAt));
    res.json({ items, hiddenChatsCount });
  });

  router.patch('/chats/:peerId/preferences', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const peerId = req.params.peerId;
    if (!peerId || peerId === user.id) {
      res.status(400).json({ error: 'Invalid chat peer.' });
      return;
    }
    const targetExists = db.prepare('SELECT 1 FROM users WHERE id = ?').get(peerId);
    if (!targetExists) {
      res.status(404).json({ error: 'Contact not found.' });
      return;
    }

    const existing = db
      .prepare(
        `SELECT is_pinned, is_archived, is_muted, is_hidden, hide_previews, screenshot_protection
         FROM chat_preferences WHERE owner_id = ? AND peer_id = ?`
      )
      .get(user.id, peerId) as
      | {
          is_pinned: number;
          is_archived: number;
          is_muted: number;
          is_hidden: number;
          hide_previews: number;
          screenshot_protection: number;
        }
      | undefined;

    if (typeof req.body?.isHidden === 'boolean') {
      if (req.body.isHidden) {
        const sec = ensureSecuritySettingsRow(user.id);
        if (!sec.app_passcode_hash) {
          res.status(400).json({
            error: 'Enable App Passcode Lock in Settings > Security before hiding chats.',
            passcodeRequired: true,
          });
          return;
        }
      } else if (existing?.is_hidden) {
        const headerTok = typeof req.headers['x-hidden-chat-unlock'] === 'string'
          ? req.headers['x-hidden-chat-unlock']
          : '';
        if (!verifyHiddenChatUnlockToken(user.id, req.sessionId || null, headerTok)) {
          res.status(423).json({
            error: 'Unlock Hidden Chats with your passcode before unhiding.',
            hiddenChatLocked: true,
          });
          return;
        }
      }
    }

    const nextPinned =
      typeof req.body?.isPinned === 'boolean' ? (req.body.isPinned ? 1 : 0) : existing?.is_pinned ?? 0;
    const nextArchived =
      typeof req.body?.isArchived === 'boolean'
        ? req.body.isArchived
          ? 1
          : 0
        : existing?.is_archived ?? 0;
    const nextMuted =
      typeof req.body?.isMuted === 'boolean' ? (req.body.isMuted ? 1 : 0) : existing?.is_muted ?? 0;
    const nextHidden =
      typeof req.body?.isHidden === 'boolean' ? (req.body.isHidden ? 1 : 0) : existing?.is_hidden ?? 0;
    const nextHidePreviews =
      typeof req.body?.hidePreviews === 'boolean'
        ? req.body.hidePreviews
          ? 1
          : 0
        : existing?.hide_previews ?? 0;
    const nextScreenshot =
      typeof req.body?.screenshotProtection === 'boolean'
        ? req.body.screenshotProtection
          ? 1
          : 0
        : existing?.screenshot_protection ?? 0;
    const now = Date.now();
    const hiddenAt = nextHidden ? (existing?.is_hidden ? now : now) : 0;

    db.prepare(
      `INSERT INTO chat_preferences (
         owner_id, peer_id, is_pinned, is_archived, is_muted, is_hidden, hidden_at,
         hide_previews, screenshot_protection, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(owner_id, peer_id) DO UPDATE SET
         is_pinned = excluded.is_pinned,
         is_archived = excluded.is_archived,
         is_muted = excluded.is_muted,
         is_hidden = excluded.is_hidden,
         hidden_at = excluded.hidden_at,
         hide_previews = excluded.hide_previews,
         screenshot_protection = excluded.screenshot_protection,
         updated_at = excluded.updated_at`
    ).run(
      user.id,
      peerId,
      nextPinned,
      nextArchived,
      nextMuted,
      nextHidden,
      hiddenAt,
      nextHidePreviews,
      nextScreenshot,
      now
    );

    const payload = {
      peerId,
      isPinned: Boolean(nextPinned),
      isArchived: Boolean(nextArchived),
      isMuted: Boolean(nextMuted),
      isHidden: Boolean(nextHidden),
      hidePreviews: Boolean(nextHidePreviews),
      screenshotProtection: Boolean(nextScreenshot),
    };
    sendToUser(user.id, { type: 'chat:preferences', ...payload });
    res.json(payload);
  });

  router.delete('/calls', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    db.prepare('UPDATE call_records SET hidden_for_caller = 1 WHERE caller_id = ?').run(user.id);
    db.prepare('UPDATE call_records SET hidden_for_callee = 1, callee_seen = 1 WHERE callee_id = ?').run(user.id);
    res.json({ ok: true });
  });

  router.get('/history/snapshot', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const msgRows = db
      .prepare(
        `SELECT m.*, su.phone_e164 AS sender_phone, ru.phone_e164 AS receiver_phone
         FROM messages m
         INNER JOIN users su ON su.id = m.sender_id
         INNER JOIN users ru ON ru.id = m.receiver_id
         LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
         WHERE (m.sender_id = ? OR m.receiver_id = ?) AND m.group_id IS NULL AND mh.message_id IS NULL
         ORDER BY m.created_at DESC
         LIMIT 600`
      )
      .all(user.id, user.id, user.id) as unknown as Array<
      MessageDbRow & { sender_phone: string; receiver_phone: string }
    >;

    const hiddenPeers = getHiddenPeerIdSet(user.id);
    const threads: Record<string, { peerId: string; peerPhone: string; messages: Array<Record<string, unknown>> }> = {};
    for (let i = msgRows.length - 1; i >= 0; i--) {
      const m = msgRows[i];
      const senderIsSelf = m.sender_id === user.id;
      const peerId = senderIsSelf ? m.receiver_id : m.sender_id;
      const peerPhone = senderIsSelf ? m.receiver_phone : m.sender_phone;
      if (!peerId || !peerPhone || isBlockedBetween(user.id, peerId) || hiddenPeers.has(peerId)) continue;
      if (!threads[peerPhone]) {
        threads[peerPhone] = { peerId, peerPhone, messages: [] };
      }
      threads[peerPhone].messages.push(buildChatMessageDto(m, user.id));
    }

    res.json({ threads });
  });

  router.post('/history/restore', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const now = Date.now();
    const rawSelf = req.body?.selfProfile;
    if (rawSelf && typeof rawSelf === 'object') {
      const safeName =
        typeof rawSelf.displayName === 'string' ? rawSelf.displayName.trim().slice(0, 60) : '';
      const safeBio = typeof rawSelf.bio === 'string' ? rawSelf.bio.trim().slice(0, 160) : '';
      const nextName = !user.display_name && safeName ? safeName : user.display_name;
      const nextBio = !user.bio && safeBio ? safeBio : user.bio;
      if (nextName !== user.display_name || nextBio !== user.bio) {
        db.prepare('UPDATE users SET display_name = ?, bio = ? WHERE id = ?').run(
          nextName,
          nextBio,
          user.id
        );
      }
    }
    const rawPeers = Array.isArray(req.body?.peers) ? req.body.peers.slice(0, 300) : [];
    const rawCalls = Array.isArray(req.body?.calls) ? req.body.calls.slice(0, 300) : [];
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages.slice(0, 3000) : [];

    const peerByPhone = new Map<string, UserRow>();
    const selectByPhone = db.prepare('SELECT * FROM users WHERE phone_e164 = ?');
    const insertStubPeer = db.prepare(
      `INSERT OR IGNORE INTO users (id, phone_e164, country_iso, country_code, display_name, qr_token, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertSyncedContact = db.prepare(
      `INSERT OR IGNORE INTO synced_contacts (owner_id, contact_user_id, created_at) VALUES (?, ?, ?)`
    );

    const resolveOrEnsurePeer = (rawPhone: string, displayName = '', countryIso = 'US'): UserRow | null => {
      const phone = normalizePhoneE164(rawPhone);
      if (!phone || phone === user.phone_e164) return null;
      const cached = peerByPhone.get(phone);
      if (cached) return cached;

      let peer = selectByPhone.get(phone) as UserRow | undefined;
      if (!peer) {
        const peerId = crypto.randomUUID();
        const qrToken = `EC-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
        const safeName = displayName.trim().slice(0, 60);
        const safeIso = /^[A-Z]{2}$/.test(countryIso.toUpperCase()) ? countryIso.toUpperCase() : 'US';
        insertStubPeer.run(peerId, phone, safeIso, user.country_code || '+1', safeName, qrToken, now, now);
        peer = selectByPhone.get(phone) as UserRow | undefined;
      }
      if (!peer || isBlockedBetween(user.id, peer.id)) return null;
      insertSyncedContact.run(user.id, peer.id, now);
      peerByPhone.set(phone, peer);
      return peer;
    };

    for (const p of rawPeers) {
      if (!p || typeof p !== 'object') continue;
      const phone = typeof p.phoneE164 === 'string' ? p.phoneE164 : '';
      const name = typeof p.displayName === 'string' ? p.displayName : '';
      const iso = typeof p.countryIso === 'string' ? p.countryIso : 'US';
      resolveOrEnsurePeer(phone, name, iso);
    }

    let restoredCalls = 0;
    const findExistingCall = db.prepare(
      `SELECT 1 FROM call_records
       WHERE id = ? OR (caller_id = ? AND callee_id = ? AND started_at = ?)`
    );
    const insertCall = db.prepare(
      `INSERT OR IGNORE INTO call_records
         (id, caller_id, callee_id, call_type, status, started_at, answered_at, ended_at, duration_sec, callee_seen)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    );

    for (const c of rawCalls) {
      if (!c || typeof c !== 'object') continue;
      const peerPhone = typeof c.peerPhone === 'string' ? c.peerPhone : '';
      const peerName = typeof c.peerName === 'string' ? c.peerName : '';
      const peerIso = typeof c.peerCountryIso === 'string' ? c.peerCountryIso : 'US';
      const peer = resolveOrEnsurePeer(peerPhone, peerName, peerIso);
      if (!peer) continue;

      const direction = c.direction === 'outgoing' ? 'outgoing' : 'incoming';
      const callType = c.callType === 'video' ? 'video' : 'audio';
      const allowedStatuses = new Set(['completed', 'missed', 'rejected', 'cancelled']);
      const status = typeof c.status === 'string' && allowedStatuses.has(c.status) ? c.status : 'missed';
      const startedAt = Number(c.startedAt);
      if (!Number.isFinite(startedAt) || startedAt <= 0 || startedAt > now + 60_000) continue;
      const endedAtRaw = Number(c.endedAt);
      const endedAt = Number.isFinite(endedAtRaw) && endedAtRaw >= startedAt ? endedAtRaw : startedAt;
      const durationSec = Math.max(0, Math.min(86400, Math.floor(Number(c.durationSec) || 0)));

      const callerId = direction === 'outgoing' ? user.id : peer.id;
      const calleeId = direction === 'outgoing' ? peer.id : user.id;
      const callId =
        typeof c.id === 'string' && c.id.length >= 8 && c.id.length <= 64
          ? c.id
          : crypto.randomUUID();

      if (findExistingCall.get(callId, callerId, calleeId, startedAt)) continue;
      const answeredAt = status === 'completed' ? startedAt : null;
      insertCall.run(callId, callerId, calleeId, callType, status, startedAt, answeredAt, endedAt, durationSec);
      restoredCalls += 1;
    }

    let restoredMessages = 0;
    const findUpload = db.prepare('SELECT id FROM uploads WHERE id = ?');
    const findExistingMsg = db.prepare(
      `SELECT 1 FROM messages
       WHERE id = ? OR (sender_id = ? AND receiver_id = ? AND created_at = ? AND body = ?)`
    );
    const insertMsg = db.prepare(
      `INSERT OR IGNORE INTO messages (
         id, sender_id, receiver_id, body, image_id, status, created_at,
         client_msg_id, msg_type, media_upload_id, media_mime, media_name,
         media_size, media_duration_sec, reply_to_id, forwarded_from_id
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const allowedMsgTypes = new Set(['text', 'image', 'video', 'audio', 'file', 'system']);

    for (const m of rawMessages) {
      if (!m || typeof m !== 'object') continue;
      const peerPhone = typeof m.peerPhone === 'string' ? m.peerPhone : '';
      const peer = resolveOrEnsurePeer(peerPhone);
      if (!peer) continue;

      const senderIsSelf = Boolean(m.senderIsSelf);
      const senderId = senderIsSelf ? user.id : peer.id;
      const receiverId = senderIsSelf ? peer.id : user.id;
      const createdAt = Number(m.createdAt);
      if (!Number.isFinite(createdAt) || createdAt <= 0 || createdAt > now + 60_000) continue;

      let body = typeof m.body === 'string' ? m.body.trim().slice(0, 2000) : '';
      let imageId: string | null = null;
      if (typeof m.imageUrl === 'string') {
        const match = m.imageUrl.match(/\/api\/uploads\/([0-9a-f-]{36})/i);
        if (match && findUpload.get(match[1])) {
          imageId = match[1];
        }
      }
      let mediaUploadId: string | null = null;
      if (typeof m.mediaUploadId === 'string' && findUpload.get(m.mediaUploadId)) {
        mediaUploadId = m.mediaUploadId;
      } else if (typeof m.mediaUrl === 'string') {
        const match = m.mediaUrl.match(/\/api\/uploads\/([0-9a-f-]{36})/i);
        if (match && findUpload.get(match[1])) {
          mediaUploadId = match[1];
        }
      }

      const rawType = typeof m.msgType === 'string' ? m.msgType.trim().toLowerCase() : '';
      const normalizedType = rawType === 'voice' ? 'audio' : rawType;
      const msgType = allowedMsgTypes.has(normalizedType)
        ? normalizedType
        : imageId
          ? 'image'
          : 'text';

      if (!body && !imageId && !mediaUploadId) {
        body =
          msgType === 'audio'
            ? '[Voice message]'
            : msgType === 'video'
              ? '[Video]'
              : msgType === 'file'
                ? '[File]'
                : '[Photo]';
      }
      const msgStatus = m.status === 'read' || m.status === 'delivered' ? m.status : 'sent';
      const msgId =
        typeof m.id === 'string' && m.id.length >= 8 && m.id.length <= 64
          ? m.id
          : crypto.randomUUID();

      const clientMsgId =
        typeof m.clientMsgId === 'string' && m.clientMsgId.trim()
          ? m.clientMsgId.trim().slice(0, 80)
          : null;
      const mediaMime = typeof m.mediaMime === 'string' ? m.mediaMime.slice(0, 120) : null;
      const mediaName = typeof m.mediaName === 'string' ? m.mediaName.slice(0, 200) : null;
      const mediaSize = Number.isFinite(Number(m.mediaSize))
        ? Math.max(0, Math.floor(Number(m.mediaSize)))
        : 0;
      const mediaDurationSec = Number.isFinite(Number(m.mediaDurationSec))
        ? Math.max(0, Number(m.mediaDurationSec))
        : 0;
      const replyToId = typeof m.replyToId === 'string' && m.replyToId ? m.replyToId.slice(0, 64) : null;
      const forwardedFromId =
        typeof m.forwardedFromId === 'string' && m.forwardedFromId
          ? m.forwardedFromId.slice(0, 64)
          : null;

      if (findExistingMsg.get(msgId, senderId, receiverId, createdAt, body)) continue;
      insertMsg.run(
        msgId,
        senderId,
        receiverId,
        body,
        imageId,
        msgStatus,
        createdAt,
        clientMsgId,
        msgType,
        mediaUploadId,
        mediaMime,
        mediaName,
        mediaSize,
        mediaDurationSec,
        replyToId,
        forwardedFromId
      );
      restoredMessages += 1;
    }

    res.json({ ok: true, restoredCalls, restoredMessages });
  });

  router.get('/messages/:friendId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const friendId = req.params.friendId;
    const targetExists = db.prepare('SELECT 1 FROM users WHERE id = ?').get(friendId);
    if (!targetExists || isBlockedBetween(user.id, friendId)) {
      res.status(403).json({ error: 'Unable to open chat with this user.' });
      return;
    }

    if (isChatHiddenByUser(user.id, friendId)) {
      const unlockTok =
        typeof req.headers['x-hidden-chat-unlock'] === 'string'
          ? req.headers['x-hidden-chat-unlock']
          : '';
      if (!verifyHiddenChatUnlockToken(user.id, req.sessionId || null, unlockTok)) {
        res.status(423).json({
          error: 'Hidden chat is locked. Unlock Hidden Chats with your passcode.',
          hiddenChatLocked: true,
        });
        return;
      }
    }

    const nowTs = Date.now();
    db.prepare(
      `INSERT INTO chat_preferences (owner_id, peer_id, last_read_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, peer_id) DO UPDATE SET
         last_read_at = MAX(chat_preferences.last_read_at, excluded.last_read_at)`
    ).run(user.id, friendId, nowTs, nowTs);

    const exchangeReadReceipts = shouldExchangeReadReceipts(user.id, friendId);
    const unreadRows = exchangeReadReceipts
      ? (db
          .prepare(
            `SELECT id FROM messages
             WHERE sender_id = ? AND receiver_id = ? AND group_id IS NULL AND status != 'read' AND deleted_for_everyone_at IS NULL`
          )
          .all(friendId, user.id) as Array<{ id: string }>)
      : [];

    if (exchangeReadReceipts && unreadRows.length > 0) {
      db.prepare(
        `UPDATE messages SET status = 'read'
         WHERE sender_id = ? AND receiver_id = ? AND group_id IS NULL AND status != 'read'`
      ).run(friendId, user.id);

      sendToUser(friendId, {
        type: 'chat:status',
        peerId: user.id,
        status: 'read',
        messageIds: unreadRows.map((r) => r.id),
      });
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 40;
    const rawBefore = Number(req.query.before);
    const hasBefore = Number.isFinite(rawBefore) && rawBefore > 0;
    const searchQ = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    let rows: MessageDbRow[];
    let hasMore = false;

    if (searchQ) {
      const pattern = `%${searchQ}%`;
      rows = db
        .prepare(
          `SELECT m.* FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id IS NULL
             AND mh.message_id IS NULL
             AND m.deleted_for_everyone_at IS NULL
             AND ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
             AND (LOWER(m.body) LIKE ? OR LOWER(COALESCE(m.media_name, '')) LIKE ?)
           ORDER BY m.created_at ASC
           LIMIT 100`
        )
        .all(user.id, user.id, friendId, friendId, user.id, pattern, pattern) as unknown as MessageDbRow[];
    } else if (hasBefore) {
      const descRows = db
        .prepare(
          `SELECT m.* FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id IS NULL
             AND mh.message_id IS NULL
             AND m.created_at < ?
             AND ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(user.id, rawBefore, user.id, friendId, friendId, user.id, limit + 1) as unknown as MessageDbRow[];
      hasMore = descRows.length > limit;
      rows = (hasMore ? descRows.slice(0, limit) : descRows).reverse();
    } else {
      const descRows = db
        .prepare(
          `SELECT m.* FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id IS NULL
             AND mh.message_id IS NULL
             AND ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(user.id, user.id, friendId, friendId, user.id, limit + 1) as unknown as MessageDbRow[];
      hasMore = descRows.length > limit;
      rows = (hasMore ? descRows.slice(0, limit) : descRows).reverse();
    }

    const prefs = db
      .prepare(
        `SELECT is_pinned, is_archived, is_muted, is_hidden, hide_previews, screenshot_protection
         FROM chat_preferences WHERE owner_id = ? AND peer_id = ?`
      )
      .get(user.id, friendId) as
      | {
          is_pinned: number;
          is_archived: number;
          is_muted: number;
          is_hidden: number;
          hide_previews: number;
          screenshot_protection: number;
        }
      | undefined;

    res.json({
      messages: rows.map((m) => buildChatMessageDto(m, user.id)),
      hasMore,
      nextBefore: hasMore && rows.length > 0 ? rows[0].created_at : null,
      preferences: {
        isPinned: Boolean(prefs?.is_pinned),
        isArchived: Boolean(prefs?.is_archived),
        isMuted: Boolean(prefs?.is_muted),
        isHidden: Boolean(prefs?.is_hidden),
        hidePreviews: Boolean(prefs?.hide_previews),
        screenshotProtection: Boolean(prefs?.screenshot_protection),
      },
    });
  });

  router.post('/messages/:friendId/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const friendId = req.params.friendId;
    if (!friendId || isBlockedBetween(user.id, friendId)) {
      res.status(403).json({ error: 'Cannot update read status.' });
      return;
    }
    if (isChatHiddenByUser(user.id, friendId)) {
      const unlockTok =
        typeof req.headers['x-hidden-chat-unlock'] === 'string'
          ? req.headers['x-hidden-chat-unlock']
          : '';
      if (!verifyHiddenChatUnlockToken(user.id, req.sessionId || null, unlockTok)) {
        res.status(423).json({
          error: 'Hidden chat is locked.',
          hiddenChatLocked: true,
        });
        return;
      }
    }

    const nowTs = Date.now();
    db.prepare(
      `INSERT INTO chat_preferences (owner_id, peer_id, last_read_at, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, peer_id) DO UPDATE SET
         last_read_at = MAX(chat_preferences.last_read_at, excluded.last_read_at)`
    ).run(user.id, friendId, nowTs, nowTs);

    const clearedNotifs = db
      .prepare(
        `UPDATE notifications SET is_read = 1
         WHERE user_id = ? AND category IN ('messages', 'voice_messages')
           AND related_user_id = ? AND is_read = 0`
      )
      .run(user.id, friendId);
    if (Number(clearedNotifs?.changes || 0) > 0) {
      sendToUser(user.id, { type: 'notifications:refresh' });
    }

    if (!shouldExchangeReadReceipts(user.id, friendId)) {
      res.json({ ok: true, count: 0, readReceiptsDisabled: true });
      return;
    }

    const unreadRows = db
      .prepare(
        `SELECT id FROM messages
         WHERE sender_id = ? AND receiver_id = ? AND group_id IS NULL AND status != 'read' AND deleted_for_everyone_at IS NULL`
      )
      .all(friendId, user.id) as Array<{ id: string }>;

    if (unreadRows.length > 0) {
      db.prepare(
        `UPDATE messages SET status = 'read'
         WHERE sender_id = ? AND receiver_id = ? AND group_id IS NULL AND status != 'read'`
      ).run(friendId, user.id);

      sendToUser(friendId, {
        type: 'chat:status',
        peerId: user.id,
        status: 'read',
        messageIds: unreadRows.map((r) => r.id),
      });
    }
    res.json({ ok: true, count: unreadRows.length });
  });

  router.post('/messages/:friendId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const friendId = req.params.friendId;
    const targetExists = db.prepare('SELECT 1 FROM users WHERE id = ?').get(friendId);
    if (!targetExists || isBlockedBetween(user.id, friendId)) {
      res.status(403).json({ error: 'Unable to send message to this user.' });
      return;
    }

    const clientMsgId =
      typeof req.body?.clientMsgId === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(req.body.clientMsgId)
        ? req.body.clientMsgId
        : null;

    if (clientMsgId) {
      const existing = db
        .prepare('SELECT * FROM messages WHERE sender_id = ? AND client_msg_id = ?')
        .get(user.id, clientMsgId) as unknown as MessageDbRow | undefined;
      if (existing) {
        res.json({ message: buildChatMessageDto(existing, user.id) });
        return;
      }
    }

    const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    const imageId =
      typeof req.body?.imageId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.imageId)
        ? req.body.imageId
        : null;
    const rawMediaUploadId =
      typeof req.body?.mediaUploadId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.mediaUploadId)
        ? req.body.mediaUploadId
        : null;

    const uploadRefId = rawMediaUploadId || imageId;
    let resolvedUpload:
      | { id: string; owner_id: string; mime_type: string; size_bytes: number; purpose: string }
      | undefined;

    if (uploadRefId) {
      resolvedUpload = db
        .prepare('SELECT id, owner_id, mime_type, size_bytes, purpose FROM uploads WHERE id = ?')
        .get(uploadRefId) as
        | { id: string; owner_id: string; mime_type: string; size_bytes: number; purpose: string }
        | undefined;
      if (!resolvedUpload) {
        res.status(400).json({ error: 'Referenced media upload was not found.' });
        return;
      }
      if (resolvedUpload.owner_id !== user.id) {
        const accessibleMsg = db
          .prepare(
            `SELECT 1 FROM messages
             WHERE (image_id = ? OR media_upload_id = ?)
               AND deleted_for_everyone_at IS NULL
               AND (sender_id = ? OR receiver_id = ?)
             LIMIT 1`
          )
          .get(uploadRefId, uploadRefId, user.id, user.id);
        if (!accessibleMsg) {
          res.status(403).json({ error: 'You cannot attach another user’s private media.' });
          return;
        }
      }
    }

    if (!body && !uploadRefId) {
      res.status(400).json({ error: 'Message text or attachment is required.' });
      return;
    }

    let msgType: 'text' | 'image' | 'video' | 'audio' | 'file' = 'text';
    const reqType = typeof req.body?.msgType === 'string' ? req.body.msgType.trim().toLowerCase() : '';
    if (reqType === 'voice' || reqType === 'audio') {
      msgType = 'audio';
    } else if (reqType === 'image' || reqType === 'video' || reqType === 'file') {
      msgType = reqType;
    } else if (resolvedUpload) {
      if (resolvedUpload.purpose === 'chat_video') msgType = 'video';
      else if (resolvedUpload.purpose === 'chat_audio') msgType = 'audio';
      else if (resolvedUpload.purpose === 'chat_file') msgType = 'file';
      else msgType = 'image';
    }

    let replyToId: string | null = null;
    if (typeof req.body?.replyToId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.replyToId)) {
      const replyRow = db
        .prepare(
          `SELECT id FROM messages
           WHERE id = ? AND group_id IS NULL
             AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))`
        )
        .get(req.body.replyToId, user.id, friendId, friendId, user.id) as { id: string } | undefined;
      if (replyRow) {
        replyToId = replyRow.id;
      }
    }

    let forwardedFromId: string | null = null;
    if (
      typeof req.body?.forwardedFromId === 'string' &&
      /^[0-9a-f-]{36}$/i.test(req.body.forwardedFromId)
    ) {
      const fwdRow = db
        .prepare(
          `SELECT id FROM messages
           WHERE id = ? AND (sender_id = ? OR receiver_id = ?) AND deleted_for_everyone_at IS NULL`
        )
        .get(req.body.forwardedFromId, user.id, user.id) as { id: string } | undefined;
      if (fwdRow) {
        forwardedFromId = fwdRow.id;
      }
    }

    const mediaName =
      typeof req.body?.mediaName === 'string' && req.body.mediaName.trim()
        ? sanitizeUploadFileName(req.body.mediaName)
        : null;
    const rawDuration = Number(req.body?.mediaDurationSec);
    const mediaDurationSec =
      Number.isFinite(rawDuration) && rawDuration > 0 ? Math.min(3600, Math.round(rawDuration * 10) / 10) : 0;

    const id = crypto.randomUUID();
    const now = Date.now();
    const delivered = isUserOnline(friendId) ? 'delivered' : 'sent';
    const effectiveImageId = msgType === 'image' ? uploadRefId : null;

    db.prepare(
      `INSERT INTO messages (
         id, sender_id, receiver_id, group_id, body, image_id, status, created_at,
         client_msg_id, msg_type, media_upload_id, media_mime, media_name, media_size,
         media_duration_sec, reply_to_id, forwarded_from_id
       )
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      user.id,
      friendId,
      body,
      effectiveImageId,
      delivered,
      now,
      clientMsgId,
      msgType,
      uploadRefId,
      resolvedUpload?.mime_type || null,
      mediaName,
      resolvedUpload?.size_bytes || 0,
      mediaDurationSec,
      replyToId,
      forwardedFromId
    );

    const savedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as unknown as MessageDbRow;
    const recipientPrefs = db
      .prepare(
        'SELECT is_muted, is_hidden, hide_previews FROM chat_preferences WHERE owner_id = ? AND peer_id = ?'
      )
      .get(friendId, user.id) as
      | { is_muted: number; is_hidden: number; hide_previews: number }
      | undefined;
    const recipientPrivacy = getPrivacySettings(friendId);
    const recipientNotifSettings = getNotificationSettings(friendId);
    const isHiddenChat = Boolean(recipientPrefs?.is_hidden);

    let isReplyToRecipient = false;
    if (replyToId) {
      const replyTarget = db
        .prepare('SELECT sender_id FROM messages WHERE id = ?')
        .get(replyToId) as { sender_id: string } | undefined;
      isReplyToRecipient = Boolean(replyTarget && replyTarget.sender_id === friendId);
    }

    const recipientSavedNames = getSavedContactNamesByOwner(friendId);
    const rawSenderName =
      recipientSavedNames.byUserId.get(user.id) ||
      recipientSavedNames.byPhone.get(user.phone_e164) ||
      user.display_name ||
      user.phone_e164;
    const rawAvatarUrl = user.avatar_id ? `/api/uploads/${user.avatar_id}` : null;

    const preview = buildSafeMessageNotificationPreview({
      senderName: rawSenderName,
      senderAvatarUrl: rawAvatarUrl,
      msgType,
      body,
      mediaName,
      mediaDurationSec,
      isHiddenChat,
      hideHiddenChatPreviews: recipientPrivacy.hideHiddenChatPreviews,
      chatHidePreviews: Boolean(recipientPrefs?.hide_previews),
      previewMode: recipientNotifSettings.messagePreviewMode,
      isReply: isReplyToRecipient,
    });

    const notifCategory = msgType === 'audio' ? 'voice_messages' : 'messages';
    const dedupKey = `dm:${id}`;
    const shouldAlert = recipientNotifSettings.messagesEnabled && !recipientPrefs?.is_muted;

    sendToUser(friendId, {
      type: 'chat:message',
      message: buildChatMessageDto(savedRow, friendId),
      senderName: preview.hideSender ? 'Hidden Chat' : rawSenderName,
      senderAvatarUrl: preview.avatarUrl,
      notificationTitle: preview.title,
      notificationBody: preview.body,
      notificationCategory: notifCategory,
      previewMode: recipientNotifSettings.messagePreviewMode,
      isMutedByRecipient: !shouldAlert,
      isHiddenByRecipient: isHiddenChat,
      suppressPreview: preview.suppressPreview,
      isReplyToRecipient,
      dedupKey,
      openTargetType: isHiddenChat ? 'hidden_chats' : 'chat',
      openTargetId: isHiddenChat ? null : user.id,
    });

    if (shouldAlert) {
      createAppNotification({
        userId: friendId,
        type: msgType === 'audio' ? 'chat_voice' : 'chat_message',
        category: notifCategory,
        title: preview.title,
        body: preview.body,
        relatedUserId: user.id,
        avatarUrl: preview.avatarUrl,
        senderName: preview.hideSender ? null : rawSenderName,
        dedupKey,
        meta: {
          targetType: isHiddenChat ? 'hidden_chats' : 'chat',
          targetId: isHiddenChat ? null : user.id,
          messageId: id,
          msgType,
          isHiddenChat,
          suppressPreview: preview.suppressPreview,
          previewMode: recipientNotifSettings.messagePreviewMode,
          isReply: isReplyToRecipient,
        },
        createdAt: now,
        emitRealtimeEvent: true,
      });
      dispatchFcmMessageNotification({
        recipientUserId: friendId,
        messageId: id,
        senderName: preview.hideSender ? 'Hidden Chat' : rawSenderName,
        notificationTitle: preview.title,
        notificationBody: preview.body,
        notificationCategory: notifCategory,
        msgType,
        soundPreset: recipientNotifSettings.messageSound || 'default',
        vibrate: recipientNotifSettings.messageVibration,
        suppressPreview: preview.suppressPreview,
        dedupKey,
        openTargetType: isHiddenChat ? 'hidden_chats' : 'chat',
        openTargetId: isHiddenChat ? null : user.id,
      });
    }

    res.json({ message: buildChatMessageDto(savedRow, user.id) });
  });

  router.patch('/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const messageId = req.params.messageId;
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND group_id IS NULL')
      .get(messageId) as unknown as MessageDbRow | undefined;
    if (!row || row.sender_id !== user.id) {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    if (row.deleted_for_everyone_at) {
      res.status(400).json({ error: 'Deleted messages cannot be edited.' });
      return;
    }
    if (Date.now() - row.created_at > 24 * 60 * 60_000) {
      res.status(400).json({ error: 'Messages can only be edited within 24 hours.' });
      return;
    }
    if (isBlockedBetween(user.id, row.receiver_id)) {
      res.status(403).json({ error: 'Cannot edit message for blocked user.' });
      return;
    }

    const nextBody = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    const hasAttachment = Boolean(row.image_id || row.media_upload_id);
    if (!nextBody && !hasAttachment) {
      res.status(400).json({ error: 'Edited message cannot be empty.' });
      return;
    }

    const editedAt = Date.now();
    db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(
      nextBody,
      editedAt,
      messageId
    );
    const updatedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as unknown as MessageDbRow;

    sendToUser(row.receiver_id, {
      type: 'chat:message_updated',
      message: buildChatMessageDto(updatedRow, row.receiver_id),
    });
    sendToUser(user.id, {
      type: 'chat:message_updated',
      message: buildChatMessageDto(updatedRow, user.id),
    });

    res.json({ message: buildChatMessageDto(updatedRow, user.id) });
  });

  router.delete('/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const messageId = req.params.messageId;
    const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';

    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND group_id IS NULL')
      .get(messageId) as unknown as MessageDbRow | undefined;
    if (!row || (row.sender_id !== user.id && row.receiver_id !== user.id)) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    if (scope === 'everyone') {
      if (row.sender_id !== user.id) {
        res.status(403).json({ error: 'Only the sender can delete a message for everyone.' });
        return;
      }
      const deletedAt = Date.now();
      db.prepare(
        `UPDATE messages
         SET deleted_for_everyone_at = ?, body = '', image_id = NULL, media_upload_id = NULL
         WHERE id = ?`
      ).run(deletedAt, messageId);
      db.prepare('DELETE FROM message_reactions WHERE message_id = ?').run(messageId);

      const updatedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as unknown as MessageDbRow;
      sendToUser(row.receiver_id, {
        type: 'chat:message_updated',
        message: buildChatMessageDto(updatedRow, row.receiver_id),
      });
      sendToUser(user.id, {
        type: 'chat:message_updated',
        message: buildChatMessageDto(updatedRow, user.id),
      });
      res.json({ ok: true, scope: 'everyone', message: buildChatMessageDto(updatedRow, user.id) });
      return;
    }

    db.prepare(
      `INSERT OR IGNORE INTO message_hidden (message_id, user_id, hidden_at) VALUES (?, ?, ?)`
    ).run(messageId, user.id, Date.now());
    res.json({ ok: true, scope: 'me', messageId });
  });

  router.post('/messages/:messageId/reaction', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const messageId = req.params.messageId;
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND group_id IS NULL')
      .get(messageId) as unknown as MessageDbRow | undefined;
    if (!row || (row.sender_id !== user.id && row.receiver_id !== user.id)) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (row.deleted_for_everyone_at) {
      res.status(400).json({ error: 'Cannot react to a deleted message.' });
      return;
    }
    const peerId = row.sender_id === user.id ? row.receiver_id : row.sender_id;
    if (isBlockedBetween(user.id, peerId)) {
      res.status(403).json({ error: 'Cannot react in a blocked chat.' });
      return;
    }

    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 16) : '';
    const existing = db
      .prepare('SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?')
      .get(messageId, user.id) as { emoji: string } | undefined;

    if (!emoji || (existing && existing.emoji === emoji)) {
      db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(
        messageId,
        user.id
      );
    } else {
      db.prepare(
        `INSERT INTO message_reactions (message_id, user_id, emoji, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`
      ).run(messageId, user.id, emoji, Date.now());
    }

    sendToUser(peerId, {
      type: 'chat:message_updated',
      message: buildChatMessageDto(row, peerId),
    });
    sendToUser(user.id, {
      type: 'chat:message_updated',
      message: buildChatMessageDto(row, user.id),
    });

    res.json({ message: buildChatMessageDto(row, user.id) });
  });

  interface GroupDbRow {
    id: string;
    name: string;
    description: string;
    avatar_id: string | null;
    creator_id: string;
    who_can_send: 'all' | 'admins';
    who_can_edit_info: 'admins' | 'all';
    who_can_add_members: 'admins' | 'all';
    who_can_invite: 'admins' | 'all';
    who_can_send_media: 'all' | 'admins';
    invite_token: string | null;
    invite_revoked_at: number | null;
    created_at: number;
    updated_at: number;
  }

  type GroupRole = 'owner' | 'admin' | 'member';
  type GroupNotifyMode = 'all' | 'mentions' | 'mute';

  function isGroupAdminRole(role: string | undefined | null): boolean {
    return role === 'owner' || role === 'admin';
  }

  function generateGroupInviteToken(): string {
    return `EC-GRP-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
  }

  function getGroupMembership(groupId: string, userId: string) {
    return db
      .prepare(
        `SELECT group_id, user_id, joined_at, role, muted, notify_mode, last_read_at, added_by
         FROM chat_group_members
         WHERE group_id = ? AND user_id = ?`
      )
      .get(groupId, userId) as
      | {
          group_id: string;
          user_id: string;
          joined_at: number;
          role: GroupRole;
          muted: number;
          notify_mode: GroupNotifyMode;
          last_read_at: number;
          added_by: string | null;
        }
      | undefined;
  }

  function createGroupNotification(params: {
    userId: string;
    type: string;
    title: string;
    body: string;
    groupId: string;
    relatedUserId?: string | null;
    avatarUrl?: string | null;
    senderName?: string | null;
    dedupKey?: string | null;
    meta?: Record<string, unknown>;
  }): void {
    createAppNotification({
      userId: params.userId,
      type: params.type,
      category: 'groups',
      title: params.title,
      body: params.body,
      relatedUserId: params.relatedUserId || null,
      groupId: params.groupId,
      avatarUrl: params.avatarUrl || null,
      senderName: params.senderName || null,
      dedupKey: params.dedupKey || null,
      meta: {
        targetType: params.type === 'group_invite' ? 'group_invites' : 'group',
        targetId: params.groupId,
        ...(params.meta || {}),
      },
      emitRealtimeEvent: true,
    });
  }

  function broadcastToGroupMembers(
    groupId: string,
    payloadBuilder: (memberId: string) => Record<string, unknown> | null,
    excludeUserId?: string
  ): void {
    const members = db
      .prepare('SELECT user_id FROM chat_group_members WHERE group_id = ?')
      .all(groupId) as Array<{ user_id: string }>;
    for (const m of members) {
      if (excludeUserId && m.user_id === excludeUserId) continue;
      const payload = payloadBuilder(m.user_id);
      if (payload) {
        sendToUser(m.user_id, payload);
      }
    }
  }

  function insertGroupSystemMessage(params: {
    groupId: string;
    actorId: string;
    eventKey: string;
    body: string;
  }) {
    const id = crypto.randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO messages (
         id, sender_id, receiver_id, group_id, body, msg_type, system_event, status, created_at
       )
       VALUES (?, ?, ?, ?, ?, 'system', ?, 'delivered', ?)`
    ).run(id, params.actorId, params.actorId, params.groupId, params.body.slice(0, 400), params.eventKey, now);
    db.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').run(now, params.groupId);

    const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as unknown as MessageDbRow;
    broadcastToGroupMembers(params.groupId, (memberId) => {
      if (memberId !== params.actorId && isBlockedBetween(params.actorId, memberId)) return null;
      return {
        type: 'chat:message',
        message: buildChatMessageDto(row, memberId),
        groupId: params.groupId,
        isSystem: true,
        isMutedByRecipient: true,
      };
    });
    return row;
  }

  function validateGroupAvatarUpload(avatarIdRaw: unknown, ownerId: string): string | null | undefined {
    if (avatarIdRaw === null) return null;
    if (typeof avatarIdRaw !== 'string' || !avatarIdRaw.trim()) return undefined;
    const candidate = avatarIdRaw.trim();
    if (!/^[0-9a-f-]{36}$/i.test(candidate)) return undefined;
    const upload = db
      .prepare('SELECT id, owner_id, purpose FROM uploads WHERE id = ?')
      .get(candidate) as { id: string; owner_id: string; purpose: string } | undefined;
    if (!upload || upload.owner_id !== ownerId) return undefined;
    if (upload.purpose !== 'group_avatar' && upload.purpose !== 'avatar') return undefined;
    return upload.id;
  }

  function getPinnedMessagesForGroup(groupId: string, viewerId: string) {
    const rows = db
      .prepare(
        `SELECT m.*, gp.pinned_by, gp.pinned_at
         FROM group_pinned_messages gp
         INNER JOIN messages m ON m.id = gp.message_id
         LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
         WHERE gp.group_id = ?
           AND m.deleted_for_everyone_at IS NULL
           AND mh.message_id IS NULL
         ORDER BY gp.pinned_at DESC
         LIMIT 20`
      )
      .all(viewerId, groupId) as unknown as Array<
      MessageDbRow & { pinned_by: string; pinned_at: number }
    >;

    return rows
      .filter((r) => r.sender_id === viewerId || !isBlockedBetween(viewerId, r.sender_id))
      .map((r) => ({
        ...buildChatMessageDto(r, viewerId),
        pinnedBy: r.pinned_by,
        pinnedAt: r.pinned_at,
        isPinned: true,
      }));
  }

  const buildChatGroupResponse = (groupRow: GroupDbRow, viewerId: string) => {
    const memberRows = db
      .prepare(
        `SELECT u.*, gm.role AS gm_role, gm.joined_at AS gm_joined_at, gm.added_by AS gm_added_by,
                gm.muted AS gm_muted, gm.notify_mode AS gm_notify_mode, gm.last_read_at AS gm_last_read_at
         FROM chat_group_members gm
         INNER JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = ?
         ORDER BY CASE gm.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, gm.joined_at ASC`
      )
      .all(groupRow.id) as unknown as Array<
      UserRow & {
        gm_role: GroupRole;
        gm_joined_at: number;
        gm_added_by: string | null;
        gm_muted: number;
        gm_notify_mode: GroupNotifyMode;
        gm_last_read_at: number;
      }
    >;

    const viewerMembership = memberRows.find((m) => m.id === viewerId);
    const myRole: GroupRole = viewerMembership?.gm_role || 'member';
    const myMuted = Boolean(viewerMembership?.gm_muted) || viewerMembership?.gm_notify_mode === 'mute';
    const myNotifyMode: GroupNotifyMode = viewerMembership?.gm_notify_mode || (myMuted ? 'mute' : 'all');
    const lastReadAt = Number(viewerMembership?.gm_last_read_at || 0);

    const members = memberRows
      .filter((m) => m.id === viewerId || !isBlockedBetween(viewerId, m.id))
      .map((m) => {
        const pub = getPublicUserView(m, m.id === viewerId || areFriends(viewerId, m.id));
        const masked = applyPrivacyToPublicUser(viewerId, m, pub, isUserOnline);
        return {
          ...masked,
          role: (m.gm_role || 'member') as GroupRole,
          joinedAt: m.gm_joined_at,
          addedBy: m.gm_added_by || null,
        };
      });

    const lastMsgRow = db
      .prepare(
        `SELECT m.id, m.sender_id, m.body, m.image_id, m.msg_type, m.media_name,
                m.deleted_for_everyone_at, m.system_event, m.created_at,
                u.display_name AS sender_name, u.phone_e164 AS sender_phone
         FROM messages m
         INNER JOIN users u ON u.id = m.sender_id
         LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
         WHERE m.group_id = ? AND mh.message_id IS NULL
         ORDER BY m.created_at DESC
         LIMIT 1`
      )
      .get(viewerId, groupRow.id) as
      | {
          id: string;
          sender_id: string;
          body: string;
          image_id: string | null;
          msg_type: string;
          media_name: string | null;
          deleted_for_everyone_at: number | null;
          system_event: string | null;
          created_at: number;
          sender_name: string;
          sender_phone: string;
        }
      | undefined;

    const lastMessage =
      lastMsgRow && (lastMsgRow.sender_id === viewerId || !isBlockedBetween(viewerId, lastMsgRow.sender_id))
        ? {
            id: lastMsgRow.id,
            senderId: lastMsgRow.sender_id,
            senderName: lastMsgRow.sender_name || lastMsgRow.sender_phone || 'Member',
            body: lastMsgRow.deleted_for_everyone_at ? '' : lastMsgRow.body,
            hasImage:
              !lastMsgRow.deleted_for_everyone_at &&
              (Boolean(lastMsgRow.image_id) || lastMsgRow.msg_type === 'image'),
            msgType: lastMsgRow.deleted_for_everyone_at ? 'text' : lastMsgRow.msg_type || 'text',
            mediaName: lastMsgRow.deleted_for_everyone_at ? null : lastMsgRow.media_name,
            deletedForEveryone: Boolean(lastMsgRow.deleted_for_everyone_at),
            systemEvent: lastMsgRow.system_event || null,
            createdAt: lastMsgRow.created_at,
          }
        : null;

    const unreadRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM messages m
         LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
         WHERE m.group_id = ?
           AND m.created_at > ?
           AND m.sender_id != ?
           AND m.msg_type != 'system'
           AND m.deleted_for_everyone_at IS NULL
           AND mh.message_id IS NULL`
      )
      .get(viewerId, groupRow.id, lastReadAt, viewerId) as { cnt: number } | undefined;

    const pinnedCountRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM group_pinned_messages gp
         INNER JOIN messages m ON m.id = gp.message_id
         LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
         WHERE gp.group_id = ? AND m.deleted_for_everyone_at IS NULL AND mh.message_id IS NULL`
      )
      .get(viewerId, groupRow.id) as { cnt: number } | undefined;

    const canInvite =
      isGroupAdminRole(myRole) || (groupRow.who_can_invite || 'admins') === 'all';
    let inviteToken: string | null = null;
    if (canInvite) {
      inviteToken = groupRow.invite_token || null;
      if (!inviteToken && !groupRow.invite_revoked_at) {
        inviteToken = generateGroupInviteToken();
        db.prepare('UPDATE chat_groups SET invite_token = ? WHERE id = ?').run(inviteToken, groupRow.id);
      }
    }

    const pendingInviteRow = canInvite
      ? (db
          .prepare("SELECT COUNT(*) AS cnt FROM group_invitations WHERE group_id = ? AND status = 'pending'")
          .get(groupRow.id) as { cnt: number } | undefined)
      : undefined;

    return {
      id: groupRow.id,
      name: groupRow.name,
      description: groupRow.description || '',
      avatarUrl: groupRow.avatar_id ? `/api/uploads/${groupRow.avatar_id}` : null,
      creatorId: groupRow.creator_id,
      myRole,
      myMuted,
      myNotifyMode,
      permissions: {
        whoCanSend: (groupRow.who_can_send === 'admins' ? 'admins' : 'all') as 'all' | 'admins',
        whoCanEditInfo: (groupRow.who_can_edit_info === 'all' ? 'all' : 'admins') as 'admins' | 'all',
        whoCanAddMembers: (groupRow.who_can_add_members === 'all' ? 'all' : 'admins') as 'admins' | 'all',
        whoCanInvite: (groupRow.who_can_invite === 'all' ? 'all' : 'admins') as 'admins' | 'all',
        whoCanSendMedia: (groupRow.who_can_send_media === 'admins' ? 'admins' : 'all') as 'all' | 'admins',
      },
      inviteToken,
      unreadCount: Number(unreadRow?.cnt || 0),
      pinnedCount: Number(pinnedCountRow?.cnt || 0),
      pendingInviteCount: Number(pendingInviteRow?.cnt || 0),
      members,
      memberCount: memberRows.length,
      lastMessage,
      lastActivityAt: lastMessage ? lastMessage.createdAt : groupRow.updated_at || groupRow.created_at,
      createdAt: groupRow.created_at,
    };
  };

  router.get('/groups', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT g.*
         FROM chat_groups g
         INNER JOIN chat_group_members gm ON gm.group_id = g.id
         WHERE gm.user_id = ?
         ORDER BY g.updated_at DESC`
      )
      .all(user.id) as unknown as GroupDbRow[];

    res.json({
      groups: rows.map((g) => buildChatGroupResponse(g, user.id)),
    });
  });

  router.post('/groups', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`group-create:${user.id}`, 20, 60 * 60_000)) {
      res.status(429).json({ error: 'Group creation rate limit reached.' });
      return;
    }

    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
    const description =
      typeof req.body?.description === 'string' ? req.body.description.trim().slice(0, 300) : '';
    const rawMembers = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
    if (!name) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }

    let validatedAvatarId: string | null = null;
    if (req.body?.avatarId !== undefined && req.body?.avatarId !== null) {
      const checked = validateGroupAvatarUpload(req.body.avatarId, user.id);
      if (checked === undefined) {
        res.status(400).json({ error: 'Invalid group profile photo.' });
        return;
      }
      validatedAvatarId = checked;
    }

    const memberIdSet = new Set<string>([user.id]);
    const skippedPrivacyUserIds: string[] = [];
    let firstPrivacyReason = '';
    const checkUserStmt = db.prepare('SELECT id FROM users WHERE id = ?');
    for (const candidate of rawMembers) {
      if (typeof candidate !== 'string') continue;
      const cid = candidate.trim();
      if (!cid || cid === user.id || isBlockedBetween(user.id, cid)) continue;
      if (!checkUserStmt.get(cid)) continue;
      const privCheck = canAddUserToGroupByPrivacy(user.id, cid);
      if (!privCheck.allowed) {
        skippedPrivacyUserIds.push(cid);
        if (!firstPrivacyReason && privCheck.reason) {
          firstPrivacyReason = privCheck.reason;
        }
        continue;
      }
      memberIdSet.add(cid);
      if (memberIdSet.size >= 100) break;
    }

    if (memberIdSet.size < 2) {
      if (skippedPrivacyUserIds.length > 0) {
        res.status(403).json({
          error:
            firstPrivacyReason ||
            'Selected contacts do not allow being added to groups directly. Create or share an invite link instead.',
          skippedPrivacyUserIds,
        });
        return;
      }
      res.status(400).json({ error: 'Select at least one participant to create a group.' });
      return;
    }

    const groupId = crypto.randomUUID();
    const now = Date.now();
    const inviteToken = generateGroupInviteToken();

    db.prepare(
      `INSERT INTO chat_groups (
         id, name, description, avatar_id, creator_id, invite_token, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(groupId, name, description, validatedAvatarId, user.id, inviteToken, now, now);

    const insertMemberStmt = db.prepare(
      `INSERT OR IGNORE INTO chat_group_members (
         group_id, user_id, joined_at, role, muted, notify_mode, last_read_at, added_by
       )
       VALUES (?, ?, ?, ?, 0, 'all', ?, ?)`
    );
    for (const memberId of memberIdSet) {
      insertMemberStmt.run(
        groupId,
        memberId,
        now,
        memberId === user.id ? 'owner' : 'member',
        now,
        memberId === user.id ? null : user.id
      );
    }

    const creatorName = user.display_name || user.phone_e164;
    insertGroupSystemMessage({
      groupId,
      actorId: user.id,
      eventKey: 'created',
      body: `${creatorName} created the group "${name}"`,
    });

    for (const memberId of memberIdSet) {
      if (memberId !== user.id) {
        createGroupNotification({
          userId: memberId,
          type: 'group_added',
          title: `Added to ${name}`,
          body: `${creatorName} added you to the group "${name}".`,
          groupId,
          relatedUserId: user.id,
        });
      }
      sendToUser(memberId, { type: 'groups:refresh', groupId });
    }

    const createdRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    res.json({
      group: buildChatGroupResponse(createdRow, user.id),
      skippedPrivacyUserIds,
    });
  });

  router.get('/groups/:groupId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    res.json({
      group: buildChatGroupResponse(groupRow, user.id),
      pinnedMessages: getPinnedMessagesForGroup(groupId, user.id),
    });
  });

  router.patch('/groups/:groupId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }

    const isAdmin = isGroupAdminRole(membership.role);
    const hasInfoUpdate =
      req.body?.name !== undefined ||
      req.body?.description !== undefined ||
      req.body?.avatarId !== undefined;
    const hasPermUpdate =
      req.body?.permissions !== undefined ||
      req.body?.whoCanSend !== undefined ||
      req.body?.whoCanEditInfo !== undefined ||
      req.body?.whoCanAddMembers !== undefined ||
      req.body?.whoCanInvite !== undefined ||
      req.body?.whoCanSendMedia !== undefined;

    if (!hasInfoUpdate && !hasPermUpdate) {
      res.status(400).json({ error: 'No updates supplied.' });
      return;
    }

    if (hasPermUpdate && !isAdmin) {
      res.status(403).json({ error: 'Only the group owner or admins can change group permissions.' });
      return;
    }

    if (hasInfoUpdate && groupRow.who_can_edit_info !== 'all' && !isAdmin) {
      res.status(403).json({ error: 'Only group admins are allowed to edit group info.' });
      return;
    }

    let nextName = groupRow.name;
    if (typeof req.body?.name === 'string') {
      const trimmed = req.body.name.trim().slice(0, 80);
      if (!trimmed) {
        res.status(400).json({ error: 'Group name cannot be empty.' });
        return;
      }
      nextName = trimmed;
    }

    const nextDesc =
      typeof req.body?.description === 'string'
        ? req.body.description.trim().slice(0, 300)
        : groupRow.description;

    let nextAvatarId = groupRow.avatar_id;
    if (req.body?.avatarId !== undefined) {
      const checked = validateGroupAvatarUpload(req.body.avatarId, user.id);
      if (checked === undefined && req.body.avatarId !== null) {
        res.status(400).json({ error: 'Invalid group photo upload.' });
        return;
      }
      nextAvatarId = checked ?? null;
    }

    const permsInput =
      req.body?.permissions && typeof req.body.permissions === 'object' ? req.body.permissions : req.body;
    const nextWhoCanSend =
      permsInput?.whoCanSend === 'admins' || permsInput?.whoCanSend === 'all'
        ? permsInput.whoCanSend
        : groupRow.who_can_send;
    const nextWhoCanEditInfo =
      permsInput?.whoCanEditInfo === 'admins' || permsInput?.whoCanEditInfo === 'all'
        ? permsInput.whoCanEditInfo
        : groupRow.who_can_edit_info;
    const nextWhoCanAddMembers =
      permsInput?.whoCanAddMembers === 'admins' || permsInput?.whoCanAddMembers === 'all'
        ? permsInput.whoCanAddMembers
        : groupRow.who_can_add_members;
    const nextWhoCanInvite =
      permsInput?.whoCanInvite === 'admins' || permsInput?.whoCanInvite === 'all'
        ? permsInput.whoCanInvite
        : groupRow.who_can_invite;
    const nextWhoCanSendMedia =
      permsInput?.whoCanSendMedia === 'admins' || permsInput?.whoCanSendMedia === 'all'
        ? permsInput.whoCanSendMedia
        : groupRow.who_can_send_media;

    const now = Date.now();
    db.prepare(
      `UPDATE chat_groups
       SET name = ?, description = ?, avatar_id = ?,
           who_can_send = ?, who_can_edit_info = ?, who_can_add_members = ?,
           who_can_invite = ?, who_can_send_media = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextName,
      nextDesc,
      nextAvatarId,
      nextWhoCanSend,
      nextWhoCanEditInfo,
      nextWhoCanAddMembers,
      nextWhoCanInvite,
      nextWhoCanSendMedia,
      now,
      groupId
    );

    const actorName = user.display_name || user.phone_e164;
    let infoNoticeText = '';
    if (nextName !== groupRow.name) {
      infoNoticeText = `${actorName} changed the group name to "${nextName}"`;
      insertGroupSystemMessage({
        groupId,
        actorId: user.id,
        eventKey: 'info_updated',
        body: infoNoticeText,
      });
    } else if (hasInfoUpdate) {
      infoNoticeText = `${actorName} updated the group info`;
      insertGroupSystemMessage({
        groupId,
        actorId: user.id,
        eventKey: 'info_updated',
        body: infoNoticeText,
      });
    } else if (hasPermUpdate) {
      infoNoticeText = `${actorName} updated group permissions`;
      insertGroupSystemMessage({
        groupId,
        actorId: user.id,
        eventKey: 'permissions_updated',
        body: infoNoticeText,
      });
    }

    const updatedRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    const grpAvatar = updatedRow.avatar_id ? `/api/uploads/${updatedRow.avatar_id}` : null;

    if (infoNoticeText) {
      const otherMembers = db
        .prepare('SELECT user_id, muted, notify_mode FROM chat_group_members WHERE group_id = ? AND user_id != ?')
        .all(groupId, user.id) as Array<{ user_id: string; muted: number; notify_mode: string }>;
      for (const om of otherMembers) {
        if (om.muted || om.notify_mode === 'mute') continue;
        if (!getNotificationSettings(om.user_id).groupsEnabled) continue;
        createGroupNotification({
          userId: om.user_id,
          type: hasInfoUpdate ? 'group_info_updated' : 'group_permissions_updated',
          title: updatedRow.name,
          body: infoNoticeText,
          groupId,
          relatedUserId: user.id,
          avatarUrl: grpAvatar,
          senderName: actorName,
          dedupKey: `grp_upd:${groupId}:${om.user_id}:${now}`,
        });
      }
    }

    broadcastToGroupMembers(groupId, (memberId) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedRow, memberId),
    }));

    res.json({ group: buildChatGroupResponse(updatedRow, user.id) });
  });

  router.patch('/groups/:groupId/preferences', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }

    let nextMode: GroupNotifyMode = membership.notify_mode || 'all';
    let nextMuted = membership.muted ? 1 : 0;

    if (
      req.body?.notifyMode === 'all' ||
      req.body?.notifyMode === 'mentions' ||
      req.body?.notifyMode === 'mute'
    ) {
      nextMode = req.body.notifyMode;
      nextMuted = nextMode === 'mute' ? 1 : 0;
    } else if (typeof req.body?.muted === 'boolean') {
      nextMuted = req.body.muted ? 1 : 0;
      nextMode = req.body.muted ? 'mute' : 'all';
    }

    db.prepare(
      `UPDATE chat_group_members SET muted = ?, notify_mode = ? WHERE group_id = ? AND user_id = ?`
    ).run(nextMuted, nextMode, groupId, user.id);

    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    const updatedGroup = buildChatGroupResponse(groupRow, user.id);
    sendToUser(user.id, { type: 'group:updated', group: updatedGroup });
    res.json({ group: updatedGroup });
  });

  router.post('/groups/:groupId/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const now = Date.now();
    db.prepare('UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(
      now,
      groupId,
      user.id
    );
    const clearedNotifs = db
      .prepare(
        `UPDATE notifications SET is_read = 1
         WHERE user_id = ? AND category = 'groups' AND group_id = ? AND type != 'group_invite' AND is_read = 0`
      )
      .run(user.id, groupId);
    if (Number(clearedNotifs?.changes || 0) > 0) {
      sendToUser(user.id, { type: 'notifications:refresh' });
    }
    res.json({ ok: true, unreadCount: 0, lastReadAt: now });
  });

  router.post('/groups/:groupId/members', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }

    if (groupRow.who_can_add_members !== 'all' && !isGroupAdminRole(membership.role)) {
      res.status(403).json({ error: 'Only group admins can add new members.' });
      return;
    }

    const rawIds = Array.isArray(req.body?.userIds)
      ? req.body.userIds
      : typeof req.body?.userId === 'string'
      ? [req.body.userId]
      : [];
    const now = Date.now();
    const addedUsers: UserRow[] = [];
    const skippedPrivacyUserIds: string[] = [];
    let firstPrivacyReason = '';

    const selectUser = db.prepare('SELECT * FROM users WHERE id = ?');
    const insertMember = db.prepare(
      `INSERT OR IGNORE INTO chat_group_members (
         group_id, user_id, joined_at, role, muted, notify_mode, last_read_at, added_by
       )
       VALUES (?, ?, ?, 'member', 0, 'all', ?, ?)`
    );

    for (const rawId of rawIds) {
      if (typeof rawId !== 'string') continue;
      const cid = rawId.trim();
      if (!cid || cid === user.id || isBlockedBetween(user.id, cid)) continue;
      if (getGroupMembership(groupId, cid)) continue;
      const candidate = selectUser.get(cid) as UserRow | undefined;
      if (!candidate) continue;
      const privCheck = canAddUserToGroupByPrivacy(user.id, cid);
      if (!privCheck.allowed) {
        skippedPrivacyUserIds.push(cid);
        if (!firstPrivacyReason && privCheck.reason) {
          firstPrivacyReason = privCheck.reason;
        }
        continue;
      }
      insertMember.run(groupId, cid, now, now, user.id);
      db.prepare(
        `UPDATE group_invitations SET status = 'accepted', responded_at = ?
         WHERE group_id = ? AND invitee_id = ? AND status = 'pending'`
      ).run(now, groupId, cid);
      addedUsers.push(candidate);
    }

    if (addedUsers.length === 0) {
      if (skippedPrivacyUserIds.length > 0) {
        res.status(403).json({
          error:
            firstPrivacyReason ||
            'These users do not allow direct group additions. Send an invite or share an invite link instead.',
          skippedPrivacyUserIds,
        });
        return;
      }
      res.status(400).json({ error: 'No eligible new members selected.' });
      return;
    }

    const actorName = user.display_name || user.phone_e164;
    const addedNames = addedUsers.map((u) => u.display_name || u.phone_e164).join(', ');
    insertGroupSystemMessage({
      groupId,
      actorId: user.id,
      eventKey: 'member_added',
      body: `${actorName} added ${addedNames}`,
    });

    for (const added of addedUsers) {
      if (getNotificationSettings(added.id).groupsEnabled) {
        createGroupNotification({
          userId: added.id,
          type: 'group_added',
          title: `Added to ${groupRow.name}`,
          body: `${actorName} added you to "${groupRow.name}".`,
          groupId,
          relatedUserId: user.id,
          avatarUrl: groupRow.avatar_id ? `/api/uploads/${groupRow.avatar_id}` : null,
          senderName: actorName,
          dedupKey: `grp_add:${groupId}:${added.id}:${now}`,
        });
      }
    }

    const updatedRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    broadcastToGroupMembers(groupId, (memberId) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedRow, memberId),
    }));

    res.json({
      group: buildChatGroupResponse(updatedRow, user.id),
      addedCount: addedUsers.length,
      skippedPrivacyUserIds,
    });
  });

  router.patch('/groups/:groupId/members/:memberId/role', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { groupId, memberId } = req.params;
    const nextRole = req.body?.role === 'admin' || req.body?.role === 'member' ? req.body.role : null;
    if (!nextRole) {
      res.status(400).json({ error: 'Role must be admin or member.' });
      return;
    }

    const callerMembership = getGroupMembership(groupId, user.id);
    if (!callerMembership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const targetMembership = getGroupMembership(groupId, memberId);
    if (!targetMembership) {
      res.status(404).json({ error: 'Member not found in this group.' });
      return;
    }
    if (targetMembership.role === 'owner') {
      res.status(403).json({ error: 'The group owner role cannot be modified.' });
      return;
    }
    if (memberId === user.id) {
      res.status(400).json({ error: 'You cannot change your own role here.' });
      return;
    }

    const allowed =
      callerMembership.role === 'owner' ||
      (callerMembership.role === 'admin' && targetMembership.role === 'member' && nextRole === 'admin');
    if (!allowed) {
      res.status(403).json({ error: 'Only the group owner can change admin privileges.' });
      return;
    }

    db.prepare('UPDATE chat_group_members SET role = ? WHERE group_id = ? AND user_id = ?').run(
      nextRole,
      groupId,
      memberId
    );
    db.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').run(Date.now(), groupId);

    const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(memberId) as UserRow | undefined;
    const actorName = user.display_name || user.phone_e164;
    const targetName = targetUser ? targetUser.display_name || targetUser.phone_e164 : 'Member';
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;

    insertGroupSystemMessage({
      groupId,
      actorId: user.id,
      eventKey: 'role_changed',
      body:
        nextRole === 'admin'
          ? `${actorName} made ${targetName} a group admin`
          : `${actorName} removed admin privileges from ${targetName}`,
    });

    createGroupNotification({
      userId: memberId,
      type: 'group_role_changed',
      title: groupRow.name,
      body:
        nextRole === 'admin'
          ? `You are now an admin in "${groupRow.name}".`
          : `Your admin role in "${groupRow.name}" was changed to member.`,
      groupId,
      relatedUserId: user.id,
    });

    const updatedRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    broadcastToGroupMembers(groupId, (uid) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedRow, uid),
    }));

    res.json({ group: buildChatGroupResponse(updatedRow, user.id) });
  });

  router.delete('/groups/:groupId/members/:memberId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { groupId, memberId } = req.params;
    const callerMembership = getGroupMembership(groupId, user.id);
    if (!callerMembership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const targetMembership = getGroupMembership(groupId, memberId);
    if (!targetMembership) {
      res.status(404).json({ error: 'Member not found in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }

    const isSelfLeave = memberId === user.id;
    if (!isSelfLeave) {
      if (targetMembership.role === 'owner') {
        res.status(403).json({ error: 'The group owner cannot be removed.' });
        return;
      }
      if (callerMembership.role === 'member') {
        res.status(403).json({ error: 'Only group admins or owner can remove members.' });
        return;
      }
      if (callerMembership.role === 'admin' && targetMembership.role === 'admin') {
        res.status(403).json({ error: 'Only the group owner can remove another admin.' });
        return;
      }
    }

    const targetUser = db.prepare('SELECT * FROM users WHERE id = ?').get(memberId) as UserRow | undefined;
    const actorName = user.display_name || user.phone_e164;
    const targetName = targetUser ? targetUser.display_name || targetUser.phone_e164 : 'Member';

    db.prepare('DELETE FROM chat_group_members WHERE group_id = ? AND user_id = ?').run(groupId, memberId);

    const remaining = db
      .prepare(
        `SELECT user_id, role FROM chat_group_members
         WHERE group_id = ?
         ORDER BY CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, joined_at ASC`
      )
      .all(groupId) as Array<{ user_id: string; role: GroupRole }>;

    if (remaining.length === 0) {
      db.prepare('DELETE FROM messages WHERE group_id = ?').run(groupId);
      db.prepare('DELETE FROM chat_groups WHERE id = ?').run(groupId);
      sendToUser(memberId, {
        type: 'group:member_removed',
        groupId,
        reason: isSelfLeave ? 'left' : 'removed',
      });
      res.json({ ok: true, deletedGroup: true });
      return;
    }

    let transferredToName: string | null = null;
    if (targetMembership.role === 'owner') {
      const successor = remaining[0];
      db.prepare("UPDATE chat_group_members SET role = 'owner' WHERE group_id = ? AND user_id = ?").run(
        groupId,
        successor.user_id
      );
      db.prepare('UPDATE chat_groups SET creator_id = ? WHERE id = ?').run(successor.user_id, groupId);
      const succUser = db.prepare('SELECT display_name, phone_e164 FROM users WHERE id = ?').get(successor.user_id) as
        | { display_name: string; phone_e164: string }
        | undefined;
      transferredToName = succUser ? succUser.display_name || succUser.phone_e164 : 'Member';
      createGroupNotification({
        userId: successor.user_id,
        type: 'group_role_changed',
        title: groupRow.name,
        body: `You are now the owner of "${groupRow.name}".`,
        groupId,
        relatedUserId: user.id,
      });
    }

    insertGroupSystemMessage({
      groupId,
      actorId: user.id,
      eventKey: isSelfLeave ? 'member_left' : 'member_removed',
      body: isSelfLeave
        ? transferredToName
          ? `${actorName} left the group. ${transferredToName} is now owner.`
          : `${actorName} left the group`
        : `${actorName} removed ${targetName}`,
    });

    if (!isSelfLeave) {
      if (getNotificationSettings(memberId).groupsEnabled) {
        createGroupNotification({
          userId: memberId,
          type: 'group_removed',
          title: groupRow.name,
          body: `You were removed from "${groupRow.name}".`,
          groupId,
          relatedUserId: user.id,
          avatarUrl: groupRow.avatar_id ? `/api/uploads/${groupRow.avatar_id}` : null,
          senderName: actorName,
        });
      }
    } else {
      const adminsToNotify = db
        .prepare(
          `SELECT user_id, muted, notify_mode FROM chat_group_members
           WHERE group_id = ? AND role IN ('owner', 'admin')`
        )
        .all(groupId) as Array<{ user_id: string; muted: number; notify_mode: string }>;
      for (const adm of adminsToNotify) {
        if (adm.muted || adm.notify_mode === 'mute') continue;
        if (!getNotificationSettings(adm.user_id).groupsEnabled) continue;
        createGroupNotification({
          userId: adm.user_id,
          type: 'group_member_left',
          title: groupRow.name,
          body: `${actorName} left "${groupRow.name}".`,
          groupId,
          relatedUserId: user.id,
          avatarUrl: groupRow.avatar_id ? `/api/uploads/${groupRow.avatar_id}` : null,
          senderName: actorName,
          dedupKey: `grp_left:${groupId}:${user.id}:${adm.user_id}:${Date.now()}`,
        });
      }
    }

    sendToUser(memberId, {
      type: 'group:member_removed',
      groupId,
      reason: isSelfLeave ? 'left' : 'removed',
    });

    const updatedRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    broadcastToGroupMembers(groupId, (uid) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedRow, uid),
    }));

    res.json({
      ok: true,
      left: isSelfLeave,
      group: isSelfLeave ? null : buildChatGroupResponse(updatedRow, user.id),
    });
  });

  router.post('/groups/:groupId/report', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    if (!checkRateLimit(`report:${user.id}`, 10, 60 * 60_000)) {
      res.status(429).json({ error: 'Report rate limit reached.' });
      return;
    }
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 80) : '';
    const details = typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 500) : '';
    if (!reason) {
      res.status(400).json({ error: 'Report reason is required.' });
      return;
    }

    db.prepare(
      `INSERT INTO reports (id, reporter_id, reported_id, group_id, reason, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), user.id, groupRow.creator_id, groupId, reason, details, Date.now());

    res.json({ ok: true });
  });

  router.get('/group-invitations', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare(
        `SELECT gi.id AS invite_id, gi.group_id, gi.inviter_id, gi.created_at AS invited_at,
                g.name AS group_name, g.description AS group_description, g.avatar_id AS group_avatar_id,
                (SELECT COUNT(*) FROM chat_group_members gm WHERE gm.group_id = g.id) AS member_count,
                u.*
         FROM group_invitations gi
         INNER JOIN chat_groups g ON g.id = gi.group_id
         INNER JOIN users u ON u.id = gi.inviter_id
         WHERE gi.invitee_id = ? AND gi.status = 'pending'
         ORDER BY gi.created_at DESC
         LIMIT 50`
      )
      .all(user.id) as unknown as Array<
      UserRow & {
        invite_id: string;
        group_id: string;
        inviter_id: string;
        invited_at: number;
        group_name: string;
        group_description: string;
        group_avatar_id: string | null;
        member_count: number;
      }
    >;

    const invitations = rows
      .filter((r) => !isBlockedBetween(user.id, r.inviter_id))
      .map((r) => ({
        id: r.invite_id,
        groupId: r.group_id,
        groupName: r.group_name,
        groupDescription: r.group_description || '',
        groupAvatarUrl: r.group_avatar_id ? `/api/uploads/${r.group_avatar_id}` : null,
        memberCount: Number(r.member_count || 0),
        inviter: getPublicUserView(r, areFriends(user.id, r.inviter_id)),
        createdAt: r.invited_at,
      }));

    res.json({ invitations });
  });

  router.get('/groups/:groupId/invitations', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (groupRow.who_can_invite !== 'all' && !isGroupAdminRole(membership.role)) {
      res.status(403).json({ error: 'Only admins can view pending group invitations.' });
      return;
    }

    const rows = db
      .prepare(
        `SELECT gi.id AS invite_id, gi.inviter_id, gi.created_at AS invited_at, u.*
         FROM group_invitations gi
         INNER JOIN users u ON u.id = gi.invitee_id
         WHERE gi.group_id = ? AND gi.status = 'pending'
         ORDER BY gi.created_at DESC`
      )
      .all(groupId) as unknown as Array<UserRow & { invite_id: string; inviter_id: string; invited_at: number }>;

    res.json({
      invitations: rows.map((r) => ({
        id: r.invite_id,
        inviterId: r.inviter_id,
        createdAt: r.invited_at,
        invitee: getPublicUserView(r, areFriends(user.id, r.id)),
      })),
    });
  });

  router.post('/groups/:groupId/invitations', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }
    if (groupRow.who_can_invite !== 'all' && !isGroupAdminRole(membership.role)) {
      res.status(403).json({ error: 'Only group admins are allowed to invite members.' });
      return;
    }

    const rawIds = Array.isArray(req.body?.userIds)
      ? req.body.userIds
      : typeof req.body?.inviteeId === 'string'
      ? [req.body.inviteeId]
      : [];

    const now = Date.now();
    const actorName = user.display_name || user.phone_e164;
    let sentCount = 0;

    for (const rawId of rawIds) {
      if (typeof rawId !== 'string') continue;
      const inviteeId = rawId.trim();
      if (!inviteeId || inviteeId === user.id || isBlockedBetween(user.id, inviteeId)) continue;
      const targetUser = db.prepare('SELECT id FROM users WHERE id = ?').get(inviteeId);
      if (!targetUser) continue;
      if (getGroupMembership(groupId, inviteeId)) continue;

      const existing = db
        .prepare(
          `SELECT id FROM group_invitations
           WHERE group_id = ? AND invitee_id = ? AND status = 'pending'`
        )
        .get(groupId, inviteeId) as { id: string } | undefined;
      if (existing) continue;

      const inviteId = crypto.randomUUID();
      db.prepare(
        `INSERT INTO group_invitations (id, group_id, inviter_id, invitee_id, status, created_at)
         VALUES (?, ?, ?, ?, 'pending', ?)`
      ).run(inviteId, groupId, user.id, inviteeId, now);

      createGroupNotification({
        userId: inviteeId,
        type: 'group_invite',
        title: `Group invitation: ${groupRow.name}`,
        body: `${actorName} invited you to join "${groupRow.name}".`,
        groupId,
        relatedUserId: user.id,
      });

      sendToUser(inviteeId, {
        type: 'group:invitation',
        inviteId,
        groupId,
        groupName: groupRow.name,
        inviterId: user.id,
        inviterName: actorName,
      });
      sentCount += 1;
    }

    if (sentCount === 0) {
      res.status(400).json({ error: 'No eligible contacts were invited.' });
      return;
    }

    const updatedGroup = buildChatGroupResponse(groupRow, user.id);
    broadcastToGroupMembers(groupId, (uid) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(groupRow, uid),
    }));
    res.json({ ok: true, sentCount, group: updatedGroup });
  });

  router.delete('/groups/:groupId/invitations/:inviteId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { groupId, inviteId } = req.params;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const inv = db
      .prepare('SELECT * FROM group_invitations WHERE id = ? AND group_id = ?')
      .get(inviteId, groupId) as { id: string; inviter_id: string; invitee_id: string; status: string } | undefined;
    if (!inv || inv.status !== 'pending') {
      res.status(404).json({ error: 'Pending invitation not found.' });
      return;
    }
    if (!isGroupAdminRole(membership.role) && inv.inviter_id !== user.id) {
      res.status(403).json({ error: 'Only admins or the inviter can cancel this invitation.' });
      return;
    }
    db.prepare("UPDATE group_invitations SET status = 'cancelled', responded_at = ? WHERE id = ?").run(
      Date.now(),
      inviteId
    );
    sendToUser(inv.invitee_id, { type: 'group:invitation', groupId, cancelled: true });
    res.json({ ok: true });
  });

  router.post('/group-invitations/:inviteId/respond', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const inviteId = req.params.inviteId;
    const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'reject' ? 'reject' : null;
    if (!action) {
      res.status(400).json({ error: 'Action must be accept or reject.' });
      return;
    }

    const inv = db
      .prepare('SELECT * FROM group_invitations WHERE id = ? AND invitee_id = ?')
      .get(inviteId, user.id) as
      | { id: string; group_id: string; inviter_id: string; invitee_id: string; status: string }
      | undefined;
    if (!inv || inv.status !== 'pending') {
      res.status(404).json({ error: 'Pending group invitation not found.' });
      return;
    }

    const now = Date.now();
    const nextStatus = action === 'accept' ? 'accepted' : 'rejected';
    db.prepare('UPDATE group_invitations SET status = ?, responded_at = ? WHERE id = ?').run(
      nextStatus,
      now,
      inviteId
    );
    db.prepare(
      `UPDATE notifications SET is_read = 1 WHERE user_id = ? AND group_id = ? AND type = 'group_invite'`
    ).run(user.id, inv.group_id);
    sendToUser(user.id, { type: 'notifications:refresh' });

    if (action === 'reject') {
      res.json({ ok: true, status: 'rejected' });
      return;
    }

    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(inv.group_id) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group no longer exists.' });
      return;
    }
    if (isBlockedBetween(user.id, groupRow.creator_id)) {
      res.status(403).json({ error: 'Unable to join this group.' });
      return;
    }

    db.prepare(
      `INSERT OR IGNORE INTO chat_group_members (
         group_id, user_id, joined_at, role, muted, notify_mode, last_read_at, added_by
       )
       VALUES (?, ?, ?, 'member', 0, 'all', ?, ?)`
    ).run(inv.group_id, user.id, now, now, inv.inviter_id);

    const joinerName = user.display_name || user.phone_e164;
    insertGroupSystemMessage({
      groupId: inv.group_id,
      actorId: user.id,
      eventKey: 'member_joined',
      body: `${joinerName} joined the group`,
    });

    const updatedRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(inv.group_id) as unknown as GroupDbRow;
    if (inv.inviter_id && inv.inviter_id !== user.id && getNotificationSettings(inv.inviter_id).groupsEnabled) {
      createGroupNotification({
        userId: inv.inviter_id,
        type: 'group_invite_accepted',
        title: groupRow.name,
        body: `${joinerName} accepted your invitation to join "${groupRow.name}".`,
        groupId: inv.group_id,
        relatedUserId: user.id,
        avatarUrl: groupRow.avatar_id ? `/api/uploads/${groupRow.avatar_id}` : null,
        senderName: joinerName,
        dedupKey: `grp_inv_acc:${inv.id}`,
      });
    }
    broadcastToGroupMembers(inv.group_id, (uid) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedRow, uid),
    }));
    sendToUser(user.id, { type: 'groups:refresh', groupId: inv.group_id });

    res.json({ ok: true, status: 'accepted', group: buildChatGroupResponse(updatedRow, user.id) });
  });

  router.post('/groups/:groupId/invite-link/revoke', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership || !isGroupAdminRole(membership.role)) {
      res.status(403).json({ error: 'Only the group owner or admins can revoke the invite link.' });
      return;
    }
    const nextToken = generateGroupInviteToken();
    const now = Date.now();
    db.prepare(
      'UPDATE chat_groups SET invite_token = ?, invite_revoked_at = ?, updated_at = ? WHERE id = ?'
    ).run(nextToken, now, now, groupId);

    const updatedRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    broadcastToGroupMembers(groupId, (uid) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedRow, uid),
    }));
    res.json({ inviteToken: nextToken, group: buildChatGroupResponse(updatedRow, user.id) });
  });

  router.get('/group-invite-preview/:token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 8) {
      res.status(404).json({ error: 'Invalid group invite link.' });
      return;
    }
    const groupRow = db
      .prepare('SELECT * FROM chat_groups WHERE invite_token = ?')
      .get(token) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'This invite link is invalid or has been revoked.' });
      return;
    }
    if (isBlockedBetween(user.id, groupRow.creator_id)) {
      res.status(403).json({ error: 'You cannot view or join this group.' });
      return;
    }
    const countRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM chat_group_members WHERE group_id = ?')
      .get(groupRow.id) as { cnt: number };
    const alreadyMember = Boolean(getGroupMembership(groupRow.id, user.id));

    res.json({
      preview: {
        id: groupRow.id,
        name: groupRow.name,
        description: groupRow.description || '',
        avatarUrl: groupRow.avatar_id ? `/api/uploads/${groupRow.avatar_id}` : null,
        memberCount: Number(countRow?.cnt || 0),
        alreadyMember,
      },
    });
  });

  router.post('/group-invite-join/:token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const token = String(req.params.token || '').trim();
    if (!token || token.length < 8) {
      res.status(404).json({ error: 'Invalid group invite link.' });
      return;
    }
    const groupRow = db
      .prepare('SELECT * FROM chat_groups WHERE invite_token = ?')
      .get(token) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'This invite link is invalid or has been revoked.' });
      return;
    }
    if (isBlockedBetween(user.id, groupRow.creator_id)) {
      res.status(403).json({ error: 'Unable to join this group.' });
      return;
    }

    const existing = getGroupMembership(groupRow.id, user.id);
    if (existing) {
      res.json({ alreadyMember: true, group: buildChatGroupResponse(groupRow, user.id) });
      return;
    }

    const now = Date.now();
    db.prepare(
      `INSERT OR IGNORE INTO chat_group_members (
         group_id, user_id, joined_at, role, muted, notify_mode, last_read_at
       )
       VALUES (?, ?, ?, 'member', 0, 'all', ?)`
    ).run(groupRow.id, user.id, now, now);
    db.prepare(
      `UPDATE group_invitations SET status = 'accepted', responded_at = ?
       WHERE group_id = ? AND invitee_id = ? AND status = 'pending'`
    ).run(now, groupRow.id, user.id);

    const joinerName = user.display_name || user.phone_e164;
    insertGroupSystemMessage({
      groupId: groupRow.id,
      actorId: user.id,
      eventKey: 'member_joined',
      body: `${joinerName} joined using an invite link`,
    });

    const admins = db
      .prepare(
        `SELECT user_id, muted, notify_mode FROM chat_group_members
         WHERE group_id = ? AND user_id != ? AND role IN ('owner', 'admin')`
      )
      .all(groupRow.id, user.id) as Array<{ user_id: string; muted: number; notify_mode: string }>;
    for (const adm of admins) {
      if (!adm.muted && adm.notify_mode !== 'mute' && !isBlockedBetween(user.id, adm.user_id)) {
        createGroupNotification({
          userId: adm.user_id,
          type: 'group_member_joined',
          title: groupRow.name,
          body: `${joinerName} joined "${groupRow.name}" via invite link.`,
          groupId: groupRow.id,
          relatedUserId: user.id,
        });
      }
    }

    const updatedRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupRow.id) as unknown as GroupDbRow;
    broadcastToGroupMembers(groupRow.id, (uid) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedRow, uid),
    }));
    sendToUser(user.id, { type: 'groups:refresh', groupId: groupRow.id });

    res.json({ alreadyMember: false, group: buildChatGroupResponse(updatedRow, user.id) });
  });

  router.get('/groups/:groupId/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }

    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.floor(rawLimit)) : 40;
    const rawBefore = Number(req.query.before);
    const hasBefore = Number.isFinite(rawBefore) && rawBefore > 0;
    const searchQ = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const mediaOnly = req.query.mediaOnly === '1' || req.query.mediaOnly === 'true';

    let rows: MessageDbRow[];
    let hasMore = false;

    if (mediaOnly) {
      rows = db
        .prepare(
          `SELECT m.* FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id = ?
             AND mh.message_id IS NULL
             AND m.deleted_for_everyone_at IS NULL
             AND (m.msg_type IN ('image', 'video', 'audio', 'file') OR m.image_id IS NOT NULL)
           ORDER BY m.created_at DESC
           LIMIT 120`
        )
        .all(user.id, groupId) as unknown as MessageDbRow[];
    } else if (searchQ) {
      const pattern = `%${searchQ}%`;
      rows = db
        .prepare(
          `SELECT m.* FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id = ?
             AND mh.message_id IS NULL
             AND m.deleted_for_everyone_at IS NULL
             AND (LOWER(m.body) LIKE ? OR LOWER(COALESCE(m.media_name, '')) LIKE ?)
           ORDER BY m.created_at ASC
           LIMIT 100`
        )
        .all(user.id, groupId, pattern, pattern) as unknown as MessageDbRow[];
    } else if (hasBefore) {
      const descRows = db
        .prepare(
          `SELECT m.* FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id = ?
             AND mh.message_id IS NULL
             AND m.created_at < ?
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(user.id, groupId, rawBefore, limit + 1) as unknown as MessageDbRow[];
      hasMore = descRows.length > limit;
      rows = (hasMore ? descRows.slice(0, limit) : descRows).reverse();
    } else {
      const descRows = db
        .prepare(
          `SELECT m.* FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id = ?
             AND mh.message_id IS NULL
           ORDER BY m.created_at DESC
           LIMIT ?`
        )
        .all(user.id, groupId, limit + 1) as unknown as MessageDbRow[];
      hasMore = descRows.length > limit;
      rows = (hasMore ? descRows.slice(0, limit) : descRows).reverse();
    }

    if (!searchQ && !mediaOnly && !hasBefore) {
      db.prepare('UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(
        Date.now(),
        groupId,
        user.id
      );
    }

    const filteredRows = rows.filter((m) => m.sender_id === user.id || !isBlockedBetween(user.id, m.sender_id));
    res.json({
      messages: filteredRows.map((m) => buildChatMessageDto(m, user.id)),
      hasMore,
      nextBefore: hasMore && rows.length > 0 ? rows[0].created_at : null,
      pinnedMessages: searchQ || mediaOnly ? [] : getPinnedMessagesForGroup(groupId, user.id),
    });
  });

  router.post('/groups/:groupId/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const groupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow | undefined;
    if (!groupRow) {
      res.status(404).json({ error: 'Group not found.' });
      return;
    }

    const isAdmin = isGroupAdminRole(membership.role);
    if (groupRow.who_can_send === 'admins' && !isAdmin) {
      res.status(403).json({ error: 'Only group admins can send messages in this group.' });
      return;
    }

    const clientMsgId =
      typeof req.body?.clientMsgId === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(req.body.clientMsgId)
        ? req.body.clientMsgId
        : null;

    if (clientMsgId) {
      const existing = db
        .prepare('SELECT * FROM messages WHERE sender_id = ? AND client_msg_id = ?')
        .get(user.id, clientMsgId) as unknown as MessageDbRow | undefined;
      if (existing) {
        res.json({ message: buildChatMessageDto(existing, user.id) });
        return;
      }
    }

    const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    const imageId =
      typeof req.body?.imageId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.imageId)
        ? req.body.imageId
        : null;
    const rawMediaUploadId =
      typeof req.body?.mediaUploadId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.mediaUploadId)
        ? req.body.mediaUploadId
        : null;
    const uploadRefId = rawMediaUploadId || imageId;

    if (uploadRefId && groupRow.who_can_send_media === 'admins' && !isAdmin) {
      res.status(403).json({ error: 'Only group admins can send media or files in this group.' });
      return;
    }

    let resolvedUpload:
      | { id: string; owner_id: string; mime_type: string; size_bytes: number; purpose: string }
      | undefined;

    if (uploadRefId) {
      resolvedUpload = db
        .prepare('SELECT id, owner_id, mime_type, size_bytes, purpose FROM uploads WHERE id = ?')
        .get(uploadRefId) as
        | { id: string; owner_id: string; mime_type: string; size_bytes: number; purpose: string }
        | undefined;
      if (!resolvedUpload) {
        res.status(400).json({ error: 'Referenced media upload was not found.' });
        return;
      }
      if (resolvedUpload.owner_id !== user.id) {
        const accessibleMsg = db
          .prepare(
            `SELECT 1 FROM messages
             WHERE (image_id = ? OR media_upload_id = ?)
               AND deleted_for_everyone_at IS NULL
               AND (
                 sender_id = ?
                 OR receiver_id = ?
                 OR (group_id IS NOT NULL AND EXISTS (
                   SELECT 1 FROM chat_group_members gm WHERE gm.group_id = messages.group_id AND gm.user_id = ?
                 ))
               )
             LIMIT 1`
          )
          .get(uploadRefId, uploadRefId, user.id, user.id, user.id);
        if (!accessibleMsg) {
          res.status(403).json({ error: 'You cannot attach another user’s private media.' });
          return;
        }
      }
    }

    if (!body && !uploadRefId) {
      res.status(400).json({ error: 'Message text or attachment is required.' });
      return;
    }

    let msgType: 'text' | 'image' | 'video' | 'audio' | 'file' = 'text';
    const reqType = typeof req.body?.msgType === 'string' ? req.body.msgType.trim().toLowerCase() : '';
    if (reqType === 'voice' || reqType === 'audio') {
      msgType = 'audio';
    } else if (reqType === 'image' || reqType === 'video' || reqType === 'file') {
      msgType = reqType;
    } else if (resolvedUpload) {
      if (resolvedUpload.purpose === 'chat_video') msgType = 'video';
      else if (resolvedUpload.purpose === 'chat_audio') msgType = 'audio';
      else if (resolvedUpload.purpose === 'chat_file') msgType = 'file';
      else msgType = 'image';
    }

    let replyToId: string | null = null;
    if (typeof req.body?.replyToId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.replyToId)) {
      const replyRow = db
        .prepare('SELECT id FROM messages WHERE id = ? AND group_id = ?')
        .get(req.body.replyToId, groupId) as { id: string } | undefined;
      if (replyRow) {
        replyToId = replyRow.id;
      }
    }

    let forwardedFromId: string | null = null;
    if (
      typeof req.body?.forwardedFromId === 'string' &&
      /^[0-9a-f-]{36}$/i.test(req.body.forwardedFromId)
    ) {
      const fwdRow = db
        .prepare(
          `SELECT id FROM messages
           WHERE id = ? AND deleted_for_everyone_at IS NULL
             AND (
               sender_id = ?
               OR receiver_id = ?
               OR (group_id IS NOT NULL AND EXISTS (
                 SELECT 1 FROM chat_group_members gm WHERE gm.group_id = messages.group_id AND gm.user_id = ?
               ))
             )`
        )
        .get(req.body.forwardedFromId, user.id, user.id, user.id) as { id: string } | undefined;
      if (fwdRow) {
        forwardedFromId = fwdRow.id;
      }
    }

    const mediaName =
      typeof req.body?.mediaName === 'string' && req.body.mediaName.trim()
        ? sanitizeUploadFileName(req.body.mediaName)
        : null;
    const rawDuration = Number(req.body?.mediaDurationSec);
    const mediaDurationSec =
      Number.isFinite(rawDuration) && rawDuration > 0 ? Math.min(3600, Math.round(rawDuration * 10) / 10) : 0;

    const id = crypto.randomUUID();
    const now = Date.now();
    const effectiveImageId = msgType === 'image' ? uploadRefId : null;

    db.prepare(
      `INSERT INTO messages (
         id, sender_id, receiver_id, group_id, body, image_id, status, created_at,
         client_msg_id, msg_type, media_upload_id, media_mime, media_name, media_size,
         media_duration_sec, reply_to_id, forwarded_from_id
       )
       VALUES (?, ?, ?, ?, ?, ?, 'delivered', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      user.id,
      user.id,
      groupId,
      body,
      effectiveImageId,
      now,
      clientMsgId,
      msgType,
      uploadRefId,
      resolvedUpload?.mime_type || null,
      mediaName,
      resolvedUpload?.size_bytes || 0,
      mediaDurationSec,
      replyToId,
      forwardedFromId
    );

    db.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').run(now, groupId);
    db.prepare('UPDATE chat_group_members SET last_read_at = ? WHERE group_id = ? AND user_id = ?').run(
      now,
      groupId,
      user.id
    );

    const savedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(id) as unknown as MessageDbRow;
    const senderName = user.display_name || user.phone_e164;
    const lowerBody = body.toLowerCase();
    const mentionAll = /(?:^|\s)@(all|everyone)\b/i.test(body);

    let replyToSenderId: string | null = null;
    if (replyToId) {
      const replyTarget = db
        .prepare('SELECT sender_id FROM messages WHERE id = ?')
        .get(replyToId) as { sender_id: string } | undefined;
      replyToSenderId = replyTarget?.sender_id || null;
    }

    const groupAvatarUrl = groupRow.avatar_id
      ? `/api/uploads/${groupRow.avatar_id}`
      : user.avatar_id
        ? `/api/uploads/${user.avatar_id}`
        : null;

    const members = db
      .prepare(
        `SELECT gm.user_id, gm.muted, gm.notify_mode, u.display_name, u.phone_e164
         FROM chat_group_members gm
         INNER JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = ? AND gm.user_id != ?`
      )
      .all(groupId, user.id) as Array<{
      user_id: string;
      muted: number;
      notify_mode: GroupNotifyMode;
      display_name: string;
      phone_e164: string;
    }>;

    for (const m of members) {
      if (isBlockedBetween(user.id, m.user_id)) continue;
      const mName = (m.display_name || m.phone_e164 || '').trim().toLowerCase();
      const isMentioned =
        mentionAll ||
        (mName.length >= 2 &&
          (lowerBody.includes(`@${mName}`) ||
            (mName.includes(' ') && lowerBody.includes(`@${mName.split(' ')[0]}`))));
      const isReplyToMember = Boolean(replyToSenderId && replyToSenderId === m.user_id);
      const notifyMode: GroupNotifyMode = m.notify_mode || (m.muted ? 'mute' : 'all');
      const mNotifSettings = getNotificationSettings(m.user_id);

      const shouldSuppressAlert =
        !mNotifSettings.groupsEnabled ||
        Boolean(m.muted) ||
        notifyMode === 'mute' ||
        ((notifyMode === 'mentions' || mNotifSettings.groupMentionsOnly) &&
          !isMentioned &&
          !isReplyToMember);

      const preview = buildSafeMessageNotificationPreview({
        senderName,
        senderAvatarUrl: groupAvatarUrl,
        groupName: groupRow.name,
        msgType,
        body,
        mediaName,
        mediaDurationSec,
        previewMode: mNotifSettings.messagePreviewMode,
        isMention: isMentioned,
        isReply: isReplyToMember,
      });

      const dedupKey = `grp:${id}:${m.user_id}`;

      sendToUser(m.user_id, {
        type: 'chat:message',
        message: buildChatMessageDto(savedRow, m.user_id),
        senderName: preview.hideSender ? 'Easy Call' : senderName,
        senderAvatarUrl: preview.avatarUrl,
        groupId,
        groupName: preview.hideSender ? 'Easy Call' : groupRow.name,
        notificationTitle: preview.title,
        notificationBody: preview.body,
        notificationCategory: 'groups',
        previewMode: mNotifSettings.messagePreviewMode,
        suppressPreview: preview.suppressPreview,
        isMentioned,
        isReplyToRecipient: isReplyToMember,
        notifyMode,
        isMutedByRecipient: shouldSuppressAlert,
        dedupKey,
        openTargetType: 'group',
        openTargetId: groupId,
      });

      if (!shouldSuppressAlert) {
        const notifType =
          isMentioned && mNotifSettings.groupMentionAlerts
            ? 'group_mention'
            : isReplyToMember
              ? 'group_reply'
              : 'group_message';
        createGroupNotification({
          userId: m.user_id,
          type: notifType,
          title: preview.title,
          body: preview.body,
          groupId,
          relatedUserId: user.id,
          avatarUrl: preview.avatarUrl,
          senderName: preview.hideSender ? null : senderName,
          dedupKey,
          meta: {
            targetType: 'group',
            targetId: groupId,
            messageId: id,
            msgType,
            isMentioned,
            isReply: isReplyToMember,
            suppressPreview: preview.suppressPreview,
            previewMode: mNotifSettings.messagePreviewMode,
          },
        });
        dispatchFcmMessageNotification({
          recipientUserId: m.user_id,
          messageId: id,
          senderName: preview.hideSender ? 'Easy Call' : senderName,
          notificationTitle: preview.title,
          notificationBody: preview.body,
          notificationCategory: 'groups',
          msgType,
          soundPreset: mNotifSettings.groupSound || 'default',
          vibrate: mNotifSettings.groupVibration,
          suppressPreview: preview.suppressPreview,
          dedupKey,
          openTargetType: 'group',
          openTargetId: groupId,
        });
      }
    }

    res.json({ message: buildChatMessageDto(savedRow, user.id) });
  });

  router.patch('/groups/:groupId/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { groupId, messageId } = req.params;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND group_id = ?')
      .get(messageId, groupId) as unknown as MessageDbRow | undefined;
    if (!row || row.sender_id !== user.id || row.msg_type === 'system') {
      res.status(403).json({ error: 'You can only edit your own messages.' });
      return;
    }
    if (row.deleted_for_everyone_at) {
      res.status(400).json({ error: 'Deleted messages cannot be edited.' });
      return;
    }
    if (Date.now() - row.created_at > 24 * 60 * 60_000) {
      res.status(400).json({ error: 'Messages can only be edited within 24 hours.' });
      return;
    }
    const groupRow = db.prepare('SELECT who_can_send FROM chat_groups WHERE id = ?').get(groupId) as
      | { who_can_send: string }
      | undefined;
    if (groupRow?.who_can_send === 'admins' && !isGroupAdminRole(membership.role)) {
      res.status(403).json({ error: 'Only admins can edit or send messages right now.' });
      return;
    }

    const nextBody = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 4000) : '';
    const hasAttachment = Boolean(row.image_id || row.media_upload_id);
    if (!nextBody && !hasAttachment) {
      res.status(400).json({ error: 'Edited message cannot be empty.' });
      return;
    }

    const editedAt = Date.now();
    db.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?').run(
      nextBody,
      editedAt,
      messageId
    );
    const updatedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as unknown as MessageDbRow;

    broadcastToGroupMembers(groupId, (memberId) => ({
      type: 'chat:message_updated',
      message: buildChatMessageDto(updatedRow, memberId),
      groupId,
    }));

    res.json({ message: buildChatMessageDto(updatedRow, user.id) });
  });

  router.delete('/groups/:groupId/messages/:messageId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { groupId, messageId } = req.params;
    const scope = req.query.scope === 'everyone' ? 'everyone' : 'me';
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }

    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND group_id = ?')
      .get(messageId, groupId) as unknown as MessageDbRow | undefined;
    if (!row) {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }

    if (scope === 'everyone') {
      if (row.msg_type === 'system') {
        res.status(403).json({ error: 'System notices cannot be deleted for everyone.' });
        return;
      }
      if (row.sender_id !== user.id && !isGroupAdminRole(membership.role)) {
        res.status(403).json({ error: 'Only the sender or group admins can delete this message for everyone.' });
        return;
      }
      const deletedAt = Date.now();
      db.prepare(
        `UPDATE messages
         SET deleted_for_everyone_at = ?, body = '', image_id = NULL, media_upload_id = NULL
         WHERE id = ?`
      ).run(deletedAt, messageId);
      db.prepare('DELETE FROM message_reactions WHERE message_id = ?').run(messageId);
      db.prepare('DELETE FROM group_pinned_messages WHERE group_id = ? AND message_id = ?').run(
        groupId,
        messageId
      );

      const updatedRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(messageId) as unknown as MessageDbRow;
      broadcastToGroupMembers(groupId, (memberId) => ({
        type: 'chat:message_updated',
        message: buildChatMessageDto(updatedRow, memberId),
        groupId,
      }));
      res.json({ ok: true, scope: 'everyone', message: buildChatMessageDto(updatedRow, user.id) });
      return;
    }

    db.prepare('INSERT OR IGNORE INTO message_hidden (message_id, user_id, hidden_at) VALUES (?, ?, ?)').run(
      messageId,
      user.id,
      Date.now()
    );
    res.json({ ok: true, scope: 'me', messageId });
  });

  router.post('/groups/:groupId/messages/:messageId/reaction', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { groupId, messageId } = req.params;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND group_id = ?')
      .get(messageId, groupId) as unknown as MessageDbRow | undefined;
    if (!row || row.msg_type === 'system') {
      res.status(404).json({ error: 'Message not found.' });
      return;
    }
    if (row.deleted_for_everyone_at) {
      res.status(400).json({ error: 'Cannot react to a deleted message.' });
      return;
    }

    const emoji = typeof req.body?.emoji === 'string' ? req.body.emoji.trim().slice(0, 16) : '';
    const existing = db
      .prepare('SELECT emoji FROM message_reactions WHERE message_id = ? AND user_id = ?')
      .get(messageId, user.id) as { emoji: string } | undefined;

    if (!emoji || (existing && existing.emoji === emoji)) {
      db.prepare('DELETE FROM message_reactions WHERE message_id = ? AND user_id = ?').run(
        messageId,
        user.id
      );
    } else {
      db.prepare(
        `INSERT INTO message_reactions (message_id, user_id, emoji, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(message_id, user_id) DO UPDATE SET emoji = excluded.emoji, created_at = excluded.created_at`
      ).run(messageId, user.id, emoji, Date.now());
    }

    broadcastToGroupMembers(groupId, (memberId) => ({
      type: 'chat:message_updated',
      message: buildChatMessageDto(row, memberId),
      groupId,
    }));

    res.json({ message: buildChatMessageDto(row, user.id) });
  });

  router.post('/groups/:groupId/messages/:messageId/pin', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { groupId, messageId } = req.params;
    const membership = getGroupMembership(groupId, user.id);
    if (!membership || !isGroupAdminRole(membership.role)) {
      res.status(403).json({ error: 'Only group admins or owner can pin or unpin messages.' });
      return;
    }
    const row = db
      .prepare('SELECT * FROM messages WHERE id = ? AND group_id = ?')
      .get(messageId, groupId) as unknown as MessageDbRow | undefined;
    if (!row || row.msg_type === 'system' || row.deleted_for_everyone_at) {
      res.status(404).json({ error: 'Message cannot be pinned.' });
      return;
    }

    const shouldPin = req.body?.pinned !== false;
    if (shouldPin) {
      db.prepare(
        `INSERT INTO group_pinned_messages (group_id, message_id, pinned_by, pinned_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(group_id, message_id) DO UPDATE SET pinned_by = excluded.pinned_by, pinned_at = excluded.pinned_at`
      ).run(groupId, messageId, user.id, Date.now());
      const actorName = user.display_name || user.phone_e164;
      insertGroupSystemMessage({
        groupId,
        actorId: user.id,
        eventKey: 'msg_pinned',
        body: `${actorName} pinned a message`,
      });
    } else {
      db.prepare('DELETE FROM group_pinned_messages WHERE group_id = ? AND message_id = ?').run(
        groupId,
        messageId
      );
    }

    const updatedGroupRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as unknown as GroupDbRow;
    if (shouldPin) {
      const actorName = user.display_name || user.phone_e164;
      const pinMembers = db
        .prepare('SELECT user_id, muted, notify_mode FROM chat_group_members WHERE group_id = ? AND user_id != ?')
        .all(groupId, user.id) as Array<{ user_id: string; muted: number; notify_mode: string }>;
      const grpAvatar = updatedGroupRow.avatar_id ? `/api/uploads/${updatedGroupRow.avatar_id}` : null;
      for (const pm of pinMembers) {
        if (pm.muted || pm.notify_mode === 'mute') continue;
        if (!getNotificationSettings(pm.user_id).groupsEnabled) continue;
        createGroupNotification({
          userId: pm.user_id,
          type: 'group_announcement',
          title: `Pinned in ${updatedGroupRow.name}`,
          body: `${actorName} pinned: ${row.body ? row.body.slice(0, 120) : `[${row.msg_type || 'message'}]`}`,
          groupId,
          relatedUserId: user.id,
          avatarUrl: grpAvatar,
          senderName: actorName,
          dedupKey: `grp_pin:${groupId}:${messageId}:${pm.user_id}`,
          meta: { targetType: 'group', targetId: groupId, messageId },
        });
      }
    }
    broadcastToGroupMembers(groupId, (memberId) => ({
      type: 'chat:message_updated',
      message: buildChatMessageDto(row, memberId),
      groupId,
    }));
    broadcastToGroupMembers(groupId, (memberId) => ({
      type: 'group:updated',
      group: buildChatGroupResponse(updatedGroupRow, memberId),
    }));

    res.json({
      message: buildChatMessageDto(row, user.id),
      pinnedMessages: getPinnedMessagesForGroup(groupId, user.id),
    });
  });

  router.get('/notifications/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({ settings: getNotificationSettings(user.id) });
  });

  router.patch('/notifications/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const settings = updateNotificationSettings(user.id, body);
    sendToUser(user.id, { type: 'notifications:settings_updated', settings });
    res.json({ ok: true, settings });
  });

  router.post('/notifications/settings/reset', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const settings = resetNotificationSettings(user.id);
    sendToUser(user.id, { type: 'notifications:settings_updated', settings });
    res.json({ ok: true, settings });
  });

  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const category = typeof req.query.category === 'string' ? req.query.category : null;
    const q = typeof req.query.q === 'string' ? req.query.q : null;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 120;
    res.json(listNotificationsForUser(user.id, { category, q, limit }));
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rawCat =
      typeof req.body?.category === 'string'
        ? req.body.category.trim()
        : typeof req.query.category === 'string'
          ? req.query.category.trim()
          : '';
    if (rawCat && rawCat !== 'all') {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND category = ?').run(
        user.id,
        rawCat
      );
      if (rawCat === 'family_guard') {
        markFamilyAlertsRead(user.id);
      } else if (rawCat === 'missed_calls') {
        db.prepare(
          `UPDATE call_records SET callee_seen = 1
           WHERE callee_id = ? AND callee_seen = 0`
        ).run(user.id);
        sendToUser(user.id, { type: 'calls:refresh' });
      }
    } else {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(user.id);
      markFamilyAlertsRead(user.id);
      db.prepare(
        `UPDATE call_records SET callee_seen = 1
         WHERE callee_id = ? AND callee_seen = 0`
      ).run(user.id);
      sendToUser(user.id, { type: 'calls:refresh' });
    }
    sendToUser(user.id, { type: 'notifications:refresh' });
    res.json({ ok: true });
  });

  router.post('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const notifId = String(req.params.id || '').trim();
    if (notifId) {
      const existing = db
        .prepare('SELECT category, type, related_user_id FROM notifications WHERE id = ? AND user_id = ?')
        .get(notifId, user.id) as
        | { category: string; type: string; related_user_id: string | null }
        | undefined;
      const info = db
        .prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?')
        .run(notifId, user.id);
      if (existing && (existing.category === 'missed_calls' || existing.type === 'missed_call')) {
        if (existing.related_user_id) {
          db.prepare(
            `UPDATE call_records SET callee_seen = 1
             WHERE callee_id = ? AND caller_id = ? AND callee_seen = 0`
          ).run(user.id, existing.related_user_id);
        } else {
          db.prepare(
            `UPDATE call_records SET callee_seen = 1
             WHERE callee_id = ? AND callee_seen = 0`
          ).run(user.id);
        }
        sendToUser(user.id, { type: 'calls:refresh' });
      }
      if (Number(info?.changes || 0) > 0) {
        sendToUser(user.id, { type: 'notifications:refresh' });
      }
    }
    res.json({ ok: true });
  });

  router.delete('/notifications/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const notifId = String(req.params.id || '').trim();
    if (!notifId) {
      res.status(400).json({ error: 'Notification ID is required.' });
      return;
    }
    const info = db
      .prepare('DELETE FROM notifications WHERE id = ? AND user_id = ?')
      .run(notifId, user.id);
    if (Number(info?.changes || 0) === 0) {
      res.status(404).json({ error: 'Notification not found.' });
      return;
    }
    sendToUser(user.id, { type: 'notifications:refresh' });
    res.json({ ok: true });
  });

  router.delete('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim() : '';
    let info: { changes?: number | bigint };
    if (rawCat && rawCat !== 'all') {
      info = db
        .prepare('DELETE FROM notifications WHERE user_id = ? AND category = ?')
        .run(user.id, rawCat);
    } else {
      info = db.prepare('DELETE FROM notifications WHERE user_id = ?').run(user.id);
    }
    sendToUser(user.id, { type: 'notifications:refresh' });
    res.json({ ok: true, deletedCount: Number(info?.changes || 0) });
  });

  router.post('/devices/token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const platform =
      req.body?.platform === 'android' || req.body?.platform === 'ios' ? req.body.platform : 'web';
    const token = typeof req.body?.token === 'string' ? req.body.token.trim().slice(0, 512) : '';
    const previousToken =
      typeof req.body?.previousToken === 'string' ? req.body.previousToken.trim().slice(0, 512) : '';
    if (!token) {
      res.status(400).json({ error: 'Token is required.' });
      return;
    }

    const now = Date.now();
    // Clean up stale copies of the same device token bound to other users on shared devices
    db.prepare('UPDATE device_tokens SET active = 0, updated_at = ? WHERE token = ? AND user_id != ?').run(
      now,
      token,
      user.id
    );
    if (previousToken && previousToken !== token) {
      db.prepare('UPDATE device_tokens SET active = 0, updated_at = ? WHERE token = ? AND user_id = ?').run(
        now,
        previousToken,
        user.id
      );
    }

    db.prepare(
      `INSERT INTO device_tokens (id, user_id, platform, token, created_at, updated_at, active, last_error)
       VALUES (?, ?, ?, ?, ?, ?, 1, NULL)
       ON CONFLICT(user_id, token) DO UPDATE SET
         platform = excluded.platform,
         updated_at = excluded.updated_at,
         active = 1,
         last_error = NULL`
    ).run(crypto.randomUUID(), user.id, platform, token, now, now);

    res.json({ ok: true });
  });

  router.delete('/devices/token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const token =
      typeof req.body?.token === 'string'
        ? req.body.token.trim().slice(0, 512)
        : typeof req.query.token === 'string'
          ? req.query.token.trim().slice(0, 512)
          : '';
    const now = Date.now();
    if (req.body?.all === true) {
      db.prepare('UPDATE device_tokens SET active = 0, updated_at = ? WHERE user_id = ?').run(
        now,
        user.id
      );
      res.json({ ok: true });
      return;
    }
    if (!token) {
      res.status(400).json({ error: 'Token is required.' });
      return;
    }
    db.prepare('UPDATE device_tokens SET active = 0, updated_at = ? WHERE user_id = ? AND token = ?').run(
      now,
      user.id,
      token
    );
    res.json({ ok: true });
  });

  router.get('/events/stream', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    req.socket?.setKeepAlive?.(true, 10_000);
    res.socket?.setNoDelay?.(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    registerBackgroundStream(user.id, res, req.sessionId || '');
    res.write(`data: ${JSON.stringify({ type: 'sse:ready', userId: user.id, sessionId: req.sessionId || null })}\n\n`);

    const cutoff = Date.now() - 45_000;
    const ringing = db
      .prepare(
        `SELECT id, caller_id, call_type, started_at FROM call_records
         WHERE callee_id = ? AND status = 'ringing' AND started_at > ?
         ORDER BY started_at DESC LIMIT 1`
      )
      .get(user.id, cutoff) as
      | { id: string; caller_id: string; call_type: 'audio' | 'video'; started_at: number }
      | undefined;

    if (ringing) {
      const caller = db.prepare('SELECT * FROM users WHERE id = ?').get(ringing.caller_id) as
        | UserRow
        | undefined;
      if (caller && !isBlockedBetween(user.id, caller.id)) {
        const calleePrivacy = getPrivacySettings(user.id);
        const callerView = applySavedNameView(user.id, caller, true);
        res.write(
          `data: ${JSON.stringify({
            type: 'call:incoming',
            callId: ringing.id,
            callType: ringing.call_type,
            caller: callerView,
            callNotificationPrivacy: calleePrivacy.callNotificationPrivacy,
            startedAt: ringing.started_at,
            expiresAt: ringing.started_at + 45_000,
          })}\n\n`
        );
        notifyCallerRinging(ringing.id, ringing.caller_id);
      }
    }

    // Replay recent unread alerts created while SSE stream was reconnecting
    const notifSettings = getNotificationSettings(user.id);
    const replayCategories: string[] = [];
    if (notifSettings.missedCallNotifications) replayCategories.push('missed_calls');
    if (notifSettings.messagesEnabled) replayCategories.push('messages', 'voice_messages');
    if (notifSettings.groupsEnabled) replayCategories.push('groups');

    if (replayCategories.length > 0) {
      const recentCutoff = Date.now() - 5 * 60_000;
      const placeholders = replayCategories.map(() => '?').join(', ');
      const recentRows = db
        .prepare(
          `SELECT * FROM notifications
           WHERE user_id = ? AND category IN (${placeholders}) AND is_read = 0 AND created_at > ?
           ORDER BY created_at DESC LIMIT 8`
        )
        .all(user.id, ...replayCategories, recentCutoff) as Array<Record<string, unknown>>;
      for (const mr of recentRows.reverse()) {
        const dto = mapNotificationRowToDto(
          mr as unknown as Parameters<typeof mapNotificationRowToDto>[0]
        );
        const dedupKey =
          typeof mr.dedup_key === 'string' && mr.dedup_key ? mr.dedup_key : `notif:${dto.id}`;
        res.write(
          `data: ${JSON.stringify({
            type: 'notification:new',
            notification: dto,
            dedupKey,
            openTargetType: dto.targetType,
            openTargetId: dto.targetId,
          })}\n\n`
        );
      }
    }

    let cleanedUp = false;
    let heartbeat: NodeJS.Timeout | null = null;
    const cleanupStream = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      if (heartbeat) {
        clearInterval(heartbeat);
        heartbeat = null;
      }
      unregisterBackgroundStream(user.id, res);
    };

    heartbeat = setInterval(() => {
      if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
        cleanupStream();
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        cleanupStream();
      }
    }, 5_000);

    req.on('close', cleanupStream);
    res.on('close', cleanupStream);
    res.on('error', cleanupStream);
  });

  router.get('/calls/active-incoming', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const cutoff = Date.now() - 48_000;
    const ringing = db
      .prepare(
        `SELECT id, caller_id, call_type, started_at FROM call_records
         WHERE callee_id = ? AND status = 'ringing' AND started_at > ?
         ORDER BY started_at DESC LIMIT 1`
      )
      .get(user.id, cutoff) as
      | { id: string; caller_id: string; call_type: 'audio' | 'video'; started_at: number }
      | undefined;

    if (!ringing) {
      res.json({ incoming: null });
      return;
    }

    const caller = db.prepare('SELECT * FROM users WHERE id = ?').get(ringing.caller_id) as
      | UserRow
      | undefined;
    if (!caller || isBlockedBetween(user.id, caller.id)) {
      res.json({ incoming: null });
      return;
    }

    notifyCallerRinging(ringing.id, ringing.caller_id);
    const calleePrivacy = getPrivacySettings(user.id);
    res.json({
      incoming: {
        callId: ringing.id,
        callType: ringing.call_type,
        startedAt: ringing.started_at,
        caller: applySavedNameView(user.id, caller, true),
        callNotificationPrivacy: calleePrivacy.callNotificationPrivacy,
      },
    });
  });

  router.post('/calls/:id/accept', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const result = acceptIncomingCallById(req.params.id, user.id);
    if (!result.ok) {
      res.status(409).json({ ok: false, error: 'Call is no longer ringing.' });
      return;
    }
    res.json({ ok: true, alreadyActive: Boolean(result.alreadyActive) });
  });

  router.post('/calls/:id/decline', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const declined = rejectIncomingCallById(req.params.id, user.id);
    res.json({ ok: true, declined });
  });

  router.post('/calls/:id/end', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const ended = endCallById(req.params.id, user.id);
    res.json({ ok: true, ended });
  });

  const getStoryConnectedIds = (uid: string): Set<string> => {
    const connected = new Set<string>();
    const addIfAllowed = (peerId: string | null | undefined) => {
      if (peerId && peerId !== uid && !isBlockedBetween(uid, peerId)) {
        connected.add(peerId);
      }
    };

    const fRows = db
      .prepare(
        `SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS peer_id
         FROM friendships WHERE user_a = ? OR user_b = ?`
      )
      .all(uid, uid, uid) as Array<{ peer_id: string }>;
    for (const r of fRows) addIfAllowed(r.peer_id);

    const sRows = db
      .prepare(
        `SELECT contact_user_id AS peer_id FROM synced_contacts WHERE owner_id = ?
         UNION
         SELECT owner_id AS peer_id FROM synced_contacts WHERE contact_user_id = ?`
      )
      .all(uid, uid) as Array<{ peer_id: string }>;
    for (const r of sRows) addIfAllowed(r.peer_id);

    const msgPeers = db
      .prepare(
        `SELECT DISTINCT CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS peer_id
         FROM messages
         WHERE (sender_id = ? OR receiver_id = ?) AND group_id IS NULL`
      )
      .all(uid, uid, uid) as Array<{ peer_id: string }>;
    for (const r of msgPeers) addIfAllowed(r.peer_id);

    const callPeers = db
      .prepare(
        `SELECT DISTINCT CASE WHEN caller_id = ? THEN callee_id ELSE caller_id END AS peer_id
         FROM call_records
         WHERE caller_id = ? OR callee_id = ?`
      )
      .all(uid, uid, uid) as Array<{ peer_id: string }>;
    for (const r of callPeers) addIfAllowed(r.peer_id);

    return connected;
  };

  router.get('/stories', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const now = Date.now();
    const directIds = getStoryConnectedIds(user.id);
    const fofIds = new Set<string>();
    for (const fid of directIds) {
      for (const candidate of getStoryConnectedIds(fid)) {
        if (
          candidate !== user.id &&
          !directIds.has(candidate) &&
          !isBlockedBetween(user.id, candidate)
        ) {
          fofIds.add(candidate);
        }
      }
    }

    const rows = db
      .prepare(
        `SELECT s.id AS story_id, s.author_id, s.media_type, s.text_content, s.bg_style,
                s.text_color, s.font_style, s.text_size, s.media_upload_id, s.duration_sec, s.visibility,
                s.created_at AS story_created_at, s.expires_at,
                u.*,
                EXISTS(SELECT 1 FROM story_views sv WHERE sv.story_id = s.id AND sv.viewer_id = ?) AS viewed_by_me,
                (SELECT COUNT(*) FROM story_views sv WHERE sv.story_id = s.id AND sv.viewer_id != s.author_id) AS view_count,
                EXISTS(SELECT 1 FROM story_reactions sr WHERE sr.story_id = s.id AND sr.reactor_id = ?) AS liked_by_me,
                (SELECT COUNT(*) FROM story_reactions sr WHERE sr.story_id = s.id) AS like_count
         FROM stories s
         INNER JOIN users u ON u.id = s.author_id
         WHERE s.expires_at > ?
         ORDER BY s.created_at ASC`
      )
      .all(user.id, user.id, now) as unknown as Array<
      {
        story_id: string;
        author_id: string;
        media_type: 'text' | 'image' | 'video';
        text_content: string;
        bg_style: string;
        text_color: string;
        font_style: string;
        text_size: string;
        media_upload_id: string | null;
        duration_sec: number;
        visibility: 'friends' | 'friends_of_friends';
        story_created_at: number;
        expires_at: number;
        viewed_by_me: number;
        view_count: number;
        liked_by_me: number;
        like_count: number;
      } & UserRow
    >;

    const myStories: Array<Record<string, unknown>> = [];
    const groupMap = new Map<
      string,
      {
        author: Record<string, unknown>;
        relation: 'friend' | 'friend_of_friend';
        hasUnviewed: boolean;
        latestCreatedAt: number;
        stories: Array<Record<string, unknown>>;
      }
    >();

    const getStoryViewers = (storyId: string, authorId: string) => {
      const viewerRows = db
        .prepare(
          `SELECT u.*, sv.viewed_at,
                  EXISTS(
                    SELECT 1 FROM story_reactions sr
                    WHERE sr.story_id = sv.story_id AND sr.reactor_id = sv.viewer_id
                  ) AS has_liked
           FROM story_views sv
           INNER JOIN users u ON u.id = sv.viewer_id
           WHERE sv.story_id = ? AND sv.viewer_id != ?
           ORDER BY sv.viewed_at DESC`
        )
        .all(storyId, authorId) as unknown as Array<
        { viewed_at: number; has_liked: number } & UserRow
      >;

      const authorDirectIds = getStoryConnectedIds(authorId);
      const list: Array<{
        id: string;
        displayName: string;
        avatarUrl: string | null;
        viewedAt: number;
        liked: boolean;
        relation: 'friend' | 'friend_of_friend';
      }> = [];
      const storyNameMaps = getSavedContactNamesByOwner(user.id);
      for (const v of viewerRows) {
        if (isBlockedBetween(authorId, v.id)) continue;
        const pub = applySavedNameView(user.id, v, false, storyNameMaps);
        list.push({
          id: pub.id,
          displayName: pub.displayName,
          avatarUrl: pub.avatarUrl,
          viewedAt: Number(v.viewed_at) || 0,
          liked: Boolean(v.has_liked),
          relation: authorDirectIds.has(v.id) ? 'friend' : 'friend_of_friend',
        });
      }
      return list;
    };

    const authorNameMaps = getSavedContactNamesByOwner(user.id);
    for (const r of rows) {
      const isSelf = r.author_id === user.id;
      const isDirect = directIds.has(r.author_id);
      const isFof = fofIds.has(r.author_id);

      if (!isSelf) {
        if (isBlockedBetween(user.id, r.author_id)) continue;
        if (!isDirect && !(r.visibility === 'friends_of_friends' && isFof)) continue;
      }

      const selfViewers = isSelf ? getStoryViewers(r.story_id, user.id) : undefined;
      const item = {
        id: r.story_id,
        authorId: r.author_id,
        mediaType: r.media_type,
        textContent: r.text_content,
        bgStyle: normalizeStoryBgStyle(r.bg_style),
        textColor: /^#[0-9a-fA-F]{6}$/.test(r.text_color || '') ? r.text_color : '#FFFFFF',
        fontStyle: normalizeStoryFontStyle(r.font_style),
        textSize: normalizeStoryTextSize(r.text_size),
        mediaUrl: r.media_upload_id ? `/api/uploads/${r.media_upload_id}` : null,
        durationSec: r.duration_sec,
        visibility: r.visibility,
        createdAt: r.story_created_at,
        expiresAt: r.expires_at,
        viewedByMe: Boolean(r.viewed_by_me),
        viewCount: isSelf ? (selfViewers ? selfViewers.length : Number(r.view_count) || 0) : undefined,
        viewers: selfViewers,
        likedByMe: Boolean(r.liked_by_me),
        likeCount: Number(r.like_count) || 0,
      };

      if (isSelf) {
        myStories.push(item);
      } else {
        let grp = groupMap.get(r.author_id);
        if (!grp) {
          const authorBase = applySavedNameView(user.id, r, isDirect, authorNameMaps);
          grp = {
            author: applyPrivacyToPublicUser(user.id, r, authorBase, isUserOnline),
            relation: isDirect ? 'friend' : 'friend_of_friend',
            hasUnviewed: false,
            latestCreatedAt: r.story_created_at,
            stories: [],
          };
          groupMap.set(r.author_id, grp);
        }
        if (!item.viewedByMe) grp.hasUnviewed = true;
        if (r.story_created_at > grp.latestCreatedAt) grp.latestCreatedAt = r.story_created_at;
        grp.stories.push(item);
      }
    }

    const groups = Array.from(groupMap.values()).sort((a, b) => {
      if (a.hasUnviewed !== b.hasUnviewed) return a.hasUnviewed ? -1 : 1;
      return b.latestCreatedAt - a.latestCreatedAt;
    });

    res.json({ myStories, groups });
  });

  router.post('/stories', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`story-create:${user.id}`, 30, 60 * 60_000)) {
      res.status(429).json({ error: 'Story post rate limit reached.' });
      return;
    }

    const mediaType =
      req.body?.mediaType === 'image' || req.body?.mediaType === 'video'
        ? req.body.mediaType
        : 'text';
    const rawVisibility =
      typeof req.body?.visibility === 'string'
        ? req.body.visibility.trim().toLowerCase().replace(/[\s-]+/g, '_')
        : 'friends';
    if (rawVisibility !== 'friends' && rawVisibility !== 'friends_of_friends') {
      res.status(400).json({ error: 'Invalid story visibility. Choose friends or friends_of_friends.' });
      return;
    }
    const visibility: 'friends' | 'friends_of_friends' = rawVisibility;
    const textContent =
      typeof req.body?.textContent === 'string' ? req.body.textContent.trim().slice(0, 500) : '';
    const bgStyle = normalizeStoryBgStyle(req.body?.bgStyle);
    const rawTextColor =
      typeof req.body?.textColor === 'string' ? req.body.textColor.trim() : '#FFFFFF';
    const textColor = /^#[0-9a-fA-F]{6}$/.test(rawTextColor) ? rawTextColor : '#FFFFFF';
    const fontStyle = normalizeStoryFontStyle(req.body?.fontStyle);
    const textSize = normalizeStoryTextSize(req.body?.textSize);
    const uploadId =
      typeof req.body?.uploadId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.uploadId)
        ? req.body.uploadId
        : null;
    const durationSec = Math.max(0, Math.min(30, Math.round(Number(req.body?.durationSec) || 0)));

    if (mediaType === 'text' && !textContent) {
      res.status(400).json({ error: 'Please write something for your text story.' });
      return;
    }

    if ((mediaType === 'image' || mediaType === 'video') && !uploadId) {
      res.status(400).json({ error: 'Story photo or video upload is required.' });
      return;
    }

    if (mediaType === 'video' && Number(req.body?.durationSec) > 30.9) {
      res.status(400).json({ error: 'Story video cannot be longer than 30 seconds.' });
      return;
    }

    if (uploadId) {
      const up = db
        .prepare('SELECT id FROM uploads WHERE id = ? AND owner_id = ?')
        .get(uploadId, user.id);
      if (!up) {
        res.status(400).json({ error: 'Uploaded story media not found.' });
        return;
      }
    }

    const now = Date.now();
    const expiresAt = now + 24 * 60 * 60 * 1000;
    const storyId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO stories (id, author_id, media_type, text_content, bg_style, text_color, font_style, text_size, media_upload_id, duration_sec, visibility, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      storyId,
      user.id,
      mediaType,
      textContent,
      bgStyle,
      textColor,
      fontStyle,
      textSize,
      uploadId,
      mediaType === 'video' ? durationSec || 30 : 5,
      visibility,
      now,
      expiresAt
    );

    const directIds = getStoryConnectedIds(user.id);
    const fofNotifyIds = new Set<string>();
    if (visibility === 'friends_of_friends') {
      for (const fid of directIds) {
        for (const fof of getStoryConnectedIds(fid)) {
          if (fof !== user.id && !directIds.has(fof) && !isBlockedBetween(user.id, fof)) {
            fofNotifyIds.add(fof);
          }
        }
      }
    }

    const defaultAuthorName = user.display_name || user.phone_e164;

    for (const targetId of directIds) {
      const friendNameMap = getSavedContactNamesByOwner(targetId);
      const visibleName =
        friendNameMap.byUserId.get(user.id) ||
        friendNameMap.byPhone.get(user.phone_e164) ||
        defaultAuthorName;
      createAppNotification({
        userId: targetId,
        type: 'story_new',
        category: 'account',
        title: 'New Story',
        body: `${visibleName} posted a new story.`,
        relatedUserId: user.id,
        avatarUrl: user.avatar_id ? `/api/uploads/${user.avatar_id}` : null,
        senderName: visibleName,
        dedupKey: `story:${storyId}:${targetId}`,
        meta: { targetType: 'stories', targetId: user.id, storyId },
        createdAt: now,
      });
      sendToUser(targetId, { type: 'stories:refresh' });
      sendToUser(targetId, {
        type: 'story:new',
        storyId,
        authorId: user.id,
        authorName: visibleName,
        mediaType,
        createdAt: now,
      });
    }
    for (const targetId of fofNotifyIds) {
      sendToUser(targetId, { type: 'stories:refresh' });
    }

    res.json({
      story: {
        id: storyId,
        authorId: user.id,
        mediaType,
        textContent,
        bgStyle,
        textColor,
        fontStyle,
        textSize,
        mediaUrl: uploadId ? `/api/uploads/${uploadId}` : null,
        durationSec: mediaType === 'video' ? durationSec || 30 : 5,
        visibility,
        createdAt: now,
        expiresAt,
        viewedByMe: true,
        viewCount: 0,
        viewers: [],
        likedByMe: false,
        likeCount: 0,
      },
    });
  });

  const canUserAccessStory = (
    viewerId: string,
    story: { author_id: string; visibility: string }
  ): boolean => {
    if (story.author_id === viewerId) return true;
    if (isBlockedBetween(viewerId, story.author_id)) return false;
    const directIds = getStoryConnectedIds(viewerId);
    if (directIds.has(story.author_id)) return true;
    if (story.visibility === 'friends_of_friends') {
      for (const fid of directIds) {
        if (getStoryConnectedIds(fid).has(story.author_id)) {
          return true;
        }
      }
    }
    return false;
  };

  router.get('/stories/:id/viewers', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const story = db
      .prepare('SELECT id, author_id, expires_at FROM stories WHERE id = ?')
      .get(req.params.id) as { id: string; author_id: string; expires_at: number } | undefined;

    if (!story || story.expires_at <= Date.now()) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }

    if (story.author_id !== user.id) {
      res.status(403).json({ error: 'Only the story author can view who saw this story.' });
      return;
    }

    const viewerRows = db
      .prepare(
        `SELECT u.*, sv.viewed_at,
                EXISTS(
                  SELECT 1 FROM story_reactions sr
                  WHERE sr.story_id = sv.story_id AND sr.reactor_id = sv.viewer_id
                ) AS has_liked
         FROM story_views sv
         INNER JOIN users u ON u.id = sv.viewer_id
         WHERE sv.story_id = ? AND sv.viewer_id != ?
         ORDER BY sv.viewed_at DESC`
      )
      .all(story.id, user.id) as unknown as Array<
      { viewed_at: number; has_liked: number } & UserRow
    >;

    const authorDirectIds = getStoryConnectedIds(user.id);
    const viewers: Array<{
      id: string;
      displayName: string;
      avatarUrl: string | null;
      viewedAt: number;
      liked: boolean;
      relation: 'friend' | 'friend_of_friend';
    }> = [];
    for (const v of viewerRows) {
      if (isBlockedBetween(user.id, v.id)) continue;
      const pub = getPublicUserView(v, false);
      viewers.push({
        id: pub.id,
        displayName: pub.displayName,
        avatarUrl: pub.avatarUrl,
        viewedAt: Number(v.viewed_at) || 0,
        liked: Boolean(v.has_liked),
        relation: authorDirectIds.has(v.id) ? 'friend' : 'friend_of_friend',
      });
    }

    res.json({
      storyId: story.id,
      viewCount: viewers.length,
      viewers,
    });
  });

  router.post('/stories/:id/view', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const story = db
      .prepare('SELECT id, author_id, visibility, expires_at FROM stories WHERE id = ?')
      .get(req.params.id) as
      | { id: string; author_id: string; visibility: string; expires_at: number }
      | undefined;

    if (!story || story.expires_at <= Date.now()) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }

    if (!canUserAccessStory(user.id, story)) {
      res.status(403).json({ error: 'Not allowed to view this story.' });
      return;
    }

    if (story.author_id === user.id) {
      res.json({ ok: true, storyId: story.id, isNewView: false });
      return;
    }

    const now = Date.now();
    const info = db
      .prepare(
        `INSERT OR IGNORE INTO story_views (story_id, viewer_id, viewed_at) VALUES (?, ?, ?)`
      )
      .run(story.id, user.id, now);

    const isNewView = Number(info.changes) > 0;
    const countRow = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM story_views sv
         WHERE sv.story_id = ?
           AND sv.viewer_id != ?
           AND NOT EXISTS (
             SELECT 1 FROM blocks b
             WHERE (b.blocker_id = ? AND b.blocked_id = sv.viewer_id)
                OR (b.blocker_id = sv.viewer_id AND b.blocked_id = ?)
           )`
      )
      .get(story.id, story.author_id, story.author_id, story.author_id) as
      | { cnt: number }
      | undefined;
    const viewCount = Number(countRow?.cnt) || 0;

    if (isNewView) {
      const existingReaction = db
        .prepare('SELECT 1 FROM story_reactions WHERE story_id = ? AND reactor_id = ?')
        .get(story.id, user.id);
      const pub = getPublicUserView(user, false);
      const viewerRelation: 'friend' | 'friend_of_friend' = getStoryConnectedIds(
        story.author_id
      ).has(user.id)
        ? 'friend'
        : 'friend_of_friend';
      sendToUser(story.author_id, {
        type: 'story:viewed',
        storyId: story.id,
        authorId: story.author_id,
        viewCount,
        viewer: {
          id: pub.id,
          displayName: pub.displayName,
          avatarUrl: pub.avatarUrl,
          viewedAt: now,
          liked: Boolean(existingReaction),
          relation: viewerRelation,
        },
      });
    }

    const remainingUnviewed = db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM stories s
         WHERE s.author_id = ?
           AND s.expires_at > ?
           AND NOT EXISTS (
             SELECT 1 FROM story_views sv
             WHERE sv.story_id = s.id AND sv.viewer_id = ?
           )`
      )
      .get(story.author_id, now, user.id) as { cnt: number } | undefined;

    if ((Number(remainingUnviewed?.cnt) || 0) === 0) {
      const readRes = db
        .prepare(
          `UPDATE notifications
           SET is_read = 1
           WHERE user_id = ? AND type = 'story_new' AND related_user_id = ? AND is_read = 0`
        )
        .run(user.id, story.author_id);
      if (Number(readRes.changes) > 0) {
        sendToUser(user.id, { type: 'notifications:refresh' });
      }
    }

    // Sync viewed state to all of the viewer's own sessions so badges clear immediately everywhere
    sendToUser(user.id, {
      type: 'story:viewer_seen',
      storyId: story.id,
      authorId: story.author_id,
    });

    res.json({ ok: true, storyId: story.id, viewCount, isNewView });
  });

  router.post('/stories/:id/react', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`story-react:${user.id}`, 120, 60_000)) {
      res.status(429).json({ error: 'Reaction rate limit reached.' });
      return;
    }

    const story = db
      .prepare('SELECT id, author_id, visibility, expires_at FROM stories WHERE id = ?')
      .get(req.params.id) as
      | { id: string; author_id: string; visibility: string; expires_at: number }
      | undefined;

    if (!story || story.expires_at <= Date.now()) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }

    if (story.author_id === user.id) {
      res.status(400).json({ error: 'You cannot react to your own story.' });
      return;
    }

    if (!canUserAccessStory(user.id, story)) {
      res.status(403).json({ error: 'Not allowed to react to this story.' });
      return;
    }

    const existing = db
      .prepare('SELECT reaction FROM story_reactions WHERE story_id = ? AND reactor_id = ?')
      .get(story.id, user.id) as { reaction: string } | undefined;

    const desiredLiked =
      typeof req.body?.liked === 'boolean' ? req.body.liked : !Boolean(existing);
    const now = Date.now();

    if (desiredLiked) {
      db.prepare(
        `INSERT INTO story_reactions (story_id, reactor_id, reaction, reacted_at)
         VALUES (?, ?, 'heart', ?)
         ON CONFLICT(story_id, reactor_id) DO UPDATE SET reaction = 'heart', reacted_at = excluded.reacted_at`
      ).run(story.id, user.id, now);
    } else {
      db.prepare('DELETE FROM story_reactions WHERE story_id = ? AND reactor_id = ?').run(
        story.id,
        user.id
      );
    }

    const countRow = db
      .prepare('SELECT COUNT(*) AS cnt FROM story_reactions WHERE story_id = ?')
      .get(story.id) as { cnt: number } | undefined;
    const likeCount = Number(countRow?.cnt) || 0;

    // Broadcast heart reaction in real time to story author + eligible viewers
    const recipients = new Set<string>([story.author_id, user.id]);
    const authorDirect = getStoryConnectedIds(story.author_id);
    for (const fid of authorDirect) {
      if (!isBlockedBetween(story.author_id, fid)) {
        recipients.add(fid);
      }
      if (story.visibility === 'friends_of_friends') {
        for (const fof of getStoryConnectedIds(fid)) {
          if (fof !== story.author_id && !isBlockedBetween(story.author_id, fof)) {
            recipients.add(fof);
          }
        }
      }
    }

    const eventPayload = {
      type: 'story:reaction',
      storyId: story.id,
      authorId: story.author_id,
      reactorId: user.id,
      reactorName: user.display_name || user.phone_e164,
      reaction: 'heart' as const,
      liked: desiredLiked,
      likeCount,
      reactedAt: now,
    };

    for (const targetId of recipients) {
      sendToUser(targetId, eventPayload);
    }

    res.json({
      ok: true,
      storyId: story.id,
      liked: desiredLiked,
      likeCount,
    });
  });

  router.get('/stories/:id/likes', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const story = db
      .prepare('SELECT id, author_id, visibility, expires_at FROM stories WHERE id = ?')
      .get(req.params.id) as
      | { id: string; author_id: string; visibility: string; expires_at: number }
      | undefined;

    if (!story || story.expires_at <= Date.now()) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }

    if (!canUserAccessStory(user.id, story)) {
      res.status(403).json({ error: 'Not allowed to view likes for this story.' });
      return;
    }

    const rows = db
      .prepare(
        `SELECT u.*, sr.reacted_at
         FROM story_reactions sr
         INNER JOIN users u ON u.id = sr.reactor_id
         WHERE sr.story_id = ?
         ORDER BY sr.reacted_at DESC`
      )
      .all(story.id) as unknown as Array<{ reacted_at: number } & UserRow>;

    const viewerDirectIds = getStoryConnectedIds(user.id);
    const friends: Array<{
      id: string;
      displayName: string;
      avatarUrl: string | null;
      reactedAt: number;
      relation: 'friend' | 'friend_of_friend';
    }> = [];
    const friendsOfFriends: Array<{
      id: string;
      displayName: string;
      avatarUrl: string | null;
      reactedAt: number;
      relation: 'friend' | 'friend_of_friend';
    }> = [];

    for (const r of rows) {
      if (r.id !== user.id && isBlockedBetween(user.id, r.id)) continue;
      if (r.id !== story.author_id && isBlockedBetween(story.author_id, r.id)) continue;
      const isDirectFriend = r.id === user.id || viewerDirectIds.has(r.id);
      const pub = getPublicUserView(r, isDirectFriend);
      const item = {
        id: pub.id,
        displayName: pub.displayName,
        avatarUrl: pub.avatarUrl,
        reactedAt: Number(r.reacted_at) || 0,
        relation: (isDirectFriend ? 'friend' : 'friend_of_friend') as
          | 'friend'
          | 'friend_of_friend',
      };
      if (isDirectFriend) {
        friends.push(item);
      } else {
        friendsOfFriends.push(item);
      }
    }

    res.json({
      storyId: story.id,
      likeCount: friends.length + friendsOfFriends.length,
      friends,
      friendsOfFriends,
    });
  });

  router.get('/stories/:id/engagement', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const story = db
      .prepare('SELECT id, author_id, expires_at FROM stories WHERE id = ?')
      .get(req.params.id) as { id: string; author_id: string; expires_at: number } | undefined;

    if (!story || story.expires_at <= Date.now()) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }

    if (story.author_id !== user.id) {
      res.status(403).json({ error: 'Only the story author can view story engagement analytics.' });
      return;
    }

    const rawOffset = Number(req.query.tzOffsetMinutes);
    const tzOffsetMinutes =
      Number.isFinite(rawOffset) && Math.abs(rawOffset) <= 840 ? Math.trunc(rawOffset) : 0;

    const HOUR_MS = 3600_000;
    const now = Date.now();
    const currentHourStart = Math.floor(now / HOUR_MS) * HOUR_MS;
    const windowStart = currentHourStart - 23 * HOUR_MS;
    const windowEnd = currentHourStart + HOUR_MS;

    const formatBucketLabels = (hourStartMs: number): { label: string; shortLabel: string } => {
      const shifted = new Date(hourStartMs - tzOffsetMinutes * 60_000);
      const hour24 = shifted.getUTCHours();
      const suffix = hour24 >= 12 ? 'PM' : 'AM';
      const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
      return {
        label: `${hour12}:00 ${suffix}`,
        shortLabel: `${hour12}${hour24 >= 12 ? 'p' : 'a'}`,
      };
    };

    const makeEmptyBuckets = () =>
      Array.from({ length: 24 }, (_, idx) => {
        const hourStart = windowStart + idx * HOUR_MS;
        const { label, shortLabel } = formatBucketLabels(hourStart);
        return {
          hourStart,
          label,
          shortLabel,
          views: 0,
          likes: 0,
        };
      });

    const storyBuckets = makeEmptyBuckets();
    const allBuckets = makeEmptyBuckets();

    const addToBucket = (
      buckets: ReturnType<typeof makeEmptyBuckets>,
      ts: number,
      field: 'views' | 'likes'
    ) => {
      const idx = Math.floor((ts - windowStart) / HOUR_MS);
      if (idx >= 0 && idx < 24) {
        buckets[idx][field] += 1;
      }
    };

    const allViewRows = db
      .prepare(
        `SELECT sv.story_id, sv.viewer_id, sv.viewed_at
         FROM story_views sv
         INNER JOIN stories s ON s.id = sv.story_id
         WHERE s.author_id = ?
           AND sv.viewer_id != ?
           AND sv.viewed_at >= ?
           AND sv.viewed_at < ?`
      )
      .all(user.id, user.id, windowStart, windowEnd) as Array<{
      story_id: string;
      viewer_id: string;
      viewed_at: number;
    }>;

    for (const row of allViewRows) {
      if (isBlockedBetween(user.id, row.viewer_id)) continue;
      const ts = Number(row.viewed_at) || 0;
      addToBucket(allBuckets, ts, 'views');
      if (row.story_id === story.id) {
        addToBucket(storyBuckets, ts, 'views');
      }
    }

    const allReactionRows = db
      .prepare(
        `SELECT sr.story_id, sr.reactor_id, sr.reacted_at
         FROM story_reactions sr
         INNER JOIN stories s ON s.id = sr.story_id
         WHERE s.author_id = ?
           AND sr.reactor_id != ?
           AND sr.reacted_at >= ?
           AND sr.reacted_at < ?`
      )
      .all(user.id, user.id, windowStart, windowEnd) as Array<{
      story_id: string;
      reactor_id: string;
      reacted_at: number;
    }>;

    for (const row of allReactionRows) {
      if (isBlockedBetween(user.id, row.reactor_id)) continue;
      const ts = Number(row.reacted_at) || 0;
      addToBucket(allBuckets, ts, 'likes');
      if (row.story_id === story.id) {
        addToBucket(storyBuckets, ts, 'likes');
      }
    }

    const summarize = (buckets: ReturnType<typeof makeEmptyBuckets>) => {
      let totalViews = 0;
      let totalLikes = 0;
      let bestScore = 0;
      let peakHour: string | null = null;
      for (const b of buckets) {
        totalViews += b.views;
        totalLikes += b.likes;
        const score = b.views + b.likes;
        if (score > 0 && score >= bestScore) {
          bestScore = score;
          peakHour = b.label;
        }
      }
      return { totalViews, totalLikes, peakHour };
    };

    const storyStats = summarize(storyBuckets);
    const allStats = summarize(allBuckets);

    res.json({
      storyId: story.id,
      windowStart,
      windowEnd,
      totalViews: storyStats.totalViews,
      totalLikes: storyStats.totalLikes,
      peakHour: storyStats.peakHour,
      hourly: storyBuckets,
      allTotalViews: allStats.totalViews,
      allTotalLikes: allStats.totalLikes,
      allPeakHour: allStats.peakHour,
      allHourly: allBuckets,
    });
  });

  router.post('/stories/:id/report', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`story-report:${user.id}`, 15, 60 * 60_000)) {
      res.status(429).json({ error: 'Report rate limit reached. Please try again later.' });
      return;
    }

    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 80) : '';
    const details =
      typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 500) : '';

    if (!reason) {
      res.status(400).json({ error: 'Please select a reason to report this story.' });
      return;
    }

    const story = db
      .prepare('SELECT id, author_id, visibility, expires_at FROM stories WHERE id = ?')
      .get(req.params.id) as
      | { id: string; author_id: string; visibility: string; expires_at: number }
      | undefined;

    if (!story || story.expires_at <= Date.now()) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }

    if (story.author_id === user.id) {
      res.status(400).json({ error: 'You cannot report your own story.' });
      return;
    }

    if (!canUserAccessStory(user.id, story)) {
      res.status(403).json({ error: 'Not allowed to report this story.' });
      return;
    }

    const existing = db
      .prepare('SELECT id FROM reports WHERE reporter_id = ? AND story_id = ?')
      .get(user.id, story.id) as { id: string } | undefined;

    if (existing) {
      res.status(409).json({ error: 'You have already reported this story.' });
      return;
    }

    const reportId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO reports (id, reporter_id, reported_id, story_id, reason, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(reportId, user.id, story.author_id, story.id, reason, details, Date.now());

    res.json({ ok: true, reportId, storyId: story.id });
  });

  router.delete('/stories/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const story = db
      .prepare('SELECT id, media_upload_id, visibility FROM stories WHERE id = ? AND author_id = ?')
      .get(req.params.id, user.id) as
      | { id: string; media_upload_id: string | null; visibility: string }
      | undefined;

    if (!story) {
      res.status(404).json({ error: 'Story not found.' });
      return;
    }

    db.prepare('DELETE FROM stories WHERE id = ?').run(story.id);
    if (story.media_upload_id) {
      const up = db
        .prepare('SELECT file_name FROM uploads WHERE id = ? AND owner_id = ?')
        .get(story.media_upload_id, user.id) as { file_name: string } | undefined;
      if (up) {
        const safePath = resolveSafeUploadPath(up.file_name);
        if (safePath && fs.existsSync(safePath)) fs.unlinkSync(safePath);
        db.prepare('DELETE FROM uploads WHERE id = ?').run(story.media_upload_id);
      }
    }

    const directIds = getStoryConnectedIds(user.id);
    const notifyIds = new Set<string>(directIds);
    if (story.visibility === 'friends_of_friends') {
      for (const fid of directIds) {
        for (const fof of getStoryConnectedIds(fid)) {
          if (fof !== user.id && !isBlockedBetween(user.id, fof)) {
            notifyIds.add(fof);
          }
        }
      }
    }
    for (const targetId of notifyIds) {
      sendToUser(targetId, { type: 'stories:refresh' });
    }

    res.json({ ok: true });
  });

  // =========================================================================
  // PHASE 4: DEVICE MANAGEMENT & ADVANCED ACCOUNT SECURITY
  // =========================================================================

  router.get('/security/overview', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
  });

  router.patch('/security/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const current = ensureSecuritySettingsRow(user.id);
    const body = req.body || {};

    let autoLockSeconds = current.auto_lock_seconds;
    if (body.autoLockSeconds !== undefined) {
      const candidate = Number(body.autoLockSeconds);
      if (!ALLOWED_AUTO_LOCK_SECONDS.has(candidate)) {
        res.status(400).json({ error: 'Invalid auto-lock duration option.' });
        return;
      }
      autoLockSeconds = candidate;
    }

    const lockOnMinimize =
      typeof body.lockOnMinimize === 'boolean'
        ? body.lockOnMinimize
          ? 1
          : 0
        : current.lock_on_minimize;
    const lockOnScreenOff =
      typeof body.lockOnScreenOff === 'boolean'
        ? body.lockOnScreenOff
          ? 1
          : 0
        : current.lock_on_screen_off;
    const newDeviceAlerts =
      typeof body.newDeviceAlerts === 'boolean'
        ? body.newDeviceAlerts
          ? 1
          : 0
        : current.new_device_alerts;

    db.prepare(
      `UPDATE user_security_settings
       SET auto_lock_seconds = ?, lock_on_minimize = ?, lock_on_screen_off = ?,
           new_device_alerts = ?, updated_at = ?
       WHERE user_id = ?`
    ).run(autoLockSeconds, lockOnMinimize, lockOnScreenOff, newDeviceAlerts, Date.now(), user.id);

    res.json({
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
    sendToUser(user.id, {
      type: 'notifications:settings_updated',
      settings: getNotificationSettings(user.id),
    });
  });

  router.get('/security/devices', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    recordMemberSecurityReview(user.id);
    res.json(listDevicesForUser(user.id, req.sessionId || null));
  });

  router.post('/security/devices/logout-others', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const { count, revokedSessionIds } = revokeOtherSessionsForUser(
      user.id,
      req.sessionId || null
    );
    if (revokedSessionIds.length > 0) {
      disconnectRevokedSessions(user.id, revokedSessionIds, 'remote_logout');
      if (getNotificationSettings(user.id).accountSecurityAlerts) {
        createAppNotification({
          userId: user.id,
          type: 'security_session_revoked',
          category: 'security',
          title: 'Other devices logged out',
          body: `${count} other active ${count === 1 ? 'session was' : 'sessions were'} signed out remotely.`,
          sessionId: req.sessionId || null,
          dedupKey: `sec_logout_others:${user.id}:${Math.floor(Date.now() / 5000)}`,
          meta: { targetType: 'security', subView: 'devices' },
        });
      }
    }
    sendToUser(user.id, { type: 'security:sessions_updated' });
    res.json({
      ok: true,
      revokedCount: count,
      ...listDevicesForUser(user.id, req.sessionId || null),
    });
  });

  router.post('/security/devices/:sessionId/logout', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const targetSessionId = String(req.params.sessionId || '').trim();
    if (!targetSessionId) {
      res.status(400).json({ error: 'Device session ID is required.' });
      return;
    }
    if (req.sessionId && targetSessionId === req.sessionId) {
      res.status(400).json({
        error: 'Cannot remotely log out your active current device from here. Use Sign Out instead.',
      });
      return;
    }

    const result = revokeSessionByIdForUser(user.id, targetSessionId);
    if (!result.found) {
      res.status(404).json({ error: 'Device session not found.' });
      return;
    }

    disconnectRevokedSessions(user.id, [targetSessionId], 'remote_logout');
    if (getNotificationSettings(user.id).accountSecurityAlerts) {
      createAppNotification({
        userId: user.id,
        type: 'security_session_revoked',
        category: 'security',
        title: 'Device signed out',
        body: 'A logged-in device session was removed from your account.',
        sessionId: targetSessionId,
        dedupKey: `sec_logout:${targetSessionId}`,
        meta: { targetType: 'security', subView: 'devices', sessionId: targetSessionId },
      });
    }
    sendToUser(user.id, { type: 'security:sessions_updated' });
    res.json({
      ok: true,
      revokedSessionId: targetSessionId,
      ...listDevicesForUser(user.id, req.sessionId || null),
    });
  });

  router.post('/security/passcode/setup', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const currentPasscode =
      typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode.trim() : '';

    if (!/^\d{4}$|^\d{6}$/.test(passcode)) {
      res.status(400).json({ error: 'App passcode must be exactly 4 or 6 digits.' });
      return;
    }

    const settings = ensureSecuritySettingsRow(user.id);
    if (settings.app_passcode_hash) {
      const check = verifyUserPasscodeWithLockout(user.id, currentPasscode, getClientIp(req));
      if (!check.ok) {
        res.status(check.status).json(check);
        return;
      }
    }

    const hashed = hashPin(passcode);
    db.prepare(
      `UPDATE user_security_settings
       SET app_passcode_hash = ?, app_passcode_length = ?,
           passcode_failed_attempts = 0, passcode_locked_until = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(hashed, passcode.length, Date.now(), user.id);

    res.json({
      ok: true,
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
    if (getNotificationSettings(user.id).accountSecurityAlerts) {
      createAppNotification({
        userId: user.id,
        type: 'security_passcode',
        category: 'security',
        title: 'App Passcode enabled',
        body: 'App Passcode Lock is now active on your account.',
        sessionId: req.sessionId || null,
        dedupKey: `sec_passcode_on:${user.id}:${Math.floor(Date.now() / 5000)}`,
        meta: { targetType: 'security', subView: 'passcode' },
      });
    }
    emitConsentedFamilySecurityEvent({
      userId: user.id,
      eventType: 'security_change',
      title: 'App Passcode enabled',
      body: 'App Passcode Lock was configured on the account.',
      dedupSuffix: 'passcode_setup',
    });
  });

  router.post('/security/passcode/verify', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const result = verifyUserPasscodeWithLockout(user.id, passcode, getClientIp(req));
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    res.json({
      ok: true,
      verified: true,
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
  });

  router.post('/security/passcode/change', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const currentPasscode =
      typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode.trim() : '';
    const newPasscode =
      typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';

    if (!/^\d{4}$|^\d{6}$/.test(newPasscode)) {
      res.status(400).json({ error: 'New app passcode must be exactly 4 or 6 digits.' });
      return;
    }

    const check = verifyUserPasscodeWithLockout(user.id, currentPasscode, getClientIp(req));
    if (!check.ok) {
      res.status(check.status).json(check);
      return;
    }

    const hashed = hashPin(newPasscode);
    db.prepare(
      `UPDATE user_security_settings
       SET app_passcode_hash = ?, app_passcode_length = ?,
           passcode_failed_attempts = 0, passcode_locked_until = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(hashed, newPasscode.length, Date.now(), user.id);

    res.json({
      ok: true,
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
    if (getNotificationSettings(user.id).accountSecurityAlerts) {
      createAppNotification({
        userId: user.id,
        type: 'security_passcode',
        category: 'security',
        title: 'App Passcode changed',
        body: 'Your App Passcode Lock PIN was changed.',
        sessionId: req.sessionId || null,
        dedupKey: `sec_passcode_chg:${user.id}:${Math.floor(Date.now() / 5000)}`,
        meta: { targetType: 'security', subView: 'passcode' },
      });
    }
    emitConsentedFamilySecurityEvent({
      userId: user.id,
      eventType: 'security_change',
      title: 'App Passcode changed',
      body: 'App Passcode Lock was changed on the account.',
      dedupSuffix: 'passcode_change',
    });
  });

  router.post('/security/passcode/disable', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const check = verifyUserPasscodeWithLockout(user.id, passcode, getClientIp(req));
    if (!check.ok) {
      res.status(check.status).json(check);
      return;
    }

    db.prepare(
      `UPDATE user_security_settings
       SET app_passcode_hash = NULL, biometric_enabled = 0,
           passcode_failed_attempts = 0, passcode_locked_until = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(Date.now(), user.id);
    db.prepare('DELETE FROM biometric_credentials WHERE user_id = ?').run(user.id);
    revokeHiddenChatUnlocksForUser(user.id);

    res.json({
      ok: true,
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
    if (getNotificationSettings(user.id).accountSecurityAlerts) {
      createAppNotification({
        userId: user.id,
        type: 'security_passcode',
        category: 'security',
        title: 'App Passcode disabled',
        body: 'App Passcode Lock was turned off on your account.',
        sessionId: req.sessionId || null,
        dedupKey: `sec_passcode_off:${user.id}:${Math.floor(Date.now() / 5000)}`,
        meta: { targetType: 'security', subView: 'passcode' },
      });
    }
    emitConsentedFamilySecurityEvent({
      userId: user.id,
      eventType: 'security_change',
      title: 'App Passcode disabled',
      body: 'App Passcode Lock was turned off on the account.',
      dedupSuffix: 'passcode_disable',
    });
  });

  router.post('/security/biometric/challenge', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const purpose = req.body?.purpose === 'verify' ? 'verify' : 'register';
    const settings = ensureSecuritySettingsRow(user.id);

    if (purpose === 'register' && !settings.app_passcode_hash) {
      res.status(400).json({
        error: 'Enable App Passcode Lock first so you always have a fallback unlock method.',
      });
      return;
    }

    const credRows = db
      .prepare('SELECT id FROM biometric_credentials WHERE user_id = ?')
      .all(user.id) as Array<{ id: string }>;

    if (purpose === 'verify' && (!settings.biometric_enabled || credRows.length === 0)) {
      res.status(400).json({ error: 'Biometric unlock is not configured on this account.' });
      return;
    }

    const now = Date.now();
    db.prepare('DELETE FROM webauthn_challenges WHERE user_id = ? AND expires_at <= ?').run(
      user.id,
      now
    );

    const challengeId = crypto.randomUUID();
    const challenge = crypto.randomBytes(32).toString('base64url');
    const expiresAt = now + 2 * 60_000;

    db.prepare(
      `INSERT INTO webauthn_challenges (id, user_id, challenge, purpose, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(challengeId, user.id, challenge, purpose, expiresAt, now);

    const { rpId } = getRequestOriginContext(req);
    const userHandleB64Url = Buffer.from(user.id, 'utf8').toString('base64url');

    res.json({
      challengeId,
      challenge,
      rpId,
      purpose,
      userHandleB64Url,
      allowCredentialIds: credRows.map((c) => c.id),
      expiresInSec: 120,
    });
  });

  router.post('/security/biometric/register', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const settings = ensureSecuritySettingsRow(user.id);
    if (!settings.app_passcode_hash) {
      res.status(400).json({ error: 'App Passcode Lock must be enabled before registering biometrics.' });
      return;
    }

    const challengeId =
      typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const credentialId =
      typeof req.body?.credentialId === 'string' ? req.body.credentialId.trim() : '';
    const publicKeySpki =
      typeof req.body?.publicKeySpki === 'string' ? req.body.publicKeySpki.trim() : '';
    const alg = Number(req.body?.alg ?? -7);
    const clientDataJSON =
      typeof req.body?.clientDataJSON === 'string' ? req.body.clientDataJSON.trim() : '';
    const authenticatorData =
      typeof req.body?.authenticatorData === 'string' ? req.body.authenticatorData.trim() : '';

    if (
      !challengeId ||
      !credentialId ||
      credentialId.length > 512 ||
      !publicKeySpki ||
      publicKeySpki.length > 4096 ||
      !clientDataJSON ||
      (alg !== -7 && alg !== -257)
    ) {
      res.status(400).json({ error: 'Invalid biometric enrollment payload.' });
      return;
    }

    const now = Date.now();
    const challengeRow = db
      .prepare(
        `SELECT id, challenge, expires_at
         FROM webauthn_challenges
         WHERE id = ? AND user_id = ? AND purpose = 'register'`
      )
      .get(challengeId, user.id) as
      | { id: string; challenge: string; expires_at: number }
      | undefined;

    if (!challengeRow || challengeRow.expires_at <= now) {
      res.status(400).json({ error: 'Biometric registration challenge expired or not found.' });
      return;
    }
    // Consume challenge atomically so it cannot be replayed
    db.prepare('DELETE FROM webauthn_challenges WHERE id = ?').run(challengeRow.id);

    const { allowedOrigins } = getRequestOriginContext(req);
    const clientCheck = verifyWebAuthnRegistrationClientData({
      expectedChallenge: challengeRow.challenge,
      allowedOrigins,
      clientDataJSONB64Url: clientDataJSON,
      authenticatorDataB64Url: authenticatorData || undefined,
    });
    if (!clientCheck.ok) {
      res.status(400).json({ error: clientCheck.error });
      return;
    }

    try {
      const spkiDer = Buffer.from(publicKeySpki, 'base64');
      crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });
    } catch {
      res.status(400).json({ error: 'Invalid biometric public key format.' });
      return;
    }

    const meta = extractDeviceMetadata(req, req.body?.deviceHint);
    db.prepare(
      `INSERT OR REPLACE INTO biometric_credentials (
         id, user_id, public_key_spki, alg, device_label, sign_count, created_at, last_used_at
       ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(credentialId, user.id, publicKeySpki, alg, meta.deviceName.slice(0, 90), now, now);

    db.prepare(
      `UPDATE user_security_settings
       SET biometric_enabled = 1, updated_at = ?
       WHERE user_id = ?`
    ).run(now, user.id);

    res.json({
      ok: true,
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
    emitConsentedFamilySecurityEvent({
      userId: user.id,
      eventType: 'security_change',
      title: 'Biometric unlock enabled',
      body: `Biometric unlock was enrolled on ${meta.deviceName}.`,
      dedupSuffix: 'biometric_on',
    });
  });

  router.post('/security/biometric/verify', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const ip = getClientIp(req);
    if (!checkRateLimit(`biometric-verify:${user.id}:${ip}`, 20, 5 * 60_000)) {
      res.status(429).json({ error: 'Too many biometric verification attempts.' });
      return;
    }

    const challengeId =
      typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
    const credentialId =
      typeof req.body?.credentialId === 'string' ? req.body.credentialId.trim() : '';
    const clientDataJSON =
      typeof req.body?.clientDataJSON === 'string' ? req.body.clientDataJSON.trim() : '';
    const authenticatorData =
      typeof req.body?.authenticatorData === 'string' ? req.body.authenticatorData.trim() : '';
    const signature =
      typeof req.body?.signature === 'string' ? req.body.signature.trim() : '';

    if (!challengeId || !credentialId || !clientDataJSON || !authenticatorData || !signature) {
      res.status(400).json({ error: 'Incomplete biometric assertion.' });
      return;
    }

    const now = Date.now();
    const challengeRow = db
      .prepare(
        `SELECT id, challenge, expires_at
         FROM webauthn_challenges
         WHERE id = ? AND user_id = ? AND purpose = 'verify'`
      )
      .get(challengeId, user.id) as
      | { id: string; challenge: string; expires_at: number }
      | undefined;

    if (!challengeRow || challengeRow.expires_at <= now) {
      res.status(400).json({ error: 'Biometric verification challenge expired or already used.' });
      return;
    }
    // Single-use challenge consumption
    db.prepare('DELETE FROM webauthn_challenges WHERE id = ?').run(challengeRow.id);

    const credRow = db
      .prepare(
        `SELECT id, public_key_spki, alg, sign_count
         FROM biometric_credentials
         WHERE id = ? AND user_id = ?`
      )
      .get(credentialId, user.id) as
      | { id: string; public_key_spki: string; alg: number; sign_count: number }
      | undefined;

    if (!credRow) {
      res.status(401).json({ error: 'Biometric credential not recognized for this account.' });
      return;
    }

    const { allowedOrigins } = getRequestOriginContext(req);
    const verified = verifyWebAuthnAssertionSignature({
      publicKeySpkiBase64: credRow.public_key_spki,
      alg: credRow.alg,
      expectedChallenge: challengeRow.challenge,
      allowedOrigins,
      clientDataJSONB64Url: clientDataJSON,
      authenticatorDataB64Url: authenticatorData,
      signatureB64Url: signature,
    });

    if (!verified.ok) {
      res.status(401).json({ error: verified.error });
      return;
    }

    db.prepare(
      `UPDATE biometric_credentials
       SET sign_count = ?, last_used_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(Math.max(credRow.sign_count, verified.nextSignCount), now, credRow.id, user.id);

    db.prepare(
      `UPDATE user_security_settings
       SET passcode_failed_attempts = 0, passcode_locked_until = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(now, user.id);

    res.json({
      ok: true,
      verified: true,
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
  });

  router.post('/security/biometric/disable', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    db.prepare(
      `UPDATE user_security_settings
       SET biometric_enabled = 0, updated_at = ?
       WHERE user_id = ?`
    ).run(Date.now(), user.id);
    db.prepare('DELETE FROM biometric_credentials WHERE user_id = ?').run(user.id);

    res.json({
      ok: true,
      overview: buildSecurityOverview(user.id, req.sessionId || null),
    });
    emitConsentedFamilySecurityEvent({
      userId: user.id,
      eventType: 'security_change',
      title: 'Biometric unlock disabled',
      body: 'Biometric unlock was turned off on the account.',
      dedupSuffix: 'biometric_off',
    });
  });

  // =========================================================================
  // PHASE 5: FAMILY GUARD & FAMILY SAFETY SYSTEM
  // =========================================================================

  router.get('/family/overview', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json(getFamilyGuardOverview(user.id));
  });

  router.post('/family/create', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const result = createFamilyGroupForUser(user, name);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({
      ok: true,
      familyId: result.familyId,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.patch('/family/name', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    const result = renameFamilyGroupForOwner(user.id, name);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.post('/family/invitations', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const ip = getClientIp(req);
    if (!checkRateLimit(`family-invite:${user.id}:${ip}`, 25, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many family invitations sent. Please wait a moment.' });
      return;
    }
    const targetUserId =
      typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : undefined;
    const targetIdentifier =
      typeof req.body?.targetIdentifier === 'string'
        ? req.body.targetIdentifier.trim()
        : undefined;
    const proposedRole = req.body?.proposedRole === 'guardian' ? 'guardian' : 'member';
    const message = typeof req.body?.message === 'string' ? req.body.message : '';

    if (!targetUserId && !targetIdentifier) {
      res.status(400).json({ error: 'Select a contact or enter an Easy ID / phone number.' });
      return;
    }

    const result = sendFamilyInvitation({
      inviter: user,
      targetUserId,
      targetIdentifier,
      proposedRole,
      message,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(201).json({
      ok: true,
      invitationId: result.invitationId,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.post('/family/invitations/:id/respond', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const invitationId = String(req.params.id || '').trim();
    const rawAction = req.body?.action;
    if (rawAction !== 'accept' && rawAction !== 'reject' && rawAction !== 'report') {
      res.status(400).json({ error: 'Action must be accept, reject, or report.' });
      return;
    }

    const result = respondToFamilyInvitation({
      user,
      invitationId,
      action: rawAction,
      alsoBlock: req.body?.alsoBlock !== false,
      reportReason: typeof req.body?.reportReason === 'string' ? req.body.reportReason : undefined,
      consent:
        req.body?.consent && typeof req.body.consent === 'object' ? req.body.consent : undefined,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.delete('/family/invitations/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const invitationId = String(req.params.id || '').trim();
    const result = cancelFamilyInvitation(user.id, invitationId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.patch('/family/consent', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    const result = updateMyFamilyConsent(user, patch);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      consent: result.consent,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.patch('/family/members/:memberId/role', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const memberId = String(req.params.memberId || '').trim();
    const role = req.body?.role;
    if (role !== 'guardian' && role !== 'member') {
      res.status(400).json({ error: 'Role must be guardian or member.' });
      return;
    }
    const result = updateMemberRoleAsOwner(user, memberId, role);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.post('/family/ownership/transfer', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const targetUserId =
      typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
    if (!targetUserId) {
      res.status(400).json({ error: 'Target member ID is required.' });
      return;
    }
    const result = transferFamilyOwnership(user, targetUserId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.delete('/family/members/:memberId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const memberId = String(req.params.memberId || '').trim();
    const result = removeFamilyMemberAsOwner(user, memberId);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.post('/family/leave', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const result = leaveFamilyGroup(user);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.delete('/family', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const result = unlinkWholeFamilyAsOwner(user);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.post('/family/reminders', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const targetUserId =
      typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
    const kind = req.body?.kind === 'recovery_guidance' ? 'recovery_guidance' : 'security_reminder';
    if (!targetUserId) {
      res.status(400).json({ error: 'Target member ID is required.' });
      return;
    }
    const result = sendConsentedSafetyReminder({
      actor: user,
      targetUserId,
      kind,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.post('/family/security-review', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    recordMemberSecurityReview(user.id);
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.patch('/family/notification-prefs', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    const notificationPrefs = updateFamilyNotifPrefs(user.id, patch);
    sendToUser(user.id, {
      type: 'notifications:settings_updated',
      settings: getNotificationSettings(user.id),
    });
    res.json({
      ok: true,
      notificationPrefs,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  router.post('/family/alerts/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const alertId = typeof req.body?.alertId === 'string' ? req.body.alertId.trim() : undefined;
    markFamilyAlertsRead(user.id, alertId || undefined);
    const cleared = alertId
      ? db
          .prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND dedup_key = ?`)
          .run(user.id, `fg:${alertId}`)
      : db
          .prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND category = 'family_guard' AND is_read = 0`)
          .run(user.id);
    if (Number(cleared?.changes || 0) > 0) {
      sendToUser(user.id, { type: 'notifications:refresh' });
    }
    res.json({
      ok: true,
      overview: getFamilyGuardOverview(user.id),
    });
  });

  // =========================================================================
  // PHASE 6: COMPLETE PRIVACY & ADVANCED SECURITY SYSTEM
  // =========================================================================

  function buildPrivacyOverviewPayload(userId: string) {
    const settings = getPrivacySettings(userId);
    const exceptions = getPrivacyExceptionsByOwner(userId);
    const hiddenPeers = getHiddenPeerIdSet(userId);
    const secRow = ensureSecuritySettingsRow(userId);
    const credCount = db
      .prepare('SELECT COUNT(*) AS cnt FROM biometric_credentials WHERE user_id = ?')
      .get(userId) as { cnt: number } | undefined;

    return {
      settings,
      exceptions,
      hiddenChatsCount: hiddenPeers.size,
      passcodeEnabled: Boolean(secRow.app_passcode_hash),
      biometricEnabled: Boolean(secRow.biometric_enabled && Number(credCount?.cnt || 0) > 0),
    };
  }

  router.get('/privacy/overview', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({ overview: buildPrivacyOverviewPayload(user.id) });
  });

  router.patch('/privacy/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    const { settings, changedLabels } = updatePrivacySettings(user.id, patch);

    if (changedLabels.length > 0) {
      const alerted = createPrivacySecurityAlertNotification(user.id, changedLabels);
      if (alerted) {
        sendToUser(user.id, { type: 'notifications:refresh' });
      }
      broadcastPresenceToFriends(user.id, isUserOnline(user.id));
    }

    sendToUser(user.id, { type: 'privacy:updated', settings });
    sendToUser(user.id, {
      type: 'notifications:settings_updated',
      settings: getNotificationSettings(user.id),
    });
    res.json({
      ok: true,
      overview: buildPrivacyOverviewPayload(user.id),
    });
  });

  router.put('/privacy/exceptions/:category', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const category = String(req.params.category || '').trim() as PrivacyCategory;
    if (!PRIVACY_CATEGORIES.includes(category)) {
      res.status(400).json({ error: 'Invalid privacy exception category.' });
      return;
    }

    const neverShareIds = Array.isArray(req.body?.neverShareIds) ? req.body.neverShareIds : [];
    const alwaysAllowIds = Array.isArray(req.body?.alwaysAllowIds) ? req.body.alwaysAllowIds : [];
    const updatedCategory = setCategoryPrivacyExceptions(
      user.id,
      category,
      neverShareIds,
      alwaysAllowIds
    );

    if (category === 'last_seen' || category === 'online_status') {
      broadcastPresenceToFriends(user.id, isUserOnline(user.id));
    }
    sendToUser(user.id, { type: 'privacy:updated' });

    res.json({
      ok: true,
      category,
      exceptions: updatedCategory,
      overview: buildPrivacyOverviewPayload(user.id),
    });
  });

  router.post('/privacy/hidden-chats/unlock', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const secSettings = ensureSecuritySettingsRow(user.id);
    if (!secSettings.app_passcode_hash) {
      res.status(400).json({
        error: 'App Passcode Lock must be enabled in Settings > Security to unlock Hidden Chats.',
        passcodeRequired: true,
      });
      return;
    }

    // Mode 1: Biometric WebAuthn assertion verification
    if (req.body?.mode === 'biometric') {
      const ip = getClientIp(req);
      if (!checkRateLimit(`hidden-bio:${user.id}:${ip}`, 20, 5 * 60_000)) {
        res.status(429).json({ error: 'Too many biometric unlock attempts.' });
        return;
      }
      const challengeId =
        typeof req.body?.challengeId === 'string' ? req.body.challengeId.trim() : '';
      const credentialId =
        typeof req.body?.credentialId === 'string' ? req.body.credentialId.trim() : '';
      const clientDataJSON =
        typeof req.body?.clientDataJSON === 'string' ? req.body.clientDataJSON.trim() : '';
      const authenticatorData =
        typeof req.body?.authenticatorData === 'string' ? req.body.authenticatorData.trim() : '';
      const signature =
        typeof req.body?.signature === 'string' ? req.body.signature.trim() : '';

      if (!challengeId || !credentialId || !clientDataJSON || !authenticatorData || !signature) {
        res.status(400).json({ error: 'Incomplete biometric assertion.' });
        return;
      }

      const now = Date.now();
      const challengeRow = db
        .prepare(
          `SELECT id, challenge, expires_at
           FROM webauthn_challenges
           WHERE id = ? AND user_id = ? AND purpose = 'verify'`
        )
        .get(challengeId, user.id) as
        | { id: string; challenge: string; expires_at: number }
        | undefined;
      if (!challengeRow || challengeRow.expires_at <= now) {
        res.status(400).json({ error: 'Biometric verification challenge expired.' });
        return;
      }
      db.prepare('DELETE FROM webauthn_challenges WHERE id = ?').run(challengeRow.id);

      const credRow = db
        .prepare(
          `SELECT id, public_key_spki, alg, sign_count
           FROM biometric_credentials
           WHERE id = ? AND user_id = ?`
        )
        .get(credentialId, user.id) as
        | { id: string; public_key_spki: string; alg: number; sign_count: number }
        | undefined;
      if (!credRow) {
        res.status(401).json({ error: 'Biometric credential not recognized.' });
        return;
      }

      const { allowedOrigins } = getRequestOriginContext(req);
      const verified = verifyWebAuthnAssertionSignature({
        publicKeySpkiBase64: credRow.public_key_spki,
        alg: credRow.alg,
        expectedChallenge: challengeRow.challenge,
        allowedOrigins,
        clientDataJSONB64Url: clientDataJSON,
        authenticatorDataB64Url: authenticatorData,
        signatureB64Url: signature,
      });
      if (!verified.ok) {
        res.status(401).json({ error: verified.error });
        return;
      }
      db.prepare(
        `UPDATE biometric_credentials SET sign_count = ?, last_used_at = ? WHERE id = ? AND user_id = ?`
      ).run(Math.max(credRow.sign_count, verified.nextSignCount), now, credRow.id, user.id);

      const issued = issueHiddenChatUnlockToken(user.id, req.sessionId || null);
      res.json({ ok: true, ...issued });
      return;
    }

    // Mode 2: Existing Phase 4 App Passcode verification with lockout protection
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const check = verifyUserPasscodeWithLockout(user.id, passcode, getClientIp(req));
    if (!check.ok) {
      res.status(check.status).json(check);
      return;
    }

    const issued = issueHiddenChatUnlockToken(user.id, req.sessionId || null);
    res.json({ ok: true, ...issued });
  });

  router.post('/privacy/hidden-chats/lock', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    revokeHiddenChatUnlocksForUser(user.id);
    res.json({ ok: true });
  });

  router.get('/privacy/hidden-chats', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const unlockTok =
      typeof req.headers['x-hidden-chat-unlock'] === 'string'
        ? req.headers['x-hidden-chat-unlock']
        : '';
    if (!verifyHiddenChatUnlockToken(user.id, req.sessionId || null, unlockTok)) {
      res.status(423).json({
        error: 'Hidden Chats are locked. Unlock with your App Passcode or Biometrics.',
        hiddenChatLocked: true,
      });
      return;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const prefRows = db
      .prepare(
        `SELECT peer_id, is_pinned, is_archived, is_muted, hidden_at, hide_previews, screenshot_protection, last_read_at
         FROM chat_preferences
         WHERE owner_id = ? AND is_hidden = 1
         ORDER BY hidden_at DESC, updated_at DESC`
      )
      .all(user.id) as Array<{
      peer_id: string;
      is_pinned: number;
      is_archived: number;
      is_muted: number;
      hidden_at: number;
      hide_previews: number;
      screenshot_protection: number;
      last_read_at: number;
    }>;

    const userStmt = db.prepare('SELECT * FROM users WHERE id = ?');
    const nameMaps = getSavedContactNamesByOwner(user.id);
    const items: Array<Record<string, unknown>> = [];

    for (const pref of prefRows) {
      if (isBlockedBetween(user.id, pref.peer_id)) continue;
      const peerRow = userStmt.get(pref.peer_id) as UserRow | undefined;
      if (!peerRow) continue;

      const savedBase = applySavedNameView(user.id, peerRow, true, nameMaps);
      const maskedPeer = applyPrivacyToPublicUser(user.id, peerRow, savedBase, isUserOnline);

      const lastMsg = db
        .prepare(
          `SELECT m.id, m.sender_id, m.body, m.image_id, m.msg_type, m.media_name,
                  m.media_duration_sec, m.status, m.deleted_for_everyone_at, m.created_at
           FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id IS NULL
             AND mh.message_id IS NULL
             AND ((m.sender_id = ? AND m.receiver_id = ?) OR (m.sender_id = ? AND m.receiver_id = ?))
           ORDER BY m.created_at DESC
           LIMIT 1`
        )
        .get(user.id, user.id, pref.peer_id, pref.peer_id, user.id) as
        | {
            id: string;
            sender_id: string;
            body: string;
            image_id: string | null;
            msg_type: string;
            media_name: string | null;
            media_duration_sec: number;
            status: string;
            deleted_for_everyone_at: number | null;
            created_at: number;
          }
        | undefined;

      const unreadRow = db
        .prepare(
          `SELECT COUNT(*) AS cnt
           FROM messages m
           LEFT JOIN message_hidden mh ON mh.message_id = m.id AND mh.user_id = ?
           WHERE m.group_id IS NULL
             AND mh.message_id IS NULL
             AND m.sender_id = ?
             AND m.receiver_id = ?
             AND m.status != 'read'
             AND m.created_at > ?
             AND m.deleted_for_everyone_at IS NULL`
        )
        .get(user.id, pref.peer_id, user.id, Number(pref.last_read_at || 0)) as
        | { cnt: number }
        | undefined;

      if (q) {
        const hay = `${maskedPeer.displayName || ''} ${maskedPeer.phoneE164 || ''} ${lastMsg?.body || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      const isDeleted = Boolean(lastMsg?.deleted_for_everyone_at);
      items.push({
        peer: maskedPeer,
        lastActivityAt: lastMsg ? lastMsg.created_at : pref.hidden_at || Date.now(),
        hiddenAt: Number(pref.hidden_at || 0),
        lastMessage: lastMsg
          ? {
              id: lastMsg.id,
              senderId: lastMsg.sender_id,
              body: isDeleted ? '' : lastMsg.body,
              hasImage: !isDeleted && (Boolean(lastMsg.image_id) || lastMsg.msg_type === 'image'),
              msgType: isDeleted ? 'text' : lastMsg.msg_type || 'text',
              mediaName: isDeleted ? null : lastMsg.media_name,
              mediaDurationSec: isDeleted ? 0 : Number(lastMsg.media_duration_sec || 0),
              status:
                lastMsg.status === 'read' &&
                lastMsg.sender_id === user.id &&
                !shouldExchangeReadReceipts(user.id, pref.peer_id)
                  ? 'delivered'
                  : lastMsg.status,
              deletedForEveryone: isDeleted,
              createdAt: lastMsg.created_at,
            }
          : null,
        unreadCount: Number(unreadRow?.cnt || 0),
        pinned: Boolean(pref.is_pinned),
        archived: Boolean(pref.is_archived),
        muted: Boolean(pref.is_muted),
        hidePreviews: Boolean(pref.hide_previews),
        screenshotProtection: Boolean(pref.screenshot_protection),
      });
    }

    res.json({ items });
  });

  // =========================================================================
  // PHASE 8: PROFILE, ACCOUNT SETTINGS & PERSONALIZATION
  // =========================================================================

  router.get('/users/username/available', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`username-check:${user.id}`, 60, 60_000)) {
      res.status(429).json({ error: 'Too many username checks. Please wait a moment.' });
      return;
    }
    const raw = typeof req.query.username === 'string' ? req.query.username : '';
    const check = validateAndCheckUsername(raw, user.id);
    res.json(check);
  });

  router.get('/users/by-username/:username', requireAuth, (req: AuthedRequest, res) => {
    const viewer = req.user!;
    const rawUsername = String(req.params.username || '').trim();
    if (!rawUsername) {
      res.status(400).json({ error: 'Username is required.' });
      return;
    }
    const profile = resolveContactProfileByUsernameForViewer(viewer.id, rawUsername);
    if (!profile) {
      res.status(404).json({ error: 'Profile not found for this username.' });
      return;
    }
    res.json({ user: profile });
  });

  router.get('/personalization', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({ personalization: getPersonalizationSettings(user.id) });
  });

  router.patch('/personalization', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const patch = req.body && typeof req.body === 'object' ? req.body : {};
    const result = updatePersonalizationSettings(user.id, patch);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    sendToUser(user.id, {
      type: 'personalization:updated',
      personalization: result.settings,
    });
    res.json({ ok: true, personalization: result.settings });
  });

  router.post('/account/email/request-code', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`email-code:${user.id}`, 6, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many verification code requests. Please wait a moment.' });
      return;
    }
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email : '';
    const email = normalizeEmailInput(rawEmail);
    if (!isValidEmailAddress(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const challenge = createAccountChallenge({
      userId: user.id,
      purpose: 'verify_email',
      target: email,
    });

    // Email SMTP gateway is not configured in standalone environment; deliver preview code honestly like SMS preview
    res.json({
      ok: true,
      email,
      deliveryMode: 'preview',
      previewCode: challenge.code,
      expiresInSec: 600,
    });
  });

  router.post('/account/email/verify', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const email = normalizeEmailInput(typeof req.body?.email === 'string' ? req.body.email : '');
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!isValidEmailAddress(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }
    const verified = verifyAccountChallenge({
      userId: user.id,
      purpose: 'verify_email',
      target: email,
      code,
    });
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }

    db.prepare('UPDATE users SET email = ?, email_verified = 1 WHERE id = ?').run(email, user.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
    res.json({ ok: true, user: buildSelfUserPayload(updated) });
  });

  router.delete('/account/email', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    db.prepare('UPDATE users SET email = NULL, email_verified = 0 WHERE id = ?').run(user.id);
    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
    res.json({ ok: true, user: buildSelfUserPayload(updated) });
  });

  router.post('/account/phone/request-otp', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`phone-change:${user.id}`, 5, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many phone change OTP requests. Please wait a moment.' });
      return;
    }
    const rawPhone = typeof req.body?.newPhoneE164 === 'string' ? req.body.newPhoneE164 : '';
    const normalized = normalizePhoneE164(rawPhone);
    if (!normalized) {
      res.status(400).json({ error: 'Please enter a valid international E.164 phone number.' });
      return;
    }
    if (normalized === user.phone_e164) {
      res.status(400).json({ error: 'This is already your registered phone number.' });
      return;
    }
    const clash = db
      .prepare('SELECT id FROM users WHERE phone_e164 = ? AND id != ? LIMIT 1')
      .get(normalized, user.id);
    if (clash) {
      res.status(409).json({ error: 'This phone number is already registered with another account.' });
      return;
    }

    const challenge = createAccountChallenge({
      userId: user.id,
      purpose: 'change_phone',
      target: normalized,
    });

    try {
      const mode = await deliverSmsOtp(normalized, challenge.code);
      res.json({
        ok: true,
        newPhoneE164: normalized,
        smsDeliveryMode: mode,
        previewCode: mode === 'preview' ? challenge.code : undefined,
        expiresInSec: 600,
      });
    } catch (err) {
      console.error('Phone change OTP delivery failed:', err);
      res.status(502).json({ error: 'Unable to send SMS verification code to the new number.' });
    }
  });

  router.post('/account/phone/confirm', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rawPhone = typeof req.body?.newPhoneE164 === 'string' ? req.body.newPhoneE164 : '';
    const normalized = normalizePhoneE164(rawPhone);
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const countryIso = typeof req.body?.countryIso === 'string' ? req.body.countryIso : user.country_iso;
    const countryCode =
      typeof req.body?.countryCode === 'string' ? req.body.countryCode : user.country_code;

    if (!normalized) {
      res.status(400).json({ error: 'Please enter a valid international E.164 phone number.' });
      return;
    }
    const verified = verifyAccountChallenge({
      userId: user.id,
      purpose: 'change_phone',
      target: normalized,
      code,
    });
    if (!verified.ok) {
      res.status(verified.status).json({ error: verified.error });
      return;
    }

    const result = applyVerifiedPhoneNumberChange({
      user,
      newPhoneE164: normalized,
      countryIso,
      countryCode,
      sessionId: req.sessionId || null,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    const nextToken = result.rotatedToken || req.refreshedToken || req.authToken;
    if (result.rotatedToken) {
      setSessionCookie(req, res, result.rotatedToken, COOKIE_MAX_AGE_MS);
    }
    emitConsentedFamilySecurityEvent({
      userId: user.id,
      eventType: 'security_change',
      title: 'Phone number changed',
      body: 'Registered account phone number was updated after OTP verification.',
      dedupSuffix: 'phone_change',
    });
    res.json({
      ok: true,
      user: buildSelfUserPayload(result.updatedUser),
      token: nextToken,
    });
  });

  router.post('/account/delete/request-otp', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`delete-otp:${user.id}`, 5, 10 * 60_000)) {
      res.status(429).json({ error: 'Too many account deletion code requests. Please wait a moment.' });
      return;
    }
    const challenge = createAccountChallenge({
      userId: user.id,
      purpose: 'delete_account',
      target: user.phone_e164,
    });

    try {
      const mode = await deliverSmsOtp(user.phone_e164, challenge.code);
      res.json({
        ok: true,
        phoneE164: user.phone_e164,
        smsDeliveryMode: mode,
        previewCode: mode === 'preview' ? challenge.code : undefined,
        expiresInSec: 600,
      });
    } catch (err) {
      console.error('Account delete OTP delivery failed:', err);
      res.status(502).json({ error: 'Unable to send verification code.' });
    }
  });

  router.post('/account/delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const confirmPhrase =
      typeof req.body?.confirmPhrase === 'string' ? req.body.confirmPhrase.trim().toUpperCase() : '';
    const method = typeof req.body?.method === 'string' ? req.body.method.trim() : '';

    if (confirmPhrase !== 'DELETE') {
      res.status(400).json({ error: 'Type DELETE to confirm permanent account deletion.' });
      return;
    }

    const reauth = verifyReauthForAccountDeletion({
      user,
      method,
      otpCode: typeof req.body?.code === 'string' ? req.body.code : undefined,
      pin: typeof req.body?.pin === 'string' ? req.body.pin : undefined,
    });
    if (!reauth.ok) {
      res.status(reauth.status).json({ error: reauth.error });
      return;
    }

    const { revokedSids, affectedFamilyMemberIds } = deleteUserAccountSafely(user.id);
    disconnectRevokedSessions(user.id, revokedSids, 'account_deleted');
    for (const memberId of affectedFamilyMemberIds) {
      sendToUser(memberId, { type: 'family:updated' });
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // =====================================================================
  // PHASE 9: MEDIA GALLERY, STORAGE, DOWNLOADS, DATA USAGE & BACKUPS
  // =====================================================================

  router.get('/media/gallery', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
    const category =
      rawCat === 'photos' || rawCat === 'videos' || rawCat === 'documents' || rawCat === 'voice'
        ? rawCat
        : 'all';
    const rawConvType =
      req.query.conversationType === 'direct' || req.query.conversationType === 'group'
        ? req.query.conversationType
        : undefined;
    const conversationId =
      typeof req.query.conversationId === 'string' && req.query.conversationId.trim()
        ? req.query.conversationId.trim()
        : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sort = req.query.sort === 'size_desc' ? 'size_desc' : 'date_desc';
    const minSizeBytes = Math.max(0, Number(req.query.minSizeBytes || 0) || 0);
    const limit = Math.max(1, Math.min(250, Number(req.query.limit || 120) || 120));
    const offset = Math.max(0, Number(req.query.offset || 0) || 0);

    const headerTok =
      typeof req.headers['x-hidden-chat-unlock'] === 'string'
        ? req.headers['x-hidden-chat-unlock']
        : '';
    const hiddenUnlocked = verifyHiddenChatUnlockToken(user.id, req.sessionId || null, headerTok);
    const includeHiddenChats = req.query.includeHidden === '1' && hiddenUnlocked;

    const result = listAuthorizedMediaForUser(user.id, {
      category,
      conversationType: rawConvType,
      conversationId,
      q,
      sort,
      minSizeBytes,
      includeHiddenChats,
      hiddenUnlocked,
      limit,
      offset,
    });

    if (result.locked) {
      res.status(423).json({
        error: 'Hidden chat is locked. Unlock Hidden Chats vault first.',
        hiddenChatLocked: true,
      });
      return;
    }

    res.json(result);
  });

  router.get('/chats/:peerId/media', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const peerId = String(req.params.peerId || '').trim();
    if (!peerId) {
      res.status(400).json({ error: 'Invalid chat contact ID.' });
      return;
    }
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
    const category =
      rawCat === 'photos' || rawCat === 'videos' || rawCat === 'documents' || rawCat === 'voice'
        ? rawCat
        : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sort = req.query.sort === 'size_desc' ? 'size_desc' : 'date_desc';
    const headerTok =
      typeof req.headers['x-hidden-chat-unlock'] === 'string'
        ? req.headers['x-hidden-chat-unlock']
        : '';
    const hiddenUnlocked = verifyHiddenChatUnlockToken(user.id, req.sessionId || null, headerTok);

    const result = listAuthorizedMediaForUser(user.id, {
      category,
      conversationType: 'direct',
      conversationId: peerId,
      q,
      sort,
      hiddenUnlocked,
    });
    if (result.locked) {
      res.status(423).json({
        error: 'Hidden chat is locked. Unlock Hidden Chats vault first.',
        hiddenChatLocked: true,
      });
      return;
    }
    res.json(result);
  });

  router.get('/groups/:groupId/media', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = String(req.params.groupId || '').trim();
    const member = db
      .prepare('SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?')
      .get(groupId, user.id);
    if (!member) {
      res.status(403).json({ error: 'You are not a member of this group.' });
      return;
    }
    const rawCat = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : 'all';
    const category =
      rawCat === 'photos' || rawCat === 'videos' || rawCat === 'documents' || rawCat === 'voice'
        ? rawCat
        : 'all';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const sort = req.query.sort === 'size_desc' ? 'size_desc' : 'date_desc';

    const result = listAuthorizedMediaForUser(user.id, {
      category,
      conversationType: 'group',
      conversationId: groupId,
      q,
      sort,
    });
    res.json(result);
  });

  router.get('/storage/summary', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const headerTok =
      typeof req.headers['x-hidden-chat-unlock'] === 'string'
        ? req.headers['x-hidden-chat-unlock']
        : '';
    const hiddenUnlocked = verifyHiddenChatUnlockToken(user.id, req.sessionId || null, headerTok);
    const summary = getServerStorageSummary(user.id, hiddenUnlocked);
    res.json(summary);
  });

  router.get('/storage/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({ settings: getStorageAndDataSettings(user.id) });
  });

  router.patch('/storage/settings', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body || {};
    const updated = updateStorageAndDataSettings(user.id, {
      autoPhotos: body.autoPhotos,
      autoVideos: body.autoVideos,
      autoDocuments: body.autoDocuments,
      autoVoice: body.autoVoice,
      lowDataMode: typeof body.lowDataMode === 'boolean' ? body.lowDataMode : undefined,
      uploadQuality: body.uploadQuality,
    });
    sendToUser(user.id, {
      type: 'storage:settings_updated',
      settings: updated,
    });
    res.json({ settings: updated });
  });

  router.get('/data-usage', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({ usage: getDataUsageSummary(user.id) });
  });

  router.post('/data-usage/record', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const bytes = Number(req.body?.bytes || 0);
    const rawCat = req.body?.category;
    const category: 'media_upload' | 'media_download' | 'other' =
      rawCat === 'media_upload' || rawCat === 'media_download' ? rawCat : 'other';
    const rawNet = req.body?.networkType;
    const networkType: 'wifi' | 'mobile' | 'unknown' =
      rawNet === 'wifi' || rawNet === 'mobile' ? rawNet : 'unknown';

    if (!Number.isFinite(bytes) || bytes < 0) {
      res.status(400).json({ error: 'Invalid byte count.' });
      return;
    }

    const usage = recordDataUsageBytes(user.id, { bytes, category, networkType });
    res.json({ usage });
  });

  router.post('/data-usage/reset', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const usage = resetDataUsageStats(user.id);
    res.json({ usage });
  });

  router.get('/backups', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({ backups: listUserBackups(user.id) });
  });

  router.post('/backups/create', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`backup-create:${user.id}`, 8, 10 * 60_000)) {
      res.status(429).json({ error: 'Backup limit reached. Please wait a few minutes before creating another.' });
      return;
    }
    const headerTok =
      typeof req.headers['x-hidden-chat-unlock'] === 'string'
        ? req.headers['x-hidden-chat-unlock']
        : '';
    const hiddenUnlocked = verifyHiddenChatUnlockToken(user.id, req.sessionId || null, headerTok);

    try {
      const backup = createChatBackupForUser(user.id, {
        includeText: req.body?.includeText !== false,
        includePhotos: req.body?.includePhotos !== false,
        includeVideos: Boolean(req.body?.includeVideos),
        includeDocuments: req.body?.includeDocuments !== false,
        includeVoice: req.body?.includeVoice !== false,
        includeHiddenChats: Boolean(req.body?.includeHiddenChats) && hiddenUnlocked,
        hiddenUnlocked,
      });
      sendToUser(user.id, { type: 'backup:updated', backup });
      res.json({ backup });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to create chat backup.',
      });
    }
  });

  router.get('/backups/:id/download', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const backupId = String(req.params.id || '').trim();
    const info = getOwnedBackupDownloadInfo(user.id, backupId);
    if (!info) {
      res.status(404).json({ error: 'Backup not found or you do not have access.' });
      return;
    }
    const stat = fs.statSync(info.filePath);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${sanitizeUploadFileName(info.backup.fileName || 'easycall-backup.ecbak')}"`
    );
    res.setHeader('Content-Length', String(stat.size));
    recordDataUsageBytes(user.id, {
      bytes: stat.size,
      category: 'other',
      networkType: 'unknown',
    });
    fs.createReadStream(info.filePath).pipe(res);
  });

  router.post('/backups/:id/restore', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (req.body?.confirmRestore !== true) {
      res.status(400).json({ error: 'Explicit confirmation is required before restoring a backup.' });
      return;
    }
    const backupId = String(req.params.id || '').trim();
    try {
      const result = restoreChatBackupForUser(user.id, backupId);
      sendToUser(user.id, { type: 'backup:updated', backup: result.backup });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to restore backup.',
      });
    }
  });

  router.delete('/backups/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const backupId = String(req.params.id || '').trim();
    const deleted = deleteUserBackup(user.id, backupId);
    if (!deleted) {
      res.status(404).json({ error: 'Backup not found.' });
      return;
    }
    sendToUser(user.id, { type: 'backup:updated' });
    res.json({ ok: true });
  });

  return router;
}
