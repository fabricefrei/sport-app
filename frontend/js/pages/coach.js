// Coach: quick actions first, plan changes as before/after cards.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { getActive, elapsed } from '../active-session.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';

const STARTERS = {
  goal: 'I want to change my goal or my available time.',
  sport: 'I play volleyball every Tuesday at 19:30 for 90 minutes.',
  trip: 'I’m skiing in Zermatt next Saturday and Sunday.',
  sick: 'I have a cold since yesterday.',
  why: 'Why did my squat weight go up to 82.5 kg?',
};

export async function init(root) {
  showResume(root);
  const { actions, planChange } = await api.getCoachExtras();
  const thread = $(root, '[data-region="thread"]');
  const input = $(root, '#coachx-input');

  const bubble = (from, text) => {
    const el = fill(clone('tpl-bubble'), { text });
    el.classList.add(`bubble--${from}`);
    thread.append(el);
    return el;
  };

  const changeCard = (change) => {
    const card = clone('tpl-change-card');
    renderList($(card, '[data-region="rows"]'), 'tpl-change-row', change.changes);
    $(card, '[data-action="apply"]').addEventListener('click', () => {
      $$(card, 'button').forEach((b) => { b.disabled = true; });
      card.classList.add('is-applied');
      bubble('coach', 'Done. Next week is updated and the new workouts are on your Epix and Edge.');
      showToast('Plan updated.');
    });
    $(card, '[data-action="tweak"]').addEventListener('click', () => { input.value = 'Keep Friday as planned, but '; input.focus(); });
    return card;
  };

  // Sample conversation showing a structured plan change
  bubble('user', planChange.ask);
  bubble('coach', planChange.intro).append(changeCard(planChange));

  renderList($(root, '[data-region="actions"]'), 'tpl-action', actions, (el, a) => {
    el.addEventListener('click', () => { input.value = STARTERS[a.id]; input.focus(); });
  });

  $(root, '[data-region="composer"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    bubble('user', text);
    input.value = '';
    const reply = await api.sendCoachMessage(text);
    const el = bubble('coach', reply.text);
    if (reply.proposal) {
      const card = changeCard({ changes: reply.proposal.items.map((i) => ({ day: i.label, from: '', to: i.value })) });
      $(card, '.change-card__title').textContent = 'Your profile, if you apply';
      el.append(card);
    }
    if (reply.changes) {
      const card = changeCard({ changes: reply.changes });
      $(card, '.change-card__title').textContent = 'Your week, if you apply';
      el.append(card);
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'end' });
  });

  $(root, '[data-action="voice"]').addEventListener('click', () =>
    showToast('Voice input: speak, the text appears in the box. Handy between sets.'));
}

// Running session: a small pill in the header, ticking while the coach is open.
function showResume(root) {
  const active = getActive();
  const pill = $(root, '[data-region="resume"]');
  if (!active) return;
  pill.hidden = false;
  pill.href = `#/session/${active.id}`;
  pill.setAttribute('aria-label', `Resume ${active.title}`);
  const out = $(pill, '[data-field="resumeTime"]');
  const show = () => { out.textContent = elapsed(active); };
  show();
  const tick = setInterval(() => {
    if (!document.body.contains(out)) { clearInterval(tick); return; }
    show();
  }, 1000);
}
