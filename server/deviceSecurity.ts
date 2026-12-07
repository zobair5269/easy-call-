import crypto from 'node:crypto';
import type { Request } from 'express';
import { hashWithServerSecret } from './security.ts';

export interface ParsedDeviceMetadata {
  userAgent: string;
  deviceName: string;
  deviceModel: string;
  osName: string;
  clientType: 'android_app' | 'mobile_web' | 'web';
  locationLabel: string;
  countryIso: string;
}

const COUNTRY_NAME_MAP: Record<string, string> = {
  BD: 'Bangladesh',
  OM: 'Oman',
  AE: 'United Arab Emirates',
  QA: 'Qatar',
  SA: 'Saudi Arabia',
  IN: 'India',
  PK: 'Pakistan',
  GB: 'United Kingdom',
  US: 'United States',
  CA: 'Canada',
  DE: 'Germany',
  FR: 'France',
  JP: 'Japan',
  CN: 'China',
  ES: 'Spain',
  BR: 'Brazil',
  RU: 'Russia',
  ID: 'Indonesia',
  TR: 'Turkey',
  MY: 'Malaysia',
  SG: 'Singapore',
  AU: 'Australia',
};

function cleanHeaderText(raw: unknown, maxLen = 80): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/^"+|"+$/g, '')
    .replace(/[\x00-\x1f\x7f]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function parseOsFromUa(ua: string, hintPlatform = ''): string {
  const lower = ua.toLowerCase();
  const androidMatch = ua.match(/Android\s+([\d.]+)/i);
  if (androidMatch) return `Android ${androidMatch[1]}`;
  if (lower.includes('android')) return 'Android';

  const iosMatch = ua.match(/(?:iPhone|CPU iPhone|iPad)[^;]*OS\s+([\d_]+)/i);
  if (iosMatch) return `iOS ${iosMatch[1].replace(/_/g, '.')}`;
  if (lower.includes('iphone') || lower.includes('ipad')) return 'iOS';

  if (lower.includes('windows nt 10.0')) return 'Windows 10/11';
  if (lower.includes('windows nt 6.3')) return 'Windows 8.1';
  if (lower.includes('windows')) return 'Windows';

  const macMatch = ua.match(/Mac OS X\s+([\d_.]+)/i);
  if (macMatch) return `macOS ${macMatch[1].replace(/_/g, '.')}`;
  if (lower.includes('mac os x') || lower.includes('macintosh')) return 'macOS';

  if (lower.includes('cros')) return 'ChromeOS';
  if (lower.includes('linux')) return 'Linux';

  if (hintPlatform) return hintPlatform;
  return 'Unknown OS';
}

function parseBrowserOrClientName(ua: string, isNativeApp: boolean): string {
  if (isNativeApp) return 'Easy Call Android App';
  if (!ua) return 'Easy Call Client';
  if (/EdgA?\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/EdgA?\/(\d+)/i);
    return m ? `Microsoft Edge ${m[1]}` : 'Microsoft Edge';
  }
  if (/OPR\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/OPR\/(\d+)/i);
    return m ? `Opera ${m[1]}` : 'Opera';
  }
  if (/SamsungBrowser\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/SamsungBrowser\/(\d+)/i);
    return m ? `Samsung Internet ${m[1]}` : 'Samsung Internet';
  }
  if (/Firefox\/([\d.]+)/i.test(ua) || /FxiOS\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/(?:Firefox|FxiOS)\/(\d+)/i);
    return m ? `Firefox ${m[1]}` : 'Firefox';
  }
  if (/CriOS\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/CriOS\/(\d+)/i);
    return m ? `Chrome iOS ${m[1]}` : 'Chrome iOS';
  }
  if (/Chrome\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/Chrome\/(\d+)/i);
    return m ? `Chrome ${m[1]}` : 'Chrome';
  }
  if (/Safari\/([\d.]+)/i.test(ua) && /Version\/([\d.]+)/i.test(ua)) {
    const m = ua.match(/Version\/(\d+)/i);
    return m ? `Safari ${m[1]}` : 'Safari';
  }
  if (/node/i.test(ua)) return 'API Client';
  return 'Web Browser';
}

function parseGenuineDeviceModel(ua: string, hintModel = ''): string {
  if (hintModel) return hintModel;
  const lower = ua.toLowerCase();
  if (lower.includes('iphone')) return 'iPhone';
  if (lower.includes('ipad')) return 'iPad';
  // Extract Android model cleanly when present in UA (e.g. "Android 14; Pixel 8 Build/...")
  const androidModel = ua.match(/Android[^;]*;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
  if (androidModel && androidModel[1]) {
    const candidate = androidModel[1].trim();
    if (
      candidate &&
      candidate.toLowerCase() !== 'k' &&
      candidate.toLowerCase() !== 'wv' &&
      candidate.toLowerCase() !== 'mobile'
    ) {
      return candidate.slice(0, 60);
    }
  }
  if (lower.includes('macintosh')) return 'Mac';
  if (lower.includes('windows')) return 'Windows PC';
  return '';
}

export function extractDeviceMetadata(
  req: Request,
  bodyDeviceHint?: {
    clientType?: unknown;
    deviceName?: unknown;
    deviceModel?: unknown;
    osName?: unknown;
  }
): ParsedDeviceMetadata {
  const ua = String(req.headers['user-agent'] || '').slice(0, 240);
  const origin = String(req.headers.origin || '');
  const chPlatform = cleanHeaderText(req.headers['sec-ch-ua-platform'], 40);
  const chModel = cleanHeaderText(req.headers['sec-ch-ua-model'], 60);
  const clientHintHeader = cleanHeaderText(req.headers['x-easycall-device-type'], 24).toLowerCase();

  const bodyClientType =
    typeof bodyDeviceHint?.clientType === 'string' ? bodyDeviceHint.clientType.trim() : '';
  const isNativeApp =
    origin === 'https://easycall.app' ||
    ua.includes('; wv)') ||
    clientHintHeader === 'android_app' ||
    bodyClientType === 'android_app';

  const bodyModel = cleanHeaderText(bodyDeviceHint?.deviceModel, 60);
  const bodyOs = cleanHeaderText(bodyDeviceHint?.osName, 50);
  const bodyDeviceName = cleanHeaderText(bodyDeviceHint?.deviceName, 80);

  const osName = bodyOs || parseOsFromUa(ua, chPlatform);
  const deviceModel = parseGenuineDeviceModel(ua, chModel || bodyModel);
  const isMobile =
    isNativeApp ||
    /Mobile|Android|iPhone|iPad|iPod/i.test(ua) ||
    cleanHeaderText(req.headers['sec-ch-ua-mobile']) === '?1';

  const clientType: ParsedDeviceMetadata['clientType'] = isNativeApp
    ? 'android_app'
    : isMobile
      ? 'mobile_web'
      : 'web';

  const browserOrApp = parseBrowserOrClientName(ua, isNativeApp);
  const deviceName =
    bodyDeviceName ||
    (deviceModel && !browserOrApp.includes(deviceModel)
      ? `${deviceModel} (${browserOrApp})`
      : `${browserOrApp} on ${osName}`);

  // Extract approximate location ONLY when genuinely supplied by trusted network/proxy geo headers
  const countryIso = cleanHeaderText(
    req.headers['cf-ipcountry'] ||
      req.headers['x-appengine-country'] ||
      req.headers['x-country-code'],
    4
  ).toUpperCase();
  const rawCity = cleanHeaderText(
    req.headers['cf-ipcity'] || req.headers['x-appengine-city'],
    48
  );
  const countryName =
    countryIso && countryIso !== 'XX' && countryIso !== 'ZZ'
      ? COUNTRY_NAME_MAP[countryIso] || countryIso
      : '';

  let locationLabel = '';
  if (rawCity && countryName) {
    locationLabel = `${rawCity}, ${countryName}`;
  } else if (countryName) {
    locationLabel = countryName;
  }

  return {
    userAgent: ua.slice(0, 200),
    deviceName: deviceName.slice(0, 90),
    deviceModel: deviceModel.slice(0, 60),
    osName: osName.slice(0, 50),
    clientType,
    locationLabel: locationLabel.slice(0, 90),
    countryIso: countryName ? countryIso : '',
  };
}

export function computeDeviceFingerprint(userId: string, meta: ParsedDeviceMetadata): string {
  const basis = [
    userId,
    meta.clientType,
    meta.osName.toLowerCase(),
    meta.deviceModel.toLowerCase(),
    meta.deviceName.toLowerCase(),
  ].join('|');
  return hashWithServerSecret(`fp:${basis}`);
}

export function verifyWebAuthnAssertionSignature(params: {
  publicKeySpkiBase64: string;
  alg: number;
  expectedChallenge: string;
  allowedOrigins: string[];
  clientDataJSONB64Url: string;
  authenticatorDataB64Url: string;
  signatureB64Url: string;
}): { ok: true; nextSignCount: number } | { ok: false; error: string } {
  try {
    const clientDataBuf = Buffer.from(params.clientDataJSONB64Url, 'base64url');
    const clientData = JSON.parse(clientDataBuf.toString('utf8')) as {
      type?: unknown;
      challenge?: unknown;
      origin?: unknown;
    };

    if (clientData.type !== 'webauthn.get') {
      return { ok: false, error: 'Invalid biometric assertion type.' };
    }
    if (clientData.challenge !== params.expectedChallenge) {
      return { ok: false, error: 'Biometric challenge mismatch or expired.' };
    }
    if (
      typeof clientData.origin !== 'string' ||
      (params.allowedOrigins.length > 0 && !params.allowedOrigins.includes(clientData.origin))
    ) {
      return { ok: false, error: 'Biometric origin mismatch.' };
    }

    const authData = Buffer.from(params.authenticatorDataB64Url, 'base64url');
    if (authData.length < 37) {
      return { ok: false, error: 'Invalid authenticator data.' };
    }

    const flags = authData[32];
    const userPresent = Boolean(flags & 0x01);
    const userVerified = Boolean(flags & 0x04);
    if (!userPresent || !userVerified) {
      return { ok: false, error: 'Biometric user verification was not completed.' };
    }

    const signCount = authData.readUInt32BE(33);
    const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
    const signedBytes = Buffer.concat([authData, clientDataHash]);
    const signature = Buffer.from(params.signatureB64Url, 'base64url');
    const spkiDer = Buffer.from(params.publicKeySpkiBase64, 'base64');
    const keyObj = crypto.createPublicKey({ key: spkiDer, format: 'der', type: 'spki' });

    if (params.alg !== -7 && params.alg !== -257) {
      return { ok: false, error: 'Unsupported biometric key algorithm.' };
    }

    const verifier = crypto.createVerify('SHA256');
    verifier.update(signedBytes);
    const valid = verifier.verify(keyObj, signature);
    if (!valid) {
      return { ok: false, error: 'Biometric signature verification failed.' };
    }

    return { ok: true, nextSignCount: signCount };
  } catch {
    return { ok: false, error: 'Unable to validate biometric credential.' };
  }
}

export function verifyWebAuthnRegistrationClientData(params: {
  expectedChallenge: string;
  allowedOrigins: string[];
  clientDataJSONB64Url: string;
  authenticatorDataB64Url?: string;
}): { ok: true } | { ok: false; error: string } {
  try {
    const clientDataBuf = Buffer.from(params.clientDataJSONB64Url, 'base64url');
    const clientData = JSON.parse(clientDataBuf.toString('utf8')) as {
      type?: unknown;
      challenge?: unknown;
      origin?: unknown;
    };
    if (clientData.type !== 'webauthn.create') {
      return { ok: false, error: 'Invalid biometric registration ceremony.' };
    }
    if (clientData.challenge !== params.expectedChallenge) {
      return { ok: false, error: 'Biometric registration challenge mismatch.' };
    }
    if (
      typeof clientData.origin !== 'string' ||
      (params.allowedOrigins.length > 0 && !params.allowedOrigins.includes(clientData.origin))
    ) {
      return { ok: false, error: 'Biometric registration origin mismatch.' };
    }
    if (params.authenticatorDataB64Url) {
      const authData = Buffer.from(params.authenticatorDataB64Url, 'base64url');
      if (authData.length >= 33) {
        const flags = authData[32];
        if (!(flags & 0x01) || !(flags & 0x04)) {
          return { ok: false, error: 'Biometric verification is required during enrollment.' };
        }
      }
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Invalid biometric registration payload.' };
  }
}
