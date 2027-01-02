// The home screen widgets of the Android app (android/.../TodayWidget.java, QuickWidget.java). While the app is open it
// hands them what they show: the next two weeks day by day (GET /api/widget), the session that runs, the theme's colours
// and the pictures of the movements in the style chosen for Training. The phone keeps all of it, so the widgets are right without a connection too.
// In a browser, or in an APK from before the widgets, nothing here runs.
import { api } from './api.js';
import { getActive, screenOf } from './active-session.js';
import { state } from './state.js';
import { mix } from './components/sport-art/drawing.js';
import { scene } from './components/sport-art/words.js';

const ART_VERSION = 5; // one more when the pictures are drawn differently: the phone gets them anew
const MOVES = ['ink']; // styles whose person moves in the widget: the APK has the moving figures, the landscape comes from here
// Pictures the phone always has, each with the kind whose colours it takes when no day shows it; 'unknown' also stands in
// for a picture the phone does not have yet.
const ALWAYS = { done: 'rest', rest: 'rest', unknown: 'rest' };
const RUNS_AT_MOST_MS = 12 * 3600 * 1000; // a session forgotten overnight is not "in progress" any more
const COLOURS = {
  from: '--widget-from', to: '--widget-to', surface: '--surface', accent: '--accent', onAccent: '--on-accent',
  accentWeak: '--accent-weak', accentStrong: '--accent-strong', ring: '--widget-ring', // ring: for an APK from before the sun
};

// A theme can give each kind of training its own colours (css/themes/flock.css): from, to, the hills behind, the land.
const KINDS = ['strength', 'endurance', 'mobility', 'other', 'rest'];

let plan = null; // the last answer of /api/widget
let worker = null;
const asked = new Set(); // pictures the worker is painting
const LONGEST_WAIT_MS = 5000; // for the picture of today
let awaited = null; // the picture the widget needs before it hears of the change
let waiting = 0;
let timer = 0;

export function initPhoneWidgets() {
  if (!window.SportShell?.setWidgets) return;
  window.addEventListener('sport:changed', () => soon(2000));
  window.addEventListener('sport:active', () => { handOver(); if (!getActive()) soon(500); });
  window.addEventListener('hashchange', () => { if (signedOut()) soon(500); });
  new MutationObserver(() => handOver()).observe(document.documentElement, { attributeFilter: ['data-theme', 'data-mode', 'data-picture', 'data-body'] });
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

function handOver({ gaveUp = false } = {}) {
  if (!plan) return;
  // Each style has its own files, so the picture of the other one never shows while the new one is still being painted.
  const file = (name) => (MOVES.includes(state.picture) || name === 'unknown' ? name : `${name}Flat`);
  const [light, dark] = [tokens(state.theme, false), tokens(state.theme, true)];
  const kinds = kindColours(light);
  // Which picture each day has, and which of them are to be painted: file -> { name: the movement, kind }. With colours per
  // kind a movement of a second kind (yoga as a stretching session and as a class of one's own) is a file of its own; the
  // APK leaves "For…" out when it looks for the moving figure.
  const files = {};
  const movements = Object.fromEntries(plan.days.map((day) => {
    const name = day.look ? scene(day.look) : day.picture; const kind = day.kind ?? 'rest';
    const taken = kinds && (files[file(name)]?.kind ?? kind) !== kind;
    const own = taken ? `${file(name)}For${kind[0].toUpperCase()}${kind.slice(1)}` : file(name);
    files[own] ??= { name, kind };
    return [day.picture, own];
  }));
  const live = running(movements, file);
  if (live) files[live.picture] ??= { name: live.picture.replace(/Flat$/, ''), kind: live.kind };
  for (const [name, kind] of Object.entries(ALWAYS)) files[file(name)] ??= { name, kind };
  const pick = (from) => Object.fromEntries(Object.entries(COLOURS).map(([name, token]) => [name, from[token]]));
  const family = (value) => value.split(',')[0].replaceAll('"', '').trim();
  const today = new Date().toLocaleDateString('sv'); // 2026-12-24
  const now = plan.days.find((day) => day.date === today);
  const shown = live?.picture ?? movements[now?.picture];
  const order = Object.keys(files).sort((a, b) => (b === shown) - (a === shown)); // what shows now goes first
  if (plan.days.length) sendPictures(order.map((own) => ({ file: own, ...files[own] })), light, kinds);
  // In another style the widget changes all at once: with the picture of today, never before it is on the phone.
  const needed = shown && (MOVES.includes(state.picture) ? `${shown}Place` : shown);
  if (needed && asked.size && !gaveUp && !JSON.parse(window.SportShell.widgetPictures())[needed]) {
    awaited = needed;
    waiting ||= setTimeout(() => { waiting = 0; handOver({ gaveUp: true }); }, LONGEST_WAIT_MS);
    return;
  }
  awaited = null; clearTimeout(waiting); waiting = 0;
  window.SportShell.setWidgets(JSON.stringify({
    days: plan.days.map(({ look: _, ...day }) => day),
    coach: plan.coach,
    live,
    movements,
    moves: MOVES.includes(state.picture),
    mode: state.mode,
    // An APK from before the colours per kind takes those of today for every day.
    light: { ...pick(light), ...kinds?.[(live ?? now)?.kind ?? 'rest'] },
    dark: { ...pick(dark), ...kinds?.[(live ?? now)?.kind ?? 'rest'] },
    kinds,
    font: family(light['--font']),
    displayFont: family(light['--font-display'].startsWith('var(') ? light['--font'] : light['--font-display']),
    displayWeight: Number(light['--display-weight']),
  }));
}

// The running session in the shape of a day.
function running(movements, file) {
  const active = getActive();
  if (!active || !plan.days.length) return null;
  const href = screenOf(active);
  const day = plan.days.find((d) => d.quick.href?.split('/').at(-1) === active.id);
  const since = new Date(active.startedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return {
    state: 'live', kind: day?.kind ?? 'strength', tag: 'In progress', title: active.title, meta: `Since ${since}`, short: `Since ${since}`, href,
    button: { label: active.run ? 'Resume workout' : 'Resume session', href },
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

// The colours per kind of training, or null in a theme that has one colour for all.
function kindColours(light) {
  if (!light['--widget-strength']) return null;
  return Object.fromEntries(KINDS.map((kind) => {
    const [from, to, behind, land] = light[`--widget-${kind}`].split(/\s+/);
    return [kind, { from, to, behind, land }];
  }));
}

// Only pictures the phone does not have in this style and these colours are painted, in a worker. An APK from before the
// landscapes (it still asks for birds) keeps the pictures it has.
function sendPictures(pictures, light, kinds) {
  if (!window.SportShell.widgetScenes?.()) return;
  const style = state.picture; const moves = MOVES.includes(style); const woman = !moves && state.bodyMap === 'female';
  const look = (kind) => {
    const own = kinds?.[kind];
    const [from, to, ring, soil] = own ? [own.from, own.to, own.behind, own.land]
      : ['--widget-from', '--widget-to', '--widget-ring', '--art-land'].map((token) => light[token]);
    const tag = [ART_VERSION, style, ...(woman ? ['woman'] : []), from, to, ring].join(' ');
    // The person stands out in white: painted with the brush, or as skin beside a shirt with a little colour.
    const accent = moves ? '#ffffff' : mix('#ffffff', from, 0.68);
    return { tag, colours: { dark: true, from, to, paper: mix(from, to, 0.5), accent, partner: ring, land: own?.land ?? mix('#ffffff', from, 0.65), soil } };
  };
  const has = JSON.parse(window.SportShell.widgetPictures());
  const wanted = pictures.flatMap(({ file, name, kind }) => [{ file, name, ...look(kind) }, ...(moves ? [{ file: `${file}Place`, name, only: 'place', ...look(kind) }] : [])]);
  const missing = wanted.filter(({ file, tag }) => has[file] !== tag && !asked.has(`${tag} ${file}`));
  if (!missing.length) return;
  if (!worker) {
    worker = new Worker(new URL('./components/sport-art/still-worker.js', import.meta.url), { type: 'module' });
    worker.addEventListener('message', ({ data }) => {
      asked.delete(`${data.tag} ${data.file}`);
      if (data.data) window.SportShell.setWidgetPicture(data.file, data.tag, data.data.split(',')[1]);
      if (data.file === awaited) handOver({ gaveUp: true }); // the phone takes both in this order
    });
  }
  missing.forEach((picture) => { asked.add(`${picture.tag} ${picture.file}`); worker.postMessage({ ...picture, style, woman }); });
}
