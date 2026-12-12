// Coach: quick actions first, plan changes as before/after cards.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { getActive, elapsed } from '../active-session.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';

// Quick actions put the start of a sentence in the box; the user finishes it.
const STARTERS = {
  goal: 'I want to change my goal or my available time: ',
  sport: 'I also do this every week (what, which day, what time, how long): ',
  trip: 'I am away and cannot train as planned (when, and what is possible there): ',
  sick: 'I am sick or something hurts: ',
  why: 'Why did you choose this weight for ',
};

export async function init(root, params = []) {
  showResume(root);
  const [{ actions, planChange, context }, history] = await Promise.all([api.getCoachExtras(), api.getCoachMessages()]);
  const notes = context?.focusNotes ?? 0;
  fill(root, { chipNotes: notes === 1 ? '1 focus note' : `${notes} focus notes` });
  $(root, '[data-region="chip-garmin"]').hidden = !context?.garmin;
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
    $$(card, 'button').forEach(keepFocus);
    $(card, '[data-action="apply"]').addEventListener('click', async () => {
      $$(card, 'button').forEach((b) => { b.disabled = true; });
      try {
        const done = await api.confirmCoachProposal();
        card.classList.add('is-applied');
        bubble('coach', done.message);
        showToast('Saved.');
      } catch (error) {
        $$(card, 'button').forEach((b) => { b.disabled = false; });
        showToast(error.message);
      }
    });
    $(card, '[data-action="tweak"]').addEventListener('click', () => { input.value = 'Almost. Please change this: '; input.focus(); });
    return card;
  };

  // A proposal (profile or week) as a card with Apply inside the coach's bubble.
  const attach = (el, message) => {
    if (message.proposal) {
      const card = changeCard({ changes: message.proposal.items.map((i) => ({ day: i.label, from: '', to: i.value })) });
      $(card, '.change-card__title').textContent = message.proposal.title ?? 'Your profile, if you apply';
      el.append(card);
    }
    if (message.changes?.length) el.append(changeCard({ changes: message.changes }));
  };

  // The conversation so far; a proposal that still waits for an answer comes with its card.
  history.forEach((m) => {
    if (m.from === 'you') { bubble('user', m.text); return; }
    const last = thread.lastElementChild;
    const el = !m.text && last?.classList.contains('bubble--coach') ? last : bubble('coach', m.text);
    attach(el, m);
  });
  // Sample data only: the plan change shown as an example
  if (!history.length && planChange.ask) {
    bubble('user', planChange.ask);
    bubble('coach', planChange.intro).append(changeCard(planChange));
  }
  thread.lastElementChild?.scrollIntoView({ block: 'end' });

  renderList($(root, '[data-region="actions"]'), 'tpl-action', actions, (el, a) => {
    el.addEventListener('click', () => { input.value = STARTERS[a.id]; input.focus(); });
  });

  // Opened from another screen with a prepared message (#/coach/ask/<text>): ready to send or edit.
  if (params[0] === 'ask' && params[1]) { input.value = params[1]; input.focus(); }

  $$(root, '[data-region="composer"] button').forEach(keepFocus);
  $(root, '[data-region="composer"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    bubble('user', text).scrollIntoView({ behavior: 'smooth', block: 'end' });
    input.value = '';
    const send = $(root, '[data-region="composer"] [type="submit"]');
    const waiting = bubble('coach', 'Thinking…');
    waiting.classList.add('is-waiting');
    send.disabled = true;
    let reply;
    try {
      reply = await api.sendCoachMessage(text);
    } catch (error) {
      // No key, no connection or manual mode: show why, and give the text back to edit.
      waiting.remove();
      send.disabled = false;
      bubble('coach', error.message);
      input.value = text;
      return;
    }
    waiting.remove();
    send.disabled = false;
    const el = bubble('coach', reply.text);
    attach(el, reply);
    el.scrollIntoView({ behavior: 'smooth', block: 'end' });
  });

  $(root, '[data-action="voice"]').addEventListener('click', () =>
    showToast('Voice input is not built yet. Your keyboard’s microphone key works in the box.'));
}

// While the box has the focus the tab bar is hidden and the message bar sits lower. A tap on a button must
// not take the focus away, or the bar would jump back up under the thumb and the tap would miss.
function keepFocus(button) {
  button.addEventListener('mousedown', (event) => event.preventDefault());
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
