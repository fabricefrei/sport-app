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
  // 'calm-green' (default) or one of THEMES
  theme: 'calm-green',
};

export const THEMES = ['calm-green', 'warm-paper', 'iris', 'cobalt', 'berry', 'tangerine', 'lagoon', 'signal', 'tide', 'court', 'gentle'];
const THEME_COLOUR = {
  'calm-green': '#0E7C66',
  'warm-paper': '#B4532A',
  iris: '#5847C2',
  cobalt: '#2A50E0',
  berry: '#C2185B',
  tangerine: '#D2470C',
  lagoon: '#0A7C9E',
  signal: '#E54B00',
  tide: '#0062C4',
  court: '#1D428A',
  gentle: '#E8590C',
};

export function setUser(user) {
  state.user = user;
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
}
