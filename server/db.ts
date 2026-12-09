import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
export const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
export const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

const DB_PATH = path.resolve(DATA_DIR, 'easycall.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    phone_e164 TEXT NOT NULL UNIQUE,
    country_iso TEXT NOT NULL DEFAULT 'US',
    country_code TEXT NOT NULL DEFAULT '+1',
    display_name TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    avatar_id TEXT,
    language TEXT NOT NULL DEFAULT 'en',
    qr_token TEXT NOT NULL UNIQUE,
    discoverable_by_phone INTEGER NOT NULL DEFAULT 1,
    discoverable_by_name INTEGER NOT NULL DEFAULT 1,
    show_online_status INTEGER NOT NULL DEFAULT 1,
    data_saver INTEGER NOT NULL DEFAULT 0,
    recovery_pin_hash TEXT,
    created_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS otp_challenges (
    id TEXT PRIMARY KEY,
    phone_e164 TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    user_agent TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS friend_requests (
    id TEXT PRIMARY KEY,
    from_user_id TEXT NOT NULL,
    to_user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE(from_user_id, to_user_id),
    FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS friendships (
    user_a TEXT NOT NULL,
    user_b TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_a, user_b),
    FOREIGN KEY (user_a) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (user_b) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS blocks (
    blocker_id TEXT NOT NULL,
    blocked_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (blocker_id, blocked_id),
    FOREIGN KEY (blocker_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (blocked_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    reporter_id TEXT NOT NULL,
    reported_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    details TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (reported_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS call_records (
    id TEXT PRIMARY KEY,
    caller_id TEXT NOT NULL,
    callee_id TEXT NOT NULL,
    call_type TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    answered_at INTEGER,
    ended_at INTEGER,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    hidden_for_caller INTEGER NOT NULL DEFAULT 0,
    hidden_for_callee INTEGER NOT NULL DEFAULT 0,
    callee_seen INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (caller_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (callee_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS synced_contacts (
    owner_id TEXT NOT NULL,
    contact_user_id TEXT NOT NULL,
    saved_name TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, contact_user_id),
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (contact_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS saved_phonebook_contacts (
    owner_id TEXT NOT NULL,
    phone_e164 TEXT NOT NULL,
    saved_name TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, phone_e164),
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL,
    receiver_id TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    image_id TEXT,
    status TEXT NOT NULL DEFAULT 'sent',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (receiver_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    related_user_id TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS uploads (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_name TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'avatar',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS device_tokens (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    token TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE(user_id, token),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS admin_sessions (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS revoked_tokens (
    token_hash TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS deleted_users (
    user_id TEXT PRIMARY KEY,
    deleted_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    author_id TEXT NOT NULL,
    media_type TEXT NOT NULL,
    text_content TEXT NOT NULL DEFAULT '',
    bg_style TEXT NOT NULL DEFAULT '#1D8BF1',
    text_color TEXT NOT NULL DEFAULT '#FFFFFF',
    font_style TEXT NOT NULL DEFAULT 'modern',
    text_size TEXT NOT NULL DEFAULT 'medium',
    media_upload_id TEXT,
    duration_sec INTEGER NOT NULL DEFAULT 0,
    visibility TEXT NOT NULL DEFAULT 'friends',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS story_views (
    story_id TEXT NOT NULL,
    viewer_id TEXT NOT NULL,
    viewed_at INTEGER NOT NULL,
    PRIMARY KEY (story_id, viewer_id),
    FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
    FOREIGN KEY (viewer_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS story_reactions (
    story_id TEXT NOT NULL,
    reactor_id TEXT NOT NULL,
    reaction TEXT NOT NULL DEFAULT 'heart',
    reacted_at INTEGER NOT NULL,
    PRIMARY KEY (story_id, reactor_id),
    FOREIGN KEY (story_id) REFERENCES stories(id) ON DELETE CASCADE,
    FOREIGN KEY (reactor_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    creator_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_group_members (
    group_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, user_id),
    FOREIGN KEY (group_id) REFERENCES chat_groups(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_otp_phone ON otp_challenges(phone_e164);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_fr_to ON friend_requests(to_user_id, status);
  CREATE INDEX IF NOT EXISTS idx_fr_from ON friend_requests(from_user_id, status);
  CREATE INDEX IF NOT EXISTS idx_calls_caller ON call_records(caller_id, started_at DESC);
  CREATE INDEX IF NOT EXISTS idx_calls_callee ON call_records(callee_id, started_at DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, receiver_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_group_members_user ON chat_group_members(user_id);
  CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_stories_author_exp ON stories(author_id, expires_at DESC);
  CREATE INDEX IF NOT EXISTS idx_story_reactions_story ON story_reactions(story_id);
  CREATE INDEX IF NOT EXISTS idx_phonebook_phone ON saved_phonebook_contacts(phone_e164);
`);

try {
  const cols = db.prepare('PRAGMA table_info(call_records)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'callee_seen')) {
    db.exec('ALTER TABLE call_records ADD COLUMN callee_seen INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE call_records SET callee_seen = 1');
  }
} catch {
  // Ignore migration if already applied
}

try {
  const storyCols = db.prepare('PRAGMA table_info(stories)').all() as Array<{ name: string }>;
  if (!storyCols.some((c) => c.name === 'text_color')) {
    db.exec("ALTER TABLE stories ADD COLUMN text_color TEXT NOT NULL DEFAULT '#FFFFFF'");
  }
  if (!storyCols.some((c) => c.name === 'font_style')) {
    db.exec("ALTER TABLE stories ADD COLUMN font_style TEXT NOT NULL DEFAULT 'modern'");
  }
  if (!storyCols.some((c) => c.name === 'text_size')) {
    db.exec("ALTER TABLE stories ADD COLUMN text_size TEXT NOT NULL DEFAULT 'medium'");
  }
} catch {
  // Ignore migration if already applied
}

try {
  const msgCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
  if (!msgCols.some((c) => c.name === 'group_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN group_id TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_id, created_at)');
} catch {
  // Ignore migration if already applied
}

try {
  const reportCols = db.prepare('PRAGMA table_info(reports)').all() as Array<{ name: string }>;
  if (!reportCols.some((c) => c.name === 'story_id')) {
    db.exec('ALTER TABLE reports ADD COLUMN story_id TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_reports_story ON reports(story_id)');
} catch {
  // Ignore migration if already applied
}

try {
  const syncCols = db.prepare('PRAGMA table_info(synced_contacts)').all() as Array<{ name: string }>;
  if (!syncCols.some((c) => c.name === 'saved_name')) {
    db.exec("ALTER TABLE synced_contacts ADD COLUMN saved_name TEXT NOT NULL DEFAULT ''");
  }
} catch {
  // Ignore migration if already applied
}

// Phase 2 Real-Time Messaging additive tables & columns (existing rows preserved intact)
db.exec(`
  CREATE TABLE IF NOT EXISTS message_hidden (
    message_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    hidden_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id),
    FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS message_reactions (
    message_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id),
    FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_preferences (
    owner_id TEXT NOT NULL,
    peer_id TEXT NOT NULL,
    is_pinned INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    is_muted INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, peer_id),
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (peer_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_message_reactions_msg ON message_reactions(message_id);
  CREATE INDEX IF NOT EXISTS idx_message_hidden_user ON message_hidden(user_id, message_id);
  CREATE INDEX IF NOT EXISTS idx_chat_prefs_owner ON chat_preferences(owner_id);
`);

try {
  const msgCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
  const colNames = new Set(msgCols.map((c) => c.name));
  if (!colNames.has('client_msg_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN client_msg_id TEXT');
  }
  if (!colNames.has('msg_type')) {
    db.exec("ALTER TABLE messages ADD COLUMN msg_type TEXT NOT NULL DEFAULT 'text'");
  }
  if (!colNames.has('media_upload_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_upload_id TEXT');
  }
  if (!colNames.has('media_mime')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_mime TEXT');
  }
  if (!colNames.has('media_name')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_name TEXT');
  }
  if (!colNames.has('media_size')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_size INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('media_duration_sec')) {
    db.exec('ALTER TABLE messages ADD COLUMN media_duration_sec REAL NOT NULL DEFAULT 0');
  }
  if (!colNames.has('reply_to_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN reply_to_id TEXT');
  }
  if (!colNames.has('forwarded_from_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN forwarded_from_id TEXT');
  }
  if (!colNames.has('edited_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN edited_at INTEGER');
  }
  if (!colNames.has('deleted_for_everyone_at')) {
    db.exec('ALTER TABLE messages ADD COLUMN deleted_for_everyone_at INTEGER');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client_msg ON messages(sender_id, client_msg_id) WHERE client_msg_id IS NOT NULL'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_messages_receiver_status ON messages(receiver_id, status, group_id)'
  );
} catch {
  // Ignore migration if already applied
}

// Phase 3 Complete Groups & Group Messaging additive schema (existing data preserved intact)
db.exec(`
  CREATE TABLE IF NOT EXISTS group_invitations (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL,
    inviter_id TEXT NOT NULL,
    invitee_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    responded_at INTEGER,
    FOREIGN KEY (group_id) REFERENCES chat_groups(id) ON DELETE CASCADE,
    FOREIGN KEY (inviter_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (invitee_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS group_pinned_messages (
    group_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    pinned_by TEXT NOT NULL,
    pinned_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, message_id),
    FOREIGN KEY (group_id) REFERENCES chat_groups(id) ON DELETE CASCADE,
    FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
    FOREIGN KEY (pinned_by) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_group_invitations_invitee ON group_invitations(invitee_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_group_invitations_group ON group_invitations(group_id, status);
  CREATE INDEX IF NOT EXISTS idx_group_pinned_at ON group_pinned_messages(group_id, pinned_at DESC);
`);

try {
  const groupCols = db.prepare('PRAGMA table_info(chat_groups)').all() as Array<{ name: string }>;
  const gNames = new Set(groupCols.map((c) => c.name));
  if (!gNames.has('description')) {
    db.exec("ALTER TABLE chat_groups ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
  if (!gNames.has('avatar_id')) {
    db.exec('ALTER TABLE chat_groups ADD COLUMN avatar_id TEXT');
  }
  if (!gNames.has('who_can_send')) {
    db.exec("ALTER TABLE chat_groups ADD COLUMN who_can_send TEXT NOT NULL DEFAULT 'all'");
  }
  if (!gNames.has('who_can_edit_info')) {
    db.exec("ALTER TABLE chat_groups ADD COLUMN who_can_edit_info TEXT NOT NULL DEFAULT 'admins'");
  }
  if (!gNames.has('who_can_add_members')) {
    db.exec("ALTER TABLE chat_groups ADD COLUMN who_can_add_members TEXT NOT NULL DEFAULT 'admins'");
  }
  if (!gNames.has('who_can_invite')) {
    db.exec("ALTER TABLE chat_groups ADD COLUMN who_can_invite TEXT NOT NULL DEFAULT 'admins'");
  }
  if (!gNames.has('who_can_send_media')) {
    db.exec("ALTER TABLE chat_groups ADD COLUMN who_can_send_media TEXT NOT NULL DEFAULT 'all'");
  }
  if (!gNames.has('invite_token')) {
    db.exec('ALTER TABLE chat_groups ADD COLUMN invite_token TEXT');
  }
  if (!gNames.has('invite_revoked_at')) {
    db.exec('ALTER TABLE chat_groups ADD COLUMN invite_revoked_at INTEGER');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_chat_groups_invite_token ON chat_groups(invite_token) WHERE invite_token IS NOT NULL'
  );
} catch {
  // Ignore migration if already applied
}

try {
  const gmCols = db.prepare('PRAGMA table_info(chat_group_members)').all() as Array<{ name: string }>;
  const gmNames = new Set(gmCols.map((c) => c.name));
  if (!gmNames.has('role')) {
    db.exec("ALTER TABLE chat_group_members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'");
    db.exec(
      `UPDATE chat_group_members
       SET role = 'owner'
       WHERE EXISTS (
         SELECT 1 FROM chat_groups g WHERE g.id = chat_group_members.group_id AND g.creator_id = chat_group_members.user_id
       )`
    );
  }
  if (!gmNames.has('muted')) {
    db.exec('ALTER TABLE chat_group_members ADD COLUMN muted INTEGER NOT NULL DEFAULT 0');
  }
  if (!gmNames.has('notify_mode')) {
    db.exec("ALTER TABLE chat_group_members ADD COLUMN notify_mode TEXT NOT NULL DEFAULT 'all'");
  }
  if (!gmNames.has('last_read_at')) {
    db.exec('ALTER TABLE chat_group_members ADD COLUMN last_read_at INTEGER NOT NULL DEFAULT 0');
  }
  if (!gmNames.has('added_by')) {
    db.exec('ALTER TABLE chat_group_members ADD COLUMN added_by TEXT');
  }
} catch {
  // Ignore migration if already applied
}

try {
  const reportCols = db.prepare('PRAGMA table_info(reports)').all() as Array<{ name: string }>;
  if (!reportCols.some((c) => c.name === 'group_id')) {
    db.exec('ALTER TABLE reports ADD COLUMN group_id TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_reports_group ON reports(group_id)');
} catch {
  // Ignore migration if already applied
}

try {
  const notifCols = db.prepare('PRAGMA table_info(notifications)').all() as Array<{ name: string }>;
  if (!notifCols.some((c) => c.name === 'group_id')) {
    db.exec('ALTER TABLE notifications ADD COLUMN group_id TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_group ON notifications(group_id)');
} catch {
  // Ignore migration if already applied
}

try {
  const msgCols = db.prepare('PRAGMA table_info(messages)').all() as Array<{ name: string }>;
  if (!msgCols.some((c) => c.name === 'system_event')) {
    db.exec('ALTER TABLE messages ADD COLUMN system_event TEXT');
  }
} catch {
  // Ignore migration if already applied
}

// Phase 4 Device Management & Advanced Account Security additive schema
db.exec(`
  CREATE TABLE IF NOT EXISTS revoked_sessions (
    session_id TEXT PRIMARY KEY,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_security_settings (
    user_id TEXT PRIMARY KEY,
    app_passcode_hash TEXT,
    app_passcode_length INTEGER NOT NULL DEFAULT 4,
    auto_lock_seconds INTEGER NOT NULL DEFAULT 60,
    lock_on_minimize INTEGER NOT NULL DEFAULT 1,
    lock_on_screen_off INTEGER NOT NULL DEFAULT 1,
    biometric_enabled INTEGER NOT NULL DEFAULT 0,
    new_device_alerts INTEGER NOT NULL DEFAULT 1,
    passcode_failed_attempts INTEGER NOT NULL DEFAULT 0,
    passcode_locked_until INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS biometric_credentials (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    public_key_spki TEXT NOT NULL,
    alg INTEGER NOT NULL DEFAULT -7,
    device_label TEXT NOT NULL DEFAULT '',
    sign_count INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS webauthn_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    challenge TEXT NOT NULL,
    purpose TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_biometric_creds_user ON biometric_credentials(user_id);
  CREATE INDEX IF NOT EXISTS idx_webauthn_challenges_user ON webauthn_challenges(user_id, created_at DESC);
`);

try {
  const sessCols = db.prepare('PRAGMA table_info(sessions)').all() as Array<{ name: string }>;
  const sNames = new Set(sessCols.map((c) => c.name));
  if (!sNames.has('id')) {
    db.exec('ALTER TABLE sessions ADD COLUMN id TEXT');
    db.exec(`UPDATE sessions SET id = lower(hex(randomblob(16))) WHERE id IS NULL`);
  }
  if (!sNames.has('last_active_at')) {
    db.exec('ALTER TABLE sessions ADD COLUMN last_active_at INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE sessions SET last_active_at = created_at WHERE last_active_at = 0');
  }
  if (!sNames.has('revoked_at')) {
    db.exec('ALTER TABLE sessions ADD COLUMN revoked_at INTEGER');
  }
  if (!sNames.has('device_name')) {
    db.exec("ALTER TABLE sessions ADD COLUMN device_name TEXT NOT NULL DEFAULT ''");
  }
  if (!sNames.has('device_model')) {
    db.exec("ALTER TABLE sessions ADD COLUMN device_model TEXT NOT NULL DEFAULT ''");
  }
  if (!sNames.has('os_name')) {
    db.exec("ALTER TABLE sessions ADD COLUMN os_name TEXT NOT NULL DEFAULT ''");
  }
  if (!sNames.has('client_type')) {
    db.exec("ALTER TABLE sessions ADD COLUMN client_type TEXT NOT NULL DEFAULT 'web'");
  }
  if (!sNames.has('location_label')) {
    db.exec("ALTER TABLE sessions ADD COLUMN location_label TEXT NOT NULL DEFAULT ''");
  }
  if (!sNames.has('device_fingerprint')) {
    db.exec("ALTER TABLE sessions ADD COLUMN device_fingerprint TEXT NOT NULL DEFAULT ''");
  }
  if (!sNames.has('is_new_device')) {
    db.exec('ALTER TABLE sessions ADD COLUMN is_new_device INTEGER NOT NULL DEFAULT 0');
  }
  if (!sNames.has('prev_token_hash')) {
    db.exec('ALTER TABLE sessions ADD COLUMN prev_token_hash TEXT');
  }
  if (!sNames.has('rotated_at')) {
    db.exec('ALTER TABLE sessions ADD COLUMN rotated_at INTEGER NOT NULL DEFAULT 0');
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_id ON sessions(id) WHERE id IS NOT NULL'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions(user_id, revoked_at, last_active_at DESC)'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_sessions_prev_token ON sessions(prev_token_hash) WHERE prev_token_hash IS NOT NULL'
  );
} catch {
  // Ignore migration if already applied
}

try {
  const notifCols = db.prepare('PRAGMA table_info(notifications)').all() as Array<{ name: string }>;
  if (!notifCols.some((c) => c.name === 'session_id')) {
    db.exec('ALTER TABLE notifications ADD COLUMN session_id TEXT');
  }
} catch {
  // Ignore migration if already applied
}

// Phase 5 Family Guard & Family Safety System additive schema
db.exec(`
  CREATE TABLE IF NOT EXISTS family_groups (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS family_members (
    family_id TEXT NOT NULL,
    user_id TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'member',
    joined_at INTEGER NOT NULL,
    invited_by TEXT,
    consent_share_device_count INTEGER NOT NULL DEFAULT 0,
    consent_share_security_review INTEGER NOT NULL DEFAULT 0,
    consent_new_device_alerts INTEGER NOT NULL DEFAULT 0,
    consent_suspicious_login_alerts INTEGER NOT NULL DEFAULT 0,
    consent_security_changes INTEGER NOT NULL DEFAULT 0,
    consent_security_reminders INTEGER NOT NULL DEFAULT 1,
    consent_recovery_guidance INTEGER NOT NULL DEFAULT 0,
    consent_updated_at INTEGER NOT NULL DEFAULT 0,
    last_security_review_at INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (family_id, user_id),
    FOREIGN KEY (family_id) REFERENCES family_groups(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS family_invitations (
    id TEXT PRIMARY KEY,
    family_id TEXT NOT NULL,
    inviter_id TEXT NOT NULL,
    invitee_id TEXT NOT NULL,
    proposed_role TEXT NOT NULL DEFAULT 'member',
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    responded_at INTEGER,
    FOREIGN KEY (family_id) REFERENCES family_groups(id) ON DELETE CASCADE,
    FOREIGN KEY (inviter_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (invitee_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS family_alerts (
    id TEXT PRIMARY KEY,
    family_id TEXT,
    recipient_user_id TEXT NOT NULL,
    subject_user_id TEXT,
    category TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    dedup_key TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS family_activity_logs (
    id TEXT PRIMARY KEY,
    family_id TEXT NOT NULL,
    actor_user_id TEXT NOT NULL,
    target_user_id TEXT,
    action TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (family_id) REFERENCES family_groups(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS family_notification_prefs (
    user_id TEXT PRIMARY KEY,
    notify_invitations INTEGER NOT NULL DEFAULT 1,
    notify_membership_changes INTEGER NOT NULL DEFAULT 1,
    notify_security_alerts INTEGER NOT NULL DEFAULT 1,
    notify_permission_changes INTEGER NOT NULL DEFAULT 1,
    notify_reminders INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_family_members_family ON family_members(family_id, role);
  CREATE INDEX IF NOT EXISTS idx_family_invites_invitee ON family_invitations(invitee_id, status, expires_at DESC);
  CREATE INDEX IF NOT EXISTS idx_family_invites_family ON family_invitations(family_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_family_alerts_recipient ON family_alerts(recipient_user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_family_alerts_dedup ON family_alerts(recipient_user_id, dedup_key, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_family_activity_family ON family_activity_logs(family_id, created_at DESC);
`);

try {
  const reportCols = db.prepare('PRAGMA table_info(reports)').all() as Array<{ name: string }>;
  if (!reportCols.some((c) => c.name === 'family_invitation_id')) {
    db.exec('ALTER TABLE reports ADD COLUMN family_invitation_id TEXT');
  }
} catch {
  // Ignore migration if already applied
}

db.exec(`
  CREATE TABLE IF NOT EXISTS user_privacy_settings (
    user_id TEXT PRIMARY KEY,
    last_seen_mode TEXT NOT NULL DEFAULT 'everyone',
    online_status_mode TEXT NOT NULL DEFAULT 'everyone',
    profile_photo_mode TEXT NOT NULL DEFAULT 'everyone',
    about_mode TEXT NOT NULL DEFAULT 'everyone',
    read_receipts_enabled INTEGER NOT NULL DEFAULT 1,
    typing_indicator_enabled INTEGER NOT NULL DEFAULT 1,
    group_add_mode TEXT NOT NULL DEFAULT 'everyone',
    call_privacy_mode TEXT NOT NULL DEFAULT 'everyone',
    allow_unknown_callers INTEGER NOT NULL DEFAULT 1,
    call_notification_privacy TEXT NOT NULL DEFAULT 'full',
    show_message_previews INTEGER NOT NULL DEFAULT 1,
    media_visibility INTEGER NOT NULL DEFAULT 1,
    hide_hidden_chat_previews INTEGER NOT NULL DEFAULT 1,
    privacy_change_alerts INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS privacy_exceptions (
    owner_id TEXT NOT NULL,
    category TEXT NOT NULL,
    target_user_id TEXT NOT NULL,
    rule TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (owner_id, category, target_user_id),
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (target_user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS hidden_chat_unlocks (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_privacy_exceptions_owner_cat ON privacy_exceptions(owner_id, category);
  CREATE INDEX IF NOT EXISTS idx_hidden_chat_unlocks_user ON hidden_chat_unlocks(user_id, expires_at DESC);
`);

try {
  const prefCols = db.prepare('PRAGMA table_info(chat_preferences)').all() as Array<{ name: string }>;
  const colNames = new Set(prefCols.map((c) => c.name));
  if (!colNames.has('is_hidden')) {
    db.exec('ALTER TABLE chat_preferences ADD COLUMN is_hidden INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('hidden_at')) {
    db.exec('ALTER TABLE chat_preferences ADD COLUMN hidden_at INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('hide_previews')) {
    db.exec('ALTER TABLE chat_preferences ADD COLUMN hide_previews INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('screenshot_protection')) {
    db.exec('ALTER TABLE chat_preferences ADD COLUMN screenshot_protection INTEGER NOT NULL DEFAULT 0');
  }
  if (!colNames.has('last_read_at')) {
    db.exec('ALTER TABLE chat_preferences ADD COLUMN last_read_at INTEGER NOT NULL DEFAULT 0');
  }
} catch {
  // Ignore migration if already applied
}

// Phase 7 Smart Notifications & Alert Management additive schema (existing data preserved intact)
db.exec(`
  CREATE TABLE IF NOT EXISTS user_notification_settings (
    user_id TEXT PRIMARY KEY,
    messages_enabled INTEGER NOT NULL DEFAULT 1,
    message_sound TEXT NOT NULL DEFAULT 'default',
    message_vibration INTEGER NOT NULL DEFAULT 1,
    message_preview_mode TEXT NOT NULL DEFAULT 'full',
    groups_enabled INTEGER NOT NULL DEFAULT 1,
    group_sound TEXT NOT NULL DEFAULT 'default',
    group_vibration INTEGER NOT NULL DEFAULT 1,
    group_mentions_only INTEGER NOT NULL DEFAULT 0,
    group_mention_alerts INTEGER NOT NULL DEFAULT 1,
    call_vibration INTEGER NOT NULL DEFAULT 1,
    missed_call_notifications INTEGER NOT NULL DEFAULT 1,
    account_security_alerts INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);

try {
  const notifCols = db.prepare('PRAGMA table_info(notifications)').all() as Array<{ name: string }>;
  const nNames = new Set(notifCols.map((c) => c.name));
  if (!nNames.has('category')) {
    db.exec("ALTER TABLE notifications ADD COLUMN category TEXT NOT NULL DEFAULT 'account'");
    db.exec(`
      UPDATE notifications SET category = CASE
        WHEN type = 'missed_call' THEN 'missed_calls'
        WHEN type LIKE 'group_%' THEN 'groups'
        WHEN type LIKE 'family_%' THEN 'family_guard'
        WHEN type IN ('security', 'privacy_alert') OR type LIKE 'security_%' THEN 'security'
        WHEN type IN ('chat_voice') THEN 'voice_messages'
        WHEN type IN ('chat_message', 'chat_media') THEN 'messages'
        ELSE 'account'
      END
    `);
  }
  if (!nNames.has('dedup_key')) {
    db.exec('ALTER TABLE notifications ADD COLUMN dedup_key TEXT');
  }
  if (!nNames.has('avatar_url')) {
    db.exec('ALTER TABLE notifications ADD COLUMN avatar_url TEXT');
  }
  if (!nNames.has('sender_name')) {
    db.exec('ALTER TABLE notifications ADD COLUMN sender_name TEXT');
  }
  if (!nNames.has('meta_json')) {
    db.exec("ALTER TABLE notifications ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}'");
  }
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedup ON notifications(user_id, dedup_key) WHERE dedup_key IS NOT NULL'
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS idx_notifications_category ON notifications(user_id, category, is_read, created_at DESC)'
  );
} catch {
  // Ignore migration if already applied
}

try {
  const tokenCols = db.prepare('PRAGMA table_info(device_tokens)').all() as Array<{ name: string }>;
  const tNames = new Set(tokenCols.map((c) => c.name));
  if (!tNames.has('updated_at')) {
    db.exec('ALTER TABLE device_tokens ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE device_tokens SET updated_at = created_at WHERE updated_at = 0');
  }
  if (!tNames.has('active')) {
    db.exec('ALTER TABLE device_tokens ADD COLUMN active INTEGER NOT NULL DEFAULT 1');
  }
  if (!tNames.has('last_error')) {
    db.exec('ALTER TABLE device_tokens ADD COLUMN last_error TEXT');
  }
} catch {
  // Ignore migration if already applied
}


// Phase 8 Profile, Account Settings & Personalization additive schema (existing users & data preserved intact)
db.exec(`
  CREATE TABLE IF NOT EXISTS user_personalization (
    user_id TEXT PRIMARY KEY,
    theme_mode TEXT NOT NULL DEFAULT 'system',
    accent_color TEXT NOT NULL DEFAULT 'sky',
    font_size TEXT NOT NULL DEFAULT 'medium',
    chat_wallpaper TEXT NOT NULL DEFAULT 'default',
    chat_wallpaper_type TEXT NOT NULL DEFAULT 'preset',
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS account_verification_challenges (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    purpose TEXT NOT NULL,
    target TEXT NOT NULL,
    code_hash TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_acct_verif_user ON account_verification_challenges(user_id, purpose, created_at DESC);
`);

try {
  const userCols = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
  const uNames = new Set(userCols.map((c) => c.name));
  if (!uNames.has('username')) {
    db.exec('ALTER TABLE users ADD COLUMN username TEXT');
  }
  if (!uNames.has('status_text')) {
    db.exec("ALTER TABLE users ADD COLUMN status_text TEXT NOT NULL DEFAULT ''");
  }
  if (!uNames.has('status_updated_at')) {
    db.exec('ALTER TABLE users ADD COLUMN status_updated_at INTEGER NOT NULL DEFAULT 0');
  }
  if (!uNames.has('email')) {
    db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  }
  if (!uNames.has('email_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0');
  }
  if (!uNames.has('phone_verified_at')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_verified_at INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE users SET phone_verified_at = created_at WHERE phone_verified_at = 0');
  }
  if (!uNames.has('last_active_at')) {
    db.exec('ALTER TABLE users ADD COLUMN last_active_at INTEGER NOT NULL DEFAULT 0');
    db.exec('UPDATE users SET last_active_at = last_seen_at WHERE last_active_at = 0');
  }
  db.exec(
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users(lower(username)) WHERE username IS NOT NULL AND username != ''"
  );
} catch {
  // Ignore migration if already applied
}

// Phase 9 Media, Storage, Download, Data Usage & Chat Backup additive schema (existing data preserved intact)
db.exec(`
  CREATE TABLE IF NOT EXISTS user_storage_settings (
    user_id TEXT PRIMARY KEY,
    auto_photos TEXT NOT NULL DEFAULT 'wifi_mobile',
    auto_videos TEXT NOT NULL DEFAULT 'wifi',
    auto_documents TEXT NOT NULL DEFAULT 'wifi',
    auto_voice TEXT NOT NULL DEFAULT 'wifi_mobile',
    low_data_mode INTEGER NOT NULL DEFAULT 0,
    upload_quality TEXT NOT NULL DEFAULT 'standard',
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS user_data_usage (
    user_id TEXT PRIMARY KEY,
    mobile_bytes INTEGER NOT NULL DEFAULT 0,
    wifi_bytes INTEGER NOT NULL DEFAULT 0,
    media_upload_bytes INTEGER NOT NULL DEFAULT 0,
    media_download_bytes INTEGER NOT NULL DEFAULT 0,
    other_bytes INTEGER NOT NULL DEFAULT 0,
    reset_at INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS chat_backups (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'completed',
    include_text INTEGER NOT NULL DEFAULT 1,
    include_photos INTEGER NOT NULL DEFAULT 1,
    include_videos INTEGER NOT NULL DEFAULT 0,
    include_documents INTEGER NOT NULL DEFAULT 1,
    include_voice INTEGER NOT NULL DEFAULT 1,
    message_count INTEGER NOT NULL DEFAULT 0,
    media_count INTEGER NOT NULL DEFAULT 0,
    size_bytes INTEGER NOT NULL DEFAULT 0,
    file_name TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    completed_at INTEGER,
    last_restored_at INTEGER,
    FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_chat_backups_owner ON chat_backups(owner_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_messages_media_upload ON messages(media_upload_id) WHERE media_upload_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_messages_image_id ON messages(image_id) WHERE image_id IS NOT NULL;
`);


export interface UserRow {
  id: string;
  phone_e164: string;
  country_iso: string;
  country_code: string;
  display_name: string;
  username?: string | null;
  bio: string;
  status_text?: string;
  status_updated_at?: number;
  email?: string | null;
  email_verified?: number;
  phone_verified_at?: number;
  avatar_id: string | null;
  language: string;
  qr_token: string;
  discoverable_by_phone: number;
  discoverable_by_name: number;
  show_online_status: number;
  data_saver: number;
  recovery_pin_hash: string | null;
  created_at: number;
  last_seen_at: number;
  last_active_at?: number;
}

export function normalizePair(id1: string, id2: string): [string, string] {
  return id1 < id2 ? [id1, id2] : [id2, id1];
}

export function areFriends(userA: string, userB: string): boolean {
  const [a, b] = normalizePair(userA, userB);
  const row = db
    .prepare('SELECT 1 FROM friendships WHERE user_a = ? AND user_b = ?')
    .get(a, b);
  return Boolean(row);
}

export function isFriendOrSyncedContact(ownerId: string, targetId: string): boolean {
  if (areFriends(ownerId, targetId)) return true;
  const synced = db
    .prepare('SELECT 1 FROM synced_contacts WHERE owner_id = ? AND contact_user_id = ?')
    .get(ownerId, targetId);
  return Boolean(synced);
}

export function isBlockedBetween(userA: string, userB: string): boolean {
  const row = db
    .prepare(
      'SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)'
    )
    .get(userA, userB, userB, userA);
  return Boolean(row);
}

export function getPublicUserView(row: UserRow, includePhone = false) {
  return {
    id: row.id,
    phoneE164: includePhone ? row.phone_e164 : undefined,
    countryIso: row.country_iso,
    countryCode: row.country_code,
    displayName: row.display_name || row.phone_e164,
    username: row.username || null,
    bio: row.bio,
    statusText: row.status_text || '',
    statusUpdatedAt: Number(row.status_updated_at || 0),
    avatarUrl: row.avatar_id ? `/api/uploads/${row.avatar_id}` : null,
    qrToken: row.qr_token,
    lastSeenAt: row.last_seen_at,
    createdAt: Number(row.created_at || 0),
  };
}

export function getFullSelfView(row: UserRow) {
  return {
    id: row.id,
    phoneE164: row.phone_e164,
    countryIso: row.country_iso,
    countryCode: row.country_code,
    displayName: row.display_name,
    username: row.username || null,
    bio: row.bio,
    statusText: row.status_text || '',
    statusUpdatedAt: Number(row.status_updated_at || 0),
    email: row.email || null,
    emailVerified: Boolean(row.email_verified),
    phoneVerifiedAt: Number(row.phone_verified_at || row.created_at || 0),
    accountStatus: 'active' as const,
    avatarUrl: row.avatar_id ? `/api/uploads/${row.avatar_id}` : null,
    language: row.language || 'en',
    qrToken: row.qr_token,
    discoverableByPhone: Boolean(row.discoverable_by_phone),
    discoverableByName: Boolean(row.discoverable_by_name),
    showOnlineStatus: Boolean(row.show_online_status),
    dataSaver: Boolean(row.data_saver),
    hasRecoveryPin: Boolean(row.recovery_pin_hash),
    createdAt: row.created_at,
  };
}
