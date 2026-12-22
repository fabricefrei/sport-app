// Entry point: boots the shell and the router.
import { startRouter, goBack } from './router.js';
import { api } from './api.js';
import { loadTheme, setAiMode } from './state.js';
import { watchKeyboard } from './keyboard.js';
import { openCoach, warmCoach } from './components/coach-card.js';
import { initTabBar } from './components/tab-bar.js';
import { initPress } from './components/press.js';
import { initScrollFeel } from './components/scroll-feel.js';
import { initHealthSync } from './components/health-sync.js';
import { initSegmented } from './components/segmented.js';
import { initOfflineSets } from './offline-sets.js';
import { initPageMotion } from './components/page-motion.js';
import { loadIcons } from './utils/icons.js';

loadTheme();
const icons = loadIcons();
initOfflineSets();
watchKeyboard();
initTabBar();
initPress();
initScrollFeel();
initSegmented();
initPageMotion();
document.addEventListener('click', (event) => {
  const back = event.target.closest('[data-back]');
  if (back) goBack(event);
  // Any "Coach" button opens the coach as a sheet over the current screen; data-open-coach="ask:<text>" prepares a message.
  const coach = event.target.closest('[data-open-coach]');
  if (coach) {
    event.preventDefault();
    const [what, ...rest] = (coach.dataset.openCoach || '').split(':');
    openCoach(what ? [what, rest.join(':')] : []);
  }
});
// The planning mode is stored on the server, so a reload keeps manual mode. Not signed in yet: the router sends you to sign in.
try { setAiMode((await api.getAiSettings()).mode); } catch { /* shown on the next screen */ }
await icons;
startRouter();
initHealthSync();
setTimeout(warmCoach, 1500); // the coach's card then opens without waiting for its files

// Offline cache for the shell (installable PWA). Needs HTTPS or localhost.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('service-worker.js').catch(() => { /* app works without it */ });
}
