// Less time, or a lighter day, by plain rules on the phone (the owner, 2026-12-26: without the coach, also without a
// connection). Only the amount of work changes: a weight is never touched.
// - Gym and stretching: sets go before exercises. What stays longest is the coach's decision (`importance` of each
//   exercise: key, normal, extra; backend services/importance.py). One the coach has not rated goes by a plain rule:
//   small ones (isolation, core, holds) give way first, the big lifts stay longest. Among equals, from the end.
// - Endurance: the hard part stays, the easy minutes around it get fewer. Only when that is not enough, intervals go.
// - A superset (js/utils/supersets.js) gets fewer rounds: its exercises lose their sets together.
// Every function returns { parts, minutes }: what is left of each exercise (sets, 0 = left out) or step (minutes).
import { blocksOf } from './supersets.js';

const SMALL = ['isolation', 'core', 'carry'];
const REST_S = { reps: 110, hold: 30 }; // between two sets, with changing the weight
const LEAST_EXERCISES = 2;
const WARM_UP = 5; // minutes a warm-up or cool-down keeps

const sum = (list) => list.reduce((a, b) => a + b, 0);
const toFive = (minutes) => Math.max(5, Math.round(minutes / 5) * 5);
export const setsOf = (x) => x.targets?.length || x.sets || 1;
const isSmall = (x) => Boolean(x.hold || x.seconds) || SMALL.includes(x.pattern);
const rank = (x) => ({ extra: 0, normal: 1, key: 2 }[x.importance] ?? (isSmall(x) ? 0 : 1));

// Minutes one set takes, rest included.
const setCost = (x) => (x.seconds || x.hold
  ? ((x.seconds ?? 40) * (x.sides === 'each' ? 2 : 1) + REST_S.hold) / 60
  : ((x.sides === 'each' ? 80 : 40) + REST_S.reps) / 60);

function gym(exercises, minutes) {
  const costs = exercises.map(setCost);
  // in turns: one rest for all of them, and a moment to change over
  blocksOf(exercises).forEach((block) => block.forEach((i) => {
    if (block.length > 1) costs[i] -= ((1 - 1 / block.length) * (exercises[i].seconds || exercises[i].hold ? REST_S.hold : REST_S.reps - 20)) / 60;
  }));
  const scale = minutes / sum(exercises.map((x, i) => setsOf(x) * costs[i])); // the session's own time decides
  return (sets) => sum(sets.map((n, i) => n * costs[i])) * scale;
}

export function shortenExercises(exercises, minutes, goal) {
  const time = gym(exercises, minutes);
  const sets = exercises.map(setsOf);
  const fits = () => time(sets) <= goal * 1.05;
  const last = exercises.map((_, i) => i).reverse();
  const blocks = blocksOf(exercises);
  const mates = (i) => blocks.find((block) => block.includes(i));
  const order = [...last].sort((a, b) => rank(exercises[a]) - rank(exercises[b]) || isSmall(exercises[b]) - isSmall(exercises[a]));
  const ranked = (n) => order.filter((i) => rank(exercises[i]) === n);
  const stay = Math.max(0, 3 - ranked(2).length); // three stay as long as they can: the key ones, then the big lifts
  const cutTo = (n) => order.forEach((i) => { while (!fits() && sets[i] > n) { const left = sets[i] - 1; mates(i).forEach((k) => { sets[k] = Math.min(sets[k], left); }); } });
  const leaveOut = (which) => which.forEach((i) => { if (!fits() && sets.filter(Boolean).length > LEAST_EXERCISES) sets[i] = 0; });
  cutTo(3);
  cutTo(2);
  leaveOut(ranked(0));
  leaveOut(ranked(1).slice(0, Math.max(0, ranked(1).length - stay)));
  cutTo(1);
  leaveOut(order);
  return { parts: sets, minutes: fits() ? goal : toFive(time(sets)) };
}

// About a third fewer sets of everything.
export function lighterExercises(exercises, minutes) {
  const sets = exercises.map((x) => Math.max(1, Math.round((setsOf(x) * 2) / 3)));
  return { parts: sets, minutes: Math.min(minutes, toFive(gym(exercises, minutes)(sets))) };
}

const isHard = (s) => s.kind === 'work' && s.zone >= 3;
const isEasy = (s) => !isHard(s) && s.kind !== 'recover';
const least = (s) => (s.kind === 'warmup' || s.kind === 'cooldown' ? Math.min(WARM_UP, s.minutes) : 0);

// Takes the last hard step out, with the recovery before it.
function dropHard(steps, parts) {
  const at = steps.findLastIndex((s, i) => isHard(s) && parts[i]);
  parts[at] = 0;
  if (steps[at - 1]?.kind === 'recover') parts[at - 1] = 0;
  else if (steps[at + 1]?.kind === 'recover') parts[at + 1] = 0;
}
const hardLeft = (steps, parts) => steps.filter((s, i) => isHard(s) && parts[i]).length;

export function shortenSteps(steps, goal) {
  const parts = steps.map((s) => s.minutes);
  const easy = steps.map((s, i) => i).filter((i) => isEasy(steps[i]));
  const lowest = () => sum(parts.filter((_, i) => !easy.includes(i))) + sum(easy.map((i) => least(steps[i])));
  while (lowest() > goal * 1.05 && hardLeft(steps, parts) > 2) dropHard(steps, parts);
  // The easy riding gives way first, warm-up and cool-down after it, each by the same share.
  for (const group of [easy.filter((i) => !least(steps[i])), easy.filter((i) => least(steps[i]))]) {
    const over = sum(parts) - goal;
    const room = sum(group.map((i) => parts[i] - least(steps[i])));
    if (over <= 0 || !room) continue;
    const share = Math.min(1, over / room);
    let rest = Math.min(over, room);
    group.forEach((i, n) => {
      const cut = n === group.length - 1 ? rest : Math.min(rest, Math.round((parts[i] - least(steps[i])) * share));
      const most = parts[i] - least(steps[i]);
      parts[i] -= Math.min(cut, most);
      rest -= Math.min(cut, most);
    });
  }
  easy.forEach((i) => { if (parts[i] < 3 && sum(parts) - parts[i] > 0) parts[i] = 0; });
  return { parts, minutes: sum(parts) };
}

// A third fewer intervals, else a third less time.
export function lighterSteps(steps) {
  const n = hardLeft(steps, steps.map((s) => s.minutes));
  const all = sum(steps.map((s) => s.minutes));
  if (n < 2) {
    if (!n) return shortenSteps(steps, toFive((all * 2) / 3));
    const parts = steps.map((s) => (isHard(s) ? Math.max(5, Math.round((s.minutes * 2) / 3)) : s.minutes));
    return { parts, minutes: sum(parts) };
  }
  const parts = steps.map((s) => s.minutes);
  for (let i = 0; i < Math.max(1, Math.round(n / 3)); i += 1) dropHard(steps, parts);
  return { parts, minutes: sum(parts) };
}

// ---- the session with it ------------------------------------------------------------------------------------
// Fewer sets: the lightest go first, so a top set stays.
function withSets(x, n) {
  if (!x.targets?.length) return { ...x, sets: n };
  const targets = [...x.targets];
  while (targets.length > n) {
    const low = Math.min(...targets.map((t) => t.weight ?? 0));
    targets.splice(targets.findLastIndex((t) => (t.weight ?? 0) === low), 1);
  }
  return { ...x, targets, sets: n };
}
export const applySets = (exercises, parts) => exercises.flatMap((x, i) => (parts[i] ? [withSets(x, parts[i])] : []));
export const applyMinutes = (steps, parts) => steps.flatMap((s, i) => (parts[i]
  ? [{ kind: s.kind, label: s.label ?? '', minutes: parts[i], zone: s.zone, target: s.target ?? '' }] : []));

// Lengths to choose from for a workout of that many minutes: three or four, all clearly shorter.
export function shorterThan(minutes) {
  const all = [5, 10, 15, 20, 30, 40, 50, 60, 75, 90, 120, 150, 180, 240].filter((m) => m >= minutes * 0.3 && m <= minutes * 0.92);
  while (all.length > 4) all.splice(1, 1);
  return all;
}

// The steps as lines to compare: repeated intervals are one line. [{ label, before, after }], after '' = left out.
export function stepLines(steps, parts) {
  const lines = [];
  for (let i = 0; i < steps.length; i += 1) {
    const s = steps[i];
    let end = i;
    while (isHard(s) && steps[end + 1]?.kind === 'recover' && steps[end + 2] && isHard(steps[end + 2])) end += 2;
    if (end > i) {
      const reps = Array.from({ length: (end - i) / 2 + 1 }, (_, n) => i + 2 * n);
      const text = (n) => (n ? `${n} × ${s.minutes} min` : '');
      lines.push({ label: 'Intervals', before: text(reps.length), after: text(reps.filter((n) => parts[n]).length) });
      i = end;
    } else {
      lines.push({ label: s.label || 'Easy', before: `${s.minutes} min`, after: parts[i] ? `${parts[i]} min` : '' });
    }
  }
  return lines;
}
