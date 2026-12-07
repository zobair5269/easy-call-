import type { NotificationSoundPreset } from '../types/app';

let sharedAudioCtx: AudioContext | null = null;
let lastCueAt = 0;
let lastSentCueAt = 0;
let rxFallbackAudio: HTMLAudioElement | null = null;
let txFallbackAudio: HTMLAudioElement | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function playWavFallback(kind: 'rx' | 'tx', volume: number): void {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return;
  try {
    const src = kind === 'tx' ? './easycall-send-tung.wav' : './easycall-tung.wav';
    let audioEl = kind === 'tx' ? txFallbackAudio : rxFallbackAudio;
    if (!audioEl) {
      audioEl = new Audio(src);
      audioEl.preload = 'auto';
      if (kind === 'tx') txFallbackAudio = audioEl;
      else rxFallbackAudio = audioEl;
    }
    audioEl.volume = volume;
    audioEl.currentTime = 0;
    void audioEl.play().catch(() => {});
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export function playMessageSentCue(enabled = true): void {
  if (!enabled) return;
  const nowMs = Date.now();
  if (nowMs - lastSentCueAt < 120) return;
  lastSentCueAt = nowMs;

  const ctx = getAudioContext();
  if (!ctx || ctx.state !== 'running') {
    playWavFallback('tx', 0.72);
    if (!ctx) return;
  }

  try {
    const startAt = ctx.currentTime + 0.005;
    const notes: Array<{ freq: number; delay: number; dur: number; peak: number; type?: OscillatorType }> = [
      { freq: 783.99, delay: 0, dur: 0.075, peak: 0.14, type: 'sine' },
      { freq: 1174.66, delay: 0.024, dur: 0.16, peak: 0.19, type: 'sine' },
      { freq: 2349.32, delay: 0.024, dur: 0.09, peak: 0.055, type: 'sine' },
    ];
    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type || 'sine';
      osc.frequency.setValueAtTime(n.freq, startAt + n.delay);
      gain.gain.setValueAtTime(0.0001, startAt + n.delay);
      gain.gain.exponentialRampToValueAtTime(n.peak, startAt + n.delay + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + n.delay + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt + n.delay);
      osc.stop(startAt + n.delay + n.dur + 0.015);
    }
  } catch {
    playWavFallback('tx', 0.72);
  }
}

export function playNotificationCue(
  preset: NotificationSoundPreset = 'default',
  vibrate = true,
  forcePreview = false
): void {
  const nowMs = Date.now();
  if (!forcePreview && nowMs - lastCueAt < 450) {
    return;
  }
  lastCueAt = nowMs;

  if (vibrate && preset !== 'silent' && typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([40, 35, 45]);
    } catch {
      // Ignore browser vibration restrictions
    }
  }

  if (preset === 'silent') return;

  const ctx = getAudioContext();
  if (!ctx || (preset === 'default' && ctx.state !== 'running')) {
    playWavFallback('rx', 0.85);
    if (!ctx) return;
  }

  try {
    const startAt = ctx.currentTime + 0.008;
    const notes: Array<{ freq: number; delay: number; dur: number; peak: number; type?: OscillatorType }> =
      preset === 'soft_chime'
        ? [
            { freq: 523.25, delay: 0, dur: 0.16, peak: 0.16, type: 'sine' },
            { freq: 659.25, delay: 0.09, dur: 0.24, peak: 0.18, type: 'sine' },
          ]
        : preset === 'crystal'
          ? [
              { freq: 880, delay: 0, dur: 0.12, peak: 0.14, type: 'triangle' },
              { freq: 1174.66, delay: 0.075, dur: 0.16, peak: 0.16, type: 'triangle' },
              { freq: 1567.98, delay: 0.15, dur: 0.24, peak: 0.14, type: 'triangle' },
            ]
          : [
              // Crisp resonant "Tung" bell chime
              { freq: 739.99, delay: 0, dur: 0.075, peak: 0.14, type: 'sine' },
              { freq: 987.77, delay: 0.032, dur: 0.34, peak: 0.24, type: 'sine' },
              { freq: 1975.53, delay: 0.032, dur: 0.18, peak: 0.08, type: 'sine' },
              { freq: 2963.3, delay: 0.032, dur: 0.12, peak: 0.03, type: 'sine' },
            ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = n.type || (preset === 'crystal' ? 'triangle' : 'sine');
      osc.frequency.setValueAtTime(n.freq, startAt + n.delay);
      gain.gain.setValueAtTime(0.0001, startAt + n.delay);
      gain.gain.exponentialRampToValueAtTime(n.peak, startAt + n.delay + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + n.delay + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt + n.delay);
      osc.stop(startAt + n.delay + n.dur + 0.02);
    }
  } catch {
    playWavFallback('rx', 0.85);
  }
}
