export function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatWeight(kg) {
  return `${Number.isInteger(kg) ? kg : kg.toFixed(1)} kg`;
}

// What is planned for an exercise, in one line: "3 × 5 · 80 kg", or "3 sets · 5/8/8 · 85/72.5 kg" when the sets
// differ. `targets` is one {reps, weight} per set; `load(weight)` words a single weight (null: none planned; an
// empty text leaves the weight out).
export function setsText(x, load) {
  const sets = x.targets?.length ? x.targets : Array.from({ length: x.sets ?? 0 }, () => ({ reps: x.reps, weight: x.weight }));
  const side = x.perSide ? '/side' : '';
  const reps = sets.map((s) => s.reps);
  const count = new Set(reps).size === 1 ? `${sets.length} × ${reps[0]}${side}` : `${sets.length} sets · ${reps.join('/')}${side}`;
  const weights = [...new Set(sets.map((s) => s.weight ?? null))];
  if (weights.length === 1) {
    const text = load(weights[0]);
    return text ? `${count} · ${text}` : count; // an exercise without a weight at all: reps only
  }
  const known = weights.filter((w) => w != null).map((w) => (Number.isInteger(w) ? w : w.toFixed(1)));
  return `${count} · ${x.bodyweight ? '+' : ''}${known.join('/')} kg`;
}

// One planned exercise in a line, the way Preview and Today show it: holds in seconds, no kg where none belongs.
export function targetText(x) {
  if (x.hold) return x.seconds || x.reps ? `${x.sets} × ${x.seconds ? `${x.seconds} s` : x.reps}` : x.hold;
  if (x.load === 'none') return setsText(x, () => '');
  const added = x.load === 'added' || (!x.load && x.bodyweight);
  return setsText(x, (w) => (w != null ? `${added ? '+' : ''}${formatWeight(w)}` : added ? 'bodyweight' : 'find your weight'));
}

// The same inside a superset, where the number of rounds stands above: "22.5 kg × 10", "30 s", "10 reps".
export function roundText(x) {
  if (x.hold) return x.seconds ? `${x.seconds} s` : x.reps ? `${x.reps} reps` : x.hold;
  const sets = x.targets?.length ? x.targets : [{ reps: x.reps, weight: x.weight }];
  if (sets.some((s) => s.reps !== sets[0].reps || (s.weight ?? null) !== (sets[0].weight ?? null))) return targetText(x);
  const { reps, weight } = sets[0];
  const added = x.load === 'added' || (!x.load && x.bodyweight);
  if (weight) return `${added ? '+' : ''}${formatWeight(weight)} × ${reps}`;
  return `${reps} reps${x.load === 'none' || x.load === 'free' ? '' : added ? ' · bodyweight' : ' · find your weight'}`;
}

export function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export const KIND_LABEL = {
  strength: 'Gym',
  endurance: 'Endurance',
  mobility: 'Stretching',
  other: 'Your activity',
  rest: 'Rest',
};

// What planning still needs, in one sentence (missing: the week's setupMissing, "goal" and/or "days").
// With the coach on, the coach collects it in the chat; in manual mode the form under Me does.
export function setupHint(missing = [], manual = false) {
  // without the coach the plan comes from the program you write; goal and days are not needed for it
  if (manual) return 'Nothing is planned yet. Write your program: a normal week that repeats for a few weeks, and every week is planned from it.';
  const where = 'in a chat with the coach';
  if (missing.includes('goal') && missing.includes('days')) return `Nothing is planned yet. Tell your goal and your training days ${where}, and your plan is made from that.`;
  if (missing.includes('goal')) return `Your goal is still missing. Tell it ${where}, then your plan can be made.`;
  return `Your training days are still missing. Say which days you can train ${where}, then your plan can be made.`;
}

// Where to go to start planning: the coach (#/coach/start) or, without the coach, the program editor.
export function startLink(manual = false) {
  return manual ? ['Write your program', '#/program-edit'] : ['Start with the coach', '#/coach/start'];
}

// "Monday 14 December" from an ISO date ("2026-12-14"), read as a local date.
export function formatDay(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

// How many weeks after the week starting weekStart (a Monday) the date iso falls.
export function weeksAfter(weekStart, iso) {
  return Math.floor((new Date(`${iso}T12:00:00`) - new Date(`${weekStart}T12:00:00`)) / (7 * 86400000));
}
