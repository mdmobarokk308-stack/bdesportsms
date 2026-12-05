import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';

import { registerWebPushSubscription } from './utils/notificationUtils';

// Register isolated PWA Service Worker: /admin-sw.js for /admin vs /sw.js for User App
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const pathname = window.location.pathname || '/';
    const isAdminEntry = pathname === '/admin' || pathname.startsWith('/admin/');
    const swUrl = isAdminEntry ? '/admin-sw.js' : '/sw.js';
    const swScope = isAdminEntry ? '/admin' : '/';

    navigator.serviceWorker
      .register(swUrl, { scope: swScope, updateViaCache: 'none' })
      .then((reg) => {
        console.log('[PWA Builder] Service worker registered:', swUrl, 'scope:', reg.scope);
        reg.update().catch(function () {});
        if (!isAdminEntry) {
          if ('sync' in reg) {
            (reg as any).sync.register('sync-tournaments').catch(function () {});
          }
          if ('periodicSync' in reg) {
            (reg as any).periodicSync.register('periodic-match-update', { minInterval: 24 * 60 * 60 * 1000 }).catch(function () {});
          }
        }
        navigator.serviceWorker.ready
          .then(() => {
            registerWebPushSubscription().catch(function () {});
          })
          .catch(function () {});
      })
      .catch((err) => {
        console.warn('[PWA Builder] Service worker registration failed:', err);
      });
  });
}

const rootElement = document.getElementById('root');
if (rootElement) {
  // Remove static HTML splash loader immediately so screen appears instantly without delay
  const initialLoader = document.getElementById('initial-splash-loader');
  if (initialLoader) {
    try {
      initialLoader.remove();
    } catch {}
  }

  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );

  (window as any).__BD_APP_MOUNTED__ = true;

  // Clear dynamic-import recovery flag only after confirmed successful application mount
  if (typeof window !== 'undefined' && window.sessionStorage) {
    setTimeout(() => {
      try {
        window.sessionStorage.removeItem('bd_chunk_load_failed_reload');
      } catch {}
    }, 1200);
  }
}



