import { state } from './state.js';
import { ApiError, forgetAnswers, noteAnswers, sameAnswers, sameAsCopies } from './api.js';
import { askForBehind, askForLinks } from './ahead.js';
import { getActive } from './active-session.js';
import { isDown } from './connection.js';
import { showAsOf } from './components/offline-note.js';
import { updateMiniSession } from './components/mini-session.js';
import { openCoach } from './components/coach-card.js';
import { selectTab } from './components/tab-bar.js';
import { animates, changeTab, closeToCard, holdScreen, openedFrom, openFromCard, settled, withLoading } from './components/page-motion.js';
import { warmMuscleMap } from './components/muscle-map.js';
import { showToast } from './components/toast.js';
import { isOffline } from './outbox.js';
import { showFailed } from './components/states.js';
import { loadPartial } from './utils/partials.js';
import { openFolds, wide } from './utils/wide.js';
import { alreadyShown, here, noteAddress, replaceAddress } from './back-stack.js';

// Hash router: #/name/param loads pages/name.html, css/pages/name.css and js/pages/name.js.

const ROUTES = {
  today: { title: 'Training' },
  plan: { title: 'Plan' },
  preview: { title: 'Session' },
  session: { title: 'Session' },
  workout: { title: 'Workout' },
  run: { title: 'Workout' },
  exercise: { title: 'Exercise' },
  exercises: { title: 'Exercise library' },
  sports: { title: 'Sports library' },
  muscles: { title: 'Muscle guide' },
  done: { title: 'Session done' },
  activities: { title: 'Activities' },
  progress: { title: 'Progress' },
  coach: { title: 'Coach' },
  profile: { title: 'Me' },
  program: { title: 'Your program' },
  'program-edit': { title: 'Plan it yourself' },
  'sample-plans': { title: 'Sample plans' },
  'sample-plan': { title: 'Sample plan' },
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
const WORKOUT_SCREENS = new Set(['session', 'workout', 'run', 'done']);
const RUNS = new Set(['session', 'run']); // a clock runs there: no tab bar, and nothing is built in the background
const TABS = new Set(['today', 'plan', 'progress', 'profile', 'activities', 'gyms', 'settings']);
const UNDER_ME = new Set(['exercises', 'sports', 'muscles', 'accounts', 'setup']);
const trail = [];
// The four tabs in the order of the tab bar. A section of Me or Progress is a page of its own, one step further in.
const TAB_ORDER = ['today', 'progress', 'plan', 'profile'];
const isTabPage = (name, params) => TAB_ORDER.includes(name) && !(params.length && ['progress', 'profile'].includes(name));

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
    const res = await fetch(`pages/${name}.html`).catch(() => { throw new ApiError(0, 'No connection.'); });
    htmlCache.set(name, await res.text());
  }
  return htmlCache.get(name);
}

// Returns 'back' when this address was the one before, so the screen that is left can close instead of the new one opening.
function updateTrail(name) {
  const hash = here();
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
  // Plain hash navigation, not history.back(): the trail knows where "back" is; back-stack.js then shortens the history.
  if (trail.length > 1) {
    event.preventDefault();
    location.hash = trail[trail.length - 2].hash;
  }
}

function markActiveNav(name) {
  let navName = TABS.has(name) ? name : (TABS.has(trail[0]?.name) ? trail[0].name : (UNDER_ME.has(name) ? 'profile' : 'plan'));
  // A workout is its own place, not part of any tab: nothing in the tab bar lights up.
  if (WORKOUT_SCREENS.has(name)) navName = null;
  if (name === 'activities') navName = 'progress'; // the full history belongs to Progress
  // The tab bar on phones has no Gyms and Settings: they live under Me, so its spot stays there.
  selectTab(['gyms', 'settings'].includes(navName) ? 'profile' : navName);
  if (name === 'activities' && wide.matches) navName = name; // the sidebar has an entry of its own for it
  document.querySelectorAll('[data-route]').forEach((link) => {
    link.classList.toggle('is-active', link.dataset.route === navName);
    if (link.dataset.route === navName) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

let renderId = 0;

// The four tabs stay alive between visits (2026-12-21: rebuilding a tab on every tap made switching slow and
// jumpy). Leaving a tab keeps its finished screen; coming back shows it at once, while a fresh copy is built
// out of sight (`.view--pending`) and swapped in when its data is there. After the first screen the other tabs
// are built the same way in the background, so even the first switch is instant. Detail screens are built as before.
const KEPT = new Set(['today', 'plan', 'progress', 'profile']);
const scrolls = new Map(); // address of a detail screen -> where it was left, for coming back to it
const kept = new Map(); // route key -> detached <main> of that screen
// Lists that lead on to other screens: while such a screen lies on them they wait like a tab, so going back is instant.
const STAYS = new Set(['exercises', 'muscles', 'program', 'sample-plans', 'sample-plan', 'activities']);
const waits = (key) => Boolean(key) && (KEPT.has(key.split('/')[0]) || STAYS.has(key.split('/')[0]));
// Every change of the data counts up; a tab built before the last one would show old numbers first and jump to the new
// ones. It is built again in the background, and opened before that it waits for its fresh copy like a new screen.
let changes = 0;
const REBUILD_AFTER_MS = 1200; // several changes in a row are one
const FAILED = -1;
const isCurrent = (view) => view.changes === changes;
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
  el.changes = changes;
  el.setAttribute('aria-hidden', 'true');
  document.getElementById('shell').append(el);
  return el;
}

// A page with something of its own to keep across copies and visits hangs a `keeper` on its view (Training: the week in
// view, components/week-strip.js): attached() after the view was put into the page, which loses sideways scroll positions;
// takeOver(keeper) in a fresh copy, from the one it replaces; atRest() resolves when no finger moves it; still() when the
// screen stands still, to load more; home() when its tab is tapped again.

// Puts `next` where the current screen is and returns the one that was there; a tab that is left waits in `kept`.
function showView(next) {
  const current = document.getElementById('view');
  if (current === next) return null;
  next.classList.remove('view--pending');
  next.removeAttribute('aria-hidden');
  current.scrollMemory = window.scrollY; // a kept tab opens where it was left (js/components/scroll-feel.js)
  current.removeAttribute('id');
  next.id = 'view';
  current.replaceWith(next);
  next.keeper?.attached();
  if (waits(current.dataset.key) && current.answers) kept.set(current.dataset.key, current); // never one that was left half-built
  return current;
}

// A copy that is not needed any more. One that is in view already (shown half-filled) stays until the next screen takes
// its place: without a #view in the page nothing could be opened any more.
function discard(view) {
  if (view.id !== 'view') view.remove();
}

function emptyView() {
  const el = document.createElement('main');
  el.className = 'view';
  el.tabIndex = -1;
  return el;
}

// What is open on the screen in view (a week, a folded list, the day under the circles) opens in the fresh copy too, so
// swapping it in changes nothing that did not change. [data-keep] marks the buttons that open something.
function carryOver(from, to) {
  const folds = to.querySelectorAll('details');
  from.querySelectorAll('details').forEach((el, i) => { if (folds[i]) folds[i].open = el.open; });
  const isOn = (el) => (el.getAttribute('aria-expanded') ?? el.getAttribute('aria-pressed')) === 'true';
  const was = [...from.querySelectorAll('[data-keep]')];
  const flip = (on) => was.filter((el) => isOn(el) === on).forEach((el) => {
    const twin = to.querySelector(`[data-keep="${el.dataset.keep}"]`);
    if (twin && isOn(twin) !== on) twin.click();
  });
  flip(false);
  flip(true);
  if (from.keeper) to.keeper?.takeOver(from.keeper);
}

const content = (view) => view.innerHTML.replace(/ press-(card|row)/g, '');
const sameContent = (a, b) => content(a) === content(b);

// Typing in a kept screen while its fresh copy loads: keep what is being typed in, skip the swap.
const busyTyping = (view) => view.contains(document.activeElement) && document.activeElement.matches('input, textarea, select');

// What a screen shows besides the server's answers.
const circumstances = () => [new Date().toDateString(), getActive()?.id, state.aiMode, state.bodyMap, state.anyDay].join();
// A screen that comes back is only built again when the server says something else than when it was built.
async function unchanged(view) {
  if (!view.answers || view.madeIn !== circumstances() || !await sameAnswers(view.answers).catch(() => false)) return false;
  if (!isDown()) Object.assign(view, { copies: [], asOf: Date.now() });
  return true;
}

// `first`: nothing of this screen is in view yet, so it may show what it has and fill in the rest. A tab then starts with
// the copy on the phone; `copies` are the answers that came from there and `asOf` is when the oldest of them was given.
async function buildInto(view, name, params, { first = false } = {}) {
  const module = await import(`./pages/${name}.js`);
  openFolds(view);
  try {
    view.madeIn = circumstances();
    const { answers, copies } = await noteAnswers(() => module.init(view, params, { first }), { eager: first && isTabPage(name, params) });
    Object.assign(view, { answers, copies, asOf: Math.min(Date.now(), ...copies.map((x) => x.at)) });
  } catch (error) {
    if (error?.status === 401) return false; // api.js already sent the user to the sign-in screen
    throw error;
  }
  return true;
}

let shownKey = ''; // the screen in view, once it is built

// A screen built from the copy on the phone is built again once the server says something else, and so is the one in view
// when the connection is back. Never one with something unsaved or open, and where things are changed only untouched.
const HOLDS_WORK = new Set(['session', 'run', 'program-edit', 'setup', 'login']);
const IS_CHANGED = new Set(['preview', 'workout', 'gyms', 'settings', 'accounts', 'sample-plan', 'exercises', 'sports']);
let touched = false;
function mayBeReplaced() {
  const name = shownKey.split('/')[0];
  const view = document.getElementById('view');
  return Boolean(shownKey) && !HOLDS_WORK.has(name) && !(IS_CHANGED.has(name) && touched) && !busyTyping(view)
    && !document.documentElement.classList.contains('has-coach') && !document.querySelector('.sheet-backdrop');
}
async function putRight(view) {
  if (!view.copies?.length) return;
  const { copies } = view;
  const same = await sameAsCopies(copies, view.answers);
  if (view.id !== 'view' || view.copies !== copies || same === null) return;
  if (same) { Object.assign(view, { copies: [], asOf: Date.now() }); showAsOf(view.asOf); } else if (mayBeReplaced()) render(AGAIN);
}
async function connectionChanged() {
  if (isDown()) return;
  forgetAnswers();
  const view = document.getElementById('view');
  view.keeper?.still(); // what it could not load
  if (mayBeReplaced() && !await unchanged(view) && view.id === 'view' && mayBeReplaced()) render(AGAIN);
}

const AGAIN = { again: true };

async function render(event) {
  const again = event === AGAIN; // the screen in view, from the answers that just came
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
  // The coach opens over the screen in view, or closed again: that screen stays as it is.
  if (event?.isTrusted && shownKey === key && (coachParams || trail.at(-1)?.hash === here())) {
    noteAddress('page');
    if (coachParams) openCoach(coachParams, { behind });
    return;
  }
  if (!event?.isTrusted && !again) forgetAnswers(); // asked for a fresh screen, not for another one
  const id = (renderId += 1);
  shownKey = '';
  if (!again) touched = false;
  const shell = document.getElementById('shell');
  document.querySelectorAll('.view-ghost').forEach((el) => el.remove());
  document.querySelectorAll('.view--pending').forEach((el) => el.remove()); // an older build or a background one
  if (route.bare) { kept.clear(); tended = false; } // signing in again may be someone else

  document.title = `${route.title} · Sport App`;
  shell.classList.toggle('is-bare', Boolean(route.bare));
  const leaving = trail.at(-1);
  const wasTab = leaving && isTabPage(...Object.values(parseHashOf(leaving.hash)));
  const toTab = isTabPage(name, params);
  if (leaving) scrolls.set(leaving.hash, window.scrollY);
  noteAddress(name === DEFAULT_ROUTE || route.bare ? 'bottom' : toTab && !coachParams ? 'tab' : 'page');
  let way = coachParams ? 'on' : updateTrail(name);
  for (const waiting of kept.keys()) { // a list is no longer below the screen in view
    if (!KEPT.has(waiting.split('/')[0]) && !trail.some((x) => routeKey(...Object.values(parseHashOf(x.hash))) === waiting)) kept.delete(waiting);
  }
  if (leaving && openedFrom(leaving.hash) === here()) way = 'back';
  // The tab bar answers the tap at once.
  markActiveNav(name);
  // From one tab to another both pages move; between a tab and a detail screen (or two of them) the old screen stays
  // on top until the new one is ready.
  const moves = !coachParams && !route.bare && leaving && leaving.hash !== here();
  const betweenTabs = moves && wasTab && toTab && leaving.name !== name;
  let ghost = null;
  if (moves && !betweenTabs && animates() && document.getElementById('view').firstElementChild) {
    const top = window.scrollY;
    ghost = holdScreen(showView(emptyView()), top);
  }

  let shown = false;
  let coachOpened = false;
  const openCoachOnce = () => {
    if (coachParams && !coachOpened) { coachOpened = true; openCoach(coachParams, { behind }); }
  };
  const afterShow = (left = null) => {
    shown = true;
    openCoachOnce();
    shell.classList.toggle('is-detail', !TABS.has(name));
    shell.classList.toggle('is-workout', RUNS.has(name));
    updateMiniSession(name);
    const inView = document.getElementById('view');
    inView.classList.remove('is-behind');
    // A kept tab comes back where it was left, and so does a screen you go back to; anything else starts at the top.
    const top = inView.dataset.key && KEPT.has(inView.dataset.key.split('/')[0]) ? inView.scrollMemory : way === 'back' ? scrolls.get(here()) : 0;
    window.scrollTo(0, top || 0);
    inView.focus({ preventScroll: true });
    if (way === 'back') closeToCard(ghost, leaving.hash); else openFromCard(ghost, here(), leaving?.hash);
    if (betweenTabs && left) changeTab(left, left.scrollMemory ?? 0);
  };
  const finish = (view, left) => {
    // Detail screens are named by their heading, so the next back button can say where it goes.
    const top = trail.at(-1);
    if (top && !top.title) top.title = view.querySelector('h1')?.textContent.trim() || route.title;
    setupBack(view);
    if (!shown) afterShow(left);
    openCoachOnce();
    standsStill();
  };
  // The screen is there and nothing moves: ask for what comes next.
  const standsStill = () => {
    shownKey = key;
    const inView = document.getElementById('view');
    showAsOf(route.bare ? null : inView.asOf, name);
    putRight(inView);
    if (KEPT.has(name)) tended = true;
    const still = () => id === renderId;
    settled().then(() => {
      if (!still()) return;
      inView.keeper?.still();
      if (tended && !RUNS.has(name)) tendTabs();
      if (KEPT.has(name)) askForLinks(document.getElementById('view'), still);
      else if (trail.length > 1) askForBehind(trail.at(-2).hash, still);
    });
  };

  if (KEPT.has(name) || (kept.has(key) && way === 'back') || again) {
    const waiting = kept.get(key);
    const old = waiting && isCurrent(waiting) ? waiting : null;
    const outdated = old ? null : waiting; // its place on the page and what was open go to the fresh copy
    const onScreen = document.getElementById('view').dataset.key === key; // a refresh of the screen in view
    const asked = onScreen && !event?.isTrusted && !again; // someone wants to know what is new
    kept.delete(key);
    if (old) {
      const left = showView(old);
      setupBack(old);
      afterShow(left);
      if (event?.isTrusted && await unchanged(old)) {
        if (id === renderId) standsStill();
        return;
      }
      await settled(); // building takes the time that the way in needs
      if (id !== renderId) return;
    } else if (onScreen) {
      shown = true;
      openCoachOnce();
    }
    const next = pendingView(key);
    next.scrollMemory = outdated?.scrollMemory;
    let early = null;
    let ok;
    try {
      const first = !shown;
      const build = async () => {
        const [html] = await Promise.all([loadHtml(name), ensureStylesheet(name)]);
        if (id !== renderId) return false;
        next.innerHTML = html;
        if (first) early = setTimeout(() => { if (id === renderId) afterShow(showView(next)); }, REVEAL_AFTER_MS);
        return buildInto(next, name, params, { first });
      };
      ok = await (first ? withLoading(build) : build());
    } catch (error) {
      // A newer navigation removed this copy while it was being built: nothing to show or report.
      if (id !== renderId) return;
      report(error);
      // This tab is in view as it was before: better than a page that says it did not load.
      const inView = document.getElementById('view');
      if (inView !== next && inView.dataset.key === key && error?.status !== 404) {
        next.remove();
        if (isOffline(error) && !again) showToast(inView.changes === FAILED ? 'Still no connection.' : 'No connection. You see what was loaded before.');
        shownKey = key;
        return;
      }
      await showFailed(next, error, { isTab: isTabPage(name, params) }).catch(report);
      next.changes = FAILED; // never taken for a finished tab
      ok = true;
    } finally {
      clearTimeout(early);
      if (id !== renderId) discard(next); // a newer navigation took over
    }
    if (id !== renderId || !ok) return;
    if (shown) await settled(); // not in the middle of the way in
    if (shown) await document.getElementById('view').keeper?.atRest();
    if (id !== renderId) { discard(next); return; }
    if (asked && isDown()) showToast('No connection. You see what was loaded before.');
    const inView = document.getElementById('view');
    if (inView !== next && inView.dataset.key === key) {
      if (!busyTyping(inView)) carryOver(inView, next);
      setupBack(next);
      // Nothing new: the screen stays as it is.
      if (busyTyping(inView) || sameContent(next, inView)) {
        next.remove();
        if (!busyTyping(inView)) Object.assign(inView, { changes: next.changes, answers: next.answers, madeIn: next.madeIn, copies: next.copies, asOf: next.asOf });
        standsStill();
        return;
      }
    } else if (outdated && !shown) carryOver(outdated, next);
    finish(next, showView(next));
    return;
  }

  // Detail screens: built in place, as before. A kept screen in view is first set aside for its next visit.
  kept.delete(key);
  let view = document.getElementById('view');
  if (waits(view.dataset.key)) {
    showView(emptyView());
    view = document.getElementById('view');
  }
  view.dataset.key = key;
  Object.assign(view, { answers: null, changes });
  view.classList.toggle('is-behind', Boolean(ghost)); // nothing of it may show through the old screen
  let early = null;
  let ok = false;
  try {
    ok = await withLoading(async () => {
      const [html] = await Promise.all([loadHtml(name), ensureStylesheet(name)]);
      if (id !== renderId) return false;
      view.innerHTML = html;
      // A screen that takes long shows half-filled after a while, like before, instead of hiding behind the old one.
      if (ghost) early = setTimeout(() => { if (id === renderId && !shown) afterShow(); }, DETAIL_AFTER_MS);
      return buildInto(view, name, params, { first: true });
    });
  } catch (error) {
    if (id === renderId) {
      report(error);
      ok = await showFailed(view, error).then(() => true, () => false);
    }
  } finally {
    clearTimeout(early);
    if (!ok) { ghost?.remove(); view.classList.remove('is-behind'); }
  }
  if (!ok || id !== renderId) return;
  finish(view);
}

// An answer that says no is shown on the page; anything else is a mistake in the code and belongs in the console too.
function report(error) {
  if (error?.status === undefined) console.error(error);
}

// Once the first tab is on screen, the other tabs are built out of sight one after the other, so that switching to them
// is instant from the start; later the ones that something was changed behind. Stops as soon as the user navigates; the
// next screen goes on with it.
const idle = () => new Promise((resolve) => (window.requestIdleCallback ?? setTimeout)(resolve, { timeout: 1500 }));
let tended = false;
let tending = 0;
async function tendTabs() {
  const mine = (tending += 1);
  const startedAt = renderId;
  const over = () => mine !== tending || renderId !== startedAt;
  loadPartial('states').catch(() => {}); // what a page without a connection shows must be there by then
  for (const name of KEPT) {
    const key = routeKey(name, []);
    const before = kept.get(key);
    if ((before && isCurrent(before)) || document.getElementById('view').dataset.key === key) continue;
    if (state.aiMode === 'manual' && AI_ONLY.has(name)) continue;
    await idle();
    if (over()) return;
    if (before && before.changes !== FAILED && await unchanged(before)) { before.changes = changes; continue; }
    if (over()) return;
    const view = pendingView(key);
    try {
      const [html] = await Promise.all([loadHtml(name), ensureStylesheet(name)]);
      if (over()) return;
      view.innerHTML = html;
      const ok = await buildInto(view, name, []);
      if (over() || !ok || !view.isConnected) return;
      if (before) { carryOver(before, view); view.scrollMemory = before.scrollMemory; }
      view.remove();
      view.classList.remove('view--pending');
      view.removeAttribute('aria-hidden');
      kept.set(key, view);
    } catch {
      return; // the tab is built normally when it is opened
    } finally {
      if (kept.get(key) !== view) view.remove();
    }
  }
}

// The files of all screens, once after the start and one after the other: opening one then only waits for its data.
export async function warmScreens() {
  warmMuscleMap();
  for (const name of Object.keys(ROUTES)) {
    if (name === 'coach') continue; // the coach's card loads its own (components/coach-card.js)
    await idle();
    try { await Promise.all([loadHtml(name), import(`./pages/${name}.js`), ensureStylesheet(name)]); } catch { return; }
  }
}

let changed = null;
function noteChange() {
  changes += 1;
  clearTimeout(changed);
  changed = setTimeout(() => {
    // Not while training: every set is a change, and the phone has better things to do.
    if (tended && shownKey && !RUNS.has(shownKey.split('/')[0])) tendTabs();
  }, REBUILD_AFTER_MS);
}

export function startRouter() {
  window.addEventListener('hashchange', (event) => { if (!alreadyShown(event)) render(event); });
  // Something changed the data behind the open page (a change applied in the coach's card): build it again; a kept tab
  // on screen is swapped in place without scrolling.
  window.addEventListener('sport:refresh', () => { noteChange(); render(); });
  window.addEventListener('sport:changed', noteChange);
  window.addEventListener('sport:connection', connectionChanged);
  // The window gets wide or narrow: some of a page is drawn in another way (utils/wide.js).
  let wasWide = wide.matches;
  wide.addEventListener('change', () => {
    if (wide.matches === wasWide) return;
    wasWide = wide.matches;
    noteChange();
    if (mayBeReplaced()) render(AGAIN);
  });
  window.addEventListener('sport:sent', ({ detail }) => {
    if (detail.refused) touched = false; // the screen in view shows a change that was not taken over
    connectionChanged();
  });
  ['pointerdown', 'keydown'].forEach((what) => window.addEventListener(what, () => { touched = true; }, { capture: true, passive: true }));
  render();
}

// Leave this screen for another without keeping it in the trail (a preview that starts its session), so the
// next screen's back button skips it.
export function replaceWith(hash) {
  if (trail.length > 1) trail.pop();
  replaceAddress(hash);
}

export function navigate(path) {
  location.hash = `#/${path}`;
}
