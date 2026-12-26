// Days off (holiday, trip, ill): tap the first and the last day and see what moves and what is left out before it is
// saved. The rules are the app's own (services/by_hand.py `mark_days_off`), no coach.
import { api } from '../api.js';
import { isoDay } from '../phone-copy.js';
import { askTwice } from './ask-twice.js';
import { busy } from './busy.js';
import { bindSegmented, handSheet, refresh } from './hand-sheet.js';
import { showToast } from './toast.js';
import { $, renderList } from '../utils/dom.js';

const WEEKS = 3; // shown at first and with every "More weeks"
const FURTHEST = 26;
const plus = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return isoDay(d); };

export async function openDaysOff(on = null) {
  let marked;
  try { marked = await api.getDaysOff(); } catch (error) { showToast(error.message || 'Could not load your days off.'); return; }
  const today = isoDay(new Date());
  const start = plus(today, -((new Date().getDay() + 6) % 7));
  let first = null;
  let last = null;
  let weeks = WEEKS;

  const sheet = await handSheet({ name: 'Days off', when: 'Tap the first and the last day.', template: 'days-off', on }, (root) => {
    const calendar = $(root, '[data-region="calendar"]');
    const button = $(root, '[data-action="save"]');
    const list = $(root, '[data-region="changes"]');
    const note = $(root, '[data-field="note"]');
    const allow = bindSegmented($(root, '[data-region="allow"]'), 'allow', () => preview());
    const isMarked = (iso) => marked.some((e) => e.from <= iso && iso <= e.to);

    const showMarked = () => {
      const box = $(root, '[data-region="marked"]');
      box.hidden = !marked.length;
      renderList(box, 'tpl-hand-marked', marked.map((e) => ({ label: `${e.label}${e.allow === 'stretch' ? ', only stretching' : ''}` })), (el, _, i) => {
        const remove = $(el, 'button');
        remove.setAttribute('aria-label', `Train again on ${marked[i].label}`);
        askTwice(remove, async () => {
          try { await api.dropDaysOff(marked[i].id); } catch (error) { showToast(error.message || 'Could not remove it.'); return; }
          marked = marked.filter((_e, n) => n !== i);
          showMarked();
          draw();
          refresh();
          showToast('These days take training again.');
        });
      });
    };

    const draw = () => {
      calendar.replaceChildren(...Array.from({ length: weeks * 7 }, (_, i) => {
        const iso = plus(start, i);
        const date = new Date(`${iso}T12:00:00`);
        const el = Object.assign(document.createElement('button'), { type: 'button', className: 'hand-cal__day' });
        el.append(String(date.getDate()));
        if (i === 0 || date.getDate() === 1) el.dataset.month = date.toLocaleDateString('en-GB', { month: 'short' });
        el.setAttribute('aria-label', date.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }));
        const chosen = first && iso >= first && iso <= last;
        el.setAttribute('aria-pressed', String(Boolean(chosen)));
        el.classList.toggle('is-chosen', Boolean(chosen));
        el.classList.toggle('is-marked', isMarked(iso));
        el.classList.toggle('is-today', iso === today);
        el.disabled = iso < today || isMarked(iso);
        el.addEventListener('click', () => {
          // The first tap is one day; the second one, if later, makes it a range; the next starts anew.
          if (first && first === last && iso > first) last = iso;
          else { first = iso; last = iso; }
          draw();
          preview();
        });
        return el;
      }));
      $(root, '[data-action="later"]').hidden = weeks >= FURTHEST;
    };

    let asked = 0;
    const preview = async () => {
      if (!first) return;
      asked += 1;
      const mine = asked;
      const days = Math.round((new Date(`${last}T12:00:00`) - new Date(`${first}T12:00:00`)) / 86400000) + 1;
      button.textContent = days > 1 ? `Keep these ${days} days free` : 'Keep this day free';
      button.disabled = true;
      let changes;
      try {
        ({ changes } = await api.markDaysOff({ first, last, allow: allow(), dry: true }));
      } catch (error) {
        if (mine !== asked || !sheet.root.isConnected) return;
        list.hidden = true;
        note.textContent = error.message;
        return;
      }
      if (mine !== asked || !sheet.root.isConnected) return;
      button.disabled = false;
      list.hidden = !changes.length;
      note.textContent = changes.length ? '' : 'Nothing is planned on these days.';
      renderList(list, 'tpl-hand-line', changes.map((c) => ({ label: c.title, before: c.from, after: c.to ? `→ ${c.to}` : 'left out' })), (el, _, i) => {
        el.classList.toggle('is-out', !changes[i].to);
        const why = changes[i].note;
        if (!why || why === 'left out') return;
        el.append(Object.assign(document.createElement('small'), { textContent: why }));
      });
    };

    $(root, '[data-action="later"]').addEventListener('click', () => { weeks += WEEKS; draw(); });
    button.textContent = 'Keep these days free';
    button.addEventListener('click', async () => {
      let answer;
      try {
        answer = await busy(button, () => api.markDaysOff({ first, last, allow: allow(), dry: false }), { done: 'Saved' });
      } catch (error) {
        showToast(error.message || 'Could not save these days.');
        return;
      }
      sheet.close();
      refresh();
      showToast(answer.message, { action: 'Undo', onAction: async () => {
        try { await api.dropDaysOff(answer.id); } catch (error) { showToast(error.message || 'Could not take it back.'); }
        refresh();
      } });
    });
    showMarked();
    draw();
  });
}
