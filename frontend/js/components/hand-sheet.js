// The window for changing the plan by hand: one card whose content changes from step to step (menu → day → done).
import { api } from '../api.js';
import { busy } from './busy.js';
import { openSheet } from './sheet.js';
import { showToast } from './toast.js';
import { $, clone, fill } from '../utils/dom.js';
import { setIcon } from '../utils/kind-icon.js';
import { loadPartial } from '../utils/partials.js';

export const refresh = () => window.dispatchEvent(new Event('sport:refresh'));

// Shows <template id="tpl-hand-<template>"> under that title. `on`: the window that is open already; its content
// changes in place. `ready(root)` fills it before it is seen. Returns { root, close, step }.
export async function handSheet({ name, when = '', template, on = null }, ready = () => {}) {
  await loadPartial('by-hand');
  const sheet = on ?? openSheet('tpl-hand');
  const show = async (body) => {
    fill(sheet.root, { handName: name, handWhen: when });
    $(sheet.root, '[data-field="handWhen"]').hidden = !when;
    body.replaceChildren(document.getElementById(`tpl-hand-${template}`).content.cloneNode(true));
    await ready(sheet.root);
  };
  if (on) await on.step(show);
  else await show($(sheet.root, '.sheet__body'));
  return sheet;
}

// Rows to tap: { icon or workout, label, note, run, danger, ai }.
export function rows(box, items) {
  box.replaceChildren(...items.map((item) => {
    const el = fill(clone(item.workout ? 'tpl-hand-workout' : 'tpl-hand-row'), { label: item.label, title: item.label, note: item.note ?? '' });
    if (item.workout) {
      $(el, '.kind').classList.add(`kind--${item.workout.kind}`);
      setIcon($(el, '.kind'), item.workout);
    } else $(el, 'use').setAttribute('href', `#i-${item.icon}`);
    el.classList.toggle('is-danger', Boolean(item.danger));
    if (item.ai) el.dataset.ai = '';
    el.addEventListener('click', () => item.run(el));
    return el;
  }));
  box.hidden = !items.length;
}

// One of several chips or parts of a segmented control. onPick(value) runs when another one is tapped.
export function pickOne(box, options, chosen, onPick, chip = 'chip') {
  box.replaceChildren(...options.map(([label, value]) => {
    const el = Object.assign(document.createElement('button'), { type: 'button', className: chip, textContent: label });
    el.setAttribute('role', 'radio');
    const show = (on) => { el.classList.toggle('is-selected', on); el.setAttribute('aria-checked', String(on)); };
    show(value === chosen);
    el.addEventListener('click', () => {
      [...box.children].forEach((other) => { other.classList.remove('is-selected'); other.setAttribute('aria-checked', 'false'); });
      show(true);
      onPick(value);
    });
    return el;
  }));
}

// The two parts of a segmented control that stands in the template. Returns the way to read it.
export function bindSegmented(box, key, onPick = () => {}) {
  const parts = [...box.querySelectorAll('button')];
  parts.forEach((part) => part.addEventListener('click', () => {
    parts.forEach((p) => { p.classList.toggle('is-selected', p === part); p.setAttribute('aria-checked', String(p === part)); });
    onPick();
  }));
  return () => parts.find((p) => p.classList.contains('is-selected')).dataset[key];
}

// "Use every week": what the user changed in this workout goes into the program. Shown while the program could take it.
export function offerEveryWeek(root, id, on, before = null) {
  const button = $(root, '[data-action="every-week"]');
  button.hidden = !on;
  button.onclick = async () => {
    try {
      const answer = await busy(button, async () => { await before?.(); return api.everyWeek(id); });
      sayDone(answer);
    } catch (error) { showToast(error.message || 'Could not take it over.'); }
  };
}

// The server's answer to a change: what happened, with Undo.
export function sayDone({ message, undo }) {
  refresh();
  showToast(message, { action: 'Undo', onAction: async () => {
    try { await api.undoChange(undo); } catch (error) { showToast(error.message || 'Could not take it back.'); }
    refresh();
  } });
}
