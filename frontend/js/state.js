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
  // 'male' or 'female': which body map the muscle pictures use. Saved with the account; null until read.
  bodyMap: null,
  coachDrawings: 'missing', // off | missing | all (Settings › Coach drawings), read with the body map
};

export const THEMES = ['iris', 'calm-green', 'tide', 'peony', 'mono'];
// Phone bars (status bar on top, Android navigation bar at the bottom) take the page background,
// so they blend in. Keep in step with --bg in each theme and with manifests/<theme>.webmanifest.
const THEME_COLOUR = {
  'calm-green': '#F4F6F4',
  iris: '#F5F4FB',
  tide: '#EDF5FA',
  peony: '#FFF1F6',
  mono: '#FFFFFF',
};

export function setUser(user) {
  state.user = user;
}

export function setBodyMap(kind, drawings) {
  state.bodyMap = kind === 'female' ? 'female' : 'male';
  if (drawings !== undefined) setCoachDrawings(drawings);
}

export function setCoachDrawings(value) {
  state.coachDrawings = ['off', 'all'].includes(value) ? value : 'missing';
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

export function loadTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (THEMES.includes(saved)) state.theme = saved;
  } catch { /* storage blocked */ }
  applyTheme();
}

export function setTheme(theme) {
  if (!THEMES.includes(theme)) return;
  state.theme = theme;
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* storage blocked */ }
  applyTheme();
}

function applyTheme() {
  document.documentElement.dataset.theme = state.theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.content = THEME_COLOUR[state.theme];
  // The Android app (android/) colours the phone's bars itself; in a browser SportShell does not exist.
  window.SportShell?.setBarColour?.(THEME_COLOUR[state.theme]);
  // An installed app on Android colours its navigation bar from the manifest, which cannot change from JS.
  // Caddy reads this cookie and serves manifests/<theme>.webmanifest instead, so the next manifest check
  // (Chrome does one when the app opens) picks up the theme.
  document.cookie = `theme=${state.theme}; path=/; max-age=31536000; SameSite=Lax`;
}
