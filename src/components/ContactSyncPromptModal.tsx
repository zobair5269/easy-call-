import React, { useState } from 'react';
import { CheckCircle2, Lock, Phone, Upload, Users, X } from 'lucide-react';
import { translate, type TranslationKeys } from '../i18n/translations';
import { apiFetch } from '../lib/api';
import { getNativeDeviceContactsWithNames, hasNativeAndroidBridge } from '../lib/nativeBridge';
import type { PublicUser } from '../types/app';

interface ContactSyncPromptModalProps {
  open: boolean;
  language: string;
  onClose: (declined?: boolean) => void;
  onSynced: (matchedCount: number) => void;
}

export const ContactSyncPromptModal: React.FC<ContactSyncPromptModalProps> = ({
  open,
  language,
  onClose,
  onSynced,
}) => {
  const t = (key: TranslationKeys) => translate(language, key);
  const [syncing, setSyncing] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [matchedCount, setMatchedCount] = useState<number | null>(null);

  if (!open) return null;

  const submitContacts = async (entries: Array<{ number: string; name?: string }>) => {
    setSyncing(true);
    setStatusMessage(null);
    setPermissionDenied(false);
    try {
      const res = await apiFetch<{ matches: PublicUser[]; disabledByPreference?: boolean }>(
        '/api/contacts/match',
        {
          method: 'POST',
          body: JSON.stringify({ contacts: entries }),
        }
      );
      if (res.disabledByPreference) {
        setStatusMessage('Contact discovery is disabled in Settings > Security & Privacy.');
        return;
      }
      const count = Array.isArray(res.matches) ? res.matches.length : 0;
      setMatchedCount(count);
      setStatusMessage(
        count > 0
          ? `${count} contact(s) found on Easy Call and added to your Contacts list.`
          : 'Your contacts were checked securely. Anyone from your phonebook who joins later will appear automatically.'
      );
      onSynced(count);
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Unable to sync contacts right now.');
    } finally {
      setSyncing(false);
    }
  };

  const handleAllowClick = async () => {
    setStatusMessage(null);
    setPermissionDenied(false);

    if (hasNativeAndroidBridge()) {
      const nativeContacts = getNativeDeviceContactsWithNames();
      if (nativeContacts.length > 0) {
        await submitContacts(nativeContacts);
        return;
      }
      setPermissionDenied(true);
      setStatusMessage(
        'Phone contact access is currently disabled or empty. Enable Contacts permission in your phone Settings or import a .vcf contact file.'
      );
      return;
    }

    const nav = navigator as unknown as {
      contacts?: {
        select: (
          props: string[],
          opts?: { multiple: boolean }
        ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
      };
    };

    if (!nav.contacts || typeof nav.contacts.select !== 'function') {
      setStatusMessage(
        'Browser contact picker is unavailable here. You can import a .vcf contact file or continue without syncing.'
      );
      return;
    }

    try {
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
      const entries: Array<{ number: string; name?: string }> = [];
      for (const p of picked) {
        const contactName = Array.isArray(p.name) && p.name[0] ? String(p.name[0]).trim() : '';
        for (const tel of p.tel || []) {
          if (tel) entries.push({ number: tel, name: contactName });
        }
      }
      if (entries.length > 0) {
        await submitContacts(entries);
      } else {
        setStatusMessage('No phone numbers were selected.');
      }
    } catch {
      setPermissionDenied(true);
      setStatusMessage('Contact access permission was denied. You can enable it anytime in Contacts.');
    }
  };

  const handleVcfImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      const entries: Array<{ number: string; name?: string }> = [];
      let currentName = '';
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        const upper = line.toUpperCase();
        if (upper.startsWith('BEGIN:VCARD') || upper.startsWith('END:VCARD')) {
          currentName = '';
        } else if (upper.startsWith('FN:') || upper.startsWith('FN;')) {
          const val = line.split(':').slice(1).join(':').trim();
          if (val) currentName = val;
        } else if (upper.startsWith('TEL')) {
          const val = line.split(':').slice(1).join(':').trim();
          if (val) entries.push({ number: val, name: currentName });
        }
      }
      if (entries.length > 0) {
        void submitContacts(entries);
      } else {
        setStatusMessage('No phone numbers found in that .vcf file.');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="easycall-contact-sync-title"
      className="fixed inset-0 z-[44] flex items-end sm:items-center justify-center bg-slate-950/55 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden pb-safe">
        <div className="relative bg-gradient-to-br from-[#1D8BF1]/12 via-sky-50 to-white dark:from-[#1D8BF1]/20 dark:via-slate-900 dark:to-slate-900 px-5 pt-5 pb-4 border-b border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onClose(true)}
            aria-label={t('close')}
            className="absolute top-3.5 end-3.5 flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-black/5 dark:text-slate-400 dark:hover:bg-white/10"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="flex items-start gap-3.5 pe-8">
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${
                matchedCount !== null ? 'bg-emerald-500 text-white' : 'bg-[#1D8BF1] text-white'
              }`}
            >
              {matchedCount !== null ? (
                <CheckCircle2 className="h-6 w-6" />
              ) : (
                <Users className="h-5 w-5" />
              )}
            </div>
            <div>
              <h2
                id="easycall-contact-sync-title"
                className="text-lg font-bold text-slate-900 dark:text-white leading-snug"
              >
                {t('contactsPermissionTitle')}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                Find friends from your phone contacts who already use Easy Call and start calling or messaging right away.
              </p>
            </div>
          </div>
        </div>

        <div className="p-4 space-y-3">
          <div className="flex items-start gap-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 px-3.5 py-3 text-xs text-slate-600 dark:text-slate-300">
            <Lock className="h-4 w-4 text-[#1D8BF1] shrink-0 mt-0.5" />
            <span>
              Your contact list stays private, is matched securely against registered Easy Call numbers, and is never shared with other users.
            </span>
          </div>

          {statusMessage && (
            <div
              className={`rounded-2xl px-3.5 py-3 text-xs font-medium ${
                permissionDenied
                  ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-900'
                  : 'bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-200 border border-sky-200 dark:border-sky-900'
              }`}
            >
              {statusMessage}
            </div>
          )}

          {matchedCount !== null ? (
            <button
              type="button"
              onClick={() => onClose(false)}
              className="flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700"
            >
              Done
            </button>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                disabled={syncing}
                onClick={handleAllowClick}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-[#1D8BF1] px-5 text-sm font-semibold text-white hover:bg-sky-600 disabled:opacity-60"
              >
                <Phone className="h-4 w-4" />
                <span>{syncing ? 'Syncing Contacts...' : t('allowContactsSync')}</span>
              </button>

              <label className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-slate-300 dark:border-slate-700 px-4 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800">
                <Upload className="h-4 w-4" />
                <span>{t('uploadVcf')}</span>
                <input type="file" accept=".vcf,text/vcard" onChange={handleVcfImport} className="hidden" />
              </label>

              <button
                type="button"
                onClick={() => onClose(true)}
                className="flex min-h-[40px] w-full items-center justify-center rounded-xl px-4 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Not now
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
