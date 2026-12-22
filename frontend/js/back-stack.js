// What the phone's back does (2026-12-22). The browser adds an entry for every address, also for the app's own back
// links, a finished session or a tab tapped ten times, so back walked through old screens instead of leaving. Here the
// history is kept as short as the way in: Training is the bottom, another tab lies on it, further screens on top. Back
// goes up that way, and from Training it leaves the app. Entries that are not needed are taken off right after the
// address changed: the page is already right, only the history behind it is corrected. The way is kept in the entry
// itself (history.state), so a reload knows it too.
let path = []; // the addresses from the first entry to the one in view
let replacing = false;
let settling = false;

export const here = () => location.hash || '#/today';
const isTraining = (hash) => /^#\/today(\/|$)/.test(hash);

try { history.scrollRestoration = 'manual'; } catch { /* the router puts every screen where it was itself */ }

// Called for each address that is shown. place: 'bottom' (Training, the sign-in), 'tab' or 'page'.
export function noteAddress(place) {
  const known = history.state?.path;
  if (known?.at(-1) === here()) { path = known; replacing = false; return; } // the phone's back, a reload, a refresh
  const hash = here();
  const now = replacing ? [...path.slice(0, -1), hash] : [...path, hash];
  replacing = false;
  if (place === 'bottom') path = [hash];
  else if (place === 'tab') path = isTraining(now[0]) ? [now[0], hash] : [hash];
  else if (now.at(-2) === hash) path = now.slice(0, -1); // left a screen for the one it lies on
  else if (now.at(-3) === hash) path = now.slice(0, -2);
  else path = now;
  const extra = now.length - path.length;
  if (extra <= 0) { history.replaceState({ path }, '', hash); return; }
  settling = true;
  history.go(-extra);
}

window.addEventListener('popstate', () => {
  if (!settling) return;
  settling = false;
  history.replaceState({ path }, '', path.at(-1));
});

// True for the address change that only comes from correcting the history: nothing new to show.
export const alreadyShown = (event) => event.isTrusted && path.at(-1) === here();

// Another address for the entry in view (a finished session takes the place of the running one).
export function replaceAddress(hash) {
  if (hash === here()) return;
  replacing = true;
  location.replace(hash);
}

// The same screen under another address, without showing it again.
export function renameAddress(hash) {
  path = [...path.slice(0, -1), hash];
  history.replaceState({ path }, '', hash);
}
