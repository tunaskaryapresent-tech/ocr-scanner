import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  (window.location.protocol === 'https:' || window.location.hostname === 'localhost')
) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service worker registration is optional
    });
  });
}

// After an update, an open tab may ask for files that no longer exist. Load the new version once;
// open documents are saved on the device first.
window.addEventListener('vite:preloadError', () => {
  const key = 'klikdo_reloaded_at';
  const last = Number(sessionStorage.getItem(key) || 0);
  if (!navigator.onLine || Date.now() - last < 60_000) return;
  sessionStorage.setItem(key, String(Date.now()));
  window.location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
