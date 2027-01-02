// The session in progress, if any. It survives leaving the screen (and a reload), so a session can be
// minimised and resumed later. Finishing saves it; stopping discards it.
const KEY = 'sport-app-active-session';
// `sport:active` on window: a session began, went on or ended (js/phone-widgets.js).
const say = () => window.dispatchEvent(new Event('sport:active'));

export function getActive() {
  try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
}

export function startActive(session, startedAt = Date.now()) {
  const current = getActive();
  if (current?.id === session.id) return current;
  const active = { id: session.id, title: session.title, startedAt };
  localStorage.setItem(KEY, JSON.stringify(active));
  say();
  return active;
}

// Stretches have no server log: which ones are done (`ticked`, by their place in the list) and where the clock stands
// (`place`) are kept with the running session, so coming back goes on from there.
export function saveStretches(id, { ticked, place }) {
  const current = getActive();
  if (current?.id !== id) return;
  localStorage.setItem(KEY, JSON.stringify({ ...current, ticked, place }));
}

// An endurance workout on the phone's own clock: where it stands (js/endurance-run.js).
export function saveRun(run) {
  const current = getActive();
  if (!current) return;
  localStorage.setItem(KEY, JSON.stringify({ ...current, run }));
  say();
}

// The screen it runs on.
export const screenOf = (active) => `#/${active.run ? 'run' : 'session'}/${active.id}`;

// Undo after Stop: the same running session again, with its start time and ticked stretches.
export function resumeActive(active) {
  localStorage.setItem(KEY, JSON.stringify(active));
  say();
}

export function clearActive() {
  localStorage.removeItem(KEY);
  say();
}

export function elapsed(active) {
  const s = Math.max(0, Math.floor((Date.now() - active.startedAt) / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
