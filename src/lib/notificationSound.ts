import type { NotificationSoundPreset } from '../types/app';

let sharedAudioCtx: AudioContext | null = null;
let lastCueAt = 0;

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
      navigator.vibrate([35, 30, 35]);
    } catch {
      // Ignore browser vibration restrictions
    }
  }

  if (preset === 'silent') return;

  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const startAt = ctx.currentTime + 0.01;
    const notes: Array<{ freq: number; delay: number; dur: number; peak: number }> =
      preset === 'soft_chime'
        ? [
            { freq: 523.25, delay: 0, dur: 0.16, peak: 0.08 },
            { freq: 659.25, delay: 0.1, dur: 0.22, peak: 0.08 },
          ]
        : preset === 'crystal'
          ? [
              { freq: 880, delay: 0, dur: 0.12, peak: 0.07 },
              { freq: 1174.66, delay: 0.08, dur: 0.16, peak: 0.075 },
              { freq: 1567.98, delay: 0.16, dur: 0.22, peak: 0.06 },
            ]
          : [
              { freq: 659.25, delay: 0, dur: 0.12, peak: 0.08 },
              { freq: 880, delay: 0.09, dur: 0.18, peak: 0.085 },
            ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = preset === 'crystal' ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(n.freq, startAt + n.delay);
      gain.gain.setValueAtTime(0.0001, startAt + n.delay);
      gain.gain.exponentialRampToValueAtTime(n.peak, startAt + n.delay + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + n.delay + n.dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt + n.delay);
      osc.stop(startAt + n.delay + n.dur + 0.02);
    }
  } catch {
    // Ignore autoplay restrictions before user gesture
  }
}
