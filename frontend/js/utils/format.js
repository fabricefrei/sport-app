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
