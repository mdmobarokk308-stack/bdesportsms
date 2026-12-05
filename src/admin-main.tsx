import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import AdminApp from './AdminApp';
import { ErrorBoundary } from './components/ErrorBoundary';
import './index.css';
import { getAdminToken } from './api';
import { registerWebPushSubscription } from './utils/notificationUtils';

// Register strictly scoped Admin PWA Service Worker (/admin-sw.js, scope: /admin)
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/admin-sw.js', { scope: '/admin', updateViaCache: 'none' })
      .then((reg) => {
        reg.update().catch(() => {});
        navigator.serviceWorker.ready
          .then(() => {
            if (getAdminToken()) {
              registerWebPushSubscription().catch(() => {});
            }
          })
          .catch(() => {});
      })
      .catch((err) => {
        console.warn('[Admin PWA] Service worker registration failed:', err);
      });
  });

  window.addEventListener('admin_auth_changed', (evt: any) => {
    if (evt?.detail?.authenticated && getAdminToken()) {
      registerWebPushSubscription().catch(() => {});
    }
  });
}

const rootElement = document.getElementById('root');
if (rootElement) {
  const initialLoader = document.getElementById('initial-splash-loader');
  if (initialLoader) {
    try {
      initialLoader.remove();
    } catch {}
  }

  createRoot(rootElement).render(
    <StrictMode>
      <ErrorBoundary>
        <AdminApp />
      </ErrorBoundary>
    </StrictMode>
  );

  (window as any).__BD_APP_MOUNTED__ = true;

  if (typeof window !== 'undefined' && window.sessionStorage) {
    setTimeout(() => {
      try {
        window.sessionStorage.removeItem('bd_chunk_load_failed_reload');
      } catch {}
    }, 1200);
  }
}
