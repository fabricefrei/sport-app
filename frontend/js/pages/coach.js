// Coach: the conversation inside the coach's card (components/coach-card.js), plan changes as before/after cards.
// The card opens about the page behind it: its name on top, its chips (setCoachContext in js/state.js) above the message box;
// earlier messages fold away behind "Earlier", except a card that still waits for an answer. Getting started happens here
// (#/coach/start, from Today and Plan): while nothing is agreed the coach greets the user and offers two ways in,
// telling it freely or answering its questions (the template behind them is ai/intake.py). Once the profile card is
// applied, or Setup is saved (#/coach/approach), the coach suggests a weekly approach; applying it plans the week.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { waitForPlan } from '../components/plan-job.js';
import { getActive, elapsed } from '../active-session.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { coachContextOf } from '../state.js';
import { renderRichText } from '../utils/rich-text.js';

export async function init(root, params = []) {
  showResume(root);
  const [history, profile, programData] = await Promise.all([
    api.getCoachMessages(), api.getProfile(), api.getProgram().catch(() => ({ program: null }))]);
  const scroller = $(root, '[data-region="scroll"]');
  const thread = $(root, '[data-region="thread"]');
  const input = $(root, '#coachx-input');
  const toEnd = (smooth) => scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });

  const bubble = (from, text) => {
    const el = clone('tpl-bubble');
    const body = $(el, '.bubble__text');
    // The coach writes light Markdown; your own words stay exactly as typed.
    if (from === 'coach') renderRichText(body, text);
    else body.textContent = text;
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
        // Getting started: the profile is enough to plan from now, so the coach suggests the week straight away.
        if (done.suggestApproach) suggestApproach(false);
      } catch (error) {
        $$(card, 'button').forEach((b) => { b.disabled = false; });
        showToast(error.message);
      }
    });
    $(card, '[data-action="tweak"]').addEventListener('click', () => { setInput('Almost. Please change this: '); input.focus(); });
    return card;
  };

  // An agreed approach starts planning the week in the background: say so, and say when the plan is there.
  const followPlan = async (job) => {
    if (!job) return;
    const done = await waitForPlan(() => document.body.contains(thread));
    if (!done) return;
    bubble('coach', done.status === 'done' ? `${done.message} You find it on Training and Plan.` : done.message);
    toEnd(true);
  };

  const approachCard = (approach) => {
    const card = clone('tpl-approach-card');
    const texts = (items) => items.map((text) => ({ text }));
    renderList($(card, '[data-region="understood"]'), 'tpl-approach-text', texts(approach.understood));
    renderList($(card, '[data-region="week"]'), 'tpl-approach-line', approach.week, (el, line) => { el.dataset.kind = line.kind; });
    renderList($(card, '[data-region="questions"]'), 'tpl-approach-text', texts(approach.questions));
    $(card, '[data-region="questions-box"]').hidden = !approach.questions.length;
    $$(card, 'button').forEach(keepFocus);
    $(card, '[data-action="apply"]').addEventListener('click', async () => {
      $$(card, 'button').forEach((b) => { b.disabled = true; });
      try {
        const done = await api.confirmCoachProposal();
        card.classList.add('is-applied');
        bubble('coach', done.message);
        toEnd(true);
        followPlan(done.job);
      } catch (error) {
        $$(card, 'button').forEach((b) => { b.disabled = false; });
        showToast(error.message);
      }
    });
    $(card, '[data-action="tweak"]').addEventListener('click', () => { setInput('Change this: '); input.focus(); });
    return card;
  };

  // A multi-week program: applied with the same button; the server has already refilled the week, no plan job follows.
  const programCard = (program) => {
    const card = clone('tpl-program-card');
    fill(card, { name: program.name, weeks: `${program.weeks} ${program.weeks === 1 ? 'week' : 'weeks'}`, summary: program.summary, split: program.split });
    renderList($(card, '[data-region="goals"]'), 'tpl-approach-text', program.goals.map((text) => ({ text })));
    renderList($(card, '[data-region="days"]'), 'tpl-program-card-day', program.days.map((d) => ({ day: d.day, text: d.workouts.join(' + ') || 'Rest' })));
    $$(card, 'button').forEach(keepFocus);
    $(card, '[data-action="apply"]').addEventListener('click', async () => {
      $$(card, 'button').forEach((b) => { b.disabled = true; });
      try {
        const done = await api.confirmCoachProposal();
        card.classList.add('is-applied');
        bubble('coach', done.message);
        toEnd(true);
      } catch (error) {
        $$(card, 'button').forEach((b) => { b.disabled = false; });
        showToast(error.message);
      }
    });
    $(card, '[data-action="tweak"]').addEventListener('click', () => { setInput('Change this: '); input.focus(); });
    return card;
  };

  // A proposal (profile, week, approach or program) as a card with Apply inside the coach's bubble.
  const attach = (el, message) => {
    if (message.approach) el.append(approachCard(message.approach));
    if (message.program) el.append(programCard(message.program));
    if (message.proposal) {
      const card = changeCard({ changes: message.proposal.items.map((i) => ({ day: i.label, from: '', to: i.value })) });
      $(card, '.change-card__title').textContent = message.proposal.title ?? 'Your profile, if you apply';
      card.classList.add('change-card--labels'); // rows carry words like "Experience", not short day names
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
  // Earlier messages fold away; a card that still waits for an answer stays in view, with the question before it.
  const old = [...thread.children];
  const lastMsg = history.at(-1);
  let keep = 0;
  if (lastMsg && ['approach', 'program', 'proposal', 'changes'].some((k) => lastMsg[k])) keep = old.at(-2)?.classList.contains('bubble--user') ? 2 : 1;
  old.slice(0, old.length - keep).forEach((el) => el.classList.add('is-earlier'));
  const earlier = $(root, '[data-action="earlier"]');
  earlier.hidden = old.length - keep <= 0;
  earlier.addEventListener('click', () => {
    const on = !root.classList.contains('show-earlier');
    root.classList.toggle('show-earlier', on);
    earlier.setAttribute('aria-pressed', String(on));
    earlier.textContent = on ? 'Hide earlier' : 'Earlier';
    toEnd();
  });
  keepFocus(earlier);
  toEnd();

  // What the page behind offers: its name and its chips. A chip sends its question, fills the box when the
  // question needs more words (it ends with ": "), or runs its own action (the check-ins on Training).
  const context = coachContextOf(document.getElementById('view'));
  fill(root, { ctx: context?.label ? `About ${context.label}` : 'Your coach' });
  const cardApi = {
    ask(text) {
      if (startEl) { startEl.remove(); startEl = null; }
      bubble('user', text);
      const waiting = bubble('coach', 'Thinking…');
      waiting.classList.add('is-waiting');
      toEnd(true);
      return waiting;
    },
    answer(waiting, result, undo) {
      waiting.remove();
      const el = bubble('coach', result.why || 'Done. Today is adjusted.');
      const card = clone('tpl-checkin-card');
      fill(card, { title: result.title, why: '' });
      renderList($(card, '[data-region="changes"]'), 'tpl-checkin-change', (result.changes ?? []).map((text) => ({ text })));
      const undoButton = $(card, '[data-action="undo"]');
      keepFocus(undoButton);
      undoButton.addEventListener('click', async () => {
        undoButton.disabled = true;
        try {
          await undo();
          card.classList.add('is-applied');
          bubble('coach', 'Undone. Today is back to the plan.');
          window.dispatchEvent(new Event('sport:refresh'));
          toEnd(true);
        } catch (error) {
          undoButton.disabled = false;
          showToast(error.message);
        }
      });
      el.append(card);
      window.dispatchEvent(new Event('sport:refresh')); // the page behind shows the changed session
      scroller.scrollTo({ top: el.offsetTop - 8, behavior: 'smooth' });
    },
    fail(waiting, message) {
      waiting.remove();
      bubble('coach', message);
      toEnd(true);
    },
  };
  renderList($(root, '[data-region="chips"]'), 'tpl-chip', context?.chips ?? [], (el, chip) => {
    keepFocus(el);
    el.addEventListener('click', () => {
      if (chip.run) { chip.run(cardApi); return; }
      setInput(chip.text);
      input.focus();
      if (!chip.text.endsWith(': ')) $(root, '[data-region="composer"]').requestSubmit();
    });
  });

  // The box grows with the text (up to about six lines, then it scrolls inside), so a long message stays readable.
  function grow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }
  function setInput(text) { input.value = text; grow(); }
  input.addEventListener('input', grow);
  grow();
  // With a real keyboard Enter sends and Shift+Enter starts a new line; on a phone Enter is a new line and Send sends.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !matchMedia('(pointer: fine)').matches) return;
    event.preventDefault();
    $(root, '[data-region="composer"]').requestSubmit();
  });
  // Keyboard up or down: keep the latest message in view.
  const keepEnd = () => { if (document.body.contains(scroller)) toEnd(); };
  window.visualViewport?.addEventListener('resize', keepEnd);
  window.addEventListener('hashchange', () => window.visualViewport?.removeEventListener('resize', keepEnd), { once: true });

  // Nothing agreed yet, no program running and no card waiting: greet and offer the two ways in (asking or telling).
  let startEl = null;
  const last = history.at(-1);
  const cardWaiting = last && ['approach', 'program', 'proposal', 'changes'].some((k) => last[k]);
  if (!profile.approach && !programData.program && !cardWaiting && params[0] !== 'approach') {
    startEl = bubble('coach', history.length
      ? 'Ready to plan your training? Tell me in your own words, or let me ask you a few questions.'
      : `Hi${profile.name ? ` ${profile.name}` : ''}! I am your coach. Before I plan anything I want to get to know you a little. `
        + 'Tell me in your own words, or let me ask you a few short questions. Only what I need, and you can skip anything.');
    const card = clone('tpl-start-card');
    $$(card, 'button').forEach(keepFocus);
    $(card, '[data-action="ask"]').addEventListener('click', () => {
      setInput('Please ask me the questions you need to plan my training.');
      $(root, '[data-region="composer"]').requestSubmit();
    });
    $(card, '[data-action="tell"]').addEventListener('click', () => {
      input.placeholder = 'e.g. I want to get fitter for hiking and a bit stronger. I can train Mon, Wed and Sat for about an hour…';
      input.focus();
    });
    startEl.append(card);
    toEnd();
  }
  if (params[0] === 'start') window.history.replaceState(null, '', '#/coach');

  // Opened from another screen with a prepared message (#/coach/ask/<text>): ready to send or edit.
  if (params[0] === 'ask' && params[1]) { setInput(params[1]); input.focus(); }
  // Opened from Setup (#/coach/approach): the coach reads the goal and suggests the week before planning.
  if (params[0] === 'approach') {
    window.history.replaceState(null, '', '#/coach'); // a reload must not ask again (`history` is the chat here)
    suggestApproach();
  }

  async function suggestApproach(fromSetup = true) {
    bubble('user', fromSetup ? 'I have set my goal and training days. What did you understand, and what do you suggest for my week?'
      : 'What did you understand, and what do you suggest for my week?');
    const waiting = bubble('coach', 'Reading your goal…');
    waiting.classList.add('is-waiting');
    toEnd(true);
    try {
      const reply = await api.proposeApproach();
      waiting.remove();
      const el = bubble('coach', reply.text);
      attach(el, reply);
      scroller.scrollTo({ top: el.offsetTop - 8, behavior: 'smooth' });
    } catch (error) {
      waiting.remove();
      bubble('coach', error.message);
      toEnd(true);
    }
  }

  $$(root, '[data-region="composer"] button').forEach(keepFocus);
  $(root, '[data-region="composer"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (startEl) { startEl.remove(); startEl = null; } // the conversation has started: the way-in card is done
    input.placeholder = 'Ask your coach…';
    bubble('user', text);
    setInput('');
    const send = $(root, '[data-region="composer"] [type="submit"]');
    const waiting = bubble('coach', 'Thinking…');
    waiting.classList.add('is-waiting');
    toEnd(true);
    send.disabled = true;
    let reply;
    try {
      reply = await api.sendCoachMessage(text);
    } catch (error) {
      // No key, no connection or manual mode: show why, and give the text back to edit.
      waiting.remove();
      send.disabled = false;
      bubble('coach', error.message);
      setInput(text);
      toEnd(true);
      return;
    }
    waiting.remove();
    send.disabled = false;
    const el = bubble('coach', reply.text);
    attach(el, reply);
    // Long answers: show where the answer starts, not its last line.
    scroller.scrollTo({ top: el.offsetTop - 8, behavior: 'smooth' });
    followPlan(reply.job);
  });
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
