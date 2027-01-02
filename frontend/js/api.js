// The only module that talks to the backend: the FastAPI app under /api on the same origin
// (Caddy proxies it). Pages call these functions and never fetch() themselves.
//
// Write calls return the updated resource where there is one.
import { answered, isDown, isSlow, late, unanswered, watchConnection } from './connection.js';
import { copyLeads, drop, noteSaved, recall, remember } from './phone-copy.js';

export class ApiError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
    this.detail = detail;
  }
}

// A value the backend did not take, in words: which field, and what fits there.
const FITS = {
  string_too_short: () => 'is missing or too short', string_too_long: (c) => `is too long (${c.max_length} characters at most)`,
  greater_than_equal: (c) => `must be ${c.ge} or more`, less_than_equal: (c) => `must be ${c.le} or less`,
  too_long: () => 'has too many entries', too_short: () => 'needs at least one entry', missing: () => 'is missing',
};
function whatIsWrong({ loc = [], type, msg = '', ctx = {} } = {}) {
  if (type === 'value_error') return `${msg.replace('Value error, ', '')}.`; // the backend's own sentence
  const field = loc.filter((x) => typeof x === 'string' && x !== 'body').at(-1);
  if (!field) return 'Something in the request was not valid.';
  const name = field.replace(/([A-Z])/g, ' $1').replaceAll('_', ' ').toLowerCase();
  return `${name[0].toUpperCase()}${name.slice(1)} ${FITS[type]?.(ctx) ?? 'does not look right'}.`;
}

// The backend answers errors as {"detail": "..."}; pages show that text to the user.
async function readableDetail(res) {
  const text = await res.text();
  try {
    const { detail } = JSON.parse(text);
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) return whatIsWrong(detail[0]);
  } catch { /* not JSON */ }
  return text || res.statusText;
}

// `sport:changed` on window: something was saved, so tabs built before show old numbers (js/router.js).
const CHANGES_NOTHING = new Set(['/backup', '/coach/messages', '/ai/providers/test', '/integrations/health/wanted']);
export const sayChanged = () => window.dispatchEvent(new Event('sport:changed'));

async function request(method, path, body, signal) {
  try {
    const text = await ask(method, path, body, signal);
    if (!CHANGES_NOTHING.has(path)) noteSaved();
    const same = SAME_AS.map(([write, read]) => (write.test(`${method} ${path}`) ? path.replace(...read) : null)).find(Boolean);
    if (same) remember(same, text);
    return text ? JSON.parse(text) : null;
  } finally {
    forgetAnswers(path); // also what was asked for while this was on its way
  }
}
// Writes that answer with what a GET would say now: the copy on the phone takes it from there.
const SAME_AS = [
  [/^PUT \/(sessions|workouts)\/[^/]+\/(plan|gym)$/, [/\/[^/]+$/, '']],
  [/^(POST|DELETE) \/sessions\/[^/]+\/(sets|swap)(\/|$)/, [/\/(sets|swap)(\/.*)?$/, '/log']],
  [/^\w+ \/body-weight/, [/\/\d+$/, '']],
];

async function ask(method, path, body, signal) {
  const res = await reach(`/api${path}`, {
    signal,
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && !location.hash.startsWith('#/login')) location.hash = '#/login';
  if (!res.ok) throw new ApiError(res.status, await readableDetail(res));
  if (method !== 'GET' && !CHANGES_NOTHING.has(path)) sayChanged();
  return res.status === 204 ? '' : res.text();
}

// A GET whose answer is also kept on the phone (js/phone-copy.js).
const GIVE_UP_MS = 20000;
async function load(path) {
  const at = Date.now();
  try {
    const text = await ask('GET', path, undefined, AbortSignal.timeout(GIVE_UP_MS)).catch((error) => {
      throw error instanceof ApiError ? error : new ApiError(0, NO_CONNECTION); // it stopped in the middle
    });
    remember(path, text, at);
    return text;
  } catch (error) {
    if (error.status === 404) drop(path);
    throw error;
  }
}
// For js/keep-ready.js: brings the copy up to date without showing anything.
export const loadForLater = load;
// The answer from the phone alone, or null.
export async function lastKnown(path) {
  const copy = await recall(path);
  return copy && JSON.parse(copy.text);
}

// Answers kept for a moment, so that a screen opens without waiting (js/ahead.js asks for them when a link comes into
// view or a finger goes down on it). Every write empties this, and so does a refresh (router.js).
const KEEP_MS = 60000;
const kept = new Map(); // path -> { at, answer (a promise), failed }
const notes = new Set(); // for every screen being built: { answers: path -> the answer it was built from, copies, eager }
let ahead = false;

async function get(path) {
  const mine = [...notes];
  // Only a screen being built takes a kept answer: whoever asks again later wants to know what is new.
  const toKeep = path !== '/plan/job' && (ahead || mine.length > 0);
  const before = toKeep ? kept.get(path) : null;
  if (copyLeads()) { // changes made here wait for the server: only the copy has them
    const copy = await recall(path);
    if (copy && copy.complete !== false) {
      if (toKeep) mine.forEach((note) => { note.answers.set(path, copy.text); note.copies.push({ path, at: copy.at, answer: null }); });
      return JSON.parse(copy.text);
    }
  }
  const waiting = before && !before.failed && Date.now() - before.at < KEEP_MS;
  const answer = waiting ? before.answer : load(path);
  if (!waiting && toKeep) keep(path, answer);
  const { text, copy } = await orCopy(path, answer, { forScreen: toKeep, eager: mine.some((note) => note.eager) });
  if (toKeep) {
    mine.forEach((note) => {
      note.answers.set(path, text);
      if (copy) note.copies.push({ path, at: copy.at, answer });
    });
  }
  return text ? JSON.parse(text) : null;
}
function keep(path, answer) {
  if (kept.size > 60) kept.clear();
  const entry = { at: Date.now(), answer, failed: false };
  answer.catch(() => { entry.failed = true; });
  kept.set(path, entry);
  return answer;
}

// The server's answer, or the copy on the phone: at once for a tab opened after a start (`eager`) or without a
// connection, after a moment for any other screen, and only without a connection for whoever asks outside a screen. The
// router looks at the server's answer when it comes and puts the screen right (`copies`).
const PATIENCE_MS = 1200;
const noAnswer = (error) => [0, 502, 503, 504].includes(error?.status);
async function orCopy(path, answer, { forScreen, eager }) {
  const settled = answer.then((text) => ({ text }), (error) => ({ error }));
  const asked = recall(path);
  let over = false;
  const early = async () => {
    const copy = await asked;
    // A copy from before the last change is only for when there is nothing better.
    const good = copy && !copy.behind && copy.complete !== false;
    if (!copy || !(isDown() || (forScreen && good))) return settled;
    const now = isDown() || isSlow() || (eager && copy.today);
    await new Promise((resolve) => { setTimeout(resolve, now ? 0 : PATIENCE_MS); });
    if (!over && !now) late();
    return { text: copy.text, copy };
  };
  const first = await Promise.race([settled, early()]);
  over = true;
  if (!first.error) return first;
  const copy = noAnswer(first.error) ? await asked : null;
  if (copy) return { text: copy.text, copy };
  throw first.error;
}

export function forgetAnswers(path = '') {
  kept.clear();
  if (!path.startsWith('/sessions')) mediaOf.clear();
}
// Runs calls whose answers are only kept for the screen that needs them next.
export async function askAhead(calls) {
  ahead = true;
  let answers;
  try { answers = calls(); } finally { ahead = false; }
  return answers;
}
// Writes down every answer that `build` asks for: { result, answers: path -> text, copies: [{ path, at, answer }] }, the
// copies being what came from the phone, each with the server's answer still to come. eager: see orCopy.
export async function noteAnswers(build, { eager = false } = {}) {
  const note = { answers: new Map(), copies: [], eager };
  notes.add(note);
  try { return { result: await build(), ...note }; } finally { notes.delete(note); }
}
// Asks the server again for the answers a screen was built from. True when nothing is different; what came is kept for
// building the screen again. Without a connection there is nothing new either.
export async function sameAnswers(answers) {
  if (isDown() || copyLeads()) return true;
  const same = await Promise.all([...answers].map(([path, text]) => keep(path, load(path)).then((now) => now === text, noAnswer)));
  return same.every(Boolean);
}
// The same for the copies of a screen, whose answers are on their way: true, false, or null when none came (or none was asked for).
export async function sameAsCopies(copies, answers) {
  const same = await Promise.all(copies.map(({ path, answer }) => answer && answer.then((now) => now === answers.get(path), (error) => (noAnswer(error) ? null : false))));
  return same.includes(false) ? false : same.includes(null) ? null : true;
}

// Pictures and muscles of exercises do not change while the app is open: each is asked for once.
const LIBRARY = '/exercises?limit=600';
const mediaOf = new Map(); // exercise id -> its answer, null when the library has none
async function mediaFor(ids) {
  const missing = [...new Set(ids)].filter((x) => !mediaOf.has(x));
  let unknown = [];
  for (let i = 0; i < missing.length; i += 60) { // the server answers for 60 at a time
    const some = missing.slice(i, i + 60);
    const found = await get(`/exercises/media?ids=${some.map(id).join(',')}`).catch((error) => { if (error.status !== 0) throw error; return {}; });
    some.forEach((x) => { if (found[x] || !(isDown() || copyLeads())) mediaOf.set(x, found[x] ?? null); else unknown.push(x); });
  }
  // Never opened on this phone and no connection: the main muscles from the library have to do.
  if (unknown.length) unknown = (await lastKnown(LIBRARY) ?? []).filter((x) => unknown.includes(x.id));
  return Object.fromEntries([...ids.filter((x) => mediaOf.get(x)).map((x) => [x, mediaOf.get(x)]),
    ...unknown.map((x) => [x.id, { primary: x.primary, secondary: [] }])]);
}

// Without a connection the library kept on the phone is searched the way the server does: every word is in the name.
async function searchExercises(query = {}) {
  const path = `/exercises?${new URLSearchParams(query)}`;
  const { q = '', kind = '', limit = 40, ...more } = query;
  if (!(q || kind) || Object.keys(more).length) return get(path);
  if (!isDown()) {
    try { return await get(path); } catch (error) { if (error.status !== 0) throw error; }
  }
  const all = await lastKnown(LIBRARY);
  if (!all) throw new ApiError(0, NO_CONNECTION);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter((x) => (!kind || x.kind === kind) && words.every((w) => x.name.toLowerCase().includes(w))).slice(0, limit);
}

// No answer at all (no reception, the server is off, or `signal` gave up) is status 0.
const NO_CONNECTION = 'No connection. Try again when you are back online.';
async function reach(url, options) {
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    unanswered();
    throw new ApiError(0, NO_CONNECTION);
  }
  if (noAnswer(res)) unanswered(); else answered(); // 502 to 504: the proxy answers, the app behind it does not
  return res;
}
watchConnection(() => fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(6000) }).then((res) => res.ok, () => false));

// A file as the raw request body (the backend reads the bytes; no form encoding).
async function upload(path, file) {
  const res = await reach(`/api${path}`, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body: file,
  });
  forgetAnswers();
  if (!res.ok) throw new ApiError(res.status, await readableDetail(res));
  sayChanged();
  return res.json();
}

const post = (path, body = {}, signal = undefined) => request('POST', path, body, signal);
const put = (path, body = {}, signal = undefined) => request('PUT', path, body, signal);
const del = (path, signal = undefined) => request('DELETE', path, undefined, signal);
const id = (value) => encodeURIComponent(value);

export const api = {
  // Sign in
  login: (username, password) => post('/auth/login', { username, password }),
  logout: () => post('/auth/logout'),
  // Sign-up is open only while the app has no account; later accounts are added under Settings › Account.
  getSignupStatus: () => get('/auth/signup'),
  signUp: (username, password, displayName) => post('/auth/signup', { username, password, displayName }),
  getAccounts: () => get('/accounts'),
  updateMyAccount: (changes) => put('/accounts/me', changes),
  changePassword: (currentPassword, newPassword) => post('/accounts/me/password', { currentPassword, newPassword }),
  addAccount: (username, password, displayName) => post('/accounts', { username, password, displayName }),
  deleteAccount: (accountId, password) => post(`/accounts/${id(accountId)}/delete`, { password }),
  getMe: () => get('/auth/me'),
  // Start over: deletes everything planned and logged, keeps the login and settings. Asks for the password again.
  clearMyData: (password) => post('/auth/clear-data', { password }),

  // Profile and availability
  getProfile: () => get('/profile'),
  getProgram: () => get('/program'),
  // The program as the editor needs it, and saving one written by hand (plans its weeks, no AI).
  getProgramDraft: () => get('/program/draft'),
  saveOwnProgram: (body) => put('/program', body),
  // Ready-made plans to read and to start as the own program (no AI).
  getSamplePlans: () => get('/sample-plans'),
  getSamplePlan: (planId) => get(`/sample-plans/${id(planId)}`),
  startSamplePlan: (planId, body) => post(`/sample-plans/${id(planId)}/start`, body),
  // { own: [{ key, name, kind, icon, effort, hidden }], kg, kcal: { key: an hour } }; every change answers the same.
  // sport: { name, kind, effort: 'light' | 'medium' | 'hard', icon }. The list itself is js/utils/sports-list.js.
  getSports: () => get('/sports'),
  addSport: (sport) => post('/sports', sport),
  updateSport: (key, sport) => put(`/sports/${id(key)}`, sport),
  deleteSport: (key) => del(`/sports/${id(key)}`),
  restoreSport: (key) => post(`/sports/${id(key)}/restore`),
  getAvailability: () => get('/profile/availability'),
  // The goal in the user's own words. Returns the profile.
  saveProfile: (statement) => put('/profile', { statement }),
  // days: [{ day: 'Mon', on: true, minutes: 60 }]: minutes is an optional upper limit, 0 = the coach decides.
  saveAvailability: (days) => put('/profile/availability', { days }),
  // kind: 'focus' | 'complaint'. Returns the profile.
  addFocusNote: (kind, text) => post('/profile/focus-notes', { kind, text }),
  dropFocusNote: (noteId) => del(`/profile/focus-notes/${id(noteId)}`),
  // activity: { title, repeat: 'weekly' | 'once', day, time, minutes, intensity, loads }
  addOwnActivity: (activity) => post('/profile/own-activities', activity),
  removeOwnActivity: (activityId) => del(`/profile/own-activities/${id(activityId)}`),

  // Plan, sessions and workouts
  planStillFits: () => post('/plan/still-fits'),
  // offset 0 = this week, 1 = next week, -1 = last week. Carries planned, stale, canPlan, setupDone and job.
  // Not through get(): it belongs to no screen (js/phone-widgets.js).
  getWidget: async () => JSON.parse(await ask('GET', '/widget')),
  getWeek: (offset = 0) => get(`/plan/week${offset ? `?offset=${offset}` : ''}`),
  // The coach plans 'this' week (from today) or the 'next' one, in the background. Returns the job;
  // poll getPlanJob until status is 'done' or 'error'.
  generatePlan: (week = 'this', note = '') => post('/plan/generate', { week, note }),
  // Takes one workout, or one date of an own activity, out of the plan: { id, date, rework }; rework also fits it into the
  // rest of the week, without the coach. Returns { message }; restorePlanned takes it back.
  deletePlanned: (item) => post('/plan/delete', item),
  restorePlanned: (item) => post('/plan/restore', item),
  // The plan changed by hand, without the coach. Each answers { message, undo }; undoChange takes the last one back.
  // { id, to: 'YYYY-MM-DD' in the same week, every: true for every week of the program }
  movePlanned: (move) => post('/plan/move', move),
  setAmounts: (rough) => put('/plan/amounts', rough), // { week: its Monday, amounts: [{ kind, title, n }] }
  // { day: 'Thu', on, workouts: [{ kind, title, to: 'Fri' or null to leave it out }] }
  setTrainingDay: (change) => post('/plan/training-day', change),
  // What was changed in this session goes into the program; exercise: only the swap of that one.
  everyWeek: (sessionId, exercise = null) => post(`/sessions/${id(sessionId)}/every-week`, { exercise }),
  undoChange: (changeId) => post('/plan/undo', { id: changeId }),
  // Days off: { first, last, allow: 'nothing' | 'stretch', dry: only say what would change } -> { changes, message, id }
  getDaysOff: () => get('/plan/days-off'),
  markDaysOff: (range) => post('/plan/days-off', range),
  dropDaysOff: (entryId) => del(`/plan/days-off/${id(entryId)}`),
  // A workout today on top of the plan: { copy_of } or { title, exercises }. Returns { id, detail }.
  trainNow: (what) => post('/plan/train-now', what),
  getPlanJob: () => get('/plan/job'),
  getSession: (sessionId) => get(`/sessions/${id(sessionId)}`),
  getSessionResult: (sessionId) => get(`/sessions/${id(sessionId)}/result`),
  // Change a gym or stretching session before it starts. exercises: [{ id, sets, reps, seconds, weight }] in order;
  // a new id comes from the library. Returns the session as getSession does.
  // Changes that may be made without a connection go through js/outbox.js: change('edit', …) and so on, which calls these.
  // minutes: how long it takes now, left out when that stays.
  editSession: (sessionId, exercises, minutes, signal) => put(`/sessions/${id(sessionId)}/plan`, { exercises, minutes }, signal),
  getWorkout: (workoutId) => get(`/workouts/${id(workoutId)}`),
  // Change an endurance workout before it is done. steps: [{ kind, label, minutes, zone, target }]. Returns the workout.
  editWorkout: (workoutId, steps, signal) => put(`/workouts/${id(workoutId)}/plan`, { steps }, signal),
  // An endurance or stretching session done without a recording. done: { minutes, distanceKm, avgHr } (all optional).
  markWorkoutDone: (sessionId, done = {}, signal = undefined) => post(`/workouts/${id(sessionId)}/done`, done, signal),
  undoWorkoutDone: (sessionId) => del(`/workouts/${id(sessionId)}/done`),

  // Gym session logging. A set is { exercise: planned exercise id, set: number, weight, reps }.
  getSessionLog: (sessionId) => get(`/sessions/${id(sessionId)}/log`),
  // Screens log sets through js/outbox.js, which keeps them while there is no connection.
  logSet: (sessionId, set, signal) => post(`/sessions/${id(sessionId)}/sets`, set, signal),
  deleteSet: (sessionId, exerciseId, setNumber, signal) => del(`/sessions/${id(sessionId)}/sets/${id(exerciseId)}/${setNumber}`, signal),
  // swap: { exercise: planned exercise id, name: what was done instead, missing: gym lacks the equipment }
  setSessionGym: (sessionId, gym) => put(`/sessions/${id(sessionId)}/gym`, { gym }),
  swapExercise: (sessionId, swap, signal) => post(`/sessions/${id(sessionId)}/swap`, swap, signal),
  // Trained without a connection while the plan changed on the server: the session is there again as the phone has it.
  keepSession: (sessionId, session, signal) => post(`/sessions/${id(sessionId)}/keep`, session, signal),
  // Returns the session result (the same shape as getSessionResult).
  // endedSecondsAgo: Finish was tapped without a connection and gets through only now (doneSecondsAgo above is the same).
  finishSession: (sessionId, { durationSeconds, endedSecondsAgo } = {}, signal = undefined) => post(`/sessions/${id(sessionId)}/finish`, { durationSeconds, endedSecondsAgo }, signal),
  // feel: 'easy' | 'just_right' | 'hard' | 'too_hard' | null
  setSessionFeel: (sessionId, feel, signal) => put(`/sessions/${id(sessionId)}/feel`, { feel }, signal),
  // Sets or exercises of a finished session were corrected, and the user is through with it: the next weights follow.
  sessionCorrected: (sessionId, signal) => post(`/sessions/${id(sessionId)}/corrected`, {}, signal),
  // Discards the running session: logged sets are deleted, nothing is recorded.
  stopSession: (sessionId, signal) => post(`/sessions/${id(sessionId)}/stop`, {}, signal),

  // Exercise library
  getExercise: (exerciseId) => get(`/exercises/${id(exerciseId)}`),
  getExerciseMedia: (exerciseId) => get(`/exercises/${id(exerciseId)}/media`),
  // Muscles and video by exercise id, for the given exercises (a session's list).
  getAllExerciseMedia: (ids) => mediaFor(ids),
  // Library search: { q, muscle, kind } → [{ id, name, kind, primary, equipment, video }]
  searchExercises,
  // What to do instead of an exercise of this session, the closest first, with equipment its gym has: rows as above
  getSwaps: (sessionId, exerciseId) => get(`/sessions/${id(sessionId)}/swaps/${id(exerciseId)}`),
  // Own exercises (only this account sees them): { name, category, logging, sides, pattern, equipment, primary,
  // secondary, what, how }. Deleting one that is in a plan or a log hides it instead.
  createExercise: (body) => post('/exercises', body),
  updateExercise: (exerciseId, body) => put(`/exercises/${id(exerciseId)}`, body),
  deleteExercise: (exerciseId) => del(`/exercises/${id(exerciseId)}`),
  // Exercises the library lacks: { admin, items: [{ key, name, from, by, note, equipment, times, last }] }. The first
  // account gets everyone's (asked for, added for themselves, logged by name in a swap), others what they asked for.
  // Adding and removing answer the same. The export is the list for data/seed, first account only.
  getExerciseRequests: () => get('/exercises/requests'),
  addExerciseRequest: (name, note) => post('/exercises/requests', { name, note }),
  removeExerciseRequest: (key) => post('/exercises/requests/remove', { key }),
  exportExerciseRequests: () => get('/exercises/requests/export'),

  // Activities and own sports
  // Two weeks, newest first; back: how many weeks ago the newer one of them is.
  getActivityWeeks: (back = 0) => get(`/activities/weeks${back ? `?back=${back}` : ''}`),
  // One thing that was done: { id, title, kind, sport, sportName, date, minutes, distanceKm, avgHr, intensity, recorded, can },
  // `can`: which of these can be corrected. editActivity takes only what changes and answers the same.
  getActivity: (activityId) => get(`/activities/${id(activityId)}`),
  editActivity: (activityId, changes) => put(`/activities/${id(activityId)}`, changes),
  // A recording from a watch or bike computer (.fit, or a .zip holding one). Returns { title, minutes, matched, message }.
  uploadActivityFile: (file) => upload('/activities/upload', file),
  // Weekly habits seen in the recordings: [{ title, kind, sport, day, time, minutes, times, seen }]
  getActivitySuggestions: () => get('/activities/suggestions'),

  // Progress
  getProgress: () => get('/progress'),
  getProgressGoals: () => get('/progress/goals'),
  // Body weight, optional: { latest: { kg, date, label, change } | null, entries: [{ id, date, label, kg, source }] }
  // newest first, one entry per day. Every write returns that same shape.
  getHeartRate: () => get('/heart-rate'), // { zones: floors of zone 1-5 or [], max, from: garmin | you | age | '' }
  saveHeartRate: (what) => put('/heart-rate', what), // { max } or { age }
  getBodyWeight: () => get('/body-weight'),
  addBodyWeight: (entry, signal) => post('/body-weight', entry, signal), // { kg, date? } (today when no date)
  updateBodyWeight: (entryId, entry) => put(`/body-weight/${id(entryId)}`, entry),
  deleteBodyWeight: (entryId) => del(`/body-weight/${id(entryId)}`),
  deleteActivity: (activityId) => del(`/activities/${id(activityId)}`),
  // Trained without a watch: { title, date, time, minutes, distanceKm, intensity }. Returns { id, message }.
  logActivity: (done) => post('/activities/log', done),


  // Coach (AI mode only)
  getCoachExtras: () => get('/coach/extras'),
  getCoachView: () => get('/coach/view'),
  // The conversation so far, oldest first: [{ from: 'you' | 'claude', text, proposal?, changes?, approach? }]
  getCoachMessages: () => get('/coach/messages'),
  // Returns { from, text, proposal? | changes? | approach?, job? }: job when an approach was agreed and the week is being planned.
  sendCoachMessage: (text) => post('/coach/messages', { text }),
  // Before planning: the coach reads the goal and days and suggests a weekly structure with reasons.
  // Returns { from, text, approach: { summary, understood, week: [{ kind, label, times, minutes, detail, why }], questions } }.
  proposeApproach: () => post('/coach/approach'),
  // The Apply / dismiss buttons under a proposal in the chat. Both return { ok, message }, plus job after an agreed approach.
  confirmCoachProposal: () => post('/coach/proposal/confirm'),
  // Right after Apply (`canUndo` in its answer): a week change or an own activity is taken back.
  undoCoachProposal: () => post('/coach/proposal/undo'),
  declineCoachProposal: () => post('/coach/proposal/decline'),

  // Gyms, integrations, AI settings
  getGyms: () => get('/gyms'),
  // All gym calls return the updated gym list.
  addGym: (name, note = '') => post('/gyms', { name, note }),
  // change: { name, note, missing: everything it does not have }; what is left out stays
  changeGym: (gymId, change) => put(`/gyms/${id(gymId)}`, change),
  removeGym: (gymId) => del(`/gyms/${id(gymId)}`),
  setActiveGym: (gymId) => put(`/gyms/${id(gymId)}/active`),
  markEquipmentMissing: (gymId, item) => post(`/gyms/${id(gymId)}/missing`, { item }),
  readdEquipment: (gymId, item) => del(`/gyms/${id(gymId)}/missing/${id(item)}`),
  // { admin, last: { name, at, kB } | null, count, oldest, late, error, kept: [{ name, at, before }] }; making one
  // answers the same. `before` says what a kept one was made before (update, restore), null for the nightly ones. The files
  // themselves are loaded by the Android app or the browser (components/phone-backup.js).
  getBackup: () => get('/backup'),
  makeBackup: () => post('/backup'),
  // Both replace everything in the app, for every account, and sign everybody out. looking only says what is in a file:
  // { at, accounts, activities, sets }
  lookIntoBackup: (file) => upload('/backup/import?look=true', file),
  importBackup: (file) => upload('/backup/import', file),
  putBackupBack: (name) => post(`/backup/files/${id(name)}/restore`),
  getIntegrations: () => get('/integrations'),
  // Garmin personal API key: checked with Garmin, kept on the server. Returns the integrations.
  connectGarmin: (apiKey) => put('/integrations/garmin', { apiKey }),
  disconnectGarmin: () => del('/integrations/garmin'),
  syncGarmin: () => post('/integrations/garmin/sync'),
  // Health Connect (js/components/health-sync.js). Connecting and disconnecting return the integrations.
  connectHealth: () => put('/integrations/health'),
  disconnectHealth: () => del('/integrations/health'),
  // sessions: [{ id, type, start, end }] on the phone → { ids } the app does not have yet; 409 when not connected.
  getWantedFromHealth: (sessions) => post('/integrations/health/wanted', { sessions }),
  getHealthExport: () => get('/integrations/health/export'),
  shareWorkout: (id, share, rule = null) => put(`/integrations/health/export/${id}`, { share, rule }),
  setShareRule: (kind, rule) => put('/integrations/health/export/rules', { kind, rule }),
  importFromHealth: (session) => post('/integrations/health/sessions', session),
  // Access keys for the MCP server (an AI app the user runs). [{ id, name, created, lastUsed }]; a key itself is
  // returned once, by addMcpKey: { key, keys }.
  getMcpKeys: () => get('/mcp/keys'),
  addMcpKey: (name) => post('/mcp/keys', { name }),
  removeMcpKey: (keyId) => del(`/mcp/keys/${id(keyId)}`),
  getAiProviders: () => get('/ai/providers'),
  testAiProvider: () => post('/ai/providers/test'),
  // { mode: 'ai' | 'manual', provider: 'anthropic' | 'openai_compatible', model, baseUrl }. Never a key: keys live in .env.
  getAiSettings: () => get('/ai/settings'),
  saveAiSettings: (settings) => put('/ai/settings', settings),
};

