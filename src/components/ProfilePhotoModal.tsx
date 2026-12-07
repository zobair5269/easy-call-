import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Eye,
  Image as ImageIcon,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch } from '../lib/api';
import type { SelfUser } from '../types/app';
import { Avatar } from './Avatar';

interface ProfilePhotoModalProps {
  open: boolean;
  currentAvatarUrl: string | null;
  displayName: string;
  language: string;
  onClose: () => void;
  onUploaded: (newUrl: string) => void;
  onRemoved: (updatedUser: SelfUser) => void;
  onViewCurrent: () => void;
}

type ModalMode = 'menu' | 'camera' | 'crop';

const CROP_BOX_SIZE = 260;

export const ProfilePhotoModal: React.FC<ProfilePhotoModalProps> = ({
  open,
  currentAvatarUrl,
  displayName,
  language,
  onClose,
  onUploaded,
  onRemoved,
  onViewCurrent,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);

  const [mode, setMode] = useState<ModalMode>('menu');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Camera state
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Cropper state
  const [sourceImgUrl, setSourceImgUrl] = useState<string | null>(null);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 1, h: 1 });
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const mobileCameraInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
    setCameraStarting(false);
  }, []);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setMode('menu');
      setError(null);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      if (sourceImgUrl && sourceImgUrl.startsWith('blob:')) {
        URL.revokeObjectURL(sourceImgUrl);
      }
      setSourceImgUrl(null);
    }
    return () => {
      stopCamera();
    };
  }, [open, stopCamera]);

  const loadImageForCrop = useCallback((url: string) => {
    setError(null);
    const img = new Image();
    img.onload = () => {
      setNaturalSize({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
      setSourceImgUrl(url);
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setMode('crop');
    };
    img.onerror = () => {
      setError('Unable to decode selected image. Try JPEG, PNG, or WebP.');
    };
    img.src = url;
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const objectUrl = URL.createObjectURL(file);
    loadImageForCrop(objectUrl);
  };

  const startLiveCamera = async () => {
    stopCamera();
    setError(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      mobileCameraInputRef.current?.click();
      return;
    }

    setMode('camera');
    setCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraStarting(false);
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      stopCamera();
      setMode('menu');
      setError('Camera permission denied or unavailable. Choose from gallery or use device camera.');
    }
  };

  const captureFromLiveCamera = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Mirror capture so it matches preview
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.92);
    stopCamera();
    loadImageForCrop(dataUrl);
  };

  const clampOffset = useCallback(
    (x: number, y: number, targetZoom: number) => {
      const baseScale = Math.max(CROP_BOX_SIZE / naturalSize.w, CROP_BOX_SIZE / naturalSize.h);
      const dispW = naturalSize.w * baseScale * targetZoom;
      const dispH = naturalSize.h * baseScale * targetZoom;
      const maxX = Math.max(0, (dispW - CROP_BOX_SIZE) / 2);
      const maxY = Math.max(0, (dispH - CROP_BOX_SIZE) / 2);
      return {
        x: Math.min(maxX, Math.max(-maxX, x)),
        y: Math.min(maxY, Math.max(-maxY, y)),
      };
    },
    [naturalSize.w, naturalSize.h]
  );

  const handleApplyCroppedPhoto = async () => {
    if (!sourceImgUrl || busy) return;
    setBusy(true);
    setError(null);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to load cropped image.'));
        el.src = sourceImgUrl;
      });

      const outSize = 640;
      const canvas = document.createElement('canvas');
      canvas.width = outSize;
      canvas.height = outSize;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable.');

      const baseScale = Math.max(CROP_BOX_SIZE / img.naturalWidth, CROP_BOX_SIZE / img.naturalHeight);
      const dispW = img.naturalWidth * baseScale * zoom;
      const dispH = img.naturalHeight * baseScale * zoom;
      const ratio = outSize / CROP_BOX_SIZE;

      const drawX = (outSize - dispW * ratio) / 2 + offset.x * ratio;
      const drawY = (outSize - dispH * ratio) / 2 + offset.y * ratio;
      ctx.drawImage(img, drawX, drawY, dispW * ratio, dispH * ratio);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      const uploaded = await apiFetch<{ url: string }>('/api/uploads/image', {
        method: 'POST',
        body: JSON.stringify({ dataUrl, purpose: 'avatar' }),
      });
      onUploaded(uploaded.url);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload profile photo.');
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ user: SelfUser }>('/api/users/me/avatar', {
        method: 'DELETE',
      });
      onRemoved(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove profile photo.');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const baseScale = Math.max(CROP_BOX_SIZE / naturalSize.w, CROP_BOX_SIZE / naturalSize.h);
  const dispW = naturalSize.w * baseScale * zoom;
  const dispH = naturalSize.h * baseScale * zoom;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('changePhoto')}
      className="fixed inset-0 z-[65] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden pb-safe"
      >
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 px-4 py-3.5">
          <div className="flex items-center gap-2 min-w-0">
            {mode !== 'menu' && (
              <button
                type="button"
                onClick={() => {
                  stopCamera();
                  setMode('menu');
                  setError(null);
                }}
                aria-label={t('back')}
                className="flex h-9 w-9 items-center justify-center rounded-full text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">
              {mode === 'crop'
                ? t('cropPhotoTitle')
                : mode === 'camera'
                  ? t('takePhoto')
                  : currentAvatarUrl
                    ? t('changePhoto')
                    : t('uploadPhoto')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <input
          ref={galleryInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/*"
          onChange={handleFileChange}
          className="hidden"
        />
        <input
          ref={mobileCameraInputRef}
          type="file"
          accept="image/*"
          capture="user"
          onChange={handleFileChange}
          className="hidden"
        />

        {error && (
          <div className="mx-4 mt-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
            {error}
          </div>
        )}

        {mode === 'menu' && (
          <div className="p-4 space-y-4">
            <div className="flex flex-col items-center py-2">
              <Avatar src={currentAvatarUrl} name={displayName} size="xl" />
              <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{displayName}</p>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => galleryInputRef.current?.click()}
                className="flex w-full min-h-[48px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-4 text-sm font-semibold text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <ImageIcon className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                <span>{t('chooseFromGallery')}</span>
              </button>

              <button
                type="button"
                onClick={() => void startLiveCamera()}
                className="flex w-full min-h-[48px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 px-4 text-sm font-semibold text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Camera className="h-4.5 w-4.5 ec-accent-text shrink-0" />
                <span>{t('takePhoto')}</span>
              </button>

              {currentAvatarUrl && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onViewCurrent();
                    }}
                    className="flex w-full min-h-[48px] items-center gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 text-sm font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Eye className="h-4.5 w-4.5 text-slate-500 shrink-0" />
                    <span>{t('viewPhoto')}</span>
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRemoveAvatar()}
                    className="flex w-full min-h-[48px] items-center gap-3 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 px-4 text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-100/70 disabled:opacity-50"
                  >
                    <Trash2 className="h-4.5 w-4.5 shrink-0" />
                    <span>{t('removePhoto')}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {mode === 'camera' && (
          <div className="p-4 space-y-4">
            <div className="relative overflow-hidden rounded-2xl bg-black aspect-square flex items-center justify-center">
              <video
                ref={videoRef}
                playsInline
                muted
                className={`h-full w-full object-cover scale-x-[-1] ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
              />
              {cameraStarting && !cameraActive && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90">
                  <Camera className="h-8 w-8 animate-pulse" />
                  <span className="text-xs font-medium">Opening camera...</span>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => mobileCameraInputRef.current?.click()}
                className="min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Device Camera
              </button>
              <button
                type="button"
                disabled={!cameraActive}
                onClick={captureFromLiveCamera}
                className="flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-xl ec-accent-btn text-sm font-semibold disabled:opacity-50"
              >
                <Camera className="h-4 w-4" />
                <span>Capture</span>
              </button>
            </div>
          </div>
        )}

        {mode === 'crop' && sourceImgUrl && (
          <div className="p-4 space-y-4">
            <p className="text-center text-xs text-slate-500 dark:text-slate-400">
              {t('dragToReposition')}
            </p>

            <div className="flex justify-center">
              <div
                style={{ width: CROP_BOX_SIZE, height: CROP_BOX_SIZE }}
                onPointerDown={(e) => {
                  (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
                  dragRef.current = {
                    active: true,
                    startX: e.clientX,
                    startY: e.clientY,
                    origX: offset.x,
                    origY: offset.y,
                  };
                }}
                onPointerMove={(e) => {
                  if (!dragRef.current.active) return;
                  const dx = e.clientX - dragRef.current.startX;
                  const dy = e.clientY - dragRef.current.startY;
                  setOffset(clampOffset(dragRef.current.origX + dx, dragRef.current.origY + dy, zoom));
                }}
                onPointerUp={() => {
                  dragRef.current.active = false;
                }}
                onPointerCancel={() => {
                  dragRef.current.active = false;
                }}
                className="relative overflow-hidden rounded-2xl bg-slate-900 select-none touch-none cursor-grab active:cursor-grabbing border border-slate-200 dark:border-slate-700"
              >
                <img
                  src={sourceImgUrl}
                  alt="Crop preview"
                  draggable={false}
                  style={{
                    width: dispW,
                    height: dispH,
                    maxWidth: 'none',
                    maxHeight: 'none',
                    position: 'absolute',
                    left: `calc(50% - ${dispW / 2}px + ${offset.x}px)`,
                    top: `calc(50% - ${dispH / 2}px + ${offset.y}px)`,
                  }}
                />
                {/* Circular avatar preview guide */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/90 shadow-[0_0_0_999px_rgba(15,23,42,0.52)]"
                />
              </div>
            </div>

            <div className="flex items-center gap-3 px-2">
              <ZoomIn className="h-4 w-4 text-slate-400 shrink-0" />
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300 shrink-0">
                {t('zoomLabel')}
              </span>
              <input
                type="range"
                min={1}
                max={3}
                step={0.05}
                value={zoom}
                onChange={(e) => {
                  const nextZoom = Number(e.target.value);
                  setZoom(nextZoom);
                  setOffset((prev) => clampOffset(prev.x, prev.y, nextZoom));
                }}
                className="flex-1 accent-[#0284c7]"
              />
              <button
                type="button"
                onClick={() => {
                  setZoom(1);
                  setOffset({ x: 0, y: 0 });
                }}
                title="Reset"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setMode('menu');
                  setError(null);
                }}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('cancel')}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApplyCroppedPhoto()}
                className="flex flex-1 min-h-[44px] items-center justify-center gap-1.5 rounded-xl ec-accent-btn text-sm font-semibold disabled:opacity-50"
              >
                <Check className="h-4 w-4" />
                <span>{busy ? '...' : t('savePhoto')}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
