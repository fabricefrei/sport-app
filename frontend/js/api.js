// The only module that talks to the backend: the FastAPI app under /api on the same origin
// (Caddy proxies it). Pages call these functions and never fetch() themselves.
//
// Until the backend endpoints exist, config.js switches the whole app to sample data
// (js/dev/mock-api.js), with the same function names and the same response shapes.
import { USE_SAMPLE_DATA } from './config.js';

export class ApiError extends Error {
  constructor(status, detail) {
    super(`API ${status}: ${detail}`);
    this.status = status;
    this.detail = detail;
  }
}

async function request(method, path, body) {
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !location.hash.startsWith('#/login')) location.hash = '#/login';
  if (!res.ok) throw new ApiError(res.status, await res.text());
  return res.status === 204 ? null : res.json();
}

const get = (path) => request('GET', path);
const post = (path, body = {}) => request('POST', path, body);
const id = (value) => encodeURIComponent(value);

const httpApi = {
  // Profile and availability
  getProfile: () => get('/profile'),
  getAvailability: () => get('/profile/availability'),

  // Plan, sessions and workouts
  getWeek: () => get('/plan/week'),
  getNextWeek: () => get('/plan/week?offset=1'),
  getSession: (sessionId) => get(`/sessions/${id(sessionId)}`),
  getSessionResult: (sessionId) => get(`/sessions/${id(sessionId)}/result`),
  getWorkout: (workoutId) => get(`/workouts/${id(workoutId)}`),

  // Same-day check-in: the coach rewrites today's session (AI mode only)
  submitCheckin: (optionId) => post('/checkins', { option: optionId }),

  // Exercise library
  getExercise: (exerciseId) => get(`/exercises/${id(exerciseId)}`),
  getExerciseMedia: (exerciseId) => get(`/exercises/${id(exerciseId)}/media`),
  getAllExerciseMedia: () => get('/exercises/media'),

  // Activities and own sports
  getActivityWeeks: () => get('/activities/weeks'),
  getActivityProposal: () => get('/activities/proposal'),

  // Progress
  getProgress: () => get('/progress'),
  getProgressGoals: () => get('/progress/goals'),

  // Coach (AI mode only)
  getCoachExtras: () => get('/coach/extras'),
  getCoachView: () => get('/coach/view'),
  sendCoachMessage: (text) => post('/coach/messages', { text }),

  // Gyms, integrations, AI settings
  getGyms: () => get('/gyms'),
  getIntegrations: () => get('/integrations'),
  getAiProviders: () => get('/ai/providers'),
  testAiProvider: () => post('/ai/providers/test'),
};

export const api = USE_SAMPLE_DATA ? (await import('./dev/mock-api.js')).mockApi : httpApi;
