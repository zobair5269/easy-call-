import { apiFetch, getClientDeviceHints } from './api';
import type { SecurityOverview, SelfUser } from '../types/app';

export interface BiometricSupportStatus {
  available: boolean;
  mode: 'webauthn' | 'none';
  reason?: string;
}

function base64UrlToUint8Array(b64Url: string): Uint8Array {
  const padded = b64Url.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64Url.length + 3) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bufferToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function bufferToBase64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export async function checkBiometricSupport(): Promise<BiometricSupportStatus> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    return {
      available: false,
      mode: 'none',
      reason: 'Platform biometric authentication is not supported on this browser or device.',
    };
  }
  if (!window.isSecureContext) {
    return {
      available: false,
      mode: 'none',
      reason: 'Biometric authentication requires a secure HTTPS context.',
    };
  }
  try {
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      const ok =
        await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      if (!ok) {
        return {
          available: false,
          mode: 'none',
          reason:
            'No fingerprint, Face ID, or device screen-lock biometric authenticator is enrolled on this device.',
        };
      }
    }
    return { available: true, mode: 'webauthn' };
  } catch {
    return {
      available: false,
      mode: 'none',
      reason: 'Unable to query device biometric authenticator availability.',
    };
  }
}

export async function enrollBiometricPasskey(user: SelfUser): Promise<SecurityOverview> {
  const support = await checkBiometricSupport();
  if (!support.available) {
    throw new Error(support.reason || 'Biometric authentication is unavailable on this device.');
  }

  const ch = await apiFetch<{
    challengeId: string;
    challenge: string;
    rpId: string;
    userHandleB64Url: string;
    allowCredentialIds: string[];
  }>('/api/security/biometric/challenge', {
    method: 'POST',
    body: JSON.stringify({ purpose: 'register' }),
  });

  const challengeBytes = base64UrlToUint8Array(ch.challenge);
  const userIdBytes = base64UrlToUint8Array(ch.userHandleB64Url);

  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: challengeBytes.buffer as ArrayBuffer,
      rp: {
        name: 'EASY CALL',
        id: ch.rpId,
      },
      user: {
        id: userIdBytes.buffer as ArrayBuffer,
        name: user.phoneE164,
        displayName: user.displayName || user.phoneE164,
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred',
      },
      timeout: 60_000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Biometric setup was cancelled.');
  }

  const attestation = credential.response as AuthenticatorAttestationResponse & {
    getPublicKey?: () => ArrayBuffer | null;
    getPublicKeyAlgorithm?: () => number;
    getAuthenticatorData?: () => ArrayBuffer;
  };

  const spkiBuf = typeof attestation.getPublicKey === 'function' ? attestation.getPublicKey() : null;
  if (!spkiBuf) {
    throw new Error(
      'This WebView/browser did not expose a WebAuthn SPKI public key. Passcode lock remains active.'
    );
  }

  const alg =
    typeof attestation.getPublicKeyAlgorithm === 'function'
      ? attestation.getPublicKeyAlgorithm()
      : -7;
  const authDataBuf =
    typeof attestation.getAuthenticatorData === 'function'
      ? attestation.getAuthenticatorData()
      : undefined;

  const regRes = await apiFetch<{ ok: boolean; overview: SecurityOverview }>(
    '/api/security/biometric/register',
    {
      method: 'POST',
      body: JSON.stringify({
        challengeId: ch.challengeId,
        credentialId: credential.id,
        publicKeySpki: bufferToBase64(spkiBuf),
        alg,
        clientDataJSON: bufferToBase64Url(attestation.clientDataJSON),
        authenticatorData: authDataBuf ? bufferToBase64Url(authDataBuf) : undefined,
        deviceHint: getClientDeviceHints(),
      }),
    }
  );

  return regRes.overview;
}

export async function verifyBiometricPasskey(): Promise<SecurityOverview> {
  const support = await checkBiometricSupport();
  if (!support.available) {
    throw new Error(support.reason || 'Biometric unlock is unavailable on this device.');
  }

  const ch = await apiFetch<{
    challengeId: string;
    challenge: string;
    rpId: string;
    allowCredentialIds: string[];
  }>('/api/security/biometric/challenge', {
    method: 'POST',
    body: JSON.stringify({ purpose: 'verify' }),
  });

  if (!Array.isArray(ch.allowCredentialIds) || ch.allowCredentialIds.length === 0) {
    throw new Error('No biometric credential registered for this account.');
  }

  const challengeBytes = base64UrlToUint8Array(ch.challenge);
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: challengeBytes.buffer as ArrayBuffer,
      rpId: ch.rpId,
      allowCredentials: ch.allowCredentialIds.map((id) => ({
        type: 'public-key' as const,
        id: base64UrlToUint8Array(id).buffer as ArrayBuffer,
        transports: ['internal' as AuthenticatorTransport],
      })),
      userVerification: 'required',
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error('Biometric verification cancelled.');
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  const verifyRes = await apiFetch<{ ok: boolean; verified: boolean; overview: SecurityOverview }>(
    '/api/security/biometric/verify',
    {
      method: 'POST',
      body: JSON.stringify({
        challengeId: ch.challengeId,
        credentialId: assertion.id,
        clientDataJSON: bufferToBase64Url(response.clientDataJSON),
        authenticatorData: bufferToBase64Url(response.authenticatorData),
        signature: bufferToBase64Url(response.signature),
      }),
    }
  );

  return verifyRes.overview;
}

export async function verifyBiometricForHiddenChats(): Promise<{
  unlockToken: string;
  expiresAt: number;
}> {
  const support = await checkBiometricSupport();
  if (!support.available) {
    throw new Error(support.reason || 'Biometric unlock is unavailable on this device.');
  }

  const ch = await apiFetch<{
    challengeId: string;
    challenge: string;
    rpId: string;
    allowCredentialIds: string[];
  }>('/api/security/biometric/challenge', {
    method: 'POST',
    body: JSON.stringify({ purpose: 'verify' }),
  });

  if (!Array.isArray(ch.allowCredentialIds) || ch.allowCredentialIds.length === 0) {
    throw new Error('No biometric credential registered for this account.');
  }

  const challengeBytes = base64UrlToUint8Array(ch.challenge);
  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: challengeBytes.buffer as ArrayBuffer,
      rpId: ch.rpId,
      allowCredentials: ch.allowCredentialIds.map((id) => ({
        type: 'public-key' as const,
        id: base64UrlToUint8Array(id).buffer as ArrayBuffer,
        transports: ['internal' as AuthenticatorTransport],
      })),
      userVerification: 'required',
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error('Biometric verification cancelled.');
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  return apiFetch<{ ok: boolean; unlockToken: string; expiresAt: number }>(
    '/api/privacy/hidden-chats/unlock',
    {
      method: 'POST',
      body: JSON.stringify({
        mode: 'biometric',
        challengeId: ch.challengeId,
        credentialId: assertion.id,
        clientDataJSON: bufferToBase64Url(response.clientDataJSON),
        authenticatorData: bufferToBase64Url(response.authenticatorData),
        signature: bufferToBase64Url(response.signature),
      }),
    }
  );
}

