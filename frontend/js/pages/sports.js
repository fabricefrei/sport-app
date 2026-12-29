// Sports library: every sport the app recognises, with its icon and roughly what an hour of it takes, and the user's own.
// Logging, fixed activities, the week and the calories for Health Connect all go by this list (js/utils/sports.js).
import { api } from '../api.js';
import { askTwice } from '../components/ask-twice.js';
import { busy } from '../components/busy.js';
import { pickOne } from '../components/hand-sheet.js';
import { openLogActivity } from '../components/log-activity.js';
import { openSheet } from '../components/sheet.js';
import { showToast } from '../components/toast.js';
import { $, clone, fill, renderList } from '../utils/dom.js';
import { setIcon } from '../utils/kind-icon.js';
import { allSports, ownSports, setOwnSports } from '../utils/sports.js';
import { SPORTS } from '../utils/sports-list.js';

const KINDS = { other: 'Sport or class', endurance: 'Endurance', mobility: 'Stretching', strength: 'Gym' };
const EFFORTS = { light: ['Light', 'Like an easy walk'], medium: ['Medium', 'Like a dance class'], hard: ['Hard', 'Like football'] };
const ICONS = ['user', 'run', 'walk', 'trekking', 'bike', 'swimming', 'kayak', 'ripple', 'sailboat', 'mountain', 'snowboarding', 'ski-jumping',
  'ice-skating', 'roller-skating', 'skateboarding', 'gymnastics', 'yoga', 'stretching', 'jump-rope', 'karate', 'swords', 'target', 'ball-football',
  'ball-basketball', 'ball-volleyball', 'ball-tennis', 'ping-pong', 'ball-bowling', 'disc-golf', 'golf', 'horse', 'plant-2'];

const plain = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
// Found by either name, or by a word it is recognised by ("Töggele" finds nothing, "bouldern" does)
const fits = (sport, q) => [sport.name, sport.de, ...sport.words.map((w) => w.replace(/^[*=]/, ''))].some((name) => plain(name).includes(q));

export async function init(root) {
  let { kcal, kg, own } = await api.getSports();
  setOwnSports(own);
  const input = $(root, '[data-region="q"]');
  const found = $(root, '[data-region="found"]');
  const groups = $(root, '[data-region="groups"]');

  const about = (sport) => (kcal[sport.key] ? `≈ ${Math.round(kcal[sport.key] / 10) * 10}` : '');
  const list = (el, sports) => renderList(el, 'tpl-sports-row', sports.map((s) => ({ ...s, kcal: `${about(s)} kcal/h` })), (row, sport) => {
    const tile = $(row, '.kind');
    tile.classList.add(`kind--${sport.kind}`);
    setIcon(tile, { kind: sport.kind, sport: sport.key });
    $(row, '[data-field="de"]').hidden = !sport.de || sport.de === sport.name;
    $(row, 'button').addEventListener('click', () => openSport(sport));
  });

  [...new Set(SPORTS.map((s) => s.group))].forEach((group) => {
    const sports = SPORTS.filter((s) => s.group === group);
    const el = fill(clone('tpl-sports-group'), { group, count: String(sports.length) });
    list($(el, '[data-region="list"]'), sports);
    groups.append(el);
  });
  fill(root, { weight: kg ? `Active calories an hour at a moderate pace, at ${kg} kg.`
    : 'Active calories an hour at a moderate pace, at 70 kg. Add your weight under Progress › Body.' });

  // Searching: one flat list. Otherwise your own sports, above the groups.
  function render() {
    const q = plain(input.value.trim());
    const sports = q ? allSports().filter((s) => fits(s, q)) : ownSports();
    found.hidden = !q && !sports.length;
    groups.hidden = Boolean(q);
    fill(found, { foundTitle: q ? 'Found' : 'Yours' });
    list($(root, '[data-region="found-list"]'), sports);
    $(root, '[data-region="none"]').hidden = sports.length > 0;
  }
  const changed = (view) => {
    ({ kcal, kg, own } = view);
    setOwnSports(own);
    if (root.isConnected) render(); // else left meanwhile
  };

  function openSport(sport) {
    const mine = sport.group === 'Yours';
    const { root: sheet, close } = openSheet('tpl-sport');
    fill(sheet, {
      name: sport.name,
      meta: [sport.de !== sport.name && sport.de, KINDS[sport.kind]].filter(Boolean).join(' · '),
      energy: `About ${Math.round(kcal[sport.key] / 10) * 10} active kcal an hour`,
      note: sport.part ? `Lifts, breaks and waiting are left out: about ${Math.round(sport.part * 60)} minutes of an hour count.` : '',
    });
    $(sheet, '[data-field="note"]').hidden = !sport.part;
    $(sheet, '[data-region="own"]').hidden = !mine;
    $(sheet, '[data-action="log"]').addEventListener('click', () => { close(); openLogActivity(null, sport.name); });
    $(sheet, '[data-action="change"]').addEventListener('click', () => { close(); openForm(sport); });
    askTwice($(sheet, '[data-action="delete"]'), async () => {
      close();
      try { changed(await api.deleteSport(sport.key)); } catch (error) { showToast(error.message || 'Could not delete it.'); return; }
      showToast(`${sport.name} deleted. What you did of it stays.`, { action: 'Undo', onAction: async () => {
        try { changed(await api.restoreSport(sport.key)); } catch (error) { showToast(error.message || 'Could not take it back.'); }
      } });
    }, { question: 'Tap again' });
  }

  function openForm(sport = null) {
    const { root: sheet, close } = openSheet('tpl-sport-form');
    const values = { kind: sport?.kind ?? 'other', effort: sport?.effort ?? 'medium', icon: sport?.icon ?? 'user' };
    const name = $(sheet, '[data-input="name"]');
    const save = $(sheet, '[data-action="save"]');
    const icons = $(sheet, '[data-region="icons"]');
    name.value = sport?.name ?? input.value.trim();
    const show = () => {
      save.disabled = name.value.trim().length < 2;
      $(sheet, '[data-region="effort-field"]').hidden = values.kind === 'mobility'; // stretching counts the same everywhere
      fill(sheet, { formTitle: sport ? 'Change your sport' : 'Your own sport', like: EFFORTS[values.effort][1] });
      icons.childNodes.forEach((el) => {
        el.classList.toggle('is-selected', el.dataset.icon === values.icon);
        el.setAttribute('aria-checked', String(el.dataset.icon === values.icon));
      });
    };
    pickOne($(sheet, '[data-region="kind"]'), ['other', 'endurance', 'mobility'].map((k) => [KINDS[k], k]), values.kind, (kind) => { values.kind = kind; show(); });
    pickOne($(sheet, '[data-region="effort"]'), Object.entries(EFFORTS).map(([k, [label]]) => [label, k]), values.effort, (effort) => { values.effort = effort; show(); });
    icons.replaceChildren(...ICONS.map((icon) => {
      const el = clone('tpl-sport-icon');
      el.dataset.icon = icon;
      el.setAttribute('aria-label', icon.replace(/-/g, ' '));
      $(el, 'use').setAttribute('href', `#i-${icon}`);
      el.addEventListener('click', () => { values.icon = icon; show(); });
      return el;
    }));
    name.addEventListener('input', show);
    save.addEventListener('click', async () => {
      const body = { ...values, name: name.value.trim() };
      try {
        const view = await busy(save, () => (sport ? api.updateSport(sport.key, body) : api.addSport(body)), { done: 'Saved' });
        input.value = '';
        changed(view);
        close();
      } catch (error) {
        showToast(error.message || 'Could not save it.');
      }
    });
    show();
  }

  input.addEventListener('input', render);
  $(root, '[data-action="add"]').addEventListener('click', () => openForm());
  render();
}
