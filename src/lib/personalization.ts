import type { AccentColor, FontScale, PersonalizationSettings, ThemeMode, WallpaperPreset } from '../types/app';

export const PERSONALIZATION_STORAGE_KEY = 'easycall_personalization_v1';
export const UI_LANGUAGE_STORAGE_KEY = 'easycall_ui_language';

export const DEFAULT_PERSONALIZATION: PersonalizationSettings = {
  themeMode: 'system',
  accentColor: 'sky',
  fontSize: 'medium',
  chatWallpaper: 'default',
  chatWallpaperType: 'preset',
  updatedAt: 0,
};

export const ACCENT_COLOR_OPTIONS: Array<{
  id: AccentColor;
  labelKey: 'accentSky' | 'accentTeal' | 'accentIndigo' | 'accentEmerald' | 'accentRose';
  swatch: string;
}> = [
  { id: 'sky', labelKey: 'accentSky', swatch: '#0284c7' },
  { id: 'teal', labelKey: 'accentTeal', swatch: '#0d9488' },
  { id: 'indigo', labelKey: 'accentIndigo', swatch: '#4f46e5' },
  { id: 'emerald', labelKey: 'accentEmerald', swatch: '#059669' },
  { id: 'rose', labelKey: 'accentRose', swatch: '#e11d48' },
];

export const WALLPAPER_PRESET_OPTIONS: Array<{
  id: WallpaperPreset;
  labelKey:
    | 'wallpaperDefault'
    | 'wallpaperOcean'
    | 'wallpaperMint'
    | 'wallpaperLavender'
    | 'wallpaperSunset'
    | 'wallpaperGraphite';
  previewBg: string;
}> = [
  { id: 'default', labelKey: 'wallpaperDefault', previewBg: 'linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%)' },
  { id: 'ocean', labelKey: 'wallpaperOcean', previewBg: 'linear-gradient(135deg, #e0f2fe 0%, #bae6fd 50%, #ccfbf1 100%)' },
  { id: 'mint', labelKey: 'wallpaperMint', previewBg: 'linear-gradient(135deg, #ecfdf5 0%, #a7f3d0 100%)' },
  { id: 'lavender', labelKey: 'wallpaperLavender', previewBg: 'linear-gradient(135deg, #eef2ff 0%, #e9d5ff 100%)' },
  { id: 'sunset', labelKey: 'wallpaperSunset', previewBg: 'linear-gradient(135deg, #fff1f2 0%, #fde68a 100%)' },
  { id: 'graphite', labelKey: 'wallpaperGraphite', previewBg: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)' },
];

export const QUICK_STATUS_PRESETS: string[] = [
  'Available',
  'At work',
  'In a meeting',
  'Busy',
  'Battery low',
  'Only urgent calls',
];

export function normalizePersonalization(
  raw: Partial<PersonalizationSettings> | null | undefined
): PersonalizationSettings {
  const themeMode: ThemeMode =
    raw?.themeMode === 'light' || raw?.themeMode === 'dark' || raw?.themeMode === 'system'
      ? raw.themeMode
      : 'system';
  const accentColor: AccentColor =
    raw?.accentColor === 'sky' ||
    raw?.accentColor === 'teal' ||
    raw?.accentColor === 'indigo' ||
    raw?.accentColor === 'emerald' ||
    raw?.accentColor === 'rose'
      ? raw.accentColor
      : 'sky';
  const fontSize: FontScale =
    raw?.fontSize === 'small' || raw?.fontSize === 'medium' || raw?.fontSize === 'large'
      ? raw.fontSize
      : 'medium';
  const chatWallpaper =
    typeof raw?.chatWallpaper === 'string' && raw.chatWallpaper.trim()
      ? raw.chatWallpaper.trim()
      : 'default';
  const chatWallpaperType =
    raw?.chatWallpaperType === 'image' || chatWallpaper.startsWith('/api/uploads/')
      ? 'image'
      : 'preset';

  return {
    themeMode,
    accentColor,
    fontSize,
    chatWallpaper,
    chatWallpaperType,
    updatedAt: Number(raw?.updatedAt || 0),
  };
}

export function loadStoredPersonalization(): PersonalizationSettings {
  if (typeof window === 'undefined') return DEFAULT_PERSONALIZATION;
  try {
    const raw = window.localStorage.getItem(PERSONALIZATION_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersonalizationSettings>;
      return normalizePersonalization(parsed);
    }
    const legacyDark = window.localStorage.getItem('easycall_dark');
    if (legacyDark === '1') {
      return { ...DEFAULT_PERSONALIZATION, themeMode: 'dark' };
    }
    if (legacyDark === '0') {
      return { ...DEFAULT_PERSONALIZATION, themeMode: 'light' };
    }
  } catch {
    // Ignore storage read errors
  }
  return DEFAULT_PERSONALIZATION;
}

export function saveStoredPersonalization(settings: PersonalizationSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PERSONALIZATION_STORAGE_KEY, JSON.stringify(settings));
    if (settings.themeMode === 'dark') {
      window.localStorage.setItem('easycall_dark', '1');
    } else if (settings.themeMode === 'light') {
      window.localStorage.setItem('easycall_dark', '0');
    } else {
      window.localStorage.removeItem('easycall_dark');
    }
  } catch {
    // Ignore storage write errors
  }
}

export function loadStoredLanguage(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const lang = window.localStorage.getItem(UI_LANGUAGE_STORAGE_KEY);
    if (lang === 'en' || lang === 'bn' || lang === 'ar') return lang;
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function saveStoredLanguage(lang: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (lang === 'en' || lang === 'bn' || lang === 'ar') {
      window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, lang);
    }
  } catch {
    // Ignore storage errors
  }
}

export function resolveSystemDarkPreference(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyPersonalizationToDom(
  settings: PersonalizationSettings,
  systemPrefersDark: boolean
): boolean {
  const isDark =
    settings.themeMode === 'dark' || (settings.themeMode === 'system' && systemPrefersDark);
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.classList.toggle('dark', isDark);
    root.dataset.accent = settings.accentColor;
    root.classList.remove('font-scale-small', 'font-scale-medium', 'font-scale-large');
    root.classList.add(`font-scale-${settings.fontSize}`);
  }
  return isDark;
}

export function getWallpaperSurfaceProps(
  settings: PersonalizationSettings | undefined,
  resolveUrl: (path: string) => string
): { className: string; style?: Record<string, string> } {
  if (!settings || !settings.chatWallpaper || settings.chatWallpaper === 'default') {
    return { className: 'ec-wallpaper-default' };
  }
  if (settings.chatWallpaperType === 'image' || settings.chatWallpaper.startsWith('/api/uploads/')) {
    return {
      className: 'ec-wallpaper-image',
      style: {
        backgroundImage: `url("${resolveUrl(settings.chatWallpaper)}")`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      },
    };
  }
  return {
    className: `ec-wallpaper-${settings.chatWallpaper}`,
  };
}
