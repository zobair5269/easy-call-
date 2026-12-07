import crypto from 'node:crypto';
import { db, type UserRow } from './db.ts';
import type { ParsedDeviceMetadata } from './deviceSecurity.ts';
import {
  SESSION_TTL_MS,
  createSignedSessionToken,
  hashWithServerSecret,
  verifySignedSessionTokenWithMeta,
} from './security.ts';

const TOKEN_REFRESH_INTERVAL_MS = 12 * 60 * 60 * 1000;
const SLIDING_RENEW_THRESHOLD_MS = SESSION_TTL_MS - TOKEN_REFRESH_INTERVAL_MS;
const LAST_ACTIVE_THROTTLE_MS = 20 * 1000;

export interface SessionRow {
  token_hash: string;
  id: string | null;
  user_id: string;
  expires_at: number;
  created_at: number;
  last_active_at: number;
  revoked_at: number | null;
  user_agent: string;
  device_name: string;
  device_model: string;
  os_name: string;
  client_type: string;
  location_label: string;
  device_fingerprint: string;
  is_new_device: number;
}

export interface DeviceSessionDto {
  id: string;
  deviceName: string;
  deviceModel: string;
  osName: string;
  clientType: 'android_app' | 'mobile_web' | 'web';
  locationLabel: string;
  createdAt: number;
  lastActiveAt: number;
  revokedAt: number | null;
  status: 'active' | 'revoked' | 'expired';
  isCurrent: boolean;
  isNewDevice: boolean;
}

function normalizeDeviceMeta(
  metaOrUa: ParsedDeviceMetadata | string = ''
): ParsedDeviceMetadata {
  if (typeof metaOrUa !== 'string' && metaOrUa) {
    return metaOrUa;
  }
  const ua = typeof metaOrUa === 'string' ? metaOrUa.slice(0, 200) : '';
  return {
    userAgent: ua,
    deviceName: ua ? 'Easy Call Client' : 'Easy Call Client',
    deviceModel: '',
    osName: 'Unknown OS',
    clientType: /Android|iPhone|iPad/i.test(ua) ? 'mobile_web' : 'web',
    locationLabel: '',
    countryIso: '',
  };
}

export function isSessionIdRevoked(sessionId: string | null | undefined): boolean {
  if (!sessionId) return false;
  const revoked = db
    .prepare('SELECT 1 FROM revoked_sessions WHERE session_id = ?')
    .get(sessionId);
  if (revoked) return true;
  const row = db
    .prepare('SELECT revoked_at, expires_at FROM sessions WHERE id = ?')
    .get(sessionId) as { revoked_at: number | null; expires_at: number } | undefined;
  if (row && (row.revoked_at !== null || row.expires_at <= Date.now())) {
    return true;
  }
  return false;
}

export function hasDeviceFingerprintForUser(
  userId: string,
  deviceFingerprint: string
): boolean {
  if (!deviceFingerprint) return false;
  const existing = db
    .prepare(
      `SELECT 1 FROM sessions
       WHERE user_id = ? AND device_fingerprint = ?
       LIMIT 1`
    )
    .get(userId, deviceFingerprint);
  return Boolean(existing);
}

export function createPersistentSession(
  user: UserRow,
  deviceMetaOrUa: ParsedDeviceMetadata | string = '',
  opts?: {
    deviceFingerprint?: string;
    isNewDevice?: boolean;
  }
): { rawToken: string; sessionId: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const sessionId = crypto.randomUUID();
  const rawToken = createSignedSessionToken(user, SESSION_TTL_MS, sessionId);
  const tokenHash = hashWithServerSecret(rawToken);
  const meta = normalizeDeviceMeta(deviceMetaOrUa);

  db.prepare(
    `INSERT INTO sessions (
       token_hash, id, user_id, expires_at, created_at, last_active_at, revoked_at,
       user_agent, device_name, device_model, os_name, client_type, location_label,
       device_fingerprint, is_new_device
     ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    tokenHash,
    sessionId,
    user.id,
    expiresAt,
    now,
    now,
    meta.userAgent.slice(0, 200),
    meta.deviceName.slice(0, 90),
    meta.deviceModel.slice(0, 60),
    meta.osName.slice(0, 50),
    meta.clientType,
    meta.locationLabel.slice(0, 90),
    (opts?.deviceFingerprint || '').slice(0, 128),
    opts?.isNewDevice ? 1 : 0
  );

  return { rawToken, sessionId, expiresAt };
}

export function rotateSessionTokenForId(
  user: UserRow,
  sessionId: string | null | undefined
): string | null {
  if (!sessionId) return null;
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const rawToken = createSignedSessionToken(user, SESSION_TTL_MS, sessionId);
  const tokenHash = hashWithServerSecret(rawToken);
  const res = db
    .prepare(
      `UPDATE sessions
       SET token_hash = ?, expires_at = ?, last_active_at = ?
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`
    )
    .run(tokenHash, expiresAt, now, sessionId, user.id);
  if (!res || Number(res.changes || 0) === 0) {
    return null;
  }
  return rawToken;
}

export function resolveOrRestoreSessionUser(
  rawToken: string | null | undefined,
  deviceMetaOrUa: ParsedDeviceMetadata | string = ''
):
  | {
      user: UserRow;
      sessionId: string;
      tokenHash: string;
      expiresAt: number;
      refreshedToken?: string;
      accountDeleted?: false;
    }
  | { accountDeleted: true }
  | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (!trimmed) return null;

  const now = Date.now();
  const tokenHash = hashWithServerSecret(trimmed);

  const verified = verifySignedSessionTokenWithMeta(trimmed);
  const payload = verified?.payload || null;
  const usedFallbackSecret = Boolean(verified?.usedFallbackSecret);

  if (payload) {
    const deleted = db
      .prepare('SELECT 1 FROM deleted_users WHERE user_id = ?')
      .get(payload.uid);
    if (deleted) return { accountDeleted: true };
  }

  const revoked = db
    .prepare('SELECT 1 FROM revoked_tokens WHERE token_hash = ?')
    .get(tokenHash);
  if (revoked) return null;

  if (payload?.sid) {
    const revokedSid = db
      .prepare('SELECT 1 FROM revoked_sessions WHERE session_id = ?')
      .get(payload.sid);
    if (revokedSid) return null;
  }

  const meta = normalizeDeviceMeta(deviceMetaOrUa);

  const maybeIssueFreshSignedToken = (
    user: UserRow,
    sessionId: string,
    currentHash: string,
    currentExpiresAt: number
  ): string | undefined => {
    const currentDisplay = (user.display_name || '').slice(0, 60);
    const needsRefresh =
      !payload ||
      usedFallbackSecret ||
      !payload.sid ||
      now - payload.iat >= TOKEN_REFRESH_INTERVAL_MS ||
      payload.dn !== currentDisplay ||
      payload.qt !== user.qr_token;
    if (!needsRefresh) return undefined;

    const freshToken = createSignedSessionToken(user, SESSION_TTL_MS, sessionId);
    const freshHash = hashWithServerSecret(freshToken);
    const nextExpiresAt = Math.max(currentExpiresAt, now + SESSION_TTL_MS);

    db.prepare(
      `UPDATE sessions
       SET token_hash = ?, id = COALESCE(id, ?), expires_at = ?, last_active_at = ?
       WHERE token_hash = ?`
    ).run(freshHash, sessionId, nextExpiresAt, now, currentHash);

    return freshToken;
  };

  const existing = db
    .prepare('SELECT * FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as SessionRow | undefined;

  if (existing) {
    if (existing.revoked_at !== null || existing.expires_at <= now) {
      return null;
    }
    if (existing.id) {
      const revokedSid = db
        .prepare('SELECT 1 FROM revoked_sessions WHERE session_id = ?')
        .get(existing.id);
      if (revokedSid) return null;
    }

    const deletedExisting = db
      .prepare('SELECT 1 FROM deleted_users WHERE user_id = ?')
      .get(existing.user_id);
    if (deletedExisting) return { accountDeleted: true };

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(existing.user_id) as
      | UserRow
      | undefined;
    if (!user) return null;

    let sessionId = existing.id || payload?.sid || '';
    if (!sessionId) {
      sessionId = crypto.randomUUID();
      db.prepare('UPDATE sessions SET id = ? WHERE token_hash = ?').run(sessionId, tokenHash);
    }

    let expiresAt = existing.expires_at;
    const needsSlidingExtend = existing.expires_at < now + SLIDING_RENEW_THRESHOLD_MS;
    if (needsSlidingExtend) {
      expiresAt = now + SESSION_TTL_MS;
    }

    const shouldTouchActivity =
      needsSlidingExtend || now - (existing.last_active_at || 0) >= LAST_ACTIVE_THROTTLE_MS;
    const nextLocation = !existing.location_label && meta.locationLabel ? meta.locationLabel : existing.location_label;

    if (shouldTouchActivity || nextLocation !== existing.location_label) {
      db.prepare(
        `UPDATE sessions
         SET expires_at = ?, last_active_at = ?, location_label = ?
         WHERE token_hash = ?`
      ).run(expiresAt, now, nextLocation.slice(0, 90), tokenHash);
    }

    const refreshedToken = maybeIssueFreshSignedToken(user, sessionId, tokenHash, expiresAt);
    return {
      user,
      sessionId,
      tokenHash: refreshedToken ? hashWithServerSecret(refreshedToken) : tokenHash,
      expiresAt,
      refreshedToken,
    };
  }

  // Fallback for signed tokens when session store was reset across container restarts / updates.
  // Reject if a revoked session or previously rotated/revoked sid matches.
  if (!payload) return null;

  if (payload.sid) {
    const sidRow = db
      .prepare('SELECT revoked_at, expires_at FROM sessions WHERE id = ?')
      .get(payload.sid) as { revoked_at: number | null; expires_at: number } | undefined;
    if (sidRow) {
      if (sidRow.revoked_at !== null || sidRow.expires_at <= now) {
        return null;
      }
      // If a session row exists with a newer rotated token_hash, reject old superseded tokens
      return null;
    }
  }

  let user = db
    .prepare('SELECT * FROM users WHERE id = ? OR phone_e164 = ? LIMIT 1')
    .get(payload.uid, payload.ph) as UserRow | undefined;

  if (!user) {
    db.prepare(
      `INSERT OR IGNORE INTO users (id, phone_e164, country_iso, country_code, display_name, language, qr_token, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      payload.uid,
      payload.ph,
      payload.ci,
      payload.cc,
      payload.dn,
      payload.lg,
      payload.qt,
      payload.iat,
      now
    );
    user = db
      .prepare('SELECT * FROM users WHERE id = ? OR phone_e164 = ? LIMIT 1')
      .get(payload.uid, payload.ph) as UserRow | undefined;

    if (!user) {
      const fallbackQr = `EC-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
      db.prepare(
        `INSERT OR IGNORE INTO users (id, phone_e164, country_iso, country_code, display_name, language, qr_token, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        payload.uid,
        payload.ph,
        payload.ci,
        payload.cc,
        payload.dn,
        payload.lg,
        fallbackQr,
        payload.iat,
        now
      );
      user = db
        .prepare('SELECT * FROM users WHERE id = ? OR phone_e164 = ? LIMIT 1')
        .get(payload.uid, payload.ph) as UserRow | undefined;
    }
  }

  if (!user) return null;

  const sessionId = payload.sid || crypto.randomUUID();
  const expiresAt = now + SESSION_TTL_MS;
  db.prepare(
    `INSERT OR IGNORE INTO sessions (
       token_hash, id, user_id, expires_at, created_at, last_active_at, revoked_at,
       user_agent, device_name, device_model, os_name, client_type, location_label
     ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`
  ).run(
    tokenHash,
    sessionId,
    user.id,
    expiresAt,
    payload.iat || now,
    now,
    meta.userAgent.slice(0, 200),
    meta.deviceName.slice(0, 90),
    meta.deviceModel.slice(0, 60),
    meta.osName.slice(0, 50),
    meta.clientType,
    meta.locationLabel.slice(0, 90)
  );

  const refreshedToken = maybeIssueFreshSignedToken(user, sessionId, tokenHash, expiresAt);
  return {
    user,
    sessionId,
    tokenHash: refreshedToken ? hashWithServerSecret(refreshedToken) : tokenHash,
    expiresAt,
    refreshedToken,
  };
}

function mapSessionRowToDto(
  row: SessionRow,
  currentSessionId: string | null,
  now: number
): DeviceSessionDto {
  const id = row.id || row.token_hash.slice(0, 16);
  const clientType: DeviceSessionDto['clientType'] =
    row.client_type === 'android_app' || row.client_type === 'mobile_web'
      ? row.client_type
      : 'web';
  let status: DeviceSessionDto['status'] = 'active';
  if (row.revoked_at !== null) {
    status = 'revoked';
  } else if (row.expires_at <= now) {
    status = 'expired';
  }

  return {
    id,
    deviceName: row.device_name || (clientType === 'android_app' ? 'Easy Call Android App' : 'Easy Call Client'),
    deviceModel: row.device_model || '',
    osName: row.os_name || 'Unknown OS',
    clientType,
    locationLabel: row.location_label || '',
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at || row.created_at,
    revokedAt: row.revoked_at ?? null,
    status,
    isCurrent: Boolean(currentSessionId && row.id === currentSessionId),
    isNewDevice: Boolean(row.is_new_device),
  };
}

export function listDevicesForUser(
  userId: string,
  currentSessionId: string | null
): {
  currentSessionId: string | null;
  active: DeviceSessionDto[];
  revoked: DeviceSessionDto[];
} {
  const now = Date.now();
  const rows = db
    .prepare(
      `SELECT * FROM sessions
       WHERE user_id = ?
       ORDER BY last_active_at DESC, created_at DESC
       LIMIT 60`
    )
    .all(userId) as unknown as SessionRow[];

  const active: DeviceSessionDto[] = [];
  const revoked: DeviceSessionDto[] = [];

  for (const row of rows) {
    const dto = mapSessionRowToDto(row, currentSessionId, now);
    if (dto.status === 'active') {
      active.push(dto);
    } else if (revoked.length < 15) {
      revoked.push(dto);
    }
  }

  active.sort((a, b) => {
    if (a.isCurrent && !b.isCurrent) return -1;
    if (!a.isCurrent && b.isCurrent) return 1;
    return b.lastActiveAt - a.lastActiveAt;
  });

  return {
    currentSessionId,
    active,
    revoked,
  };
}

export function revokeSessionByIdForUser(
  userId: string,
  targetSessionId: string
): { found: boolean; revoked: boolean; alreadyRevoked: boolean } {
  const row = db
    .prepare(
      `SELECT id, token_hash, expires_at, revoked_at
       FROM sessions
       WHERE id = ? AND user_id = ?`
    )
    .get(targetSessionId, userId) as
    | { id: string; token_hash: string; expires_at: number; revoked_at: number | null }
    | undefined;

  if (!row) {
    return { found: false, revoked: false, alreadyRevoked: false };
  }
  if (row.revoked_at !== null) {
    return { found: true, revoked: true, alreadyRevoked: true };
  }

  const now = Date.now();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ?').run(
    now,
    row.id,
    userId
  );
  db.prepare(
    `INSERT OR REPLACE INTO revoked_tokens (token_hash, expires_at, revoked_at)
     VALUES (?, ?, ?)`
  ).run(row.token_hash, Math.max(row.expires_at, now + SESSION_TTL_MS), now);
  db.prepare(
    `INSERT OR REPLACE INTO revoked_sessions (session_id, expires_at, revoked_at)
     VALUES (?, ?, ?)`
  ).run(row.id, Math.max(row.expires_at, now + SESSION_TTL_MS), now);

  return { found: true, revoked: true, alreadyRevoked: false };
}

export function revokeOtherSessionsForUser(
  userId: string,
  currentSessionId: string | null
): { count: number; revokedSessionIds: string[] } {
  const rows = db
    .prepare(
      `SELECT id, token_hash, expires_at
       FROM sessions
       WHERE user_id = ? AND revoked_at IS NULL`
    )
    .all(userId) as Array<{ id: string | null; token_hash: string; expires_at: number }>;

  const now = Date.now();
  const revokedSessionIds: string[] = [];

  const updateStmt = db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?');
  const insertTokenStmt = db.prepare(
    `INSERT OR REPLACE INTO revoked_tokens (token_hash, expires_at, revoked_at)
     VALUES (?, ?, ?)`
  );
  const insertSidStmt = db.prepare(
    `INSERT OR REPLACE INTO revoked_sessions (session_id, expires_at, revoked_at)
     VALUES (?, ?, ?)`
  );

  for (const row of rows) {
    if (currentSessionId && row.id === currentSessionId) continue;
    updateStmt.run(now, row.token_hash);
    insertTokenStmt.run(row.token_hash, Math.max(row.expires_at, now + SESSION_TTL_MS), now);
    if (row.id) {
      insertSidStmt.run(row.id, Math.max(row.expires_at, now + SESSION_TTL_MS), now);
      revokedSessionIds.push(row.id);
    }
  }

  return { count: revokedSessionIds.length, revokedSessionIds };
}

export function revokeSessionToken(rawToken: string | null | undefined): string | null {
  if (!rawToken || typeof rawToken !== 'string') return null;
  const trimmed = rawToken.trim();
  if (!trimmed) return null;
  const now = Date.now();
  const tokenHash = hashWithServerSecret(trimmed);

  const row = db
    .prepare('SELECT id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { id: string | null; expires_at: number } | undefined;

  const verified = verifySignedSessionTokenWithMeta(trimmed);
  const sessionId = row?.id || verified?.payload.sid || null;

  db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ?').run(now, tokenHash);
  db.prepare(
    `INSERT OR REPLACE INTO revoked_tokens (token_hash, expires_at, revoked_at)
     VALUES (?, ?, ?)`
  ).run(tokenHash, Math.max(row?.expires_at || 0, now + SESSION_TTL_MS), now);

  if (sessionId) {
    db.prepare(
      `INSERT OR REPLACE INTO revoked_sessions (session_id, expires_at, revoked_at)
       VALUES (?, ?, ?)`
    ).run(sessionId, Math.max(row?.expires_at || 0, now + SESSION_TTL_MS), now);
  }
  return sessionId;
}

export function revokeAllSessionsForDeletedUser(userId: string): string[] {
  const now = Date.now();
  const rows = db
    .prepare('SELECT id, token_hash, expires_at FROM sessions WHERE user_id = ?')
    .all(userId) as Array<{ id: string | null; token_hash: string; expires_at: number }>;

  const insertRevoked = db.prepare(
    `INSERT OR REPLACE INTO revoked_tokens (token_hash, expires_at, revoked_at)
     VALUES (?, ?, ?)`
  );
  const insertRevokedSid = db.prepare(
    `INSERT OR REPLACE INTO revoked_sessions (session_id, expires_at, revoked_at)
     VALUES (?, ?, ?)`
  );
  const sids: string[] = [];
  for (const r of rows) {
    insertRevoked.run(r.token_hash, Math.max(r.expires_at, now + SESSION_TTL_MS), now);
    if (r.id) {
      insertRevokedSid.run(r.id, Math.max(r.expires_at, now + SESSION_TTL_MS), now);
      sids.push(r.id);
    }
  }
  db.prepare(
    `INSERT OR REPLACE INTO deleted_users (user_id, deleted_at) VALUES (?, ?)`
  ).run(userId, now);
  return sids;
}
