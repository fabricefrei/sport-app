import { state } from './state.js';
import { updateMiniSession } from './components/mini-session.js';
import { openCoach } from './components/coach-sheet.js';

// Hash router: #/name/param loads pages/name.html, css/pages/name.css and js/pages/name.js.

const ROUTES = {
  today: { title: 'Today' },
  plan: { title: 'Plan' },
  preview: { title: 'Session' },
  session: { title: 'Session' },
  workout: { title: 'Workout' },
  exercise: { title: 'Exercise' },
  exercises: { title: 'Exercise library' },
  done: { title: 'Session done' },
  activities: { title: 'Activities' },
  progress: { title: 'Progress' },
  coach: { title: 'Coach' },
  profile: { title: 'Coach' },
  program: { title: 'Your program' },
  'program-edit': { title: 'Plan it yourself' },
  gyms: { title: 'Gyms' },
  settings: { title: 'Settings' },
  accounts: { title: 'Accounts' },
  setup: { title: 'Your goal and your week' },
  login: { title: 'Log in', bare: true },
};

const DEFAULT_ROUTE = 'today';

const htmlCache = new Map();

const AI_ONLY = new Set(['coach']);

// Top-level destinations. Opening one starts a new trail; every other screen is a detail screen
// that shows a back button to wherever you came from and keeps that tab highlighted.
const WORKOUT_SCREENS = new Set(['session', 'workout', 'done']);
const TABS = new Set(['today', 'plan', 'progress', 'profile', 'activities', 'gyms', 'settings']);
const trail = [];

function parseHash() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  let name = ROUTES[parts[0]] ? parts[0] : DEFAULT_ROUTE;
  if (state.aiMode === 'manual' && AI_ONLY.has(name)) name = DEFAULT_ROUTE;
  return { name, params: parts.slice(1).map(decodeURIComponent) };
}

function ensureStylesheet(name) {
  const id = `page-css-${name}`;
  if (document.getElementById(id)) return;
  const link = document.createElement('link');
  link.id = id;
  link.rel = 'stylesheet';
  link.href = `css/pages/${name}.css`;
  document.head.appendChild(link);
}

async function loadHtml(name) {
  if (!htmlCache.has(name)) {
    const res = await fetch(`pages/${name}.html`);
    htmlCache.set(name, await res.text());
  }
  return htmlCache.get(name);
}

function updateTrail(name) {
  const hash = location.hash || '#/today';
  if (TABS.has(name)) trail.splice(0, trail.length, { name, hash, title: ROUTES[name].title });
  else if (trail.length > 1 && trail[trail.length - 2].hash === hash) trail.pop(); // went back
  else if (trail.at(-1)?.hash !== hash) trail.push({ name, hash, title: '' });
}

// Back buttons ([data-back]) name the previous screen; without one they fall back to their href.
function setupBack(view) {
  const prev = trail[trail.length - 2];
  view.querySelectorAll('[data-back]').forEach((link) => {
    if (prev) {
      link.href = prev.hash;
      link.querySelector('[data-back-label]').textContent = prev.title;
    }
  });
}

export function goBack(event) {
  // Plain hash navigation, not history.back(): the trail knows where "back" is, and this also
  // works when the app runs inside a frame that shares the browser history.
  if (trail.length > 1) {
    event.preventDefault();
    location.hash = trail[trail.length - 2].hash;
  }
}

function markActiveNav(name) {
  let navName = TABS.has(name) ? name : (TABS.has(trail[0]?.name) ? trail[0].name : 'plan');
  // A workout is its own place, not part of any tab: nothing in the tab bar lights up.
  if (WORKOUT_SCREENS.has(name)) navName = null;
  if (name === 'activities') navName = 'progress'; // the full history belongs to Progress
  // On phones Gyms and Settings live under the Coach tab (it used to be Me), so that tab stays highlighted there.
  const underMe = ['gyms', 'settings'].includes(navName);
  document.querySelectorAll('[data-route="profile"]').forEach((link) => link.classList.toggle('is-parent', underMe));
  document.querySelectorAll('[data-route]').forEach((link) => {
    link.classList.toggle('is-active', link.dataset.route === navName);
    if (link.dataset.route === navName) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

let renderId = 0;

async function render() {
  const id = (renderId += 1);
  let { name, params } = parseHash();
  // The coach is a sheet, not a screen: #/coach/... (links from other screens) opens it over the Coach tab.
  let coachParams = null;
  if (name === 'coach') { coachParams = params; name = 'profile'; params = []; }
  const route = ROUTES[name];
  const view = document.getElementById('view');

  ensureStylesheet(name);
  const html = await loadHtml(name);
  if (id !== renderId) return; // a newer navigation started meanwhile
  view.innerHTML = html;
  document.getElementById('shell').classList.toggle('is-bare', Boolean(route.bare));
  document.title = `${route.title} · Sport App`;
  updateTrail(name);
  markActiveNav(name);
  document.getElementById('shell').classList.toggle('is-detail', !TABS.has(name));

  const module = await import(`./pages/${name}.js`);
  if (id !== renderId) return;
  try {
    await module.init(view, params);
  } catch (error) {
    if (error?.status === 401) return; // api.js already sent the user to the sign-in screen
    throw error;
  }
  // Detail screens are named by their heading, so the next back button can say where it goes.
  const top = trail.at(-1);
  if (top && !top.title) top.title = view.querySelector('h1')?.textContent.trim() || route.title;
  setupBack(view);
  updateMiniSession(name);
  if (coachParams) openCoach(coachParams);

  window.scrollTo(0, 0);
  view.focus({ preventScroll: true });
}

export function startRouter() {
  window.addEventListener('hashchange', render);
  render();
}

// Leave this screen for another without keeping it in the trail (a preview that starts its session), so the
// next screen's back button skips it.
export function replaceWith(hash) {
  if (trail.length > 1) trail.pop();
  location.replace(hash);
}

export function navigate(path) {
  location.hash = `#/${path}`;
}
