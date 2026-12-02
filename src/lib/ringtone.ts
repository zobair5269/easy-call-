import { setNativeRingtone } from './nativeBridge';

export type RomanticRingtoneId =
  | 'imo_velvet'
  | 'sunset_kalimba'
  | 'midnight_love'
  | 'crystal_dew'
  | 'golden_heart';

export interface RomanticRingtoneOption {
  id: RomanticRingtoneId;
  title: string;
  subtitle: string;
  file: string;
  durationLabel: string;
}

export const ROMANTIC_RINGTONES: RomanticRingtoneOption[] = [
  {
    id: 'imo_velvet',
    title: 'Imo Romantic Breeze',
    subtitle: 'Imo style · Sweet marimba and bright romantic chime',
    file: '/ringtones/imo_velvet.wav',
    durationLabel: '4.8s',
  },
  {
    id: 'sunset_kalimba',
    title: 'Sunset Kalimba',
    subtitle: 'Soft kalimba and harp · Calm romantic melody',
    file: '/ringtones/sunset_kalimba.wav',
    durationLabel: '5.2s',
  },
  {
    id: 'midnight_love',
    title: 'Midnight Love Harp',
    subtitle: 'Expressive love harp · Melodic and soothing',
    file: '/ringtones/midnight_love.wav',
    durationLabel: '5.4s',
  },
  {
    id: 'crystal_dew',
    title: 'Crystal Dew Bells',
    subtitle: 'Crisp crystal bell · Clear and audible from afar',
    file: '/ringtones/crystal_dew.wav',
    durationLabel: '4.6s',
  },
  {
    id: 'golden_heart',
    title: 'Golden Heartbeat',
    subtitle: 'Warm velvet e-piano · Modern romantic vibe',
    file: '/ringtones/golden_heart.wav',
    durationLabel: '5.0s',
  },
];

const RINGTONE_STORAGE_KEY = 'easycall_ringtone_id';

export function getSelectedRingtoneId(): RomanticRingtoneId {
  try {
    const saved = window.localStorage.getItem(RINGTONE_STORAGE_KEY) as RomanticRingtoneId | null;
    if (saved && ROMANTIC_RINGTONES.some((r) => r.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore storage read errors
  }
  return 'imo_velvet';
}

export function setSelectedRingtoneId(id: RomanticRingtoneId): void {
  try {
    window.localStorage.setItem(RINGTONE_STORAGE_KEY, id);
  } catch {
    // Ignore storage write errors
  }
  setNativeRingtone(id);
}

export function getRingtoneFileUrl(id: RomanticRingtoneId): string {
  const found = ROMANTIC_RINGTONES.find((r) => r.id === id);
  return found ? found.file : '/easycall-ringtone.wav';
}

class RingtonePlayer {
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private safetyStopTimer: number | null = null;
  private incomingAudio: HTMLAudioElement | null = null;
  private playToken = 0;

  private playTone(freq: number, durationMs: number, delayMs = 0, gainVal = 0.22) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime + delayMs / 1000;
    const osc = this.ctx.createOscillator();
    const harmonic = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const hGain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    harmonic.type = 'triangle';
    harmonic.frequency.setValueAtTime(freq * 2, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(gainVal, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);

    hGain.gain.setValueAtTime(0.001, now);
    hGain.gain.exponentialRampToValueAtTime(gainVal * 0.3, now + 0.015);
    hGain.gain.exponentialRampToValueAtTime(0.001, now + (durationMs * 0.7) / 1000);

    osc.connect(gain);
    harmonic.connect(hGain);
    gain.connect(this.ctx.destination);
    hGain.connect(this.ctx.destination);

    osc.start(now);
    harmonic.start(now);
    osc.stop(now + durationMs / 1000 + 0.03);
    harmonic.stop(now + durationMs / 1000 + 0.03);
  }

  private scheduleSafetyStop(expectedToken: number) {
    if (this.safetyStopTimer !== null) {
      clearTimeout(this.safetyStopTimer);
    }
    this.safetyStopTimer = window.setTimeout(() => {
      if (this.playToken === expectedToken) {
        this.stop();
      }
    }, 55_000);
  }

  private startRomanticSynthLoop(expectedToken: number) {
    if (this.playToken !== expectedToken) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;
      const phrase = () => {
        if (this.playToken !== expectedToken || this.ctx !== ctx) return;
        // Backup imo-style romantic marimba motif
        this.playTone(659.25, 420, 0, 0.24);
        this.playTone(783.99, 420, 200, 0.25);
        this.playTone(1046.5, 550, 400, 0.28);
        this.playTone(987.77, 400, 640, 0.24);
        this.playTone(783.99, 520, 860, 0.24);
        this.playTone(659.25, 550, 1120, 0.22);

        this.playTone(698.46, 420, 1520, 0.24);
        this.playTone(880.0, 420, 1720, 0.25);
        this.playTone(1174.66, 550, 1920, 0.28);
        this.playTone(1046.5, 420, 2160, 0.25);
        this.playTone(880.0, 480, 2400, 0.24);
        this.playTone(783.99, 550, 2660, 0.23);

        this.playTone(659.25, 380, 3040, 0.24);
        this.playTone(783.99, 380, 3240, 0.25);
        this.playTone(880.0, 450, 3440, 0.26);
        this.playTone(1046.5, 650, 3680, 0.29);
        this.playTone(783.99, 720, 4000, 0.24);
      };
      phrase();
      this.timer = window.setInterval(phrase, 4800);
    } catch {
      // Ignore autoplay restrictions before user gesture
    }
  }

  private playWavUrl(url: string) {
    this.stop();
    const token = this.playToken;
    this.scheduleSafetyStop(token);
    try {
      const audio = new Audio(url);
      audio.loop = true;
      audio.volume = 1.0;
      this.incomingAudio = audio;
      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          if (this.playToken === token && this.incomingAudio === audio) {
            this.incomingAudio = null;
            this.startRomanticSynthLoop(token);
          }
        });
      }
    } catch {
      if (this.playToken === token) {
        this.startRomanticSynthLoop(token);
      }
    }
  }

  preview(id: RomanticRingtoneId) {
    this.playWavUrl(getRingtoneFileUrl(id));
  }

  startIncoming() {
    this.playWavUrl(getRingtoneFileUrl(getSelectedRingtoneId()));
  }

  startOutgoing() {
    this.stop();
    const token = this.playToken;
    this.scheduleSafetyStop(token);
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      this.ctx = ctx;
      const pulse = () => {
        if (this.playToken !== token || this.ctx !== ctx) return;
        this.playTone(440, 750, 0, 0.05);
        this.playTone(480, 750, 0, 0.04);
      };
      pulse();
      this.timer = window.setInterval(pulse, 3000);
    } catch {
      // Ignore autoplay restrictions
    }
  }

  stop() {
    this.playToken += 1;
    if (this.safetyStopTimer !== null) {
      clearTimeout(this.safetyStopTimer);
      this.safetyStopTimer = null;
    }
    if (this.incomingAudio) {
      const audio = this.incomingAudio;
      this.incomingAudio = null;
      try {
        audio.loop = false;
        audio.pause();
        audio.currentTime = 0;
        audio.removeAttribute('src');
        audio.src = '';
        audio.load();
      } catch {
        // Ignore stop errors
      }
    }
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.ctx) {
      const ctx = this.ctx;
      this.ctx = null;
      ctx.close().catch(() => {});
    }
  }
}

export const ringtone = new RingtonePlayer();
