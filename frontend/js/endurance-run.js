// The endurance workout that runs on the phone: it keeps time wherever one is in the app, rings, buzzes and says what comes
// (js/interval-clock.js counts). It lives with the running session (js/active-session.js), so a reload goes on with it.
// In the Android app the phone itself keeps time, rings and speaks, also while it is locked (RunService.java): it gets the
// workout after every tap here (handOver) and sends back what was tapped outside of the page (window.sportRun). Both count
// by the same rules, so only taps have to travel; the copy with more of them (`rev`) counts.
// `sport:run` on window: the workout is in another step, paused, over or gone. Its page is pages/run.js.
import { api } from './api.js';
import { getActive, saveRun, startActive } from './active-session.js';
import { buzz } from './components/press.js';
import { chime, soundOn } from './components/chime.js';
import { say, voiceOn } from './components/voice.js';
import * as clock from './interval-clock.js';

const TICK_MS = 200;
const LATE_MS = 3000; // the phone slept over it: nothing rings for what is long past
const VOICE_AFTER_MS = 1100; // the tone first
const BUZZ = { tick: 60, hard: [500, 120, 500], easy: [120, 90, 120], end: [180, 90, 180, 90, 260] };

let timer = null;
let before = null; // what was left of the step at the last look
let floors = []; // where the five zones begin, for the lock screen

export const getRun = () => getActive()?.run ?? null;

const shell = () => (window.SportShell?.runSet ? window.SportShell : null);

// The heart rate large instead of the time, for an easy workout with a strap: kept per phone.
const LARGE = 'sport-app-run-large';
const isEasy = (run) => !run.steps.some(clock.isHard);
export const largeOn = () => { try { return localStorage.getItem(LARGE) === 'on'; } catch { return false; } };
export function setLarge(on) {
  try { localStorage.setItem(LARGE, on ? 'on' : 'off'); } catch { /* this time only */ }
  handOver();
  window.dispatchEvent(new Event('sport:run'));
}

export function handOver() {
  const active = getActive();
  if (!active?.run) return;
  const { id, title, run } = active;
  shell()?.runSet(JSON.stringify({ id, title, run, sound: soundOn(), voice: voiceOn(), large: largeOn() && isEasy(run), floors }));
}

// The phone's copy: null when it has none.
window.sportRun = (sent) => {
  const mine = getRun();
  if (!mine) { shell()?.runClear(); return; }
  if (sent?.id !== getActive().id) { handOver(); return; }
  const { rev, visit } = sent.run;
  if (rev > (mine.rev ?? 0) || (rev === (mine.rev ?? 0) && visit > mine.visit)) { keep(sent.run); go(); }
};

// The average of the strap in this workout, or undefined.
export const pulseOf = (id) => window.SportShell?.runPulse?.(id) || undefined;

const signal = (name) => { chime(name); buzz(BUZZ[name]); };

function keep(run, { tapped = false } = {}) {
  if (tapped) run.rev = (run.rev ?? 0) + 1;
  saveRun(run);
  if (tapped) handOver();
  window.dispatchEvent(new Event('sport:run'));
}

function look() {
  const run = getRun();
  if (!run?.end) { clearInterval(timer); timer = null; before = null; return; }
  const now = Date.now();
  const news = clock.advance(run, now);
  if (news.length) {
    keep(run);
    const { what, at } = news.at(-1);
    if (now - at < LATE_MS) announce(run, what);
    before = null;
    if (!run.end) look();
    return;
  }
  if (shell()) return;
  const left = clock.leftOf(run, now);
  const passed = (ms) => before !== null && before > ms && left <= ms && before - left < LATE_MS;
  const next = run.steps[run.i + 1];
  if (next && passed(10000)) say(clock.spokenNext(next));
  if ([3000, 2000, 1000].some(passed)) signal('tick');
  before = left;
}

function announce(run, what) {
  if (shell()) return;
  if (what === 'end') { signal('end'); say('Workout done.', VOICE_AFTER_MS); return; }
  if (what === 'wait') { signal('easy'); say('Tap when you are ready.', VOICE_AFTER_MS); return; }
  signal(run.steps[run.i].zone > (run.steps[run.i - 1]?.zone ?? 3) ? 'hard' : 'easy');
  say(clock.spokenNow(run.steps, run.i), VOICE_AFTER_MS);
}

function go() {
  before = null;
  timer ??= setInterval(look, TICK_MS);
}

export function startRun({ id, title, steps }) {
  startActive({ id, title });
  const run = clock.begin(steps, Date.now());
  keep(run, { tapped: true });
  go();
  learnZones();
  announce(run, 'step');
}

// what: toggle, skip, back, finish
export function act(what) {
  const run = getRun();
  if (!run) return;
  const now = Date.now();
  clock.advance(run, now);
  const was = run.visit;
  if (what === 'toggle') { if (run.end) clock.pause(run, now); else clock.play(run, now); } else clock[what](run, now);
  keep(run, { tapped: true });
  if (run.over) { if (what !== 'finish') announce(run, 'end'); } else if (run.visit !== was) announce(run, 'step');
  go();
}

export function setWaitHard(on) {
  const run = getRun();
  if (run) keep({ ...run, waitHard: on }, { tapped: true });
}

function learnZones() {
  if (shell()) api.getHeartRate().then(({ zones }) => { floors = zones; handOver(); }, () => { /* without a scale */ });
}

export function initRun() {
  window.addEventListener('sport:active', () => {
    const run = getRun();
    if (!run) shell()?.runClear();
    else { if (run.end) go(); shell()?.runAsk(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { look(); shell()?.runAsk(); } });
  if (getRun()?.end) go();
  shell()?.runAsk();
  if (getRun()) learnZones();
}
