// What a screen shows when there is nothing yet, or while the coach works for minutes (owner's picks of 2026-12-22):
// the theme's bird with one sentence and one way on, and the steps of a long job with the current one spinning.
import { clone, fill, $ } from '../utils/dom.js';
import { loadPartial } from '../utils/partials.js';

export const icon = (el, name) => $(el, 'use').setAttribute('href', `assets/icons/tabler.svg#${name}`);

// An empty page: the bird of the theme, a title, a line and a link. Fills `box` and shows it.
export async function showEmpty(box, { title, text, link }) {
  await loadPartial('states');
  const el = clone('tpl-empty');
  fill(el, { title, text });
  const go = $(el, 'a');
  go.hidden = !link;
  if (link) [go.textContent, go.href] = link;
  box.replaceChildren(el);
  box.hidden = false;
}

export async function birdInto(box) {
  await loadPartial('states');
  box.replaceChildren(clone('tpl-empty').querySelector('.theme-bird'));
}

// steps: [{ label, state: 'done' | 'now' | 'next' }], as the planning job reports them. Without steps nothing shows.
export function renderSteps(list, steps = []) {
  list.className = 'steps';
  list.hidden = !steps.length;
  const key = steps.map((s) => s.state).join();
  if (list.dataset.key === key) return; // the spinner keeps turning between two polls
  list.dataset.key = key;
  list.setAttribute('role', 'status');
  list.replaceChildren(...steps.map(({ label, state }) => {
    const li = document.createElement('li');
    li.className = `steps__item is-${state}`;
    if (state === 'now') li.setAttribute('aria-current', 'step');
    const mark = document.createElement('span');
    mark.className = 'steps__mark';
    mark.setAttribute('aria-hidden', 'true');
    if (state === 'done') mark.innerHTML = '<svg class="icon"><use href="assets/icons/tabler.svg#check"/></svg>';
    if (state === 'now') mark.append(Object.assign(document.createElement('span'), { className: 'btn__spin' }));
    li.append(mark, label);
    return li;
  }));
}
