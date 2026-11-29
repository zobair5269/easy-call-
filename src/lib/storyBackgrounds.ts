export type StoryBackgroundCategory = 'solid' | 'gradient' | 'texture';

export type StoryBgPresetId =
  | 'gradient:ocean'
  | 'gradient:sunset'
  | 'gradient:aurora'
  | 'gradient:berry'
  | 'gradient:midnight'
  | 'gradient:emerald'
  | 'texture:dots'
  | 'texture:grid'
  | 'texture:diagonal'
  | 'texture:paper'
  | 'texture:mesh'
  | 'texture:waves';

export type StoryBgStyle = `#${string}` | StoryBgPresetId;

export interface StoryBgOption {
  id: StoryBgStyle;
  label: string;
  category: StoryBackgroundCategory;
  backgroundColor: string;
  backgroundImage?: string;
  backgroundSize?: string;
}

export const STORY_SOLID_BACKGROUNDS: readonly StoryBgOption[] = [
  { id: '#1D8BF1', label: 'EasyCall Blue', category: 'solid', backgroundColor: '#1D8BF1' },
  { id: '#0F766E', label: 'Deep Teal', category: 'solid', backgroundColor: '#0F766E' },
  { id: '#4F46E5', label: 'Indigo', category: 'solid', backgroundColor: '#4F46E5' },
  { id: '#DB2777', label: 'Rose Pink', category: 'solid', backgroundColor: '#DB2777' },
  { id: '#EA580C', label: 'Warm Amber', category: 'solid', backgroundColor: '#EA580C' },
  { id: '#059669', label: 'Emerald', category: 'solid', backgroundColor: '#059669' },
  { id: '#1E293B', label: 'Slate Night', category: 'solid', backgroundColor: '#1E293B' },
  { id: '#7C3AED', label: 'Royal Violet', category: 'solid', backgroundColor: '#7C3AED' },
];

export const STORY_GRADIENT_BACKGROUNDS: readonly StoryBgOption[] = [
  {
    id: 'gradient:ocean',
    label: 'Ocean',
    category: 'gradient',
    backgroundColor: '#1D4ED8',
    backgroundImage: 'linear-gradient(135deg, #0EA5E9 0%, #1D4ED8 100%)',
  },
  {
    id: 'gradient:sunset',
    label: 'Sunset',
    category: 'gradient',
    backgroundColor: '#DB2777',
    backgroundImage: 'linear-gradient(135deg, #F97316 0%, #DB2777 100%)',
  },
  {
    id: 'gradient:aurora',
    label: 'Aurora',
    category: 'gradient',
    backgroundColor: '#0D9488',
    backgroundImage: 'linear-gradient(135deg, #0D9488 0%, #2563EB 100%)',
  },
  {
    id: 'gradient:berry',
    label: 'Berry',
    category: 'gradient',
    backgroundColor: '#6D28D9',
    backgroundImage: 'linear-gradient(135deg, #EC4899 0%, #6D28D9 100%)',
  },
  {
    id: 'gradient:midnight',
    label: 'Midnight',
    category: 'gradient',
    backgroundColor: '#0F172A',
    backgroundImage: 'linear-gradient(135deg, #0F172A 0%, #1E3A8A 55%, #0F766E 100%)',
  },
  {
    id: 'gradient:emerald',
    label: 'Forest',
    category: 'gradient',
    backgroundColor: '#059669',
    backgroundImage: 'linear-gradient(135deg, #059669 0%, #0F766E 55%, #1E293B 100%)',
  },
];

export const STORY_TEXTURE_BACKGROUNDS: readonly StoryBgOption[] = [
  {
    id: 'texture:dots',
    label: 'Dots',
    category: 'texture',
    backgroundColor: '#1E1B4B',
    backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.24) 1.5px, transparent 1.5px)',
    backgroundSize: '18px 18px',
  },
  {
    id: 'texture:grid',
    label: 'Grid',
    category: 'texture',
    backgroundColor: '#0F3D3E',
    backgroundImage:
      'linear-gradient(rgba(255, 255, 255, 0.13) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, 0.13) 1px, transparent 1px)',
    backgroundSize: '22px 22px',
  },
  {
    id: 'texture:diagonal',
    label: 'Stripes',
    category: 'texture',
    backgroundColor: '#1E293B',
    backgroundImage:
      'repeating-linear-gradient(45deg, rgba(255, 255, 255, 0.09) 0px, rgba(255, 255, 255, 0.09) 2px, transparent 2px, transparent 12px)',
  },
  {
    id: 'texture:paper',
    label: 'Linen',
    category: 'texture',
    backgroundColor: '#7C2D12',
    backgroundImage:
      'repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.07) 0px, rgba(255, 255, 255, 0.07) 1px, transparent 1px, transparent 8px), repeating-linear-gradient(90deg, rgba(255, 255, 255, 0.07) 0px, rgba(255, 255, 255, 0.07) 1px, transparent 1px, transparent 8px)',
  },
  {
    id: 'texture:mesh',
    label: 'Mesh',
    category: 'texture',
    backgroundColor: '#0F172A',
    backgroundImage:
      'radial-gradient(circle at 20% 20%, rgba(29, 139, 241, 0.55) 0%, transparent 55%), radial-gradient(circle at 80% 75%, rgba(236, 72, 153, 0.45) 0%, transparent 55%), radial-gradient(circle at 50% 50%, rgba(16, 185, 129, 0.28) 0%, transparent 70%)',
  },
  {
    id: 'texture:waves',
    label: 'Rings',
    category: 'texture',
    backgroundColor: '#3B0764',
    backgroundImage:
      'repeating-radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.1) 0px, rgba(255, 255, 255, 0.1) 2px, transparent 2px, transparent 20px)',
  },
];

const PRESET_MAP = new Map<string, StoryBgOption>(
  [...STORY_GRADIENT_BACKGROUNDS, ...STORY_TEXTURE_BACKGROUNDS].map((item) => [item.id, item])
);

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeStoryBgStyle(raw: unknown): StoryBgStyle {
  if (typeof raw !== 'string') return '#1D8BF1';
  const trimmed = raw.trim();
  if (HEX_COLOR_RE.test(trimmed)) {
    return trimmed.toUpperCase() as `#${string}`;
  }
  const lower = trimmed.toLowerCase();
  if (PRESET_MAP.has(lower)) {
    return lower as StoryBgPresetId;
  }
  return '#1D8BF1';
}

export function getStoryBgCategory(bgStyle: string | null | undefined): StoryBackgroundCategory {
  if (typeof bgStyle === 'string') {
    const lower = bgStyle.trim().toLowerCase();
    if (lower.startsWith('gradient:')) return 'gradient';
    if (lower.startsWith('texture:')) return 'texture';
  }
  return 'solid';
}

export function getStoryBgCssStyle(bgStyle: string | null | undefined): {
  backgroundColor: string;
  backgroundImage?: string;
  backgroundSize?: string;
} {
  const normalized = normalizeStoryBgStyle(bgStyle);
  const preset = PRESET_MAP.get(normalized);
  if (preset) {
    return {
      backgroundColor: preset.backgroundColor,
      ...(preset.backgroundImage ? { backgroundImage: preset.backgroundImage } : {}),
      ...(preset.backgroundSize ? { backgroundSize: preset.backgroundSize } : {}),
    };
  }
  return {
    backgroundColor: normalized,
  };
}

export type StoryFontStyle = 'modern' | 'classic' | 'monospace';

export interface StoryFontOption {
  id: StoryFontStyle;
  label: string;
  fontFamily: string;
}

export const STORY_FONT_STYLES: readonly StoryFontOption[] = [
  {
    id: 'modern',
    label: 'Modern',
    fontFamily: '"Plus Jakarta Sans", "DM Sans", -apple-system, BlinkMacSystemFont, sans-serif',
  },
  {
    id: 'classic',
    label: 'Classic',
    fontFamily: 'Georgia, "Times New Roman", "Noto Serif Bengali", serif',
  },
  {
    id: 'monospace',
    label: 'Monospace',
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
];

export function normalizeStoryFontStyle(raw: unknown): StoryFontStyle {
  if (typeof raw !== 'string') return 'modern';
  const lower = raw.trim().toLowerCase();
  if (lower === 'classic' || lower === 'monospace' || lower === 'modern') {
    return lower;
  }
  return 'modern';
}

export function getStoryFontFamily(fontStyle: string | null | undefined): string {
  const normalized = normalizeStoryFontStyle(fontStyle);
  return (
    STORY_FONT_STYLES.find((item) => item.id === normalized)?.fontFamily ||
    STORY_FONT_STYLES[0].fontFamily
  );
}

export type StoryTextSize = 'small' | 'medium' | 'large';

export interface StoryTextSizeOption {
  id: StoryTextSize;
  label: string;
  creatorClass: string;
  viewerClass: string;
}

export const STORY_TEXT_SIZES: readonly StoryTextSizeOption[] = [
  {
    id: 'small',
    label: 'Small',
    creatorClass: 'text-sm leading-relaxed',
    viewerClass: 'text-lg leading-relaxed',
  },
  {
    id: 'medium',
    label: 'Medium',
    creatorClass: 'text-lg leading-snug',
    viewerClass: 'text-2xl leading-snug',
  },
  {
    id: 'large',
    label: 'Large',
    creatorClass: 'text-2xl leading-tight',
    viewerClass: 'text-4xl leading-tight',
  },
];

export function normalizeStoryTextSize(raw: unknown): StoryTextSize {
  if (typeof raw !== 'string') return 'medium';
  const lower = raw.trim().toLowerCase();
  if (lower === 'small' || lower === 'medium' || lower === 'large') {
    return lower;
  }
  return 'medium';
}

export function getStoryTextSizeOption(textSize: string | null | undefined): StoryTextSizeOption {
  const normalized = normalizeStoryTextSize(textSize);
  return STORY_TEXT_SIZES.find((item) => item.id === normalized) || STORY_TEXT_SIZES[1];
}
