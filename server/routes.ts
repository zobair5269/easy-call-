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
  detectImageMimeFromMagicBytes,
  detectVideoMimeFromMagicBytes,
  generateOtpCode,
  getClientIp,
  hashOtp,
  hashPin,
  normalizeContactCandidates,
  normalizePhoneE164,
  resolveSafeUploadPath,
  verifyOtpHash,
  verifyPin,
  verifySameOriginIfCookie,
} from './security.ts';
import {
  createPersistentSession,
  resolveOrRestoreSessionUser,
  revokeAllSessionsForDeletedUser,
  revokeSessionToken,
} from './session.ts';
import {
  acceptIncomingCallById,
  endCallById,
  isUserOnline,
  notifyCallerRinging,
  registerBackgroundStream,
  rejectIncomingCallById,
  sendToUser,
  terminateCallsBetweenUsers,
  unregisterBackgroundStream,
} from './ws.ts';

interface AuthedRequest extends Request {
  user?: UserRow;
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
  const resolved = resolveOrRestoreSessionUser(
    token,
    String(req.headers['user-agent'] || '').slice(0, 200)
  );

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
  db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, user.id);
  if (usedCookie || req.path === '/users/me' || resolved.refreshedToken) {
    setSessionCookie(req, res, activeToken, COOKIE_MAX_AGE_MS);
  }
  req.user = user;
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

function connectPhonebookWatchersForUser(targetUser: UserRow): void {
  if (!targetUser.discoverable_by_phone) return;
  const watchers = db
    .prepare(
      `SELECT owner_id, saved_name FROM saved_phonebook_contacts WHERE phone_e164 = ?`
    )
    .all(targetUser.phone_e164) as Array<{ owner_id: string; saved_name: string }>;

  if (watchers.length === 0) return;

  const now = Date.now();
  const insertSyncedStmt = db.prepare(
    `INSERT OR IGNORE INTO synced_contacts (owner_id, contact_user_id, saved_name, created_at)
     VALUES (?, ?, ?, ?)`
  );
  const updateSavedNameStmt = db.prepare(
    `UPDATE synced_contacts SET saved_name = ? WHERE owner_id = ? AND contact_user_id = ? AND saved_name = ''`
  );
  const insertNotifStmt = db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, body, related_user_id, created_at)
     VALUES (?, ?, 'contact_joined', 'Contact joined EASY CALL', ?, ?, ?)`
  );

  for (const w of watchers) {
    if (!w.owner_id || w.owner_id === targetUser.id) continue;
    if (isBlockedBetween(w.owner_id, targetUser.id)) continue;

    const savedName = (w.saved_name || '').trim();
    const res = insertSyncedStmt.run(w.owner_id, targetUser.id, savedName, now);
    if (Number(res.changes) > 0) {
      const label = savedName || targetUser.display_name || targetUser.phone_e164;
      insertNotifStmt.run(
        crypto.randomUUID(),
        w.owner_id,
        `${label} is now on EASY CALL and added to your Contacts.`,
        targetUser.id,
        now
      );
      sendToUser(w.owner_id, { type: 'notifications:refresh' });
    } else if (savedName) {
      updateSavedNameStmt.run(savedName, w.owner_id, targetUser.id);
    }

    sendToUser(w.owner_id, { type: 'friends:refresh' });
    sendToUser(w.owner_id, { type: 'stories:refresh' });
  }
}

export function createApiRouter(): Router {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'easy-call', ts: Date.now() });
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

    const { rawToken } = createPersistentSession(
      user,
      String(req.headers['user-agent'] || '').slice(0, 200)
    );

    connectPhonebookWatchersForUser(user);

    if (!isNewUser) {
      db.prepare(
        `INSERT INTO notifications (id, user_id, type, title, body, created_at)
         VALUES (?, ?, 'security', 'New sign-in detected', 'Your EASY CALL account was signed in via OTP verification.', ?)`
      ).run(crypto.randomUUID(), user.id, now);
    }

    setSessionCookie(req, res, rawToken, SESSION_TTL_MS);
    res.json({
      token: rawToken,
      isNewUser,
      user: getFullSelfView(user),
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
    const { rawToken } = createPersistentSession(
      user,
      String(req.headers['user-agent'] || '').slice(0, 200)
    );
    connectPhonebookWatchersForUser(user);

    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, created_at)
       VALUES (?, ?, 'security', 'Account recovered via PIN', 'Your account was accessed using your Recovery PIN.', ?)`
    ).run(crypto.randomUUID(), user.id, now);

    setSessionCookie(req, res, rawToken, SESSION_TTL_MS);
    res.json({
      token: rawToken,
      user: getFullSelfView(user),
    });
  });

  router.post('/auth/logout', (req: AuthedRequest, res) => {
    const authHeader = req.headers.authorization;
    const token =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : req.cookies?.easycall_sid;

    if (token) {
      revokeSessionToken(token);
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  router.get('/users/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({
      user: getFullSelfView(req.user!),
      token: req.refreshedToken || req.authToken,
    });
  });

  router.patch('/users/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const body = req.body || {};

    const displayName =
      typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 60) : user.display_name;
    const bio = typeof body.bio === 'string' ? body.bio.trim().slice(0, 160) : user.bio;
    const language =
      typeof body.language === 'string' ? body.language.trim().slice(0, 8) : user.language;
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
    if (typeof body.recoveryPin === 'string' && body.recoveryPin.trim().length > 0) {
      const pin = body.recoveryPin.trim();
      if (!/^\d{4,8}$/.test(pin)) {
        res.status(400).json({ error: 'Recovery PIN must be 4 to 8 digits.' });
        return;
      }
      recoveryPinHash = hashPin(pin);
    }

    db.prepare(
      `UPDATE users
       SET display_name = ?, bio = ?, language = ?,
           discoverable_by_phone = ?, discoverable_by_name = ?,
           show_online_status = ?, data_saver = ?, recovery_pin_hash = ?
       WHERE id = ?`
    ).run(
      displayName,
      bio,
      language,
      discoverableByPhone,
      discoverableByName,
      showOnlineStatus,
      dataSaver,
      recoveryPinHash,
      user.id
    );

    const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id) as unknown as UserRow;
    if (updated.discoverable_by_phone && !user.discoverable_by_phone) {
      connectPhonebookWatchersForUser(updated);
    }
    let nextToken = req.refreshedToken || req.authToken;
    if (updated.display_name !== user.display_name || !nextToken) {
      const fresh = createPersistentSession(
        updated,
        String(req.headers['user-agent'] || '').slice(0, 200)
      );
      nextToken = fresh.rawToken;
      setSessionCookie(req, res, nextToken, COOKIE_MAX_AGE_MS);
    }
    res.json({ user: getFullSelfView(updated), token: nextToken });
  });

  router.delete('/users/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const uploads = db
      .prepare('SELECT file_name FROM uploads WHERE owner_id = ?')
      .all(user.id) as Array<{ file_name: string }>;

    for (const u of uploads) {
      const safePath = resolveSafeUploadPath(u.file_name);
      if (safePath && fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
    }

    revokeAllSessionsForDeletedUser(user.id);
    db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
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
      url: `/api/uploads/${uploadId}`,
    });
  });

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
    res.json({ user: getFullSelfView(updated) });
  });

  router.get('/uploads/:id', (req, res) => {
    const id = req.params.id;
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      res.status(404).end();
      return;
    }
    const row = db
      .prepare('SELECT mime_type, file_name FROM uploads WHERE id = ?')
      .get(id) as { mime_type: string; file_name: string } | undefined;
    if (!row) {
      res.status(404).end();
      return;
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

    const rangeHeader = req.headers.range;
    if (typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=') && total > 0) {
      const parts = rangeHeader.replace(/^bytes=/, '').split('-');
      const start = Math.max(0, parseInt(parts[0] || '0', 10) || 0);
      const end = parts[1] ? Math.min(total - 1, parseInt(parts[1], 10)) : total - 1;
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
      const pattern = `%${q}%`;
      rows = db
        .prepare(
          `SELECT * FROM users
           WHERE id != ? AND (
             display_name LIKE ? COLLATE NOCASE
             OR phone_e164 LIKE ?
             OR qr_token = ?
             OR id IN (SELECT contact_user_id FROM synced_contacts WHERE owner_id = ? AND saved_name LIKE ? COLLATE NOCASE)
             OR phone_e164 IN (SELECT phone_e164 FROM saved_phonebook_contacts WHERE owner_id = ? AND saved_name LIKE ? COLLATE NOCASE)
           )
           ORDER BY last_seen_at DESC
           LIMIT 25`
        )
        .all(user.id, pattern, pattern, q, user.id, pattern, user.id, pattern) as unknown as UserRow[];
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
        return {
          ...applySavedNameView(user.id, r, true, nameMaps),
          online: r.show_online_status ? isUserOnline(r.id) : false,
          showOnlineStatus: Boolean(r.show_online_status),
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

    res.json({
      user: {
        ...applySavedNameView(user.id, target, friend),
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

  router.post('/contacts/match', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!checkRateLimit(`contacts-match:${user.id}`, 30, 10 * 60_000)) {
      res.status(429).json({ error: 'Contact sync rate limit exceeded.' });
      return;
    }

    const rawContacts = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    const rawNumbers = Array.isArray(req.body?.numbers) ? req.body.numbers : [];
    const phoneToSavedName = new Map<string, string>();

    const ingestContact = (rawNum: unknown, rawName: unknown) => {
      if (typeof rawNum !== 'string') return;
      const savedName = typeof rawName === 'string' ? rawName.trim().slice(0, 60) : '';
      const candidates = normalizeContactCandidates(rawNum, user.country_code || '+1');
      for (const e164 of candidates) {
        if (e164 === user.phone_e164) continue;
        const prev = phoneToSavedName.get(e164);
        if (prev === undefined || (!prev && savedName)) {
          phoneToSavedName.set(e164, savedName);
        }
      }
    };

    for (const item of rawContacts.slice(0, 1500)) {
      if (item && typeof item === 'object') {
        const rec = item as { number?: unknown; phone?: unknown; name?: unknown };
        ingestContact(rec.number ?? rec.phone, rec.name);
      }
    }
    for (const item of rawNumbers.slice(0, 1500)) {
      ingestContact(item, '');
    }

    const now = Date.now();
    const savePhonebookStmt = db.prepare(
      `INSERT INTO saved_phonebook_contacts (owner_id, phone_e164, saved_name, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, phone_e164) DO UPDATE SET
         saved_name = CASE WHEN excluded.saved_name != '' THEN excluded.saved_name ELSE saved_phonebook_contacts.saved_name END,
         updated_at = excluded.updated_at`
    );

    const matched: Array<Record<string, unknown>> = [];
    const seenIds = new Set<string>();
    const stmt = db.prepare(
      `SELECT * FROM users WHERE phone_e164 = ? AND discoverable_by_phone = 1 LIMIT 1`
    );
    const saveSyncedStmt = db.prepare(
      `INSERT INTO synced_contacts (owner_id, contact_user_id, saved_name, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(owner_id, contact_user_id) DO UPDATE SET
         saved_name = CASE WHEN excluded.saved_name != '' THEN excluded.saved_name ELSE synced_contacts.saved_name END`
    );

    for (const [phone, savedName] of phoneToSavedName.entries()) {
      savePhonebookStmt.run(user.id, phone, savedName, now);
      const target = stmt.get(phone) as UserRow | undefined;
      if (target && target.id !== user.id && !seenIds.has(target.id) && !isBlockedBetween(user.id, target.id)) {
        seenIds.add(target.id);
        saveSyncedStmt.run(user.id, target.id, savedName, now);
        const basePub = getPublicUserView(target, true);
        const finalName = savedName || basePub.displayName;
        matched.push({
          ...basePub,
          displayName: finalName,
          ...(savedName ? { savedName, profileName: basePub.displayName } : {}),
          lastSeenAt: target.show_online_status ? target.last_seen_at : 0,
          online: target.show_online_status ? isUserOnline(target.id) : false,
          showOnlineStatus: Boolean(target.show_online_status),
          isFriend: true,
          requestStatus: 'accepted',
        });
      }
    }

    if (matched.length > 0) {
      sendToUser(user.id, { type: 'friends:refresh' });
      sendToUser(user.id, { type: 'stories:refresh' });
    }

    res.json({
      matches: matched,
      storedPhonebookCount: phoneToSavedName.size,
    });
  });

  router.get('/friends', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const now = Date.now();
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
      .map((r) => ({
        ...applySavedNameView(user.id, r, true, nameMaps),
        lastSeenAt: r.show_online_status ? r.last_seen_at : 0,
        online: r.show_online_status ? isUserOnline(r.id) : false,
        showOnlineStatus: Boolean(r.show_online_status),
      }));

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
    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, related_user_id, created_at)
       VALUES (?, ?, 'friend_request', 'New Friend Request', ?, ?, ?)`
    ).run(crypto.randomUUID(), toUserId, `${senderName} wants to connect with you.`, user.id, now);

    sendToUser(toUserId, {
      type: 'friend_request:new',
      requestId,
      fromUser: getPublicUserView(user, false),
    });
    sendToUser(toUserId, { type: 'notifications:refresh' });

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
    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, related_user_id, created_at)
       VALUES (?, ?, 'friend_accepted', 'Friend Request Accepted', ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      fr.from_user_id,
      `${accepterName} accepted your friend request. You can now call and message.`,
      user.id,
      now
    );

    sendToUser(fr.from_user_id, {
      type: 'friend_request:accepted',
      friend: getPublicUserView(user, true),
    });
    sendToUser(fr.from_user_id, { type: 'friends:refresh' });
    sendToUser(fr.from_user_id, { type: 'notifications:refresh' });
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

    res.json({
      blocked: rows.map((r) => ({
        ...getPublicUserView(r, false),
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
    const peerId = typeof req.body?.peerId === 'string' ? req.body.peerId : '';
    if (peerId) {
      db.prepare(
        `UPDATE call_records SET callee_seen = 1
         WHERE callee_id = ? AND caller_id = ? AND callee_seen = 0`
      ).run(user.id, peerId);
    } else {
      db.prepare(
        `UPDATE call_records SET callee_seen = 1
         WHERE callee_id = ? AND callee_seen = 0`
      ).run(user.id);
    }
    res.json({ ok: true });
  });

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
        `SELECT id, sender_id, receiver_id, body, image_id, status, created_at
         FROM messages
         WHERE (sender_id = ? OR receiver_id = ?) AND group_id IS NULL
         ORDER BY created_at DESC
         LIMIT 300`
      )
      .all(user.id, user.id) as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      body: string;
      image_id: string | null;
      status: string;
      created_at: number;
    }>;

    for (const m of msgRows) {
      const peerId = m.sender_id === user.id ? m.receiver_id : m.sender_id;
      if (peerId === user.id) continue;
      const existing = peerActivity.get(peerId) || {
        lastActivityAt: 0,
        unreadCount: 0,
        missedCount: 0,
      };
      if (!existing.lastMessage) {
        existing.lastMessage = {
          id: m.id,
          senderId: m.sender_id,
          body: m.body,
          hasImage: Boolean(m.image_id),
          createdAt: m.created_at,
        };
      }
      if (m.receiver_id === user.id && m.status !== 'read') {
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

    for (const [peerId, info] of peerActivity.entries()) {
      if (isBlockedBetween(user.id, peerId)) continue;
      const peerRow = userStmt.get(peerId) as UserRow | undefined;
      if (!peerRow) continue;
      items.push({
        peer: {
          ...applySavedNameView(user.id, peerRow, true, feedNameMaps),
          lastSeenAt: peerRow.show_online_status ? peerRow.last_seen_at : 0,
          online: peerRow.show_online_status ? isUserOnline(peerRow.id) : false,
          showOnlineStatus: Boolean(peerRow.show_online_status),
        },
        lastActivityAt: info.lastActivityAt,
        lastCall: info.lastCall || null,
        lastMessage: info.lastMessage || null,
        unreadCount: info.unreadCount,
        missedCount: info.missedCount,
      });
    }

    items.sort((a, b) => Number(b.lastActivityAt) - Number(a.lastActivityAt));
    res.json({ items });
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
        `SELECT m.id, m.sender_id, m.receiver_id, m.body, m.image_id, m.status, m.created_at,
                su.phone_e164 AS sender_phone, ru.phone_e164 AS receiver_phone
         FROM messages m
         INNER JOIN users su ON su.id = m.sender_id
         INNER JOIN users ru ON ru.id = m.receiver_id
         WHERE (m.sender_id = ? OR m.receiver_id = ?) AND m.group_id IS NULL
         ORDER BY m.created_at DESC
         LIMIT 600`
      )
      .all(user.id, user.id) as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      body: string;
      image_id: string | null;
      status: string;
      created_at: number;
      sender_phone: string;
      receiver_phone: string;
    }>;

    const threads: Record<string, { peerId: string; peerPhone: string; messages: Array<Record<string, unknown>> }> = {};
    for (let i = msgRows.length - 1; i >= 0; i--) {
      const m = msgRows[i];
      const senderIsSelf = m.sender_id === user.id;
      const peerId = senderIsSelf ? m.receiver_id : m.sender_id;
      const peerPhone = senderIsSelf ? m.receiver_phone : m.sender_phone;
      if (!peerId || !peerPhone || isBlockedBetween(user.id, peerId)) continue;
      if (!threads[peerPhone]) {
        threads[peerPhone] = { peerId, peerPhone, messages: [] };
      }
      threads[peerPhone].messages.push({
        id: m.id,
        senderId: m.sender_id,
        receiverId: m.receiver_id,
        body: m.body,
        imageUrl: m.image_id ? `/api/uploads/${m.image_id}` : null,
        status: m.status,
        createdAt: m.created_at,
      });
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
    const rawPeers = Array.isArray(req.body?.peers) ? req.body.peers.slice(0, 200) : [];
    const rawCalls = Array.isArray(req.body?.calls) ? req.body.calls.slice(0, 200) : [];
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages.slice(0, 500) : [];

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
      `INSERT OR IGNORE INTO messages (id, sender_id, receiver_id, body, image_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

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
        const match = m.imageUrl.match(/\/api\/uploads\/([0-9a-f-]{36})$/i);
        if (match && findUpload.get(match[1])) {
          imageId = match[1];
        }
      }
      if (!body && !imageId) {
        body = '[Photo]';
      }
      const msgStatus = m.status === 'read' || m.status === 'delivered' ? m.status : 'sent';
      const msgId =
        typeof m.id === 'string' && m.id.length >= 8 && m.id.length <= 64
          ? m.id
          : crypto.randomUUID();

      if (findExistingMsg.get(msgId, senderId, receiverId, createdAt, body)) continue;
      insertMsg.run(msgId, senderId, receiverId, body, imageId, msgStatus, createdAt);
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

    db.prepare(
      `UPDATE messages SET status = 'read'
       WHERE sender_id = ? AND receiver_id = ? AND group_id IS NULL AND status != 'read'`
    ).run(friendId, user.id);

    const rows = db
      .prepare(
        `SELECT * FROM messages
         WHERE group_id IS NULL
           AND ((sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?))
         ORDER BY created_at ASC
         LIMIT 200`
      )
      .all(user.id, friendId, friendId, user.id) as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      body: string;
      image_id: string | null;
      status: string;
      created_at: number;
    }>;

    res.json({
      messages: rows.map((m) => ({
        id: m.id,
        senderId: m.sender_id,
        receiverId: m.receiver_id,
        groupId: null,
        body: m.body,
        imageUrl: m.image_id ? `/api/uploads/${m.image_id}` : null,
        status: m.status,
        createdAt: m.created_at,
      })),
    });
  });

  router.post('/messages/:friendId', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const friendId = req.params.friendId;
    const targetExists = db.prepare('SELECT 1 FROM users WHERE id = ?').get(friendId);
    if (!targetExists || isBlockedBetween(user.id, friendId)) {
      res.status(403).json({ error: 'Unable to send message to this user.' });
      return;
    }

    const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
    const imageId =
      typeof req.body?.imageId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.imageId)
        ? req.body.imageId
        : null;

    if (!body && !imageId) {
      res.status(400).json({ error: 'Message text or image is required.' });
      return;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    const delivered = isUserOnline(friendId) ? 'delivered' : 'sent';

    db.prepare(
      `INSERT INTO messages (id, sender_id, receiver_id, group_id, body, image_id, status, created_at)
       VALUES (?, ?, ?, NULL, ?, ?, ?, ?)`
    ).run(id, user.id, friendId, body, imageId, delivered, now);

    const message = {
      id,
      senderId: user.id,
      receiverId: friendId,
      groupId: null,
      body,
      imageUrl: imageId ? `/api/uploads/${imageId}` : null,
      status: delivered,
      createdAt: now,
    };

    sendToUser(friendId, {
      type: 'chat:message',
      message,
      senderName: user.display_name || user.phone_e164,
    });

    res.json({ message });
  });

  const buildChatGroupResponse = (
    groupRow: {
      id: string;
      name: string;
      creator_id: string;
      created_at: number;
      updated_at: number;
    },
    viewerId: string
  ) => {
    const memberRows = db
      .prepare(
        `SELECT u.*
         FROM chat_group_members gm
         INNER JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = ?
         ORDER BY CASE WHEN u.id = ? THEN 0 ELSE 1 END, gm.joined_at ASC`
      )
      .all(groupRow.id, groupRow.creator_id) as unknown as UserRow[];

    const members = memberRows
      .filter((m) => m.id === viewerId || !isBlockedBetween(viewerId, m.id))
      .map((m) => ({
        ...getPublicUserView(m, m.id === viewerId || areFriends(viewerId, m.id)),
        lastSeenAt: m.show_online_status ? m.last_seen_at : 0,
        online: m.show_online_status ? isUserOnline(m.id) : false,
        showOnlineStatus: Boolean(m.show_online_status),
      }));

    const lastMsgRow = db
      .prepare(
        `SELECT m.id, m.sender_id, m.body, m.image_id, m.created_at,
                u.display_name AS sender_name, u.phone_e164 AS sender_phone
         FROM messages m
         INNER JOIN users u ON u.id = m.sender_id
         WHERE m.group_id = ?
         ORDER BY m.created_at DESC
         LIMIT 1`
      )
      .get(groupRow.id) as
      | {
          id: string;
          sender_id: string;
          body: string;
          image_id: string | null;
          created_at: number;
          sender_name: string;
          sender_phone: string;
        }
      | undefined;

    const lastMessage =
      lastMsgRow && !isBlockedBetween(viewerId, lastMsgRow.sender_id)
        ? {
            id: lastMsgRow.id,
            senderId: lastMsgRow.sender_id,
            senderName: lastMsgRow.sender_name || lastMsgRow.sender_phone || 'Member',
            body: lastMsgRow.body,
            hasImage: Boolean(lastMsgRow.image_id),
            createdAt: lastMsgRow.created_at,
          }
        : null;

    return {
      id: groupRow.id,
      name: groupRow.name,
      creatorId: groupRow.creator_id,
      members,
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
      .all(user.id) as Array<{
      id: string;
      name: string;
      creator_id: string;
      created_at: number;
      updated_at: number;
    }>;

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
    const rawMembers = Array.isArray(req.body?.memberIds) ? req.body.memberIds : [];
    if (!name) {
      res.status(400).json({ error: 'Group name is required.' });
      return;
    }

    const memberIdSet = new Set<string>([user.id]);
    const checkUserStmt = db.prepare('SELECT id FROM users WHERE id = ?');
    for (const candidate of rawMembers) {
      if (typeof candidate !== 'string') continue;
      const cid = candidate.trim();
      if (!cid || cid === user.id || isBlockedBetween(user.id, cid)) continue;
      if (checkUserStmt.get(cid)) {
        memberIdSet.add(cid);
      }
      if (memberIdSet.size >= 50) break;
    }

    if (memberIdSet.size < 2) {
      res.status(400).json({ error: 'Select at least one participant to create a group.' });
      return;
    }

    const groupId = crypto.randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO chat_groups (id, name, creator_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(groupId, name, user.id, now, now);

    const insertMemberStmt = db.prepare(
      `INSERT OR IGNORE INTO chat_group_members (group_id, user_id, joined_at) VALUES (?, ?, ?)`
    );
    for (const memberId of memberIdSet) {
      insertMemberStmt.run(groupId, memberId, now);
    }

    for (const memberId of memberIdSet) {
      sendToUser(memberId, { type: 'groups:refresh', groupId });
    }

    const createdRow = db.prepare('SELECT * FROM chat_groups WHERE id = ?').get(groupId) as {
      id: string;
      name: string;
      creator_id: string;
      created_at: number;
      updated_at: number;
    };
    res.json({ group: buildChatGroupResponse(createdRow, user.id) });
  });

  router.get('/groups/:groupId/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const isMember = db
      .prepare('SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?')
      .get(groupId, user.id);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }

    const rows = db
      .prepare(
        `SELECT m.*, u.display_name AS sender_name, u.phone_e164 AS sender_phone, u.avatar_id AS sender_avatar
         FROM messages m
         INNER JOIN users u ON u.id = m.sender_id
         WHERE m.group_id = ?
         ORDER BY m.created_at ASC
         LIMIT 250`
      )
      .all(groupId) as Array<{
      id: string;
      sender_id: string;
      receiver_id: string;
      group_id: string;
      body: string;
      image_id: string | null;
      status: string;
      created_at: number;
      sender_name: string;
      sender_phone: string;
      sender_avatar: string | null;
    }>;

    res.json({
      messages: rows
        .filter((m) => m.sender_id === user.id || !isBlockedBetween(user.id, m.sender_id))
        .map((m) => ({
          id: m.id,
          senderId: m.sender_id,
          receiverId: m.receiver_id,
          groupId: m.group_id,
          senderName: m.sender_name || m.sender_phone || 'Member',
          senderAvatarUrl: m.sender_avatar ? `/api/uploads/${m.sender_avatar}` : null,
          body: m.body,
          imageUrl: m.image_id ? `/api/uploads/${m.image_id}` : null,
          status: m.status,
          createdAt: m.created_at,
        })),
    });
  });

  router.post('/groups/:groupId/messages', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const groupId = req.params.groupId;
    const isMember = db
      .prepare('SELECT 1 FROM chat_group_members WHERE group_id = ? AND user_id = ?')
      .get(groupId, user.id);
    if (!isMember) {
      res.status(403).json({ error: 'You are not a participant in this group.' });
      return;
    }

    const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 2000) : '';
    const imageId =
      typeof req.body?.imageId === 'string' && /^[0-9a-f-]{36}$/i.test(req.body.imageId)
        ? req.body.imageId
        : null;

    if (!body && !imageId) {
      res.status(400).json({ error: 'Message text or image is required.' });
      return;
    }

    const id = crypto.randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO messages (id, sender_id, receiver_id, group_id, body, image_id, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'sent', ?)`
    ).run(id, user.id, user.id, groupId, body, imageId, now);

    db.prepare('UPDATE chat_groups SET updated_at = ? WHERE id = ?').run(now, groupId);

    const senderName = user.display_name || user.phone_e164;
    const message = {
      id,
      senderId: user.id,
      receiverId: user.id,
      groupId,
      senderName,
      senderAvatarUrl: user.avatar_id ? `/api/uploads/${user.avatar_id}` : null,
      body,
      imageUrl: imageId ? `/api/uploads/${imageId}` : null,
      status: 'delivered',
      createdAt: now,
    };

    const members = db
      .prepare('SELECT user_id FROM chat_group_members WHERE group_id = ? AND user_id != ?')
      .all(groupId, user.id) as Array<{ user_id: string }>;

    for (const m of members) {
      if (!isBlockedBetween(user.id, m.user_id)) {
        sendToUser(m.user_id, {
          type: 'chat:message',
          message,
          senderName,
          groupId,
        });
      }
    }

    res.json({ message });
  });

  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const rows = db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
      .all(user.id) as Array<{
      id: string;
      type: string;
      title: string;
      body: string;
      related_user_id: string | null;
      is_read: number;
      created_at: number;
    }>;

    res.json({
      notifications: rows.map((n) => ({
        id: n.id,
        type: n.type,
        title: n.title,
        body: n.body,
        relatedUserId: n.related_user_id,
        isRead: Boolean(n.is_read),
        createdAt: n.created_at,
      })),
    });
  });

  router.post('/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(user.id);
    res.json({ ok: true });
  });

  router.post('/devices/token', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const platform =
      req.body?.platform === 'android' || req.body?.platform === 'ios' ? req.body.platform : 'web';
    const token = typeof req.body?.token === 'string' ? req.body.token.trim().slice(0, 512) : '';
    if (!token) {
      res.status(400).json({ error: 'Token is required.' });
      return;
    }

    db.prepare(
      `INSERT OR IGNORE INTO device_tokens (id, user_id, platform, token, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), user.id, platform, token, Date.now());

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

    registerBackgroundStream(user.id, res);
    res.write(`data: ${JSON.stringify({ type: 'sse:ready', userId: user.id })}\n\n`);

    const cutoff = Date.now() - 48_000;
    const ringing = db
      .prepare(
        `SELECT id, caller_id, call_type FROM call_records
         WHERE callee_id = ? AND status = 'ringing' AND started_at > ?
         ORDER BY started_at DESC LIMIT 1`
      )
      .get(user.id, cutoff) as { id: string; caller_id: string; call_type: 'audio' | 'video' } | undefined;

    if (ringing) {
      const caller = db.prepare('SELECT * FROM users WHERE id = ?').get(ringing.caller_id) as
        | UserRow
        | undefined;
      if (caller && !isBlockedBetween(user.id, caller.id)) {
        res.write(
          `data: ${JSON.stringify({
            type: 'call:incoming',
            callId: ringing.id,
            callType: ringing.call_type,
            caller: getPublicUserView(caller, true),
          })}\n\n`
        );
        notifyCallerRinging(ringing.id, ringing.caller_id);
      }
    }

    const heartbeat = setInterval(() => {
      if (res.destroyed || res.writableEnded) {
        clearInterval(heartbeat);
        unregisterBackgroundStream(user.id, res);
        return;
      }
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(heartbeat);
        unregisterBackgroundStream(user.id, res);
      }
    }, 8_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregisterBackgroundStream(user.id, res);
    });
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
    res.json({
      incoming: {
        callId: ringing.id,
        callType: ringing.call_type,
        startedAt: ringing.started_at,
        caller: getPublicUserView(caller, true),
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
          grp = {
            author: {
              ...applySavedNameView(user.id, r, isDirect, authorNameMaps),
              lastSeenAt: r.show_online_status ? r.last_seen_at : 0,
              online: r.show_online_status ? isUserOnline(r.author_id) : false,
              showOnlineStatus: Boolean(r.show_online_status),
            },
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

    const insertStoryNotifStmt = db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, related_user_id, created_at)
       VALUES (?, ?, 'story_new', 'New Story', ?, ?, ?)`
    );
    const defaultAuthorName = user.display_name || user.phone_e164;

    for (const targetId of directIds) {
      const friendNameMap = getSavedContactNamesByOwner(targetId);
      const visibleName =
        friendNameMap.byUserId.get(user.id) ||
        friendNameMap.byPhone.get(user.phone_e164) ||
        defaultAuthorName;
      insertStoryNotifStmt.run(
        crypto.randomUUID(),
        targetId,
        `${visibleName} posted a new story.`,
        user.id,
        now
      );
      sendToUser(targetId, { type: 'stories:refresh' });
      sendToUser(targetId, { type: 'notifications:refresh' });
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

  return router;
}
