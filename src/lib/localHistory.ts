import type { CallRecordItem, ChatMessage, HomeFeedItem, PublicUser, SelfUser } from '../types/app';
import {
  clearNativeHistorySnapshot,
  clearNativeSelfProfile,
  getNativeHistorySnapshot,
  getNativeSelfProfile,
  saveNativeHistorySnapshot,
  saveNativeSelfProfile,
} from './nativeBridge';

const STORAGE_PREFIX = 'easycall_history_v1:';
const DRAFTS_PREFIX = 'easycall_drafts_v1:';
const SELF_PROFILE_KEY = 'easycall_self_profile_v1';
const HISTORY_IDB_NAME = 'easycall_history_db';
const HISTORY_IDB_STORE = 'snapshots';

export function loadCachedSelfProfile(): SelfUser | null {
  try {
    const raw = window.localStorage.getItem(SELF_PROFILE_KEY) || getNativeSelfProfile();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SelfUser>;
    if (typeof parsed?.id === 'string' && typeof parsed?.phoneE164 === 'string' && parsed.id && parsed.phoneE164) {
      try {
        if (!window.localStorage.getItem(SELF_PROFILE_KEY)) {
          window.localStorage.setItem(SELF_PROFILE_KEY, raw);
        }
      } catch {
        // Ignore storage errors
      }
      return parsed as SelfUser;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveCachedSelfProfile(user: SelfUser): void {
  const json = JSON.stringify(user);
  try {
    window.localStorage.setItem(SELF_PROFILE_KEY, json);
  } catch {
    // Ignore storage errors
  }
  saveNativeSelfProfile(json);
}

export function clearCachedSelfProfile(): void {
  try {
    window.localStorage.removeItem(SELF_PROFILE_KEY);
  } catch {
    // Ignore storage errors
  }
  clearNativeSelfProfile();
}

export interface StoredThread {
  peerId: string;
  peerPhone?: string;
  messages: ChatMessage[];
}

export interface LocalHistorySnapshot {
  selfUserId: string;
  knownSelfIds?: string[];
  selfProfileSummary?: {
    displayName?: string;
    bio?: string;
  };
  phoneE164: string;
  homeFeed: HomeFeedItem[];
  friendsList: PublicUser[];
  calls: CallRecordItem[];
  threads: Record<string, StoredThread>;
  updatedAt: number;
}

function emptySnapshot(phoneE164: string, selfUserId = ''): LocalHistorySnapshot {
  return {
    selfUserId,
    knownSelfIds: selfUserId ? [selfUserId] : [],
    phoneE164,
    homeFeed: [],
    friendsList: [],
    calls: [],
    threads: {},
    updatedAt: Date.now(),
  };
}

function parseRawSnapshot(phoneE164: string, raw: string): LocalHistorySnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LocalHistorySnapshot>;
    const selfUserId = typeof parsed.selfUserId === 'string' ? parsed.selfUserId : '';
    const knownSet = new Set<string>();
    if (Array.isArray(parsed.knownSelfIds)) {
      for (const id of parsed.knownSelfIds) {
        if (typeof id === 'string' && id) knownSet.add(id);
      }
    }
    if (selfUserId) knownSet.add(selfUserId);
    const summary =
      parsed.selfProfileSummary && typeof parsed.selfProfileSummary === 'object'
        ? {
            displayName:
              typeof parsed.selfProfileSummary.displayName === 'string'
                ? parsed.selfProfileSummary.displayName
                : undefined,
            bio:
              typeof parsed.selfProfileSummary.bio === 'string'
                ? parsed.selfProfileSummary.bio
                : undefined,
          }
        : undefined;
    return {
      selfUserId,
      knownSelfIds: Array.from(knownSet),
      ...(summary ? { selfProfileSummary: summary } : {}),
      phoneE164,
      homeFeed: Array.isArray(parsed.homeFeed) ? parsed.homeFeed : [],
      friendsList: Array.isArray(parsed.friendsList) ? parsed.friendsList : [],
      calls: Array.isArray(parsed.calls) ? parsed.calls : [],
      threads:
        parsed.threads && typeof parsed.threads === 'object' ? parsed.threads : {},
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export function mergeLocalSnapshots(
  phoneE164: string,
  ...candidates: Array<LocalHistorySnapshot | null | undefined>
): LocalHistorySnapshot {
  const valid = candidates.filter((c): c is LocalHistorySnapshot => Boolean(c));
  if (valid.length === 0) return emptySnapshot(phoneE164);

  valid.sort((a, b) => Number(a.updatedAt || 0) - Number(b.updatedAt || 0));
  const knownSet = new Set<string>();
  let selfUserId = '';
  let homeFeed: HomeFeedItem[] = [];
  let friendsList: PublicUser[] = [];
  let calls: CallRecordItem[] = [];
  const threads: Record<string, StoredThread> = {};
  let selfProfileSummary: { displayName?: string; bio?: string } | undefined;
  let maxUpdatedAt = 0;

  for (const snap of valid) {
    if (snap.selfUserId) {
      selfUserId = snap.selfUserId;
      knownSet.add(snap.selfUserId);
    }
    if (Array.isArray(snap.knownSelfIds)) {
      for (const id of snap.knownSelfIds) {
        if (id) knownSet.add(id);
      }
    }
    if (snap.selfProfileSummary?.displayName || snap.selfProfileSummary?.bio) {
      selfProfileSummary = {
        displayName: snap.selfProfileSummary.displayName || selfProfileSummary?.displayName,
        bio: snap.selfProfileSummary.bio || selfProfileSummary?.bio,
      };
    }
    homeFeed = mergeHomeFeed(snap.homeFeed || [], homeFeed);
    friendsList = mergeFriends(snap.friendsList || [], friendsList);
    calls = mergeCalls(snap.calls || [], calls);
    for (const [k, thread] of Object.entries(snap.threads || {})) {
      if (!thread || !Array.isArray(thread.messages)) continue;
      const key =
        k.startsWith('group:')
          ? k
          : thread.peerPhone || (k.startsWith('+') ? k : k);
      const prev = threads[key];
      threads[key] = {
        peerId: thread.peerId || prev?.peerId || '',
        peerPhone: thread.peerPhone || prev?.peerPhone || (key.startsWith('+') ? key : ''),
        messages: mergeThreadMessages(thread.messages, prev?.messages || []),
      };
    }
    maxUpdatedAt = Math.max(maxUpdatedAt, Number(snap.updatedAt || 0));
  }

  return {
    selfUserId,
    knownSelfIds: Array.from(knownSet),
    ...(selfProfileSummary ? { selfProfileSummary } : {}),
    phoneE164,
    homeFeed,
    friendsList,
    calls,
    threads,
    updatedAt: maxUpdatedAt || Date.now(),
  };
}

export function loadLocalHistory(phoneE164: string): LocalHistorySnapshot {
  if (!phoneE164) return emptySnapshot('');
  const key = STORAGE_PREFIX + phoneE164;
  let lsRaw = '';
  try {
    lsRaw = window.localStorage.getItem(key) || '';
  } catch {
    lsRaw = '';
  }
  const nativeRaw = getNativeHistorySnapshot(phoneE164);
  const lsSnap = parseRawSnapshot(phoneE164, lsRaw);
  const nativeSnap = parseRawSnapshot(phoneE164, nativeRaw);
  return mergeLocalSnapshots(phoneE164, lsSnap, nativeSnap);
}

function syncHistoryToIdb(phoneE164: string, snapshot: LocalHistorySnapshot | null): void {
  if (!phoneE164 || typeof indexedDB === 'undefined') return;
  try {
    const req = indexedDB.open(HISTORY_IDB_NAME, 1);
    req.onupgradeneeded = () => {
      try {
        const db = req.result;
        if (!db.objectStoreNames.contains(HISTORY_IDB_STORE)) {
          db.createObjectStore(HISTORY_IDB_STORE);
        }
      } catch {
        // Ignore upgrade errors
      }
    };
    req.onsuccess = () => {
      try {
        const db = req.result;
        const tx = db.transaction(HISTORY_IDB_STORE, 'readwrite');
        const store = tx.objectStore(HISTORY_IDB_STORE);
        if (snapshot) {
          store.put(JSON.stringify(snapshot), phoneE164);
        } else {
          store.delete(phoneE164);
        }
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      } catch {
        // Ignore IDB tx errors
      }
    };
  } catch {
    // Ignore IDB errors
  }
}

export function readHistoryFromIdb(phoneE164: string): Promise<LocalHistorySnapshot | null> {
  if (!phoneE164 || typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: LocalHistorySnapshot | null) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const timer = typeof window !== 'undefined' ? window.setTimeout(() => finish(null), 2000) : null;
    try {
      const req = indexedDB.open(HISTORY_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(HISTORY_IDB_STORE)) {
            db.createObjectStore(HISTORY_IDB_STORE);
          }
        } catch {
          // Ignore
        }
      };
      req.onerror = () => {
        if (timer !== null) window.clearTimeout(timer);
        finish(null);
      };
      req.onsuccess = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(HISTORY_IDB_STORE)) {
            if (timer !== null) window.clearTimeout(timer);
            db.close();
            finish(null);
            return;
          }
          const tx = db.transaction(HISTORY_IDB_STORE, 'readonly');
          const getReq = tx.objectStore(HISTORY_IDB_STORE).get(phoneE164);
          getReq.onsuccess = () => {
            if (timer !== null) window.clearTimeout(timer);
            const raw = typeof getReq.result === 'string' ? getReq.result : '';
            db.close();
            if (!raw) {
              finish(null);
              return;
            }
            try {
              const parsed = parseRawSnapshot(phoneE164, raw);
              finish(parsed);
            } catch {
              finish(null);
            }
          };
          getReq.onerror = () => {
            if (timer !== null) window.clearTimeout(timer);
            db.close();
            finish(null);
          };
        } catch {
          if (timer !== null) window.clearTimeout(timer);
          finish(null);
        }
      };
    } catch {
      if (timer !== null) window.clearTimeout(timer);
      finish(null);
    }
  });
}

export async function loadBestLocalHistory(phoneE164: string): Promise<LocalHistorySnapshot> {
  if (!phoneE164) return emptySnapshot('');
  const syncSnap = loadLocalHistory(phoneE164);
  const idbSnap = await readHistoryFromIdb(phoneE164);
  return mergeLocalSnapshots(phoneE164, syncSnap, idbSnap);
}

export function saveLocalHistory(snapshot: LocalHistorySnapshot): void {
  if (!snapshot.phoneE164) return;
  const knownSet = new Set<string>(snapshot.knownSelfIds || []);
  if (snapshot.selfUserId) knownSet.add(snapshot.selfUserId);
  const trimmed: LocalHistorySnapshot = {
    ...snapshot,
    knownSelfIds: Array.from(knownSet),
    homeFeed: snapshot.homeFeed.slice(0, 200),
    friendsList: snapshot.friendsList.slice(0, 300),
    calls: snapshot.calls.slice(0, 200),
    updatedAt: Date.now(),
  };
  try {
    const json = JSON.stringify(trimmed);
    try {
      window.localStorage.setItem(STORAGE_PREFIX + snapshot.phoneE164, json);
    } catch {
      // Ignore quota errors (IndexedDB & Native still store full snapshot)
    }
    saveNativeHistorySnapshot(snapshot.phoneE164, json);
    syncHistoryToIdb(snapshot.phoneE164, trimmed);
  } catch {
    // Ignore serialization errors
  }
}

export function clearLocalHistory(phoneE164: string): void {
  if (!phoneE164) return;
  try {
    window.localStorage.removeItem(STORAGE_PREFIX + phoneE164);
    window.localStorage.removeItem(DRAFTS_PREFIX + phoneE164);
  } catch {
    // Ignore storage errors
  }
  clearNativeHistorySnapshot(phoneE164);
  syncHistoryToIdb(phoneE164, null);
}

function readDraftMap(selfKey: string): Record<string, string> {
  if (!selfKey) return {};
  try {
    const raw = window.localStorage.getItem(DRAFTS_PREFIX + selfKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string' && v.length > 0) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getMessageDraft(
  selfKey: string,
  peer: Pick<PublicUser, 'id' | 'phoneE164'>
): string {
  if (!selfKey) return '';
  const map = readDraftMap(selfKey);
  if (peer.id && typeof map[peer.id] === 'string') return map[peer.id];
  if (peer.phoneE164 && typeof map[peer.phoneE164] === 'string') return map[peer.phoneE164];
  return '';
}

export function saveMessageDraft(
  selfKey: string,
  peer: Pick<PublicUser, 'id' | 'phoneE164'>,
  draft: string
): void {
  if (!selfKey) return;
  const primaryKey = peer.id || peer.phoneE164;
  if (!primaryKey) return;
  const map = readDraftMap(selfKey);

  if (draft.trim().length === 0) {
    if (peer.id) delete map[peer.id];
    if (peer.phoneE164) delete map[peer.phoneE164];
  } else {
    map[primaryKey] = draft.slice(0, 4000);
    if (peer.phoneE164 && peer.phoneE164 !== primaryKey) {
      delete map[peer.phoneE164];
    }
  }

  // Keep map bounded to the most recent 200 entries
  const keys = Object.keys(map);
  if (keys.length > 200) {
    for (const k of keys.slice(0, keys.length - 200)) {
      delete map[k];
    }
  }

  try {
    if (Object.keys(map).length === 0) {
      window.localStorage.removeItem(DRAFTS_PREFIX + selfKey);
    } else {
      window.localStorage.setItem(DRAFTS_PREFIX + selfKey, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function migrateSelfUserId(
  snap: LocalHistorySnapshot,
  newSelfUserId: string
): LocalHistorySnapshot {
  if (!newSelfUserId) {
    return snap;
  }
  const oldIdSet = new Set<string>(snap.knownSelfIds || []);
  if (snap.selfUserId) oldIdSet.add(snap.selfUserId);
  oldIdSet.delete(newSelfUserId);

  if (oldIdSet.size === 0) {
    if (snap.selfUserId === newSelfUserId) return snap;
    return {
      ...snap,
      selfUserId: newSelfUserId,
      knownSelfIds: Array.from(new Set([...(snap.knownSelfIds || []), newSelfUserId])),
    };
  }

  let changed = snap.selfUserId !== newSelfUserId;
  const nextThreads: Record<string, StoredThread> = {};
  for (const [key, thread] of Object.entries(snap.threads)) {
    nextThreads[key] = {
      ...thread,
      messages: thread.messages.map((m) => {
        const senderIsOld = oldIdSet.has(m.senderId);
        const receiverIsOld = oldIdSet.has(m.receiverId);
        if (senderIsOld || receiverIsOld) changed = true;
        return {
          ...m,
          senderId: senderIsOld ? newSelfUserId : m.senderId,
          receiverId: receiverIsOld ? newSelfUserId : m.receiverId,
        };
      }),
    };
  }
  const nextFeed = snap.homeFeed.map((item) => {
    if (item.lastMessage && oldIdSet.has(item.lastMessage.senderId)) {
      changed = true;
      return { ...item, lastMessage: { ...item.lastMessage, senderId: newSelfUserId } };
    }
    return item;
  });
  const knownIds = Array.from(new Set([...(snap.knownSelfIds || []), newSelfUserId, ...oldIdSet]));
  const updated: LocalHistorySnapshot = {
    ...snap,
    selfUserId: newSelfUserId,
    knownSelfIds: knownIds,
    homeFeed: nextFeed,
    threads: nextThreads,
  };
  if (changed) {
    saveLocalHistory(updated);
  }
  return updated;
}

export function mergeFriends(server: PublicUser[], local: PublicUser[]): PublicUser[] {
  const byKey = new Map<string, PublicUser>();
  for (const l of local) {
    const key = l.phoneE164 || l.id;
    if (key) byKey.set(key, l);
  }
  for (const s of server) {
    const key = s.phoneE164 || s.id;
    if (key) byKey.set(key, s);
  }
  return Array.from(byKey.values());
}

export function removePeerFromLocalHistory(phoneE164: string, peerId: string): void {
  if (!phoneE164 || !peerId) return;
  const snap = loadLocalHistory(phoneE164);
  const nextFeed = snap.homeFeed.filter((item) => item.peer.id !== peerId);
  const nextFriends = snap.friendsList.filter((f) => f.id !== peerId);
  const nextCalls = snap.calls.map((c) =>
    c.peerId === peerId ? { ...c, canCallback: false } : c
  );
  saveLocalHistory({
    ...snap,
    homeFeed: nextFeed,
    friendsList: nextFriends,
    calls: nextCalls,
    updatedAt: Date.now(),
  });
}

export function removeHiddenChatFromLocalHistory(phoneE164: string, peerId: string): void {
  if (!phoneE164 || !peerId) return;
  const snap = loadLocalHistory(phoneE164);
  const nextFeed = snap.homeFeed.filter((item) => item.peer.id !== peerId);
  const nextThreads: Record<string, StoredThread> = {};
  for (const [key, thread] of Object.entries(snap.threads)) {
    if (thread?.peerId === peerId || key === peerId) continue;
    nextThreads[key] = thread;
  }
  saveLocalHistory({
    ...snap,
    homeFeed: nextFeed,
    threads: nextThreads,
    updatedAt: Date.now(),
  });
}

export function mergeCalls(server: CallRecordItem[], local: CallRecordItem[]): CallRecordItem[] {
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();
  const result: CallRecordItem[] = [];

  for (const c of server) {
    seenIds.add(c.id);
    seenKeys.add(`${c.peerId}:${c.startedAt}`);
    result.push(c);
  }
  for (const c of local) {
    if (seenIds.has(c.id) || seenKeys.has(`${c.peerId}:${c.startedAt}`)) continue;
    seenIds.add(c.id);
    seenKeys.add(`${c.peerId}:${c.startedAt}`);
    result.push(c);
  }
  result.sort((a, b) => Number(b.startedAt) - Number(a.startedAt));
  return result.slice(0, 200);
}

export function mergeHomeFeed(server: HomeFeedItem[], local: HomeFeedItem[]): HomeFeedItem[] {
  const byKey = new Map<string, HomeFeedItem>();
  for (const l of local) {
    const key = l.peer.phoneE164 || l.peer.id;
    if (key) byKey.set(key, l);
  }
  for (const s of server) {
    const key = s.peer.phoneE164 || s.peer.id;
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, s);
    } else {
      byKey.set(key, {
        ...s,
        lastCall: s.lastCall || prev.lastCall || null,
        lastMessage: s.lastMessage ?? prev.lastMessage ?? null,
        lastActivityAt: Math.max(Number(s.lastActivityAt) || 0, Number(prev.lastActivityAt) || 0),
        pinned: s.pinned ?? prev.pinned,
        archived: s.archived ?? prev.archived,
        muted: s.muted ?? prev.muted,
      });
    }
  }
  return Array.from(byKey.values()).sort(
    (a, b) => Number(b.lastActivityAt) - Number(a.lastActivityAt)
  );
}

export function mergeThreadMessages(server: ChatMessage[], local: ChatMessage[]): ChatMessage[] {
  const map = new Map<string, ChatMessage>();
  const stampKeys = new Set<string>();

  for (const m of local) {
    map.set(m.id, m);
    if (m.clientMsgId) stampKeys.add(`c:${m.clientMsgId}`);
    stampKeys.add(`${m.createdAt}:${m.senderId}:${m.body}`);
  }
  for (const m of server) {
    if (m.clientMsgId) {
      for (const [existingId, existing] of map.entries()) {
        if (existing.clientMsgId === m.clientMsgId && existingId !== m.id) {
          map.delete(existingId);
        }
      }
      stampKeys.add(`c:${m.clientMsgId}`);
    }
    const existing = map.get(m.id);
    map.set(m.id, existing ? { ...existing, ...m } : m);
    stampKeys.add(`${m.createdAt}:${m.senderId}:${m.body}`);
  }
  const merged = Array.from(map.values());
  merged.sort((a, b) => Number(a.createdAt) - Number(b.createdAt));
  return merged.slice(-250);
}

export function getLocalMessagesForPeer(
  phoneE164: string,
  peer: Pick<PublicUser, 'id' | 'phoneE164'>
): ChatMessage[] {
  const snap = loadLocalHistory(phoneE164);
  if (peer.phoneE164 && snap.threads[peer.phoneE164]?.messages) {
    return snap.threads[peer.phoneE164].messages;
  }
  if (snap.threads[peer.id]?.messages) {
    return snap.threads[peer.id].messages;
  }
  for (const t of Object.values(snap.threads)) {
    if (t.peerId === peer.id || (peer.phoneE164 && t.peerPhone === peer.phoneE164)) {
      return t.messages;
    }
  }
  return [];
}

export function saveLocalMessagesForPeer(
  phoneE164: string,
  selfUserId: string,
  peer: Pick<PublicUser, 'id' | 'phoneE164'>,
  messages: ChatMessage[]
): void {
  if (!phoneE164) return;
  const snap = loadLocalHistory(phoneE164);
  if (selfUserId) snap.selfUserId = selfUserId;
  const key = peer.phoneE164 || peer.id;
  if (!key) return;
  snap.threads[key] = {
    peerId: peer.id,
    peerPhone: peer.phoneE164,
    messages: messages.slice(-200),
  };
  saveLocalHistory(snap);
}

export function getLocalMessagesForGroup(
  phoneE164: string,
  groupId: string
): ChatMessage[] {
  if (!phoneE164 || !groupId) return [];
  const snap = loadLocalHistory(phoneE164);
  return snap.threads[`group:${groupId}`]?.messages || [];
}

export function saveLocalMessagesForGroup(
  phoneE164: string,
  selfUserId: string,
  groupId: string,
  messages: ChatMessage[]
): void {
  if (!phoneE164 || !groupId) return;
  const snap = loadLocalHistory(phoneE164);
  if (selfUserId) snap.selfUserId = selfUserId;
  const key = `group:${groupId}`;
  snap.threads[key] = {
    peerId: key,
    peerPhone: '',
    messages: messages.slice(-200),
  };
  saveLocalHistory(snap);
}

export function buildHistoryRestorePayload(
  snap: LocalHistorySnapshot,
  currentSelfUserId: string
): {
  peers: Array<{ phoneE164: string; displayName: string; countryIso: string }>;
  calls: Array<{
    id: string;
    peerPhone: string;
    peerName: string;
    peerCountryIso: string;
    direction: 'incoming' | 'outgoing';
    callType: 'audio' | 'video';
    status: string;
    startedAt: number;
    endedAt: number | null;
    durationSec: number;
  }>;
  messages: Array<{
    id: string;
    peerPhone: string;
    senderIsSelf: boolean;
    body: string;
    imageUrl: string | null;
    msgType?: string;
    mediaUrl?: string | null;
    mediaMime?: string | null;
    mediaName?: string | null;
    mediaSize?: number;
    mediaDurationSec?: number;
    replyToId?: string | null;
    forwardedFromId?: string | null;
    clientMsgId?: string;
    status: string;
    createdAt: number;
  }>;
} {
  const peerById = new Map<string, { phoneE164: string; displayName: string; countryIso: string }>();
  const peersByPhone = new Map<string, { phoneE164: string; displayName: string; countryIso: string }>();

  const registerPeer = (u: Partial<PublicUser> | undefined) => {
    if (!u || !u.phoneE164) return;
    const entry = {
      phoneE164: u.phoneE164,
      displayName: u.displayName || '',
      countryIso: u.countryIso || 'US',
    };
    if (u.id) peerById.set(u.id, entry);
    peersByPhone.set(u.phoneE164, entry);
  };

  for (const f of snap.friendsList) registerPeer(f);
  for (const h of snap.homeFeed) registerPeer(h.peer);
  for (const [key, thread] of Object.entries(snap.threads)) {
    const tPhone = thread.peerPhone || (key.startsWith('+') ? key : '');
    if (tPhone && thread.peerId && !peerById.has(thread.peerId)) {
      const entry = peersByPhone.get(tPhone) || {
        phoneE164: tPhone,
        displayName: '',
        countryIso: 'US',
      };
      peerById.set(thread.peerId, entry);
      peersByPhone.set(tPhone, entry);
    }
  }

  const calls: Array<{
    id: string;
    peerPhone: string;
    peerName: string;
    peerCountryIso: string;
    direction: 'incoming' | 'outgoing';
    callType: 'audio' | 'video';
    status: string;
    startedAt: number;
    endedAt: number | null;
    durationSec: number;
  }> = [];

  for (const c of snap.calls) {
    const p = peerById.get(c.peerId);
    if (!p?.phoneE164) continue;
    calls.push({
      id: c.id,
      peerPhone: p.phoneE164,
      peerName: c.peerName || p.displayName,
      peerCountryIso: c.peerCountryIso || p.countryIso,
      direction: c.direction,
      callType: c.callType,
      status: c.status,
      startedAt: c.startedAt,
      endedAt: c.endedAt,
      durationSec: c.durationSec,
    });
  }

  const messages: Array<{
    id: string;
    peerPhone: string;
    senderIsSelf: boolean;
    body: string;
    imageUrl: string | null;
    msgType?: string;
    mediaUrl?: string | null;
    mediaMime?: string | null;
    mediaName?: string | null;
    mediaSize?: number;
    mediaDurationSec?: number;
    replyToId?: string | null;
    forwardedFromId?: string | null;
    clientMsgId?: string;
    status: string;
    createdAt: number;
  }> = [];

  const knownSelfSet = new Set<string>(snap.knownSelfIds || []);
  if (snap.selfUserId) knownSelfSet.add(snap.selfUserId);
  if (currentSelfUserId) knownSelfSet.add(currentSelfUserId);

  for (const [key, thread] of Object.entries(snap.threads)) {
    if (key.startsWith('group:')) continue;
    const peerInfo =
      (thread.peerPhone ? peersByPhone.get(thread.peerPhone) : undefined) ||
      peerById.get(thread.peerId);
    const peerPhone = thread.peerPhone || peerInfo?.phoneE164 || (key.startsWith('+') ? key : '');
    if (!peerPhone) continue;
    for (const m of thread.messages.slice(-150)) {
      const senderIsSelf =
        knownSelfSet.has(m.senderId) ||
        (m.receiverId === thread.peerId && m.senderId !== thread.peerId);
      messages.push({
        id: m.id,
        peerPhone,
        senderIsSelf,
        body: m.body,
        imageUrl: m.imageUrl,
        ...(m.msgType ? { msgType: m.msgType } : {}),
        ...(m.mediaUrl ? { mediaUrl: m.mediaUrl } : {}),
        ...(m.mediaMime ? { mediaMime: m.mediaMime } : {}),
        ...(m.mediaName ? { mediaName: m.mediaName } : {}),
        ...(typeof m.mediaSize === 'number' ? { mediaSize: m.mediaSize } : {}),
        ...(typeof m.mediaDurationSec === 'number' ? { mediaDurationSec: m.mediaDurationSec } : {}),
        ...(m.replyTo?.id ? { replyToId: m.replyTo.id } : {}),
        ...(m.forwardedFromId ? { forwardedFromId: m.forwardedFromId } : {}),
        ...(m.clientMsgId ? { clientMsgId: m.clientMsgId } : {}),
        status: m.status,
        createdAt: m.createdAt,
      });
    }
  }

  messages.sort((a, b) => a.createdAt - b.createdAt);

  return {
    peers: Array.from(peersByPhone.values()).slice(0, 300),
    calls: calls.slice(0, 300),
    messages: messages.slice(-3000),
  };
}
