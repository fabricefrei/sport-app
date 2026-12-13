export function formatDuration(minutes) {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function formatWeight(kg) {
  return `${Number.isInteger(kg) ? kg : kg.toFixed(1)} kg`;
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

// What setup still needs, in one sentence (missing: the week's setupMissing, "goal" and/or "days").
export function setupHint(missing = []) {
  if (missing.includes('goal') && missing.includes('days')) return 'Tell the app your goal and your training days first. Then the coach can plan.';
  if (missing.includes('goal')) return 'Your goal is missing. Tell the app what you want from your training, then the coach can plan.';
  return 'Your training days are missing. Pick the days you can train, so the coach can plan your weeks on its own.';
}

// "Monday 14 December" from an ISO date ("2026-12-14"), read as a local date.
export function formatDay(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

// How many weeks after the week starting weekStart (a Monday) the date iso falls.
export function weeksAfter(weekStart, iso) {
  return Math.floor((new Date(`${iso}T12:00:00`) - new Date(`${weekStart}T12:00:00`)) / (7 * 86400000));
}
