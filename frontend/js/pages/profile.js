// Me: what the coach plans from. Goal and training days, own sports, focus notes; gyms, the exercise library and
// Settings open their own screens. The program is on Plan. "What the coach sees" also lives here (#/profile/coach) but is opened from Settings › Coach.
import { api } from '../api.js';
import { replaceAddress } from '../back-stack.js';
import { showToast } from '../components/toast.js';
import { askTwice } from '../components/ask-twice.js';
import { setCoachContext, state } from '../state.js';
import { openAddActivity } from '../components/add-activity.js';
import { formatDuration } from '../utils/format.js';
import { $, fill, renderList } from '../utils/dom.js';

const SECTIONS = {
  goal: 'Your goal and week', sports: 'Your sports and classes', focus: 'Focus and complaints', coach: 'What the coach sees',
};
// Old addresses: the week is part of the goal screen now, devices are listed under Settings › Connections.
const MOVED = { week: '#/profile/goal', devices: '#/settings/connections' };

// Me is a short menu; each entry opens its own screen (#/profile/<section>) instead of one long page.
export async function init(root, params = []) {
  setCoachContext(root, { label: 'Me', chips: [
    { label: 'Change my goal', text: 'I want to change my goal: ' },
    { label: 'Something hurts', text: 'Something hurts: ' },
    { label: 'Add a sport or class', text: 'I want to add a sport or class I do: ' },
  ] });
  if (MOVED[params[0]]) { replaceAddress(MOVED[params[0]]); return; }
  const section = SECTIONS[params[0]] ? params[0] : null;
  const [profile, extra, programData, me] = await Promise.all([api.getProfile(), api.getAvailability(),
    api.getProgram().catch(() => ({ program: null })), api.getMe().catch(() => null)]);
  const program = programData.program;
  const name = me?.user?.displayName ?? '';

  const daysOn = extra.days.filter((d) => d.on).length;
  const short = (text, max = 60) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
  fill(root, {
    eyebrow: state.aiMode === 'manual' ? 'What you plan from' : 'What the coach plans from',
    name,
    initial: name.charAt(0).toUpperCase(),
    subtitle: profile.setupDone ? [profile.parsed[0]?.label, `${extra.days.filter((d) => d.on).length} training days`].filter(Boolean).join(' · ')
      : state.aiMode === 'manual' ? 'Nothing set up yet' : 'New here: start with the coach',
    statement: profile.statement ? `“${profile.statement}”` : 'No goal yet. Tap Edit to write one.',
    detailTitle: SECTIONS[section] ?? '',
    sumGoal: [profile.parsed[0]?.label ?? (profile.statement ? short(profile.statement, 40) : 'No goal yet'),
      `${daysOn} ${daysOn === 1 ? 'day' : 'days'} a week`].join(' · '),
    sumGyms: 'What each gym has',
    sumSports: profile.ownActivities.map((a) => a.title).join(', ') || 'None yet',
    sumFocus: `${profile.focusNotes.length} active`,
    constraints: profile.constraints === 'No injuries.' ? 'No injuries entered, so none are assumed.' : `Constraints: ${profile.constraints}`,
  });
  root.querySelectorAll('[data-home]').forEach((el) => { el.hidden = Boolean(section); });
  $(root, '[data-detail]').hidden = !section;
  root.querySelectorAll('[data-section]').forEach((el) => { el.hidden = el.dataset.section !== section; });
  renderList($(root, '[data-region="parsed"]'), 'tpl-me-parsed', profile.parsed);
  // The weekly structure agreed with the coach before planning; every weekly plan follows it.
  // Once a program exists it carries the agreed week (Your program), so it is not repeated here.
  const approach = program ? null : profile.approach;
  $(root, '[data-region="approach-box"]').hidden = !approach;
  if (approach) {
    fill(root, { agreedOn: approach.agreedOn ? `(${approach.agreedOn})` : '' });
    renderList($(root, '[data-region="approach"]'), 'tpl-me-approach', approach.week.map((w) => ({
      head: [w.label, w.times, w.minutes].filter(Boolean).join(' · '),
      detail: w.detail,
    })));
  }

  renderList($(root, '[data-region="days"]'), 'tpl-me-day', extra.days, (el, d) => {
    const btn = $(el, '.me__day');
    const show = (on) => {
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
    };
    show(d.on);
    btn.addEventListener('click', async () => {
      const on = !d.on;
      try {
        await api.saveAvailability([{ day: d.day, on }]);
      } catch {
        showToast('Could not save that day. Try again.');
        return;
      }
      d.on = on;
      show(d.on);
      showToast(state.aiMode === 'manual' ? `${d.day} ${d.on ? 'added' : 'removed'}.`
        : `${d.day} ${d.on ? 'added' : 'removed'}. Plan the week again on the Plan screen to use it.`);
    });
  });

  const renderNotes = (notes) => {
    $(root, '[data-region="notes-empty"]').hidden = notes.length > 0;
    fill(root, { sumFocus: `${notes.length} active` });
    renderList($(root, '[data-region="notes"]'), 'tpl-me-note', notes, (el, n) => {
      el.classList.add(`me__note--${n.kind}`);
      $(el, '[data-action="drop"]').addEventListener('click', async () => {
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

  const renderOwn = (activities) => {
    $(root, '[data-region="own-empty"]').hidden = activities.length > 0;
    fill(root, { sumSports: activities.map((a) => a.title).join(', ') || 'None yet' });
    renderList($(root, '[data-region="own"]'), 'tpl-me-own', activities.map((a) => ({
      ...a,
      detail: `${formatDuration(a.minutes)} · ${a.intensity} · ${a.loads}`,
    })), (el, a) => {
      askTwice($(el, '[data-action="remove"]'), async () => {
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

  if (section === 'coach') {
    // Opened from Settings › Coach: back goes there.
    $(root, '[data-region="detail-back"]').href = '#/settings/coach';
    fill(root, { detailBack: 'Settings' });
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

  // The goal can also be changed by telling the coach, who shows what it understood before saving.
  $(root, '[data-action="edit-goal"]').addEventListener('click', () => {
    location.hash = `#/coach/ask/${encodeURIComponent('I want to change my goal: ')}`;
  });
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
  $(root, '[data-action="add-note"]').addEventListener('click', () => { form.hidden = false; input.focus(); });
  $(root, '[data-action="cancel-note"]').addEventListener('click', () => { form.hidden = true; input.value = ''; });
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
    form.hidden = true;
    showToast(state.aiMode === 'manual' ? 'Saved.' : 'Saved. The coach uses it from the next plan.');
  });
}
