// What is changed on the phone waits here until the server has it, so a gym without reception loses nothing (sets since
// 2026-12-22, the rest since 2026-12-24). A ticked set is written down first and then sent. Any other change goes to the
// server at once; only without a connection it is written down here and into the copy on the phone (js/phone-copy.js),
// so every screen shows it. Later all is sent in the order it was made. Until then that copy is ahead of the server:
// screens read it and nothing else.
// A change that waits longer says how long ago it was made. Sent twice it is still one change on the server.
import { ApiError, api, loadForLater, sayChanged } from './api.js';
import { getActive } from './active-session.js';
import { isDown } from './connection.js';
import { changeCopy, changeWeeks, isoDay, lead, noteSaved, putCopy, readCopy } from './phone-copy.js';
import { planBody } from './components/exercise-picker.js';
import { showToast } from './components/toast.js';

const QUEUE = 'sport-app-set-queue'; // key -> what waits; the name is from when it held only sets
const RETRY_MS = 8000;
const LEFT_FOR = 12000; // a request that hangs this long counts as no connection

const read = () => { try { return JSON.parse(localStorage.getItem(QUEUE)) ?? {}; } catch { return {}; } };
const write = (value) => {
  if (Object.keys(value).length) localStorage.setItem(QUEUE, JSON.stringify(value));
  else localStorage.removeItem(QUEUE);
};
const kindOf = (item) => item.kind ?? 'set';
const items = () => Object.entries(read()).sort(([, a], [, b]) => a.stamp - b.stamp);
const isChange = (item) => kindOf(item) !== 'set';

// No answer from the server (offline, or the proxy cannot reach it), unlike an answer that says no.
export const isOffline = (error) => [0, 502, 503, 504].includes(error?.status);

let stamp = 0;
let trouble = false; // the last try found no connection
let running = null;
let timer = null;
const refused = new Map(); // key of a set -> the server's no, until its caller has seen it

// `sport:sets` on window: something waits, or nothing does any more.
const say = () => window.dispatchEvent(new CustomEvent('sport:sets', { detail: { waiting: waiting() } }));
// True while something waits here because there is no connection.
export const waiting = () => trouble && Object.keys(read()).length > 0;
// How many changes wait, a session's sets not counted.
export const changesWaiting = () => Object.values(read()).filter(isChange).length;
const waitsFor = (session, kinds) => Object.values(read()).some((x) => x.session === session && kinds.includes(kindOf(x)));

function put(key, item) {
  stamp = Math.max(stamp + 1, Date.now());
  write({ ...read(), [key]: { ...item, stamp } });
}

// ---- sets ----------------------------------------------------------------------------------------------
// Writes the set down at once; the promise ends when the server has it or it waits here, and rejects only when the
// server refuses it. value: { weight, reps }, or null to take the set back.
export async function saveSet(session, exercise, set, value) {
  const key = [session, exercise, set].join('|');
  refused.delete(key);
  put(key, { session, exercise, set, value });
  if (trouble) say();
  await sendAll();
  const no = refused.get(key);
  if (!no) return;
  refused.delete(key);
  throw no;
}

// The server's log with what still waits here on top.
export function withWaiting(session, log) {
  const mine = Object.values(read()).filter((x) => x.session === session && !isChange(x));
  if (!mine.length) return log;
  const rest = log.sets.filter((s) => !mine.some((x) => x.exercise === s.exercise && x.set === s.set));
  return { ...log, sets: [...rest, ...mine.filter((x) => x.value).map((x) => ({ exercise: x.exercise, set: x.set, ...x.value,
    done: doneAs(log, x) }))] };
}

// Which exercise a waiting set was: one swapped only after it was ticked does not change it.
function doneAs(log, set) {
  const swaps = items().map(([, x]) => x).filter((x) => x.kind === 'swap' && x.session === set.session && x.exercise === set.exercise);
  if (swaps.some((x) => x.stamp > set.stamp)) {
    const before = swaps.filter((x) => x.stamp < set.stamp).at(-1);
    return before ? before.row?.id ?? null : set.exercise;
  }
  const swapped = log.swapped?.[set.exercise];
  return swapped ? swapped.id : set.exercise;
}

// The session was stopped: what was trained in it is not sent any more.
export function dropSets(session) {
  write(Object.fromEntries(items().filter(([, x]) => x.session !== session || !['set', 'swap'].includes(kindOf(x)))));
}

// ---- changes -------------------------------------------------------------------------------------------
const secondsSince = (at) => Math.max(0, Math.round((Date.now() - at) / 1000));
const planOf = (list) => JSON.stringify(list.map((x) => [x.id ?? x.label, x.targets?.length ?? x.sets, x.targets?.map((t) => t.reps) ?? x.reps, x.seconds, x.minutes, x.zone,
  ...(x.superset ? [x.superset] : [])]));

// send: gives it to the server and returns the answer. here: writes it into the copy on the phone and returns what the
// server would have answered. key: a later change with the same key takes the place of the one that waits.
const KINDS = {
  set: { send: (x, signal) => (x.value ? api.logSet(x.session, { exercise: x.exercise, set: x.set, ...x.value }, signal)
    : api.deleteSet(x.session, x.exercise, x.set, signal)) },
  // { session, seconds: how long it took, or undefined }
  finish: {
    key: (x) => `finish|${x.session}`,
    send: (x, signal) => api.finishSession(x.session, { durationSeconds: x.seconds, endedSecondsAgo: secondsSince(x.at) }, signal),
    here: finishHere,
  },
  // { session, feel }
  feel: { key: (x) => `feel|${x.session}`, send: (x, signal) => api.setSessionFeel(x.session, x.feel, signal), here: async () => ({}) },
  // { session, known: { minutes, distanceKm, avgHr } }: an endurance workout ticked off
  done: {
    key: (x) => `done|${x.session}`,
    send: (x, signal) => api.markWorkoutDone(x.session, { ...x.known, doneSecondsAgo: secondsSince(x.at) }, signal),
    here: doneHere,
  },
  // { session, exercise, name, missing, row: the library's entry, or undefined for one typed by name }
  swap: { send: (x, signal) => api.swapExercise(x.session, { exercise: x.exercise, name: x.name, missing: x.missing }, signal), here: swapHere },
  // { session, exercises: as the screen has them, minutes: how long it takes now, or undefined }
  edit: {
    merge: true,
    send: async (x, signal) => { await stillAsKnown(x, `/sessions/${encodeURIComponent(x.session)}`, 'exercises'); return api.editSession(x.session, planBody(x.exercises), x.minutes, signal); },
    here: editHere,
  },
  // { session, steps }
  steps: {
    merge: true,
    send: async (x, signal) => { await stillAsKnown(x, `/workouts/${encodeURIComponent(x.session)}`, 'steps'); return api.editWorkout(x.session, x.steps, signal); },
    here: stepsHere,
  },
  // { session }: its sets or exercises were corrected after the finish, and that is done now
  corrected: {
    key: (x) => `corrected|${x.session}`,
    send: (x, signal) => api.sessionCorrected(x.session, signal).catch((error) => { if (error?.status !== 404) throw error; }),
    here: async () => ({}),
  },
  // { session }: discards what was trained; a session that is finished or gone needs nothing
  stop: {
    key: (x) => `stop|${x.session}`,
    send: (x, signal) => api.stopSession(x.session, signal).catch((error) => { if (![404, 409].includes(error?.status)) throw error; }),
    here: stopHere,
  },
  // { kg, date }
  weight: { key: (x) => `weight|${x.date}`, send: (x, signal) => api.addBodyWeight({ kg: x.kg, date: x.date }, signal), here: weightHere },
};

// Makes a change: on the server, or here when it does not answer. Returns the server's answer or the same from here;
// rejects when the server refuses it.
export async function change(kind, data) {
  const item = { kind, at: Date.now(), ...data };
  if (!isDown() && await sendAll()) {
    try {
      return await KINDS[kind].send(item, AbortSignal.timeout(LEFT_FOR));
    } catch (error) {
      if (!isOffline(error)) throw error;
    }
  }
  lead(true); // from now on nothing the server said before may take the place of the copy
  const { answer = null, ...more } = await KINDS[kind].here(item);
  keep({ ...item, ...more });
  trouble = true;
  later();
  sayChanged();
  say();
  return answer;
}

function keep(item) {
  const { key, merge } = KINDS[item.kind];
  if (merge) {
    // The newest version goes where the first one stands, so sets of an exercise it added come after it; not when
    // something of this session came in between.
    const last = items().filter(([, x]) => x.session === item.session).at(-1);
    if (last && last[1].kind === item.kind) {
      write({ ...read(), [last[0]]: { ...item, minutes: item.minutes ?? last[1].minutes, base: last[1].base, stamp: last[1].stamp } });
      return;
    }
  }
  put(key?.(item) ?? `${item.kind}|${item.session}|${Date.now()}`, item);
}

// "Not done" for a workout ticked off here that the server has not heard of. False: it has to be asked.
export async function takeBackDone(session) {
  await running;
  const key = KINDS.done.key({ session });
  const { [key]: item, ...rest } = read();
  if (!item) return false;
  write(rest);
  const path = `/workouts/${encodeURIComponent(session)}`;
  await changeCopy(path, ({ actual: _, byHand: _b, plannedDay, ...w }) => ({ ...w, status: 'planned', day: plannedDay ?? w.day }));
  if (item.from) await changeWeeks((days) => { removeItem(days, session); days.get(item.from.day)?.sessions.splice(item.from.at, 0, item.from.item); });
  if (!changesWaiting()) settled([]);
  else sayChanged();
  say();
  return true;
}

// ---- what a change does to the copy --------------------------------------------------------------------
const logOf = (session) => `/sessions/${encodeURIComponent(session)}/log`;

function removeItem(days, session) {
  for (const [day, { sessions }] of days) {
    const at = sessions.findIndex((s) => s.id === session && !s.movedTo);
    if (at >= 0) return { day, at, item: sessions.splice(at, 1)[0] };
  }
  return null;
}
// The session stands as done on `day`, or on its own day when that is earlier and `late` is false. Returns where it was.
async function doneInWeek(session, day, { detail, minutes, late = true }) {
  let from = null;
  await changeWeeks((days) => {
    from = removeItem(days, session);
    if (!from) return;
    const to = !late && from.day < day ? from.day : day;
    const list = (days.get(to) ?? days.get(from.day)).sessions;
    list.splice(to === from.day ? from.at : list.length, 0, { ...from.item, status: 'done', ...(detail ? { detail } : {}), ...(minutes ? { minutes } : {}) });
  });
  return from;
}

const dayText = (at) => { const d = new Date(at); return `${d.toLocaleDateString('en-GB', { weekday: 'long' })} ${d.getDate()} ${d.toLocaleDateString('en-US', { month: 'short' })}`; };

async function finishHere({ session: id, seconds, at }) {
  const session = await changeCopy(`/sessions/${encodeURIComponent(id)}`, (s) => ({ ...s, status: 'done' }));
  if (!session) throw new ApiError(0, 'No connection. Try again when you are back online.');
  const isGym = session.kind === 'strength';
  const length = seconds ?? session.minutes * 60;
  const from = await doneInWeek(id, isoDay(new Date(at - length * 1000)), { detail: isGym ? 'done' : 'session' });
  const log = withWaiting(id, await readCopy(logOf(id)) ?? { sets: [] });
  const kg = log.sets.reduce((sum, s) => sum + (s.weight || 0) * (s.reps || 0), 0);
  const answer = { when: [dayText(at), session.gym].filter(Boolean).join(' · '), duration: `${Math.round(length / 60)} min`,
    volume: `${(kg / 1000).toFixed(1)} t`, highlights: [], coachNote: '' };
  await putCopy(`/sessions/${encodeURIComponent(id)}/result`, answer);
  return { answer, from };
}

async function doneHere({ session: id, known, at }) {
  const workout = await changeCopy(`/workouts/${encodeURIComponent(id)}`, (w) => {
    const minutes = known.minutes ?? w.minutes;
    const stats = [known.distanceKm != null && ['Distance', `${known.distanceKm.toFixed(1)} km`],
      ['Time', minutes >= 60 ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}` : `${minutes}:00`],
      known.avgHr && ['Avg heart rate', String(known.avgHr)]].filter(Boolean).map(([label, value]) => ({ label, value }));
    return { ...w, status: 'done', byHand: true, actual: { stats, coach: '', hr: [], intervals: [] } };
  });
  if (!workout) throw new ApiError(0, 'No connection. Try again when you are back online.');
  const from = await doneInWeek(id, isoDay(new Date(at)), { late: false });
  if (from?.day > isoDay(new Date(at))) await changeCopy(`/workouts/${encodeURIComponent(id)}`, (w) => ({ ...w, day: dayText(at), plannedDay: w.day }));
  return { from };
}

async function swapHere({ session, exercise, name, row }) {
  const seconds = row?.logging === 'seconds' ? 30 : null;
  // Corrected after the finish: the sets logged already were the other exercise too, as on the server.
  const over = (await readCopy(`/sessions/${encodeURIComponent(session)}`))?.status === 'done';
  await changeCopy(logOf(session), (log) => ({
    ...log, sets: over ? log.sets.map((s) => (s.exercise === exercise ? { ...s, done: row?.id ?? null } : s)) : log.sets, swaps: { ...log.swaps, [exercise]: name },
    swapped: { ...log.swapped, [exercise]: { id: row?.id ?? null, name, load: row ? row.load ?? 'free' : 'free', seconds, sides: row?.sides, weight: null } },
  }), { sets: [], swaps: {}, swapped: {} });
  return {};
}

// One that began empty goes from the week too, as on the server.
async function stopHere({ session }) {
  await changeCopy(logOf(session), () => ({ sets: [], swaps: {}, swapped: {} }));
  if ((await readCopy(`/sessions/${encodeURIComponent(session)}`))?.unplanned) await changeWeeks((days) => { removeItem(days, session); });
  return {};
}

async function editHere({ session, exercises, minutes }) {
  let base;
  const answer = await changeCopy(`/sessions/${encodeURIComponent(session)}`, (s) => {
    base = planOf(s.exercises);
    return { ...s, minutes: minutes ?? s.minutes, exercises: exercises.map((x) => (x.seconds ? { ...x, hold: `${x.sets} × ${x.seconds} s` } : x)) };
  });
  if (!answer) throw new ApiError(0, 'No connection. Try again when you are back online.');
  if (minutes) await minutesInWeek(session, minutes);
  return { answer, base, title: answer.title };
}

const minutesInWeek = (session, minutes) => changeWeeks((days) => {
  days.forEach((day) => { day.sessions = day.sessions.map((s) => (s.id === session ? { ...s, minutes } : s)); });
});

async function stepsHere({ session, steps }) {
  let base;
  const minutes = steps.reduce((sum, s) => sum + s.minutes, 0);
  const answer = await changeCopy(`/workouts/${encodeURIComponent(session)}`, (w) => { base = planOf(w.steps); return { ...w, steps, minutes }; });
  if (!answer) throw new ApiError(0, 'No connection. Try again when you are back online.');
  await minutesInWeek(session, minutes);
  return { answer, base, title: answer.title };
}

async function weightHere({ kg, date }) {
  const [y, m, d] = date.split('-').map(Number);
  const label = `${d} ${new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short' })}`;
  const answer = await changeCopy('/body-weight', (view) => {
    const entries = [...view.entries.filter((e) => e.date !== date), { id: `new-${date}`, date, label, kg, source: 'manual' }]
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    const [now, first] = [entries[0], entries.at(-1)];
    const diff = Math.round((now.kg - first.kg) * 10) / 10;
    return { entries, latest: { kg: now.kg, date: now.date, label: now.label,
      change: entries.length > 1 ? `${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${Math.abs(diff)} kg since ${first.label}` : '' } };
  }, { latest: null, entries: [] });
  return { answer };
}

// ---- sending ---------------------------------------------------------------------------------------------
// The plan of a session not trained yet changed on the server since the phone last saw it: the server's plan stays.
async function stillAsKnown(item, path, what) {
  if (item.base === undefined || waitsFor(item.session, ['set', 'finish', 'done']) || getActive()?.id === item.session) return;
  const now = planOf(JSON.parse(await loadForLater(path))[what]);
  if (now === item.base || now === planOf(item[what])) return;
  throw Object.assign(new ApiError(409, `The plan of “${item.title}” changed meanwhile, so your change to it was not taken over.`), { whole: true });
}

// Trained here, but the session is gone from the server's plan or holds other exercises: it is put back as it was done.
async function putBack(id, signal) {
  const isWorkout = waitsFor(id, ['done']);
  const known = await readCopy(`/${isWorkout ? 'workouts' : 'sessions'}/${encodeURIComponent(id)}`);
  if (!known) return false;
  let date = Object.values(read()).find((x) => x.session === id && x.from)?.from.day;
  if (!date) await changeWeeks((days) => { date = [...days].find(([, day]) => day.sessions.some((s) => s.id === id))?.[0]; });
  if (!date) return false;
  await api.keepSession(id, { date, kind: known.kind ?? 'endurance', title: known.title, minutes: known.minutes, sport: known.sport ?? '',
    exercises: isWorkout ? [] : planBody(known.exercises),
    steps: isWorkout ? known.steps.map(({ kind, label, minutes, zone, target }) => ({ kind, label: label ?? '', minutes, zone, target: target ?? '' })) : [] }, signal);
  return true;
}

// Sends what waits, one after the other. Resolves with true when nothing is left.
export function sendAll() {
  running ??= send().finally(() => { running = null; });
  return running;
}

const later = () => { clearTimeout(timer); timer = setTimeout(sendAll, RETRY_MS); };

async function send() {
  clearTimeout(timer);
  const problems = [];
  const back = new Set(); // sessions put back in this run: once each
  let sent = 0;
  for (;;) {
    const [key, item] = items()[0] ?? [];
    if (!key) break;
    const kind = kindOf(item);
    try {
      await KINDS[kind].send(item, AbortSignal.timeout(LEFT_FOR));
      if (isChange(item)) sent += 1;
    } catch (error) {
      let no = error;
      if (error?.status === 404 && ['set', 'swap', 'finish', 'done'].includes(kind) && !back.has(item.session)) {
        back.add(item.session);
        try { if (await putBack(item.session, AbortSignal.timeout(LEFT_FOR))) continue; } catch (failed) { if (isOffline(failed)) no = failed; }
      }
      if (isOffline(no) || no?.status === 401) {
        trouble = true;
        later();
        say();
        return false;
      }
      if (kind === 'set') refused.set(key, no);
      if (isChange(item) || trouble) problems.push(no.whole ? no.message : `One ${kind === 'set' ? 'set' : 'change'} could not be saved: ${no.message}`); // its screen may be gone by now
    }
    const queue = read();
    if (queue[key]?.stamp === item.stamp) { delete queue[key]; write(queue); } // changed meanwhile: sent again
  }
  trouble = false;
  if (sent || problems.length) settled(problems, sent);
  say();
  return true;
}

// Nothing waits any more: the server is what counts again, and the screen in view asks it.
function settled(problems, sent = 0) {
  lead(false);
  noteSaved();
  sayChanged();
  window.dispatchEvent(new CustomEvent('sport:sent', { detail: { refused: problems.length > 0 } }));
  if (problems.length) showToast(problems.length > 1 ? `${problems[0]} ${problems.length - 1} more could not be saved either.` : problems[0]);
  else if (sent) showToast(sent > 1 ? `Online again. ${sent} changes are saved.` : 'Online again. Your change is saved.');
}

// Someone else signs in on this phone: nothing of the person before may reach their account.
export function setsBelongTo(username) {
  const owner = localStorage.getItem(`${QUEUE}-owner`);
  if (owner !== null && owner !== username) { write({}); lead(false); }
  localStorage.setItem(`${QUEUE}-owner`, username);
}

export function initOutbox() {
  localStorage.removeItem('sport-app-session-copy'); // before 2026-12-24
  const go = () => { if (Object.keys(read()).length) sendAll(); };
  if (changesWaiting()) { lead(true); trouble = true; }
  window.addEventListener('sport:connection', () => { if (!isDown()) go(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) go(); });
  go();
}
