import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  RefreshCw,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { hasNativeAndroidBridge } from '../lib/nativeBridge';
import type { PublicUser } from '../types/app';
import { Avatar } from './Avatar';

export interface ActiveCallSession {
  callId: string;
  direction: 'incoming' | 'outgoing';
  callType: 'audio' | 'video';
  peer: PublicUser;
  phase: 'calling' | 'ringing' | 'connecting' | 'connected' | 'reconnecting';
  startedAt: number;
}

interface CallOverlayProps {
  language: string;
  session: ActiveCallSession | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  muted: boolean;
  cameraOff: boolean;
  speakerOn: boolean;
  dataSaver: boolean;
  durationSec: number;
  mediaError: string | null;
  relayVideoFrame?: string | null;
  relayActive?: boolean;
  onAccept: () => void;
  onReject: () => void;
  onEnd: () => void;
  onToggleMute: () => void;
  onToggleCamera: () => void;
  onFlipCamera: () => void;
  onToggleSpeaker: () => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const CallOverlay: React.FC<CallOverlayProps> = ({
  language,
  session,
  localStream,
  remoteStream,
  muted,
  cameraOff,
  speakerOn,
  dataSaver,
  durationSec,
  mediaError,
  relayVideoFrame,
  relayActive = false,
  onAccept,
  onReject,
  onEnd,
  onToggleMute,
  onToggleCamera,
  onFlipCamera,
  onToggleSpeaker,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const [webrtcVideoReady, setWebrtcVideoReady] = useState(false);
  const isNative = hasNativeAndroidBridge();

  useEffect(() => {
    setWebrtcVideoReady(false);
  }, [session?.callId, remoteStream]);

  useEffect(() => {
    const syncRemotePlayback = () => {
      if (remoteVideoRef.current && remoteStream) {
        if (remoteVideoRef.current.srcObject !== remoteStream) {
          remoteVideoRef.current.srcObject = remoteStream;
        }
        remoteVideoRef.current.muted = true;
        remoteVideoRef.current.play().catch(() => {});
        if (remoteVideoRef.current.videoWidth > 0 && remoteVideoRef.current.videoHeight > 0) {
          setWebrtcVideoReady(true);
        }
      }
      if (remoteAudioRef.current && remoteStream) {
        if (remoteAudioRef.current.srcObject !== remoteStream) {
          remoteAudioRef.current.srcObject = remoteStream;
        }
        remoteAudioRef.current.muted = relayActive;
        remoteAudioRef.current.volume = isNative ? 1 : speakerOn ? 1 : 0.45;
        if (!relayActive) {
          remoteAudioRef.current.play().catch(() => {});
        }
      }
    };

    syncRemotePlayback();
    if (!remoteStream) return;

    remoteStream.addEventListener('addtrack', syncRemotePlayback);
    return () => {
      remoteStream.removeEventListener('addtrack', syncRemotePlayback);
    };
  }, [remoteStream, speakerOn, session?.callId, isNative, relayActive, relayVideoFrame]);

  useEffect(() => {
    if (localVideoRef.current && localStream && !cameraOff) {
      if (localVideoRef.current.srcObject !== localStream) {
        localVideoRef.current.srcObject = localStream;
      }
      localVideoRef.current.play().catch(() => {});
    }
  }, [localStream, session?.callId, cameraOff]);

  if (!session) return null;

  const isVideo = session.callType === 'video';
  const hasWebRtcVideo = Boolean(remoteStream && remoteStream.getVideoTracks().length > 0);
  const showRelayVideo = isVideo && Boolean(relayVideoFrame) && (relayActive || !webrtcVideoReady);
  const showWebRtcVideo = isVideo && hasWebRtcVideo && !showRelayVideo;
  const hasRemoteVideo = showRelayVideo || (showWebRtcVideo && webrtcVideoReady);
  const statusLabel =
    session.phase === 'calling'
      ? 'Calling...'
      : session.phase === 'ringing'
        ? session.direction === 'incoming'
          ? t('incomingCall')
          : 'Ringing...'
        : session.phase === 'connecting'
          ? t('connecting')
          : session.phase === 'reconnecting'
            ? t('reconnecting')
            : formatDuration(durationSec);

  const isIncomingRinging = session.direction === 'incoming' && session.phase === 'ringing';
  const isOutgoingPending =
    session.direction === 'outgoing' &&
    (session.phase === 'calling' || session.phase === 'ringing' || session.phase === 'connecting');
  const showActiveVideoBackdrop = isVideo && (showRelayVideo || showWebRtcVideo);

  return (
    <div className="fixed inset-0 z-50 flex flex-col justify-between bg-[#091324] text-white overflow-hidden">
      <audio
        ref={remoteAudioRef}
        autoPlay
        playsInline
        className="sr-only"
      />

      {/* Remote Video Background (prefer WSS relay frames whenever relay is active or WebRTC has no decoded video yet) */}
      {showRelayVideo && relayVideoFrame ? (
        <img
          src={relayVideoFrame}
          alt={session.peer.displayName}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : showWebRtcVideo ? (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          muted
          onLoadedData={() => {
            if (remoteVideoRef.current && remoteVideoRef.current.videoWidth > 0) {
              setWebrtcVideoReady(true);
            }
          }}
          onPlaying={() => {
            if (remoteVideoRef.current && remoteVideoRef.current.videoWidth > 0) {
              setWebrtcVideoReady(true);
            }
          }}
          onResize={() => {
            if (remoteVideoRef.current && remoteVideoRef.current.videoWidth > 0) {
              setWebrtcVideoReady(true);
            }
          }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : null}

      {/* Contrast Scrim */}
      <div
        className={`absolute inset-0 pointer-events-none ${
          hasRemoteVideo && session.phase === 'connected'
            ? 'bg-gradient-to-b from-black/65 via-transparent to-black/75'
            : 'bg-gradient-to-b from-[#0A1931]/90 via-[#091324]/80 to-[#060D1A]/95'
        }`}
      />

      {/* Top Bar & Local PiP for Active Video Call */}
      {isVideo && session.phase === 'connected' && hasRemoteVideo ? (
        <div className="relative z-10 flex items-start justify-between gap-4 pt-safe px-5 pt-4">
          <div className="min-w-0 space-y-1">
            <p className="font-display text-lg font-bold text-white truncate">
              {session.peer.displayName}
            </p>
            <div className="flex items-center gap-2 text-xs text-sky-200">
              <Wifi className="h-3.5 w-3.5 shrink-0" />
              <span className="font-mono tabular-nums text-white">{statusLabel}</span>
              {dataSaver && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{t('dataSaverActive')}</span>
                </>
              )}
            </div>
          </div>

          {localStream && !cameraOff && (
            <div className="h-36 w-24 sm:h-44 sm:w-32 shrink-0 overflow-hidden rounded-2xl border border-white/25 bg-slate-900 shadow-2xl">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full object-cover"
              />
            </div>
          )}
        </div>
      ) : (
        /* Centered Identity Header for Incoming / Outgoing / Active Voice Call */
        <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-6 text-center pt-safe">
          <div className="flex items-center gap-1.5 text-xs font-medium text-sky-300">
            <Wifi className="h-3.5 w-3.5" />
            <span>
              {isIncomingRinging
                ? isVideo
                  ? 'Incoming Video Call'
                  : 'Incoming Voice Call'
                : isOutgoingPending
                  ? isVideo
                    ? 'Video Call'
                    : 'Voice Call'
                  : session.phase === 'connected'
                    ? t('connected')
                    : statusLabel}
            </span>
            {dataSaver && (
              <>
                <span aria-hidden="true">·</span>
                <span>{t('dataSaverActive')}</span>
              </>
            )}
          </div>

          <div className="mt-7 relative flex items-center justify-center">
            {(isIncomingRinging || isOutgoingPending) && (
              <>
                <span
                  aria-hidden="true"
                  className="absolute h-36 w-36 rounded-full border border-sky-400/20"
                />
                <span
                  aria-hidden="true"
                  className="absolute h-28 w-28 rounded-full border border-sky-400/35"
                />
              </>
            )}
            <Avatar src={session.peer.avatarUrl} name={session.peer.displayName} size="xl" />
          </div>

          <h2 className="mt-6 font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
            {session.peer.displayName}
          </h2>
          {session.peer.phoneE164 && (
            <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
              {session.peer.phoneE164}
            </p>
          )}

          <p className="mt-3 font-mono text-lg font-medium text-sky-100 tabular-nums">
            {statusLabel}
          </p>

          {mediaError && (
            <p className="mt-3 max-w-sm rounded-2xl bg-amber-500/20 border border-amber-400/35 px-4 py-2 text-xs text-amber-100">
              {mediaError}
            </p>
          )}

          {/* Local PiP preview when outgoing/connecting video before remote stream arrives */}
          {isVideo && localStream && !cameraOff && !showActiveVideoBackdrop && (
            <div className="mt-6 h-32 w-24 overflow-hidden rounded-2xl border border-white/25 bg-slate-900 shadow-2xl">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full object-cover"
              />
            </div>
          )}
        </div>
      )}

      {/* Bottom Ergonomic Controls */}
      <div className="relative z-10 pb-safe px-5 pb-8">
        {isIncomingRinging ? (
          <div className="mx-auto flex max-w-xs items-center justify-between gap-6 pb-2">
            <button
              type="button"
              onClick={onReject}
              className="flex flex-col items-center gap-2 group"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 text-white shadow-xl group-active:scale-95 hover:bg-rose-700 transition-all">
                <PhoneOff className="h-7 w-7" />
              </span>
              <span className="text-xs font-semibold text-slate-200">{t('reject')}</span>
            </button>

            <button
              type="button"
              onClick={onAccept}
              className="flex flex-col items-center gap-2 group"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-500 text-white shadow-xl group-active:scale-95 hover:bg-emerald-600 transition-all">
                <Phone className="h-7 w-7" />
              </span>
              <span className="text-xs font-semibold text-slate-200">{t('accept')}</span>
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-md rounded-3xl bg-white/10 backdrop-blur-md border border-white/15 px-4 py-4 space-y-4">
            <div className="flex items-center justify-around gap-2">
              <button
                type="button"
                onClick={onToggleMute}
                className="flex flex-col items-center gap-1 min-w-[56px]"
              >
                <span
                  className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                    muted ? 'bg-white text-slate-900' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                </span>
                <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
                  {muted ? t('unmute') : t('mute')}
                </span>
              </button>

              <button
                type="button"
                onClick={onToggleSpeaker}
                className="flex flex-col items-center gap-1 min-w-[56px]"
              >
                <span
                  className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                    !speakerOn ? 'bg-white text-slate-900' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {speakerOn ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
                </span>
                <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
                  {t('speaker')}
                </span>
              </button>

              {isVideo && (
                <>
                  <button
                    type="button"
                    onClick={onToggleCamera}
                    className="flex flex-col items-center gap-1 min-w-[56px]"
                  >
                    <span
                      className={`flex h-12 w-12 items-center justify-center rounded-full transition-colors ${
                        cameraOff
                          ? 'bg-white text-slate-900'
                          : 'bg-white/15 text-white hover:bg-white/25'
                      }`}
                    >
                      {cameraOff ? <CameraOff className="h-5 w-5" /> : <Camera className="h-5 w-5" />}
                    </span>
                    <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
                      {cameraOff ? t('cameraOn') : t('cameraOff')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onFlipCamera}
                    className="flex flex-col items-center gap-1 min-w-[56px]"
                  >
                    <span className="flex h-12 w-12 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors">
                      <RefreshCw className="h-5 w-5" />
                    </span>
                    <span className="text-[11px] font-medium text-slate-200 whitespace-nowrap">
                      {t('flipCamera')}
                    </span>
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={onEnd}
              className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl bg-rose-600 px-6 text-sm font-semibold text-white shadow-lg hover:bg-rose-700 active:scale-[0.98] transition-all"
            >
              <PhoneOff className="h-5 w-5" />
              <span>{t('endCall')}</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
