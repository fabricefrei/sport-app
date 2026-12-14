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

// What planning still needs, in one sentence (missing: the week's setupMissing, "goal" and/or "days").
// With the coach on, the coach collects it in the chat; in manual mode the form under Me does.
export function setupHint(missing = [], manual = false) {
  const where = manual ? 'under Me' : 'in a chat with the coach';
  if (missing.includes('goal') && missing.includes('days')) return `Nothing is planned yet. Tell your goal and your training days ${where}, and your plan is made from that.`;
  if (missing.includes('goal')) return `Your goal is still missing. Tell it ${where}, then your plan can be made.`;
  return `Your training days are still missing. Say which days you can train ${where}, then your plan can be made.`;
}

// Where to go to start planning: the coach (#/coach/start) or, in manual mode, the goal and week form.
export function startLink(manual = false) {
  return manual ? ['Set your goal and days', '#/setup'] : ['Start with the coach', '#/coach/start'];
}

// "Monday 14 December" from an ISO date ("2026-12-14"), read as a local date.
export function formatDay(iso) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
}

// How many weeks after the week starting weekStart (a Monday) the date iso falls.
export function weeksAfter(weekStart, iso) {
  return Math.floor((new Date(`${iso}T12:00:00`) - new Date(`${weekStart}T12:00:00`)) / (7 * 86400000));
}
