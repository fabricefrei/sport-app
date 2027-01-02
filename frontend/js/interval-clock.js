// The clock of an endurance workout run on the phone: which step it is in and how long that lasts. Plain data and plain
// rules, no page and no timer: everything is counted from the time of day, so a phone that slept catches up.
//   steps    [{ kind, label, minutes, zone }]
//   i        the step it is in
//   end      when that step is over; null while the clock stands
//   left     what is left of it (ms), while paused
//   waiting  since when the next hard part waits for a tap (`waitHard`), else null
//   over     when the workout ended, else null
//   log      what really ran: [{ i, visit, from, to }], a pause ends one entry
export const isHard = (step) => step?.kind === 'work' && step.zone >= 4;
const length = (step) => step.minutes * 60000;

const shut = (run, now) => { const last = run.log.at(-1); if (last && last.to === null) last.to = Math.max(last.from, now); };
const note = (run, now) => run.log.push({ i: run.i, visit: run.visit, from: now, to: null });

function enter(run, i, now) {
  shut(run, now);
  Object.assign(run, { i, visit: run.visit + 1, end: now + length(run.steps[i]), left: null, waiting: null, over: null });
  note(run, now);
}

export function begin(steps, now, { waitHard = false } = {}) {
  const run = { steps: steps.map(({ kind, label, minutes, zone }) => ({ kind, label, minutes, zone })), visit: 0, log: [], waitHard };
  enter(run, 0, now);
  return run;
}

// Brings the run up to `now`. Returns what happened on the way: [{ what: 'step' | 'wait' | 'end', at }].
export function advance(run, now) {
  const news = [];
  while (run.end && now >= run.end) {
    const at = run.end;
    const next = run.steps[run.i + 1];
    if (!next) { finish(run, at); news.push({ what: 'end', at }); }
    else if (run.waitHard && isHard(next)) { Object.assign(run, { end: null, waiting: at }); news.push({ what: 'wait', at }); }
    else { enter(run, run.i + 1, at); news.push({ what: 'step', at }); }
  }
  return news;
}

export function pause(run, now) {
  if (!run.end) return;
  Object.assign(run, { left: Math.max(0, run.end - now), end: null });
  shut(run, now);
}

// Goes on after a pause, or starts the hard part that waits.
export function play(run, now) {
  if (run.waiting) { enter(run, run.i + 1, now); return; }
  if (run.left === null) return;
  Object.assign(run, { end: now + run.left, left: null });
  note(run, now);
}

export function skip(run, now) {
  if (run.i + 1 < run.steps.length) enter(run, run.i + 1, now); else finish(run, now);
}

// This step again from its start; in its first seconds the one before.
export function back(run, now) {
  const gone = length(run.steps[run.i]) - leftOf(run, now);
  enter(run, run.over || run.waiting || gone > 5000 ? run.i : Math.max(0, run.i - 1), now);
}

export function finish(run, now) {
  shut(run, now);
  Object.assign(run, { end: null, left: null, waiting: null, over: now });
}

// What is left of the step, and of the whole workout (ms).
export const leftOf = (run, now) => (run.over || run.waiting ? 0 : Math.max(0, run.end ? run.end - now : run.left));
export const leftInAll = (run, now) => (run.over ? 0 : run.steps.slice(run.i + 1).reduce((sum, s) => sum + length(s), leftOf(run, now)));

// The time trained (ms): pauses are not in it, waiting at an easy pace is.
export const trained = (run, now) => run.log.reduce((sum, x) => sum + (x.to ?? now) - x.from, 0);

// Each hard part as it ran last, for the analysis of a recording: [{ at, seconds }].
export function hardParts(run, now) {
  return run.steps.flatMap((step, i) => {
    if (!isHard(step)) return [];
    const ran = run.log.filter((x) => x.i === i);
    const last = ran.filter((x) => x.visit === ran.at(-1).visit);
    const seconds = last.length ? Math.round(((last.at(-1).to ?? now) - last[0].from) / 1000) : 0;
    return seconds > 0 ? [{ at: new Date(last[0].from).toISOString(), seconds }] : [];
  });
}

// ---- in words ----------------------------------------------------------------------------------------------
const SHORT = 12;
const BY_ZONE = { 1: 'Easy', 2: 'Steady', 3: 'Tempo', 4: 'Hard', 5: 'Hard' };
// What one does in a step, in a word or two: "Hard", "Warm-up", "Walk".
export function nameOf(step) {
  if (isHard(step)) return 'Hard';
  const label = (step.label ?? '').trim();
  if (label && label.length <= SHORT && !/^(interval|recovery)/i.test(label)) return label;
  return { warmup: 'Warm-up', cooldown: 'Cool-down', recover: 'Easy' }[step.kind] ?? BY_ZONE[step.zone];
}

// Where in the workout a step is: "Interval 2 of 4", "After interval 2 of 4", "4 intervals to come". '' when there is one main part.
export function placeOf(steps, i) {
  const works = steps.map((s, k) => (s.kind === 'work' ? k : -1)).filter((k) => k >= 0);
  if (works.length < 2) return '';
  const names = new Set(works.map((k) => nameOf(steps[k])));
  const word = works.every((k) => isHard(steps[k])) ? 'Interval' : names.size === 1 && names.has('Run') ? 'Run' : 'Part';
  const n = works.filter((k) => k <= i).length;
  if (steps[i].kind === 'work') return `${word} ${n} of ${works.length}`;
  if (!n) return `${works.length} ${word.toLowerCase()}s to come`;
  return n === works.length ? `${works.length} ${word.toLowerCase()}s done` : `After ${word.toLowerCase()} ${n} of ${works.length}`;
}

const minutes = (n) => `${n} minute${n === 1 ? '' : 's'}`;
export const spokenNext = (step) => `Next: ${nameOf(step).toLowerCase()}, ${minutes(step.minutes)}.`;
export function spokenNow(steps, i) {
  const place = steps[i].kind === 'work' ? placeOf(steps, i) : '';
  return `${place && `${place}. `}${nameOf(steps[i])}, ${minutes(steps[i].minutes)}.`;
}
