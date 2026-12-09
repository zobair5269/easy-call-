import type { IncomingMessage, Server as HttpServer, ServerResponse } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  db,
  isBlockedBetween,
  getPublicUserView,
  type UserRow,
} from './db.ts';
import {
  canCallTargetUser,
  canEmitTypingIndicator,
  getPrivacySettings,
  resolveViewerVisibility,
} from './privacy.ts';
import {
  createAppNotification,
  getNotificationSettings,
  registerNotificationRealtimeEmitter,
} from './notifications.ts';
import { isSessionIdRevoked, resolveOrRestoreSessionUser } from './session.ts';
import { dispatchFcmIncomingCall, dispatchFcmCallSignal } from './fcm.ts';

export const PRESENCE_GRACE_MS = 60 * 60 * 1000;

const userSockets = new Map<string, Set<WebSocket>>();
const backgroundStreams = new Map<string, Set<ServerResponse>>();
const socketSessionMeta = new WeakMap<WebSocket, { userId: string; sessionId: string }>();
const socketForegroundActive = new WeakMap<WebSocket, boolean>();
const streamSessionMeta = new WeakMap<ServerResponse, { userId: string; sessionId: string }>();
const ringTimeouts = new Map<string, NodeJS.Timeout>();
const deliveredCallIds = new Set<string>();
const graceTrackedUsers = new Set<string>();
const lastBroadcastOnline = new Map<string, boolean>();

export function notifyCallerRinging(callId: string, callerId: string): void {
  if (deliveredCallIds.has(callId)) return;
  deliveredCallIds.add(callId);
  sendToUser(callerId, { type: 'call:ringing', callId });
}

function resolveSavedCallerLabel(
  calleeId: string,
  caller: { id?: string; display_name: string; phone_e164: string } | undefined
): string {
  if (!caller) return 'Someone';
  if (caller.id) {
    const syncRow = db
      .prepare(
        `SELECT saved_name FROM synced_contacts
         WHERE owner_id = ? AND contact_user_id = ? AND saved_name != '' LIMIT 1`
      )
      .get(calleeId, caller.id) as { saved_name?: string } | undefined;
    if (syncRow?.saved_name?.trim()) {
      return syncRow.saved_name.trim();
    }
  }
  if (caller.phone_e164) {
    const phoneRow = db
      .prepare(
        `SELECT saved_name FROM saved_phonebook_contacts
         WHERE owner_id = ? AND phone_e164 = ? AND saved_name != '' LIMIT 1`
      )
      .get(calleeId, caller.phone_e164) as { saved_name?: string } | undefined;
    if (phoneRow?.saved_name?.trim()) {
      return phoneRow.saved_name.trim();
    }
  }
  return caller.display_name || caller.phone_e164 || 'Contact';
}

interface CallSignalCache {
  callerId: string;
  calleeId: string;
  offer?: unknown;
  answer?: unknown;
  callerIce: unknown[];
  calleeIce: unknown[];
  relayActivated: boolean;
  updatedAt: number;
}

const activeCallSignals = new Map<string, CallSignalCache>();

const BG_EVENT_TYPES = new Set([
  'call:incoming',
  'call:ringing',
  'call:ended',
  'call:rejected',
  'call:accepted',
  'calls:refresh',
  'chat:message',
  'chat:status',
  'chat:message_updated',
  'chat:reaction',
  'chat:preferences',
  'friend_request:new',
  'friend_request:accepted',
  'stories:refresh',
  'story:viewed',
  'story:reaction',
  'groups:refresh',
  'group:updated',
  'group:member_removed',
  'group:invitation',
  'notifications:refresh',
  'notification:new',
  'notifications:settings_updated',
  'security:new_login',
  'security:sessions_updated',
  'family:updated',
  'family:alert',
  'privacy:updated',
  'personalization:updated',
  'storage:settings_updated',
  'backup:updated',
]);

registerNotificationRealtimeEmitter(sendToUser);

function markPendingMessagesDeliveredForUser(userId: string): void {
  try {
    const rows = db
      .prepare(
        `SELECT id, sender_id FROM messages
         WHERE receiver_id = ? AND group_id IS NULL AND status = 'sent' AND deleted_for_everyone_at IS NULL`
      )
      .all(userId) as Array<{ id: string; sender_id: string }>;
    if (rows.length === 0) return;

    db.prepare(
      `UPDATE messages SET status = 'delivered'
       WHERE receiver_id = ? AND group_id IS NULL AND status = 'sent' AND deleted_for_everyone_at IS NULL`
    ).run(userId);

    const bySender = new Map<string, string[]>();
    for (const r of rows) {
      const list = bySender.get(r.sender_id) || [];
      list.push(r.id);
      bySender.set(r.sender_id, list);
    }
    for (const [senderId, messageIds] of bySender.entries()) {
      sendToUser(senderId, {
        type: 'chat:status',
        peerId: userId,
        status: 'delivered',
        messageIds,
      });
    }
  } catch {
    // Ignore transient DB errors during status delivery update
  }
}

export function hasActiveForegroundSession(userId: string): boolean {
  const wsSet = userSockets.get(userId);
  if (!wsSet || wsSet.size === 0) return false;
  for (const ws of wsSet) {
    if (ws.readyState === WebSocket.OPEN && socketForegroundActive.get(ws) !== false) {
      return true;
    }
  }
  return false;
}

export function hasReachablePushOrSocket(userId: string): boolean {
  const wsSet = userSockets.get(userId);
  if (wsSet && wsSet.size > 0) {
    for (const ws of wsSet) {
      if (ws.readyState === WebSocket.OPEN) return true;
    }
  }
  const bgSet = backgroundStreams.get(userId);
  if (bgSet && bgSet.size > 0) {
    for (const res of bgSet) {
      if (!res.destroyed && !res.writableEnded) return true;
    }
  }
  return false;
}

export function isUserOnline(userId: string, nowMs = Date.now()): boolean {
  if (hasActiveForegroundSession(userId)) {
    return true;
  }
  const row = db
    .prepare('SELECT last_active_at, last_seen_at FROM users WHERE id = ?')
    .get(userId) as { last_active_at?: number; last_seen_at?: number } | undefined;
  if (!row) return false;
  const lastActive = Number(row.last_active_at || row.last_seen_at || 0);
  if (lastActive <= 0) return false;
  return nowMs - lastActive < PRESENCE_GRACE_MS;
}

export function recordUserActivity(userId: string, atMs = Date.now()): void {
  if (!userId) return;
  const wasBroadcastOnline = lastBroadcastOnline.get(userId) === true;
  db.prepare('UPDATE users SET last_active_at = ?, last_seen_at = ? WHERE id = ?').run(
    atMs,
    atMs,
    userId
  );
  graceTrackedUsers.add(userId);
  if (!wasBroadcastOnline) {
    lastBroadcastOnline.set(userId, true);
    broadcastPresenceToFriends(userId, true, atMs);
  }
}

export function expireGracePresenceIfDue(nowMs = Date.now()): number {
  let expiredCount = 0;
  // Check tracked users plus any recent active users whose grace period elapsed
  const rows = db
    .prepare(
      `SELECT id, last_active_at, last_seen_at FROM users
       WHERE last_active_at > 0 AND last_active_at <= ?`
    )
    .all(nowMs - PRESENCE_GRACE_MS) as Array<{
    id: string;
    last_active_at: number;
    last_seen_at: number;
  }>;
  const expiredMap = new Map<string, number>();
  for (const r of rows) {
    expiredMap.set(r.id, Number(r.last_active_at || r.last_seen_at || 0));
  }

  for (const userId of Array.from(graceTrackedUsers)) {
    if (hasActiveForegroundSession(userId)) {
      lastBroadcastOnline.set(userId, true);
      continue;
    }
    const row = db
      .prepare('SELECT last_active_at, last_seen_at FROM users WHERE id = ?')
      .get(userId) as { last_active_at?: number; last_seen_at?: number } | undefined;
    const activeTs = Number(row?.last_active_at || row?.last_seen_at || 0);
    if (activeTs <= 0 || nowMs - activeTs >= PRESENCE_GRACE_MS) {
      graceTrackedUsers.delete(userId);
      const wasOnline = lastBroadcastOnline.get(userId) !== false;
      lastBroadcastOnline.set(userId, false);
      if (activeTs > 0 && row && Number(row.last_seen_at || 0) !== activeTs) {
        db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(activeTs, userId);
      }
      if (wasOnline) {
        expiredCount += 1;
        broadcastPresenceToFriends(userId, false, activeTs);
      }
    }
  }

  for (const [uid, activeTs] of expiredMap.entries()) {
    if (hasActiveForegroundSession(uid)) continue;
    if (lastBroadcastOnline.get(uid) === true) {
      lastBroadcastOnline.set(uid, false);
      graceTrackedUsers.delete(uid);
      if (activeTs > 0) {
        db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(activeTs, uid);
      }
      expiredCount += 1;
      broadcastPresenceToFriends(uid, false, activeTs);
    }
  }

  return expiredCount;
}

export function registerBackgroundStream(
  userId: string,
  res: ServerResponse,
  sessionId = ''
): void {
  let set = backgroundStreams.get(userId);
  if (!set) {
    set = new Set<ServerResponse>();
    backgroundStreams.set(userId, set);
  } else {
    for (const existing of Array.from(set)) {
      const sameSession = Boolean(sessionId) && streamSessionMeta.get(existing)?.sessionId === sessionId;
      if (existing !== res && (existing.destroyed || existing.writableEnded || sameSession)) {
        set.delete(existing);
        if (sameSession && !existing.destroyed && !existing.writableEnded) {
          try {
            existing.end();
          } catch {
            // Ignore stale SSE stream close errors
          }
        }
      }
    }
  }
  streamSessionMeta.set(res, { userId, sessionId });
  set.add(res);
  // Keep background push delivery alive without altering user foreground last_active_at / 1h grace window
  markPendingMessagesDeliveredForUser(userId);
}

export function unregisterBackgroundStream(userId: string, res: ServerResponse): void {
  const set = backgroundStreams.get(userId);
  if (!set) return;
  set.delete(res);
  if (set.size === 0) {
    backgroundStreams.delete(userId);
  }
}

export function disconnectRevokedSessions(
  userId: string,
  sessionIds: string[],
  reason = 'remote_logout'
): void {
  if (!userId || sessionIds.length === 0) return;
  const targetSet = new Set(sessionIds.filter(Boolean));
  if (targetSet.size === 0) return;

  const revokedFrame = JSON.stringify({ type: 'session:revoked', reason });

  const sockets = userSockets.get(userId);
  if (sockets && sockets.size > 0) {
    for (const ws of Array.from(sockets)) {
      const meta = socketSessionMeta.get(ws);
      if (meta && meta.sessionId && targetSet.has(meta.sessionId)) {
        try {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(revokedFrame);
          }
          ws.close(4001, 'Session revoked');
        } catch {
          try {
            ws.terminate();
          } catch {
            // Ignore close failures
          }
        }
        sockets.delete(ws);
      }
    }
    if (sockets.size === 0) {
      userSockets.delete(userId);
    }
  }

  const streams = backgroundStreams.get(userId);
  if (streams && streams.size > 0) {
    const sseFrame = `data: ${revokedFrame}\n\n`;
    for (const res of Array.from(streams)) {
      const meta = streamSessionMeta.get(res);
      if (meta && meta.sessionId && targetSet.has(meta.sessionId)) {
        try {
          if (!res.destroyed && !res.writableEnded) {
            res.write(sseFrame);
            res.end();
          }
        } catch {
          // Ignore SSE close error
        }
        streams.delete(res);
      }
    }
    if (streams.size === 0) {
      backgroundStreams.delete(userId);
    }
  }

  if (!isUserOnline(userId)) {
    const row = db
      .prepare('SELECT last_active_at, last_seen_at FROM users WHERE id = ?')
      .get(userId) as { last_active_at?: number; last_seen_at?: number } | undefined;
    const seenTs = Number(row?.last_active_at || row?.last_seen_at || Date.now());
    lastBroadcastOnline.set(userId, false);
    graceTrackedUsers.delete(userId);
    broadcastPresenceToFriends(userId, false, seenTs);
  }
}

export function sendToUser(userId: string, payload: unknown): boolean {
  const serialized = JSON.stringify(payload);
  let sent = false;

  const sockets = userSockets.get(userId);
  if (sockets && sockets.size > 0) {
    for (const ws of Array.from(sockets)) {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(serialized);
          sent = true;
        } catch {
          sockets.delete(ws);
        }
      }
    }
  }

  const eventType =
    typeof payload === 'object' && payload !== null && 'type' in payload
      ? String((payload as { type: unknown }).type)
      : '';

  if (BG_EVENT_TYPES.has(eventType)) {
    const bgSet = backgroundStreams.get(userId);
    if (bgSet && bgSet.size > 0) {
      const sseFrame = `data: ${serialized}\n\n`;
      for (const res of Array.from(bgSet)) {
        if (res.destroyed || res.writableEnded || res.socket?.destroyed) {
          unregisterBackgroundStream(userId, res);
          continue;
        }
        try {
          res.write(sseFrame);
          sent = true;
        } catch {
          unregisterBackgroundStream(userId, res);
        }
      }
    }
  }

  return sent;
}

export function broadcastPresenceToFriends(userId: string, online: boolean, lastSeenOverride?: number) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  if (!user) return;

  const peerIds = new Set<string>();
  const friends = db
    .prepare(
      `SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS peer_id
       FROM friendships WHERE user_a = ? OR user_b = ?`
    )
    .all(userId, userId, userId) as Array<{ peer_id: string }>;
  for (const row of friends) peerIds.add(row.peer_id);

  const syncedPeers = db
    .prepare(
      `SELECT contact_user_id AS peer_id FROM synced_contacts WHERE owner_id = ?
       UNION
       SELECT owner_id AS peer_id FROM synced_contacts WHERE contact_user_id = ?`
    )
    .all(userId, userId) as Array<{ peer_id: string }>;
  for (const row of syncedPeers) peerIds.add(row.peer_id);

  const recentCallPeers = db
    .prepare(
      `SELECT DISTINCT CASE WHEN caller_id = ? THEN callee_id ELSE caller_id END AS peer_id
       FROM call_records WHERE caller_id = ? OR callee_id = ?
       LIMIT 100`
    )
    .all(userId, userId, userId) as Array<{ peer_id: string }>;
  for (const row of recentCallPeers) peerIds.add(row.peer_id);

  const recentMsgPeers = db
    .prepare(
      `SELECT DISTINCT CASE WHEN sender_id = ? THEN receiver_id ELSE sender_id END AS peer_id
       FROM messages WHERE (sender_id = ? OR receiver_id = ?) AND group_id IS NULL
       LIMIT 100`
    )
    .all(userId, userId, userId) as Array<{ peer_id: string }>;
  for (const row of recentMsgPeers) peerIds.add(row.peer_id);

  const lastSeenTs =
    typeof lastSeenOverride === 'number' && lastSeenOverride > 0
      ? lastSeenOverride
      : online
        ? Date.now()
        : Number(user.last_active_at || user.last_seen_at || Date.now());
  for (const peerId of peerIds) {
    if (peerId === userId) continue;
    const vis = resolveViewerVisibility(peerId, user);
    sendToUser(peerId, {
      type: 'presence:update',
      userId,
      online: vis.canSeeOnline ? online : false,
      lastSeenAt: vis.canSeeLastSeen ? lastSeenTs : 0,
      showOnlineStatus: vis.canSeeOnline,
    });
  }
}

function authenticateToken(rawToken: string | null): { userId: string; sessionId: string } | null {
  const resolved = resolveOrRestoreSessionUser(rawToken);
  if (resolved && 'user' in resolved) {
    return { userId: resolved.user.id, sessionId: resolved.sessionId };
  }
  return null;
}

function parseCookieToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === 'easycall_sid') {
      return decodeURIComponent(rest.join('='));
    }
  }
  return null;
}

function clearRingTimeout(callId: string) {
  const timer = ringTimeouts.get(callId);
  if (timer) {
    clearTimeout(timer);
    ringTimeouts.delete(callId);
  }
}

function replayCachedSignalsForUser(ws: WebSocket, userId: string, onlyCallId?: string) {
  const now = Date.now();
  const activeCalls = db
    .prepare(
      `SELECT id, caller_id, callee_id, status, started_at
       FROM call_records
       WHERE (caller_id = ? OR callee_id = ?)
         AND status = 'active'
         AND started_at > ?`
    )
    .all(userId, userId, now - 10 * 60_000) as Array<{
    id: string;
    caller_id: string;
    callee_id: string;
    status: string;
    started_at: number;
  }>;

  for (const call of activeCalls) {
    if (onlyCallId && call.id !== onlyCallId) continue;
    const cache = activeCallSignals.get(call.id);
    if (!cache) continue;
    const isCaller = call.caller_id === userId;
    const peerId = isCaller ? call.callee_id : call.caller_id;

    if (isCaller) {
      if (cache.answer) {
        ws.send(
          JSON.stringify({
            type: 'webrtc:answer',
            callId: call.id,
            targetUserId: userId,
            fromUserId: peerId,
            sdp: cache.answer,
          })
        );
      }
      for (const cand of cache.calleeIce) {
        ws.send(
          JSON.stringify({
            type: 'webrtc:ice-candidate',
            callId: call.id,
            targetUserId: userId,
            fromUserId: peerId,
            candidate: cand,
          })
        );
      }
    } else {
      if (cache.offer) {
        ws.send(
          JSON.stringify({
            type: 'webrtc:offer',
            callId: call.id,
            targetUserId: userId,
            fromUserId: peerId,
            sdp: cache.offer,
          })
        );
      }
      for (const cand of cache.callerIce) {
        ws.send(
          JSON.stringify({
            type: 'webrtc:ice-candidate',
            callId: call.id,
            targetUserId: userId,
            fromUserId: peerId,
            candidate: cand,
          })
        );
      }
    }

    if (cache.relayActivated) {
      ws.send(
        JSON.stringify({
          type: 'relay:activate',
          callId: call.id,
          targetUserId: userId,
          fromUserId: peerId,
        })
      );
    }
  }
}

export function acceptIncomingCallById(callId: string, userId: string): {
  ok: boolean;
  alreadyActive?: boolean;
} {
  const call = db
    .prepare('SELECT * FROM call_records WHERE id = ? AND callee_id = ?')
    .get(callId, userId) as
    | { id: string; caller_id: string; callee_id: string; status: string }
    | undefined;
  if (!call) return { ok: false };
  if (isBlockedBetween(call.caller_id, call.callee_id)) {
    return { ok: false };
  }
  if (call.status === 'active') {
    sendToUser(call.callee_id, {
      type: 'call:accepted',
      callId,
      byUserId: userId,
    });
    return { ok: true, alreadyActive: true };
  }
  if (call.status !== 'ringing') {
    return { ok: false };
  }

  clearRingTimeout(callId);
  deliveredCallIds.delete(callId);
  const now = Date.now();
  db.prepare(`UPDATE call_records SET status = 'active', answered_at = ?, callee_seen = 1 WHERE id = ?`).run(
    now,
    callId
  );

  if (!activeCallSignals.has(callId)) {
    activeCallSignals.set(callId, {
      callerId: call.caller_id,
      calleeId: call.callee_id,
      callerIce: [],
      calleeIce: [],
      relayActivated: false,
      updatedAt: now,
    });
  }

  sendToUser(call.caller_id, {
    type: 'call:accepted',
    callId,
    byUserId: userId,
  });
  // Notify callee's background service / other windows to stop ringing immediately
  sendToUser(call.callee_id, {
    type: 'call:accepted',
    callId,
    byUserId: userId,
  });
  dispatchFcmCallSignal({ userId: call.callee_id, type: 'call:accepted', callId });

  return { ok: true };
}

export function rejectIncomingCallById(callId: string, userId: string): boolean {
  const call = db
    .prepare('SELECT * FROM call_records WHERE id = ? AND callee_id = ?')
    .get(callId, userId) as
    | { id: string; caller_id: string; callee_id: string; status: string }
    | undefined;
  if (!call) return false;
  if (call.status !== 'ringing') {
    if (call.status !== 'active') {
      sendToUser(userId, { type: 'call:ended', callId, reason: call.status });
    }
    return false;
  }

  clearRingTimeout(callId);
  deliveredCallIds.delete(callId);
  activeCallSignals.delete(callId);
  db.prepare(
    `UPDATE call_records SET status = 'rejected', ended_at = ?, callee_seen = 0 WHERE id = ?`
  ).run(Date.now(), callId);

  sendToUser(call.caller_id, {
    type: 'call:rejected',
    callId,
    byUserId: userId,
  });
  sendToUser(call.callee_id, {
    type: 'call:ended',
    callId,
    reason: 'rejected',
  });
  sendToUser(call.caller_id, { type: 'calls:refresh' });
  sendToUser(call.callee_id, { type: 'calls:refresh' });
  dispatchFcmCallSignal({ userId: call.callee_id, type: 'call:rejected', callId });
  return true;
}

export function endCallById(callId: string, userId: string): boolean {
  if (!callId) return false;
  const call = db
    .prepare('SELECT * FROM call_records WHERE id = ? AND (caller_id = ? OR callee_id = ?)')
    .get(callId, userId, userId) as
    | {
        id: string;
        caller_id: string;
        callee_id: string;
        call_type: string;
        status: string;
        answered_at: number | null;
      }
    | undefined;
  if (!call) return false;
  if (['completed', 'missed', 'rejected', 'cancelled'].includes(call.status)) {
    sendToUser(userId, {
      type: 'call:ended',
      callId,
      reason: call.status,
      durationSec: 0,
    });
    return false;
  }

  clearRingTimeout(callId);
  deliveredCallIds.delete(callId);
  activeCallSignals.delete(callId);
  const endedAt = Date.now();
  let nextStatus = 'completed';
  let durationSec = 0;
  let calleeSeenVal = 1;

  if (call.answered_at) {
    durationSec = Math.max(1, Math.round((endedAt - call.answered_at) / 1000));
    nextStatus = 'completed';
    calleeSeenVal = 1;
  } else {
    nextStatus = userId === call.caller_id ? 'cancelled' : 'missed';
    calleeSeenVal = 0;
    if (nextStatus === 'cancelled') {
      const calleeNotifSettings = getNotificationSettings(call.callee_id);
      if (calleeNotifSettings.missedCallNotifications) {
        const caller = db
          .prepare('SELECT id, display_name, phone_e164, avatar_id FROM users WHERE id = ?')
          .get(call.caller_id) as
          | { id: string; display_name: string; phone_e164: string; avatar_id: string | null }
          | undefined;
        const calleePrivacy = getPrivacySettings(call.callee_id);
        const hideCaller = calleePrivacy.callNotificationPrivacy === 'hide_caller';
        const callerName = hideCaller
          ? 'Easy Call User'
          : resolveSavedCallerLabel(call.callee_id, caller);
        createAppNotification({
          userId: call.callee_id,
          type: 'missed_call',
          category: 'missed_calls',
          title: 'Missed call',
          body: hideCaller
            ? `Missed ${call.call_type} call`
            : `Missed ${call.call_type} call from ${callerName}`,
          relatedUserId: call.caller_id,
          avatarUrl: hideCaller || !caller?.avatar_id ? null : `/api/uploads/${caller.avatar_id}`,
          senderName: hideCaller ? null : callerName,
          dedupKey: `missed_call:${callId}`,
          meta: {
            targetType: 'calls',
            callId,
            callType: call.call_type,
            suppressPreview: hideCaller,
          },
          createdAt: endedAt,
        });
      }
    }
  }

  db.prepare(
    `UPDATE call_records SET status = ?, ended_at = ?, duration_sec = ?, callee_seen = ? WHERE id = ?`
  ).run(nextStatus, endedAt, durationSec, calleeSeenVal, callId);

  sendToUser(call.caller_id, {
    type: 'call:ended',
    callId,
    reason: 'hangup',
    durationSec,
  });
  sendToUser(call.callee_id, {
    type: 'call:ended',
    callId,
    reason: 'hangup',
    durationSec,
  });
  sendToUser(call.caller_id, { type: 'calls:refresh' });
  sendToUser(call.callee_id, { type: 'calls:refresh' });
  dispatchFcmCallSignal({ userId: call.callee_id, type: 'call:ended', callId });
  dispatchFcmCallSignal({ userId: call.caller_id, type: 'call:ended', callId });
  return true;
}

export function terminateCallsBetweenUsers(userA: string, userB: string): void {
  const activeRows = db
    .prepare(
      `SELECT id, caller_id, callee_id, status, answered_at
       FROM call_records
       WHERE ((caller_id = ? AND callee_id = ?) OR (caller_id = ? AND callee_id = ?))
         AND status IN ('ringing', 'active')`
    )
    .all(userA, userB, userB, userA) as Array<{
    id: string;
    caller_id: string;
    callee_id: string;
    status: string;
    answered_at: number | null;
  }>;

  if (activeRows.length === 0) return;

  const now = Date.now();
  for (const call of activeRows) {
    clearRingTimeout(call.id);
    deliveredCallIds.delete(call.id);
    activeCallSignals.delete(call.id);

    const nextStatus = call.answered_at ? 'completed' : 'cancelled';
    const durationSec = call.answered_at
      ? Math.max(1, Math.round((now - call.answered_at) / 1000))
      : 0;

    db.prepare(
      `UPDATE call_records
       SET status = ?, ended_at = ?, duration_sec = ?, callee_seen = 1
       WHERE id = ?`
    ).run(nextStatus, now, durationSec, call.id);

    sendToUser(call.caller_id, { type: 'call:ended', callId: call.id, reason: 'blocked', durationSec });
    sendToUser(call.callee_id, { type: 'call:ended', callId: call.id, reason: 'blocked', durationSec });
  }

  sendToUser(userA, { type: 'calls:refresh' });
  sendToUser(userB, { type: 'calls:refresh' });
}

export function initWebSocketServer(httpServer: HttpServer) {
  const wss = new WebSocketServer({ noServer: true });
  const aliveSockets = new WeakSet<WebSocket>();

  const wsHeartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!aliveSockets.has(ws)) {
        try {
          ws.terminate();
        } catch {
          // Ignore terminate failures
        }
        continue;
      }
      aliveSockets.delete(ws);
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.ping();
        }
      } catch {
        // Ignore ping errors
      }
    }
  }, 12_000);
  wsHeartbeat.unref();

  const presenceGraceSweep = setInterval(() => {
    try {
      expireGracePresenceIfDue(Date.now());
    } catch {
      // Ignore transient sweep errors
    }
  }, 20_000);
  presenceGraceSweep.unref();

  wss.on('close', () => {
    clearInterval(wsHeartbeat);
    clearInterval(presenceGraceSweep);
  });

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    aliveSockets.add(ws);
    ws.on('pong', () => {
      aliveSockets.add(ws);
    });
    const reqUrl = new URL(req.url || '/ws', 'http://localhost');
    const queryToken = reqUrl.searchParams.get('token');
    const cookieToken = parseCookieToken(req.headers.cookie);

    const initialAuth = authenticateToken(queryToken || cookieToken);
    let authedUserId: string | null = initialAuth?.userId || null;
    let authedSessionId: string | null = initialAuth?.sessionId || null;

    const registerSocket = (userId: string, sessionId: string) => {
      let set = userSockets.get(userId);
      if (!set) {
        set = new Set<WebSocket>();
        userSockets.set(userId, set);
      }
      socketSessionMeta.set(ws, { userId, sessionId });
      socketForegroundActive.set(ws, true);
      set.add(ws);
      recordUserActivity(userId, Date.now());
      ws.send(JSON.stringify({ type: 'ws:ready', userId, sessionId }));
      markPendingMessagesDeliveredForUser(userId);
      replayCachedSignalsForUser(ws, userId);

      // Deliver any active pending incoming call queued while this user was offline
      const cutoff = Date.now() - 45_000;
      const pendingIncoming = db
        .prepare(
          `SELECT id, caller_id, call_type, started_at FROM call_records
           WHERE callee_id = ? AND status = 'ringing' AND started_at > ?
           ORDER BY started_at DESC LIMIT 1`
        )
        .get(userId, cutoff) as
        | { id: string; caller_id: string; call_type: 'audio' | 'video'; started_at: number }
        | undefined;
      if (pendingIncoming) {
        const callerRow = db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(pendingIncoming.caller_id) as UserRow | undefined;
        if (callerRow && !isBlockedBetween(userId, callerRow.id)) {
          const calleePrivacy = getPrivacySettings(userId);
          const callerPublic = getPublicUserView(callerRow, true);
          const savedLabel = resolveSavedCallerLabel(userId, callerRow);
          if (savedLabel && savedLabel !== callerPublic.displayName) {
            callerPublic.displayName = savedLabel;
          }
          ws.send(
            JSON.stringify({
              type: 'call:incoming',
              callId: pendingIncoming.id,
              callType: pendingIncoming.call_type,
              caller: callerPublic,
              callNotificationPrivacy: calleePrivacy.callNotificationPrivacy,
              startedAt: pendingIncoming.started_at,
              expiresAt: pendingIncoming.started_at + 45_000,
            })
          );
          notifyCallerRinging(pendingIncoming.id, pendingIncoming.caller_id);
        }
      }
    };

    if (authedUserId && authedSessionId) {
      registerSocket(authedUserId, authedSessionId);
    }

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }

      if (msg.type === 'auth' && typeof msg.token === 'string') {
        const auth = authenticateToken(msg.token);
        if (auth) {
          authedUserId = auth.userId;
          authedSessionId = auth.sessionId;
          registerSocket(auth.userId, auth.sessionId);
        } else {
          ws.send(JSON.stringify({ type: 'ws:error', error: 'Unauthorized' }));
        }
        return;
      }

      if (!authedUserId) {
        ws.send(JSON.stringify({ type: 'ws:error', error: 'Not authenticated' }));
        return;
      }

      if (authedSessionId && isSessionIdRevoked(authedSessionId)) {
        try {
          ws.send(JSON.stringify({ type: 'session:revoked', reason: 'remote_logout' }));
          ws.close(4001, 'Session revoked');
        } catch {
          // Ignore close error
        }
        return;
      }

      const userId = authedUserId;

      if (msg.type === 'ping') {
        const nowTs = Date.now();
        const isActivePing = msg.active !== false && socketForegroundActive.get(ws) !== false;
        if (isActivePing) {
          recordUserActivity(userId, nowTs);
        }
        ws.send(JSON.stringify({ type: 'pong', ts: nowTs }));
        return;
      }

      if (msg.type === 'presence:state') {
        const isActive = msg.active !== false;
        socketForegroundActive.set(ws, isActive);
        if (isActive) {
          recordUserActivity(userId, Date.now());
        } else {
          // User backgrounded/left app: preserve last_active_at to begin the 1-hour online grace period
          graceTrackedUsers.add(userId);
        }
        return;
      }

      if (msg.type === 'call:initiate') {
        const targetUserId = typeof msg.targetUserId === 'string' ? msg.targetUserId : '';
        const callType = msg.callType === 'video' ? 'video' : 'audio';

        if (!targetUserId || targetUserId === userId) return;
        const targetRow = db.prepare('SELECT id FROM users WHERE id = ?').get(targetUserId) as
          | { id: string }
          | undefined;
        if (!targetRow) {
          ws.send(
            JSON.stringify({
              type: 'call:error',
              code: 'NOT_FOUND',
              message: 'Contact account not found.',
            })
          );
          return;
        }
        if (isBlockedBetween(userId, targetUserId)) {
          ws.send(
            JSON.stringify({
              type: 'call:error',
              code: 'PERMISSION_DENIED',
              message: 'Cannot call this user because a block is active.',
            })
          );
          return;
        }
        const callPolicy = canCallTargetUser(userId, targetUserId);
        if (!callPolicy.allowed) {
          ws.send(
            JSON.stringify({
              type: 'call:error',
              code: 'CALL_PRIVACY_RESTRICTED',
              message: callPolicy.reason || 'This user restricts incoming calls.',
            })
          );
          return;
        }

        const callerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
          | UserRow
          | undefined;
        if (!callerRow) return;

        const callId = crypto.randomUUID();
        const now = Date.now();
        // Expire any stale ringing calls for this caller/callee pair so old calls never block new ones
        const staleRinging = db
          .prepare(
            `SELECT id, caller_id, callee_id FROM call_records
             WHERE status = 'ringing' AND (caller_id = ? OR (callee_id = ? AND started_at < ?))`
          )
          .all(userId, targetUserId, now - 45_000) as Array<{
          id: string;
          caller_id: string;
          callee_id: string;
        }>;
        if (staleRinging.length > 0) {
          db.prepare(
            `UPDATE call_records
             SET status = 'missed', ended_at = ?
             WHERE status = 'ringing' AND (caller_id = ? OR (callee_id = ? AND started_at < ?))`
          ).run(now, userId, targetUserId, now - 45_000);
          for (const stale of staleRinging) {
            clearRingTimeout(stale.id);
            deliveredCallIds.delete(stale.id);
            activeCallSignals.delete(stale.id);
            sendToUser(stale.callee_id, { type: 'call:ended', callId: stale.id, reason: 'replaced' });
            sendToUser(stale.caller_id, { type: 'call:ended', callId: stale.id, reason: 'replaced' });
          }
        }

        db.prepare(
          `INSERT INTO call_records (id, caller_id, callee_id, call_type, status, started_at)
           VALUES (?, ?, ?, ?, 'ringing', ?)`
        ).run(callId, userId, targetUserId, callType, now);
        activeCallSignals.set(callId, {
          callerId: userId,
          calleeId: targetUserId,
          callerIce: [],
          calleeIce: [],
          relayActivated: false,
          updatedAt: now,
        });

        const calleePrivacy = getPrivacySettings(targetUserId);
        const callerPublic = getPublicUserView(callerRow, true);
        const savedLabel = resolveSavedCallerLabel(targetUserId, callerRow);
        if (savedLabel && savedLabel !== callerPublic.displayName) {
          callerPublic.displayName = savedLabel;
        }
        const socketReachable = hasReachablePushOrSocket(targetUserId);
        const fcmTokenCount = Number(
          (
            db
              .prepare(
                `SELECT COUNT(*) AS cnt FROM device_tokens
                 WHERE user_id = ? AND active = 1 AND platform = 'android'`
              )
              .get(targetUserId) as { cnt?: number } | undefined
          )?.cnt || 0
        );
        const targetReachable = socketReachable || fcmTokenCount > 0;
        ws.send(
          JSON.stringify({
            type: 'call:created',
            callId,
            targetUserId,
            callType,
            targetOnline: targetReachable,
          })
        );

        if (socketReachable) {
          const delivered = sendToUser(targetUserId, {
            type: 'call:incoming',
            callId,
            callType,
            caller: callerPublic,
            callNotificationPrivacy: calleePrivacy.callNotificationPrivacy,
            startedAt: now,
            expiresAt: now + 45_000,
          });
          if (delivered) {
            notifyCallerRinging(callId, userId);
          }
        }

        if (fcmTokenCount > 0) {
          dispatchFcmIncomingCall({
            calleeId: targetUserId,
            callId,
            callType,
            callerId: callerRow.id,
            callerName: callerPublic.displayName,
            callerPhone: callerPublic.phoneE164 || '',
            callNotificationPrivacy: calleePrivacy.callNotificationPrivacy,
            startedAt: now,
            expiresAt: now + 45_000,
          });
        }

        const timeout = setTimeout(() => {
          const row = db
            .prepare('SELECT status, caller_id, callee_id, call_type FROM call_records WHERE id = ?')
            .get(callId) as
            | { status: string; caller_id: string; callee_id: string; call_type: string }
            | undefined;
          if (row && row.status === 'ringing') {
            const endedAt = Date.now();
            db.prepare(
              `UPDATE call_records SET status = 'missed', ended_at = ?, callee_seen = 0 WHERE id = ?`
            ).run(endedAt, callId);

            const calleeNotifSettings = getNotificationSettings(row.callee_id);
            if (calleeNotifSettings.missedCallNotifications) {
              const caller = db
                .prepare('SELECT id, display_name, phone_e164, avatar_id FROM users WHERE id = ?')
                .get(row.caller_id) as
                | { id: string; display_name: string; phone_e164: string; avatar_id: string | null }
                | undefined;
              const calleePrivacy = getPrivacySettings(row.callee_id);
              const hideCaller = calleePrivacy.callNotificationPrivacy === 'hide_caller';
              const callerName = hideCaller
                ? 'Easy Call User'
                : resolveSavedCallerLabel(row.callee_id, caller);
              createAppNotification({
                userId: row.callee_id,
                type: 'missed_call',
                category: 'missed_calls',
                title: 'Missed call',
                body: hideCaller
                  ? `Missed ${row.call_type} call`
                  : `Missed ${row.call_type} call from ${callerName}`,
                relatedUserId: row.caller_id,
                avatarUrl:
                  hideCaller || !caller?.avatar_id ? null : `/api/uploads/${caller.avatar_id}`,
                senderName: hideCaller ? null : callerName,
                dedupKey: `missed_call:${callId}`,
                meta: {
                  targetType: 'calls',
                  callId,
                  callType: row.call_type,
                  suppressPreview: hideCaller,
                },
                createdAt: endedAt,
              });
            }

            sendToUser(row.caller_id, { type: 'call:ended', callId, reason: 'no_answer' });
            sendToUser(row.callee_id, {
              type: 'call:ended',
              callId,
              reason: 'missed',
            });
            dispatchFcmCallSignal({ userId: row.callee_id, type: 'call:ended', callId });
            sendToUser(row.caller_id, { type: 'calls:refresh' });
            sendToUser(row.callee_id, { type: 'calls:refresh' });
          }
          deliveredCallIds.delete(callId);
          ringTimeouts.delete(callId);
        }, 45_000);
        ringTimeouts.set(callId, timeout);
        return;
      }

      if (msg.type === 'call:accept') {
        const callId = typeof msg.callId === 'string' ? msg.callId : '';
        if (callId) {
          acceptIncomingCallById(callId, userId);
        }
        return;
      }

      if (msg.type === 'call:sync') {
        const callId = typeof msg.callId === 'string' ? msg.callId : undefined;
        replayCachedSignalsForUser(ws, userId, callId);
        return;
      }

      if (msg.type === 'call:reject') {
        const callId = typeof msg.callId === 'string' ? msg.callId : '';
        rejectIncomingCallById(callId, userId);
        return;
      }

      if (msg.type === 'call:end') {
        const callId = typeof msg.callId === 'string' ? msg.callId : '';
        endCallById(callId, userId);
        return;
      }

      if (
        msg.type === 'webrtc:offer' ||
        msg.type === 'webrtc:answer' ||
        msg.type === 'webrtc:ice-candidate' ||
        msg.type === 'webrtc:media-state' ||
        msg.type === 'relay:activate' ||
        msg.type === 'relay:audio' ||
        msg.type === 'relay:video'
      ) {
        const callId = typeof msg.callId === 'string' ? msg.callId : '';
        const targetUserId = typeof msg.targetUserId === 'string' ? msg.targetUserId : '';
        if (!callId || !targetUserId) return;

        const call = db
          .prepare(
            `SELECT caller_id, callee_id FROM call_records
             WHERE id = ? AND ((caller_id = ? AND callee_id = ?) OR (caller_id = ? AND callee_id = ?))`
          )
          .get(callId, userId, targetUserId, targetUserId, userId) as
          | { caller_id: string; callee_id: string }
          | undefined;

        if (!call || isBlockedBetween(userId, targetUserId)) {
          return;
        }

        if (
          msg.type === 'webrtc:offer' ||
          msg.type === 'webrtc:answer' ||
          msg.type === 'webrtc:ice-candidate' ||
          msg.type === 'relay:activate'
        ) {
          let cache = activeCallSignals.get(callId);
          if (!cache) {
            cache = {
              callerId: call.caller_id,
              calleeId: call.callee_id,
              callerIce: [],
              calleeIce: [],
              relayActivated: false,
              updatedAt: Date.now(),
            };
            activeCallSignals.set(callId, cache);
          }
          cache.updatedAt = Date.now();
          if (msg.type === 'webrtc:offer' && msg.sdp) {
            cache.offer = msg.sdp;
          } else if (msg.type === 'webrtc:answer' && msg.sdp) {
            cache.answer = msg.sdp;
          } else if (msg.type === 'webrtc:ice-candidate' && msg.candidate) {
            if (userId === call.caller_id && cache.callerIce.length < 30) {
              cache.callerIce.push(msg.candidate);
            } else if (userId === call.callee_id && cache.calleeIce.length < 30) {
              cache.calleeIce.push(msg.candidate);
            }
          } else if (msg.type === 'relay:activate') {
            cache.relayActivated = true;
          }
        }

        sendToUser(targetUserId, {
          ...msg,
          fromUserId: userId,
        });
        return;
      }

      if (msg.type === 'chat:typing') {
        const groupId = typeof msg.groupId === 'string' ? msg.groupId.trim() : '';
        if (groupId) {
          if (!canEmitTypingIndicator(userId)) return;
          const membership = db
            .prepare(
              `SELECT gm.role, g.who_can_send
               FROM chat_group_members gm
               INNER JOIN chat_groups g ON g.id = gm.group_id
               WHERE gm.group_id = ? AND gm.user_id = ?`
            )
            .get(groupId, userId) as { role: string; who_can_send: string } | undefined;
          if (!membership) return;
          if (
            membership.who_can_send === 'admins' &&
            membership.role !== 'owner' &&
            membership.role !== 'admin'
          ) {
            return;
          }
          const members = db
            .prepare('SELECT user_id FROM chat_group_members WHERE group_id = ? AND user_id != ?')
            .all(groupId, userId) as Array<{ user_id: string }>;
          for (const m of members) {
            if (!isBlockedBetween(userId, m.user_id) && canEmitTypingIndicator(userId, m.user_id)) {
              sendToUser(m.user_id, {
                type: 'chat:typing',
                fromUserId: userId,
                groupId,
                isTyping: Boolean(msg.isTyping),
              });
            }
          }
          return;
        }
        const targetUserId = typeof msg.targetUserId === 'string' ? msg.targetUserId : '';
        if (!targetUserId || !canEmitTypingIndicator(userId, targetUserId)) {
          return;
        }
        sendToUser(targetUserId, {
          type: 'chat:typing',
          fromUserId: userId,
          isTyping: Boolean(msg.isTyping),
        });
      }
    });

    ws.on('close', () => {
      if (!authedUserId) return;
      const set = userSockets.get(authedUserId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(authedUserId);
          // Do NOT flip user offline immediately; track for 1-hour server-side grace expiry
          graceTrackedUsers.add(authedUserId);
        }
      }
    });
  });

  return wss;
}
