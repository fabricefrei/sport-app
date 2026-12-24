// The home screen widgets of the Android app (android/.../TodayWidget.java, QuickWidget.java). While the app is open it
// hands them what they show: the next two weeks day by day (GET /api/widget), the session that runs, the theme's colours
// and the pictures of the movements in the style chosen for Training. The phone keeps all of it, so the widgets are right without a connection too.
// In a browser, or in an APK from before the widgets, nothing here runs.
import { api } from './api.js';
import { getActive } from './active-session.js';
import { state } from './state.js';
import { mix } from './components/sport-art/drawing.js';
import { scene } from './components/sport-art/words.js';

const ART_VERSION = 3; // one more when the pictures are drawn differently: the phone gets them anew
const MOVES = ['ink']; // styles whose person moves in the widget: the APK has the moving figures, the landscape comes from here
const ALWAYS = ['done', 'rest', 'unknown']; // 'unknown' also stands in for a picture the phone does not have yet
const RUNS_AT_MOST_MS = 12 * 3600 * 1000; // a session forgotten overnight is not "in progress" any more
const COLOURS = {
  from: '--widget-from', to: '--widget-to', surface: '--surface', accent: '--accent', onAccent: '--on-accent',
  accentWeak: '--accent-weak', accentStrong: '--accent-strong', ring: '--widget-ring',
};

let plan = null; // the last answer of /api/widget
let worker = null;
const asked = new Set(); // pictures the worker is painting
let timer = 0;

export function initPhoneWidgets() {
  if (!window.SportShell?.setWidgets) return;
  window.addEventListener('sport:changed', () => soon(2000));
  window.addEventListener('sport:active', () => { handOver(); if (!getActive()) soon(500); });
  window.addEventListener('hashchange', () => { if (signedOut()) soon(500); });
  new MutationObserver(handOver).observe(document.documentElement, { attributeFilter: ['data-theme', 'data-mode', 'data-picture', 'data-body'] });
  // The home screen comes into view when the app leaves it.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') soon(1500); else handOver(); });
  soon(3000); // after the first screen
}

function soon(ms) {
  clearTimeout(timer);
  timer = setTimeout(look, ms);
}

const signedOut = () => location.hash.startsWith('#/login');

async function look() {
  // Every ticked set is a change; while a session runs, the widgets show that one.
  if (getActive() && plan && !signedOut()) return;
  try {
    plan = await api.getWidget();
  } catch (error) {
    if (error.status !== 401) return; // no connection: what the phone has stays
    plan = { days: [], coach: false }; // signed out: nothing of this account stays on the home screen
  }
  handOver();
}

function handOver() {
  if (!plan) return;
  // Each style has its own files, so the picture of the other one never shows while the new one is still being painted.
  const file = (name) => (MOVES.includes(state.picture) || name === 'unknown' ? name : `${name}Flat`);
  const movements = Object.fromEntries(plan.days.map((day) => [day.picture, file(day.look ? scene(day.look) : day.picture)]));
  const live = running(movements, file);
  const [light, dark] = [tokens(state.theme, false), tokens(state.theme, true)];
  const pick = (from) => Object.fromEntries(Object.entries(COLOURS).map(([name, token]) => [name, from[token]]));
  const family = (value) => value.split(',')[0].replaceAll('"', '').trim();
  window.SportShell.setWidgets(JSON.stringify({
    days: plan.days.map(({ look: _, ...day }) => day),
    coach: plan.coach,
    live,
    movements,
    moves: MOVES.includes(state.picture),
    mode: state.mode,
    light: pick(light),
    dark: pick(dark),
    font: family(light['--font']),
    displayFont: family(light['--font-display'].startsWith('var(') ? light['--font'] : light['--font-display']),
    displayWeight: Number(light['--display-weight']),
  }));
  if (plan.days.length) sendPictures([...new Set([...(live ? [live.picture] : []), ...Object.values(movements), ...ALWAYS.map(file)])], light); // what shows now goes first
}

// The running session in the shape of a day.
function running(movements, file) {
  const active = getActive();
  if (!active || !plan.days.length) return null;
  const href = `#/session/${active.id}`;
  const day = plan.days.find((d) => d.quick.href === href);
  const since = new Date(active.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return {
    state: 'live', tag: 'In progress', title: active.title, meta: `Since ${since}`, short: `Since ${since}`, href,
    button: { label: 'Resume session', href },
    quick: { label: 'Resume', sub: active.title, href, starts: true },
    picture: movements[day?.picture] ?? file(scene({ kind: 'strength', title: active.title })),
    until: active.startedAt + RUNS_AT_MOST_MS,
  };
}

// The design tokens of a theme by day or by night, whichever is on now: read from the style sheets, later rules win.
function tokens(theme, dark) {
  const selectors = [':root', `:root[data-theme="${theme}"]`,
    ...(dark ? [':root[data-theme][data-mode="dark"]', `:root[data-theme="${theme}"][data-mode="dark"]`] : [])];
  const found = selectors.map(() => ({}));
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      const at = selectors.indexOf(rule.selectorText);
      if (at >= 0) for (const name of rule.style) if (name.startsWith('--')) found[at][name] = rule.style.getPropertyValue(name).trim();
    }
  }
  return Object.assign({}, ...found);
}

// Only pictures the phone does not have in this style and these colours are painted, in a worker. An APK from before the
// landscapes (it still asks for birds) keeps the pictures it has.
function sendPictures(names, light) {
  if (!window.SportShell.widgetScenes?.()) return;
  const [from, to, ring, soil] = ['--widget-from', '--widget-to', '--widget-ring', '--art-land'].map((token) => light[token]);
  const style = state.picture; const moves = MOVES.includes(style); const woman = !moves && state.bodyMap === 'female';
  const tag = [ART_VERSION, style, ...(woman ? ['woman'] : []), from, to, ring].join(' ');
  // The person stands out in white: painted with the brush, or as skin beside a shirt with a little colour.
  const accent = moves ? '#ffffff' : mix('#ffffff', from, 0.68);
  const colours = { dark: true, from, to, paper: mix(from, to, 0.5), accent, partner: ring, land: mix('#ffffff', from, 0.65), soil };
  const has = JSON.parse(window.SportShell.widgetPictures());
  const wanted = names.flatMap((file) => { const name = file.replace(/Flat$/, ''); return [{ file, name }, ...(moves ? [{ file: `${file}Place`, name, only: 'place' }] : [])]; });
  const missing = wanted.filter(({ file }) => has[file] !== tag && !asked.has(`${tag} ${file}`));
  if (!missing.length) return;
  if (!worker) {
    worker = new Worker(new URL('./components/sport-art/still-worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      asked.delete(`${data.tag} ${data.file}`);
      if (data.data) window.SportShell.setWidgetPicture(data.file, data.tag, data.data.split(',')[1]);
    });
  }
  missing.forEach((picture) => { asked.add(`${tag} ${picture.file}`); worker.postMessage({ ...picture, tag, style, woman, colours }); });
}
