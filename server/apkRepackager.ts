import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

const execFileAsync = promisify(execFile);

interface ZipEntryRecord {
  name: string;
  method: number; // 0 = STORED, 8 = DEFLATED
  crc32: number;
  uncompressedSize: number;
  compressedData: Buffer;
  dosTime: number;
  dosDate: number;
  externalAttrs: number;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readZipEntries(apkBuffer: Buffer): ZipEntryRecord[] {
  let eocdOff = -1;
  for (let i = apkBuffer.length - 22; i >= Math.max(0, apkBuffer.length - 65557); i--) {
    if (apkBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) {
    throw new Error('Base APK EOCD signature not found.');
  }

  const totalEntries = apkBuffer.readUInt16LE(eocdOff + 10);
  const cdOffset = apkBuffer.readUInt32LE(eocdOff + 16);
  const entries: ZipEntryRecord[] = [];
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (apkBuffer.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Invalid Central Directory entry in base APK.');
    }
    const method = apkBuffer.readUInt16LE(pos + 10);
    const dosTime = apkBuffer.readUInt16LE(pos + 12);
    const dosDate = apkBuffer.readUInt16LE(pos + 14);
    const entryCrc = apkBuffer.readUInt32LE(pos + 16);
    const compSize = apkBuffer.readUInt32LE(pos + 20);
    const uncompSize = apkBuffer.readUInt32LE(pos + 24);
    const nameLen = apkBuffer.readUInt16LE(pos + 28);
    const extraLen = apkBuffer.readUInt16LE(pos + 30);
    const commentLen = apkBuffer.readUInt16LE(pos + 32);
    const externalAttrs = apkBuffer.readUInt32LE(pos + 38);
    const localHeaderOff = apkBuffer.readUInt32LE(pos + 42);
    const name = apkBuffer.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (apkBuffer.readUInt32LE(localHeaderOff) !== 0x04034b50) {
      throw new Error(`Invalid local header for ${name}`);
    }
    const lNameLen = apkBuffer.readUInt16LE(localHeaderOff + 26);
    const lExtraLen = apkBuffer.readUInt16LE(localHeaderOff + 28);
    const dataStart = localHeaderOff + 30 + lNameLen + lExtraLen;
    const compressedData = Buffer.from(apkBuffer.subarray(dataStart, dataStart + compSize));

    entries.push({
      name,
      method,
      crc32: entryCrc,
      uncompressedSize: uncompSize,
      compressedData,
      dosTime,
      dosDate,
      externalAttrs,
    });
  }
  return entries;
}

function getUncompressedBytes(entry: ZipEntryRecord): Buffer {
  if (entry.method === 0) return entry.compressedData;
  if (entry.method === 8) return zlib.inflateRawSync(entry.compressedData);
  throw new Error(`Unsupported ZIP compression method ${entry.method} on ${entry.name}`);
}

function wrapManifestLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 70) return line;
  const parts: string[] = [];
  let offset = 0;
  let limit = 70;
  while (offset < bytes.length) {
    let end = Math.min(bytes.length, offset + limit);
    // Avoid splitting multi-byte UTF-8 sequence
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80 && end > offset) {
      end--;
    }
    parts.push(bytes.subarray(offset, end).toString('utf8'));
    offset = end;
    limit = 69; // subsequent continuation lines have leading space
  }
  return parts.join('\r\n ');
}

function collectDistFiles(srcDir: string, relPrefix = ''): Array<{ zipName: string; data: Buffer }> {
  const out: Array<{ zipName: string; data: Buffer }> = [];
  if (!fs.existsSync(srcDir)) return out;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const name = entry.name;
    if (
      name === 'aistudio' ||
      name.startsWith('welcome_connection_') ||
      name === 'sw.js' ||
      name === 'registerSW.js' ||
      name === 'easycall-sw-ext.js' ||
      name.startsWith('workbox-')
    ) {
      continue;
    }
    const fullPath = path.join(srcDir, name);
    const nextRel = relPrefix ? `${relPrefix}/${name}` : name;
    if (entry.isDirectory()) {
      out.push(...collectDistFiles(fullPath, nextRel));
    } else if (entry.isFile()) {
      out.push({
        zipName: `assets/www/${nextRel}`,
        data: fs.readFileSync(fullPath),
      });
    }
  }
  return out;
}

export function prepareApkIndexHtml(indexHtml: string, distDir: string): string {
  const jsMatch = indexHtml.match(/<script[^>]+type=["']module["'][^>]+src=["'](\/assets\/[^"']+\.js)["'][^>]*>\s*<\/script>/i);
  const cssMatch = indexHtml.match(/<link[^>]+rel=["']stylesheet["'][^>]+href=["'](\/assets\/[^"']+\.css)["'][^>]*>/i);
  const entryJs = jsMatch?.[1] || '';
  if (!entryJs) return indexHtml;
  const entryCss = cssMatch?.[1] || '';

  let buildId = indexHtml.match(/<meta\s+name=["']easycall-build-id["']\s+content=["']([^"']+)["']/i)?.[1] || '';
  if (!buildId) {
    try {
      const manifestPath = path.join(distDir, 'ota-manifest.json');
      if (fs.existsSync(manifestPath)) {
        const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { buildId?: unknown };
        if (typeof parsed?.buildId === 'string') buildId = parsed.buildId.trim();
      }
    } catch {
      // Ignore
    }
  }
  if (!buildId) {
    buildId = `ec-${crypto.createHash('sha256').update(indexHtml).digest('hex').slice(0, 16)}`;
  }

  let nextHtml = indexHtml
    .replace(/<script[^>]+type=["']module["'][^>]+src=["']\/assets\/[^"']+\.js["'][^>]*>\s*<\/script>\s*/gi, '')
    .replace(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']\/assets\/[^"']+\.css["'][^>]*>\s*/gi, '');

  const bootstrapScript = `
    <script>
      (function () {
        var EMBEDDED_ID = ${JSON.stringify(buildId)};
        var EMBEDDED_JS = ${JSON.stringify(entryJs)};
        var EMBEDDED_CSS = ${JSON.stringify(entryCss)};
        var loaded = false;

        function loadCss(href) {
          if (!href) return;
          var link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = href;
          document.head.appendChild(link);
        }

        function clearSavedOta() {
          try {
            var req = indexedDB.open('easycall_ota_db', 1);
            req.onsuccess = function () {
              try {
                var db = req.result;
                if (db.objectStoreNames.contains('bundles')) {
                  var tx = db.transaction('bundles', 'readwrite');
                  tx.objectStore('bundles').delete('active');
                  tx.oncomplete = function () { db.close(); };
                  tx.onerror = function () { db.close(); };
                } else {
                  db.close();
                }
              } catch (_) {}
            };
          } catch (_) {}
        }

        function loadFallback(clearCorrupt) {
          if (loaded) return;
          loaded = true;
          try { window.__EASYCALL_ACTIVE_BUILD_ID__ = EMBEDDED_ID; } catch (_) {}
          try { window.__EASYCALL_EMBEDDED_BUILD_ID__ = EMBEDDED_ID; } catch (_) {}
          if (clearCorrupt) clearSavedOta();
          loadCss(EMBEDDED_CSS);
          var s = document.createElement('script');
          s.type = 'module';
          s.src = EMBEDDED_JS;
          document.head.appendChild(s);
        }

        function loadOtaRecord(rec) {
          if (
            !rec ||
            typeof rec.buildId !== 'string' ||
            !rec.buildId ||
            typeof rec.jsText !== 'string' ||
            !rec.jsText ||
            rec.embeddedBuildId !== EMBEDDED_ID ||
            rec.buildId === EMBEDDED_ID
          ) {
            if (rec && rec.embeddedBuildId !== EMBEDDED_ID) clearSavedOta();
            loadFallback(false);
            return;
          }
          try {
            var settled = false;
            window.__EASYCALL_ACTIVE_BUILD_ID__ = rec.buildId;
            window.__EASYCALL_EMBEDDED_BUILD_ID__ = EMBEDDED_ID;
            if (typeof rec.cssText === 'string' && rec.cssText) {
              var st = document.createElement('style');
              st.setAttribute('data-easycall-ota', rec.buildId);
              st.textContent = rec.cssText;
              document.head.appendChild(st);
            } else {
              loadCss(EMBEDDED_CSS);
            }
            var blob = new Blob([rec.jsText], { type: 'application/javascript' });
            var blobUrl = URL.createObjectURL(blob);
            var s = document.createElement('script');
            s.type = 'module';
            s.src = blobUrl;
            s.onload = function () {
              settled = true;
              loaded = true;
              setTimeout(function () {
                try { URL.revokeObjectURL(blobUrl); } catch (_) {}
              }, 5000);
            };
            s.onerror = function () {
              if (!settled) loadFallback(true);
            };
            document.head.appendChild(s);
            setTimeout(function () {
              var rootEl = document.getElementById('root');
              if (rootEl && rootEl.childElementCount === 0) {
                loaded = false;
                loadFallback(true);
              }
            }, 5000);
          } catch (_) {
            loadFallback(true);
          }
        }

        try {
          window.__EASYCALL_EMBEDDED_BUILD_ID__ = EMBEDDED_ID;
          if (typeof indexedDB === 'undefined') {
            loadFallback(false);
            return;
          }
          var timer = setTimeout(function () { loadFallback(false); }, 900);
          var req = indexedDB.open('easycall_ota_db', 1);
          req.onupgradeneeded = function () {
            try {
              if (!req.result.objectStoreNames.contains('bundles')) {
                req.result.createObjectStore('bundles');
              }
            } catch (_) {}
          };
          req.onerror = function () {
            clearTimeout(timer);
            loadFallback(false);
          };
          req.onsuccess = function () {
            try {
              var db = req.result;
              if (!db.objectStoreNames.contains('bundles')) {
                clearTimeout(timer);
                db.close();
                loadFallback(false);
                return;
              }
              var tx = db.transaction('bundles', 'readonly');
              var getReq = tx.objectStore('bundles').get('active');
              getReq.onsuccess = function () {
                clearTimeout(timer);
                var val = getReq.result;
                db.close();
                if (!loaded) loadOtaRecord(val);
              };
              getReq.onerror = function () {
                clearTimeout(timer);
                db.close();
                loadFallback(false);
              };
            } catch (_) {
              clearTimeout(timer);
              loadFallback(false);
            }
          };
        } catch (_) {
          loadFallback(false);
        }
      })();
    </script>`;

  if (nextHtml.includes('</body>')) {
    return nextHtml.replace('</body>', `${bootstrapScript}\n  </body>`);
  }
  return `${nextHtml}\n${bootstrapScript}`;
}

function shouldStoreUncompressed(zipName: string): boolean {
  const lower = zipName.toLowerCase();
  return (
    lower === 'resources.arsc' ||
    lower.endsWith('.wav') ||
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp')
  );
}

function makeZipEntry(name: string, rawData: Buffer, forceStored = false): ZipEntryRecord {
  const store = forceStored || shouldStoreUncompressed(name);
  const entryCrc = crc32(rawData);
  const deflated = store ? rawData : zlib.deflateRawSync(rawData, { level: 9 });
  const useStore = store || deflated.length >= rawData.length;
  return {
    name,
    method: useStore ? 0 : 8,
    crc32: entryCrc,
    uncompressedSize: rawData.length,
    compressedData: useStore ? rawData : deflated,
    dosTime: 0,
    dosDate: 0x0021, // 1980-01-01 deterministic ZIP date
    externalAttrs: 0,
  };
}

function uint32Buf(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0, 0);
  return b;
}

function lenPrefixed32(payload: Buffer): Buffer {
  return Buffer.concat([uint32Buf(payload.length), payload]);
}

async function ensureRepackSigningIdentity(buildsDir: string): Promise<{
  keyPath: string;
  certPath: string;
  privateKey: crypto.KeyObject;
  certDer: Buffer;
  pubKeyDer: Buffer;
}> {
  fs.mkdirSync(buildsDir, { recursive: true });
  const keyPath = path.join(buildsDir, 'easycall-repack-key.pem');
  const certPath = path.join(buildsDir, 'easycall-repack-cert.pem');

  if (!fs.existsSync(keyPath) || !fs.existsSync(certPath)) {
    await execFileAsync('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '9125',
      '-subj',
      '/CN=EASY CALL/OU=Mobile/O=EASY CALL/L=Global/ST=Global/C=US',
    ]);
    try {
      fs.chmodSync(keyPath, 0o600);
    } catch {
      // Ignore chmod on non-POSIX FS
    }
  }

  const keyPem = fs.readFileSync(keyPath, 'utf8');
  const certPem = fs.readFileSync(certPath, 'utf8');
  const privateKey = crypto.createPrivateKey(keyPem);
  const x509 = new crypto.X509Certificate(certPem);
  const certDer = Buffer.from(x509.raw);
  const pubKeyDer = Buffer.from(x509.publicKey.export({ type: 'spki', format: 'der' }));

  return { keyPath, certPath, privateKey, certDer, pubKeyDer };
}

export function verifyApkV2Signature(apkBuffer: Buffer): boolean {
  let eocdOff = -1;
  for (let i = apkBuffer.length - 22; i >= Math.max(0, apkBuffer.length - 65557); i--) {
    if (apkBuffer.readUInt32LE(i) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  if (eocdOff < 0) return false;
  const cdOff = apkBuffer.readUInt32LE(eocdOff + 16);
  if (cdOff < 32) return false;
  if (apkBuffer.subarray(cdOff - 16, cdOff).toString('ascii') !== 'APK Sig Block 42') return false;

  const blockSizeFooter = Number(apkBuffer.readBigUInt64LE(cdOff - 24));
  const sigBlockStart = cdOff - 8 - blockSizeFooter;
  if (sigBlockStart < 0) return false;
  const blockSizeHeader = Number(apkBuffer.readBigUInt64LE(sigBlockStart));
  if (blockSizeHeader !== blockSizeFooter) return false;

  let pos = sigBlockStart + 8;
  const pairsEnd = cdOff - 24;
  while (pos < pairsEnd) {
    const pairLen = Number(apkBuffer.readBigUInt64LE(pos));
    const id = apkBuffer.readUInt32LE(pos + 8);
    const val = apkBuffer.subarray(pos + 12, pos + 8 + pairLen);
    if (id === 0x7109871a) {
      const signedDataLen = val.readUInt32LE(8);
      const signedData = val.subarray(12, 12 + signedDataLen);
      let sp = 12 + signedDataLen;
      const sigsLen = val.readUInt32LE(sp);
      sp += 4;
      const sigs = val.subarray(sp, sp + sigsLen);
      sp += sigsLen;
      const pubKeyLen = val.readUInt32LE(sp);
      sp += 4;
      const pubKeyDer = val.subarray(sp, sp + pubKeyLen);

      const sigLen = sigs.readUInt32LE(8);
      const sigBytes = sigs.subarray(12, 12 + sigLen);
      const pubKey = crypto.createPublicKey({ key: pubKeyDer, format: 'der', type: 'spki' });
      if (!crypto.verify('sha256', signedData, pubKey, sigBytes)) return false;

      const sec1 = apkBuffer.subarray(0, sigBlockStart);
      const sec3 = apkBuffer.subarray(cdOff, eocdOff);
      const sec4 = Buffer.from(apkBuffer.subarray(eocdOff));
      sec4.writeUInt32LE(sigBlockStart, 16);

      const chunkDigests: Buffer[] = [];
      for (const sec of [sec1, sec3, sec4]) {
        for (let off = 0; off < sec.length; off += 1024 * 1024) {
          const chunk = sec.subarray(off, Math.min(sec.length, off + 1024 * 1024));
          const hdr = Buffer.alloc(5);
          hdr[0] = 0xa5;
          hdr.writeUInt32LE(chunk.length, 1);
          chunkDigests.push(crypto.createHash('sha256').update(hdr).update(chunk).digest());
        }
      }
      const topHdr = Buffer.alloc(5);
      topHdr[0] = 0x5a;
      topHdr.writeUInt32LE(chunkDigests.length, 1);
      const rootHasher = crypto.createHash('sha256').update(topHdr);
      for (const d of chunkDigests) rootHasher.update(d);
      const computedDigest = rootHasher.digest();

      const storedDigLen = signedData.readUInt32LE(12);
      const storedDigest = signedData.subarray(16, 16 + storedDigLen);
      return Buffer.compare(computedDigest, storedDigest) === 0;
    }
    pos += 8 + pairLen;
  }
  return false;
}

export function computeDistBundleStamp(distDir: string, serverUrl: string): string {
  const indexPath = path.join(distDir, 'index.html');
  if (!fs.existsSync(indexPath)) return '';
  const indexBytes = fs.readFileSync(indexPath);
  const cleanServerUrl = serverUrl.trim().replace(/\/+$/, '');
  return crypto
    .createHash('sha256')
    .update(indexBytes)
    .update('\n')
    .update(cleanServerUrl)
    .digest('hex');
}

export function getApkBundleStamp(apkPath: string): string | null {
  try {
    if (!fs.existsSync(apkPath)) return null;
    const buf = fs.readFileSync(apkPath);
    const entries = readZipEntries(buf);
    const stampEntry = entries.find((e) => e.name === 'assets/www/.easycall-bundle-stamp');
    if (!stampEntry) return null;
    return getUncompressedBytes(stampEntry).toString('utf8').trim();
  } catch {
    return null;
  }
}

export function getApkServerUrl(apkPath: string): string | null {
  try {
    if (!fs.existsSync(apkPath)) return null;
    const buf = fs.readFileSync(apkPath);
    const entries = readZipEntries(buf);
    const cfgEntry = entries.find((e) => e.name === 'assets/www/easycall-config.json');
    if (!cfgEntry) return null;
    const parsed = JSON.parse(getUncompressedBytes(cfgEntry).toString('utf8')) as {
      serverUrl?: unknown;
    };
    if (typeof parsed?.serverUrl === 'string' && parsed.serverUrl.trim()) {
      return parsed.serverUrl.trim().replace(/\/+$/, '');
    }
    return null;
  } catch {
    return null;
  }
}

const APK_NOOP_SW_JS = [
  "self.addEventListener('install', function () { self.skipWaiting(); });",
  "self.addEventListener('activate', function (event) {",
  '  event.waitUntil(',
  "    caches.keys().then(function (keys) {",
  '      return Promise.all(keys.map(function (k) { return caches.delete(k); }));',
  '    }).then(function () {',
  '      return self.registration.unregister();',
  '    }).then(function () {',
  '      return self.clients.matchAll();',
  '    }).then(function (clients) {',
  '      clients.forEach(function (client) { if (client.navigate) client.navigate(client.url); });',
  '    })',
  '  );',
  '});',
].join('\n');

const APK_CLEANUP_REGISTER_SW_JS = [
  "if ('serviceWorker' in navigator) {",
  '  navigator.serviceWorker.getRegistrations().then(function (regs) {',
  '    regs.forEach(function (r) { r.unregister(); });',
  '  }).catch(function () {});',
  '}',
  "if (typeof caches !== 'undefined') {",
  '  caches.keys().then(function (keys) {',
  '    keys.forEach(function (k) { caches.delete(k); });',
  '  }).catch(function () {});',
  '}',
].join('\n');

export async function repackagePrebuiltApk(opts: {
  baseApkPath: string;
  distDir: string;
  serverUrl: string;
  buildsDir: string;
  outputApkPath: string;
}): Promise<{ sizeBytes: number }> {
  const { baseApkPath, distDir, serverUrl, buildsDir, outputApkPath } = opts;

  if (!fs.existsSync(baseApkPath)) {
    throw new Error('Base prebuilt APK not found.');
  }
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('Production web bundle (dist/index.html) not found.');
  }

  const baseBuf = fs.readFileSync(baseApkPath);
  const baseEntries = readZipEntries(baseBuf);

  // Preserve native Android binary & resources, drop old signature & old www assets
  const keptEntries = baseEntries.filter(
    (e) => !e.name.startsWith('META-INF/') && !e.name.startsWith('assets/www/')
  );

  // Build updated assets/www/ from current dist/
  const distFiles = collectDistFiles(distDir);
  const cleanServerUrl = serverUrl.trim().replace(/\/+$/, '');
  const wwwEntries: ZipEntryRecord[] = [];
  let hasConfigJson = false;

  for (const file of distFiles) {
    if (file.zipName === 'assets/www/easycall-config.json') {
      hasConfigJson = true;
      wwwEntries.push(
        makeZipEntry(file.zipName, Buffer.from(JSON.stringify({ serverUrl: cleanServerUrl }), 'utf8'))
      );
    } else if (file.zipName === 'assets/www/index.html') {
      const apkHtml = prepareApkIndexHtml(file.data.toString('utf8'), distDir);
      wwwEntries.push(makeZipEntry(file.zipName, Buffer.from(apkHtml, 'utf8')));
    } else {
      wwwEntries.push(makeZipEntry(file.zipName, file.data));
    }
  }
  if (!hasConfigJson) {
    wwwEntries.push(
      makeZipEntry(
        'assets/www/easycall-config.json',
        Buffer.from(JSON.stringify({ serverUrl: cleanServerUrl }), 'utf8')
      )
    );
  }

  // Always include self-unregistering SW + cache-cleaner so older APK WebView caches clear on upgrade
  wwwEntries.push(makeZipEntry('assets/www/sw.js', Buffer.from(APK_NOOP_SW_JS, 'utf8')));
  wwwEntries.push(
    makeZipEntry('assets/www/registerSW.js', Buffer.from(APK_CLEANUP_REGISTER_SW_JS, 'utf8'))
  );

  const bundleStamp = computeDistBundleStamp(distDir, cleanServerUrl);
  if (bundleStamp) {
    wwwEntries.push(
      makeZipEntry('assets/www/.easycall-bundle-stamp', Buffer.from(bundleStamp, 'utf8'))
    );
  }

  const contentEntries = [...keptEntries, ...wwwEntries].sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  // Build v1 JAR signature (MANIFEST.MF, EASYCALL.SF, EASYCALL.RSA)
  const manifestSections: string[] = [];
  const sfEntries: string[] = [];

  for (const entry of contentEntries) {
    const rawBytes = getUncompressedBytes(entry);
    const shaB64 = crypto.createHash('sha256').update(rawBytes).digest('base64');
    const secText = `${wrapManifestLine(`Name: ${entry.name}`)}\r\nSHA-256-Digest: ${shaB64}\r\n\r\n`;
    manifestSections.push(secText);

    const secHash = crypto.createHash('sha256').update(Buffer.from(secText, 'utf8')).digest('base64');
    sfEntries.push(`${wrapManifestLine(`Name: ${entry.name}`)}\r\nSHA-256-Digest: ${secHash}\r\n\r\n`);
  }

  const manifestStr = `Manifest-Version: 1.0\r\n\r\n${manifestSections.join('')}`;
  const manifestBuf = Buffer.from(manifestStr, 'utf8');
  const manifestHashB64 = crypto.createHash('sha256').update(manifestBuf).digest('base64');

  const sfStr =
    `Signature-Version: 1.0\r\n` +
    `Created-By: 1.0 (Android)\r\n` +
    `SHA-256-Digest-Manifest: ${manifestHashB64}\r\n` +
    `X-Android-APK-Signed: 2\r\n\r\n` +
    sfEntries.join('');
  const sfBuf = Buffer.from(sfStr, 'utf8');

  const identity = await ensureRepackSigningIdentity(buildsDir);
  const tmpWork = path.join(buildsDir, `_repack_${Date.now()}`);
  fs.mkdirSync(tmpWork, { recursive: true });
  let rsaBuf: Buffer;
  try {
    const tmpSf = path.join(tmpWork, 'EASYCALL.SF');
    const tmpRsa = path.join(tmpWork, 'EASYCALL.RSA');
    fs.writeFileSync(tmpSf, sfBuf);
    await execFileAsync('openssl', [
      'smime',
      '-sign',
      '-in',
      tmpSf,
      '-signer',
      identity.certPath,
      '-inkey',
      identity.keyPath,
      '-outform',
      'DER',
      '-md',
      'sha256',
      '-binary',
      '-noattr',
      '-out',
      tmpRsa,
    ]);
    rsaBuf = fs.readFileSync(tmpRsa);
  } finally {
    fs.rmSync(tmpWork, { recursive: true, force: true });
  }

  const allEntries: ZipEntryRecord[] = [
    ...contentEntries,
    makeZipEntry('META-INF/MANIFEST.MF', manifestBuf),
    makeZipEntry('META-INF/EASYCALL.SF', sfBuf),
    makeZipEntry('META-INF/EASYCALL.RSA', rsaBuf),
  ];

  // Write Section 1 (ZIP local headers + data, 4-byte aligning all STORED entries)
  const section1Chunks: Buffer[] = [];
  const cdChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of allEntries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    let extraBuf = Buffer.alloc(0);
    if (entry.method === 0) {
      const dataPos = offset + 30 + nameBuf.length;
      const pad = (4 - (dataPos % 4)) % 4;
      if (pad > 0) {
        extraBuf = Buffer.alloc(pad, 0);
      }
    }

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4); // version needed
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(entry.method, 8);
    lfh.writeUInt16LE(entry.dosTime, 10);
    lfh.writeUInt16LE(entry.dosDate, 12);
    lfh.writeUInt32LE(entry.crc32, 14);
    lfh.writeUInt32LE(entry.compressedData.length, 18);
    lfh.writeUInt32LE(entry.uncompressedSize, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(extraBuf.length, 28);

    section1Chunks.push(lfh, nameBuf, extraBuf, entry.compressedData);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(entry.method, 10);
    cd.writeUInt16LE(entry.dosTime, 12);
    cd.writeUInt16LE(entry.dosDate, 14);
    cd.writeUInt32LE(entry.crc32, 16);
    cd.writeUInt32LE(entry.compressedData.length, 20);
    cd.writeUInt32LE(entry.uncompressedSize, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(entry.externalAttrs, 38);
    cd.writeUInt32LE(offset, 42);
    cdChunks.push(cd, nameBuf);

    offset += 30 + nameBuf.length + extraBuf.length + entry.compressedData.length;
  }

  const section1 = Buffer.concat(section1Chunks);
  const section3 = Buffer.concat(cdChunks);

  // Initial EOCD for APK v2 digest (with cdOffset pointing to sigBlockStart = section1.length)
  const eocdForDigest = Buffer.alloc(22);
  eocdForDigest.writeUInt32LE(0x06054b50, 0);
  eocdForDigest.writeUInt16LE(0, 4);
  eocdForDigest.writeUInt16LE(0, 6);
  eocdForDigest.writeUInt16LE(allEntries.length, 8);
  eocdForDigest.writeUInt16LE(allEntries.length, 10);
  eocdForDigest.writeUInt32LE(section3.length, 12);
  eocdForDigest.writeUInt32LE(section1.length, 16);
  eocdForDigest.writeUInt16LE(0, 20);

  // Compute APK Signature Scheme v2 root SHA-256 over Section 1, Section 3, and patched EOCD
  const chunkDigests: Buffer[] = [];
  for (const sec of [section1, section3, eocdForDigest]) {
    for (let off = 0; off < sec.length; off += 1024 * 1024) {
      const chunk = sec.subarray(off, Math.min(sec.length, off + 1024 * 1024));
      const hdr = Buffer.alloc(5);
      hdr[0] = 0xa5;
      hdr.writeUInt32LE(chunk.length, 1);
      chunkDigests.push(crypto.createHash('sha256').update(hdr).update(chunk).digest());
    }
  }
  const topHdr = Buffer.alloc(5);
  topHdr[0] = 0x5a;
  topHdr.writeUInt32LE(chunkDigests.length, 1);
  const rootHasher = crypto.createHash('sha256').update(topHdr);
  for (const d of chunkDigests) rootHasher.update(d);
  const rootDigest = rootHasher.digest();

  // Build v2 SignedData (alg 0x0103 = RSA-PKCS1-v1_5 with SHA-256)
  const digestEntry = lenPrefixed32(
    Buffer.concat([uint32Buf(0x0103), lenPrefixed32(rootDigest)])
  );
  const digestsSeq = lenPrefixed32(digestEntry);
  const certsSeq = lenPrefixed32(lenPrefixed32(identity.certDer));
  const attrsSeq = lenPrefixed32(Buffer.alloc(0));
  const signedData = Buffer.concat([digestsSeq, certsSeq, attrsSeq]);

  const signature = crypto.sign('sha256', signedData, identity.privateKey);
  const sigEntry = lenPrefixed32(
    Buffer.concat([uint32Buf(0x0103), lenPrefixed32(signature)])
  );
  const sigsSeq = lenPrefixed32(sigEntry);

  const signer = lenPrefixed32(
    Buffer.concat([lenPrefixed32(signedData), sigsSeq, lenPrefixed32(identity.pubKeyDer)])
  );
  const v2BlockVal = lenPrefixed32(signer);

  // Pair 1: v2 signature block (ID 0x7109871a)
  const v2PairHeader = Buffer.alloc(12);
  v2PairHeader.writeBigUInt64LE(BigInt(4 + v2BlockVal.length), 0);
  v2PairHeader.writeUInt32LE(0x7109871a, 8);
  const v2Pair = Buffer.concat([v2PairHeader, v2BlockVal]);

  // Pair 2: Optional 4096-byte verity alignment padding block (ID 0x42726577)
  const baseBlockBytes = 8 + v2Pair.length + 24;
  const targetMod = (section1.length + baseBlockBytes) % 4096;
  let padValLen = (4096 - targetMod) % 4096;
  if (padValLen > 0 && padValLen < 12) {
    padValLen += 4096;
  }
  const pairs: Buffer[] = [v2Pair];
  if (padValLen >= 12) {
    const padDataLen = padValLen - 12;
    const padPair = Buffer.alloc(12 + padDataLen, 0);
    padPair.writeBigUInt64LE(BigInt(4 + padDataLen), 0);
    padPair.writeUInt32LE(0x42726577, 8);
    pairs.push(padPair);
  }

  const pairsBuf = Buffer.concat(pairs);
  const blockSizeVal = BigInt(pairsBuf.length + 24);
  const topSizeBuf = Buffer.alloc(8);
  topSizeBuf.writeBigUInt64LE(blockSizeVal, 0);
  const footerBuf = Buffer.alloc(24);
  footerBuf.writeBigUInt64LE(blockSizeVal, 0);
  footerBuf.write('APK Sig Block 42', 8, 'ascii');

  const apkSigBlock = Buffer.concat([topSizeBuf, pairsBuf, footerBuf]);
  const finalEocd = Buffer.from(eocdForDigest);
  finalEocd.writeUInt32LE(section1.length + apkSigBlock.length, 16);

  const finalApk = Buffer.concat([section1, apkSigBlock, section3, finalEocd]);
  if (!verifyApkV2Signature(finalApk)) {
    throw new Error('Generated APK failed v2 signature self-verification.');
  }

  const tmpOut = `${outputApkPath}.tmp`;
  fs.writeFileSync(tmpOut, finalApk);
  fs.renameSync(tmpOut, outputApkPath);

  return { sizeBytes: finalApk.length };
}

export interface ApkCapabilities {
  hasOverlayPermission: boolean;
  hasFullScreenIntentPermission: boolean;
  hasCallDisplayBridge: boolean;
  hasOverlayPopupSupport: boolean;
  hasFcmService: boolean;
  needsNativeRebuild: boolean;
}

function bufferContainsString(buf: Buffer, needle: string): boolean {
  if (buf.includes(Buffer.from(needle, 'utf8'))) return true;
  if (buf.includes(Buffer.from(needle, 'utf16le'))) return true;
  return false;
}

export function inspectApkCapabilities(apkPath: string): ApkCapabilities | null {
  try {
    if (!fs.existsSync(apkPath)) return null;
    const entries = readZipEntries(fs.readFileSync(apkPath));
    const manifestEntry = entries.find((e) => e.name === 'AndroidManifest.xml');
    const dexBuffers = entries
      .filter((e) => /^classes\d*\.dex$/i.test(e.name))
      .map((e) => getUncompressedBytes(e));

    const manifestBuf = manifestEntry ? getUncompressedBytes(manifestEntry) : Buffer.alloc(0);
    const hasOverlayPermission = bufferContainsString(
      manifestBuf,
      'android.permission.SYSTEM_ALERT_WINDOW'
    );
    const hasFullScreenIntentPermission = bufferContainsString(
      manifestBuf,
      'android.permission.USE_FULL_SCREEN_INTENT'
    );

    const hasCallDisplayBridge = dexBuffers.some((dex) =>
      bufferContainsString(dex, 'getCallDisplayStatusJson')
    );
    const hasOverlayPopupSupport = dexBuffers.some(
      (dex) =>
        bufferContainsString(dex, 'canDrawOverlays') &&
        (bufferContainsString(dex, 'showCallOverlay') ||
          bufferContainsString(dex, 'ACTION_MANAGE_OVERLAY_PERMISSION'))
    );
    const hasFcmService =
      bufferContainsString(manifestBuf, 'com.google.firebase.MESSAGING_EVENT') ||
      dexBuffers.some((dex) => bufferContainsString(dex, 'FirebaseMessagingService'));

    return {
      hasOverlayPermission,
      hasFullScreenIntentPermission,
      hasCallDisplayBridge,
      hasOverlayPopupSupport,
      hasFcmService,
      needsNativeRebuild:
        !hasOverlayPermission ||
        !hasFullScreenIntentPermission ||
        !hasCallDisplayBridge ||
        !hasOverlayPopupSupport,
    };
  } catch {
    return null;
  }
}
