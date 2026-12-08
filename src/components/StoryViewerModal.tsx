import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Eye,
  Flag,
  Globe2,
  Heart,
  MoreVertical,
  Plus,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiFetch, resolveApiUrl } from '../lib/api';
import {
  getStoryBgCssStyle,
  getStoryFontFamily,
  getStoryTextSizeOption,
} from '../lib/storyBackgrounds';
import type {
  SelfUser,
  StoryAuthorGroup,
  StoryEngagementResponse,
  StoryItem,
  StoryLikesSummary,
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
  onStoryViewed?: (storyId: string) => void;
  onStoryReacted?: (storyId: string, liked: boolean, likeCount: number) => void;
  onStoryDeleted?: (storyId: string) => void;
  onClose: () => void;
  onAddMoreStory: () => void;
  onRefreshStories: () => Promise<void> | void;
}

interface FloatingHeart {
  id: number;
  offsetX: number;
  driftX: number;
  rotateDeg: number;
  sizePx: number;
  delayMs: number;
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
  onStoryViewed,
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
          relation: 'self' as const,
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
      relation: g.relation,
      relationLabel: g.relation === 'friend_of_friend' ? 'Friend of Friend' : 'Friend',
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
  const [centerHeartKey, setCenterHeartKey] = useState(0);
  const [buttonHeartPopKey, setButtonHeartPopKey] = useState(0);
  const [reactionToast, setReactionToast] = useState<string | null>(null);
  const [viewersOpen, setViewersOpen] = useState(false);
  const [loadingViewers, setLoadingViewers] = useState(false);
  const [syncedViewersByStory, setSyncedViewersByStory] = useState<
    Record<string, StoryViewerItem[]>
  >({});
  const [likesOpen, setLikesOpen] = useState(false);
  const [loadingLikes, setLoadingLikes] = useState(false);
  const [likesSummaryByStory, setLikesSummaryByStory] = useState<
    Record<string, StoryLikesSummary>
  >({});
  const [engagementOpen, setEngagementOpen] = useState(false);
  const [loadingEngagement, setLoadingEngagement] = useState(false);
  const [engagementScope, setEngagementScope] = useState<'story' | 'all'>('story');
  const [engagementByStory, setEngagementByStory] = useState<
    Record<string, StoryEngagementResponse>
  >({});
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [menuOpen, setMenuOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Spam or misleading');
  const [reportDetails, setReportDetails] = useState('');
  const [reporting, setReporting] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [reportToast, setReportToast] = useState<string | null>(null);
  const [reportedStoryIds, setReportedStoryIds] = useState<string[]>([]);
  const viewedIdsRef = useRef<Set<string>>(new Set());
  const heartCounterRef = useRef(0);
  const lastHandledEventRef = useRef<number>(0);
  const prevTargetRef = useRef<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const centerBurstTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!target) {
      prevTargetRef.current = null;
      setFloatingHearts([]);
      setCenterHeartKey(0);
      setButtonHeartPopKey(0);
      setReactionToast(null);
      setViewersOpen(false);
      setLikesOpen(false);
      setEngagementOpen(false);
      setMenuOpen(false);
      setReportOpen(false);
      setReportError(null);
      setReportToast(null);
      return;
    }
    if (prevTargetRef.current === target) {
      return;
    }
    prevTargetRef.current = target;
    setViewersOpen(false);
    setLikesOpen(false);
    setEngagementOpen(false);
    setMenuOpen(false);
    setReportOpen(false);
    setReportError(null);
    setSeqIdx(initialSeqIdx);
    const chosen = sequences[initialSeqIdx];
    if (chosen && !chosen.isSelf) {
      const firstUnread = chosen.stories.findIndex((st) => !st.viewedByMe);
      setItemIdx(firstUnread >= 0 ? firstUnread : 0);
    } else {
      setItemIdx(0);
    }
  }, [target, initialSeqIdx, sequences]);

  const currentSeq = sequences[seqIdx];
  const currentStory = currentSeq?.stories[itemIdx];

  // Close viewer list, likes summary, engagement chart, context menu & report modal when changing slides
  useEffect(() => {
    setViewersOpen(false);
    setLikesOpen(false);
    setEngagementOpen(false);
    setDeleteError(null);
    setMenuOpen(false);
    setReportOpen(false);
    setReportError(null);
  }, [currentStory?.id, currentSeq?.isSelf]);

  // Close context menu when clicking outside
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (ev: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(ev.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [menuOpen]);

  // Live 1-second countdown ticker while the author views their own story
  useEffect(() => {
    if (!target || !currentSeq?.isSelf || !currentStory) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [target, currentSeq?.isSelf, currentStory?.id]);

  // Pause video playback while any bottom sheet or menu is open
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (viewersOpen || likesOpen || engagementOpen || menuOpen || reportOpen) {
      el.pause();
    } else {
      el.play().catch(() => {});
    }
  }, [viewersOpen, likesOpen, engagementOpen, menuOpen, reportOpen, currentStory?.id]);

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

  const fetchLikesSummary = useCallback(async (storyId: string) => {
    setLoadingLikes(true);
    try {
      const res = await apiFetch<StoryLikesSummary>(
        `/api/stories/${encodeURIComponent(storyId)}/likes`
      );
      setLikesSummaryByStory((prev) => ({
        ...prev,
        [storyId]: res,
      }));
    } catch {
      // Ignore transient likes fetch error
    } finally {
      setLoadingLikes(false);
    }
  }, []);

  // Fetch grouped likes summary when user opens the Likes Summary drawer
  useEffect(() => {
    if (!target || !likesOpen || !currentStory?.id) return;
    void fetchLikesSummary(currentStory.id);
  }, [target, likesOpen, currentStory?.id, fetchLikesSummary]);

  const fetchEngagement = useCallback(async (storyId: string) => {
    setLoadingEngagement(true);
    try {
      const tzOffset = new Date().getTimezoneOffset();
      const res = await apiFetch<StoryEngagementResponse>(
        `/api/stories/${encodeURIComponent(storyId)}/engagement?tzOffsetMinutes=${encodeURIComponent(String(tzOffset))}`
      );
      setEngagementByStory((prev) => ({
        ...prev,
        [storyId]: res,
      }));
    } catch {
      // Ignore transient engagement fetch error
    } finally {
      setLoadingEngagement(false);
    }
  }, []);

  // Fetch 24-hour engagement analytics when story author opens the chart drawer
  useEffect(() => {
    if (!target || !engagementOpen || !currentSeq?.isSelf || !currentStory?.id) return;
    void fetchEngagement(currentStory.id);
  }, [target, engagementOpen, currentSeq?.isSelf, currentStory?.id, fetchEngagement]);

  const spawnFloatingHearts = useCallback((count = 6, withCenterBurst = false) => {
    const batch: FloatingHeart[] = Array.from({ length: count }, (_, idx) => {
      heartCounterRef.current += 1;
      const spread = (idx - (count - 1) / 2) * 14;
      return {
        id: heartCounterRef.current,
        offsetX: Math.round(spread + (Math.random() - 0.5) * 16),
        driftX: Math.round((Math.random() - 0.5) * 38),
        rotateDeg: Math.round((Math.random() - 0.5) * 26),
        sizePx: 22 + Math.round(Math.random() * 14),
        delayMs: idx * 55,
      };
    });
    setFloatingHearts((prev) => [...prev.slice(-18), ...batch]);
    if (withCenterBurst) {
      setCenterHeartKey((k) => k + 1);
      if (centerBurstTimerRef.current !== null) {
        window.clearTimeout(centerBurstTimerRef.current);
      }
      centerBurstTimerRef.current = window.setTimeout(() => {
        setCenterHeartKey(0);
        centerBurstTimerRef.current = null;
      }, 820);
    }
    window.setTimeout(() => {
      const batchIds = new Set(batch.map((b) => b.id));
      setFloatingHearts((prev) => prev.filter((h) => !batchIds.has(h.id)));
    }, 1450);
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
      if (likesOpen) {
        void fetchLikesSummary(currentStory.id);
      }
      if (engagementOpen && currentSeq?.isSelf) {
        void fetchEngagement(currentStory.id);
      }
      return () => window.clearTimeout(timer);
    }
    if (likesOpen) {
      void fetchLikesSummary(currentStory.id);
    }
    if (engagementOpen && currentSeq?.isSelf) {
      void fetchEngagement(currentStory.id);
    }
  }, [
    target,
    currentStory,
    currentSeq?.isSelf,
    lastStoryReaction,
    selfUser.id,
    spawnFloatingHearts,
    likesOpen,
    engagementOpen,
    fetchLikesSummary,
    fetchEngagement,
  ]);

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

  const onStoryViewedRef = useRef(onStoryViewed);
  onStoryViewedRef.current = onStoryViewed;
  const onRefreshStoriesRef = useRef(onRefreshStories);
  onRefreshStoriesRef.current = onRefreshStories;

  // Mark viewed on backend and update local story group badge immediately
  useEffect(() => {
    if (!target || !currentSeq || !currentStory || currentSeq.isSelf) return;
    if (currentStory.viewedByMe || viewedIdsRef.current.has(currentStory.id)) return;
    const storyId = currentStory.id;
    viewedIdsRef.current.add(storyId);
    onStoryViewedRef.current?.(storyId);
    apiFetch(`/api/stories/${encodeURIComponent(storyId)}/view`, {
      method: 'POST',
    })
      .then(() => {
        void onRefreshStoriesRef.current?.();
      })
      .catch(() => {
        viewedIdsRef.current.delete(storyId);
      });
  }, [target, currentSeq?.isSelf, currentStory?.id, currentStory?.viewedByMe]);

  // Auto-advance for text and image stories (paused while drawers, menus, or deletion are active)
  useEffect(() => {
    if (
      !target ||
      !currentStory ||
      currentStory.mediaType === 'video' ||
      viewersOpen ||
      likesOpen ||
      engagementOpen ||
      menuOpen ||
      reportOpen ||
      deleting
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      goNext();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [target, currentStory, viewersOpen, likesOpen, engagementOpen, menuOpen, reportOpen, deleting, goNext]);

  if (!target || !currentSeq || !currentStory) return null;

  const handleToggleHeart = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (currentSeq.isSelf || reacting) return;

    const prevLiked = Boolean(currentStory.likedByMe);
    const prevCount = Number(currentStory.likeCount) || 0;
    const nextLiked = !prevLiked;
    const optimisticCount = Math.max(0, prevCount + (nextLiked ? 1 : -1));

    if (nextLiked) {
      setButtonHeartPopKey((k) => k + 1);
      spawnFloatingHearts(6, true);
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
      if (likesOpen || likesSummaryByStory[currentStory.id]) {
        void fetchLikesSummary(currentStory.id);
      }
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

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (currentSeq.isSelf || reporting) return;
    const storyId = currentStory.id;
    setReporting(true);
    setReportError(null);
    try {
      await apiFetch<{ ok: boolean; reportId: string }>(
        `/api/stories/${encodeURIComponent(storyId)}/report`,
        {
          method: 'POST',
          body: JSON.stringify({
            reason: reportReason,
            details: reportDetails.trim(),
          }),
        }
      );
      setReportedStoryIds((prev) => (prev.includes(storyId) ? prev : [...prev, storyId]));
      setReportOpen(false);
      setReportDetails('');
      setReportToast('Report submitted. Thank you.');
      window.setTimeout(() => setReportToast(null), 3200);
    } catch (err) {
      setReportError(err instanceof Error ? err.message : 'Unable to submit report.');
    } finally {
      setReporting(false);
    }
  };

  const isAlreadyReported = reportedStoryIds.includes(currentStory.id);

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
                <div className="flex items-center gap-1.5 min-w-0">
                  <p className="truncate text-sm font-bold text-white">{currentSeq.name}</p>
                  {currentSeq.isSelf ? (
                    <span className="shrink-0 rounded-md bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold text-white/90">
                      My Story
                    </span>
                  ) : (
                    <span
                      title={
                        currentSeq.relation === 'friend_of_friend'
                          ? 'Viewing as a friend of a friend'
                          : 'Viewing as a direct friend'
                      }
                      aria-label={`Viewing as ${currentSeq.relationLabel}`}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                        currentSeq.relation === 'friend_of_friend'
                          ? 'border-violet-300/40 bg-violet-500/30 text-violet-100'
                          : 'border-sky-300/40 bg-sky-500/30 text-sky-100'
                      }`}
                    >
                      {currentSeq.relation === 'friend_of_friend' ? (
                        <Globe2 className="h-3 w-3 shrink-0" />
                      ) : (
                        <Users className="h-3 w-3 shrink-0" />
                      )}
                      <span>{currentSeq.relationLabel}</span>
                    </span>
                  )}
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
              {currentSeq.isSelf ? (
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
              ) : (
                <div ref={menuRef} className="relative">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuOpen((prev) => !prev);
                    }}
                    aria-label="Story options"
                    aria-haspopup="menu"
                    aria-expanded={menuOpen}
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-black/40 text-white hover:bg-black/60"
                  >
                    <MoreVertical className="h-4 w-4" />
                  </button>
                  {menuOpen && (
                    <div
                      role="menu"
                      aria-label="Story menu"
                      onClick={(e) => e.stopPropagation()}
                      className="absolute end-0 top-full mt-1.5 z-50 w-44 rounded-xl border border-white/15 bg-slate-900/95 p-1 shadow-xl backdrop-blur-md"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMenuOpen(false);
                          setReportError(null);
                          setReportOpen(true);
                        }}
                        className="flex w-full min-h-[44px] items-center gap-2.5 rounded-lg px-3 py-2 text-start text-sm font-semibold text-rose-300 hover:bg-white/10"
                      >
                        <Flag className="h-4 w-4 shrink-0" />
                        <span>{isAlreadyReported ? 'Reported' : 'Report'}</span>
                      </button>
                    </div>
                  )}
                </div>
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

        {/* Center Heart Burst Feedback */}
        {centerHeartKey > 0 && (
          <div
            key={centerHeartKey}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center"
          >
            <Heart className="h-24 w-24 fill-rose-500 text-rose-400 animate-story-heart-burst drop-shadow-[0_10px_28px_rgba(244,63,94,0.65)]" />
          </div>
        )}

        {/* Floating Hearts Stream Overlay */}
        {floatingHearts.length > 0 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-20 end-12 z-30 flex items-center justify-center"
          >
            {floatingHearts.map((fh) => (
              <Heart
                key={fh.id}
                style={
                  {
                    width: `${fh.sizePx}px`,
                    height: `${fh.sizePx}px`,
                    animationDelay: `${fh.delayMs}ms`,
                    '--heart-x': `${fh.offsetX}px`,
                    '--heart-drift': `${fh.driftX}px`,
                    '--heart-rot': `${fh.rotateDeg}deg`,
                  } as React.CSSProperties
                }
                className="absolute fill-rose-500 text-rose-400 opacity-0 animate-story-heart-float drop-shadow-lg"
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

          {reportToast && (
            <div className="mb-2 flex justify-center">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600/95 px-3 py-1 text-xs font-semibold text-white shadow">
                <Check className="h-3.5 w-3.5" />
                <span>{reportToast}</span>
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
            <div className="flex items-center justify-between gap-1.5 text-xs font-semibold text-white/95">
              <div className="flex items-center gap-1.5 min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLikesOpen(false);
                    setEngagementOpen(false);
                    setViewersOpen(true);
                  }}
                  aria-label={`Viewed by ${displayedViewCount}`}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/15 px-2.5 py-2 text-xs font-semibold text-white backdrop-blur-md hover:bg-white/25 active:scale-95 transition-all whitespace-nowrap shrink-0"
                >
                  <Eye className="h-4 w-4 shrink-0" />
                  <span>Viewed by</span>
                  <span className="tabular-nums font-bold">{displayedViewCount}</span>
                  <ChevronUp className="h-3.5 w-3.5 shrink-0 text-white/80" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setViewersOpen(false);
                    setEngagementOpen(false);
                    setLikesOpen(true);
                  }}
                  aria-label={`Likes summary: ${likeCount}`}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-rose-400/25 bg-rose-500/15 px-2.5 py-2 text-xs font-semibold text-rose-200 backdrop-blur-md hover:bg-rose-500/25 active:scale-95 transition-all whitespace-nowrap shrink-0"
                >
                  <Heart className={`h-4 w-4 shrink-0 ${likeCount > 0 ? 'fill-rose-500 text-rose-500' : ''}`} />
                  <span className="tabular-nums font-bold">{likeCount}</span>
                  <ChevronUp className="h-3.5 w-3.5 shrink-0 text-rose-200/80" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setViewersOpen(false);
                    setLikesOpen(false);
                    setEngagementOpen(true);
                  }}
                  aria-label="24-hour engagement chart"
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-full border border-sky-400/30 bg-sky-500/20 px-2.5 py-2 text-xs font-semibold text-sky-100 backdrop-blur-md hover:bg-sky-500/30 active:scale-95 transition-all whitespace-nowrap shrink-0"
                >
                  <BarChart3 className="h-4 w-4 shrink-0 text-sky-300" />
                  <span>Stats</span>
                </button>
              </div>
              <button
                type="button"
                onClick={handleDeleteCurrent}
                disabled={deleting}
                aria-label="Delete Story"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-full border border-rose-400/30 bg-rose-500/20 px-2.5 py-2 text-xs font-semibold text-rose-200 backdrop-blur-md hover:bg-rose-500/35 active:scale-95 transition-all disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-4 w-4 shrink-0" />
                <span className="hidden min-[380px]:inline">
                  {deleting ? 'Deleting...' : 'Delete'}
                </span>
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setLikesOpen(true);
                }}
                aria-label={`View likes summary (${likeCount})`}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-white/15 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur-md hover:bg-white/25 active:scale-95 transition-all whitespace-nowrap shrink-0"
              >
                <Heart className={`h-4 w-4 shrink-0 ${likeCount > 0 ? 'fill-rose-500 text-rose-500' : 'text-white/80'}`} />
                <span className="tabular-nums font-bold">{likeCount}</span>
                <span>{likeCount === 1 ? 'Like' : 'Likes'}</span>
                <ChevronUp className="h-3.5 w-3.5 shrink-0 text-white/80" />
              </button>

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
                  key={buttonHeartPopKey}
                  className={`h-5 w-5 transition-transform ${
                    likedByMe
                      ? 'fill-white text-white scale-110 animate-story-heart-pop'
                      : 'text-white'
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

        {/* Likes Summary Bottom Sheet (Grouped by Friends & Friends-of-Friends) */}
        {likesOpen && (() => {
          const summary = likesSummaryByStory[currentStory.id];
          const friendLikers = summary?.friends || [];
          const fofLikers = summary?.friendsOfFriends || [];
          const totalLikesCount = summary ? summary.likeCount : likeCount;
          return (
            <>
              <div
                onClick={() => setLikesOpen(false)}
                className="absolute inset-0 z-30 bg-black/50 backdrop-blur-xs"
              />
              <div
                role="dialog"
                aria-label="Likes summary"
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-x-0 bottom-0 z-40 flex max-h-[65%] flex-col rounded-t-3xl border-t border-white/15 bg-slate-900/95 text-white shadow-2xl backdrop-blur-md"
              >
                <div className="mx-auto mt-3 mb-1.5 h-1.5 w-10 rounded-full bg-white/25 shrink-0" />
                <div className="flex items-center justify-between border-b border-white/10 px-4 pb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                      <Heart className="h-4 w-4 fill-rose-500 text-rose-500" />
                      <span>Total Likes</span>
                      <span aria-hidden="true" className="text-white/40">
                        ·
                      </span>
                      <span className="tabular-nums text-white/90">{totalLikesCount}</span>
                    </div>
                    {summary && totalLikesCount > 0 && (
                      <p className="mt-0.5 text-[11px] text-white/60">
                        {friendLikers.length} {friendLikers.length === 1 ? 'Friend' : 'Friends'}
                        {` · ${fofLikers.length} ${fofLikers.length === 1 ? 'Friend-of-Friend' : 'Friends-of-Friends'}`}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setLikesOpen(false)}
                    aria-label="Close likes summary"
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto px-4 py-2 pb-safe space-y-4">
                  {loadingLikes && !summary ? (
                    <div className="py-10 text-center text-sm text-white/60">
                      Loading likes...
                    </div>
                  ) : totalLikesCount === 0 ? (
                    <div className="py-10 text-center text-sm text-white/60">
                      No likes yet. People who like this story will appear here.
                    </div>
                  ) : (
                    <>
                      {friendLikers.length > 0 && (
                        <div>
                          <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-sky-300">
                            <span className="inline-flex items-center gap-1.5">
                              <Users className="h-3.5 w-3.5" />
                              <span>Friends</span>
                            </span>
                            <span className="tabular-nums">{friendLikers.length}</span>
                          </div>
                          <div>
                            {friendLikers.map((liker) => (
                              <div
                                key={liker.id}
                                className="flex min-h-[54px] items-center justify-between gap-3 border-b border-white/10 py-2 last:border-b-0"
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <Avatar
                                    src={liker.avatarUrl}
                                    name={liker.displayName}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-white">
                                      {liker.id === selfUser.id
                                        ? `${liker.displayName} (You)`
                                        : liker.displayName}
                                    </p>
                                    <p className="text-xs text-white/60">
                                      {formatStoryAgo(liker.reactedAt)}
                                    </p>
                                  </div>
                                </div>
                                <Heart className="h-4 w-4 shrink-0 fill-rose-500 text-rose-500" />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {fofLikers.length > 0 && (
                        <div>
                          <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-violet-300">
                            <span className="inline-flex items-center gap-1.5">
                              <Globe2 className="h-3.5 w-3.5" />
                              <span>Friends-of-Friends</span>
                            </span>
                            <span className="tabular-nums">{fofLikers.length}</span>
                          </div>
                          <div>
                            {fofLikers.map((liker) => (
                              <div
                                key={liker.id}
                                className="flex min-h-[54px] items-center justify-between gap-3 border-b border-white/10 py-2 last:border-b-0"
                              >
                                <div className="flex min-w-0 items-center gap-3">
                                  <Avatar
                                    src={liker.avatarUrl}
                                    name={liker.displayName}
                                    size="sm"
                                  />
                                  <div className="min-w-0">
                                    <p className="truncate text-sm font-medium text-white">
                                      {liker.displayName}
                                    </p>
                                    <p className="text-xs text-white/60">
                                      {formatStoryAgo(liker.reactedAt)}
                                    </p>
                                  </div>
                                </div>
                                <Heart className="h-4 w-4 shrink-0 fill-rose-500 text-rose-500" />
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </>
          );
        })()}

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
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-bold text-white">
                    <Eye className="h-4 w-4 text-sky-400" />
                    <span>Viewed by</span>
                    <span aria-hidden="true" className="text-white/40">
                      ·
                    </span>
                    <span className="tabular-nums text-white/80">{displayedViewCount}</span>
                  </div>
                  {mergedViewers.length > 0 && (() => {
                    const fofCount = mergedViewers.filter(
                      (v) => v.relation === 'friend_of_friend'
                    ).length;
                    const friendCount = mergedViewers.length - fofCount;
                    return (
                      <p className="mt-0.5 text-[11px] text-white/60">
                        {friendCount} {friendCount === 1 ? 'Friend' : 'Friends'}
                        {fofCount > 0
                          ? ` · ${fofCount} ${fofCount === 1 ? 'Friend of Friend' : 'Friends of Friends'}`
                          : ''}
                      </p>
                    );
                  })()}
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
                    {mergedViewers.map((viewer) => {
                      const isFofViewer = viewer.relation === 'friend_of_friend';
                      return (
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
                              <div className="flex items-center gap-1.5 min-w-0">
                                <p className="truncate text-sm font-medium text-white">
                                  {viewer.displayName}
                                </p>
                                <span
                                  aria-label={isFofViewer ? 'Friend of Friend' : 'Friend'}
                                  className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                                    isFofViewer
                                      ? 'border-violet-400/35 bg-violet-500/20 text-violet-200'
                                      : 'border-sky-400/35 bg-sky-500/20 text-sky-200'
                                  }`}
                                >
                                  {isFofViewer ? (
                                    <Globe2 className="h-2.5 w-2.5 shrink-0" />
                                  ) : (
                                    <Users className="h-2.5 w-2.5 shrink-0" />
                                  )}
                                  <span>{isFofViewer ? 'Friend of Friend' : 'Friend'}</span>
                                </span>
                              </div>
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
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </>
        )}

        {/* Author-only 24-Hour Hourly Engagement Chart Bottom Sheet */}
        {currentSeq.isSelf && engagementOpen && (() => {
          const stats = engagementByStory[currentStory.id];
          const isAllScope = engagementScope === 'all';
          const activeHourly = stats ? (isAllScope ? stats.allHourly : stats.hourly) : [];
          const activeViews = stats
            ? isAllScope
              ? stats.allTotalViews
              : stats.totalViews
            : displayedViewCount;
          const activeLikes = stats
            ? isAllScope
              ? stats.allTotalLikes
              : stats.totalLikes
            : likeCount;
          const activePeak = stats ? (isAllScope ? stats.allPeakHour : stats.peakHour) : null;

          return (
            <>
              <div
                onClick={() => setEngagementOpen(false)}
                className="absolute inset-0 z-30 bg-black/50 backdrop-blur-xs"
              />
              <div
                role="dialog"
                aria-label="24-hour engagement"
                onClick={(e) => e.stopPropagation()}
                className="absolute inset-x-0 bottom-0 z-40 flex max-h-[78%] flex-col rounded-t-3xl border-t border-white/15 bg-slate-900/95 text-white shadow-2xl backdrop-blur-md"
              >
                <div className="mx-auto mt-3 mb-1.5 h-1.5 w-10 rounded-full bg-white/25 shrink-0" />
                <div className="flex items-center justify-between border-b border-white/10 px-4 pb-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-sm font-bold text-white">
                      <BarChart3 className="h-4 w-4 text-sky-400" />
                      <span>24-Hour Engagement</span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-white/60">
                      {activePeak
                        ? `Most active around ${activePeak}`
                        : 'Hourly views and likes over the past 24 hours'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEngagementOpen(false)}
                    aria-label="Close engagement chart"
                    className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto px-4 py-3 pb-safe space-y-3">
                  <div className="flex items-center gap-1.5 rounded-xl bg-white/5 p-1 border border-white/10">
                    <button
                      type="button"
                      onClick={() => setEngagementScope('story')}
                      className={`flex-1 min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                        engagementScope === 'story'
                          ? 'bg-sky-500/25 text-sky-100 border border-sky-400/40'
                          : 'text-white/65 hover:text-white'
                      }`}
                    >
                      This Story
                    </button>
                    <button
                      type="button"
                      onClick={() => setEngagementScope('all')}
                      className={`flex-1 min-h-[36px] rounded-lg px-2.5 text-xs font-semibold transition-colors ${
                        engagementScope === 'all'
                          ? 'bg-sky-500/25 text-sky-100 border border-sky-400/40'
                          : 'text-white/65 hover:text-white'
                      }`}
                    >
                      All 24h Stories
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-sky-300">
                        Views
                      </p>
                      <p className="mt-0.5 text-lg font-bold tabular-nums text-white">
                        {activeViews}
                      </p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-rose-300">
                        Likes
                      </p>
                      <p className="mt-0.5 text-lg font-bold tabular-nums text-white">
                        {activeLikes}
                      </p>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                        Peak Hour
                      </p>
                      <p className="mt-0.5 truncate text-sm font-bold text-white">
                        {activePeak || '—'}
                      </p>
                    </div>
                  </div>

                  {loadingEngagement && !stats ? (
                    <div className="flex h-[210px] items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-sm text-white/60">
                      Loading hourly activity...
                    </div>
                  ) : (
                    <div className="rounded-2xl border border-white/10 bg-white/5 p-3">
                      <div className="h-[205px] w-full min-w-0">
                        <ResponsiveContainer width="100%" height={200}>
                          <BarChart
                            data={activeHourly}
                            margin={{ top: 8, right: 6, left: -24, bottom: 0 }}
                          >
                            <CartesianGrid
                              strokeDasharray="3 3"
                              stroke="rgba(255,255,255,0.1)"
                              vertical={false}
                            />
                            <XAxis
                              dataKey="shortLabel"
                              tick={{ fill: '#94A3B8', fontSize: 10 }}
                              axisLine={{ stroke: 'rgba(255,255,255,0.15)' }}
                              tickLine={false}
                              interval={3}
                            />
                            <YAxis
                              allowDecimals={false}
                              tick={{ fill: '#94A3B8', fontSize: 10 }}
                              axisLine={false}
                              tickLine={false}
                            />
                            <Tooltip
                              cursor={{ fill: 'rgba(255,255,255,0.06)' }}
                              contentStyle={{
                                backgroundColor: '#0F172A',
                                borderColor: 'rgba(255,255,255,0.18)',
                                borderRadius: '12px',
                                fontSize: '12px',
                                color: '#F8FAFC',
                              }}
                              labelFormatter={(_, payload) =>
                                payload?.[0]?.payload?.label || ''
                              }
                            />
                            <Legend
                              wrapperStyle={{ fontSize: '11px', paddingTop: '4px' }}
                            />
                            <Bar
                              dataKey="views"
                              name="Views"
                              fill="#38BDF8"
                              radius={[3, 3, 0, 0]}
                              maxBarSize={14}
                            />
                            <Bar
                              dataKey="likes"
                              name="Likes"
                              fill="#F43F5E"
                              radius={[3, 3, 0, 0]}
                              maxBarSize={14}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </>
          );
        })()}

        {/* Report Story Dialog */}
        {!currentSeq.isSelf && reportOpen && (
          <>
            <div
              onClick={() => !reporting && setReportOpen(false)}
              className="absolute inset-0 z-30 bg-black/60 backdrop-blur-xs"
            />
            <form
              onSubmit={handleSubmitReport}
              onClick={(e) => e.stopPropagation()}
              role="dialog"
              aria-label="Report story"
              className="absolute inset-x-0 bottom-0 z-40 rounded-t-3xl border-t border-white/15 bg-slate-900/95 p-5 pb-safe text-white shadow-2xl backdrop-blur-md space-y-4"
            >
              <div className="mx-auto h-1.5 w-10 rounded-full bg-white/25" />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Flag className="h-4 w-4 text-rose-400" />
                  <h3 className="text-base font-bold text-white">Report Story</h3>
                </div>
                <button
                  type="button"
                  disabled={reporting}
                  onClick={() => setReportOpen(false)}
                  aria-label="Close report dialog"
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <p className="text-xs text-white/70">
                Select why you are flagging {currentSeq.name}&apos;s story:
              </p>

              <div className="flex flex-wrap gap-2">
                {[
                  'Spam or misleading',
                  'Harassment or bullying',
                  'Hate speech or violence',
                  'Inappropriate content',
                  'Other',
                ].map((reasonOpt) => {
                  const selected = reportReason === reasonOpt;
                  return (
                    <button
                      key={reasonOpt}
                      type="button"
                      onClick={() => setReportReason(reasonOpt)}
                      className={`min-h-[38px] rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        selected
                          ? 'border-rose-400 bg-rose-500/25 text-white'
                          : 'border-white/15 bg-white/5 text-white/80 hover:bg-white/10'
                      }`}
                    >
                      {reasonOpt}
                    </button>
                  );
                })}
              </div>

              <textarea
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                rows={2}
                maxLength={500}
                placeholder="Additional details (optional)"
                className="w-full rounded-xl border border-white/15 bg-white/5 px-3 py-2.5 text-sm text-white placeholder:text-white/40 focus:border-rose-400 focus:outline-none"
              />

              {reportError && (
                <p className="text-xs font-medium text-rose-300">{reportError}</p>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={reporting}
                  onClick={() => setReportOpen(false)}
                  className="min-h-[44px] rounded-xl border border-white/20 px-4 py-2 text-sm font-semibold text-white/85 hover:bg-white/10 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reporting || isAlreadyReported}
                  className="min-h-[44px] rounded-xl bg-rose-600 px-5 py-2 text-sm font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
                >
                  {reporting
                    ? 'Submitting...'
                    : isAlreadyReported
                      ? 'Already Reported'
                      : 'Submit Report'}
                </button>
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
};
