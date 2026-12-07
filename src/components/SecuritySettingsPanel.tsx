import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  Check,
  ChevronRight,
  Clock,
  Fingerprint,
  Info,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  MapPin,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  TabletSmartphone,
  Trash2,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { checkBiometricSupport, enrollBiometricPasskey } from '../lib/biometrics';
import { translate, type TranslationKeys } from '../i18n/translations';
import type {
  AutoLockDurationSec,
  DeviceSessionItem,
  SecurityOverview,
  SelfUser,
} from '../types/app';

interface SecuritySettingsPanelProps {
  selfUser: SelfUser;
  language: string;
  initialSubView?: 'overview' | 'devices';
  securityOverview: SecurityOverview | null;
  savingRecoveryPin: boolean;
  onOverviewUpdated: (overview: SecurityOverview) => void;
  onSaveRecoveryPin: (pin: string) => Promise<void>;
  onLockNow: () => void;
  onLoggedOut: () => void;
  onDeleteAccount: () => Promise<void>;
}

const AUTO_LOCK_OPTIONS: Array<{ value: AutoLockDurationSec; label: string }> = [
  { value: 0, label: 'Immediately' },
  { value: 30, label: '30 seconds' },
  { value: 60, label: '1 minute' },
  { value: 300, label: '5 minutes' },
  { value: 900, label: '15 minutes' },
];

type PasscodeModalMode = null | 'setup' | 'change' | 'disable';

export const SecuritySettingsPanel: React.FC<SecuritySettingsPanelProps> = ({
  selfUser,
  language,
  initialSubView = 'overview',
  securityOverview,
  savingRecoveryPin,
  onOverviewUpdated,
  onSaveRecoveryPin,
  onLockNow,
  onLoggedOut,
  onDeleteAccount,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);

  const [subView, setSubView] = useState<'overview' | 'devices'>(initialSubView);
  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  const [overview, setOverview] = useState<SecurityOverview | null>(securityOverview);
  useEffect(() => {
    if (securityOverview) setOverview(securityOverview);
  }, [securityOverview]);

  const [devices, setDevices] = useState<DeviceSessionItem[]>([]);
  const [revokedDevices, setRevokedDevices] = useState<DeviceSessionItem[]>([]);
  const [loadingDevices, setLoadingDevices] = useState(false);

  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [biometricSupport, setBiometricSupport] = useState<{
    checked: boolean;
    available: boolean;
    reason?: string;
  }>({ checked: false, available: false });

  // Passcode Setup / Change / Disable Modal State
  const [passcodeModal, setPasscodeModal] = useState<PasscodeModalMode>(null);
  const [passcodeLength, setPasscodeLength] = useState<4 | 6>(4);
  const [currentPasscodeInput, setCurrentPasscodeInput] = useState('');
  const [newPasscodeInput, setNewPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [passcodeModalError, setPasscodeModalError] = useState<string | null>(null);

  // Remote Logout Confirmation State
  const [confirmLogoutTarget, setConfirmLogoutTarget] = useState<DeviceSessionItem | null>(null);
  const [confirmLogoutOthers, setConfirmLogoutOthers] = useState(false);

  // Recovery PIN & Delete Account State
  const [recoveryPin, setRecoveryPin] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const showNotice = (type: 'ok' | 'err', text: string) => {
    setNotice({ type, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const loadOverview = useCallback(async () => {
    try {
      const res = await apiFetch<{ overview: SecurityOverview }>('/api/security/overview');
      setOverview(res.overview);
      onOverviewUpdated(res.overview);
    } catch {
      // Keep current state
    }
  }, [onOverviewUpdated]);

  const loadDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const res = await apiFetch<{
        currentSessionId: string | null;
        active: DeviceSessionItem[];
        revoked: DeviceSessionItem[];
      }>('/api/security/devices');
      setDevices(res.active || []);
      setRevokedDevices(res.revoked || []);
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Unable to load active devices.'
      );
    } finally {
      setLoadingDevices(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    void loadDevices();
    void checkBiometricSupport().then((s) => {
      setBiometricSupport({ checked: true, available: s.available, reason: s.reason });
    });
  }, [loadOverview, loadDevices]);

  const updateSettings = async (patch: {
    autoLockSeconds?: AutoLockDurationSec;
    lockOnMinimize?: boolean;
    lockOnScreenOff?: boolean;
    newDeviceAlerts?: boolean;
  }) => {
    setBusyAction(true);
    try {
      const res = await apiFetch<{ overview: SecurityOverview }>('/api/security/settings', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      setOverview(res.overview);
      onOverviewUpdated(res.overview);
      showNotice('ok', 'Security setting updated.');
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Unable to update security setting.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const openPasscodeModal = (mode: Exclude<PasscodeModalMode, null>) => {
    setPasscodeModal(mode);
    setPasscodeLength(overview?.passcodeLength === 6 ? 6 : 4);
    setCurrentPasscodeInput('');
    setNewPasscodeInput('');
    setConfirmPasscodeInput('');
    setPasscodeModalError(null);
  };

  const handleSubmitPasscodeModal = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasscodeModalError(null);
    if (!passcodeModal) return;

    if (passcodeModal === 'setup') {
      if (newPasscodeInput.length !== passcodeLength) {
        setPasscodeModalError(`Enter a ${passcodeLength}-digit numeric passcode.`);
        return;
      }
      if (newPasscodeInput !== confirmPasscodeInput) {
        setPasscodeModalError('Passcode confirmation does not match.');
        return;
      }
      setBusyAction(true);
      try {
        const res = await apiFetch<{ ok: boolean; overview: SecurityOverview }>(
          '/api/security/passcode/setup',
          {
            method: 'POST',
            body: JSON.stringify({ passcode: newPasscodeInput }),
          }
        );
        setOverview(res.overview);
        onOverviewUpdated(res.overview);
        setPasscodeModal(null);
        showNotice('ok', 'App passcode lock enabled.');
      } catch (err) {
        setPasscodeModalError(
          err instanceof Error ? err.message : 'Failed to enable passcode lock.'
        );
      } finally {
        setBusyAction(false);
      }
      return;
    }

    if (passcodeModal === 'change') {
      if (!currentPasscodeInput) {
        setPasscodeModalError('Enter your current passcode.');
        return;
      }
      if (newPasscodeInput.length !== passcodeLength) {
        setPasscodeModalError(`New passcode must be ${passcodeLength} digits.`);
        return;
      }
      if (newPasscodeInput !== confirmPasscodeInput) {
        setPasscodeModalError('New passcode confirmation does not match.');
        return;
      }
      setBusyAction(true);
      try {
        const res = await apiFetch<{ ok: boolean; overview: SecurityOverview }>(
          '/api/security/passcode/change',
          {
            method: 'POST',
            body: JSON.stringify({
              currentPasscode: currentPasscodeInput,
              newPasscode: newPasscodeInput,
            }),
          }
        );
        setOverview(res.overview);
        onOverviewUpdated(res.overview);
        setPasscodeModal(null);
        showNotice('ok', 'App passcode updated.');
      } catch (err) {
        setPasscodeModalError(
          err instanceof Error ? err.message : 'Unable to change passcode.'
        );
      } finally {
        setBusyAction(false);
      }
      return;
    }

    if (passcodeModal === 'disable') {
      if (!currentPasscodeInput) {
        setPasscodeModalError('Enter your current passcode to turn off App Lock.');
        return;
      }
      setBusyAction(true);
      try {
        const res = await apiFetch<{ ok: boolean; overview: SecurityOverview }>(
          '/api/security/passcode/disable',
          {
            method: 'POST',
            body: JSON.stringify({ passcode: currentPasscodeInput }),
          }
        );
        setOverview(res.overview);
        onOverviewUpdated(res.overview);
        setPasscodeModal(null);
        showNotice('ok', 'App passcode lock disabled.');
      } catch (err) {
        setPasscodeModalError(
          err instanceof Error ? err.message : 'Incorrect passcode.'
        );
      } finally {
        setBusyAction(false);
      }
    }
  };

  const handleToggleBiometric = async () => {
    if (!overview) return;
    if (!overview.passcodeEnabled) {
      showNotice('err', 'Enable App Passcode Lock first as your secure fallback unlock method.');
      return;
    }
    setBusyAction(true);
    try {
      if (overview.biometricEnabled) {
        const res = await apiFetch<{ ok: boolean; overview: SecurityOverview }>(
          '/api/security/biometric/disable',
          { method: 'POST' }
        );
        setOverview(res.overview);
        onOverviewUpdated(res.overview);
        showNotice('ok', 'Biometric unlock disabled.');
      } else {
        const updated = await enrollBiometricPasskey(selfUser);
        setOverview(updated);
        onOverviewUpdated(updated);
        showNotice('ok', 'Biometric unlock enrolled on this device.');
      }
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Unable to update biometric unlock.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmLogoutSingle = async () => {
    if (!confirmLogoutTarget) return;
    setBusyAction(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        active: DeviceSessionItem[];
        revoked: DeviceSessionItem[];
      }>(`/api/security/devices/${encodeURIComponent(confirmLogoutTarget.id)}/logout`, {
        method: 'POST',
      });
      setDevices(res.active || []);
      setRevokedDevices(res.revoked || []);
      setConfirmLogoutTarget(null);
      await loadOverview();
      showNotice('ok', 'Device logged out remotely and disconnected.');
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Failed to log out device.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmLogoutOthers = async () => {
    setBusyAction(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        revokedCount: number;
        active: DeviceSessionItem[];
        revoked: DeviceSessionItem[];
      }>('/api/security/devices/logout-others', {
        method: 'POST',
      });
      setDevices(res.active || []);
      setRevokedDevices(res.revoked || []);
      setConfirmLogoutOthers(false);
      await loadOverview();
      showNotice(
        'ok',
        res.revokedCount > 0
          ? `Logged out ${res.revokedCount} other active device${res.revokedCount === 1 ? '' : 's'}.`
          : 'No other active devices were signed in.'
      );
    } catch (err) {
      showNotice(
        'err',
        err instanceof Error ? err.message : 'Failed to log out other devices.'
      );
    } finally {
      setBusyAction(false);
    }
  };

  const formatTimestamp = (ts: number) => {
    if (!ts) return '—';
    try {
      return new Date(ts).toLocaleString();
    } catch {
      return '—';
    }
  };

  const renderDeviceIcon = (clientType: DeviceSessionItem['clientType']) => {
    if (clientType === 'android_app') {
      return <Smartphone className="h-5 w-5 text-[#0088FF]" />;
    }
    if (clientType === 'mobile_web') {
      return <TabletSmartphone className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />;
    }
    return <Laptop className="h-5 w-5 text-slate-600 dark:text-slate-300" />;
  };

  const currentDevice = devices.find((d) => d.isCurrent) || null;
  const otherDevices = devices.filter((d) => !d.isCurrent);

  return (
    <div className="p-4 space-y-4">
      {notice && (
        <div
          className={`flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold ${
            notice.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
              : 'bg-rose-50 dark:bg-rose-950/50 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-900'
          }`}
        >
          {notice.type === 'ok' ? (
            <Check className="h-4 w-4 shrink-0" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          <span className="flex-1">{notice.text}</span>
        </div>
      )}

      {/* SUB-VIEW: SETTINGS > SECURITY > DEVICES */}
      {subView === 'devices' ? (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSubView('overview')}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4" />
              <span>Security</span>
            </button>
            <button
              type="button"
              disabled={loadingDevices}
              onClick={() => void loadDevices()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingDevices ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60">
                  <Smartphone className="h-5 w-5 text-[#0088FF]" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Devices &amp; Active Sessions
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {devices.length} active device{devices.length === 1 ? '' : 's'} signed in
                  </p>
                </div>
              </div>
            </div>

            {currentDevice && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white dark:bg-slate-900 shadow-xs">
                      {renderDeviceIcon(currentDevice.clientType)}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {currentDevice.deviceName}
                        </p>
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white">
                          <Check className="h-3 w-3" />
                          Current device
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {currentDevice.osName}
                        {currentDevice.deviceModel ? ` · ${currentDevice.deviceModel}` : ''}
                      </p>
                      {currentDevice.locationLabel && (
                        <p className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                          <MapPin className="h-3 w-3" />
                          <span>{currentDevice.locationLabel}</span>
                        </p>
                      )}
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Signed in: {formatTimestamp(currentDevice.createdAt)} · Active:{' '}
                        {formatTimestamp(currentDevice.lastActiveAt)}
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Other Active Devices */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Other Active Devices ({otherDevices.length})
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Remotely log out any unrecognized or unused device immediately.
                </p>
              </div>
              {otherDevices.length > 0 && (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setConfirmLogoutOthers(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Log out all other devices</span>
                </button>
              )}
            </div>

            {otherDevices.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 px-4 py-8 text-center space-y-1.5">
                <ShieldCheck className="mx-auto h-7 w-7 text-emerald-500" />
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  No other active devices
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Only this current device is logged into your Easy Call account.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {otherDevices.map((dev) => (
                  <div
                    key={dev.id}
                    className="flex flex-wrap items-start justify-between gap-3 py-3.5 first:pt-1 last:pb-1"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800">
                        {renderDeviceIcon(dev.clientType)}
                      </div>
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                            {dev.deviceName}
                          </p>
                          <span className="inline-flex items-center rounded-md bg-sky-100 dark:bg-sky-950 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
                            Active
                          </span>
                          {dev.isNewDevice && (
                            <span className="inline-flex items-center rounded-md bg-amber-100 dark:bg-amber-950 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              New device
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300">
                          {dev.osName}
                          {dev.deviceModel ? ` · ${dev.deviceModel}` : ''}
                        </p>
                        {dev.locationLabel && (
                          <p className="inline-flex items-center gap-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <MapPin className="h-3 w-3" />
                            <span>{dev.locationLabel}</span>
                          </p>
                        )}
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          Signed in: {formatTimestamp(dev.createdAt)} · Last active:{' '}
                          {formatTimestamp(dev.lastActiveAt)}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => setConfirmLogoutTarget(dev)}
                      className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-950/70"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Log Out</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {revokedDevices.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Recent Logged Out Sessions
              </p>
              <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                {revokedDevices.slice(0, 8).map((dev) => (
                  <div
                    key={dev.id}
                    className="flex items-center justify-between gap-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-700 dark:text-slate-300 truncate">
                        {dev.deviceName} · {dev.osName}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {dev.status === 'revoked' ? 'Logged out' : 'Expired'} at{' '}
                        {formatTimestamp(dev.revokedAt || dev.lastActiveAt)}
                      </p>
                    </div>
                    <span className="shrink-0 rounded-md bg-slate-200 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-slate-400">
                      {dev.status === 'revoked' ? 'Revoked' : 'Expired'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* SECURITY OVERVIEW */
        <>
          {/* Security Summary Banner */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                  overview?.passcodeEnabled
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                    : 'bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]'
                }`}
              >
                {overview?.passcodeEnabled ? (
                  <ShieldCheck className="h-6 w-6" />
                ) : (
                  <Shield className="h-6 w-6" />
                )}
              </div>
              <div className="min-w-0">
                <p className="text-sm font-bold text-slate-900 dark:text-white">
                  {overview?.passcodeEnabled ? 'Account Protection Active' : 'Security Center'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  {overview?.passcodeEnabled
                    ? `${overview.passcodeLength}-digit Passcode${
                        overview.biometricEnabled ? ' + Biometrics' : ''
                      } · ${overview.activeDeviceCount || devices.length} active device`
                    : `${overview?.activeDeviceCount || devices.length} active device · Set up App Passcode Lock`}
                </p>
              </div>
            </div>
            {overview?.passcodeEnabled && (
              <button
                type="button"
                onClick={onLockNow}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-slate-900 dark:bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-slate-700"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Lock Now</span>
              </button>
            )}
          </div>

          {/* App Passcode Lock */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]">
                  <Lock className="h-4.5 w-4.5" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    App Passcode Lock
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {overview?.passcodeEnabled
                      ? `Protected with a ${overview.passcodeLength}-digit encrypted passcode.`
                      : 'Require a 4 or 6 digit passcode to open chats, groups, calls, and settings.'}
                  </p>
                </div>
              </div>
              <span
                className={`text-xs font-semibold shrink-0 ${
                  overview?.passcodeEnabled
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400'
                }`}
              >
                {overview?.passcodeEnabled ? 'On' : 'Off'}
              </span>
            </div>

            {overview?.passcodeEnabled ? (
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openPasscodeModal('change')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#0088FF] px-3.5 text-xs font-semibold text-white hover:bg-[#0075DB]"
                >
                  Change Passcode
                </button>
                <button
                  type="button"
                  onClick={() => openPasscodeModal('disable')}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3.5 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                >
                  Disable Passcode
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openPasscodeModal('setup')}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#0088FF] px-4 text-xs font-semibold text-white hover:bg-[#0075DB]"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Enable Passcode Lock</span>
              </button>
            )}
          </div>

          {/* Biometric Unlock & Auto-Lock Settings */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            <div className="flex items-center justify-between gap-4 px-4 py-3.5">
              <div className="flex items-start gap-3 min-w-0">
                <Fingerprint className="mt-0.5 h-5 w-5 text-[#0088FF] shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Biometric Unlock
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {!overview?.passcodeEnabled
                      ? 'Enable App Passcode Lock first to activate Fingerprint / Face unlock.'
                      : biometricSupport.checked && !biometricSupport.available
                        ? biometricSupport.reason || 'Biometric hardware unavailable on this device.'
                        : overview.biometricEnabled
                          ? 'Use Fingerprint or Face ID to unlock Easy Call cleanly.'
                          : 'Enroll your device Fingerprint or Face ID via WebAuthn.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(overview?.biometricEnabled)}
                disabled={
                  busyAction ||
                  !overview?.passcodeEnabled ||
                  (biometricSupport.checked && !biometricSupport.available && !overview?.biometricEnabled)
                }
                onClick={() => void handleToggleBiometric()}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:opacity-45 ${
                  overview?.biometricEnabled
                    ? 'bg-[#0088FF]'
                    : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition-transform ${
                    overview?.biometricEnabled ? 'translate-x-5.5' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {overview?.passcodeEnabled && (
              <>
                <div className="px-4 py-3.5 space-y-2.5">
                  <div className="flex items-center gap-2.5">
                    <Clock className="h-4.5 w-4.5 text-[#0088FF] shrink-0" />
                    <div>
                      <p className="text-sm font-semibold text-slate-900 dark:text-white">
                        Auto-Lock Duration
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Automatically lock Easy Call after inactivity.
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                    {AUTO_LOCK_OPTIONS.map((opt) => {
                      const active = overview.autoLockSeconds === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          disabled={busyAction}
                          onClick={() => void updateSettings({ autoLockSeconds: opt.value })}
                          className={`min-h-[38px] rounded-xl border px-2.5 text-xs font-semibold transition-colors ${
                            active
                              ? 'border-[#0088FF] bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]'
                              : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Lock when app is minimized
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Lock automatically when leaving or backgrounding Easy Call
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={overview.lockOnMinimize}
                    disabled={busyAction}
                    onChange={(e) => void updateSettings({ lockOnMinimize: e.target.checked })}
                    className="h-5 w-5 shrink-0 accent-[#0088FF]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                      Lock when screen turns off
                    </span>
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      Active or incoming voice &amp; video calls are never blocked
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={overview.lockOnScreenOff}
                    disabled={busyAction}
                    onChange={(e) => void updateSettings({ lockOnScreenOff: e.target.checked })}
                    className="h-5 w-5 shrink-0 accent-[#0088FF]"
                  />
                </label>
              </>
            )}
          </div>

          {/* Device Management & Remote Logout */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
            <button
              type="button"
              onClick={() => {
                setSubView('devices');
                void loadDevices();
              }}
              className="flex w-full min-h-[56px] items-center justify-between gap-3 px-4 py-3 text-start hover:bg-slate-50 dark:hover:bg-slate-800/40"
            >
              <div className="flex items-center gap-3 min-w-0">
                <Smartphone className="h-5 w-5 text-[#0088FF] shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Devices &amp; Active Sessions
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {devices.length > 0
                      ? `${devices.length} active device${devices.length === 1 ? '' : 's'} · Review or log out remotely`
                      : 'Manage signed-in devices and active sessions'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums">
                  {overview?.activeDeviceCount ?? devices.length}
                </span>
                <ChevronRight className="h-4 w-4 text-slate-400" />
              </div>
            </button>

            {otherDevices.length > 0 && (
              <div className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    Remote Logout
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Sign out {otherDevices.length} other active device
                    {otherDevices.length === 1 ? '' : 's'} immediately
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => setConfirmLogoutOthers(true)}
                  className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 px-3 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Log out others</span>
                </button>
              </div>
            )}

            <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5">
              <div className="flex items-start gap-3">
                <BellRing className="mt-0.5 h-5 w-5 text-amber-500 shrink-0" />
                <div>
                  <span className="block text-sm font-semibold text-slate-900 dark:text-white">
                    New Device Login Alerts
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    Alert immediately when your account logs in from a new device or unusual sign-in
                  </span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={overview ? overview.newDeviceAlerts : true}
                disabled={busyAction}
                onChange={(e) => void updateSettings({ newDeviceAlerts: e.target.checked })}
                className="h-5 w-5 shrink-0 accent-[#0088FF]"
              />
            </label>
          </div>

          {/* Account Recovery PIN (Preserved) */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                <KeyRound className="h-4 w-4 text-[#0088FF]" />
                <span>{t('setRecoveryPin')}</span>
              </label>
              <span
                className={`text-xs font-semibold ${
                  selfUser.hasRecoveryPin
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-400'
                }`}
              >
                {selfUser.hasRecoveryPin ? 'Configured' : 'Not set'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Use a 4 to 8 digit PIN to protect your account recovery when switching devices.
            </p>
            <div className="flex gap-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={recoveryPin}
                onChange={(e) => setRecoveryPin(e.target.value.replace(/\D/g, '').slice(0, 8))}
                placeholder="4–8 digits"
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 font-mono text-sm text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
              />
              <button
                type="button"
                disabled={recoveryPin.length < 4 || savingRecoveryPin}
                onClick={async () => {
                  const pin = recoveryPin.trim();
                  setRecoveryPin('');
                  await onSaveRecoveryPin(pin);
                }}
                className="min-h-[44px] rounded-xl bg-[#0088FF] px-4 text-sm font-semibold text-white hover:bg-[#0075DB] disabled:opacity-50"
              >
                Save PIN
              </button>
            </div>
          </div>

          {/* Security Information */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 p-4 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Info className="h-4 w-4 text-[#0088FF]" />
              <span>Security Information</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Your App Passcode is salted and hashed on the server using scrypt and is never stored
              in plain text. Biometric unlock uses hardware WebAuthn public-key signatures without
              uploading fingerprint or face data. Remote logout immediately revokes tokens and closes
              live sessions.
            </p>
          </div>

          {/* Sign Out & Delete Account (Preserved) */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={async () => {
                await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
                onLoggedOut();
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-sm font-semibold text-slate-800 dark:text-slate-100"
            >
              <LogOut className="h-4 w-4" />
              <span>{t('logout')}</span>
            </button>

            {confirmDelete ? (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={savingRecoveryPin}
                  onClick={() => void onDeleteAccount()}
                  className="min-h-[44px] rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 px-3 text-xs font-medium"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-sm font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
              >
                <Trash2 className="h-4 w-4" />
                <span>{t('deleteAccount')}</span>
              </button>
            )}
          </div>
        </>
      )}

      {/* Passcode Setup / Change / Disable Modal */}
      {passcodeModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <form
            onSubmit={handleSubmitPasscodeModal}
            className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {passcodeModal === 'setup'
                  ? 'Enable App Passcode Lock'
                  : passcodeModal === 'change'
                    ? 'Change App Passcode'
                    : 'Disable App Passcode Lock'}
              </h3>
              <button
                type="button"
                onClick={() => setPasscodeModal(null)}
                className="flex h-8 w-8 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {passcodeModal !== 'disable' && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPasscodeLength(4);
                    setNewPasscodeInput('');
                    setConfirmPasscodeInput('');
                  }}
                  className={`flex-1 min-h-[38px] rounded-xl border text-xs font-semibold ${
                    passcodeLength === 4
                      ? 'border-[#0088FF] bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  4-Digit Passcode
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPasscodeLength(6);
                    setNewPasscodeInput('');
                    setConfirmPasscodeInput('');
                  }}
                  className={`flex-1 min-h-[38px] rounded-xl border text-xs font-semibold ${
                    passcodeLength === 6
                      ? 'border-[#0088FF] bg-sky-50 dark:bg-sky-950/60 text-[#0088FF]'
                      : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  6-Digit Passcode
                </button>
              </div>
            )}

            {(passcodeModal === 'change' || passcodeModal === 'disable') && (
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Current Passcode
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  autoFocus
                  maxLength={6}
                  value={currentPasscodeInput}
                  onChange={(e) =>
                    setCurrentPasscodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                  }
                  placeholder="Enter current passcode"
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
                />
              </div>
            )}

            {passcodeModal !== 'disable' && (
              <>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    {passcodeModal === 'change' ? 'New Passcode' : 'Enter Passcode'}
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    autoFocus={passcodeModal === 'setup'}
                    maxLength={passcodeLength}
                    value={newPasscodeInput}
                    onChange={(e) =>
                      setNewPasscodeInput(
                        e.target.value.replace(/\D/g, '').slice(0, passcodeLength)
                      )
                    }
                    placeholder={`${passcodeLength} digits`}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                    Confirm Passcode
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={passcodeLength}
                    value={confirmPasscodeInput}
                    onChange={(e) =>
                      setConfirmPasscodeInput(
                        e.target.value.replace(/\D/g, '').slice(0, passcodeLength)
                      )
                    }
                    placeholder={`Re-enter ${passcodeLength} digits`}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 font-mono text-sm tracking-widest text-slate-900 dark:text-white focus:border-[#0088FF] focus:outline-none"
                  />
                </div>
              </>
            )}

            {passcodeModalError && (
              <p className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                {passcodeModalError}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPasscodeModal(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className={`min-h-[40px] rounded-xl px-4 text-xs font-semibold text-white disabled:opacity-50 ${
                  passcodeModal === 'disable'
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-[#0088FF] hover:bg-[#0075DB]'
                }`}
              >
                {busyAction
                  ? 'Saving...'
                  : passcodeModal === 'setup'
                    ? 'Save Passcode'
                    : passcodeModal === 'change'
                      ? 'Update Passcode'
                      : 'Disable Lock'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Single Device Remote Logout Confirmation Modal */}
      {confirmLogoutTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Log out this device?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                <strong>{confirmLogoutTarget.deviceName}</strong> ({confirmLogoutTarget.osName}) will
                immediately lose access to Easy Call and must verify again to sign back in.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setConfirmLogoutTarget(null)}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleConfirmLogoutSingle()}
                className="min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyAction ? 'Logging out...' : 'Log Out Device'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Log Out All Other Devices Confirmation Modal */}
      {confirmLogoutOthers && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Log out all other devices?
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                All other active sessions ({otherDevices.length}) will be disconnected immediately. Your
                current device will remain logged in.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={() => setConfirmLogoutOthers(false)}
                className="min-h-[40px] rounded-xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={() => void handleConfirmLogoutOthers()}
                className="min-h-[40px] rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busyAction ? 'Logging out...' : 'Log Out All Others'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
