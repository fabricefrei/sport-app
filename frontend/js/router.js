import { state } from './state.js';
import { updateMiniSession } from './components/mini-session.js';
import { openCoach } from './components/coach-card.js';
import { selectTab } from './components/tab-bar.js';
import { closeToCard, holdScreen, openFromCard, withLoading } from './components/page-motion.js';

// Hash router: #/name/param loads pages/name.html, css/pages/name.css and js/pages/name.js.

const ROUTES = {
  today: { title: 'Training' },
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
  profile: { title: 'Me' },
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
  return parseHashOf(location.hash);
}

function parseHashOf(hash) {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  let name = ROUTES[parts[0]] ? parts[0] : DEFAULT_ROUTE;
  if (state.aiMode === 'manual' && AI_ONLY.has(name)) name = DEFAULT_ROUTE;
  return { name, params: parts.slice(1).map(decodeURIComponent) };
}

async function loadHtml(name) {
  if (!htmlCache.has(name)) {
    const res = await fetch(`pages/${name}.html`);
    htmlCache.set(name, await res.text());
  }
  return htmlCache.get(name);
}

// Returns 'back' when this address was the one before, so the screen that is left can close instead of the new one opening.
function updateTrail(name) {
  const hash = location.hash || '#/today';
  const back = trail.length > 1 && trail[trail.length - 2].hash === hash;
  if (TABS.has(name)) trail.splice(0, trail.length, { name, hash, title: ROUTES[name].title });
  else if (back) trail.pop();
  else if (trail.at(-1)?.hash !== hash) trail.push({ name, hash, title: '' });
  return back ? 'back' : 'on';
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
  // On phones Gyms and Settings live under Me, so that tab stays highlighted there.
  const underMe = ['gyms', 'settings'].includes(navName);
  document.querySelectorAll('[data-route="profile"]').forEach((link) => link.classList.toggle('is-parent', underMe));
  selectTab(navName);
  document.querySelectorAll('[data-route]').forEach((link) => {
    link.classList.toggle('is-active', link.dataset.route === navName);
    if (link.dataset.route === navName) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

let renderId = 0;

// Swiped here from the next tab: the new page comes in from that side (components/tab-bar.js sets the side).
function arrive() {
  const shell = document.getElementById('shell');
  const side = shell.dataset.arrive;
  if (!side) return;
  delete shell.dataset.arrive;
  const view = document.getElementById('view');
  view.classList.remove('is-leaving-left', 'is-leaving-right', 'is-swiping');
  view.style.removeProperty('--swipe');
  view.classList.add(`is-arriving-${side}`);
  setTimeout(() => view.classList.remove(`is-arriving-${side}`), 300);
}

// The four tabs stay alive between visits (2026-12-21: rebuilding a tab on every tap made switching slow and
// jumpy). Leaving a tab keeps its finished screen; coming back shows it at once, while a fresh copy is built
// out of sight (`.view--pending`) and swapped in when its data is there. After the first screen the other tabs
// are built the same way in the background, so even the first switch is instant. Detail screens are built as before.
const KEPT = new Set(['today', 'plan', 'progress', 'profile']);
const kept = new Map(); // route key -> detached <main> of that screen
const REVEAL_AFTER_MS = 350; // a screen seen for the first time shows half-filled after this, like before
const DETAIL_AFTER_MS = 1500;
const routeKey = (name, params) => [name, ...params].join('/');

function ensureStylesheet(name) {
  const id = `page-css-${name}`;
  let link = document.getElementById(id);
  if (!link) {
    link = document.createElement('link');
    link.id = id;
    link.rel = 'stylesheet';
    link.href = `css/pages/${name}.css`;
    link.loaded = new Promise((resolve) => {
      link.addEventListener('load', resolve, { once: true });
      link.addEventListener('error', resolve, { once: true });
    });
    document.head.appendChild(link);
  }
  return link.loaded ?? Promise.resolve();
}

// A screen being built out of sight: attached (templates, layout and alive checks work) but invisible.
function pendingView(key) {
  const el = document.createElement('main');
  el.className = 'view view--pending';
  el.tabIndex = -1;
  el.dataset.key = key;
  el.setAttribute('aria-hidden', 'true');
  document.getElementById('shell').append(el);
  return el;
}

// Puts `next` where the current screen is; a kept tab that is left waits in `kept` for the next visit.
function showView(next) {
  const current = document.getElementById('view');
  if (current === next) return;
  next.classList.remove('view--pending');
  next.removeAttribute('aria-hidden');
  current.scrollMemory = window.scrollY; // a kept tab opens where it was left (js/components/scroll-feel.js)
  current.removeAttribute('id');
  next.id = 'view';
  current.replaceWith(next);
  // A tab left by a page swipe (components/tab-bar.js) is kept as it was before the swipe.
  current.classList.remove('is-swiping', 'is-settling', 'is-leaving-left', 'is-leaving-right');
  current.style.removeProperty('--swipe');
  if (current.dataset.key && KEPT.has(current.dataset.key.split('/')[0])) kept.set(current.dataset.key, current);
}

// Typing in a kept screen while its fresh copy loads: keep what is being typed in, skip the swap.
const busyTyping = (view) => view.contains(document.activeElement) && document.activeElement.matches('input, textarea, select');

async function buildInto(view, name, params) {
  const module = await import(`./pages/${name}.js`);
  try {
    await module.init(view, params);
  } catch (error) {
    if (error?.status === 401) return false; // api.js already sent the user to the sign-in screen
    throw error;
  }
  return true;
}

async function render() {
  const id = (renderId += 1);
  let { name, params } = parseHash();
  // The coach is a card, not a screen: #/coach/... (links from other screens) opens it over the page you were on.
  let coachParams = null;
  let behind = null;
  if (name === 'coach') {
    coachParams = params;
    const from = trail.at(-1);
    behind = from && from.name !== 'coach' ? from.hash : '#/today';
    ({ name, params } = parseHashOf(behind));
  }
  const route = ROUTES[name];
  const key = routeKey(name, params);
  const shell = document.getElementById('shell');
  document.querySelectorAll('.view--pending').forEach((el) => el.remove()); // an older build or a background one
  if (route.bare) { kept.clear(); prerendered = false; } // signing in again may be someone else

  // The tab bar answers the tap at once.
  shell.classList.toggle('is-bare', Boolean(route.bare));
  shell.classList.toggle('is-detail', !TABS.has(name));
  shell.classList.toggle('is-workout', name === 'session');
  document.title = `${route.title} · Sport App`;
  const leaving = trail.at(-1);
  const way = coachParams ? 'on' : updateTrail(name);
  // Between a tab and a detail screen (or two of them) the old screen stays until the new one is ready.
  const moves = !coachParams && !route.bare && leaving && leaving.hash !== location.hash && (!TABS.has(name) || !TABS.has(leaving.name));
  const ghost = moves ? holdScreen() : null;
  const reveal = () => { if (way === 'back') closeToCard(ghost, leaving.hash); else openFromCard(ghost, location.hash); };
  markActiveNav(name);

  let shown = false;
  let coachOpened = false;
  const openCoachOnce = () => {
    if (coachParams && !coachOpened) { coachOpened = true; openCoach(coachParams, { behind }); }
  };
  const afterShow = () => {
    shown = true;
    openCoachOnce();
    updateMiniSession(name);
    arrive();
    // A kept tab comes back where it was left; anything else starts at the top.
    const inView = document.getElementById('view');
    window.scrollTo(0, (inView.dataset.key && KEPT.has(inView.dataset.key.split('/')[0]) && inView.scrollMemory) || 0);
    document.getElementById('view').focus({ preventScroll: true });
    reveal();
  };
  const finish = (view) => {
    // Detail screens are named by their heading, so the next back button can say where it goes.
    const top = trail.at(-1);
    if (top && !top.title) top.title = view.querySelector('h1')?.textContent.trim() || route.title;
    setupBack(view);
    if (!shown) afterShow();
    openCoachOnce();
  };

  if (KEPT.has(name)) {
    const old = kept.get(key);
    const onScreen = document.getElementById('view').dataset.key === key; // a refresh of the screen in view
    if (old) {
      kept.delete(key);
      showView(old);
      setupBack(old);
      afterShow();
    } else if (onScreen) {
      shown = true;
      openCoachOnce();
    }
    const [html] = await Promise.all([loadHtml(name), ensureStylesheet(name)]);
    if (id !== renderId) return;
    const next = pendingView(key);
    next.innerHTML = html;
    const early = shown ? null : setTimeout(() => { if (id === renderId) { showView(next); afterShow(); } }, REVEAL_AFTER_MS);
    let ok;
    try {
      ok = await (shown ? buildInto(next, name, params) : withLoading(() => buildInto(next, name, params)));
    } catch (error) {
      // A newer navigation removed this copy while it was being built: nothing to show or report.
      if (id !== renderId) return;
      // Show what was built rather than leaving the old screen under a new tab.
      showView(next);
      if (!shown) afterShow();
      throw error;
    } finally {
      clearTimeout(early);
      if (id !== renderId) next.remove(); // a newer navigation took over
    }
    if (id !== renderId || !ok) return;
    const inView = document.getElementById('view');
    if (inView !== next && inView.dataset.key === key && busyTyping(inView)) { next.remove(); return; }
    showView(next);
    finish(next);
    if (!prerendered) prerenderTabs();
    return;
  }

  // Detail screens: built in place, as before. A kept tab in view is first set aside for its next visit.
  let view = document.getElementById('view');
  if (view.dataset.key && KEPT.has(view.dataset.key.split('/')[0])) {
    const fresh = document.createElement('main');
    fresh.className = 'view';
    fresh.tabIndex = -1;
    showView(fresh);
    view = fresh;
  }
  const [html] = await Promise.all([loadHtml(name), ensureStylesheet(name)]);
  if (id !== renderId) return;
  view.dataset.key = key;
  view.innerHTML = html;
  // A screen that takes long shows half-filled after a while, like before, instead of hiding behind the old one.
  const early = ghost ? setTimeout(() => { if (id === renderId && !shown) afterShow(); }, DETAIL_AFTER_MS) : null;
  let ok = false;
  try {
    ok = await withLoading(() => buildInto(view, name, params));
  } finally {
    clearTimeout(early);
    if (!ok) ghost?.remove();
  }
  if (!ok || id !== renderId) return;
  finish(view);
}

// After the first tab is on screen, build the other tabs out of sight one after the other, so that switching to
// them is instant from the start. Stops as soon as the user navigates.
let prerendered = false;
async function prerenderTabs() {
  prerendered = true;
  const idle = () => new Promise((resolve) => (window.requestIdleCallback ?? setTimeout)(resolve, { timeout: 1500 }));
  for (const name of KEPT) {
    await idle();
    const startedAt = renderId;
    const key = routeKey(name, []);
    if (kept.has(key) || document.getElementById('view').dataset.key === key) continue;
    if (state.aiMode === 'manual' && AI_ONLY.has(name)) continue;
    try {
      const [html] = await Promise.all([loadHtml(name), ensureStylesheet(name)]);
      if (renderId !== startedAt) return;
      const view = pendingView(key);
      view.innerHTML = html;
      const ok = await buildInto(view, name, []);
      if (renderId !== startedAt || !ok || !view.isConnected) { view.remove(); return; }
      view.remove();
      view.classList.remove('view--pending');
      view.removeAttribute('aria-hidden');
      kept.set(key, view);
    } catch {
      document.querySelectorAll(`.view--pending[data-key="${key}"]`).forEach((el) => el.remove());
      return; // the tab is built normally when it is opened
    }
  }
}

export function startRouter() {
  window.addEventListener('hashchange', render);
  // Something changed the data behind the open page (a check-in in the coach's card): build it again; a kept tab
  // on screen is swapped in place without scrolling.
  window.addEventListener('sport:refresh', render);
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
