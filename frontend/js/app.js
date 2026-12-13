// Entry point: boots the shell and the router.
import { startRouter, goBack } from './router.js';
import { api } from './api.js';
import { loadTheme, setAiMode } from './state.js';
import { watchKeyboard } from './keyboard.js';

loadTheme();
watchKeyboard();
document.addEventListener('click', (event) => {
  const back = event.target.closest('[data-back]');
  if (back) goBack(event);
});
// The planning mode is stored on the server, so a reload keeps manual mode. Not signed in yet: the router sends you to sign in.
try { setAiMode((await api.getAiSettings()).mode); } catch { /* shown on the next screen */ }
startRouter();

// Offline cache for the shell (installable PWA). Needs HTTPS or localhost.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('service-worker.js').catch(() => { /* app works without it */ });
}
