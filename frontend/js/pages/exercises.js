import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { CATEGORY, LEVEL, PATTERN, capital } from '../utils/exercise-info.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

const MUSCLES = ['abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms', 'glutes', 'hamstrings',
  'lats', 'lower back', 'middle back', 'neck', 'obliques', 'quadriceps', 'shoulders', 'traps', 'triceps'];

// #/exercises lists the library; #/exercises/new and #/exercises/edit/<id> show the form for an own exercise.
// The whole library is small (about 400 rows): load it once and filter on the phone.
export async function init(root, params) {
  const rows = await api.searchExercises({ limit: 600 });
  const editing = params[0] === 'edit' ? params[1] : null;
  if (params[0] === 'new' || editing) {
    await showForm(root, rows, editing);
    return;
  }
  browse(root, rows);
  showUnlisted(root);
}

function browse(root, rows) {
  const filter = { q: '', category: '', muscle: '', pattern: '', equipment: '', video: false, own: false };

  const options = (region, values, label) => {
    const select = $(root, `[data-region="${region}"]`);
    values.forEach((value) => select.append(new Option(label(value), value)));
    select.addEventListener('change', () => { filter[region] = select.value; render(); });
  };
  options('muscle', [...new Set(rows.map((r) => r.primary[0]).filter(Boolean))].sort(), capital);
  options('pattern', Object.keys(PATTERN), (p) => PATTERN[p]);
  options('equipment', ['none', ...[...new Set(rows.map((r) => r.equipment).filter(Boolean))].sort()],
    (e) => (e === 'none' ? 'None (body weight)' : e));

  $(root, '[data-region="q"]').addEventListener('input', (event) => { filter.q = event.target.value.trim().toLowerCase(); render(); });
  $$(root, '[data-category]').forEach((chip) => chip.addEventListener('click', () => {
    filter.category = chip.dataset.category;
    $$(root, '[data-category]').forEach((c) => {
      c.classList.toggle('is-selected', c === chip);
      c.setAttribute('aria-pressed', String(c === chip));
    });
    render();
  }));
  ['video', 'own'].forEach((key) => {
    const chip = $(root, `[data-action="${key}"]`);
    chip.hidden = key === 'own' && !rows.some((r) => r.own);
    chip.addEventListener('click', () => {
      filter[key] = !filter[key];
      chip.classList.toggle('is-selected', filter[key]);
      chip.setAttribute('aria-pressed', String(filter[key]));
      render();
    });
  });

  function render() {
    const words = filter.q.split(/\s+/).filter(Boolean);
    const shown = rows.filter((r) => (!filter.category || r.category === filter.category)
      && (!filter.muscle || r.primary[0] === filter.muscle)
      && (!filter.pattern || r.pattern === filter.pattern)
      && (!filter.equipment || (filter.equipment === 'none' ? !r.equipment : r.equipment === filter.equipment))
      && (!filter.video || r.video) && (!filter.own || r.own)
      && words.every((w) => r.name.toLowerCase().includes(w)));
    // your own first, then exercises with a video: they show how it's done
    shown.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.video) - Number(a.video) || a.name.localeCompare(b.name));
    renderList($(root, '[data-region="list"]'), 'tpl-exercise-row', shown.map((r) => ({
      ...r,
      sub: [CATEGORY[r.category], capital(r.primary[0] ?? ''), r.equipment || 'Body weight',
        r.level !== 'beginner' ? LEVEL[r.level] : ''].filter(Boolean).join(' · '),
    })), (el, r) => {
      $(el, 'a').href = `#/exercise/${encodeURIComponent(r.id)}`;
      $(el, '[data-region="video"]').hidden = !r.video;
      $(el, '[data-region="own"]').hidden = !r.own;
    });
    fill(root, { count: `${shown.length} of ${rows.length} exercises` });
    $(root, '[data-region="empty"]').hidden = shown.length > 0;
  }
  render();
}

// Only the first account gets the list; the others get a 409 and see nothing.
async function showUnlisted(root) {
  let rows;
  try {
    rows = await api.getUnlistedExercises();
  } catch {
    return;
  }
  if (!rows.length) return;
  renderList($(root, '[data-region="unlisted-list"]'), 'tpl-unlisted-row', rows.map((r) => ({
    name: r.name,
    sub: [r.kind === 'own' ? `Own exercise of ${r.by}` : `Logged instead by ${r.by}`, r.equipment,
      r.last ? `last ${r.last}` : ''].filter(Boolean).join(' · '),
    times: `${r.times}×`,
  })));
  $(root, '[data-region="unlisted"]').hidden = false;
}

async function showForm(root, rows, editing) {
  ['browse', 'results', 'add-own'].forEach((r) => { $(root, `[data-region="${r}"]`).hidden = true; });
  const form = $(root, '[data-region="form"]');
  form.hidden = false;
  const field = (name) => form.elements.namedItem(name);
  MUSCLES.forEach((m) => {
    field('primary').append(new Option(capital(m), m));
    field('secondary').append(new Option(capital(m), m));
  });
  Object.entries(PATTERN).forEach(([key, label]) => field('pattern').append(new Option(label, key)));
  $(root, '[data-region="equipment-list"]').append(
    ...[...new Set(rows.map((r) => r.equipment).filter(Boolean))].sort().map((e) => new Option(e)));

  let category = 'strength';
  const chips = $$(root, '[data-region="form-category"] .chip');
  const pickCategory = (value) => {
    category = value;
    chips.forEach((c) => {
      c.classList.toggle('is-selected', c.dataset.value === value);
      c.setAttribute('aria-pressed', String(c.dataset.value === value));
    });
    // a hold or a stretch is timed; strength has a movement pattern, stretches have none
    if (value === 'hold' || value === 'stretch') field('logging').value = 'seconds';
    else if (field('logging').value === 'seconds' && value === 'strength') field('logging').value = 'weight_reps';
    $(root, '[data-region="form-pattern"]').hidden = value === 'stretch' || value === 'mobility';
  };
  chips.forEach((c) => c.addEventListener('click', () => pickCategory(c.dataset.value)));

  if (editing) {
    const e = await api.getExercise(editing);
    fill(root, { formTitle: 'Change your exercise' });
    field('name').value = e.name;
    pickCategory(e.category);
    field('logging').value = e.logging;
    field('sides').value = e.sides;
    field('pattern').value = e.pattern;
    field('primary').value = e.primary[0] ?? '';
    field('secondary').value = e.secondary[0] ?? '';
    field('equipment').value = e.equipment;
    field('how').value = e.how.join('\n');
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const primary = field('primary').value;
    const secondary = field('secondary').value;
    const body = {
      name: field('name').value.trim(), category, logging: field('logging').value, sides: field('sides').value,
      pattern: category === 'stretch' || category === 'mobility' ? '' : field('pattern').value,
      equipment: field('equipment').value.trim(), primary: [primary],
      secondary: secondary && secondary !== primary ? [secondary] : [],
      how: field('how').value.split('\n').map((line) => line.trim()).filter(Boolean).slice(0, 10),
    };
    try {
      const saved = editing ? await api.updateExercise(editing, body) : await api.createExercise(body);
      location.hash = `#/exercise/${encodeURIComponent(saved.id)}`;
    } catch (error) {
      showToast(error.message || 'Could not save the exercise.');
    }
  });
}
