// Me (lean since 2026-12-22): the goal in one line and the training days as circles, both changed right here,
// focus and complaints open below them, the rest folds open in place: your words with what the coach understood, sports
// and classes. Gyms, the
// exercise library and Settings open their own screens, the program is on Plan. "What the coach sees" also lives here
// (#/profile/coach) but is opened from Settings › Coach.
import { api } from '../api.js';
import { replaceAddress } from '../back-stack.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { setCoachContext, state } from '../state.js';
import { openAddActivity } from '../components/add-activity.js';
import { switchTrainingDay } from '../components/training-day.js';
import { $, $$, fill, renderList } from '../utils/dom.js';

// Old addresses: goal, week, sports and focus were screens of their own; devices are listed under Settings › Connections.
const MOVED = { goal: '#/profile', week: '#/profile', sports: '#/profile', focus: '#/profile', devices: '#/settings/connections' };

export async function init(root, params = []) {
  setCoachContext(root, { label: 'Me', chips: [
    { label: 'Change my goal', text: 'I want to change my goal: ' },
    { label: 'Something hurts', text: 'Something hurts: ' },
    { label: 'Add a sport or class', text: 'I want to add a sport or class I do: ' },
  ] });
  if (MOVED[params[0]]) { replaceAddress(MOVED[params[0]]); return; }
  const coachView = params[0] === 'coach';
  $$(root, '[data-home]').forEach((el) => { el.hidden = coachView; });
  $$(root, '[data-coach-view]').forEach((el) => { el.hidden = !coachView; });
  await (coachView ? showCoachView(root) : showHome(root));
}

async function showHome(root) {
  const [profile, extra, programData, gyms] = await Promise.all([api.getProfile(), api.getAvailability(),
    api.getProgram().catch(() => ({ program: null })), api.getGyms().catch(() => [])]);

  // The goal in one line: what the coach understood first, else the start of the user's own words.
  const short = (text, max = 70) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
  const understood = (profile.parsed[0]?.label ?? '').replace(/^Priority: /, '');
  const goal = understood || short(profile.statement ?? '') || 'No goal yet';
  fill(root, {
    goalLine: goal.charAt(0).toUpperCase() + goal.slice(1),
    statement: profile.statement ? `“${profile.statement}”` : 'No goal yet. Tap Edit to write one.',
    gymName: gyms.find((g) => g.active)?.name ?? '',
    constraints: profile.constraints === 'No injuries.' ? '' : `Constraints: ${profile.constraints}`,
  });
  $(root, '[data-field="constraints"]').hidden = profile.constraints === 'No injuries.';
  renderList($(root, '[data-region="parsed"]'), 'tpl-me-parsed', profile.parsed);
  $(root, '[data-region="parsed-box"]').hidden = !profile.parsed.length;
  // The weekly structure agreed with the coach before planning; every weekly plan follows it.
  // Once a program exists it carries the agreed week (Your program), so it is not repeated here.
  const approach = programData.program ? null : profile.approach;
  $(root, '[data-region="approach-box"]').hidden = !approach;
  if (approach) {
    fill(root, { agreedOn: approach.agreedOn ? `(${approach.agreedOn})` : '' });
    renderList($(root, '[data-region="approach"]'), 'tpl-me-approach', approach.week.map((w) => ({
      head: [w.label, w.times, w.minutes].filter(Boolean).join(' · '),
      detail: w.detail,
    })));
  }

  // The training days: a tap switches one on or off.
  renderList($(root, '[data-region="days"]'), 'tpl-me-day', extra.days.map((d) => ({ letter: d.day.charAt(0) })), (el, _, i) => {
    const d = extra.days[i];
    const btn = $(el, '.me__day');
    btn.setAttribute('aria-label', d.day);
    const show = () => {
      btn.classList.toggle('is-on', d.on);
      btn.setAttribute('aria-pressed', String(d.on));
    };
    show();
    btn.addEventListener('click', async () => {
      const on = !d.on;
      // With a program the plan follows at once; a day switched off asks where its training goes.
      if (programData.program && !programData.program.ended) {
        try { await switchTrainingDay(d.day, on, extra.days, programData.program); } catch (error) { showToast(error.message || 'Could not save that day. Try again.'); }
        return;
      }
      try {
        await api.saveAvailability([{ day: d.day, on }]);
      } catch {
        showToast('Could not save that day. Try again.');
        return;
      }
      d.on = on;
      show();
      showToast(state.aiMode === 'manual' ? `${d.day} ${d.on ? 'added' : 'removed'}.`
        : `${d.day} ${d.on ? 'added' : 'removed'}. Plan the week again on the Plan screen to use it.`);
    });
  });

  const renderNotes = (notes) => {
    $(root, '[data-region="notes-empty"]').hidden = notes.length > 0;
    renderList($(root, '[data-region="notes"]'), 'tpl-me-line', notes.map((n) => ({ title: n.text, when: '' })), (el, _, i) => {
      const n = notes[i];
      const remove = $(el, 'button');
      remove.setAttribute('aria-label', `Drop “${n.text}”`);
      askTwice(remove, async () => {
        try {
          renderNotes((await api.dropFocusNote(n.id)).focusNotes);
        } catch {
          showToast('Could not drop that note. Try again.');
          return;
        }
        showToast(`Dropped “${n.text}”. It no longer shapes the plan.`);
      });
    });
  };
  renderNotes(profile.focusNotes);
  bindNoteForm(root, renderNotes);

  // "Every Tuesday, 20:00" is "Tue, 20:00" in a row.
  const when = (a) => a.when.replace(/^(?:Every|Once ·) (\w{3})\w*/, '$1');
  const renderOwn = (activities) => {
    fill(root, { nSports: activities.length ? String(activities.length) : '' });
    $(root, '[data-region="own-empty"]').hidden = activities.length > 0;
    renderList($(root, '[data-region="own"]'), 'tpl-me-line', activities.map((a) => ({ title: a.title, when: when(a) })), (el, _, i) => {
      const a = activities[i];
      const remove = $(el, 'button');
      remove.setAttribute('aria-label', `Remove ${a.title}`);
      askTwice(remove, async () => {
        try {
          renderOwn((await api.removeOwnActivity(a.id)).ownActivities);
        } catch {
          showToast('Could not remove it. Try again.');
          return;
        }
        showToast(`Removed ${a.title}. That time is free for the next plan.`);
      });
    });
  };
  renderOwn(profile.ownActivities);
  $(root, '[data-action="add-activity"]').addEventListener('click', () => openAddActivity(async () => renderOwn((await api.getProfile()).ownActivities)));
}

// What the coach sees: what goes out with each call, the models and the cost.
async function showCoachView(root) {
  const view = await api.getCoachView();
  fill(root, {
    coachProvider: `Your coach runs on ${view.provider}${view.model ? `, model ${view.model}` : ''}.`,
    networkBadge: view.leavesNetwork ? 'Leaves your network' : 'Stays in your network',
    coachLast: `Last call: ${[view.lastCall.when, view.lastCall.purpose, view.lastCall.model, view.lastCall.size].filter(Boolean).join(' · ')}`,
    usageMonth: view.usage.month,
    usageModels: view.usage.models ? `Models that answered: ${view.usage.models}` : '',
    sample: view.sample,
  });
  $(root, '.me__coach-badge').classList.toggle('is-local', !view.leavesNetwork);
  renderList($(root, '[data-region="sent"]'), 'tpl-me-sent', view.sent, (el, g) => {
    renderList($(el, '[data-region="items"]'), 'tpl-me-li', g.items.map((text) => ({ text })));
  });
  renderList($(root, '[data-region="never"]'), 'tpl-me-li', view.never.map((text) => ({ text })));
  // Every call with the model that really answered, so a model set in Settings can be checked here.
  renderList($(root, '[data-region="calls"]'), 'tpl-me-call', view.usage.calls.map((c) => ({
    purpose: c.purpose,
    cost: c.cost,
    line: [c.when, c.model, c.tokens, ['ok', 'tool_use'].includes(c.outcome) ? '' : c.outcome].filter(Boolean).join(' · '),
  })));
  $(root, '[data-region="calls-empty"]').hidden = view.usage.calls.length > 0;
}

// Focus notes and complaints are typed in directly; they reach every plan until dropped.
function bindNoteForm(root, renderNotes) {
  const form = $(root, '[data-region="note-form"]');
  const input = $(root, '#me-note-text');
  const kinds = [...form.querySelectorAll('[data-kind]')];
  let kind = 'focus';
  const pick = (k) => {
    kind = k;
    kinds.forEach((b) => {
      b.classList.toggle('is-selected', b.dataset.kind === k);
      b.setAttribute('aria-pressed', String(b.dataset.kind === k));
    });
    input.placeholder = k === 'complaint' ? 'e.g. Neck hurts on the bike' : 'e.g. More work for legs';
  };
  kinds.forEach((b) => b.addEventListener('click', () => pick(b.dataset.kind)));
  const add = $(root, '[data-action="add-note"]');
  const open = (on) => { form.hidden = !on; add.hidden = on; };
  add.addEventListener('click', () => { open(true); input.focus(); });
  $(root, '[data-action="cancel-note"]').addEventListener('click', () => { open(false); input.value = ''; });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) { input.focus(); return; }
    try {
      renderNotes((await api.addFocusNote(kind, text)).focusNotes);
    } catch (error) {
      showToast(error.message || 'Could not save the note. Try again.');
      return;
    }
    input.value = '';
    open(false);
    showToast(state.aiMode === 'manual' ? 'Saved.' : 'Saved. The coach uses it from the next plan.');
  });
}
