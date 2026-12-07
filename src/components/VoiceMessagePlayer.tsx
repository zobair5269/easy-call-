import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { getAuthToken, resolveApiUrl } from '../lib/api';

interface VoiceMessagePlayerProps {
  messageId: string;
  mediaUrl: string;
  durationSec?: number;
  mine: boolean;
}

const SPEEDS = [1, 1.5, 2] as const;

function formatAudioTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function buildWaveformBars(seed: string, count = 24): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < count; i++) {
    hash ^= (i + 1) * 31;
    hash = Math.imul(hash, 16777619);
    const val = Math.abs(hash % 100) / 100;
    bars.push(0.26 + val * 0.74);
  }
  return bars;
}

export const VoiceMessagePlayer: React.FC<VoiceMessagePlayerProps> = ({
  messageId,
  mediaUrl,
  durationSec = 0,
  mine,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const fallbackAttemptedRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [totalDuration, setTotalDuration] = useState(durationSec > 0 ? durationSec : 0);
  const [speedIdx, setSpeedIdx] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);

  const bars = useMemo(() => buildWaveformBars(messageId, 24), [messageId]);
  const speed = SPEEDS[speedIdx];
  const resolvedSrc = useMemo(() => resolveApiUrl(mediaUrl), [mediaUrl]);
  const activeSrc = fallbackSrc || resolvedSrc;

  useEffect(() => {
    fallbackAttemptedRef.current = false;
    setLoadError(false);
    setPlaying(false);
    setCurrentTime(0);
    setFallbackSrc(null);
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, [resolvedSrc]);

  useEffect(() => {
    return () => {
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (durationSec > 0 && totalDuration === 0) {
      setTotalDuration(durationSec);
    }
  }, [durationSec, totalDuration]);

  useEffect(() => {
    const onOtherVoicePlay = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string }>).detail;
      if (detail?.id && detail.id !== messageId && audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
        setPlaying(false);
      }
    };
    window.addEventListener('easycall:voice-play', onOtherVoicePlay);
    return () => {
      window.removeEventListener('easycall:voice-play', onOtherVoicePlay);
      if (audioRef.current) {
        audioRef.current.pause();
      }
    };
  }, [messageId]);

  const loadAuthenticatedBlob = useCallback(async (): Promise<string | null> => {
    if (fallbackAttemptedRef.current) return blobUrlRef.current;
    fallbackAttemptedRef.current = true;
    try {
      const tok = getAuthToken();
      const headers = new Headers();
      if (tok) headers.set('Authorization', `Bearer ${tok}`);
      const resp = await fetch(resolvedSrc, {
        credentials: 'include',
        headers,
      });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (!blob || blob.size === 0) return null;
      const objUrl = URL.createObjectURL(blob);
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
      }
      blobUrlRef.current = objUrl;
      setFallbackSrc(objUrl);
      setLoadError(false);
      return objUrl;
    } catch {
      return null;
    }
  }, [resolvedSrc]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    setLoadError(false);
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }
    window.dispatchEvent(new CustomEvent('easycall:voice-play', { detail: { id: messageId } }));
    try {
      audio.playbackRate = speed;
      await audio.play();
      setPlaying(true);
    } catch {
      const blobUrl = await loadAuthenticatedBlob();
      if (blobUrl && audioRef.current) {
        try {
          audioRef.current.src = blobUrl;
          audioRef.current.playbackRate = speed;
          await audioRef.current.play();
          setPlaying(true);
          return;
        } catch {
          // Fall through to error
        }
      }
      setLoadError(true);
      setPlaying(false);
    }
  };

  const cycleSpeed = () => {
    const nextIdx = (speedIdx + 1) % SPEEDS.length;
    setSpeedIdx(nextIdx);
    if (audioRef.current) {
      audioRef.current.playbackRate = SPEEDS[nextIdx];
    }
  };

  const seekToBar = (barIndex: number) => {
    const audio = audioRef.current;
    const dur =
      audio && Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration
        : totalDuration;
    if (!audio || !dur || dur <= 0) return;
    const ratio = Math.min(1, Math.max(0, barIndex / (bars.length - 1)));
    const nextTime = ratio * dur;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  };

  const effectiveDuration = totalDuration > 0 ? totalDuration : durationSec;
  const progress =
    effectiveDuration > 0 ? Math.min(1, Math.max(0, currentTime / effectiveDuration)) : 0;
  const activeBars = Math.round(progress * bars.length);

  return (
    <div className="min-w-[210px] sm:min-w-[238px] max-w-full">
      <audio
        ref={audioRef}
        src={activeSrc}
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setTotalDuration(d);
          }
          setLoadError(false);
        }}
        onTimeUpdate={(e) => {
          setCurrentTime(e.currentTarget.currentTime || 0);
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setPlaying(false);
          if (!fallbackAttemptedRef.current) {
            void loadAuthenticatedBlob().then((u) => {
              if (!u) setLoadError(true);
            });
          } else {
            setLoadError(true);
          }
        }}
      />

      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void togglePlay()}
          aria-label={playing ? 'Pause voice message' : 'Play voice message'}
          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-transform active:scale-95 ${
            mine
              ? 'bg-white/20 text-white hover:bg-white/30'
              : 'bg-[#0088FF] text-white hover:bg-[#0075DB]'
          }`}
        >
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ms-0.5" />}
        </button>

        <div className="flex-1 min-w-0">
          <div
            className="flex h-7 items-center gap-[2px] cursor-pointer"
            role="slider"
            aria-label="Voice message playback position"
            aria-valuemin={0}
            aria-valuemax={Math.round(effectiveDuration || 0)}
            aria-valuenow={Math.round(currentTime)}
          >
            {bars.map((heightRatio, idx) => {
              const filled = idx < activeBars || (playing && idx === activeBars);
              return (
                <button
                  key={idx}
                  type="button"
                  onClick={() => seekToBar(idx)}
                  aria-label={`Seek to ${Math.round((idx / bars.length) * 100)}%`}
                  className="flex-1 h-full flex items-center justify-center p-0 bg-transparent border-0"
                >
                  <span
                    style={{ height: `${Math.round(heightRatio * 22)}px` }}
                    className={`w-[2.5px] rounded-full transition-colors ${
                      mine
                        ? filled
                          ? 'bg-white'
                          : 'bg-white/40'
                        : filled
                        ? 'bg-[#0088FF]'
                        : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                </button>
              );
            })}
          </div>

          <div
            className={`mt-0.5 flex items-center justify-between text-[10.5px] tabular-nums ${
              mine ? 'text-sky-100' : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <span>
              {playing || currentTime > 0
                ? formatAudioTime(currentTime)
                : formatAudioTime(effectiveDuration)}
            </span>
            {loadError ? (
              <span className="text-rose-200 dark:text-rose-400">Audio unavailable</span>
            ) : (
              <button
                type="button"
                onClick={cycleSpeed}
                aria-label="Change playback speed"
                className={`rounded-md px-1.5 py-0.5 font-semibold text-[10px] ${
                  mine
                    ? 'bg-white/15 text-white hover:bg-white/25'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {speed}x
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
