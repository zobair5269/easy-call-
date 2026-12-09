import crypto from 'node:crypto';
import path from 'node:path';
import type { Request } from 'express';
import { db, UPLOAD_DIR } from './db.ts';

function deriveRenderFallbackSecret(): string | null {
  const serviceId = process.env.RENDER_SERVICE_ID?.trim();
  if (!serviceId) return null;
  return crypto
    .createHmac('sha256', 'easycall-render-persistent-session-key-v1')
    .update(serviceId)
    .digest('hex');
}

function resolveServerSecrets(): { primary: string; accepted: string[] } {
  const envSecret = process.env.SESSION_SECRET?.trim();
  const prevEnvSecrets = (process.env.SESSION_PREV_SECRETS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const renderSecret = deriveRenderFallbackSecret();
  let dbSecret: string | null = null;

  try {
    const row = db
      .prepare(`SELECT value FROM app_settings WHERE key = 'server_secret'`)
      .get() as { value: string } | undefined;
    if (row?.value) {
      dbSecret = row.value;
    } else if (!envSecret && !renderSecret) {
      const generated = crypto.randomBytes(32).toString('hex');
      db.prepare(
        `INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES ('server_secret', ?, ?)`
      ).run(generated, Date.now());
      const saved = db
        .prepare(`SELECT value FROM app_settings WHERE key = 'server_secret'`)
        .get() as { value: string } | undefined;
      dbSecret = saved?.value || generated;
    }
  } catch {
    if (!envSecret && !renderSecret) {
      dbSecret = crypto.randomBytes(32).toString('hex');
    }
  }

  const primary = envSecret || renderSecret || dbSecret || crypto.randomBytes(32).toString('hex');
  const acceptedSet = new Set<string>([primary]);
  for (const prev of prevEnvSecrets) {
    acceptedSet.add(prev);
  }
  if (renderSecret) acceptedSet.add(renderSecret);
  if (dbSecret) acceptedSet.add(dbSecret);

  return { primary, accepted: Array.from(acceptedSet) };
}

const { primary: SERVER_SECRET, accepted: ACCEPTED_SECRETS } = resolveServerSecrets();

export function hashWithServerSecret(value: string): string {
  return crypto.createHmac('sha256', SERVER_SECRET).update(value).digest('hex');
}

export function hashTokenForLookupCandidates(value: string): string[] {
  const hashes = [hashWithServerSecret(value)];
  if (ACCEPTED_SECRETS.length > 1) {
    for (const secret of ACCEPTED_SECRETS) {
      if (secret === SERVER_SECRET) continue;
      const h = crypto.createHmac('sha256', secret).update(value).digest('hex');
      if (!hashes.includes(h)) {
        hashes.push(h);
      }
    }
  }
  return hashes;
}

export function hashOtp(phoneE164: string, code: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(`${phoneE164}:${code}`, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyOtpHash(phoneE164: string, code: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(`${phoneE164}:${code}`, salt, 32);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(pin, salt, 32);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export const SESSION_TTL_MS = 10 * 365 * 24 * 60 * 60 * 1000;
export const COOKIE_MAX_AGE_MS = 400 * 24 * 60 * 60 * 1000;

export interface SignedSessionPayload {
  uid: string;
  ph: string;
  ci: string;
  cc: string;
  dn: string;
  lg: string;
  qt: string;
  iat: number;
  exp: number;
  jti: string;
  sid?: string;
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function createSignedSessionToken(
  user: {
    id: string;
    phone_e164: string;
    country_iso: string;
    country_code: string;
    display_name: string;
    language: string;
    qr_token: string;
  },
  ttlMs = SESSION_TTL_MS,
  sessionId?: string
): string {
  const now = Date.now();
  const payload: SignedSessionPayload = {
    uid: user.id,
    ph: user.phone_e164,
    ci: (user.country_iso || 'US').slice(0, 4),
    cc: (user.country_code || '+1').slice(0, 8),
    dn: (user.display_name || '').slice(0, 60),
    lg: (user.language || 'en').slice(0, 8),
    qt: user.qr_token,
    iat: now,
    exp: now + ttlMs,
    jti: crypto.randomBytes(16).toString('base64url'),
    ...(sessionId ? { sid: sessionId } : {}),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `ec1.${payloadB64}`;
  const sigB64 = crypto
    .createHmac('sha256', SERVER_SECRET)
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export interface VerifiedSignedSessionResult {
  payload: SignedSessionPayload;
  usedFallbackSecret: boolean;
}

export function verifySignedSessionTokenWithMeta(rawToken: string): VerifiedSignedSessionResult | null {
  if (!rawToken || !rawToken.startsWith('ec1.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const signingInput = `ec1.${payloadB64}`;
    const actualSig = Buffer.from(sigB64, 'base64url');
    let matchedIndex = -1;
    for (let i = 0; i < ACCEPTED_SECRETS.length; i++) {
      const expectedSig = crypto
        .createHmac('sha256', ACCEPTED_SECRETS[i])
        .update(signingInput)
        .digest();
      if (actualSig.length === expectedSig.length && crypto.timingSafeEqual(actualSig, expectedSig)) {
        matchedIndex = i;
        break;
      }
    }
    if (matchedIndex === -1) {
      return null;
    }

    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as Partial<SignedSessionPayload>;
    if (
      typeof parsed.uid !== 'string' ||
      !parsed.uid ||
      typeof parsed.ph !== 'string' ||
      typeof parsed.qt !== 'string' ||
      !parsed.qt ||
      typeof parsed.jti !== 'string' ||
      !parsed.jti ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    const normalizedPhone = normalizePhoneE164(parsed.ph);
    if (!normalizedPhone) return null;

    return {
      payload: {
        uid: parsed.uid,
        ph: normalizedPhone,
        ci: typeof parsed.ci === 'string' ? parsed.ci.slice(0, 4) : 'US',
        cc: typeof parsed.cc === 'string' ? parsed.cc.slice(0, 8) : '+1',
        dn: typeof parsed.dn === 'string' ? parsed.dn.slice(0, 60) : '',
        lg: typeof parsed.lg === 'string' ? parsed.lg.slice(0, 8) : 'en',
        qt: parsed.qt,
        iat: typeof parsed.iat === 'number' ? parsed.iat : Date.now(),
        exp: parsed.exp,
        jti: parsed.jti,
        ...(typeof parsed.sid === 'string' && parsed.sid ? { sid: parsed.sid } : {}),
      },
      usedFallbackSecret: matchedIndex > 0,
    };
  } catch {
    return null;
  }
}

export function verifySignedSessionToken(rawToken: string): SignedSessionPayload | null {
  return verifySignedSessionTokenWithMeta(rawToken)?.payload || null;
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function normalizePhoneE164(raw: string): string | null {
  let cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (cleaned.startsWith('+8800') && cleaned.length >= 14) {
    cleaned = '+880' + cleaned.slice(5);
  }
  if (!/^\+[1-9]\d{5,14}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function normalizeContactCandidates(raw: string, defaultCountryCode = '+1'): string[] {
  const candidates = new Set<string>();
  const cleaned = raw.trim().replace(/[\s\-().]/g, '');
  if (!cleaned) return [];

  if (cleaned.startsWith('+')) {
    const direct = normalizePhoneE164(cleaned);
    if (direct) candidates.add(direct);
  } else if (cleaned.startsWith('00')) {
    const intl = normalizePhoneE164('+' + cleaned.slice(2));
    if (intl) candidates.add(intl);
  } else if (/^\d{5,15}$/.test(cleaned)) {
    const cc = defaultCountryCode.startsWith('+') ? defaultCountryCode : `+${defaultCountryCode}`;
    const ccDigits = cc.slice(1);
    const noLeadingZero = cleaned.replace(/^0+/, '');
    if (cleaned.startsWith('0')) {
      const localWithCc = normalizePhoneE164(`${cc}${noLeadingZero}`);
      if (localWithCc) candidates.add(localWithCc);
    } else {
      const localWithCc = normalizePhoneE164(`${cc}${cleaned}`);
      if (localWithCc) candidates.add(localWithCc);
      if (cleaned.startsWith(ccDigits) && cleaned.length > ccDigits.length + 4) {
        const directIntl = normalizePhoneE164(`+${cleaned}`);
        if (directIntl) candidates.add(directIntl);
      } else {
        const plusDirect = normalizePhoneE164(`+${cleaned}`);
        if (plusDirect) candidates.add(plusDirect);
      }
    }
  }
  return Array.from(candidates);
}

export function detectImageMimeFromMagicBytes(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function detectVideoMimeFromMagicBytes(buf: Buffer): { mime: string; ext: string } | null {
  if (buf.length < 12) return null;
  // ISO BMFF (MP4 / MOV / 3GP): ....ftyp
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'qt  ') {
      return { mime: 'video/quicktime', ext: 'mov' };
    }
    return { mime: 'video/mp4', ext: 'mp4' };
  }
  // WebM / Matroska EBML header: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mime: 'video/webm', ext: 'webm' };
  }
  return null;
}

export function detectAudioMimeFromMagicBytes(
  buf: Buffer,
  hintMime = ''
): { mime: string; ext: string } | null {
  if (buf.length < 4) return null;
  // WebM / Matroska EBML: 1A 45 DF A3
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mime: 'audio/webm', ext: 'webm' };
  }
  // OGG / Opus: OggS
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS') {
    return { mime: 'audio/ogg', ext: 'ogg' };
  }
  // WAV: RIFF....WAVE
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WAVE'
  ) {
    return { mime: 'audio/wav', ext: 'wav' };
  }
  // MP4 / M4A: ....ftyp
  if (buf.length >= 12 && buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { mime: 'audio/mp4', ext: 'm4a' };
  }
  // MP3: ID3 tag or MPEG audio frame sync
  if (
    buf.subarray(0, 3).toString('ascii') === 'ID3' ||
    (buf[0] === 0xff && (buf[1] & 0xe6) === 0xe2)
  ) {
    return { mime: 'audio/mpeg', ext: 'mp3' };
  }
  // AAC ADTS
  if (buf[0] === 0xff && (buf[1] & 0xf6) === 0xf0) {
    return { mime: hintMime.includes('aac') ? 'audio/aac' : 'audio/aac', ext: 'aac' };
  }
  // AMR / AMR-WB (Android mobile fallback)
  if (
    (buf.length >= 6 && buf.subarray(0, 6).toString('ascii') === '#!AMR\n') ||
    (buf.length >= 9 && buf.subarray(0, 9).toString('ascii') === '#!AMR-WB\n')
  ) {
    return { mime: 'audio/amr', ext: 'amr' };
  }
  return null;
}

const SAFE_DOCUMENT_RULES: Record<
  string,
  { mime: string; check: (buf: Buffer) => boolean }
> = {
  pdf: {
    mime: 'application/pdf',
    check: (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-',
  },
  zip: {
    mime: 'application/zip',
    check: (buf) =>
      buf.length >= 4 &&
      buf[0] === 0x50 &&
      buf[1] === 0x4b &&
      ((buf[2] === 0x03 && buf[3] === 0x04) || (buf[2] === 0x05 && buf[3] === 0x06)),
  },
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    check: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04,
  },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    check: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04,
  },
  pptx: {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    check: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04,
  },
  doc: {
    mime: 'application/msword',
    check: (buf) =>
      buf.length >= 8 &&
      buf[0] === 0xd0 &&
      buf[1] === 0xcf &&
      buf[2] === 0x11 &&
      buf[3] === 0xe0,
  },
  xls: {
    mime: 'application/vnd.ms-excel',
    check: (buf) =>
      buf.length >= 8 &&
      buf[0] === 0xd0 &&
      buf[1] === 0xcf &&
      buf[2] === 0x11 &&
      buf[3] === 0xe0,
  },
  ppt: {
    mime: 'application/vnd.ms-powerpoint',
    check: (buf) =>
      buf.length >= 8 &&
      buf[0] === 0xd0 &&
      buf[1] === 0xcf &&
      buf[2] === 0x11 &&
      buf[3] === 0xe0,
  },
  rtf: {
    mime: 'application/rtf',
    check: (buf) => buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '{\\rtf',
  },
  txt: {
    mime: 'text/plain',
    check: (buf) => !buf.subarray(0, Math.min(buf.length, 2048)).includes(0x00),
  },
  csv: {
    mime: 'text/csv',
    check: (buf) => !buf.subarray(0, Math.min(buf.length, 2048)).includes(0x00),
  },
  md: {
    mime: 'text/markdown',
    check: (buf) => !buf.subarray(0, Math.min(buf.length, 2048)).includes(0x00),
  },
  json: {
    mime: 'application/json',
    check: (buf) => !buf.subarray(0, Math.min(buf.length, 2048)).includes(0x00),
  },
};

export function sanitizeUploadFileName(rawName: string): string {
  const base = path.basename(rawName || 'file').replace(/[\x00-\x1f\x7f<>:"/\\|?*]+/g, '_').trim();
  if (!base) return 'attachment';
  return base.slice(0, 120);
}

export function validateSafeChatDocument(
  buf: Buffer,
  originalName: string
): { mime: string; ext: string; safeName: string } | null {
  if (buf.length === 0) return null;
  const safeName = sanitizeUploadFileName(originalName);
  const extMatch = safeName.toLowerCase().match(/\.([a-z0-9]{1,8})$/);
  const ext = extMatch ? extMatch[1] : '';
  const rule = ext ? SAFE_DOCUMENT_RULES[ext] : undefined;
  if (!rule) return null;
  if (!rule.check(buf)) return null;
  return { mime: rule.mime, ext, safeName };
}

export function createSignedMediaToken(
  uploadId: string,
  viewerId: string,
  ttlMs = 7 * 24 * 60 * 60 * 1000
): string {
  const payload = {
    u: uploadId,
    v: viewerId,
    exp: Date.now() + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signingInput = `ecm1.${payloadB64}`;
  const sigB64 = crypto
    .createHmac('sha256', SERVER_SECRET)
    .update(signingInput)
    .digest('base64url');
  return `${signingInput}.${sigB64}`;
}

export function verifySignedMediaToken(
  rawToken: string,
  expectedUploadId: string
): string | null {
  if (!rawToken || !rawToken.startsWith('ecm1.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 3) return null;
  const [, payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;
  try {
    const signingInput = `ecm1.${payloadB64}`;
    const actualSig = Buffer.from(sigB64, 'base64url');
    let matched = false;
    for (const secret of ACCEPTED_SECRETS) {
      const expectedSig = crypto
        .createHmac('sha256', secret)
        .update(signingInput)
        .digest();
      if (actualSig.length === expectedSig.length && crypto.timingSafeEqual(actualSig, expectedSig)) {
        matched = true;
        break;
      }
    }
    if (!matched) return null;
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      u?: unknown;
      v?: unknown;
      exp?: unknown;
    };
    if (
      typeof parsed.u !== 'string' ||
      parsed.u !== expectedUploadId ||
      typeof parsed.v !== 'string' ||
      !parsed.v ||
      typeof parsed.exp !== 'number' ||
      parsed.exp <= Date.now()
    ) {
      return null;
    }
    return parsed.v;
  } catch {
    return null;
  }
}

export function resolveSafeUploadPath(fileName: string): string | null {
  const safeBase = path.basename(fileName);
  const resolved = path.resolve(UPLOAD_DIR, safeBase);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (existing.count >= maxRequests) {
    return false;
  }
  existing.count += 1;
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets.entries()) {
    if (v.resetAt <= now) rateBuckets.delete(k);
  }
}, 60_000).unref();

export function getClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length > 0) {
    return xff.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

export function verifySameOriginIfCookie(req: Request, usedCookieAuth: boolean): boolean {
  if (!usedCookieAuth) return true;
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host) as string | undefined;
  if (!origin || !host) {
    return req.headers['x-requested-with'] === 'EasyCallClient';
  }
  if (origin === 'https://easycall.app' && req.headers['x-requested-with'] === 'EasyCallClient') {
    return true;
  }
  try {
    const parsedOrigin = new URL(origin);
    return parsedOrigin.host === host;
  } catch {
    return false;
  }
}
