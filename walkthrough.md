# Security Summary

**Reviewed Files**: 26
**Issues Resolved**: 6

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Android WebView Script Dispatch | `server/apkBuilder.ts` | 2258 | Incoming call launch intent interpolated `callId` into `evaluateJavascript` by stripping only single quotes, leaving backslash/control character escapes unquoted. | Medium | Fixed | Serialized `{ action, callId }` through `org.json.JSONObject` before passing it into `CustomEvent` inside `handleCallLaunchIntent`. |
| Android WebView Permission Allowlist | `server/apkBuilder.ts` | 2048 | `WebChromeClient.onPermissionRequest` granted camera and microphone requests to wildcard `.onrender.com` and `.run.app` subdomains in addition to the configured server host. | Medium | Fixed | Restricted `onPermissionRequest` permission grants strictly to `APP_HOST` (`easycall.app`) and the exact configured `SERVER_HOST`. |
| Native Decline URL Path Encoding | `server/apkBuilder.ts` | 1346 | `declineCallStatic` concatenated raw `callId` directly into the `/api/calls/{id}/decline` URL path. | Low | Fixed | URL-encoded `callId` using `URLEncoder.encode(callId, "UTF-8")` before constructing the HTTP URL. |
| Server-Side URL Probe Protection | `server/admin.ts` | 666 | Admin builder URL check accepted arbitrary `http`/`https` hosts, which could target loopback, link-local metadata, or private network addresses. | Medium | Fixed | Parsed URLs with `new URL()` and rejected loopback, `.local`/`.internal`, link-local (`169.254.0.0/16`), and private IPv4/IPv6 ranges before fetching. |
| Native APK CORS Headers & Range Access | `server.ts` | 31 | `/api` CORS omitted `X-Hidden-Chat-Unlock` and `Range` from allowed request headers and did not expose `Content-Range`, `Accept-Ranges`, or session-refresh headers to cross-origin Capacitor/APK clients. | Medium | Fixed | Added `X-Hidden-Chat-Unlock` and `Range` to `Access-Control-Allow-Headers` and exposed `Content-Range`, `Content-Length`, `Accept-Ranges`, and `X-EasyCall-*` headers. |
| Cross-Call WebRTC Signaling Guard | `src/App.tsx` | 1876, 2870 | `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`, and connection state callbacks did not consistently reject late signals from an ended call after a new call started. | Medium | Fixed | Added `callId` and active `RTCPeerConnection` reference matching checks in `createPeerConnection` and WebSocket signaling handlers. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Session Tokens & Rotation | `server/security.ts`, `server/session.ts` | Issues HMAC-SHA256 signed `ec1.*` tokens backed by salted server secret hashes, enforces `revoked_tokens` / `revoked_sessions` / `deleted_users` checks, and rotates tokens safely. |
| Authentication & Rate Limiting | `server/routes.ts`, `server/admin.ts` | Enforces per-IP and per-account rate limits on OTP requests, verification, recovery PIN login, passcode verification (with progressive lockout), and admin sign-in; compares admin credentials using constant-time equality. |
| Cookie Cross-Site Protection | `server/security.ts`, `server/routes.ts` | Verifies `Origin` / `Referer` against allowed origins on cookie-authenticated state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`). |
| Database Access | `server/db.ts`, `server/routes.ts` | Uses parameterized SQLite queries throughout all Phase 1–9 endpoints and enforces participant/block/privacy membership checks before returning messages, groups, stories, or profiles. |
| File Upload & Media Streaming | `server/security.ts`, `server/routes.ts` | Validates image, video, audio, and document uploads via magic bytes and safe extension allowlists, confines file paths inside the upload root, sets `X-Content-Type-Options: nosniff`, and requires session auth or signed `ecm1.*` media tokens on private media. |
| Privacy & Hidden Chats Vault | `server/privacy.ts`, `server/routes.ts` | Gates hidden chat messages, preferences, and hidden-chat media behind short-lived session-bound unlock tokens (`423 Locked` when locked) and enforces per-user privacy visibility & call permissions. |
| Real-Time Calls & Socket Enforcement | `server/ws.ts` | Authenticates WebSocket upgrades with active session tokens, terminates active calls immediately upon blocking, enforces incoming call privacy, and closes sockets/SSE streams (`4001`) on remote device logout or account deletion. |
| Backups & Account Deletion | `server/mediaStorage.ts`, `server/profileAccount.ts` | Strips credentials, tokens, and PIN hashes from backup archives, verifies archive ownership on restore, confirms explicit re-authentication before deletion, and cleans up sessions/files atomically. |
| DOM Rendering & Client Safety | `src/` | Renders user messages, names, and bios via React JSX text escaping with zero raw HTML sinks or dynamic script evaluation. |
| Build Dependencies Note | `package.json` | Audited dependencies: `cross-spawn`, `glob`, and `minimatch` advisories only appear as build-time transitive dependencies of `vite-plugin-pwa` / `workbox-build` during Vite bundling and are not exposed to runtime user input. |

---

## PoC Verification

### 1. Android WebView Intent Script Serialization (`server/apkBuilder.ts`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Improper JavaScript String Interpolation in Native Bridge |
| Impact | Medium |
| Affected File | `server/apkBuilder.ts:2258` |
| Test Scenario | Launch intent extra `autoAcceptCallId` containing `call-1\", alert(1), \"` |

#### How It Was Fixed
Replaced manual quote stripping and string concatenation with `org.json.JSONObject` encoding inside `handleCallLaunchIntent`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Crafted `autoAcceptCallId` arrives via Android `Intent` extra in `handleCallLaunchIntent` (`server/apkBuilder.ts:2241`). | Input enters handler |
| 2 | `detail.put("callId", pendingAutoAcceptCallId)` escapes all quotes, backslashes, and special characters into a valid JSON string literal (`server/apkBuilder.ts:2256`). | Safely JSON-encoded |
| 3 | `webView.evaluateJavascript` passes `detail.toString()` as an inert object property on `CustomEvent.detail`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Special characters in `callId` remain inside a JSON string property and cannot break out into JavaScript syntax.

---

### 2. Android WebView Media Permission Origin Scope (`server/apkBuilder.ts`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Overly Broad Wildcard Host Check on Camera/Mic Permissions |
| Impact | Medium |
| Affected File | `server/apkBuilder.ts:2048` |
| Test Scenario | Permission request from third-party subdomain `https://untrusted.onrender.com` |

#### How It Was Fixed
Removed `.onrender.com` and `.run.app` suffix wildcards so `onPermissionRequest` only trusts `easycall.app` and the exact `SERVER_HOST` configured for the APK.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | WebView receives a `PermissionRequest` from `https://untrusted.onrender.com` (`server/apkBuilder.ts:2043`). | Request evaluated |
| 2 | Exact equality check `APP_HOST.equalsIgnoreCase(originHost) || (!SERVER_HOST.isEmpty() && originHost.equalsIgnoreCase(SERVER_HOST))` evaluates to `false` (`server/apkBuilder.ts:2047`). | Origin rejected |
| 3 | UI callback invokes `request.deny()`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Unrelated third-party subdomains cannot obtain camera or microphone access inside the APK WebView.

---

### 3. Admin URL Reachability Probe SSRF Protection (`server/admin.ts`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Internal Network / Metadata Target Probing |
| Impact | Medium |
| Affected File | `server/admin.ts:666` |
| Test Scenario | Authenticated admin request `GET /api/admin/android-builder/check-url?url=http://169.254.169.254/latest/meta-data/` |

#### How It Was Fixed
Parsed input using `new URL()`, enforced `http:`/`https:`, and rejected loopback, link-local (`169.254.*`), private (`10.*`, `172.16-31.*`, `192.168.*`), `.local`/`.internal`, and private IPv6 hosts before making any outbound `fetch`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request passes `requireAdmin` and enters `/android-builder/check-url` (`server/admin.ts:666`). | Input parsed via `new URL()` |
| 2 | `hostname` (`169.254.169.254`) matches `/^169\.254\./` in `isBlockedInternalHost` (`server/admin.ts:689`). | Marked blocked internal host |
| 3 | Endpoint returns HTTP `400` (`Internal or private hosts cannot be probed.`) without calling `fetch`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Internal, loopback, and cloud metadata addresses are blocked before any server-side request is initiated.

---

### 4. Native APK CORS Headers & Hidden Chat Unlock Access (`server.ts`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Preflight Allowed/Exposed Headers for Native Cross-Origin Requests |
| Impact | Medium |
| Affected File | `server.ts:31` |
| Test Scenario | `OPTIONS /api/privacy/hidden-chats` from `Origin: https://easycall.app` requesting `Access-Control-Request-Headers: authorization, x-hidden-chat-unlock` and `Range` media fetch |

#### How It Was Fixed
Added `X-Hidden-Chat-Unlock` and `Range` to `Access-Control-Allow-Headers` and exposed `Content-Range`, `Content-Length`, `Accept-Ranges`, and `X-EasyCall-*` headers in `/api` CORS middleware.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Preflight or authenticated request arrives from `https://easycall.app` (`server.ts:21`). | Origin allowlisted |
| 2 | Middleware sets expanded `Access-Control-Allow-Headers` and `Access-Control-Expose-Headers` (`server.ts:31-38`). | Headers permitted & readable |
| 3 | Preflight returns `204` and subsequent authenticated requests carry `X-Hidden-Chat-Unlock` / `Range` cleanly. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Native Android APK clients can unlock Hidden Chats, stream media ranges, and read rotated session headers over CORS.

---

### 5. Cross-Call WebRTC Signaling Isolation (`src/App.tsx`)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Stale Call Signaling / Callback Interference |
| Impact | Medium |
| Affected File | `src/App.tsx:1876, 2870` |
| Test Scenario | Late `webrtc:offer`, `webrtc:answer`, `webrtc:ice-candidate`, or `call:ended` carrying old `callId` arrives after a new active call begins |

#### How It Was Fixed
Added `callId` matching against `callSessionRef.current?.callId` and active `RTCPeerConnection` identity checks (`pcRef.current === pc`) in state callbacks and WebSocket handlers.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Late WebSocket signaling message arrives with previous `callId` while `callSessionRef.current.callId` holds the new call ID (`src/App.tsx:2870-2915`). | Mismatched `callId` detected |
| 2 | Guard returns early without calling `setRemoteDescription`, `addIceCandidate`, or `cleanupCallMedia()`. | Active call untouched |
| 3 | State callbacks from any torn-down `RTCPeerConnection` exit early via `pcRef.current !== pc` (`src/App.tsx:1877`). | **Handled Safely** |

#### Conclusion
**Fix Verified** - Delayed signaling packets or callbacks from ended calls cannot disrupt a subsequent active call.
