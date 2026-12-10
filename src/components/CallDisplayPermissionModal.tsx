import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  BatteryCharging,
  Bell,
  CheckCircle2,
  ChevronRight,
  Layers,
  Maximize2,
  PhoneCall,
  X,
} from 'lucide-react';
import {
  isOutdatedNativeApk,
  openNativeCallDisplayPermission,
  requestNativeIncomingCallPermissions,
  type CallDisplayPermissionKind,
  type NativeCallDisplayStatus,
} from '../lib/nativeBridge';

interface CallDisplayPermissionModalProps {
  open: boolean;
  status: NativeCallDisplayStatus;
  onDismiss: () => void;
}

interface PermissionStepItem {
  kind: CallDisplayPermissionKind;
  title: string;
  description: string;
  granted: boolean;
  required: boolean;
  icon: React.ReactNode;
}

export const CallDisplayPermissionModal: React.FC<CallDisplayPermissionModalProps> = ({
  open,
  status,
  onDismiss,
}) => {
  const [attemptedEnable, setAttemptedEnable] = useState(false);

  useEffect(() => {
    if (!open) {
      setAttemptedEnable(false);
    }
  }, [open]);

  const outdatedBinary = isOutdatedNativeApk() && !status.supported;
  if (!open || (!status.supported && !outdatedBinary)) return null;

  if (outdatedBinary) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="easycall-perm-title"
        className="fixed inset-0 z-[45] flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs p-0 sm:p-4"
      >
        <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe">
          <div className="relative bg-gradient-to-br from-amber-500/15 via-amber-50 to-white dark:from-amber-500/20 dark:via-slate-900 dark:to-slate-900 px-5 pt-5 pb-4 border-b border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close update notice"
              className="absolute top-3.5 end-3.5 flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10"
            >
              <X className="h-5 w-5" />
            </button>
            <div className="flex items-start gap-3.5 pe-8">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-500 text-white shadow-sm">
                <AlertCircle className="h-6 w-6" />
              </div>
              <div>
                <h2
                  id="easycall-perm-title"
                  className="text-lg font-bold text-slate-900 dark:text-white leading-snug"
                >
                  Update Easy Call APK for Full-Screen Calls
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                  This installed APK version rings in the background, but lacks the native Appear-on-Top Overlay required on Android 10–15 to pop up full-screen incoming calls over other apps or locked screens.
                </p>
              </div>
            </div>
          </div>

          <div className="p-4 space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            <div className="rounded-2xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-3">
              Install the newly compiled <strong className="text-slate-900 dark:text-white">EASY_CALL_ANDROID.apk</strong> update, then enable <strong className="text-slate-900 dark:text-white">Appear on Top</strong> and <strong className="text-slate-900 dark:text-white">Full-Screen Call Alerts</strong> when prompted.
            </div>
            <button
              type="button"
              onClick={onDismiss}
              className="flex min-h-[46px] w-full items-center justify-center rounded-2xl bg-slate-900 dark:bg-white px-5 text-sm font-semibold text-white dark:text-slate-900"
            >
              Got it
            </button>
          </div>
        </div>
      </div>
    );
  }

  const items: PermissionStepItem[] = [
    {
      kind: 'notifications',
      title: 'Incoming Call Notifications',
      description: 'Required to deliver ringtones and incoming call alerts immediately.',
      granted: status.notificationsEnabled,
      required: true,
      icon: <Bell className="h-4 w-4" />,
    },
    {
      kind: 'fullscreen',
      title: 'Full-Screen Call Alerts',
      description: 'Required to show incoming calls on your screen even when locked.',
      granted: status.canUseFullScreenIntent,
      required: true,
      icon: <Maximize2 className="h-4 w-4" />,
    },
    {
      kind: 'overlay',
      title: 'Appear on Top',
      description: 'Required so incoming calls pop up above other apps (Facebook, YouTube, etc.).',
      granted: status.canDrawOverlays,
      required: true,
      icon: <Layers className="h-4 w-4" />,
    },
    {
      kind: 'battery',
      title: 'Unrestricted Battery',
      description: 'Recommended so Android does not delay calls when Easy Call is closed.',
      granted: status.ignoringBatteryOptimizations,
      required: false,
      icon: <BatteryCharging className="h-4 w-4" />,
    },
  ];

  const mfg = (status.manufacturer || '').toLowerCase();
  const isAggressiveOem = /xiaomi|redmi|poco|vivo|iqoo|oppo|realme|oneplus|huawei|honor|tecno|infinix|itel/.test(
    mfg
  );

  const missingRequired = items.filter((item) => item.required && !item.granted);
  const allRequiredGranted = missingRequired.length === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="easycall-perm-title"
      className="fixed inset-0 z-[45] flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe">
        {/* Header */}
        <div className="relative bg-gradient-to-br from-[#1D8BF1]/12 via-sky-50 to-white dark:from-[#1D8BF1]/20 dark:via-slate-900 dark:to-slate-900 px-5 pt-5 pb-4 border-b border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close permission prompt"
            className="absolute top-3.5 end-3.5 flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="flex items-start gap-3.5 pe-8">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                allRequiredGranted
                  ? 'bg-emerald-500 text-white'
                  : 'bg-[#1D8BF1] text-white shadow-sm shadow-sky-500/25'
              }`}
            >
              {allRequiredGranted ? (
                <CheckCircle2 className="h-6 w-6" />
              ) : (
                <PhoneCall className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2
                id="easycall-perm-title"
                className="text-lg font-bold text-slate-900 dark:text-white leading-snug"
              >
                {allRequiredGranted
                  ? 'Incoming Call Notifications Enabled'
                  : 'Enable Incoming Call Notifications'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {allRequiredGranted
                  ? 'All required incoming call permissions are active. Incoming calls can now appear on your screen immediately.'
                  : 'Allow Easy Call to show incoming calls on your screen, even when your phone is locked or you are using another application.'}
              </p>
            </div>
          </div>
        </div>

        {/* Missing Permission Feedback after user returns without granting */}
        {attemptedEnable && !allRequiredGranted && (
          <div className="mx-4 mt-3.5 flex items-start gap-2.5 rounded-2xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/90 dark:bg-rose-950/30 px-3.5 py-2.5">
            <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="text-xs text-rose-800 dark:text-rose-200 leading-snug">
              <span className="font-semibold">Still missing: </span>
              {missingRequired.map((m) => m.title).join(', ')}. Tap{' '}
              <span className="font-semibold">ENABLE PERMISSION</span> below to allow{' '}
              {missingRequired.length === 1 ? 'it' : 'them'} and retry.
            </div>
          </div>
        )}

        {/* Checklist */}
        <div className="p-4 space-y-2.5">
          {items.map((item) => {
            const isNext = !item.granted && (item.required || allRequiredGranted);
            return (
              <button
                key={item.kind}
                type="button"
                disabled={item.granted}
                onClick={() => {
                  setAttemptedEnable(true);
                  openNativeCallDisplayPermission(item.kind);
                }}
                className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-start transition-colors ${
                  item.granted
                    ? 'border-emerald-200/80 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/25'
                    : isNext
                      ? 'border-[#1D8BF1]/50 bg-sky-50/80 dark:bg-sky-950/35 hover:bg-sky-100/70 dark:hover:bg-sky-950/50'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/50 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                      item.granted
                        ? 'bg-emerald-500 text-white'
                        : item.required
                          ? 'bg-[#1D8BF1] text-white'
                          : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {item.granted ? <CheckCircle2 className="h-4 w-4" /> : item.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {item.title}
                      </span>
                      <span
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                          item.granted
                            ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300'
                            : item.required
                              ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {item.granted ? 'Allowed' : item.required ? 'Required' : 'Optional'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-snug">
                      {item.description}
                    </p>
                  </div>
                </div>

                {!item.granted && <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />}
              </button>
            );
          })}

          {isAggressiveOem && (
            <button
              type="button"
              onClick={() => openNativeCallDisplayPermission('autostart')}
              className="flex w-full items-center justify-between gap-2 rounded-2xl border border-amber-200/90 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 text-start hover:bg-amber-100/70 dark:hover:bg-amber-950/50 transition-colors"
            >
              <div className="min-w-0">
                <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                  Phone Background Autostart ({status.manufacturer})
                </p>
                <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 leading-snug">
                  Tap to allow Autostart & Lock-Screen Pop-ups in phone settings.
                </p>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
            </button>
          )}
        </div>

        {/* Actions */}
        <div className="px-4 pb-5 pt-1 space-y-2">
          {!allRequiredGranted ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setAttemptedEnable(true);
                  requestNativeIncomingCallPermissions(status);
                }}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#1D8BF1] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#1979D2] active:scale-[0.99] transition-all"
              >
                ENABLE PERMISSION
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="flex min-h-[42px] w-full items-center justify-center rounded-xl px-4 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Not now
              </button>
              <p className="text-center text-[11px] text-slate-400 dark:text-slate-500">
                Allow permissions on the Android screen that opens, then return to Easy Call.
              </p>
            </>
          ) : (
            <button
              type="button"
              onClick={onDismiss}
              className="flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 transition-colors"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
