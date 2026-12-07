import React, { useState } from 'react';
import { AlertTriangle, KeyRound, Lock, ShieldAlert, Trash2, X } from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch } from '../lib/api';
import type { SecurityOverview, SelfUser } from '../types/app';

interface SecureAccountDeletionModalProps {
  open: boolean;
  selfUser: SelfUser;
  securityOverview: SecurityOverview | null;
  language: string;
  onClose: () => void;
  onDeleted: () => void;
}

type ReauthMethod = 'otp' | 'recovery_pin' | 'app_passcode';

export const SecureAccountDeletionModal: React.FC<SecureAccountDeletionModalProps> = ({
  open,
  selfUser,
  securityOverview,
  language,
  onClose,
  onDeleted,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);

  const [method, setMethod] = useState<ReauthMethod>('otp');
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [previewOtp, setPreviewOtp] = useState<string | null>(null);
  const [otpCode, setOtpCode] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const canUseRecoveryPin = Boolean(selfUser.hasRecoveryPin);
  const canUseAppPasscode = Boolean(securityOverview?.passcodeEnabled);

  const handleRequestOtp = async () => {
    setSendingOtp(true);
    setError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        smsDeliveryMode?: string;
        previewCode?: string;
      }>('/api/account/delete/request-otp', { method: 'POST' });
      setOtpRequested(true);
      setPreviewOtp(res.previewCode || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification code.');
    } finally {
      setSendingOtp(false);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (confirmPhrase.trim().toUpperCase() !== 'DELETE') {
      setError('Type DELETE in the confirmation box to proceed.');
      return;
    }
    setDeleting(true);
    setError(null);
    try {
      await apiFetch('/api/account/delete', {
        method: 'POST',
        body: JSON.stringify({
          confirmPhrase: confirmPhrase.trim().toUpperCase(),
          method,
          ...(method === 'otp' ? { code: otpCode.trim() } : { pin: pinInput.trim() }),
        }),
      });
      onDeleted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete account.');
      setDeleting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('deleteAccount')}
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/70 backdrop-blur-xs p-0 sm:p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleConfirmDelete}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-t-3xl sm:rounded-3xl border border-rose-200 dark:border-rose-900/70 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden pb-safe max-h-[92vh] overflow-y-auto"
      >
        <div className="flex items-center justify-between gap-3 border-b border-rose-100 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 px-4 py-3.5">
          <div className="flex items-center gap-2.5 text-rose-700 dark:text-rose-300">
            <ShieldAlert className="h-5 w-5 shrink-0" />
            <h3 className="text-base font-bold">{t('deleteAccount')}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/60 dark:bg-rose-950/25 p-3.5 space-y-2">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4.5 w-4.5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
              <div className="text-xs text-rose-800 dark:text-rose-200 space-y-1">
                <p className="font-bold">{t('deleteAccountConfirm')}</p>
                <p className="leading-relaxed">{t('deleteAccountWarning')}</p>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              {t('reauthMethodLabel')}
            </p>
            <div className="grid grid-cols-1 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setMethod('otp');
                  setError(null);
                }}
                className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                  method === 'otp'
                    ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                <span>{t('reauthOtpOption')}</span>
                <span className="font-mono text-[11px] text-slate-500">{selfUser.phoneE164}</span>
              </button>

              {canUseRecoveryPin && (
                <button
                  type="button"
                  onClick={() => {
                    setMethod('recovery_pin');
                    setPinInput('');
                    setError(null);
                  }}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                    method === 'recovery_pin'
                      ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>{t('reauthRecoveryPinOption')}</span>
                  </span>
                </button>
              )}

              {canUseAppPasscode && (
                <button
                  type="button"
                  onClick={() => {
                    setMethod('app_passcode');
                    setPinInput('');
                    setError(null);
                  }}
                  className={`flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                    method === 'app_passcode'
                      ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                      : 'border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Lock className="h-3.5 w-3.5" />
                    <span>{t('reauthAppPasscodeOption')}</span>
                  </span>
                </button>
              )}
            </div>
          </div>

          {method === 'otp' ? (
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={sendingOtp}
                  onClick={() => void handleRequestOtp()}
                  className="min-h-[40px] rounded-xl bg-slate-900 dark:bg-slate-700 px-3.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {sendingOtp ? '...' : otpRequested ? 'Resend Code' : t('sendDeleteOtp')}
                </button>
                {otpRequested && (
                  <span className="text-xs text-emerald-600 dark:text-emerald-400 font-semibold">
                    Code sent
                  </span>
                )}
              </div>

              {previewOtp && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                  {t('previewOtpNotice')} <strong className="font-mono text-sm">{previewOtp}</strong>
                </div>
              )}

              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit verification code"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-white focus:border-rose-500 focus:outline-none"
              />
            </div>
          ) : (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                {method === 'recovery_pin' ? t('recoveryPinLabel') : 'App Passcode'}
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="Enter PIN / Passcode"
                className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-white focus:border-rose-500 focus:outline-none"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {t('typeDeleteConfirm')}
            </label>
            <input
              type="text"
              value={confirmPhrase}
              onChange={(e) => setConfirmPhrase(e.target.value)}
              placeholder="DELETE"
              className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 font-mono text-sm font-bold text-slate-900 dark:text-white focus:border-rose-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="rounded-xl bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[44px] rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              {t('cancel')}
            </button>
            <button
              type="submit"
              disabled={deleting || confirmPhrase.trim().toUpperCase() !== 'DELETE'}
              className="flex flex-1 min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" />
              <span>{deleting ? '...' : t('deleteAccountPermanently')}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
