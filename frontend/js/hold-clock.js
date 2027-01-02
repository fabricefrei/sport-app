// The clock of an exercise held for time in a gym session (a plank): get ready, hold, the other side, rest, the next set.
// Plain data and plain rules, no page and no timer: everything is counted from the time of day.
//   id, set   the exercise and its set (index)
//   seconds   how long this set is to be held
//   sides     1, or 2 for an exercise done on each side
//   rest      seconds of rest after a set
//   past      count on past the target until somebody taps
//   phase     ready, hold, past (over the target), rest
//   from, end when the phase began and when it is over (none while it counts past the target)
//   side      0 left, 1 right; held: the seconds of each side so far
export const READY_S = 10; // into the position
export const SWITCH_S = 5; // to the other side, or back from a rest cut short
const FALSE_START_MS = 3000; // stopped sooner: nobody was in position yet
const LATE_MS = 3000; // the phone slept for longer: it waits instead of running on by itself

const enter = (run, phase, now, seconds) => Object.assign(run, { phase, from: now, end: seconds === null ? null : now + seconds * 1000 });

export const begin = (plan, now) => enter({ ...plan, side: 0, held: [] }, 'ready', now, READY_S);
// The rest before `plan`, its next set; that one then starts by itself.
export const restBefore = (plan, now) => enter({ ...plan, side: 0, held: [] }, 'rest', now, plan.rest);

// One side is over. Returns { what: 'switch' }, or { what: 'done', seconds }: the shorter side counts.
function sideOver(run, now, seconds) {
  run.held.push(seconds);
  if (run.held.length < run.sides) {
    run.side = 1;
    enter(run, 'ready', now, SWITCH_S);
    return { what: 'switch' };
  }
  return { what: 'done', seconds: Math.min(...run.held) };
}

// Brings the run up to `now`: what happened, or null. After `done` and `lost` the run is over.
//   hold    the hold begins
//   target  the time is up, it counts on
//   switch  the other side
//   done    the set was held for `seconds`
//   lost    the phone was away when it should have gone on
export function advance(run, now) {
  if (run.end === null || now < run.end) return null;
  const late = now - run.end > LATE_MS;
  if (run.phase === 'hold') {
    if (run.past) { enter(run, 'past', run.from, null); return { what: 'target' }; }
    if (late && run.held.length + 1 < run.sides) return { what: 'lost' };
    return sideOver(run, now, run.seconds);
  }
  if (late) return { what: 'lost' };
  enter(run, 'hold', now, run.seconds);
  return { what: 'hold' };
}

// The tap on the clock: starts now, or ends the hold with what was really held.
export function press(run, now) {
  if (run.phase === 'ready') { enter(run, 'hold', now, run.seconds); return { what: 'hold' }; }
  if (run.phase === 'rest') { enter(run, 'ready', now, SWITCH_S); return { what: 'ready' }; }
  if (now - run.from >= FALSE_START_MS) return sideOver(run, now, Math.round((now - run.from) / 1000));
  if (!run.side) return { what: 'early' };
  enter(run, 'ready', now, SWITCH_S); // the first side stays
  return { what: 'switch' };
}

// A longer or shorter rest.
export function moreRest(run, now, seconds) { run.end = Math.max(now, run.end + seconds * 1000); }

// What the ring shows: the seconds (left, or held once over the target) and how full it is (0 to 1).
export function shown(run, now) {
  if (run.phase === 'past') return { seconds: Math.floor((now - run.from) / 1000), share: 1 };
  const left = Math.max(0, run.end - now);
  const share = Math.min(1, left / Math.max(1, run.end - run.from));
  return { seconds: Math.ceil(left / 1000), share: run.phase === 'ready' ? 1 - share : share };
}
