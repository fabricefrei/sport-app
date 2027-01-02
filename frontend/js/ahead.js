// Asks for what a screen needs before it is opened (2026-12-23: over Tailscale every question to the NAS takes a moment,
// and a screen used to ask only after the tap, often twice in a row). Three moments: a finger goes down on a link; a tab
// stands still, then for the first links on it; a detail screen stands still, then for the screen behind it. The answers
// wait in js/api.js for a minute, and every change empties them. The files of all screens are loaded once after the start.
import { api, askAhead } from './api.js';
import { exportSupport } from './components/health-export.js';

const LINKS = 5; // of a tab, asked for one after the other

const media = async (session) => { if (session?.exercises?.length) await api.getAllExerciseMedia(session.exercises.map((x) => x.id)); };
const progress = () => Promise.all([api.getProgressGoals(), api.getProgress(), api.getActivityWeeks(), api.getBodyWeight()]);
const session = ([id]) => Promise.all([api.getSession(id).then(media), api.getSessionLog(id)]);

const share = () => (exportSupport() === 'ready' ? api.getHealthExport() : null); // components/share-workout.js

// What each screen asks for first (the calls at the top of its init). A screen left out just asks when it opens.
const NEEDS = {
  preview: session,
  session: ([id]) => id !== 'new' && Promise.all([session([id]), api.getGyms()]),
  done: ([id]) => Promise.all([session([id]), api.getSessionResult(id), api.getMe(), share()]),
  workout: ([id]) => Promise.all([api.getWorkout(id), share(), api.getHeartRate()]),
  run: () => api.getHeartRate(),
  exercise: ([id]) => Promise.all([api.getExerciseMedia(id), api.getExercise(id)]),
  exercises: ([what]) => (what && what !== 'muscle' ? null : Promise.all([api.searchExercises({ limit: 600 }), api.getExerciseRequests()])),
  sports: () => api.getSports(),
  muscles: () => api.searchExercises({ limit: 600 }),
  program: () => api.getProgram(),
  'program-edit': () => Promise.all([api.getProgramDraft(), api.searchExercises({ limit: 600 })]),
  'sample-plans': () => api.getSamplePlans(),
  'sample-plan': ([id]) => api.getSamplePlan(id),
  activities: () => Promise.all([api.getActivityWeeks(), api.getIntegrations()]),
  gyms: () => api.getGyms(),
  settings: () => Promise.all([api.getIntegrations(), api.getAiProviders(), api.getAiSettings(), api.getAvailability(), api.getMe(), api.getHeartRate()]),
  setup: () => Promise.all([api.getProfile(), api.getAvailability(), api.getGyms()]),
  progress: ([section]) => (section ? progress() : null),
};
// Asked for as soon as a tab stands still; the others only when a finger goes down.
const SOON = new Set(['preview', 'session', 'workout', 'done', 'program']);

const idle = () => new Promise((resolve) => (window.requestIdleCallback ?? setTimeout)(resolve, { timeout: 1500 }));
const parse = (hash) => { const [name, ...params] = hash.replace(/^#\//, '').split('/').filter(Boolean); return { name, params: params.map(decodeURIComponent) }; };

function askFor(hash) {
  const { name, params } = parse(hash);
  const needs = Object.hasOwn(NEEDS, name) ? NEEDS[name] : null;
  return needs ? askAhead(() => needs(params)).catch(() => { /* the screen asks itself */ }) : null;
}

export function initAhead() {
  document.addEventListener('pointerdown', (event) => {
    const link = event.target.closest?.('a[href^="#/"]');
    if (link) askFor(link.getAttribute('href'));
  }, { passive: true });
}

// The app opens on Training: its week is asked for while the app is still starting.
export function askForStart() {
  if (parse(location.hash || '#/today').name === 'today') askAhead(() => Promise.all([api.getWeek(), api.getWeek(1)])).catch(() => { /* the screen asks itself */ });
}

// The first links of a tab in view that open a workout or the program. `still` says whether that tab is still in view.
export async function askForLinks(view, still) {
  const hashes = new Set([...view.querySelectorAll('a[href^="#/"]')]
    .filter((link) => SOON.has(parse(link.getAttribute('href')).name) && link.offsetParent).map((link) => link.getAttribute('href')));
  for (const hash of [...hashes].slice(0, LINKS)) {
    await idle();
    if (!still() || document.hidden) return;
    await askFor(hash);
  }
}
export async function askForBehind(hash, still) {
  await idle();
  if (still()) await askFor(hash);
}
