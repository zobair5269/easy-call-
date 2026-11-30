import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { Camera, Check, Copy, QrCode, RotateCcw, ScanLine, UserPlus, X } from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch } from '../lib/api';
import type { FriendRequestItem, PublicUser, SelfUser } from '../types/app';
import { Avatar } from './Avatar';

interface QrModalProps {
  open: boolean;
  initialTab?: 'my' | 'scan';
  selfUser: SelfUser;
  language: string;
  incomingRequests?: FriendRequestItem[];
  onRespondFriendRequest?: (requestId: string, action: 'accept' | 'reject') => Promise<void> | void;
  onClose: () => void;
  onRequestSent: () => void;
}

export const QrModal: React.FC<QrModalProps> = ({
  open,
  initialTab = 'scan',
  selfUser,
  language,
  incomingRequests = [],
  onRespondFriendRequest,
  onClose,
  onRequestSent,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const [scannedUser, setScannedUser] = useState<PublicUser | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [sendingReq, setSendingReq] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
    }
    if (mountedRef.current) {
      setCameraActive(false);
      setCameraStarting(false);
    }
  }, []);

  const lookupQrToken = useCallback(
    async (raw: string) => {
      setScanError(null);
      const cleaned = raw.replace(/^easycall:\/\/user\//i, '').trim();
      if (!cleaned) return;
      try {
        const res = await apiFetch<{ user: PublicUser }>(
          `/api/users/by-qr/${encodeURIComponent(cleaned)}`
        );
        if (!mountedRef.current) return;
        setScannedUser(res.user);
        stopCamera();
      } catch (err) {
        if (!mountedRef.current) return;
        setScanError(err instanceof Error ? err.message : 'QR code not found.');
      }
    },
    [stopCamera]
  );

  const startCameraScan = useCallback(async () => {
    stopCamera();
    setScanError(null);
    setScannedUser(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setScanError('Camera is not available on this device.');
      return;
    }

    setCameraStarting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });

      if (!mountedRef.current) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }

      streamRef.current = stream;
      setCameraStarting(false);
      setCameraActive(true);

      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });

      const scanFrame = () => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || !streamRef.current) return;
        if (video.readyState === video.HAVE_ENOUGH_DATA && video.videoWidth > 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imgData.data, imgData.width, imgData.height);
            if (decoded && decoded.data) {
              void lookupQrToken(decoded.data);
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(scanFrame);
      };
      rafRef.current = requestAnimationFrame(scanFrame);
    } catch {
      if (!mountedRef.current) return;
      setCameraStarting(false);
      setCameraActive(false);
      setScanError('Camera permission was denied or is unavailable. Please allow camera access and try again.');
    }
  }, [lookupQrToken, stopCamera]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setScannedUser(null);
      setScanError(null);
      return;
    }

    if (initialTab === 'my') {
      stopCamera();
      QRCode.toDataURL(`easycall://user/${selfUser.qrToken}`, {
        width: 320,
        margin: 2,
        color: { dark: '#0F172A', light: '#FFFFFF' },
      })
        .then(setQrDataUrl)
        .catch(() => {});
    } else {
      void startCameraScan();
    }

    return () => {
      stopCamera();
    };
  }, [open, initialTab, selfUser.qrToken, startCameraScan, stopCamera]);

  const handleSendFriendRequest = async (toUserId: string) => {
    setSendingReq(true);
    setScanError(null);
    try {
      await apiFetch('/api/friend-requests', {
        method: 'POST',
        body: JSON.stringify({ toUserId }),
      });
      setScannedUser((prev) => (prev ? { ...prev, requestStatus: 'outgoing_pending' } : prev));
      onRequestSent();
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Unable to send friend request.');
    } finally {
      setSendingReq(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-3xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl max-h-[90vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-4">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
            {initialTab === 'my' ? (
              <QrCode className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            ) : (
              <ScanLine className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            )}
            {initialTab === 'my' ? t('myQrCode') : t('scanQrCode')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {initialTab === 'my' ? (
          <div className="mt-5 flex flex-col items-center text-center space-y-4">
            <Avatar src={selfUser.avatarUrl} name={selfUser.displayName || selfUser.phoneE164} size="lg" />
            <div>
              <p className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {selfUser.displayName || selfUser.phoneE164}
              </p>
              <p className="font-mono text-xs text-slate-500 dark:text-slate-400">
                {selfUser.qrToken}
              </p>
            </div>

            {qrDataUrl && (
              <div className="rounded-3xl border border-slate-200 dark:border-slate-700 bg-white p-4 shadow-sm">
                <img
                  src={qrDataUrl}
                  alt="Personal EASY CALL QR code"
                  className="h-56 w-56 object-contain"
                />
              </div>
            )}

            <p className="text-sm text-slate-600 dark:text-slate-300 max-w-xs">
              {t('qrInstruction')}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 max-w-xs">
              Your EASY ID stays linked permanently to your phone number across logout and reinstall until you delete your account.
            </p>

            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(selfUser.qrToken).catch(() => {});
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-5 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {copied ? <Check className="h-4 w-4 text-teal-600" /> : <Copy className="h-4 w-4" />}
              {copied ? t('savedNotice') : selfUser.qrToken}
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-4">
            {!scannedUser && (
              <div className="relative overflow-hidden rounded-2xl border border-slate-300 dark:border-slate-700 bg-black aspect-square flex items-center justify-center">
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  className={`h-full w-full object-cover ${cameraActive ? 'opacity-100' : 'opacity-0'}`}
                />
                <canvas ref={canvasRef} className="hidden" />

                {cameraActive && (
                  <>
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                      <div className="h-52 w-52 rounded-2xl border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                    </div>
                    <p className="pointer-events-none absolute bottom-3 inset-x-4 text-center text-xs font-medium text-white drop-shadow">
                      Point camera at a friend&apos;s QR code
                    </p>
                  </>
                )}

                {cameraStarting && !cameraActive && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/90">
                    <Camera className="h-8 w-8 animate-pulse" />
                    <span className="text-sm font-medium">Opening camera...</span>
                  </div>
                )}

                {!cameraActive && !cameraStarting && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-5 text-center text-white">
                    <Camera className="h-8 w-8 text-white/75" />
                    <p className="text-xs text-white/80">
                      Camera is required to scan QR codes.
                    </p>
                    <button
                      type="button"
                      onClick={() => void startCameraScan()}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1D8BF1] px-4 py-2 text-sm font-semibold text-white hover:bg-sky-600"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Retry Camera
                    </button>
                  </div>
                )}
              </div>
            )}

            {scanError && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 px-4 py-3 text-sm text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
                <span>{scanError}</span>
                {!cameraActive && !cameraStarting && (
                  <button
                    type="button"
                    onClick={() => void startCameraScan()}
                    className="shrink-0 font-semibold underline"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {scannedUser && (
              <div className="space-y-3">
                <div className="rounded-2xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={scannedUser.avatarUrl} name={scannedUser.displayName} size="md" />
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 dark:text-white truncate">
                        {scannedUser.displayName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {scannedUser.countryIso} · {scannedUser.qrToken}
                      </p>
                    </div>
                  </div>

                  {scannedUser.isFriend ? (
                    <span className="text-xs font-semibold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                      Friend
                    </span>
                  ) : scannedUser.requestStatus === 'outgoing_pending' ? (
                    <span className="text-xs font-semibold text-slate-500 whitespace-nowrap">
                      {t('requestSent')}
                    </span>
                  ) : scannedUser.requestStatus === 'incoming_pending' ? (
                    (() => {
                      const pendingReq = incomingRequests.find((r) => r.user.id === scannedUser.id);
                      if (pendingReq && onRespondFriendRequest) {
                        return (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              disabled={sendingReq}
                              onClick={async () => {
                                setSendingReq(true);
                                try {
                                  await onRespondFriendRequest(pendingReq.requestId, 'accept');
                                  setScannedUser((prev) =>
                                    prev ? { ...prev, isFriend: true, requestStatus: 'accepted' } : prev
                                  );
                                } finally {
                                  setSendingReq(false);
                                }
                              }}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                            >
                              <Check className="h-3.5 w-3.5" />
                              {t('acceptRequest')}
                            </button>
                            <button
                              type="button"
                              disabled={sendingReq}
                              onClick={async () => {
                                setSendingReq(true);
                                try {
                                  await onRespondFriendRequest(pendingReq.requestId, 'reject');
                                  setScannedUser((prev) =>
                                    prev ? { ...prev, isFriend: false, requestStatus: 'none' } : prev
                                  );
                                } finally {
                                  setSendingReq(false);
                                }
                              }}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200"
                            >
                              <X className="h-3.5 w-3.5" />
                              {t('rejectRequest')}
                            </button>
                          </div>
                        );
                      }
                      return (
                        <span className="text-xs font-semibold text-teal-700 dark:text-teal-400 whitespace-nowrap">
                          {t('friendRequests')}
                        </span>
                      );
                    })()
                  ) : (
                    <button
                      type="button"
                      disabled={sendingReq}
                      onClick={() => handleSendFriendRequest(scannedUser.id)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="h-4 w-4" />
                      {t('sendRequest')}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void startCameraScan()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="h-4 w-4" />
                  Scan Another QR Code
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
