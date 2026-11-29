import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Film,
  Image as ImageIcon,
  Loader2,
  Type,
  X,
} from 'lucide-react';
import {
  apiFetch,
  fileToCompressedDataUrl,
  getAuthToken,
  initApiConfig,
  resolveApiUrl,
} from '../lib/api';
import type { StoryMediaType, StoryVisibility } from '../types/app';
import {
  STORY_FONT_STYLES,
  STORY_GRADIENT_BACKGROUNDS,
  STORY_SOLID_BACKGROUNDS,
  STORY_TEXT_SIZES,
  STORY_TEXTURE_BACKGROUNDS,
  getStoryBgCssStyle,
  getStoryFontFamily,
  getStoryTextSizeOption,
  type StoryBackgroundCategory,
  type StoryBgStyle,
  type StoryFontStyle,
  type StoryTextSize,
} from '../lib/storyBackgrounds';
import { StoryVisibilityToggle } from './StoryVisibilityToggle';

interface StoryCreatorModalProps {
  open: boolean;
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}

const TEXT_COLOR_SWATCHES = [
  '#FFFFFF',
  '#0F172A',
  '#FEF08A',
  '#67E8F9',
  '#FBCFE8',
  '#BBF7D0',
  '#FED7AA',
  '#E9D5FF',
];

function isLightHexColor(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.65;
}

export const StoryCreatorModal: React.FC<StoryCreatorModalProps> = ({
  open,
  onClose,
  onCreated,
}) => {
  const [mode, setMode] = useState<StoryMediaType>('text');
  const [visibility, setVisibility] = useState<StoryVisibility>('friends');
  const [textContent, setTextContent] = useState('');
  const [bgCategory, setBgCategory] = useState<StoryBackgroundCategory>('solid');
  const [bgStyle, setBgStyle] = useState<StoryBgStyle>(STORY_SOLID_BACKGROUNDS[0].id);
  const [textColor, setTextColor] = useState(TEXT_COLOR_SWATCHES[0]);
  const [fontStyle, setFontStyle] = useState<StoryFontStyle>('modern');
  const [textSize, setTextSize] = useState<StoryTextSize>('medium');
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDurationSec, setVideoDurationSec] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      setError(null);
      setSubmitting(false);
      setVisibility('friends');
      setTextContent('');
      setBgCategory('solid');
      setBgStyle(STORY_SOLID_BACKGROUNDS[0].id);
      setTextColor(TEXT_COLOR_SWATCHES[0]);
      setFontStyle('modern');
      setTextSize('medium');
      setImagePreviewUrl(null);
      setVideoFile(null);
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
      }
      setVideoPreviewUrl(null);
      setVideoDurationSec(0);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
      }
    };
  }, [videoPreviewUrl]);

  if (!open) return null;

  const handleImagePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const dataUrl = await fileToCompressedDataUrl(file, 1080);
      setImagePreviewUrl(dataUrl);
      setMode('image');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load selected photo.');
    }
  };

  const handleVideoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);

    if (file.size > 25 * 1024 * 1024) {
      setError('Video file must be under 25 MB (max 30 seconds).');
      return;
    }

    const objUrl = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => {
      const dur = Number.isFinite(probe.duration) ? probe.duration : 0;
      if (dur > 30.9) {
        URL.revokeObjectURL(objUrl);
        setVideoFile(null);
        setVideoPreviewUrl(null);
        setVideoDurationSec(0);
        setError(`Video is ${Math.round(dur)} seconds long. Story videos can be at most 30 seconds.`);
        return;
      }
      if (videoPreviewUrl) {
        URL.revokeObjectURL(videoPreviewUrl);
      }
      setVideoFile(file);
      setVideoPreviewUrl(objUrl);
      setVideoDurationSec(Math.max(1, Math.min(30, Math.round(dur || 15))));
      setMode('video');
    };
    probe.onerror = () => {
      URL.revokeObjectURL(objUrl);
      setError('This video format is not supported. Please choose an MP4 or WebM video.');
    };
    probe.src = objUrl;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'text' && !textContent.trim()) {
      setError('Please write something for your story.');
      return;
    }
    if (mode === 'image' && !imagePreviewUrl) {
      setError('Please select a photo.');
      return;
    }
    if (mode === 'video' && !videoFile) {
      setError('Please select a video up to 30 seconds long.');
      return;
    }
    if (mode === 'video' && videoDurationSec > 30.9) {
      setError('Story videos can be at most 30 seconds long.');
      return;
    }

    setSubmitting(true);
    try {
      let uploadId: string | null = null;

      if (mode === 'image' && imagePreviewUrl) {
        const up = await apiFetch<{ uploadId: string; url: string }>('/api/uploads/image', {
          method: 'POST',
          body: JSON.stringify({
            dataUrl: imagePreviewUrl,
            purpose: 'story',
          }),
        });
        uploadId = up.uploadId;
      } else if (mode === 'video' && videoFile) {
        await initApiConfig();
        const headers = new Headers();
        const allowedMime =
          videoFile.type === 'video/mp4' ||
          videoFile.type === 'video/webm' ||
          videoFile.type === 'video/quicktime'
            ? videoFile.type
            : 'application/octet-stream';
        headers.set('Content-Type', allowedMime);
        headers.set('X-Requested-With', 'EasyCallClient');
        const tok = getAuthToken();
        if (tok) {
          headers.set('Authorization', `Bearer ${tok}`);
        }
        const upRes = await fetch(resolveApiUrl('/api/uploads/story-video'), {
          method: 'POST',
          headers,
          body: videoFile,
          credentials: 'include',
        });
        const upData = await upRes.json().catch(() => ({}));
        if (!upRes.ok || !upData?.uploadId) {
          throw new Error(
            typeof upData?.error === 'string'
              ? upData.error
              : 'Unable to upload video.'
          );
        }
        uploadId = String(upData.uploadId);
      }

      await apiFetch('/api/stories', {
        method: 'POST',
        body: JSON.stringify({
          mediaType: mode,
          textContent: textContent.trim(),
          bgStyle,
          textColor,
          fontStyle,
          textSize,
          uploadId,
          durationSec: mode === 'video' ? videoDurationSec : 5,
          visibility,
        }),
      });

      await onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to post story.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Camera className="h-5 w-5 text-[#1D8BF1]" />
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              New Story
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Selector: Text / Photo / 30s Video */}
        <div className="grid grid-cols-3 gap-2 px-4 pt-3">
          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode('text');
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold border transition-colors ${
              mode === 'text'
                ? 'border-[#1D8BF1] bg-[#1D8BF1]/10 text-[#1D8BF1]'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Type className="h-4 w-4" />
            <span>Text</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode('image');
              if (!imagePreviewUrl) imageInputRef.current?.click();
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold border transition-colors ${
              mode === 'image'
                ? 'border-[#1D8BF1] bg-[#1D8BF1]/10 text-[#1D8BF1]'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <ImageIcon className="h-4 w-4" />
            <span>Photo</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setError(null);
              setMode('video');
              if (!videoPreviewUrl) videoInputRef.current?.click();
            }}
            className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 text-xs font-semibold border transition-colors ${
              mode === 'video'
                ? 'border-[#1D8BF1] bg-[#1D8BF1]/10 text-[#1D8BF1]'
                : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Film className="h-4 w-4" />
            <span>30s Video</span>
          </button>
        </div>

        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          onChange={handleImagePick}
          className="hidden"
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/mp4,video/webm,video/quicktime,video/*"
          onChange={handleVideoPick}
          className="hidden"
        />

        <form onSubmit={handleSubmit} className="p-4 space-y-4 overflow-y-auto">
          {mode === 'text' && (
            <div className="space-y-3">
              <div
                style={getStoryBgCssStyle(bgStyle)}
                className="rounded-2xl p-4 min-h-[190px] flex items-center justify-center shadow-inner transition-all"
              >
                <textarea
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value.slice(0, 500))}
                  placeholder="Write what is on your mind..."
                  rows={4}
                  style={{
                    color: textColor,
                    caretColor: textColor,
                    fontFamily: getStoryFontFamily(fontStyle),
                  }}
                  className={`w-full resize-none bg-transparent text-center font-semibold placeholder:text-white/60 drop-shadow-xs focus:outline-none ${getStoryTextSizeOption(textSize).creatorClass}`}
                />
              </div>

              <div className="space-y-3">
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
                      Background Style
                    </span>
                    <div
                      role="tablist"
                      aria-label="Background style categories"
                      className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5"
                    >
                      {(
                        [
                          { id: 'solid', label: 'Solid' },
                          { id: 'gradient', label: 'Gradient' },
                          { id: 'texture', label: 'Texture' },
                        ] as const
                      ).map((tab) => {
                        const active = bgCategory === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setBgCategory(tab.id)}
                            className={`min-h-[30px] rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                              active
                                ? 'bg-white dark:bg-slate-700 text-[#1D8BF1] dark:text-white shadow-xs'
                                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                            }`}
                          >
                            {tab.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {bgCategory === 'solid' && (
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {STORY_SOLID_BACKGROUNDS.map((option) => {
                        const selected = bgStyle.toUpperCase() === option.id.toUpperCase();
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => setBgStyle(option.id)}
                            aria-label={`Select solid background ${option.label}`}
                            title={option.label}
                            style={{ backgroundColor: option.backgroundColor }}
                            className={`h-7 w-7 rounded-full border-2 flex items-center justify-center transition-transform ${
                              selected
                                ? 'border-slate-900 dark:border-white scale-110'
                                : 'border-transparent'
                            }`}
                          >
                            {selected && <Check className="h-3.5 w-3.5 text-white" />}
                          </button>
                        );
                      })}
                      <label
                        title="Custom background color"
                        className="relative flex h-7 w-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-slate-300 dark:border-slate-600 shadow-xs"
                        style={{
                          background:
                            'conic-gradient(from 0deg, #ef4444, #eab308, #22c55e, #06b6d4, #6366f1, #ec4899, #ef4444)',
                        }}
                      >
                        <input
                          type="color"
                          value={/^#[0-9a-fA-F]{6}$/.test(bgStyle) ? bgStyle : '#1D8BF1'}
                          onChange={(e) => setBgStyle(e.target.value.toUpperCase() as `#${string}`)}
                          aria-label="Custom solid background color"
                          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        />
                      </label>
                    </div>
                  )}

                  {bgCategory === 'gradient' && (
                    <div className="grid grid-cols-6 gap-2">
                      {STORY_GRADIENT_BACKGROUNDS.map((option) => {
                        const selected = bgStyle === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => setBgStyle(option.id)}
                            aria-label={`Select gradient background ${option.label}`}
                            title={option.label}
                            style={getStoryBgCssStyle(option.id)}
                            className={`h-9 rounded-xl border-2 flex items-center justify-center transition-transform ${
                              selected
                                ? 'border-slate-900 dark:border-white ring-2 ring-[#1D8BF1]/40 scale-105'
                                : 'border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {selected && <Check className="h-4 w-4 text-white drop-shadow-xs" />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {bgCategory === 'texture' && (
                    <div className="grid grid-cols-6 gap-2">
                      {STORY_TEXTURE_BACKGROUNDS.map((option) => {
                        const selected = bgStyle === option.id;
                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => setBgStyle(option.id)}
                            aria-label={`Select texture background ${option.label}`}
                            title={option.label}
                            style={getStoryBgCssStyle(option.id)}
                            className={`h-9 rounded-xl border-2 flex items-center justify-center transition-transform ${
                              selected
                                ? 'border-slate-900 dark:border-white ring-2 ring-[#1D8BF1]/40 scale-105'
                                : 'border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {selected && <Check className="h-4 w-4 text-white drop-shadow-xs" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
                    Text Color
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    {TEXT_COLOR_SWATCHES.map((swatch) => {
                      const selected = textColor.toUpperCase() === swatch.toUpperCase();
                      return (
                        <button
                          key={swatch}
                          type="button"
                          onClick={() => setTextColor(swatch)}
                          aria-label={`Select text color ${swatch}`}
                          style={{ backgroundColor: swatch }}
                          className={`h-7 w-7 rounded-full border flex items-center justify-center transition-transform ${
                            selected
                              ? 'border-[#1D8BF1] ring-2 ring-[#1D8BF1]/40 scale-110'
                              : 'border-slate-300 dark:border-slate-600'
                          }`}
                        >
                          {selected && (
                            <Check
                              className={`h-3.5 w-3.5 ${
                                isLightHexColor(swatch) ? 'text-slate-900' : 'text-white'
                              }`}
                            />
                          )}
                        </button>
                      );
                    })}
                    <label
                      title="Custom text color"
                      className="relative flex h-7 w-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-slate-300 dark:border-slate-600 shadow-xs"
                      style={{
                        background:
                          'conic-gradient(from 0deg, #ef4444, #eab308, #22c55e, #06b6d4, #6366f1, #ec4899, #ef4444)',
                      }}
                    >
                      <input
                        type="color"
                        value={/^#[0-9a-fA-F]{6}$/.test(textColor) ? textColor : '#FFFFFF'}
                        onChange={(e) => setTextColor(e.target.value.toUpperCase())}
                        aria-label="Custom text color"
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                      />
                    </label>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
                    Font Style
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Story font family"
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5"
                  >
                    {STORY_FONT_STYLES.map((option) => {
                      const active = fontStyle === option.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setFontStyle(option.id)}
                          style={{ fontFamily: option.fontFamily }}
                          className={`min-h-[32px] rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-white dark:bg-slate-700 text-[#1D8BF1] dark:text-white shadow-xs'
                              : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                          }`}
                        >
                          {option.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="story-text-size-slider"
                      className="text-xs font-medium text-slate-600 dark:text-slate-300"
                    >
                      Text Size
                    </label>
                    <span className="text-xs font-semibold text-[#1D8BF1]">
                      {getStoryTextSizeOption(textSize).label}
                    </span>
                  </div>
                  <input
                    id="story-text-size-slider"
                    type="range"
                    min={0}
                    max={STORY_TEXT_SIZES.length - 1}
                    step={1}
                    value={Math.max(0, STORY_TEXT_SIZES.findIndex((s) => s.id === textSize))}
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      const picked = STORY_TEXT_SIZES[idx];
                      if (picked) setTextSize(picked.id);
                    }}
                    aria-label="Story text size"
                    className="w-full h-2 accent-[#1D8BF1] cursor-pointer rounded-lg bg-slate-200 dark:bg-slate-700"
                  />
                  <div className="flex items-center justify-between text-[11px]">
                    {STORY_TEXT_SIZES.map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setTextSize(option.id)}
                        className={`px-1 py-0.5 rounded transition-colors ${
                          textSize === option.id
                            ? 'font-bold text-[#1D8BF1]'
                            : 'font-medium text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex justify-end">
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {textContent.length}/500
                  </span>
                </div>
              </div>
            </div>
          )}

          {mode === 'image' && (
            <div className="space-y-3">
              {imagePreviewUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-slate-950 max-h-[260px] flex items-center justify-center">
                  <img
                    src={imagePreviewUrl}
                    alt="Story preview"
                    className="max-h-[260px] w-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="absolute bottom-2.5 end-2.5 rounded-xl bg-black/65 px-3 py-1.5 text-xs font-semibold text-white hover:bg-black/80"
                  >
                    Change Photo
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => imageInputRef.current?.click()}
                  className="w-full min-h-[160px] rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 hover:border-[#1D8BF1]"
                >
                  <ImageIcon className="h-8 w-8 text-[#1D8BF1]" />
                  <span className="text-xs font-semibold">Pick a photo from gallery or camera</span>
                </button>
              )}
              <input
                type="text"
                value={textContent}
                onChange={(e) => setTextContent(e.target.value.slice(0, 200))}
                placeholder="Add a caption (optional)"
                className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white focus:border-[#1D8BF1] focus:outline-none"
              />
            </div>
          )}

          {mode === 'video' && (
            <div className="space-y-3">
              {videoPreviewUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-slate-950 max-h-[260px]">
                  <video
                    src={videoPreviewUrl}
                    controls
                    playsInline
                    className="max-h-[260px] w-full object-contain"
                  />
                  <div className="flex items-center justify-between px-3 py-2 bg-slate-900 text-xs text-slate-200">
                    <span>Duration: {videoDurationSec}s (max 30s)</span>
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="text-[#1D8BF1] font-semibold"
                    >
                      Change Video
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => videoInputRef.current?.click()}
                  className="w-full min-h-[160px] rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400 hover:border-[#1D8BF1]"
                >
                  <Film className="h-8 w-8 text-[#1D8BF1]" />
                  <span className="text-xs font-semibold">Select a video up to 30 seconds</span>
                </button>
              )}
              <input
                type="text"
                value={textContent}
                onChange={(e) => setTextContent(e.target.value.slice(0, 200))}
                placeholder="Add a caption (optional)"
                className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 text-sm text-slate-900 dark:text-white focus:border-[#1D8BF1] focus:outline-none"
              />
            </div>
          )}

          {/* Visibility Toggle: Friends vs Friends of Friends */}
          <StoryVisibilityToggle
            value={visibility}
            onChange={setVisibility}
            disabled={submitting}
          />

          {error && (
            <p className="rounded-xl bg-rose-50 dark:bg-rose-950/40 px-3 py-2 text-xs font-medium text-rose-600 dark:text-rose-400">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[46px] rounded-xl bg-[#1D8BF1] px-4 py-2.5 text-sm font-bold text-white hover:bg-[#1979D2] disabled:opacity-60 flex items-center justify-center gap-2"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Posting...</span>
              </>
            ) : (
              <span>Share Story</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
