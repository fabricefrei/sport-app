// Muscle map from one SVG template. Regions carry data-muscle (the library's muscle names).
// Two ways to colour it:
//   { primary, secondary }  an exercise: main muscles and helpers
//   { levels }              a session: muscle → 1 (light) … 4 (very hard)
//   { status }              a week: muscle → 'under' | 'good' | 'over' against its goal range

let svgText;

async function loadTemplate() {
  if (!svgText) svgText = await (await fetch('assets/svg/muscle-map.svg')).text();
  return svgText;
}

export const LEVEL_NAMES = ['', 'Light', 'Moderate', 'Hard', 'Very hard'];

export async function renderMuscleMap(container, { primary = [], secondary = [], levels = null, status = null }) {
  container.innerHTML = await loadTemplate();
  container.querySelectorAll('[data-muscle]').forEach((region) => {
    const muscle = region.dataset.muscle;
    if (status) {
      if (status[muscle]) region.classList.add(`is-${status[muscle]}`);
      return;
    }
    if (levels) {
      const lvl = levels[muscle] ?? 0;
      region.classList.toggle(`is-level-${lvl}`, lvl > 0);
      if (lvl) {
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = `${muscle}: ${LEVEL_NAMES[lvl].toLowerCase()}`;
        region.append(title);
      }
      return;
    }
    region.classList.toggle('is-primary', primary.includes(muscle));
    region.classList.toggle('is-secondary', !primary.includes(muscle) && secondary.includes(muscle));
  });
}

// Hard sets per muscle from a list of exercises: a main muscle counts a full set, a helper half a set.
export function setsPerMuscle(exercises, media) {
  const sets = {};
  exercises.forEach((ex) => {
    const m = media[ex.id];
    if (!m) return;
    m.primary.forEach((mu) => { sets[mu] = (sets[mu] ?? 0) + ex.sets; });
    m.secondary.forEach((mu) => { sets[mu] = (sets[mu] ?? 0) + ex.sets * 0.5; });
  });
  return sets;
}

// Sets in one session → intensity level.
export function sessionLevels(sets) {
  const levels = {};
  Object.entries(sets).forEach(([mu, n]) => { levels[mu] = n >= 6 ? 4 : n >= 4 ? 3 : n >= 2.5 ? 2 : 1; });
  return levels;
}
