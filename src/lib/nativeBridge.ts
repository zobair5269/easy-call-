interface EasyCallNativeApi {
  setSessionAuth?: (serverUrl: string, token: string, userId: string) => void;
  getSessionAuth?: () => string;
  clearSessionAuth?: () => void;
  saveHistorySnapshot?: (phoneKey: string, json: string) => void;
  getHistorySnapshot?: (phoneKey: string) => string;
  clearHistorySnapshot?: (phoneKey: string) => void;
  saveSelfProfile?: (json: string) => void;
  getSelfProfile?: () => string;
  clearSelfProfile?: () => void;
  stopRinging?: () => void;
  setCallAudioMode?: (inCall: boolean, speakerOn: boolean) => void;
  setSpeakerphone?: (speakerOn: boolean) => void;
  setRingtone?: (ringtoneId: string) => void;
  consumePendingAcceptCallId?: () => string;
  setNotificationPrefsJson?: (json: string) => void;
  consumePendingNotificationTarget?: () => string;
  getCallDisplayStatusJson?: () => string;
  openCallDisplayPermissions?: () => void;
  openCallDisplayPermission?: (kind: string) => void;
  requestIncomingCallPermissions?: () => void;
  getFcmToken?: () => string;
  getDeviceContactsJson?: () => string;
  getDeviceContactsWithNamesJson?: () => string;
}

declare global {
  interface Window {
    EasyCallNative?: EasyCallNativeApi;
  }
}

export function hasNativeAndroidBridge(): boolean {
  return typeof window !== 'undefined' && Boolean(window.EasyCallNative);
}

export function syncNativeSessionAuth(serverUrl: string, token: string, userId: string): void {
  try {
    window.EasyCallNative?.setSessionAuth?.(serverUrl, token, userId);
  } catch {
    // Ignore when running outside APK
  }
}

export function getNativeSessionAuth(): string {
  try {
    return window.EasyCallNative?.getSessionAuth?.()?.trim() || '';
  } catch {
    return '';
  }
}

export function clearNativeSessionAuth(): void {
  try {
    window.EasyCallNative?.clearSessionAuth?.();
  } catch {
    // Ignore when running outside APK
  }
}

export function saveNativeHistorySnapshot(phoneKey: string, json: string): void {
  try {
    window.EasyCallNative?.saveHistorySnapshot?.(phoneKey, json);
  } catch {
    // Ignore when running outside APK
  }
}

export function getNativeHistorySnapshot(phoneKey: string): string {
  try {
    return window.EasyCallNative?.getHistorySnapshot?.(phoneKey) || '';
  } catch {
    return '';
  }
}

export function clearNativeHistorySnapshot(phoneKey: string): void {
  try {
    window.EasyCallNative?.clearHistorySnapshot?.(phoneKey);
  } catch {
    // Ignore when running outside APK
  }
}

export function saveNativeSelfProfile(json: string): void {
  try {
    window.EasyCallNative?.saveSelfProfile?.(json);
  } catch {
    // Ignore when running outside APK
  }
}

export function getNativeSelfProfile(): string {
  try {
    return window.EasyCallNative?.getSelfProfile?.() || '';
  } catch {
    return '';
  }
}

export function clearNativeSelfProfile(): void {
  try {
    window.EasyCallNative?.clearSelfProfile?.();
  } catch {
    // Ignore when running outside APK
  }
}

export function stopNativeRinging(): void {
  try {
    window.EasyCallNative?.stopRinging?.();
  } catch {
    // Ignore when running outside APK
  }
}

export function setNativeCallAudioMode(inCall: boolean, speakerOn: boolean): void {
  try {
    window.EasyCallNative?.setCallAudioMode?.(inCall, speakerOn);
  } catch {
    // Ignore when running outside APK
  }
}

export function setNativeSpeakerphone(speakerOn: boolean): void {
  try {
    window.EasyCallNative?.setSpeakerphone?.(speakerOn);
  } catch {
    // Ignore when running outside APK
  }
}

export function setNativeRingtone(ringtoneId: string): void {
  try {
    window.EasyCallNative?.setRingtone?.(ringtoneId);
  } catch {
    // Ignore when running outside APK
  }
}

export function consumeNativePendingAcceptCallId(): string {
  try {
    return window.EasyCallNative?.consumePendingAcceptCallId?.() || '';
  } catch {
    return '';
  }
}

export interface PendingNativeNotificationTarget {
  targetType: string;
  targetId?: string;
  notificationId?: string;
}

export function syncNativeNotificationPrefs(prefs: Record<string, unknown>): void {
  try {
    window.EasyCallNative?.setNotificationPrefsJson?.(JSON.stringify(prefs));
  } catch {
    // Ignore when running outside APK
  }
}

export function consumeNativePendingNotificationTarget(): PendingNativeNotificationTarget | null {
  try {
    const raw = window.EasyCallNative?.consumePendingNotificationTarget?.();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PendingNativeNotificationTarget>;
    if (parsed && typeof parsed.targetType === 'string' && parsed.targetType) {
      return {
        targetType: parsed.targetType,
        targetId: typeof parsed.targetId === 'string' ? parsed.targetId : undefined,
        notificationId:
          typeof parsed.notificationId === 'string' ? parsed.notificationId : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export interface NativeCallDisplayStatus {
  supported: boolean;
  nativeVersion?: number;
  manufacturer?: string;
  canDrawOverlays: boolean;
  canUseFullScreenIntent: boolean;
  ignoringBatteryOptimizations: boolean;
  notificationsEnabled: boolean;
}

export type CallDisplayPermissionKind =
  | 'overlay'
  | 'fullscreen'
  | 'notifications'
  | 'battery'
  | 'autostart';

export function isOutdatedNativeApk(): boolean {
  return hasNativeAndroidBridge() && typeof window.EasyCallNative?.getCallDisplayStatusJson !== 'function';
}

export function getNativeCallDisplayStatus(): NativeCallDisplayStatus {
  try {
    const raw = window.EasyCallNative?.getCallDisplayStatusJson?.();
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<NativeCallDisplayStatus>;
      return {
        supported: true,
        nativeVersion: typeof parsed.nativeVersion === 'number' ? parsed.nativeVersion : 1,
        manufacturer: typeof parsed.manufacturer === 'string' ? parsed.manufacturer : '',
        canDrawOverlays: Boolean(parsed.canDrawOverlays),
        canUseFullScreenIntent: parsed.canUseFullScreenIntent !== false,
        ignoringBatteryOptimizations: Boolean(parsed.ignoringBatteryOptimizations),
        notificationsEnabled: parsed.notificationsEnabled !== false,
      };
    }
  } catch {
    // Older APK or browser context
  }
  return {
    supported: false,
    canDrawOverlays: true,
    canUseFullScreenIntent: true,
    ignoringBatteryOptimizations: true,
    notificationsEnabled: true,
  };
}

export function hasMissingRequiredCallPermissions(status: NativeCallDisplayStatus): boolean {
  return (
    status.supported &&
    (!status.notificationsEnabled || !status.canUseFullScreenIntent || !status.canDrawOverlays)
  );
}

export function hasMissingCallDisplayPermissions(status: NativeCallDisplayStatus): boolean {
  return hasMissingRequiredCallPermissions(status);
}

export function openNativeCallDisplayPermissions(): void {
  try {
    window.EasyCallNative?.openCallDisplayPermissions?.();
  } catch {
    // Ignore when running outside APK
  }
}

export function openNativeCallDisplayPermission(kind: CallDisplayPermissionKind): void {
  try {
    if (window.EasyCallNative?.openCallDisplayPermission) {
      window.EasyCallNative.openCallDisplayPermission(kind);
      return;
    }
    window.EasyCallNative?.openCallDisplayPermissions?.();
  } catch {
    // Ignore when running outside APK
  }
}

export function requestNativeIncomingCallPermissions(status: NativeCallDisplayStatus): void {
  try {
    if (!status.notificationsEnabled) {
      if (window.EasyCallNative?.requestIncomingCallPermissions) {
        window.EasyCallNative.requestIncomingCallPermissions();
        return;
      }
      openNativeCallDisplayPermission('notifications');
      return;
    }
    if (!status.canUseFullScreenIntent) {
      openNativeCallDisplayPermission('fullscreen');
      return;
    }
    if (!status.canDrawOverlays) {
      openNativeCallDisplayPermission('overlay');
      return;
    }
    if (!status.ignoringBatteryOptimizations) {
      openNativeCallDisplayPermission('battery');
      return;
    }
    if (window.EasyCallNative?.requestIncomingCallPermissions) {
      window.EasyCallNative.requestIncomingCallPermissions();
      return;
    }
    openNativeCallDisplayPermissions();
  } catch {
    // Ignore when running outside APK
  }
}

export function getNativeFcmToken(): string {
  try {
    return window.EasyCallNative?.getFcmToken?.()?.trim() || '';
  } catch {
    return '';
  }
}

export function getNativeDeviceContacts(): string[] {
  try {
    const raw = window.EasyCallNative?.getDeviceContactsJson?.();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export interface NativeDeviceContactEntry {
  number: string;
  name: string;
}

export function getNativeDeviceContactsWithNames(): NativeDeviceContactEntry[] {
  try {
    const raw = window.EasyCallNative?.getDeviceContactsWithNamesJson?.();
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const out: NativeDeviceContactEntry[] = [];
        for (const item of parsed) {
          if (item && typeof item.number === 'string' && item.number.trim()) {
            out.push({
              number: item.number.trim(),
              name: typeof item.name === 'string' ? item.name.trim() : '',
            });
          }
        }
        if (out.length > 0) return out;
      }
    }
  } catch {
    // Fallback to numbers-only bridge
  }
  return getNativeDeviceContacts().map((num) => ({ number: num, name: '' }));
}
