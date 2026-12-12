// The only module that talks to the backend: the FastAPI app under /api on the same origin
// (Caddy proxies it). Pages call these functions and never fetch() themselves.
//
// config.js can switch the whole app to sample data (js/dev/mock-api.js, no network), with the same
// function names and the same response shapes. Write calls return the updated resource where there is one.
import { USE_SAMPLE_DATA } from './config.js';

export class ApiError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

// The backend answers errors as {"detail": "..."}; pages show that text to the user.
async function readableDetail(res) {
  const text = await res.text();
  try {
    const { detail } = JSON.parse(text);
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) return 'Something in the request was not valid.';
  } catch { /* not JSON */ }
  return text || res.statusText;
}

async function request(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !location.hash.startsWith('#/login')) location.hash = '#/login';
  if (!res.ok) throw new ApiError(res.status, await readableDetail(res));
  return res.status === 204 ? null : res.json();
}

const get = (path) => request('GET', path);
const post = (path, body = {}) => request('POST', path, body);
const put = (path, body = {}) => request('PUT', path, body);
const del = (path) => request('DELETE', path);
const id = (value) => encodeURIComponent(value);

const httpApi = {
  // Sign in
  login: (username, password) => post('/auth/login', { username, password }),
  logout: () => post('/auth/logout'),
  getMe: () => get('/auth/me'),

  // Profile and availability
  getProfile: () => get('/profile'),
  getAvailability: () => get('/profile/availability'),
  // days: [{ day: 'Mon', on: true }]. Returns the availability.
  saveAvailability: (days) => put('/profile/availability', { days }),
  dropFocusNote: (noteId) => del(`/profile/focus-notes/${id(noteId)}`),
  // activity: { title, repeat: 'weekly' | 'once', day, time, minutes, intensity, loads }
  addOwnActivity: (activity) => post('/profile/own-activities', activity),
  removeOwnActivity: (activityId) => del(`/profile/own-activities/${id(activityId)}`),

  // Plan, sessions and workouts
  getWeek: () => get('/plan/week'),
  getNextWeek: () => get('/plan/week?offset=1'),
  getSession: (sessionId) => get(`/sessions/${id(sessionId)}`),
  getSessionResult: (sessionId) => get(`/sessions/${id(sessionId)}/result`),
  getWorkout: (workoutId) => get(`/workouts/${id(workoutId)}`),

  // Gym session logging. A set is { exercise: planned exercise id, set: number, weight, reps }.
  getSessionLog: (sessionId) => get(`/sessions/${id(sessionId)}/log`),
  logSet: (sessionId, set) => post(`/sessions/${id(sessionId)}/sets`, set),
  deleteSet: (sessionId, exerciseId, setNumber) => del(`/sessions/${id(sessionId)}/sets/${id(exerciseId)}/${setNumber}`),
  // swap: { exercise: planned exercise id, name: what was done instead, missing: gym lacks the equipment }
  swapExercise: (sessionId, swap) => post(`/sessions/${id(sessionId)}/swap`, swap),
  // Returns the session result (the same shape as getSessionResult).
  finishSession: (sessionId, { durationSeconds } = {}) => post(`/sessions/${id(sessionId)}/finish`, { durationSeconds }),
  // feel: 'easy' | 'just_right' | 'hard' | 'too_hard' | null
  setSessionFeel: (sessionId, feel) => put(`/sessions/${id(sessionId)}/feel`, { feel }),
  // Discards the running session: logged sets are deleted, nothing is recorded.
  stopSession: (sessionId) => post(`/sessions/${id(sessionId)}/stop`),

  // Same-day check-in: the coach rewrites today's session (AI mode only)
// note: optional detail, e.g. '40 minutes' or 'left calf'. Returns { title, changes, why }.
  submitCheckin: (optionId, note) => post('/checkins', note ? { option: optionId, note } : { option: optionId }),
  // Puts today's session back as planned.
  undoCheckin: () => del('/checkins/today'),

  // Exercise library
  getExercise: (exerciseId) => get(`/exercises/${id(exerciseId)}`),
  getExerciseMedia: (exerciseId) => get(`/exercises/${id(exerciseId)}/media`),
  // Muscles and drawing ids by exercise id, for the given exercises (a session's list).
  getAllExerciseMedia: (ids = []) => get(`/exercises/media${ids.length ? `?ids=${ids.map(id).join(',')}` : ''}`),
  // Library search: { q, muscle, kind } → [{ id, name, kind, primary, equipment, drawing }]
  searchExercises: (query = {}) => get(`/exercises?${new URLSearchParams(query)}`),

  // Activities and own sports
  getActivityWeeks: () => get('/activities/weeks'),
  getActivityProposal: () => get('/activities/proposal'),
  // Confirm-first: the activity is only stored when the proposal is confirmed.
  proposeActivity: (activity) => post('/activities/proposal', activity),
  confirmActivityProposal: () => post('/activities/proposal/confirm'),
  declineActivityProposal: () => post('/activities/proposal/decline'),

  // Progress
  getProgress: () => get('/progress'),
  getProgressGoals: () => get('/progress/goals'),

  // Coach (AI mode only)
  getCoachExtras: () => get('/coach/extras'),
  getCoachView: () => get('/coach/view'),
  sendCoachMessage: (text) => post('/coach/messages', { text }),
  // The Apply / dismiss buttons under a proposal in the chat. Both return { ok, message }.
  confirmCoachProposal: () => post('/coach/proposal/confirm'),
  declineCoachProposal: () => post('/coach/proposal/decline'),

  // Gyms, integrations, AI settings
  getGyms: () => get('/gyms'),
  // The three gym calls return the updated gym list.
  setActiveGym: (gymId) => put(`/gyms/${id(gymId)}/active`),
  markEquipmentMissing: (gymId, item) => post(`/gyms/${id(gymId)}/missing`, { item }),
  readdEquipment: (gymId, item) => del(`/gyms/${id(gymId)}/missing/${id(item)}`),
  getIntegrations: () => get('/integrations'),
  // Garmin personal API key: checked with Garmin, kept on the server. Returns the integrations.
  connectGarmin: (apiKey) => put('/integrations/garmin', { apiKey }),
  disconnectGarmin: () => del('/integrations/garmin'),
  syncGarmin: () => post('/integrations/garmin/sync'),
  getAiProviders: () => get('/ai/providers'),
  testAiProvider: () => post('/ai/providers/test'),
  // { mode: 'ai' | 'manual', provider: 'anthropic' | 'openai_compatible', model, baseUrl }. Never a key: keys live in .env.
  getAiSettings: () => get('/ai/settings'),
  saveAiSettings: (settings) => put('/ai/settings', settings),
};

export const api = USE_SAMPLE_DATA ? (await import('./dev/mock-api.js')).mockApi : httpApi;
