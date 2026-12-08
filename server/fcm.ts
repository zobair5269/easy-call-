import crypto from 'node:crypto';
import fs from 'node:fs';
import { db } from './db.ts';

interface ServiceAccountCredentials {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

interface CachedAccessToken {
  accessToken: string;
  expiresAtMs: number;
  projectId: string;
}

let cachedCreds: ServiceAccountCredentials | null | undefined;
let cachedToken: CachedAccessToken | null = null;

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=+$/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function parseServiceAccountFromEnv(): ServiceAccountCredentials | null {
  const inlineRaw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const filePath =
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH?.trim() ||
    process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();

  let jsonText = '';
  if (inlineRaw) {
    if (inlineRaw.startsWith('{')) {
      jsonText = inlineRaw;
    } else if (fs.existsSync(inlineRaw)) {
      jsonText = fs.readFileSync(inlineRaw, 'utf8');
    } else {
      try {
        const decoded = Buffer.from(inlineRaw, 'base64').toString('utf8');
        if (decoded.trim().startsWith('{')) {
          jsonText = decoded;
        }
      } catch {
        jsonText = '';
      }
    }
  } else if (filePath && fs.existsSync(filePath)) {
    jsonText = fs.readFileSync(filePath, 'utf8');
  }

  if (!jsonText) return null;
  try {
    const parsed = JSON.parse(jsonText) as Partial<ServiceAccountCredentials>;
    const projectId = (process.env.FCM_PROJECT_ID?.trim() || parsed.project_id || '').trim();
    const clientEmail = (parsed.client_email || '').trim();
    const privateKey = (parsed.private_key || '').replace(/\\n/g, '\n').trim();
    if (!projectId || !clientEmail || !privateKey) {
      return null;
    }
    return {
      project_id: projectId,
      client_email: clientEmail,
      private_key: privateKey,
      token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
    };
  } catch {
    return null;
  }
}

function getCredentials(): ServiceAccountCredentials | null {
  if (cachedCreds === undefined) {
    cachedCreds = parseServiceAccountFromEnv();
  }
  return cachedCreds;
}

export function isFcmConfigured(): boolean {
  return Boolean(getCredentials());
}

export function getFcmStatus(): { configured: boolean; projectId: string | null } {
  const creds = getCredentials();
  return {
    configured: Boolean(creds),
    projectId: creds?.project_id || null,
  };
}

async function getAccessToken(creds: ServiceAccountCredentials): Promise<string> {
  const now = Date.now();
  if (cachedToken && cachedToken.projectId === creds.project_id && cachedToken.expiresAtMs - 60_000 > now) {
    return cachedToken.accessToken;
  }

  const iatSec = Math.floor(now / 1000);
  const expSec = iatSec + 3500;
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: creds.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: creds.token_uri || 'https://oauth2.googleapis.com/token',
      iat: iatSec,
      exp: expSec,
    })
  );
  const unsignedJwt = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = base64UrlEncode(signer.sign(creds.private_key));
  const assertion = `${unsignedJwt}.${signature}`;

  const tokenEndpoint = creds.token_uri || 'https://oauth2.googleapis.com/token';
  const resp = await fetch(tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`FCM OAuth token exchange failed (${resp.status}): ${errText.slice(0, 200)}`);
  }

  const json = (await resp.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) {
    throw new Error('FCM OAuth response missing access_token');
  }

  const ttlMs = Math.max(120, Number(json.expires_in) || 3600) * 1000;
  cachedToken = {
    accessToken: json.access_token,
    expiresAtMs: now + ttlMs,
    projectId: creds.project_id,
  };
  return json.access_token;
}

export interface FcmDispatchResult {
  configured: boolean;
  attempted: number;
  sent: number;
  failed: number;
}

export async function sendFcmDataToUser(
  userId: string,
  data: Record<string, string | number | boolean | null | undefined>,
  options?: {
    priority?: 'high' | 'normal';
    ttlSec?: number;
    collapseKey?: string;
  }
): Promise<FcmDispatchResult> {
  const tokenRows = db
    .prepare(
      `SELECT id, token FROM device_tokens
       WHERE user_id = ? AND active = 1 AND platform = 'android'
       ORDER BY updated_at DESC LIMIT 12`
    )
    .all(userId) as Array<{ id: string; token: string }>;

  if (tokenRows.length === 0) {
    return { configured: isFcmConfigured(), attempted: 0, sent: 0, failed: 0 };
  }

  const creds = getCredentials();
  if (!creds) {
    return { configured: false, attempted: 0, sent: 0, failed: 0 };
  }

  const stringData: Record<string, string> = {};
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined || v === null) continue;
    stringData[k] = String(v);
  }

  let accessToken: string;
  try {
    accessToken = await getAccessToken(creds);
  } catch (err) {
    console.warn('[fcm] Unable to acquire OAuth token:', err instanceof Error ? err.message : err);
    return { configured: true, attempted: tokenRows.length, sent: 0, failed: tokenRows.length };
  }

  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(creds.project_id)}/messages:send`;
  const priority = options?.priority === 'normal' ? 'NORMAL' : 'HIGH';
  const ttl = `${Math.max(0, Math.round(options?.ttlSec ?? 45))}s`;

  let sent = 0;
  let failed = 0;

  await Promise.all(
    tokenRows.map(async (row) => {
      const androidBlock: Record<string, unknown> = {
        priority,
        ttl,
        direct_boot_ok: true,
      };
      if (options?.collapseKey) {
        androidBlock.collapse_key = options.collapseKey;
      }

      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token: row.token,
              data: stringData,
              android: androidBlock,
            },
          }),
        });
        if (resp.ok) {
          sent += 1;
          return;
        }
        failed += 1;
        const errBody = await resp.text().catch(() => '');
        const isPermanentInvalid =
          resp.status === 404 ||
          errBody.includes('UNREGISTERED') ||
          errBody.includes('REGISTRATION_TOKEN_NOT_REGISTERED') ||
          errBody.includes('INVALID_ARGUMENT');
        if (isPermanentInvalid) {
          db.prepare('UPDATE device_tokens SET active = 0, last_error = ?, updated_at = ? WHERE id = ?').run(
            errBody.slice(0, 300),
            Date.now(),
            row.id
          );
        } else {
          db.prepare('UPDATE device_tokens SET last_error = ?, updated_at = ? WHERE id = ?').run(
            errBody.slice(0, 300),
            Date.now(),
            row.id
          );
        }
      } catch (err) {
        failed += 1;
        const msg = err instanceof Error ? err.message : String(err);
        db.prepare('UPDATE device_tokens SET last_error = ?, updated_at = ? WHERE id = ?').run(
          msg.slice(0, 300),
          Date.now(),
          row.id
        );
      }
    })
  );

  return {
    configured: true,
    attempted: tokenRows.length,
    sent,
    failed,
  };
}

export function dispatchFcmIncomingCall(params: {
  calleeId: string;
  callId: string;
  callType: 'audio' | 'video';
  callerId: string;
  callerName: string;
  callerPhone?: string;
  callNotificationPrivacy?: string;
  startedAt: number;
  expiresAt: number;
}): void {
  void sendFcmDataToUser(
    params.calleeId,
    {
      type: 'call:incoming',
      callId: params.callId,
      callType: params.callType,
      callerId: params.callerId,
      callerName: params.callerName,
      callerPhone: params.callerPhone || '',
      callNotificationPrivacy: params.callNotificationPrivacy || 'full',
      startedAt: params.startedAt,
      expiresAt: params.expiresAt,
    },
    {
      priority: 'high',
      ttlSec: 45,
      collapseKey: `call_${params.callId}`,
    }
  );
}

export function dispatchFcmCallSignal(params: {
  userId: string;
  type: 'call:ended' | 'call:rejected' | 'call:accepted';
  callId: string;
}): void {
  void sendFcmDataToUser(
    params.userId,
    {
      type: params.type,
      callId: params.callId,
    },
    {
      priority: 'high',
      ttlSec: 30,
      collapseKey: `call_${params.callId}`,
    }
  );
}

export function dispatchFcmMessageNotification(params: {
  recipientUserId: string;
  messageId: string;
  senderName: string;
  notificationTitle: string;
  notificationBody: string;
  notificationCategory: string;
  msgType: string;
  soundPreset: string;
  vibrate: boolean;
  suppressPreview: boolean;
  dedupKey: string;
  openTargetType: string;
  openTargetId?: string | null;
}): void {
  void sendFcmDataToUser(
    params.recipientUserId,
    {
      type: 'chat:message',
      messageId: params.messageId,
      senderName: params.senderName,
      notificationTitle: params.notificationTitle,
      notificationBody: params.notificationBody,
      notificationCategory: params.notificationCategory,
      msgType: params.msgType,
      soundPreset: params.soundPreset,
      vibrate: params.vibrate ? '1' : '0',
      suppressPreview: params.suppressPreview ? '1' : '0',
      dedupKey: params.dedupKey,
      openTargetType: params.openTargetType,
      openTargetId: params.openTargetId || '',
    },
    {
      priority: 'high',
      ttlSec: 300,
    }
  );
}
