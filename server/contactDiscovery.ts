import crypto from 'node:crypto';
import {
  db,
  getPublicUserView,
  isBlockedBetween,
  isFriendOrSyncedContact,
  type UserRow,
} from './db.ts';
import { hashWithServerSecret, normalizeContactCandidates } from './security.ts';
import {
  applyPrivacyToPublicUser,
  evaluateAudienceForViewer,
  getPrivacySettings,
} from './privacy.ts';
import { createAppNotification } from './notifications.ts';
import { isUserOnline, sendToUser } from './ws.ts';

export interface ContactPreferences {
  autoContactSync: boolean;
  notifyContactJoined: boolean;
  notifyFriendLogin: boolean;
}

const DEFAULT_CONTACT_PREFS: ContactPreferences = {
  autoContactSync: true,
  notifyContactJoined: true,
  notifyFriendLogin: true,
};

export function ensureContactDiscoveryTables(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_contact_prefs (
      user_id TEXT PRIMARY KEY,
      auto_contact_sync INTEGER NOT NULL DEFAULT 1,
      notify_contact_joined INTEGER NOT NULL DEFAULT 1,
      notify_friend_login INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS user_login_events (
      user_id TEXT PRIMARY KEY,
      last_manual_logout_at INTEGER NOT NULL DEFAULT 0,
      last_login_notified_at INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS contact_join_notified (
      watcher_id TEXT NOT NULL,
      joined_user_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (watcher_id, joined_user_id),
      FOREIGN KEY (watcher_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (joined_user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS phone_match_hashes (
      owner_id TEXT NOT NULL,
      phone_hash TEXT NOT NULL,
      saved_name TEXT NOT NULL DEFAULT '',
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (owner_id, phone_hash),
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_phone_match_hash ON phone_match_hashes(phone_hash);
  `);
}

ensureContactDiscoveryTables();

export function hashPhoneForMatching(phoneE164: string): string {
  return hashWithServerSecret(`easycall-contact-phone-v1:${phoneE164}`);
}

export function getContactPreferences(userId: string): ContactPreferences {
  const row = db
    .prepare(
      `SELECT auto_contact_sync, notify_contact_joined, notify_friend_login
       FROM user_contact_prefs WHERE user_id = ?`
    )
    .get(userId) as
    | {
        auto_contact_sync: number;
        notify_contact_joined: number;
        notify_friend_login: number;
      }
    | undefined;

  if (!row) {
    return { ...DEFAULT_CONTACT_PREFS };
  }

  return {
    autoContactSync: Boolean(row.auto_contact_sync),
    notifyContactJoined: Boolean(row.notify_contact_joined),
    notifyFriendLogin: Boolean(row.notify_friend_login),
  };
}

export function updateContactPreferences(
  userId: string,
  patch: Partial<ContactPreferences>
): ContactPreferences {
  const current = getContactPreferences(userId);
  const next: ContactPreferences = {
    autoContactSync:
      typeof patch.autoContactSync === 'boolean' ? patch.autoContactSync : current.autoContactSync,
    notifyContactJoined:
      typeof patch.notifyContactJoined === 'boolean'
        ? patch.notifyContactJoined
        : current.notifyContactJoined,
    notifyFriendLogin:
      typeof patch.notifyFriendLogin === 'boolean'
        ? patch.notifyFriendLogin
        : current.notifyFriendLogin,
  };

  db.prepare(
    `INSERT INTO user_contact_prefs (
       user_id, auto_contact_sync, notify_contact_joined, notify_friend_login, updated_at
     ) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       auto_contact_sync = excluded.auto_contact_sync,
       notify_contact_joined = excluded.notify_contact_joined,
       notify_friend_login = excluded.notify_friend_login,
       updated_at = excluded.updated_at`
  ).run(
    userId,
    next.autoContactSync ? 1 : 0,
    next.notifyContactJoined ? 1 : 0,
    next.notifyFriendLogin ? 1 : 0,
    Date.now()
  );

  return next;
}

export function clearUserSyncedPhonebook(ownerId: string): void {
  db.prepare('DELETE FROM saved_phonebook_contacts WHERE owner_id = ?').run(ownerId);
  db.prepare('DELETE FROM phone_match_hashes WHERE owner_id = ?').run(ownerId);
  db.prepare('DELETE FROM synced_contacts WHERE owner_id = ?').run(ownerId);
}

export function matchAndSyncPhonebookContacts(
  ownerUser: UserRow,
  rawContacts: unknown[],
  rawNumbers: unknown[]
): {
  matches: Array<Record<string, unknown>>;
  storedPhonebookCount: number;
  disabledByPreference?: boolean;
} {
  const prefs = getContactPreferences(ownerUser.id);
  if (!prefs.autoContactSync) {
    return {
      matches: [],
      storedPhonebookCount: 0,
      disabledByPreference: true,
    };
  }

  const phoneToSavedName = new Map<string, string>();
  const ingestContact = (rawNum: unknown, rawName: unknown) => {
    if (typeof rawNum !== 'string') return;
    const savedName = typeof rawName === 'string' ? rawName.trim().slice(0, 60) : '';
    const candidates = normalizeContactCandidates(rawNum, ownerUser.country_code || '+1');
    for (const e164 of candidates) {
      if (e164 === ownerUser.phone_e164) continue;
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
  const saveHashStmt = db.prepare(
    `INSERT INTO phone_match_hashes (owner_id, phone_hash, saved_name, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(owner_id, phone_hash) DO UPDATE SET
       saved_name = CASE WHEN excluded.saved_name != '' THEN excluded.saved_name ELSE phone_match_hashes.saved_name END,
       updated_at = excluded.updated_at`
  );
  const lookupUserStmt = db.prepare(
    `SELECT * FROM users WHERE phone_e164 = ? AND discoverable_by_phone = 1 LIMIT 1`
  );
  const saveSyncedStmt = db.prepare(
    `INSERT INTO synced_contacts (owner_id, contact_user_id, saved_name, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(owner_id, contact_user_id) DO UPDATE SET
       saved_name = CASE WHEN excluded.saved_name != '' THEN excluded.saved_name ELSE synced_contacts.saved_name END`
  );

  const matched: Array<Record<string, unknown>> = [];
  const seenIds = new Set<string>();

  for (const [phone, savedName] of phoneToSavedName.entries()) {
    const phoneHash = hashPhoneForMatching(phone);
    savePhonebookStmt.run(ownerUser.id, phone, savedName, now);
    saveHashStmt.run(ownerUser.id, phoneHash, savedName, now);

    const target = lookupUserStmt.get(phone) as UserRow | undefined;
    if (
      target &&
      target.id !== ownerUser.id &&
      !seenIds.has(target.id) &&
      !isBlockedBetween(ownerUser.id, target.id)
    ) {
      seenIds.add(target.id);
      saveSyncedStmt.run(ownerUser.id, target.id, savedName, now);
      const basePub = getPublicUserView(target, true);
      const maskedPub = applyPrivacyToPublicUser(ownerUser.id, target, basePub, isUserOnline);
      const finalName = savedName || maskedPub.displayName;
      matched.push({
        ...maskedPub,
        displayName: finalName,
        ...(savedName ? { savedName, profileName: maskedPub.displayName } : {}),
        isFriend: true,
        requestStatus: 'accepted',
      });
    }
  }

  if (matched.length > 0) {
    sendToUser(ownerUser.id, { type: 'friends:refresh' });
    sendToUser(ownerUser.id, { type: 'stories:refresh' });
  }

  return {
    matches: matched,
    storedPhonebookCount: phoneToSavedName.size,
  };
}

export function syncPhonebookWatchersForUser(
  targetUser: UserRow,
  options: { isNewRegistration: boolean }
): number {
  if (!targetUser.discoverable_by_phone) return 0;

  const phoneHash = hashPhoneForMatching(targetUser.phone_e164);
  const watcherMap = new Map<string, string>();

  const phonebookWatchers = db
    .prepare(`SELECT owner_id, saved_name FROM saved_phonebook_contacts WHERE phone_e164 = ?`)
    .all(targetUser.phone_e164) as Array<{ owner_id: string; saved_name: string }>;
  for (const w of phonebookWatchers) {
    if (w.owner_id) {
      watcherMap.set(w.owner_id, (w.saved_name || '').trim());
    }
  }

  const hashWatchers = db
    .prepare(`SELECT owner_id, saved_name FROM phone_match_hashes WHERE phone_hash = ?`)
    .all(phoneHash) as Array<{ owner_id: string; saved_name: string }>;
  for (const w of hashWatchers) {
    if (w.owner_id && !watcherMap.get(w.owner_id)) {
      watcherMap.set(w.owner_id, (w.saved_name || '').trim());
    }
  }

  if (watcherMap.size === 0) return 0;

  const now = Date.now();
  const insertSyncedStmt = db.prepare(
    `INSERT OR IGNORE INTO synced_contacts (owner_id, contact_user_id, saved_name, created_at)
     VALUES (?, ?, ?, ?)`
  );
  const updateSavedNameStmt = db.prepare(
    `UPDATE synced_contacts SET saved_name = ? WHERE owner_id = ? AND contact_user_id = ? AND saved_name = ''`
  );
  const checkJoinNotifiedStmt = db.prepare(
    `SELECT 1 FROM contact_join_notified WHERE watcher_id = ? AND joined_user_id = ? LIMIT 1`
  );
  const checkExistingNotifStmt = db.prepare(
    `SELECT 1 FROM notifications WHERE user_id = ? AND related_user_id = ? AND type = 'contact_joined' LIMIT 1`
  );
  const insertJoinNotifiedStmt = db.prepare(
    `INSERT OR IGNORE INTO contact_join_notified (watcher_id, joined_user_id, created_at)
     VALUES (?, ?, ?)`
  );

  let notifiedCount = 0;

  for (const [ownerId, savedName] of watcherMap.entries()) {
    if (!ownerId || ownerId === targetUser.id) continue;
    if (isBlockedBetween(ownerId, targetUser.id)) continue;

    const watcherPrefs = getContactPreferences(ownerId);
    if (!watcherPrefs.autoContactSync) continue;

    const syncRes = insertSyncedStmt.run(ownerId, targetUser.id, savedName, now);
    if (Number(syncRes.changes) === 0 && savedName) {
      updateSavedNameStmt.run(savedName, ownerId, targetUser.id);
    }

    if (options.isNewRegistration && watcherPrefs.notifyContactJoined) {
      const alreadyTracked = Boolean(checkJoinNotifiedStmt.get(ownerId, targetUser.id));
      const alreadyHasNotif = Boolean(checkExistingNotifStmt.get(ownerId, targetUser.id));
      if (!alreadyTracked && !alreadyHasNotif) {
        const label = savedName || targetUser.display_name || targetUser.phone_e164;
        insertJoinNotifiedStmt.run(ownerId, targetUser.id, now);
        createAppNotification({
          userId: ownerId,
          type: 'contact_joined',
          category: 'account',
          title: 'Contact joined Easy Call',
          body: `Your contact ${label} has joined Easy Call!`,
          relatedUserId: targetUser.id,
          avatarUrl: targetUser.avatar_id ? `/api/uploads/${targetUser.avatar_id}` : null,
          senderName: label,
          dedupKey: `contact_joined:${ownerId}:${targetUser.id}`,
          meta: { targetType: 'profile', targetId: targetUser.id },
          createdAt: now,
        });
        notifiedCount += 1;
      }
    }

    sendToUser(ownerId, { type: 'friends:refresh' });
    sendToUser(ownerId, { type: 'stories:refresh' });
  }

  return notifiedCount;
}

export function recordManualLogout(userId: string): void {
  if (!userId) return;
  const now = Date.now();
  db.prepare(
    `INSERT INTO user_login_events (user_id, last_manual_logout_at, last_login_notified_at)
     VALUES (?, ?, 0)
     ON CONFLICT(user_id) DO UPDATE SET
       last_manual_logout_at = excluded.last_manual_logout_at`
  ).run(userId, now);
}

export function notifyFriendsOnManualLogin(user: UserRow): number {
  const loginState = db
    .prepare(
      `SELECT last_manual_logout_at, last_login_notified_at
       FROM user_login_events WHERE user_id = ?`
    )
    .get(user.id) as
    | { last_manual_logout_at: number; last_login_notified_at: number }
    | undefined;

  if (
    !loginState ||
    loginState.last_manual_logout_at <= 0 ||
    loginState.last_manual_logout_at <= loginState.last_login_notified_at
  ) {
    return 0;
  }

  const now = Date.now();
  // Consume the manual logout flag immediately so repeated refreshes or duplicate calls cannot re-fire
  db.prepare(
    `INSERT INTO user_login_events (user_id, last_manual_logout_at, last_login_notified_at)
     VALUES (?, 0, ?)
     ON CONFLICT(user_id) DO UPDATE SET
       last_manual_logout_at = 0,
       last_login_notified_at = excluded.last_login_notified_at`
  ).run(user.id, now);

  if (!user.show_online_status) {
    return 0;
  }

  const recipientIds = new Set<string>();

  const friendRows = db
    .prepare(
      `SELECT CASE WHEN user_a = ? THEN user_b ELSE user_a END AS peer_id
       FROM friendships WHERE user_a = ? OR user_b = ?`
    )
    .all(user.id, user.id, user.id) as Array<{ peer_id: string }>;
  for (const r of friendRows) {
    if (r.peer_id && r.peer_id !== user.id) recipientIds.add(r.peer_id);
  }

  if (user.discoverable_by_phone) {
    const syncWatcherRows = db
      .prepare(`SELECT owner_id AS peer_id FROM synced_contacts WHERE contact_user_id = ?`)
      .all(user.id) as Array<{ peer_id: string }>;
    for (const r of syncWatcherRows) {
      if (r.peer_id && r.peer_id !== user.id) recipientIds.add(r.peer_id);
    }
  }

  if (recipientIds.size === 0) return 0;

  const savedNameStmt = db.prepare(
    `SELECT saved_name FROM synced_contacts WHERE owner_id = ? AND contact_user_id = ? LIMIT 1`
  );
  const savedPhoneNameStmt = db.prepare(
    `SELECT saved_name FROM saved_phonebook_contacts WHERE owner_id = ? AND phone_e164 = ? LIMIT 1`
  );
  const unreadFriendLoginStmt = db.prepare(
    `SELECT 1 FROM notifications
     WHERE user_id = ? AND related_user_id = ? AND type = 'friend_login' AND is_read = 0
     LIMIT 1`
  );

  let sentCount = 0;
  const senderPrivacy = getPrivacySettings(user.id);

  for (const rid of recipientIds) {
    if (isBlockedBetween(rid, user.id)) continue;
    if (
      !evaluateAudienceForViewer(user.id, rid, 'online_status', senderPrivacy.onlineStatusMode)
    ) {
      continue;
    }
    const recipientPrefs = getContactPreferences(rid);
    if (!recipientPrefs.notifyFriendLogin) continue;
    if (unreadFriendLoginStmt.get(rid, user.id)) continue;

    const syncedRow = savedNameStmt.get(rid, user.id) as { saved_name?: string } | undefined;
    const phoneRow = savedPhoneNameStmt.get(rid, user.phone_e164) as
      | { saved_name?: string }
      | undefined;
    const label =
      (syncedRow?.saved_name || '').trim() ||
      (phoneRow?.saved_name || '').trim() ||
      user.display_name ||
      user.phone_e164;

    createAppNotification({
      userId: rid,
      type: 'friend_login',
      category: 'account',
      title: 'Friend on Easy Call',
      body: `${label} is now on Easy Call!`,
      relatedUserId: user.id,
      avatarUrl: user.avatar_id ? `/api/uploads/${user.avatar_id}` : null,
      senderName: label,
      meta: { targetType: 'profile', targetId: user.id },
      createdAt: now,
    });
    sentCount += 1;
  }

  return sentCount;
}

export function resolveContactProfileForViewer(viewerId: string, targetUserId: string) {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetUserId) as
    | UserRow
    | undefined;
  if (!target || target.id === viewerId || isBlockedBetween(viewerId, target.id)) {
    return null;
  }

  const friend = isFriendOrSyncedContact(viewerId, target.id);
  const includePhone = friend || Boolean(target.discoverable_by_phone);
  const base = getPublicUserView(target, includePhone);

  const syncedRow = db
    .prepare(`SELECT saved_name FROM synced_contacts WHERE owner_id = ? AND contact_user_id = ?`)
    .get(viewerId, target.id) as { saved_name?: string } | undefined;
  const phoneRow = db
    .prepare(`SELECT saved_name FROM saved_phonebook_contacts WHERE owner_id = ? AND phone_e164 = ?`)
    .get(viewerId, target.phone_e164) as { saved_name?: string } | undefined;

  const savedName =
    (syncedRow?.saved_name || '').trim() || (phoneRow?.saved_name || '').trim() || '';

  const pendingOut =
    !friend &&
    Boolean(
      db
        .prepare(
          `SELECT 1 FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`
        )
        .get(viewerId, target.id)
    );
  const pendingIn =
    !friend &&
    Boolean(
      db
        .prepare(
          `SELECT 1 FROM friend_requests WHERE from_user_id = ? AND to_user_id = ? AND status = 'pending'`
        )
        .get(target.id, viewerId)
    );

  const maskedBase = applyPrivacyToPublicUser(viewerId, target, base, isUserOnline);

  return {
    ...maskedBase,
    displayName: savedName || maskedBase.displayName,
    ...(savedName ? { savedName, profileName: maskedBase.displayName } : {}),
    isFriend: friend,
    requestStatus: friend
      ? 'accepted'
      : pendingOut
        ? 'outgoing_pending'
        : pendingIn
          ? 'incoming_pending'
          : 'none',
  };
}

export function resolveContactProfileByUsernameForViewer(viewerId: string, rawUsername: string) {
  const clean = rawUsername.trim().replace(/^@+/, '').toLowerCase();
  if (!clean) return null;
  const target = db
    .prepare('SELECT * FROM users WHERE lower(username) = ? LIMIT 1')
    .get(clean) as UserRow | undefined;
  if (!target) return null;
  if (target.id === viewerId) {
    // Allow resolving own profile preview via shared link with full self view masked as needed on client
    const base = getPublicUserView(target, true);
    return {
      ...base,
      online: isUserOnline(target.id),
      showOnlineStatus: Boolean(target.show_online_status),
      isFriend: false,
      isSelf: true,
      requestStatus: 'none' as const,
    };
  }
  return resolveContactProfileForViewer(viewerId, target.id);
}
