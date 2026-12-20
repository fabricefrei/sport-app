import { api } from '../api.js';
import { CATEGORY, LEVEL, PATTERN, capital } from '../utils/exercise-info.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

// The whole library is small (about 400 rows): load it once and filter on the phone.
export async function init(root) {
  const rows = await api.searchExercises({ limit: 600 });
  const filter = { q: '', category: '', muscle: '', pattern: '', equipment: '', video: false };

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
  const video = $(root, '[data-action="video"]');
  video.addEventListener('click', () => {
    filter.video = !filter.video;
    video.classList.toggle('is-selected', filter.video);
    video.setAttribute('aria-pressed', String(filter.video));
    render();
  });

  function render() {
    const words = filter.q.split(/\s+/).filter(Boolean);
    const shown = rows.filter((r) => (!filter.category || r.category === filter.category)
      && (!filter.muscle || r.primary[0] === filter.muscle)
      && (!filter.pattern || r.pattern === filter.pattern)
      && (!filter.equipment || (filter.equipment === 'none' ? !r.equipment : r.equipment === filter.equipment))
      && (!filter.video || r.video)
      && words.every((w) => r.name.toLowerCase().includes(w)));
    // exercises with a video first: they show how it's done
    shown.sort((a, b) => Number(b.video) - Number(a.video) || a.name.localeCompare(b.name));
    renderList($(root, '[data-region="list"]'), 'tpl-exercise-row', shown.map((r) => ({
      ...r,
      sub: [CATEGORY[r.category], capital(r.primary[0] ?? ''), r.equipment || 'Body weight',
        r.level !== 'beginner' ? LEVEL[r.level] : ''].filter(Boolean).join(' · '),
    })), (el, r) => {
      $(el, 'a').href = `#/exercise/${encodeURIComponent(r.id)}`;
      $(el, '[data-region="video"]').hidden = !r.video;
    });
    fill(root, { count: `${shown.length} of ${rows.length} exercises` });
    $(root, '[data-region="empty"]').hidden = shown.length > 0;
  }
  render();
}
