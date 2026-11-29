import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const isNativeWebViewOrigin =
  typeof window !== 'undefined' &&
  (Boolean((window as unknown as { EasyCallNative?: unknown }).EasyCallNative) ||
    window.location.hostname === 'easycall.app');

if (
  (import.meta.env.DEV || isNativeWebViewOrigin) &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator
) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => {
      for (const reg of regs) {
        reg.unregister().catch(() => {});
      }
    })
    .catch(() => {});

  if (isNativeWebViewOrigin && typeof caches !== 'undefined') {
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
      .catch(() => {});
  }
}

createRoot(document.getElementById('root')!).render(<App />);
