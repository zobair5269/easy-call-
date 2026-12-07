import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Delete, Fingerprint, Lock, LogOut, ShieldAlert } from 'lucide-react';
import { ApiRequestError, apiFetch } from '../lib/api';
import { checkBiometricSupport, verifyBiometricPasskey } from '../lib/biometrics';
import type { SecurityOverview, SelfUser } from '../types/app';
import { Avatar } from './Avatar';

interface AppLockScreenProps {
  user: SelfUser;
  overview: SecurityOverview;
  onUnlocked: (updatedOverview?: SecurityOverview) => void;
  onSignOut: () => Promise<void> | void;
}

export const AppLockScreen: React.FC<AppLockScreenProps> = ({
  user,
  overview,
  onUnlocked,
  onSignOut,
}) => {
  const targetLen = overview.passcodeLength === 6 ? 6 : 4;
  const [digits, setDigits] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lockedUntil, setLockedUntil] = useState<number>(overview.passcodeLockedUntil || 0);
  const [remainingSec, setRemainingSec] = useState<number>(() => {
    const until = overview.passcodeLockedUntil || 0;
    return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
  });
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const autoBiometricAttemptedRef = useRef(false);

  useEffect(() => {
    if (overview.passcodeLockedUntil && overview.passcodeLockedUntil > Date.now()) {
      setLockedUntil(overview.passcodeLockedUntil);
    }
  }, [overview.passcodeLockedUntil]);

  useEffect(() => {
    if (!lockedUntil || lockedUntil <= Date.now()) {
      setRemainingSec(0);
      return;
    }
    const tick = () => {
      const diff = lockedUntil - Date.now();
      if (diff <= 0) {
        setRemainingSec(0);
        setLockedUntil(0);
        setError(null);
      } else {
        setRemainingSec(Math.ceil(diff / 1000));
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [lockedUntil]);

  const handleBiometricUnlock = useCallback(async () => {
    if (biometricBusy || verifying) return;
    setBiometricBusy(true);
    setError(null);
    try {
      const nextOverview = await verifyBiometricPasskey();
      onUnlocked(nextOverview);
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} Enter your passcode to unlock.`
          : 'Biometric unlock failed. Enter your passcode.'
      );
    } finally {
      setBiometricBusy(false);
    }
  }, [biometricBusy, verifying, onUnlocked]);

  useEffect(() => {
    let active = true;
    void checkBiometricSupport().then((sup) => {
      if (!active) return;
      const canBio = Boolean(overview.biometricEnabled && sup.available);
      setBiometricAvailable(canBio);
      if (canBio && !autoBiometricAttemptedRef.current && remainingSec === 0) {
        autoBiometricAttemptedRef.current = true;
        void handleBiometricUnlock();
      }
    });
    return () => {
      active = false;
    };
  }, [overview.biometricEnabled, remainingSec, handleBiometricUnlock]);

  const submitPasscode = useCallback(
    async (code: string) => {
      if (verifying || remainingSec > 0) return;
      setVerifying(true);
      setError(null);
      try {
        const res = await apiFetch<{
          ok: boolean;
          verified: boolean;
          overview?: SecurityOverview;
        }>('/api/security/passcode/verify', {
          method: 'POST',
          body: JSON.stringify({ passcode: code }),
        });
        if (res.verified) {
          onUnlocked(res.overview);
        }
      } catch (err) {
        setDigits('');
        if (err instanceof ApiRequestError) {
          if (err.lockedUntil && err.lockedUntil > Date.now()) {
            setLockedUntil(err.lockedUntil);
          } else if (err.retryAfterSec && err.retryAfterSec > 0) {
            setLockedUntil(Date.now() + err.retryAfterSec * 1000);
          }
          setError(err.message);
        } else {
          setError('Unable to verify passcode.');
        }
      } finally {
        setVerifying(false);
      }
    },
    [verifying, remainingSec, onUnlocked]
  );

  const appendDigit = useCallback(
    (d: string) => {
      if (verifying || remainingSec > 0) return;
      setError(null);
      setDigits((prev) => {
        if (prev.length >= targetLen) return prev;
        const next = prev + d;
        if (next.length === targetLen) {
          window.setTimeout(() => {
            void submitPasscode(next);
          }, 80);
        }
        return next;
      });
    },
    [verifying, remainingSec, targetLen, submitPasscode]
  );

  const handleBackspace = useCallback(() => {
    if (verifying || remainingSec > 0) return;
    setDigits((prev) => prev.slice(0, -1));
  }, [verifying, remainingSec]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        appendDigit(e.key);
      } else if (e.key === 'Backspace') {
        e.preventDefault();
        handleBackspace();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appendDigit, handleBackspace]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="EASY CALL App Lock"
      className="fixed inset-0 z-40 flex flex-col items-center justify-between bg-slate-950 text-white px-5 py-8 sm:py-10 overflow-y-auto"
    >
      <div className="w-full max-w-sm flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <img
            src="/easycall-logo.png"
            alt="EASY CALL"
            className="h-8 w-8 rounded-full object-cover ring-1 ring-white/20"
          />
          <span className="text-sm font-bold tracking-tight text-white">EASY CALL</span>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-800/90 px-2.5 py-1 text-[11px] font-semibold text-sky-300">
          <Lock className="h-3 w-3" />
          App Locked
        </span>
      </div>

      <div className="w-full max-w-xs flex flex-col items-center text-center my-auto py-6 space-y-5">
        <Avatar src={user.avatarUrl} name={user.displayName || user.phoneE164} size="lg" />
        <div className="space-y-1">
          <h1 className="text-lg font-bold text-white">
            {user.displayName || user.phoneE164}
          </h1>
          <p className="text-xs text-slate-400">
            Enter your {targetLen}-digit Easy Call passcode
          </p>
        </div>

        {/* Passcode Dots */}
        <div className="flex items-center justify-center gap-3.5 py-2" aria-label="Passcode entry">
          {Array.from({ length: targetLen }, (_, idx) => {
            const filled = idx < digits.length;
            return (
              <span
                key={idx}
                className={`h-3.5 w-3.5 rounded-full transition-all duration-150 ${
                  filled
                    ? 'scale-110 bg-[#0088FF] shadow-[0_0_10px_rgba(0,136,255,0.6)]'
                    : 'border-2 border-slate-600 bg-transparent'
                }`}
              />
            );
          })}
        </div>

        {remainingSec > 0 ? (
          <div className="w-full rounded-2xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-xs text-rose-200 flex items-center justify-center gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 text-rose-400" />
            <span>
              Too many wrong attempts. Try again in{' '}
              <strong className="font-mono tabular-nums">{remainingSec}s</strong>.
            </span>
          </div>
        ) : error ? (
          <p className="min-h-[20px] text-xs font-medium text-rose-400">{error}</p>
        ) : (
          <p className="min-h-[20px] text-xs text-slate-500">
            {verifying ? 'Verifying passcode...' : ' '}
          </p>
        )}

        {/* Numeric Keypad */}
        <div className="grid w-full max-w-[264px] grid-cols-3 gap-3.5 pt-1">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={verifying || remainingSec > 0}
              onClick={() => appendDigit(digit)}
              className="flex h-16 w-full items-center justify-center rounded-2xl bg-slate-800/80 text-2xl font-semibold text-white hover:bg-slate-700/80 active:scale-95 transition-all disabled:opacity-40"
            >
              {digit}
            </button>
          ))}

          {biometricAvailable ? (
            <button
              type="button"
              disabled={biometricBusy || verifying}
              onClick={() => void handleBiometricUnlock()}
              aria-label="Unlock with Biometrics"
              title="Unlock with Biometrics"
              className="flex h-16 w-full items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 hover:bg-sky-500/25 active:scale-95 transition-all disabled:opacity-40"
            >
              <Fingerprint className="h-7 w-7" />
            </button>
          ) : (
            <div />
          )}

          <button
            type="button"
            disabled={verifying || remainingSec > 0}
            onClick={() => appendDigit('0')}
            className="flex h-16 w-full items-center justify-center rounded-2xl bg-slate-800/80 text-2xl font-semibold text-white hover:bg-slate-700/80 active:scale-95 transition-all disabled:opacity-40"
          >
            0
          </button>

          <button
            type="button"
            disabled={verifying || digits.length === 0 || remainingSec > 0}
            onClick={handleBackspace}
            aria-label="Backspace"
            className="flex h-16 w-full items-center justify-center rounded-2xl bg-slate-900 text-slate-300 hover:bg-slate-800 active:scale-95 transition-all disabled:opacity-30"
          >
            <Delete className="h-6 w-6" />
          </button>
        </div>

        {biometricAvailable && (
          <button
            type="button"
            disabled={biometricBusy || verifying}
            onClick={() => void handleBiometricUnlock()}
            className="inline-flex items-center gap-2 rounded-xl bg-sky-500/20 px-4 py-2.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30 disabled:opacity-50"
          >
            <Fingerprint className="h-4 w-4" />
            <span>{biometricBusy ? 'Waiting for biometrics...' : 'Unlock with Biometrics'}</span>
          </button>
        )}
      </div>

      <div className="w-full max-w-xs flex justify-center pt-2">
        <button
          type="button"
          disabled={signingOut}
          onClick={async () => {
            setSigningOut(true);
            try {
              await onSignOut();
            } finally {
              setSigningOut(false);
            }
          }}
          className="inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-slate-400 hover:text-white hover:bg-slate-800/70 transition-colors"
        >
          <LogOut className="h-4 w-4" />
          <span>{signingOut ? 'Signing out...' : 'Sign out of this account'}</span>
        </button>
      </div>
    </div>
  );
};
