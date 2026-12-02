import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { compileDirectAndroidApk, detectApkToolchain } from './apkBuilder.ts';
import { getApkServerUrl } from './apkRepackager.ts';

const execFileAsync = promisify(execFile);

async function main() {
  const rootDir = process.cwd();
  const buildsDir = path.resolve(rootDir, 'data', 'builds');
  const prebuiltPath = path.resolve(rootDir, 'server', 'prebuilt', 'EASY_CALL_ANDROID.apk');
  const outputPath = path.resolve(buildsDir, 'EASY_CALL_ANDROID.apk');

  fs.mkdirSync(buildsDir, { recursive: true });
  fs.mkdirSync(path.dirname(prebuiltPath), { recursive: true });

  const toolchain = await detectApkToolchain();
  if (!toolchain.available) {
    console.error('Android SDK / JDK toolchain not available:', toolchain);
    process.exit(1);
  }

  const distIndex = path.join(rootDir, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    console.log('Building frontend bundle...');
    await execFileAsync('npm', ['run', 'build'], { cwd: rootDir, timeout: 180_000 });
  }

  const fallbackServerUrl =
    (fs.existsSync(prebuiltPath) ? getApkServerUrl(prebuiltPath) : null) ||
    'https://easy-call-haib.onrender.com';

  const appName = process.env.APK_APP_NAME?.trim() || 'EASY CALL';
  const applicationId = process.env.APK_APPLICATION_ID?.trim() || 'app.easycall.global';
  const versionName = process.env.APK_VERSION_NAME?.trim() || '1.0.14';
  const parsedCode = Number(process.env.APK_VERSION_CODE || '14');
  const versionCode = Number.isInteger(parsedCode) && parsedCode > 0 ? parsedCode : 14;
  const serverUrl = (process.env.APK_SERVER_URL?.trim() || fallbackServerUrl).replace(/\/+$/, '');

  console.log(`Compiling ${appName} (${applicationId}) v${versionName} (${versionCode}) -> ${serverUrl}`);
  const { sizeBytes } = await compileDirectAndroidApk(
    { appName, applicationId, versionName, versionCode, serverUrl },
    rootDir,
    buildsDir,
    outputPath
  );

  fs.copyFileSync(outputPath, `${prebuiltPath}.tmp`);
  fs.renameSync(`${prebuiltPath}.tmp`, prebuiltPath);

  console.log(`Compiled APK successfully: ${outputPath} (${sizeBytes} bytes)`);
}

main().catch((err) => {
  console.error('APK CLI build failed:', err);
  process.exit(1);
});
