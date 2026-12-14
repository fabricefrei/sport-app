// Me: goal in your own words, the week as tappable days, notes and devices.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { state } from '../state.js';
import { openAddActivity } from '../components/add-activity.js';
import { formatDuration } from '../utils/format.js';
import { $, fill, renderList } from '../utils/dom.js';

const SECTIONS = {
  goal: 'Your goal', week: 'Your week', sports: 'Your sports and classes', focus: 'Focus and complaints', devices: 'Devices',
  coach: 'What the coach sees',
};

// Me is a short menu; each entry opens its own screen (#/profile/<section>) instead of one long page.
export async function init(root, params = []) {
  const section = SECTIONS[params[0]] ? params[0] : null;
  const [profile, extra, programData] = await Promise.all([api.getProfile(), api.getAvailability(), api.getProgram().catch(() => ({ program: null }))]);
  const program = programData.program;

  const daysOn = extra.days.filter((d) => d.on).length;
  const short = (text, max = 60) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
  fill(root, {
    name: profile.name,
    initial: (profile.name || '?').trim().charAt(0).toUpperCase(),
    subtitle: profile.setupDone ? `${daysOn} training ${daysOn === 1 ? 'day' : 'days'} a week` : 'New here: start with the coach',
    statement: profile.statement ? `“${profile.statement}”` : 'No goal yet. Tap Edit to write one.',
    detailTitle: SECTIONS[section] ?? '',
    sumProgram: !program ? 'Not made yet' : program.ended ? 'Ended · review with the coach' : `Week ${program.week} of ${program.weeks} · ${program.name}`,
    sumGoal: profile.parsed[0]?.label ?? (profile.statement ? short(profile.statement) : 'Not set yet'),
    sumWeek: `${daysOn} ${daysOn === 1 ? 'day' : 'days'} available`,
    sumSports: profile.ownActivities.map((a) => a.title).join(', ') || 'None yet',
    sumFocus: `${profile.focusNotes.length} active`,
    sumDevices: extra.devices.map((d) => d.name.replace('Garmin ', '')).join(', ') || 'None yet',
    constraints: profile.constraints === 'No injuries.' ? 'No injuries entered, so none are assumed.' : `Constraints: ${profile.constraints}`,
  });
  root.querySelectorAll('[data-home]').forEach((el) => { el.hidden = Boolean(section); });
  $(root, '[data-detail]').hidden = !section;
  root.querySelectorAll('[data-section]').forEach((el) => { el.hidden = el.dataset.section !== section; });
  renderList($(root, '[data-region="parsed"]'), 'tpl-me-parsed', profile.parsed);
  // The weekly structure agreed with the coach before planning; every weekly plan follows it.
  const approach = profile.approach;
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
      $(el, '[data-action="remove"]').addEventListener('click', async () => {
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

  renderList($(root, '[data-region="devices"]'), 'tpl-me-device', extra.devices);
  $(root, '[data-region="devices-empty"]').hidden = extra.devices.length > 0;

  if (section === 'coach') {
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
