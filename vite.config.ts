import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'easycall-ota-manifest',
        apply: 'build',
        writeBundle() {
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const indexPath = path.join(distDir, 'index.html');
          if (!fs.existsSync(indexPath)) return;
          const html = fs.readFileSync(indexPath, 'utf8');
          const jsMatch = html.match(/<script[^>]+src=["'](\/assets\/[^"']+\.js)["']/i);
          const cssMatch = html.match(/<link[^>]+href=["'](\/assets\/[^"']+\.css)["']/i);
          const entryJs = jsMatch?.[1] || '';
          const entryCss = cssMatch?.[1] || '';
          if (!entryJs) return;

          const assetsDir = path.join(distDir, 'assets');
          const hasher = crypto.createHash('sha256');
          if (fs.existsSync(assetsDir)) {
            const files = fs
              .readdirSync(assetsDir)
              .filter((f) => f.endsWith('.js') || f.endsWith('.css'))
              .sort();
            for (const f of files) {
              hasher.update(f).update(':');
              hasher.update(fs.readFileSync(path.join(assetsDir, f)));
              hasher.update('\n');
            }
          }
          const buildId = `ec-${hasher.digest('hex').slice(0, 16)}`;

          if (!html.includes('name="easycall-build-id"')) {
            const updatedHtml = html.replace(
              '</head>',
              `  <meta name="easycall-build-id" content="${buildId}" />\n  </head>`
            );
            fs.writeFileSync(indexPath, updatedHtml, 'utf8');
          }

          fs.writeFileSync(
            path.join(distDir, 'ota-manifest.json'),
            JSON.stringify({
              buildId,
              builtAt: Date.now(),
              entryJs,
              entryCss: entryCss || null,
            }),
            'utf8'
          );
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.png', 'easycall-logo.png', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png', 'easycall-sw-ext.js'],
        manifest: {
          id: '/',
          name: 'EASY CALL',
          short_name: 'EASY CALL',
          description: 'One World. One Connection. Free, simple, and secure global audio and video calling.',
          theme_color: '#0F766E',
          background_color: '#F8FAFC',
          display: 'standalone',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          importScripts: ['/easycall-sw-ext.js'],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2,jpg,wav}'],
          globIgnores: ['ota-manifest.json'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          navigateFallbackDenylist: [/^\/api\//, /^\/ws/, /^\/easycall-config\.json$/, /^\/ota-manifest\.json$/],
        },
        devOptions: {
          enabled: false,
        },
      }),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      chunkSizeWarningLimit: 1200,
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
