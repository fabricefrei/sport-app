// Plain words for what a library entry says about itself (category, logging, sides, pattern, level, defaults).

export const CATEGORY = { strength: 'Strength', hold: 'Hold', stretch: 'Stretch', mobility: 'Mobility' };

export const PATTERN = {
  squat: 'Squat', hinge: 'Hip hinge', lunge: 'Lunge and step', push_horizontal: 'Push forward',
  push_vertical: 'Push overhead', pull_horizontal: 'Row', pull_vertical: 'Pull down', carry: 'Carry',
  core: 'Core', isolation: 'Single joint',
};

export const LOGGING = { weight_reps: 'kg and reps', reps: 'Reps (weight optional)', seconds: 'Seconds' };

export const SIDES = { both: 'Both sides at once', each: 'Each side', alternating: 'Sides take turns' };

export const LEVEL = { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' };

export const capital = (text) => (text ? text[0].toUpperCase() + text.slice(1) : '');

// "3 × 6–10 reps, 2 min rest", "2 × 30 s each side"
export function doseText(d, sides) {
  if (!d?.sets) return '';
  const each = sides === 'each' ? ' each side' : '';
  const amount = d.seconds ? `${d.seconds} s` : Array.isArray(d.reps) ? `${d.reps[0]}–${d.reps[1]} reps` : `${d.reps} reps`;
  const rest = d.rest ? `, ${d.rest >= 120 ? `${d.rest / 60} min` : `${d.rest} s`} rest` : '';
  return `${d.sets} × ${amount}${each}${rest}`;
}
