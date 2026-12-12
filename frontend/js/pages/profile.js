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
  const [profile, extra] = await Promise.all([api.getProfile(), api.getAvailability()]);

  fill(root, {
    name: profile.name,
    statement: `“${profile.statement}”`,
    detailTitle: SECTIONS[section] ?? '',
    sumGoal: profile.parsed[0]?.label ?? '',
    sumWeek: `${extra.days.filter((d) => d.on).length} days available`,
    sumSports: profile.ownActivities.map((a) => a.title).join(', '),
    sumFocus: `${profile.focusNotes.length} active`,
    sumDevices: extra.devices.map((d) => d.name.replace('Garmin ', '')).join(', '),
  });
  root.querySelectorAll('[data-home]').forEach((el) => { el.hidden = Boolean(section); });
  $(root, '[data-detail]').hidden = !section;
  root.querySelectorAll('[data-section]').forEach((el) => { el.hidden = el.dataset.section !== section; });
  renderList($(root, '[data-region="parsed"]'), 'tpl-me-parsed', profile.parsed);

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
      showToast(`${d.day} ${d.on ? 'added' : 'removed'}. The coach re-plans from tomorrow.`);
    });
  });

  renderList($(root, '[data-region="notes"]'), 'tpl-me-note', profile.focusNotes, (el, n) => {
    el.classList.add(`me__note--${n.kind}`);
    $(el, '[data-action="drop"]').addEventListener('click', async () => {
      await api.dropFocusNote(n.id);
      el.remove();
      showToast(`Dropped “${n.text}”. It no longer shapes the plan.`);
    });
  });

  const renderOwn = (activities) => renderList($(root, '[data-region="own"]'), 'tpl-me-own', activities.map((a) => ({
    ...a,
    detail: `${formatDuration(a.minutes)} · ${a.intensity} · ${a.loads}`,
  })), (el, a) => {
    $(el, '[data-action="remove"]').addEventListener('click', async () => {
      await api.removeOwnActivity(a.id);
      el.remove();
      showToast(`Removed ${a.title}. The coach can use that time again from next week.`);
    });
  });
  renderOwn(profile.ownActivities);
  $(root, '[data-action="add-activity"]').addEventListener('click', () => openAddActivity(async () => renderOwn((await api.getProfile()).ownActivities)));

  renderList($(root, '[data-region="devices"]'), 'tpl-me-device', extra.devices);

  if (section === 'coach') {
    const view = await api.getCoachView();
    fill(root, {
      coachProvider: `Your coach runs on ${view.provider}.`,
      networkBadge: view.leavesNetwork ? 'Leaves your network' : 'Stays in your network',
      coachLast: `Last call: ${view.lastCall.when} · ${view.lastCall.purpose} · ${view.lastCall.size}`,
      sample: view.sample,
    });
    $(root, '.me__coach-badge').classList.toggle('is-local', !view.leavesNetwork);
    renderList($(root, '[data-region="sent"]'), 'tpl-me-sent', view.sent, (el, g) => {
      renderList($(el, '[data-region="items"]'), 'tpl-me-li', g.items.map((text) => ({ text })));
    });
    renderList($(root, '[data-region="never"]'), 'tpl-me-li', view.never.map((text) => ({ text })));
  }

  $(root, '[data-action="edit-goal"]').addEventListener('click', () => askCoach('I want to change my goal: '));
  $(root, '[data-action="add-note"]').addEventListener('click', () => askCoach('Please note this for my training: '));
}

// Goal and focus notes are changed by telling the coach, who shows what it understood before saving.
function askCoach(text) {
  if (state.aiMode === 'manual') showToast('Editing this without the coach comes with manual mode, in a later version.');
  else location.hash = `#/coach/ask/${encodeURIComponent(text)}`;
}
