import { Capacitor } from '@capacitor/core';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { lockPortrait } from './lib/orientation';
import './lib/install'; // catches the install prompt, which can fire before the app renders
import './styles/global.css';
import './styles/screens.css';
import './styles/themes.css';
import './styles/tiles.css';
import { applyTheme, storedTheme } from './lib/theme';

// Deploys install in the background, but an open app keeps running the old code
// until it reloads. Reload as soon as the new version takes over, except
// mid-drive (that would end the run): then wait until the drive screen is left.
if ('serviceWorker' in navigator && !Capacitor.isNativePlatform()) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js', { scope: '/' }));
  let hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController) {
      hadController = true; // first install, not an update
      return;
    }
    const reloadWhenSafe = () => {
      if (/\/drive\/[^/]+\/go/.test(location.pathname)) window.setTimeout(reloadWhenSafe, 5000);
      else location.reload();
    };
    reloadWhenSafe();
  });
  // An installed app can sit in the background for days: look for a new version when it comes back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void navigator.serviceWorker.getRegistration().then((r) => r?.update());
  });
}

lockPortrait();
// iPhones ignore the viewport's zoom limit: stop the page pinch here (maps read touches, not this event).
document.addEventListener('gesturestart', (e) => e.preventDefault(), { passive: false });
// The saved theme before the first paint, so the app never flashes the default colours.
applyTheme(storedTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Map screens wait on the 1.9 MB map library the first time one opens: fetch and compile it once the start is done.
window.addEventListener('load', () => {
  // The tab screens too, so a tab change never waits on fetching and compiling its code.
  const warm = () =>
    void Promise.all([
      import('./components/MapView'),
      import('./screens/MapScreen'),
      import('./screens/DriveLauncher'),
      import('./screens/MyRoutes'),
      import('./screens/UserPage'),
      import('./screens/Feed'),
    ]).catch(() => {});
  window.setTimeout(() => ('requestIdleCallback' in window ? requestIdleCallback(warm, { timeout: 4000 }) : warm()), 1500);
});
