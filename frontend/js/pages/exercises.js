import { api } from '../api.js';
import { askForExercise, showRequests, takeDraft } from '../components/exercise-requests.js';
import { renderThumb } from '../components/exercise-thumb.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { CATEGORY, LEVEL, PATTERN, capital } from '../utils/exercise-info.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';

const MUSCLES = ['abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms', 'glutes', 'hamstrings',
  'hip flexors', 'lats', 'lower back', 'middle back', 'neck', 'obliques', 'quadriceps', 'rotator cuff', 'serratus', 'shins',
  'shoulders', 'traps', 'triceps'];

// #/exercises lists the library, #/exercises/muscle/<name> with that filter set; #/exercises/new and #/exercises/edit/<id> show the form for an own exercise.
// The whole library is small (about 400 rows): load it once and filter on the phone.
export async function init(root, params) {
  const library = api.searchExercises({ limit: 600 });
  // The list of requests stands above the exercises: a moment's wait, so that it does not push them down later.
  if (!params[0] || params[0] === 'muscle') await Promise.race([showRequests(root), new Promise((resolve) => setTimeout(resolve, 600))]);
  const rows = await library;
  const editing = params[0] === 'edit' ? params[1] : null;
  if (params[0] === 'new' || editing) {
    await showForm(root, rows, editing);
    return;
  }
  browse(root, rows, params[0] === 'muscle' && MUSCLES.includes(params[1]) ? { muscle: params[1] } : {});
}

// The small pictures come only for the rows about to be seen: there are about 450 of them.
const pictures = new IntersectionObserver(async (entries) => {
  const rows = entries.filter((e) => e.isIntersecting).map((e) => e.target);
  if (!rows.length) return;
  rows.forEach((row) => pictures.unobserve(row));
  const media = await api.getAllExerciseMedia(rows.map((row) => row.dataset.id)).catch(() => ({})); // the names are enough without
  rows.forEach((row) => { if (row.isConnected && media[row.dataset.id]) renderThumb($(row, '[data-region="thumb"]'), media[row.dataset.id]); });
}, { rootMargin: '300px' });

const NO_FILTER = { muscle: '', pattern: '', equipment: '', video: false, own: false };

function browse(root, rows, preset) {
  const filter = { q: '', category: '', ...NO_FILTER, ...preset };
  const kitName = (e) => (e === 'none' ? 'Body weight' : e);
  const nameOf = { muscle: capital, pattern: (p) => PATTERN[p], equipment: kitName, video: () => 'With a video', own: () => 'Yours' };

  $(root, '[data-region="q"]').addEventListener('input', (event) => { filter.q = event.target.value.trim().toLowerCase(); render(); });
  $$(root, '[data-category]').forEach((chip) => chip.addEventListener('click', () => {
    filter.category = chip.dataset.category;
    $$(root, '[data-category]').forEach((c) => press(c, c === chip));
    render();
  }));
  $(root, '[data-action="filters"]').addEventListener('click', openFilters);
  $(root, '[data-region="add-own"]').addEventListener('click', () => askForExercise(root));
  const typed = () => $(root, '[data-region="q"]').value.trim();
  $(root, '[data-action="request"]').addEventListener('click', () => askForExercise(root, typed()));

  function openFilters() {
    const { root: sheet } = openSheet('tpl-filter-sheet');
    const values = {
      muscle: [...new Set(rows.map((r) => r.primary[0]).filter(Boolean))].sort(),
      pattern: Object.keys(PATTERN),
      equipment: ['none', ...[...new Set(rows.map((r) => r.equipment).filter(Boolean))].sort()],
    };
    const selects = $$(sheet, '[data-filter]');
    const toggles = $$(sheet, '[data-toggle]');
    const show = () => {
      selects.forEach((select) => { select.value = filter[select.dataset.filter]; });
      toggles.forEach((chip) => press(chip, filter[chip.dataset.toggle]));
      const n = render();
      $(sheet, '[data-region="show"]').textContent = n === 1 ? 'Show 1 exercise' : `Show ${n} exercises`;
    };
    selects.forEach((select) => {
      const key = select.dataset.filter;
      select.append(...values[key].map((value) => new Option(nameOf[key](value), value)));
      select.addEventListener('change', () => { filter[key] = select.value; show(); });
    });
    toggles.forEach((chip) => {
      const key = chip.dataset.toggle;
      chip.hidden = key === 'own' && !rows.some((r) => r.own);
      chip.addEventListener('click', () => { filter[key] = !filter[key]; show(); });
    });
    $(sheet, '[data-action="clear"]').addEventListener('click', () => { Object.assign(filter, NO_FILTER); show(); });
    show();
  }

  // Lists what fits and says how many.
  function render() {
    pictures.disconnect();
    const words = filter.q.split(/\s+/).filter(Boolean);
    const shown = rows.filter((r) => (!filter.category || r.category === filter.category)
      && (!filter.muscle || r.primary[0] === filter.muscle)
      && (!filter.pattern || r.pattern === filter.pattern)
      && (!filter.equipment || (filter.equipment === 'none' ? !r.equipment : r.equipment === filter.equipment))
      && (!filter.video || r.video) && (!filter.own || r.own)
      && words.every((w) => r.name.toLowerCase().includes(w)));
    // your own first, then exercises with a video: they show how it's done
    shown.sort((a, b) => Number(b.own) - Number(a.own) || Number(b.video) - Number(a.video) || a.name.localeCompare(b.name));
    const list = words.length ? shown : byMovement(shown);
    $(root, '[data-region="list"]').replaceChildren(...list.map((r) => (r.ways ? movement(r) : row(r))));
    fill(root, { count: `${shown.length} of ${rows.length} exercises` });
    $(root, '[data-region="empty"]').hidden = shown.length > 0;
    const request = $(root, '[data-action="request"]');
    request.hidden = shown.length > 0 || typed().length < 2;
    request.textContent = `Request “${typed()}”`;

    const set = Object.keys(NO_FILTER).filter((key) => filter[key]);
    renderList($(root, '[data-region="set"]'), 'tpl-filter-set', set.map((key) => ({ key, label: nameOf[key](filter[key]) })), (chip, { key, label }) => {
      chip.setAttribute('aria-label', `Remove filter: ${label}`);
      chip.addEventListener('click', () => { filter[key] = NO_FILTER[key]; render(); });
    });
    const badge = $(root, '[data-region="filter-count"]');
    badge.hidden = !set.length;
    badge.textContent = set.length;
    return shown.length;
  }
  render();
}

// The same movement done in several ways (barbell, dumbbells, machine) is one row that opens in place. A search lists
// every exercise by itself, and so does a filter that leaves only one way.
function byMovement(rows) {
  const families = {};
  rows.forEach((r) => { if (r.family) (families[r.family] ??= []).push(r); });
  const out = rows.filter((r) => !(families[r.family]?.length > 1));
  Object.entries(families).forEach(([name, ways]) => { if (ways.length > 1) out.push({ name, ways }); });
  const own = (r) => Number(Boolean(r.own));
  const video = (r) => Number(r.ways ? r.ways.some((x) => x.video) : r.video);
  return out.sort((a, b) => own(b) - own(a) || video(b) - video(a) || a.name.localeCompare(b.name));
}

function movement({ name, ways }) {
  const el = clone('tpl-exercise-movement');
  fill(el, { name, sub: [capital(ways.at(-1).primary[0] ?? ''), `${ways.length} ways`].filter(Boolean).join(' · ') });
  el.dataset.id = (ways.find((r) => r.video) ?? ways[0]).id; // its picture stands for all
  pictures.observe(el);
  $(el, '[data-region="ways"]').append(...ways.map((r) => row(r, true)));
  return el;
}

function row(r, inMovement = false) {
  const el = clone('tpl-exercise-row');
  fill(el, { name: r.name, sub: [...(inMovement ? [] : [CATEGORY[r.category], capital(r.primary[0] ?? '')]),
    r.equipment || 'Body weight', r.level !== 'beginner' ? LEVEL[r.level] : ''].filter(Boolean).join(' · ') });
  $(el, 'a').href = `#/exercise/${encodeURIComponent(r.id)}`;
  $(el, '[data-region="own"]').hidden = !r.own;
  el.dataset.id = r.id;
  pictures.observe(el);
  return el;
}

function press(chip, on) {
  chip.classList.toggle('is-selected', on);
  chip.setAttribute('aria-pressed', String(on));
}

async function showForm(root, rows, editing) {
  ['browse', 'results', 'add-own', 'requests'].forEach((r) => { $(root, `[data-region="${r}"]`).hidden = true; });
  const form = $(root, '[data-region="form"]');
  form.hidden = false;
  const field = (name) => form.elements.namedItem(name);
  MUSCLES.forEach((m) => {
    field('primary').append(new Option(capital(m), m));
    field('secondary').append(new Option(capital(m), m));
  });
  Object.entries(PATTERN).forEach(([key, label]) => field('pattern').append(new Option(label, key)));
  [...new Set(rows.map((r) => r.family).filter(Boolean))].sort().forEach((name) => field('family').append(new Option(name)));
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
    $$(root, '[data-region="form-pattern"], [data-region="form-family"]').forEach((el) => { el.hidden = value === 'stretch' || value === 'mobility'; });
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
    field('family').value = e.family;
    field('primary').value = e.primary[0] ?? '';
    field('secondary').value = e.secondary[0] ?? '';
    field('equipment').value = e.equipment;
    field('how').value = e.how.join('\n');
  }

  const draft = editing ? null : takeDraft(); // typed in the window before "Create it yourself"
  if (draft) {
    field('name').value = draft.name;
    field('how').value = draft.note;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const primary = field('primary').value;
    const secondary = field('secondary').value;
    const body = {
      name: field('name').value.trim(), category, logging: field('logging').value, sides: field('sides').value,
      pattern: category === 'stretch' || category === 'mobility' ? '' : field('pattern').value,
      family: category === 'stretch' || category === 'mobility' ? '' : field('family').value,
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
