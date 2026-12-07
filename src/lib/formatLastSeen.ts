import type { PublicUser } from '../types/app';
import { normalizeSupportedLanguage } from '../i18n/translations';

export function formatLastSeen(
  peer: Pick<PublicUser, 'online' | 'lastSeenAt' | 'showOnlineStatus' | 'countryIso'>,
  language: string
): string {
  const lang = normalizeSupportedLanguage(language);
  const labels = {
    en: {
      online: 'Online',
      offline: 'Offline',
      justNow: 'Last seen just now',
      todayAt: (t: string) => `Last seen today at ${t}`,
      yesterdayAt: (t: string) => `Last seen yesterday at ${t}`,
      dateAt: (d: string, t: string) => `Last seen ${d} at ${t}`,
    },
    bn: {
      online: 'অনলাইন',
      offline: 'অফলাইন',
      justNow: 'এইমাত্র সক্রিয় ছিলেন',
      todayAt: (t: string) => `সর্বশেষ দেখা আজ ${t}`,
      yesterdayAt: (t: string) => `সর্বশেষ দেখা গতকাল ${t}`,
      dateAt: (d: string, t: string) => `সর্বশেষ দেখা ${d} ${t}`,
    },
    ar: {
      online: 'متصل',
      offline: 'غير متصل',
      justNow: 'آخر ظهور قبل قليل',
      todayAt: (t: string) => `آخر ظهور اليوم ${t}`,
      yesterdayAt: (t: string) => `آخر ظهور أمس ${t}`,
      dateAt: (d: string, t: string) => `آخر ظهور ${d} ${t}`,
    },
  }[lang];

  if (peer.showOnlineStatus === false) {
    return peer.countryIso || '';
  }
  if (peer.online) {
    return labels.online;
  }
  const ts = peer.lastSeenAt;
  if (!ts || ts <= 0) {
    return labels.offline;
  }

  try {
    const d = new Date(ts);
    const now = new Date();
    const diffMs = now.getTime() - ts;
    if (diffMs >= 0 && diffMs < 60_000) {
      return labels.justNow;
    }
    const locale = lang === 'bn' ? 'bn-BD' : lang === 'ar' ? 'ar' : undefined;
    const timeStr = d
      .toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' })
      .toLowerCase();

    if (d.toDateString() === now.toDateString()) {
      return labels.todayAt(timeStr);
    }

    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    if (d.toDateString() === yesterday.toDateString()) {
      return labels.yesterdayAt(timeStr);
    }

    const dateStr = d.toLocaleDateString(locale, { month: 'short', day: 'numeric' });
    return labels.dateAt(dateStr, timeStr);
  } catch {
    return labels.offline;
  }
}
