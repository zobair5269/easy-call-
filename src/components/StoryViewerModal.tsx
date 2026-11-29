import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Eye,
  Globe2,
  Heart,
  Plus,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { apiFetch, resolveApiUrl } from '../lib/api';
import {
  getStoryBgCssStyle,
  getStoryFontFamily,
  getStoryTextSizeOption,
} from '../lib/storyBackgrounds';
import type {
  SelfUser,
  StoryAuthorGroup,
  StoryItem,
  StoryReactionEvent,
  StoryViewerItem,
} from '../types/app';
import { Avatar } from './Avatar';

interface StoryViewerModalProps {
  target: 'self' | string | null;
  selfUser: SelfUser;
  myStories: StoryItem[];
  storyGroups: StoryAuthorGroup[];
  lastStoryReaction?: StoryReactionEvent | null;
  onStoryReacted?: (storyId: string, liked: boolean, likeCount: number) => void;
  onStoryDeleted?: (storyId: string) => void;
  onClose: () => void;
  onAddMoreStory: () => void;
  onRefreshStories: () => Promise<void> | void;
}

interface FloatingHeart {
  id: number;
  offsetX: number;
}

function formatStoryAgo(ts: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

function formatExpiryCountdown(expiresAt: number, nowMs: number): string {
  const remainingMs = Math.max(0, Number(expiresAt) - nowMs);
  if (remainingMs <= 0) return 'Expired';
  const totalSec = Math.ceil(remainingMs / 1000);
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s left`;
  }
  if (mins > 0) {
    return `${mins}m ${String(secs).padStart(2, '0')}s left`;
  }
  return `${secs}s left`;
}

export const StoryViewerModal: React.FC<StoryViewerModalProps> = ({
  target,
  selfUser,
  myStories,
  storyGroups,
  lastStoryReaction,
  onStoryReacted,
  onStoryDeleted,
  onClose,
  onAddMoreStory,
  onRefreshStories,
}) => {
  const sequences = useMemo(() => {
    if (!target) return [];
    if (target === 'self') {
      if (myStories.length === 0) return [];
      return [
        {
          id: selfUser.id,
          name: selfUser.displayName || selfUser.phoneE164,
          avatarUrl: selfUser.avatarUrl,
          isSelf: true,
          relationLabel: 'My Story',
          stories: myStories,
        },
      ];
    }
    return storyGroups.map((g) => ({
      id: g.author.id,
      name: g.author.displayName || g.author.phoneE164 || 'User',
      avatarUrl: g.author.avatarUrl,
      isSelf: false,
      relationLabel: g.relation === 'friend_of_friend' ? 'Friends of Friends' : 'Friend',
      stories: g.stories,
    }));
  }, [target, selfUser, myStories, storyGroups]);

  const initialSeqIdx = useMemo(() => {
    if (!target || target === 'self') return 0;
    const idx = sequences.findIndex((s) => s.id === target);
    return idx >= 0 ? idx : 0;
  }, [target, sequences]);

  const [seqIdx, setSeqIdx] = useState(initialSeqIdx);
  const [itemIdx, setItemIdx] = useState(0);
  const [muted, setMuted] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [reacting, setReacting] = useState(false);
  const [floatingHearts, setFloatingHearts] = useState<FloatingHeart[]>([]);
  const [reactionToast, setReactionToast] = useState<string | null>(null);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [loadingViewers, setLoadingViewers] = useState(false);
  const [syncedViewersByStory, setSyncedViewersByStory] = useState<
    Record<string, StoryViewerItem[]>
  >({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const viewedIdsRef = useRef<Set<string>>(new Set());
  const heartCounterRef = useRef(0);
  const lastHandledEventRef = useRef<number>(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!target) {
      setFloatingHearts([]);
      setReactionToast(null);
      setViewersOpen(false);
      return;
    }
    setViewersOpen(false);
    setSeqIdx(initialSeqIdx);
    const chosen = sequences[initialSeqIdx];
    if (chosen && !chosen.isSelf) {
      const firstUnread = chosen.stories.findIndex((st) => !st.viewedByMe);
      setItemIdx(firstUnread >= 0 ? firstUnread : 0);
    } else {
      setItemIdx(0);
    }
  }, [target, initialSeqIdx]);

  const currentSeq = sequences[seqIdx];
  const currentStory = currentSeq?.stories[itemIdx];

  // Close viewer list & clear delete error when changing slides or leaving self stories
  useEffect(() => {
    setViewersOpen(false);
    setDeleteError(null);
  }, [currentStory?.id, currentSeq?.isSelf]);

  // Live 1-second countdown ticker while the author views their own story
  useEffect(() => {
    if (!target || !currentSeq?.isSelf || !currentStory) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [target, currentSeq?.isSelf, currentStory?.id]);

  // Pause video playback while the 'Viewed by' sheet is open
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (viewersOpen) {
      el.pause();
    } else {
      el.play().catch(() => {});
    }
  }, [viewersOpen, currentStory?.id]);

  // Fetch authoritative viewer list when author opens 'Viewed by'
  useEffect(() => {
    if (!target || !viewersOpen || !currentSeq?.isSelf || !currentStory?.id) return;
    let active = true;
    const storyId = currentStory.id;
    setLoadingViewers(true);
    apiFetch<{ storyId: string; viewCount: number; viewers: StoryViewerItem[] }>(
      `/api/stories/${encodeURIComponent(storyId)}/viewers`
    )
      .then((res) => {
        if (!active) return;
        setSyncedViewersByStory((prev) => ({
          ...prev,
          [storyId]: Array.isArray(res.viewers) ? res.viewers : [],
        }));
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingViewers(false);
      });
    return () => {
      active = false;
    };
  }, [target, viewersOpen, currentSeq?.isSelf, currentStory?.id]);

  const spawnFloatingHearts = useCallback((count = 3) => {
    const batch: FloatingHeart[] = Array.from({ length: count }, (_, idx) => {
      heartCounterRef.current += 1;
      return {
        id: heartCounterRef.current,
        offsetX: (idx - Math.floor(count / 2)) * 22 + Math.round((Math.random() - 0.5) * 14),
      };
    });
    setFloatingHearts((prev) => [...prev.slice(-12), ...batch]);
    window.setTimeout(() => {
      const batchIds = new Set(batch.map((b) => b.id));
      setFloatingHearts((prev) => prev.filter((h) => !batchIds.has(h.id)));
    }, 950);
  }, []);

  // Show real-time incoming reaction burst when a peer reacts to the story currently open
  useEffect(() => {
    if (!target || !currentStory || !lastStoryReaction) return;
    if (lastStoryReaction.storyId !== currentStory.id) return;
    if (lastStoryReaction.reactedAt <= lastHandledEventRef.current) return;
    lastHandledEventRef.current = lastStoryReaction.reactedAt;

    if (lastStoryReaction.liked && lastStoryReaction.reactorId !== selfUser.id) {
      spawnFloatingHearts(4);
      setReactionToast(`${lastStoryReaction.reactorName} ❤️`);
      const timer = window.setTimeout(() => setReactionToast(null), 2600);
      return () => window.clearTimeout(timer);
    }
  }, [target, currentStory, lastStoryReaction, selfUser.id, spawnFloatingHearts]);

  const goNext = useCallback(() => {
    if (!currentSeq) {
      onClose();
      return;
    }
    if (itemIdx + 1 < currentSeq.stories.length) {
      setItemIdx((i) => i + 1);
      return;
    }
    if (seqIdx + 1 < sequences.length) {
      const nextSeq = sequences[seqIdx + 1];
      setSeqIdx((s) => s + 1);
      const firstUnread = nextSeq.stories.findIndex((st) => !st.viewedByMe);
      setItemIdx(firstUnread >= 0 ? firstUnread : 0);
      return;
    }
    onClose();
  }, [currentSeq, itemIdx, seqIdx, sequences, onClose]);

  const goPrev = useCallback(() => {
    if (itemIdx > 0) {
      setItemIdx((i) => i - 1);
      return;
    }
    if (seqIdx > 0) {
      const prevSeq = sequences[seqIdx - 1];
      setSeqIdx((s) => s - 1);
      setItemIdx(Math.max(0, prevSeq.stories.length - 1));
    }
  }, [itemIdx, seqIdx, sequences]);

  // Mark viewed on backend
  useEffect(() => {
    if (!target || !currentSeq || !currentStory || currentSeq.isSelf) return;
    if (currentStory.viewedByMe || viewedIdsRef.current.has(currentStory.id)) return;
    viewedIdsRef.current.add(currentStory.id);
    apiFetch(`/api/stories/${encodeURIComponent(currentStory.id)}/view`, {
      method: 'POST',
    })
      .then(() => onRefreshStories())
      .catch(() => {});
  }, [target, currentSeq, currentStory, onRefreshStories]);

  // Auto-advance for text and image stories (paused while 'Viewed by' drawer or deletion is active)
  useEffect(() => {
    if (!target || !currentStory || currentStory.mediaType === 'video' || viewersOpen || deleting) return;
    const timer = window.setTimeout(() => {
      goNext();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [target, currentStory, viewersOpen, deleting, goNext]);

  if (!target || !currentSeq || !currentStory) return null;

  const handleToggleHeart = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (currentSeq.isSelf || reacting) return;

    const prevLiked = Boolean(currentStory.likedByMe);
    const prevCount = Number(currentStory.likeCount) || 0;
    const nextLiked = !prevLiked;
    const optimisticCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));

    if (nextLiked) {
      spawnFloatingHearts(3);
    }
    onStoryReacted?.(currentStory.id, nextLiked, optimisticCount);

    setReacting(true);
    try {
      const res = await apiFetch<{ ok: boolean; storyId: string; liked: boolean; likeCount: number }>(
        `/api/stories/${encodeURIComponent(currentStory.id)}/react`,
        {
          method: 'POST',
          body: JSON.stringify({ liked: nextLiked }),
        }
      );
      onStoryReacted?.(currentStory.id, Boolean(res.liked), Number(res.likeCount) || 0);
    } catch {
      onStoryReacted?.(currentStory.id, prevLiked, prevCount);
    } finally {
      setReacting(false);
    }
  };

  const handleDeleteCurrent = async (e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!currentSeq.isSelf || deleting) return;
    const deletedId = currentStory.id;
    const remainingCount = currentSeq.stories.length - 1;
    setDeleting(true);
    setDeleteError(null);
    try {
      await apiFetch(`/api/stories/${encodeURIComponent(deletedId)}`, {
        method: 'DELETE',
      });
      onStoryDeleted?.(deletedId);
      if (remainingCount <= 0) {
        onClose();
      } else if (itemIdx >= remainingCount) {
        setItemIdx(Math.max(0, remainingCount - 1));
      }
      await onRefreshStories();
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete story.');
    } finally {
      setDeleting(false);
    }
  };

  const likedByMe = Boolean(currentStory.likedByMe);
  const likeCount = Number(currentStory.likeCount) || 0;

  const mergedViewers: StoryViewerItem[] = (() => {
    if (!currentSeq.isSelf) return [];
    const byId = new Map<string, StoryViewerItem>();
    for (const v of syncedViewersByStory[currentStory.id] || []) {
      byId.set(v.id, v);
    }
    for (const v of currentStory.viewers || []) {
      const prev = byId.get(v.id);
      if (!prev || v.viewedAt >= prev.viewedAt) {
        byId.set(v.id, { ...prev, ...v });
      } else {
        byId.set(v.id, { ...v, ...prev, liked: v.liked ?? prev.liked });
      }
    }
    return Array.from(byId.values()).sort(
      (a, b) => Number(b.viewedAt) - Number(a.viewedAt)
    );
  })();

  const displayedViewCount = Math.max(
    Number(currentStory.viewCount) || 0,
    mergedViewers.length
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black text-white">
      <div className="relative flex h-full w-full max-w-md flex-col justify-between overflow-hidden bg-slate-950">
        {/* Progress Bars */}
        <div className="relative z-20 px-3 pt-safe">
          <div className="flex gap-1.5 pt-2.5">
            {currentSeq.stories.map((st, idx) => (
              <div
                key={st.id}
                className="h-1 flex-1 overflow-hidden rounded-full bg-white/30"
              >
                <div
                  className={`h-full rounded-full bg-white transition-all ${
                    idx < itemIdx ? 'w-full' : idx === itemIdx ? 'w-full opacity-95' : 'w-0'
                  }`}
                />
              </div>
            ))}
          </div>

          {/* Author Header */}
          <div className="mt-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Avatar src={currentSeq.avatarUrl} name={currentSeq.name} size="xs" />
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-sm font-bold text-white">{currentSeq.name}</p>
                  <span className="rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white/90">
                    {currentSeq.relationLabel}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-white/75">
                  <span>{formatStoryAgo(currentStory.createdAt)}</span>
                  <span aria-hidden="true">·</span>
                  {currentSeq.isSelf ? (
                    <>
                      <span
                        title={
                          currentStory.visibility === 'friends_of_friends'
                            ? 'Visibility: Friends of Friends — visible to your direct friends and their friends'
                            : 'Visibility: Friends — visible only to your direct friends'
                        }
                        aria-label={
                          currentStory.visibility === 'friends_of_friends'
                            ? 'Visibility: Friends of Friends'
                            : 'Visibility: Friends'
                        }
                        className="inline-flex items-center gap-1 font-medium text-sky-200 cursor-help"
                      >
                        {currentStory.visibility === 'friends_of_friends' ? (
                          <Globe2 className="h-3 w-3 shrink-0" />
                        ) : (
                          <Users className="h-3 w-3 shrink-0" />
                        )}
                        <span>
                          {currentStory.visibility === 'friends_of_friends'
                            ? 'Friends of Friends'
                            : 'Friends'}
                        </span>
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        title={`Expires at ${new Date(currentStory.expiresAt).toLocaleString()}`}
                        aria-label={`Expires in ${formatExpiryCountdown(currentStory.expiresAt, nowMs)}`}
                        className="inline-flex items-center gap-1 font-medium text-amber-200 tabular-nums"
                      >
                        <Clock className="h-3 w-3 shrink-0" />
                        <span>{formatExpiryCountdown(currentStory.expiresAt, nowMs)}</span>
                      </span>
                    </>
                  ) : (
                    <span>
                      {currentStory.visibility === 'friends_of_friends'
                        ? 'Friends of Friends'
                        : 'Friends'}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {currentStory.mediaType === 'video' && (
                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/60"
                >
                  {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
                </button>
              )}
              {currentSeq.isSelf && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAddMoreStory();
                  }}
                  aria-label="Add story"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/60"
                >
                  <Plus className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Close story viewer"
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/60"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Media / Text Body */}
        <div
          style={
            currentStory.mediaType === 'text'
              ? getStoryBgCssStyle(currentStory.bgStyle)
              : undefined
          }
          className="absolute inset-0 flex items-center justify-center"
        >
          {currentStory.mediaType === 'text' && (
            <p
              style={{
                color: /^#[0-9a-fA-F]{6}$/.test(currentStory.textColor || '')
                  ? currentStory.textColor
                  : '#FFFFFF',
                fontFamily: getStoryFontFamily(currentStory.fontStyle),
              }}
              className={`px-8 text-center font-bold drop-shadow-xs whitespace-pre-wrap break-words ${getStoryTextSizeOption(currentStory.textSize).viewerClass}`}
            >
              {currentStory.textContent}
            </p>
          )}

          {currentStory.mediaType === 'image' && currentStory.mediaUrl && (
            <img
              src={resolveApiUrl(currentStory.mediaUrl)}
              alt={currentStory.textContent || 'Story photo'}
              className="max-h-full max-w-full object-contain"
            />
          )}

          {currentStory.mediaType === 'video' && currentStory.mediaUrl && (
            <video
              ref={videoRef}
              key={currentStory.id}
              src={resolveApiUrl(currentStory.mediaUrl)}
              autoPlay
              playsInline
              muted={muted}
              onEnded={goNext}
              className="max-h-full max-w-full object-contain"
            />
          )}
        </div>

        {/* Floating Hearts Overlay */}
        {floatingHearts.length > 0 && (
          <div className="pointer-events-none fixed bottom-24 z-30 flex items-center justify-center w-full max-w-md">
            {floatingHearts.map((fh) => (
              <Heart
                key={fh.id}
                style={{ transform: `translateX(${fh.offsetX}px)` }}
                className="absolute h-8 w-8 fill-rose-500 text-rose-500 animate-bounce drop-shadow-lg"
              />
            ))}
          </div>
        )}

        {/* Left / Right Tap Areas */}
        <button
          type="button"
          onClick={goPrev}
          aria-label="Previous story"
          className="absolute inset-y-20 start-0 z-10 w-1/3 flex items-center justify-start ps-2 opacity-0 hover:opacity-100 transition-opacity"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40">
            <ChevronLeft className="h-5 w-5" />
          </span>
        </button>

        <button
          type="button"
          onClick={goNext}
          aria-label="Next story"
          className="absolute inset-y-20 end-0 z-10 w-1/3 flex items-center justify-end pe-2 opacity-0 hover:opacity-100 transition-opacity"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/40">
            <ChevronRight className="h-5 w-5" />
          </span>
        </button>

        {/* Bottom Caption, Reaction Bar & View Count */}
        <div className="relative z-20 px-4 pb-6 pt-8 bg-gradient-to-t from-black/80 via-black/40 to-transparent">
          {reactionToast && (
            <div className="mb-2 flex justify-center">
              <span className="rounded-full bg-rose-500/90 px-3 py-1 text-xs font-bold text-white shadow">
                {reactionToast}
              </span>
            </div>
          )}

          {currentStory.mediaType !== 'text' && currentStory.textContent && (
            <p className="mb-3 text-center text-sm font-medium text-white drop-shadow">
              {currentStory.textContent}
            </p>
          )}

          {deleteError && (
            <p className="mb-2 text-center text-xs font-medium text-rose-300">{deleteError}</p>
          )}

          {currentSeq.isSelf ? (
            <div className="flex items-center justify-between gap-2 text-xs font-semibold text-white/95">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setViewersOpen(true);
                }}
                aria-label={`Viewed by ${displayedViewCount}`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-md hover:bg-white/25 active:scale-95 transition-all whitespace-nowrap shrink-0"
              >
                <Eye className="h-4 w-4 shrink-0" />
                <span>Viewed by</span>
                <span className="tabular-nums font-bold">{displayedViewCount}</span>
                <ChevronUp className="h-4 w-4 shrink-0 text-white/80" />
              </button>
              <div className="flex items-center gap-2 shrink-0">
                <div className="flex items-center gap-1 text-rose-300 px-1.5">
                  <Heart className={`h-4 w-4 ${likeCount > 0 ? 'fill-rose-500 text-rose-500' : ''}`} />
                  <span className="tabular-nums">{likeCount}</span>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteCurrent}
                  disabled={deleting}
                  aria-label="Delete Story"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-rose-400/30 bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-200 backdrop-blur-md hover:bg-rose-500/35 active:scale-95 transition-all disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-4 w-4 shrink-0" />
                  <span>{deleting ? 'Deleting...' : 'Delete Story'}</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleToggleHeart}
                disabled={reacting}
                aria-label={likedByMe ? 'Remove heart reaction' : 'Send heart reaction'}
                aria-pressed={likedByMe}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold backdrop-blur-md transition-all active:scale-95 ${
                  likedByMe
                    ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/30'
                    : 'bg-white/15 text-white hover:bg-white/25'
                }`}
              >
                <Heart
                  className={`h-5 w-5 transition-transform ${
                    likedByMe ? 'fill-white text-white scale-110' : 'text-white'
                  }`}
                />
                <span>{likedByMe ? 'Liked' : 'Love'}</span>
                {likeCount > 0 && (
                  <span className="rounded-full bg-black/25 px-1.5 py-0.5 text-xs tabular-nums">
                    {likeCount}
                  </span>
                )}
              </button>
            </div>
          )}
        </div>

        {/* Author-only 'Viewed by' Bottom Sheet */}
        {currentSeq.isSelf && viewersOpen && (
          <>
            <div
              onClick={() => setViewersOpen(false)}
              className="absolute inset-0 z-30 bg-black/50 backdrop-blur-xs"
            />
            <div
              role="dialog"
              aria-label="Viewed by"
              className="absolute inset-x-0 bottom-0 z-40 flex max-h-[65%] flex-col rounded-t-3xl border-t border-white/15 bg-slate-900/95 text-white shadow-2xl backdrop-blur-md"
            >
              <div className="mx-auto mt-3 mb-1.5 h-1.5 w-10 rounded-full bg-white/25 shrink-0" />
              <div className="flex items-center justify-between border-b border-white/10 px-4 pb-3">
                <div className="flex items-center gap-2 text-sm font-bold text-white">
                  <Eye className="h-4 w-4 text-sky-400" />
                  <span>Viewed by</span>
                  <span aria-hidden="true" className="text-white/40">
                    ·
                  </span>
                  <span className="tabular-nums text-white/80">{displayedViewCount}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setViewersOpen(false)}
                  aria-label="Close viewed by list"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto px-4 py-1 pb-safe">
                {loadingViewers && mergedViewers.length === 0 ? (
                  <div className="py-10 text-center text-sm text-white/60">
                    Loading viewers...
                  </div>
                ) : mergedViewers.length === 0 ? (
                  <div className="py-10 text-center text-sm text-white/60">
                    No views yet. Friends who see this story will appear here.
                  </div>
                ) : (
                  <div>
                    {mergedViewers.map((viewer) => (
                      <div
                        key={viewer.id}
                        className="flex min-h-[56px] items-center justify-between gap-3 border-b border-white/10 py-2.5 last:border-b-0"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <Avatar
                            src={viewer.avatarUrl}
                            name={viewer.displayName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-white">
                              {viewer.displayName}
                            </p>
                            <p className="text-xs text-white/60">
                              {formatStoryAgo(viewer.viewedAt)}
                            </p>
                          </div>
                        </div>
                        {viewer.liked && (
                          <Heart
                            aria-label="Liked story"
                            className="h-4 w-4 shrink-0 fill-rose-500 text-rose-500"
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
