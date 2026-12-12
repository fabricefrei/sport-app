// Entry point: boots the shell and the router.
import { startRouter, goBack } from './router.js';
import { loadTheme } from './state.js';

loadTheme();
document.addEventListener('click', (event) => {
  const back = event.target.closest('[data-back]');
  if (back) goBack(event);
});
startRouter();

// Offline cache for the shell (installable PWA). Needs HTTPS or localhost.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('service-worker.js').catch(() => { /* app works without it */ });
}
