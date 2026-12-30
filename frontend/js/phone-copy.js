// The last answer to every question a screen asks, kept on the phone (2026-12-24, agreed with the owner): the app opens
// with it at once and works without a connection. The server stays the home of the data; this is only a copy, in this
// app's own storage (IndexedDB), and it is deleted on signing out or when someone else signs in.
// js/api.js writes and reads it; screens do not notice. A week's answer says which day is today, so a copy from another
// day is put right (`asOfToday`).
const NOT_KEPT = /^\/(backup|plan\/job|mcp\/|accounts|auth\/signup|integrations\/|health|exercises\/requests|exercises\?(?!limit=600$))/;
const KEEP_DAYS = 45;
const CHANGED = 'sport-app-changed-at'; // when something was last saved: older copies may show the state before
const OWNER = 'sport-app-copy-owner';
const DAY_MS = 86400000;

const two = (n) => String(n).padStart(2, '0');
export const isoDay = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const plusDays = (date, n) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + n);
const fromIso = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const monday = (date = new Date()) => plusDays(date, -((date.getDay() + 6) % 7));

// ---- storage ------------------------------------------------------------------------------------------
let opening = null;
function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('sport-app-copy', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('answers', { keyPath: 'key' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opening;
}
// Runs `job(store)`; the result of the request it returns, or null when the storage is blocked or full.
async function use(mode, job) {
  try {
    const db = await open();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('answers', mode);
      const request = job(tx.objectStore('answers'));
      tx.oncomplete = () => resolve(request?.result ?? null);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } catch { return null; }
}
const getOne = (key) => use('readonly', (store) => store.get(key));
const putAll = (entries) => use('readwrite', (store) => { entries.forEach((entry) => store.put(entry)); });

// ---- what is kept under which name --------------------------------------------------------------------
const WEEK = /^\/plan\/week(?:\?offset=(-?\d+))?$/;
const MEDIA = /^\/exercises\/media\?ids=(.+)$/;
const weekKey = (start) => `/plan/week@${start}`;

let writes = 0; // counts up when everything is forgotten: an answer that was on its way then is not kept

export async function remember(path, text, at = Date.now()) {
  if (NOT_KEPT.test(path) || !text || leading) return;
  const entry = (key, value) => ({ key, text: value, at, day: isoDay(new Date(at)) });
  const mine = writes;
  let entries;
  if (WEEK.test(path)) entries = [entry(weekKey(JSON.parse(text).weekStart), text)];
  // Asked for in ever other groups: each exercise is kept by itself.
  else if (MEDIA.test(path)) entries = Object.entries(JSON.parse(text)).map(([id, media]) => entry(`media:${id}`, JSON.stringify(media)));
  else entries = [entry(path, text)];
  if (mine === writes) await putAll(entries);
}

// The copy of an answer: { text, at, today (made today), behind (something was saved since) }, or null.
export async function recall(path) {
  if (NOT_KEPT.test(path)) return null;
  const today = isoDay(new Date());
  const say = (found, text = found.text) => ({ text, at: found.at, today: found.day === today, behind: found.at < changedAt() });
  const media = MEDIA.exec(path);
  if (media) {
    const found = (await Promise.all(media[1].split(',').map((id) => getOne(`media:${decodeURIComponent(id)}`)))).filter(Boolean);
    if (!found.length) return null;
    const text = `{${found.map((x) => `${JSON.stringify(x.key.slice(6))}:${x.text}`).join()}}`;
    return { ...say(found.reduce((a, b) => (a.at < b.at ? a : b)), text), complete: found.length === media[1].split(',').length };
  }
  const week = WEEK.exec(path);
  if (!week) { const found = await getOne(path); return found && say(found); }
  const offset = Number(week[1] ?? 0);
  const found = await getOne(weekKey(isoDay(plusDays(monday(), offset * 7))));
  return found && say(found, found.day === today ? found.text : JSON.stringify(asOfToday(JSON.parse(found.text), offset)));
}

// open: without fixed days, the workouts still to do
const countOf = (days, open = []) => {
  const counted = [...days.flatMap((d) => d.sessions), ...open].filter((s) => s.status !== 'skipped');
  return { done: counted.filter((s) => s.status === 'done').length, total: counted.length };
};

// A week as the server would tell it today, from an answer of another day: which day is today, what lies behind it.
export function asOfToday(week, offset, now = new Date()) {
  const today = isoDay(now);
  const start = fromIso(week.weekStart);
  const days = week.days.map((day, i) => {
    const date = isoDay(plusDays(start, i));
    const { today: _, ...rest } = day;
    return {
      ...rest,
      ...(date === today ? { today: true } : {}),
      sessions: day.sessions.map((s) => {
        if (s.fixed) return { ...s, status: date < today ? 'done' : date === today ? 'today' : 'planned' };
        return ['today', 'planned'].includes(s.status) ? { ...s, status: date === today ? 'today' : 'planned' } : s;
      }),
    };
  });
  const since = Math.max(0, week.offset - offset); // weeks that have passed since the answer
  return {
    ...week, days, offset, count: countOf(days, week.open),
    ...(week.open ? { open: week.open.map((s) => ({ ...s, date: !offset && s.date < today ? today : s.date })) } : {}),
    ahead: Math.max(0, (week.ahead ?? 0) - since), behind: (week.behind ?? 0) + since,
    job: week.job?.status === 'running' ? null : week.job, // it has ended long ago
  };
}

export const drop = (path) => (leading ? null : use('readwrite', (store) => store.delete(path)));

// ---- changes made here (js/outbox.js) -----------------------------------------------------------------
// While some wait for the server, the copy holds more than the server knows: screens read only it, and no answer of the
// server takes its place.
let leading = false;
export const copyLeads = () => leading;
export function lead(on) {
  if (on && !leading) writes += 1;
  leading = on;
}
export async function readCopy(path) {
  const found = await getOne(path);
  return found && JSON.parse(found.text);
}
export const putCopy = (path, data) => putAll([{ key: path, text: JSON.stringify(data), at: Date.now(), day: isoDay(new Date()) }]);
// fn(what the copy says) returns what it says from now on; its age stays. Null when there is no copy and no `empty` one.
export async function changeCopy(path, fn, empty = null) {
  const found = await getOne(path);
  if (!found && !empty) return null;
  const data = fn(found ? JSON.parse(found.text) : empty);
  if (found) await putAll([{ ...found, text: JSON.stringify(data) }]);
  else await putCopy(path, data);
  return data;
}
// fn(days: date -> { sessions }) changes the days of all weeks kept here in place. Without fixed days what is still open is
// one more entry per week, `open-<Monday>`.
export async function changeWeeks(fn) {
  const found = await use('readonly', (store) => store.getAll(IDBKeyRange.bound(weekKey(''), weekKey('~')))) ?? [];
  const weeks = found.map((entry) => ({ entry, week: JSON.parse(entry.text) }));
  const lists = weeks.filter(({ week }) => week.open).map(({ week }) => [`open-${week.weekStart}`, { sessions: week.open, week }]);
  fn(new Map([...weeks.flatMap(({ week }) => week.days.map((day, i) => [isoDay(plusDays(fromIso(week.weekStart), i)), day])), ...lists]));
  lists.forEach(([, list]) => { list.week.open = list.sessions; });
  await putAll(weeks.map(({ entry, week }) => ({ ...entry, text: JSON.stringify({ ...week, count: countOf(week.days, week.open) }) })));
}

// ---- when things changed, and whose copy it is --------------------------------------------------------
let changed = Number(localStorage.getItem(CHANGED)) || 0;
const changedAt = () => changed;
export function noteSaved() {
  changed = Date.now();
  try { localStorage.setItem(CHANGED, String(changed)); } catch { /* storage blocked */ }
}

// Signed out: nothing of this account stays on the phone.
export async function forgetCopies() {
  writes += 1;
  localStorage.removeItem(OWNER);
  await use('readwrite', (store) => store.clear());
}
// Someone signed in: another person's copy goes before anything is shown.
export async function copiesBelongTo(username) {
  if (localStorage.getItem(OWNER) !== username) await forgetCopies();
  localStorage.setItem(OWNER, username);
}

// What nobody asked for in a while goes.
export const tidyCopies = () => use('readwrite', (store) => {
  store.openCursor().onsuccess = ({ target: { result: at } }) => {
    if (!at) return;
    if (at.value.at < Date.now() - KEEP_DAYS * DAY_MS) at.delete();
    at.continue();
  };
});
