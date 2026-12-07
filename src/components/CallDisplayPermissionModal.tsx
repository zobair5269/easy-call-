import React from 'react';
import {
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
  openNativeCallDisplayPermission,
  openNativeCallDisplayPermissions,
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
  ctaLabel: string;
  granted: boolean;
  icon: React.ReactNode;
}

export const CallDisplayPermissionModal: React.FC<CallDisplayPermissionModalProps> = ({
  open,
  status,
  onDismiss,
}) => {
  if (!open || !status.supported) return null;

  const items: PermissionStepItem[] = [
    {
      kind: 'overlay',
      title: 'Appear on Top',
      description: 'Show incoming calls directly over other apps and your lock screen.',
      ctaLabel: 'Allow Appear on Top',
      granted: status.canDrawOverlays,
      icon: <Layers className="h-4 w-4" />,
    },
    {
      kind: 'fullscreen',
      title: 'Full-Screen Call Alerts',
      description: 'Wake your screen immediately when a friend calls you.',
      ctaLabel: 'Allow Full-Screen Calls',
      granted: status.canUseFullScreenIntent,
      icon: <Maximize2 className="h-4 w-4" />,
    },
    {
      kind: 'notifications',
      title: 'Incoming Call Notifications',
      description: 'Keep ringtone and lock-screen call banners enabled.',
      ctaLabel: 'Allow Notifications',
      granted: status.notificationsEnabled,
      icon: <Bell className="h-4 w-4" />,
    },
    {
      kind: 'battery',
      title: 'Unrestricted Battery',
      description: 'Allow calls to ring reliably even when the app is closed.',
      ctaLabel: 'Allow Background Calls',
      granted: status.ignoringBatteryOptimizations,
      icon: <BatteryCharging className="h-4 w-4" />,
    },
  ];

  const nextPending = items.find((item) => !item.granted) || null;
  const allGranted = nextPending === null;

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
                allGranted
                  ? 'bg-emerald-500 text-white'
                  : 'bg-[#1D8BF1] text-white shadow-sm shadow-sky-500/25'
              }`}
            >
              {allGranted ? <CheckCircle2 className="h-6 w-6" /> : <PhoneCall className="h-5 w-5" />}
            </div>
            <div>
              <h2
                id="easycall-perm-title"
                className="text-lg font-bold text-slate-900 dark:text-white leading-snug"
              >
                {allGranted ? 'Call Pop-Up Enabled' : 'Allow Calls on Lock Screen'}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                {allGranted
                  ? 'All permissions are enabled. Incoming calls will now pop up automatically over other apps and on your lock screen.'
                  : 'Turn on Appear on Top and Unrestricted Battery so incoming calls ring and pop up directly over other apps or your lock screen.'}
              </p>
            </div>
          </div>
        </div>

        {/* Checklist */}
        <div className="p-4 space-y-2.5">
          {items.map((item) => {
            const isNext = nextPending?.kind === item.kind;
            return (
              <button
                key={item.kind}
                type="button"
                disabled={item.granted}
                onClick={() => openNativeCallDisplayPermission(item.kind)}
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
                        : isNext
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
                            : 'bg-amber-100 dark:bg-amber-900/60 text-amber-700 dark:text-amber-300'
                        }`}
                      >
                        {item.granted ? 'Allowed' : 'Required'}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400 leading-snug">
                      {item.description}
                    </p>
                  </div>
                </div>

                {!item.granted && (
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                )}
              </button>
            );
          })}
        </div>

        {/* Actions */}
        <div className="px-4 pb-5 pt-1 space-y-2">
          {nextPending ? (
            <>
              <button
                type="button"
                onClick={() => openNativeCallDisplayPermissions()}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#1D8BF1] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#1979D2] active:scale-[0.99] transition-all"
              >
                {nextPending.ctaLabel}
              </button>
              <button
                type="button"
                onClick={onDismiss}
                className="flex min-h-[42px] w-full items-center justify-center rounded-xl px-4 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Not now
              </button>
              <p className="text-center text-[11px] text-slate-400 dark:text-slate-500">
                Find EASY CALL and turn the switch ON in the screen that opens, then press Back.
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
