// The endurance workout that runs on the phone: it keeps time wherever one is in the app, rings, buzzes and says what comes
// (js/interval-clock.js counts). It lives with the running session (js/active-session.js), so a reload goes on with it.
// `sport:run` on window: the workout is in another step, paused, over or gone. Its page is pages/run.js.
import { getActive, saveRun, startActive } from './active-session.js';
import { buzz } from './components/press.js';
import { chime } from './components/chime.js';
import { say } from './components/voice.js';
import * as clock from './interval-clock.js';

const TICK_MS = 200;
const LATE_MS = 3000; // the phone slept over it: nothing rings for what is long past
const VOICE_AFTER_MS = 1100; // the tone first
const BUZZ = { tick: 60, hard: [500, 120, 500], easy: [120, 90, 120], end: [180, 90, 180, 90, 260] };

let timer = null;
let before = null; // what was left of the step at the last look

export const getRun = () => getActive()?.run ?? null;

const signal = (name) => { chime(name); buzz(BUZZ[name]); };

function keep(run) {
  saveRun(run);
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
  const left = clock.leftOf(run, now);
  const passed = (ms) => before !== null && before > ms && left <= ms && before - left < LATE_MS;
  const next = run.steps[run.i + 1];
  if (next && passed(10000)) say(clock.spokenNext(next));
  if ([3000, 2000, 1000].some(passed)) signal('tick');
  before = left;
}

function announce(run, what) {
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
  keep(run);
  go();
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
  keep(run);
  if (run.over) { if (what !== 'finish') announce(run, 'end'); } else if (run.visit !== was) announce(run, 'step');
  go();
}

export function setWaitHard(on) {
  const run = getRun();
  if (run) keep({ ...run, waitHard: on });
}

export function initRun() {
  window.addEventListener('sport:active', () => { if (getRun()?.end) go(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  if (getRun()?.end) go();
}
