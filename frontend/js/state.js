// Small shared state: current user, active gym, AI settings and the chosen theme.
// User and AI settings come from the backend once it exists; the theme is a per-device choice.

export const state = {
  user: 'alex',
  activeGymId: 'city',
  // 'ai' or 'manual'. Manual means no AI call of any kind (later phase).
  aiMode: 'ai',
  // 'anthropic' or 'self-hosted'
  aiProvider: 'anthropic',
  // Text handed from another page to the coach composer (e.g. the profile statement).
  coachDraft: '',
  // 'iris' (Lilac-breasted roller, the default) or one of THEMES
  theme: 'iris',
  // 'light', 'dark' or 'auto' (like the phone). Every theme has a night variant (css/themes/dark.css).
  mode: 'auto',
  // 'male' or 'female': which body map the muscle pictures use. Saved with the account; null until read.
  bodyMap: null,
  // Training without fixed days (Settings › Coach): the week is a list, no workout shows a weekday. Saved with the
  // account; as last read until then.
  anyDay: false,
  // Where the coach waits (Settings › Coach, per device): 'top' = a sparkle at the top right of every tab (default),
  // 'button' = a round button at the end of the tab bar. Neither adds coach links inside the pages.
  coachEntry: 'top',
  // How the moving picture on Training looks (Settings › Look, per device): 'ink' = a landscape of ink (default), 'flat' = a
  // flat landscape in colour. The names are those of components/sport-art/styles.js.
  picture: 'ink',
};

export const THEMES = ['iris', 'calm-green', 'tide', 'peony', 'mono', 'flock'];
// Phone bars (status bar on top, Android navigation bar at the bottom) take the page background,
// so they blend in. Keep in step with --bg in each theme and with manifests/<theme>.webmanifest.
const THEME_COLOUR = {
  'calm-green': '#EEF1E6',
  iris: '#F2EDF6',
  tide: '#E7F1F7',
  peony: '#F8EBEE',
  mono: '#F1EFEB',
  flock: '#E9E9E6',
};
// The night variant's ground, the same way (keep in step with css/themes/dark.css).
const DARK_COLOUR = {
  'calm-green': '#0C1609',
  iris: '#13101E',
  tide: '#05151D',
  peony: '#1C0E13',
  mono: '#141211',
  flock: '#0B0B0D',
};
export const MODES = ['light', 'dark', 'auto'];

export function setUser(user) {
  state.user = user;
}

export function setBodyMap(kind) {
  state.bodyMap = kind === 'female' ? 'female' : 'male';
  document.documentElement.dataset.body = state.bodyMap; // the picture on Training goes by it
  try { localStorage.setItem(BODY_KEY, state.bodyMap); } catch { /* storage blocked */ }
}

export function setAnyDay(on) {
  state.anyDay = Boolean(on);
  document.documentElement.dataset.days = state.anyDay ? 'any' : 'fixed';
  try { localStorage.setItem(DAYS_KEY, document.documentElement.dataset.days); } catch { /* storage blocked */ }
}

export function setActiveGym(gymId) {
  state.activeGymId = gymId;
}

// The shell hides [data-ai] elements in manual mode and [data-manual] elements in AI mode.
export function setAiMode(mode) {
  state.aiMode = mode;
  document.body.classList.toggle('is-manual', mode === 'manual');
}

export function setAiProvider(provider) {
  state.aiProvider = provider;
}

// The theme is remembered in this browser, so a reload keeps it.
const THEME_KEY = 'sport-app-theme';
const COACH_ENTRY_KEY = 'sport-app-coach-entry';
export const COACH_ENTRIES = ['top', 'button'];
const PICTURE_KEY = 'sport-app-picture';
export const PICTURES = ['ink', 'flat'];
const BODY_KEY = 'sport-app-body'; // as last read, so the first picture after a start has the right body
const DAYS_KEY = 'sport-app-days';
const MODE_KEY = 'sport-app-mode';
const darkQuery = window.matchMedia?.('(prefers-color-scheme: dark)');

export function loadTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (THEMES.includes(saved)) state.theme = saved;
    setAnyDay(localStorage.getItem(DAYS_KEY) === 'any');
    const mode = localStorage.getItem(MODE_KEY);
    if (MODES.includes(mode)) state.mode = mode;
    const entry = localStorage.getItem(COACH_ENTRY_KEY);
    if (COACH_ENTRIES.includes(entry)) state.coachEntry = entry;
    const picture = localStorage.getItem(PICTURE_KEY);
    if (PICTURES.includes(picture)) state.picture = picture;
    document.documentElement.dataset.body = localStorage.getItem(BODY_KEY) ?? 'male';
  } catch { /* storage blocked */ }
  document.documentElement.dataset.picture = state.picture;
  document.documentElement.dataset.coach = state.coachEntry;
  applyTheme();
  darkQuery?.addEventListener?.('change', () => { if (state.mode === 'auto') applyTheme(); });
}

export function setMode(mode) {
  if (!MODES.includes(mode)) return;
  state.mode = mode;
  try { localStorage.setItem(MODE_KEY, mode); } catch { /* storage blocked */ }
  applyTheme();
}

export function setCoachEntry(entry) {
  if (!COACH_ENTRIES.includes(entry)) return;
  state.coachEntry = entry;
  try { localStorage.setItem(COACH_ENTRY_KEY, entry); } catch { /* storage blocked */ }
  document.documentElement.dataset.coach = entry;
}

export function setPicture(picture) {
  if (!PICTURES.includes(picture)) return;
  state.picture = picture;
  try { localStorage.setItem(PICTURE_KEY, picture); } catch { /* storage blocked */ }
  document.documentElement.dataset.picture = picture;
}

// What the coach's card says it is about: the name of the page behind it. Kept per screen element, because the tabs are
// built out of sight and stay alive (js/router.js); the card asks the one in view.
const coachContexts = new WeakMap();
export function setCoachContext(root, name) {
  coachContexts.set(root, name);
}
export const coachContextOf = (view) => (view && coachContexts.get(view)) || null;

export const isDark = () => state.mode === 'dark' || (state.mode === 'auto' && Boolean(darkQuery?.matches));

export function setTheme(theme) {
  if (!THEMES.includes(theme)) return;
  state.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked */ }
  applyTheme();
}

// The phone's bars take the page's ground, and with `share` (0..1) of the scrim over it when the page is dimmed: a light bar
// above a dimmed page, or a light gap where the keyboard is still on its way, would show brighter than the card in front.
let barShare = 0;
export function dimBars(share) {
  barShare = share;
  paintBars();
}
function paintBars() {
  let colour = (isDark() ? DARK_COLOUR : THEME_COLOUR)[state.theme];
  const scrim = getComputedStyle(document.documentElement).getPropertyValue('--scrim').match(/[\d.]+/g)?.map(Number);
  if (barShare && scrim) {
    const a = scrim[3] * barShare;
    const ground = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16));
    colour = `#${ground.map((c, i) => Math.round(c * (1 - a) + scrim[i] * a).toString(16).padStart(2, '0')).join('')}`;
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = colour;
  // The Android app (android/) colours the phone's bars itself; in a browser SportShell does not exist.
  window.SportShell?.setBarColour?.(colour);
}

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  document.documentElement.dataset.mode = isDark() ? 'dark' : 'light';
  paintBars();
  // An installed app on Android colours its navigation bar from the manifest, which cannot change from JS.
  // Caddy reads this cookie and serves manifests/<theme>.webmanifest instead, so the next manifest check
  // (Chrome does one when the app opens) picks up the theme.
  document.cookie = `theme=${state.theme}; path=/; max-age=31536000; SameSite=Lax`;
}
