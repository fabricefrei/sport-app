// Coach: the conversation inside the coach's card (components/coach-card.js), plan changes as before/after cards.
// The card opens about the page behind it: its name on top, its chips (setCoachContext in js/state.js) above the message box;
// earlier messages fold away behind "Earlier", except a card that still waits for an answer. Getting started happens here
// (#/coach/start, from Today and Plan): while nothing is agreed the coach greets the user and offers two ways in,
// telling it freely or answering its questions (the template behind them is ai/intake.py). Once the profile card is
// applied, or Setup is saved (#/coach/approach), the coach suggests a weekly approach; applying it plans the week.
import { renameAddress } from '../back-stack.js';
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { waitForPlan } from '../components/plan-job.js';
import { cardWaits } from '../components/coach-card.js';
import { getActive, elapsed } from '../active-session.js';
import { buzz } from '../components/press.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { coachContextOf } from '../state.js';
import { renderRichText } from '../utils/rich-text.js';
import { icon, renderSteps } from '../components/states.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
// What the coach goes through before it answers. Every call carries these, so the lines are true; the last one stays.
const READING = ['Reading your week', 'Reading your last sessions', 'Writing the answer'];
const READING_GOAL = ['Reading your goal', 'Reading your days', 'Writing the suggestion'];
const READING_TODAY = ['Reading today’s session', 'Reading your last sessions', 'Adjusting today'];
const MAX_MESSAGE = 8000; // characters in one message, the same as CoachMessageIn in backend/app/schemas/ai.py
const LIMIT_NOTICE = 500; // from this many characters left on, a line under the box counts them

export async function init(root, params = []) {
  showResume(root);
  const scroller = $(root, '[data-region="scroll"]');
  const thread = $(root, '[data-region="thread"]');
  const input = $(root, '#coachx-input');
  const toEnd = (smooth) => scroller.scrollTo({ top: scroller.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });

  const bubble = (from, text) => {
    const el = clone('tpl-bubble');
    const body = $(el, '.bubble__text');
    // The coach writes light Markdown; your own words stay exactly as typed.
    if (from === 'coach') renderAnswer(body, text);
    else body.textContent = text;
    el.classList.add(`bubble--${from}`);
    thread.append(el);
    return el;
  };

  // While the coach works: one line that says what it is reading.
  const thinking = (lines = READING) => {
    const el = bubble('coach', '');
    el.classList.add('is-waiting');
    const line = document.createElement('p');
    line.className = 'thinking';
    $(el, '.bubble__text').replaceChildren(line);
    let at = 0;
    const show = () => {
      line.textContent = lines[at];
      if (!still.matches) line.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }], { duration: 260 });
    };
    show();
    const timer = setInterval(() => {
      if (!el.isConnected || at >= lines.length - 1) { clearInterval(timer); return; }
      at += 1;
      show();
    }, 2200);
    return el;
  };

  // Every card has one Apply. A tap answers on the button; then the card folds to one line, with Undo where the
  // server can take the change back. `after(done)` runs once it is saved.
  const bindApply = (card, after = () => {}) => {
    $$(card, 'button').forEach(keepFocus);
    const apply = $(card, '[data-action="apply"]');
    apply.addEventListener('click', async () => {
      const others = $$(card, 'button').filter((b) => b !== apply);
      others.forEach((b) => { b.disabled = true; });
      let done;
      try {
        apply.disabled = true;
        apply.style.minWidth = `${apply.offsetWidth}px`;
        apply.classList.add('is-busy');
        const label = [...apply.childNodes];
        apply.replaceChildren(Object.assign(document.createElement('span'), { className: 'btn__spin' }));
        try { done = await api.confirmCoachProposal(); } finally { apply.replaceChildren(...label); apply.classList.remove('is-busy'); apply.style.minWidth = ''; }
      } catch (error) {
        apply.disabled = false;
        others.forEach((b) => { b.disabled = false; });
        showToast(error.message);
        return;
      }
      if (!done.ok) { settle(card, 'Not applied', 'x'); bubble('coach', done.message); toEnd(true); return; }
      buzz();
      settle(card, 'Applied', 'check', done.canUndo ? async () => {
        await api.undoCoachProposal();
        window.dispatchEvent(new Event('sport:refresh'));
      } : null);
      window.dispatchEvent(new Event('sport:refresh')); // the page behind shows the change at once
      after(done);
    });
  };

  // The answered card folds to one quiet line.
  const settle = (card, text, name, undo = null) => {
    const from = card.offsetHeight;
    const line = clone('tpl-settled');
    fill(line, { text });
    icon(line, name);
    const button = $(line, '[data-action="undo"]');
    button.hidden = !undo;
    keepFocus(button);
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        await undo();
        settle(card, 'Undone', 'x');
      } catch (error) {
        button.disabled = false;
        showToast(error.message);
      }
    });
    card.className = 'change-card is-settled';
    card.replaceChildren(line);
    if (still.matches) return;
    card.animate([{ height: `${from}px` }, { height: `${card.offsetHeight}px` }], { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
  };

  const changeCard = (change) => {
    const card = clone('tpl-change-card');
    renderList($(card, '[data-region="rows"]'), 'tpl-change-row', change.changes, (el, row) => {
      $(el, '.change-card__arrow').toggleAttribute('hidden', !row.from); // an SVG has no .hidden property
    });
    // A change of the week also says what it costs: the load before and after, and what is left out.
    const loadLine = $(card, '[data-region="load"]');
    loadLine.hidden = !change.load;
    fill(card, { load: change.load ?? '' });
    $(card, '[data-region="left-out-box"]').hidden = !change.leftOut?.length;
    renderList($(card, '[data-region="left-out"]'), 'tpl-left-out', change.leftOut ?? []);
    // Getting started: once the profile is enough to plan from, the coach suggests the week straight away.
    bindApply(card, (done) => { if (done.suggestApproach) suggestApproach(false); });
    const decline = $(card, '[data-action="decline"]');
    decline.addEventListener('click', async () => {
      decline.disabled = true;
      try {
        await api.declineCoachProposal();
        settle(card, 'Not changed', 'x');
      } catch (error) {
        decline.disabled = false;
        showToast(error.message);
      }
    });
    return card;
  };

  // An agreed approach starts planning the week in the background: say so, and say when the plan is there.
  const followPlan = async (job) => {
    if (!job) return;
    const waiting = bubble('coach', '');
    const steps = document.createElement('ol');
    waiting.append(steps);
    renderSteps(steps, job.steps);
    toEnd(true);
    const done = await waitForPlan(() => document.body.contains(thread), (now) => renderSteps(steps, now.steps));
    if (!done) return;
    waiting.remove();
    window.dispatchEvent(new Event('sport:refresh'));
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
    bindApply(card, (done) => { bubble('coach', done.message); toEnd(true); followPlan(done.job); });
    $(card, '[data-action="tweak"]').addEventListener('click', () => { setInput('Change this: '); input.focus(); });
    return card;
  };

  // A multi-week program: applied with the same button; the server has already refilled the week, no plan job follows.
  const programCard = (program) => {
    const card = clone('tpl-program-card');
    fill(card, { name: program.name, weeks: `${program.weeks} ${program.weeks === 1 ? 'week' : 'weeks'}`, summary: program.summary, split: program.split });
    renderList($(card, '[data-region="goals"]'), 'tpl-approach-text', program.goals.map((text) => ({ text })));
    renderList($(card, '[data-region="days"]'), 'tpl-program-card-day', program.days.map((d) => ({ day: d.day, text: d.workouts.join(' + ') || 'Rest' })));
    bindApply(card, (done) => { bubble('coach', done.message); toEnd(true); });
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
      el.append(card);
    }
    if (message.changes?.length) el.append(changeCard(message));
  };

  // Something to read or tap comes first: the phone's keyboard goes. Words already typed keep it.
  const restKeyboard = () => { if (!input.value.trim() && matchMedia('(pointer: coarse)').matches) input.blur(); };

  // Scrolling the conversation means reading: the keyboard goes, as in other chat apps; what is typed stays in the box
  // (the owner, 2026-12-26). Only a finger's scroll counts, not the ones made here.
  let finger = null; // where the conversation stood when the finger came down
  scroller.addEventListener('touchstart', () => { finger = scroller.scrollTop; }, { passive: true });
  ['touchend', 'touchcancel'].forEach((name) => scroller.addEventListener(name, () => { finger = null; }, { passive: true }));
  scroller.addEventListener('scroll', () => {
    if (finger === null || Math.abs(scroller.scrollTop - finger) < 10 || document.activeElement !== input) return;
    finger = null;
    input.blur();
  }, { passive: true });

  // A reply on the screen. One with a card needs an answer by tap, not by typing: the phone's keyboard goes, so the card
  // and its Apply have room.
  const showReply = (el, reply) => {
    attach(el, reply);
    if ($(el, '.change-card')) restKeyboard();
    // Long answers: show where the answer starts, not its last line.
    scroller.scrollTo({ top: el.offsetTop - 8, behavior: 'smooth' });
  };

  // Everything that gives the card its height is there before the first server answer, so it opens in one movement.
  // The conversation comes in as soon as it is here; what is sent before that waits for it.
  let isLoaded;
  const loaded = new Promise((resolve) => { isLoaded = resolve; });

  // What the page behind offers: its name and its chips. A chip sends its question, fills the box when the
  // question needs more words (it ends with ": "), or runs its own action (the check-ins on Training).
  let startEl = null; // the way-in card of a new user, until the conversation starts
  const context = coachContextOf(document.getElementById('view'));
  fill(root, { ctx: context?.label ? `About ${context.label}` : 'Your coach' });
  const cardApi = {
    ask(text) {
      if (startEl) { startEl.remove(); startEl = null; }
      bubble('user', text);
      const waiting = thinking(READING_TODAY);
      toEnd(true);
      return waiting;
    },
    answer(waiting, result, undo) {
      waiting.remove();
      const el = bubble('coach', `${result.title || 'Today is adjusted.'}${result.why ? `\n\nWhy:\n${result.why}` : ''}`);
      const card = clone('tpl-checkin-card');
      renderList($(card, '[data-region="changes"]'), 'tpl-checkin-change', (result.changes ?? []).map((text) => ({ text })));
      const undoButton = $(card, '[data-action="undo"]');
      keepFocus(undoButton);
      undoButton.addEventListener('click', async () => {
        undoButton.disabled = true;
        try {
          await undo();
          settle(card, 'Undone. Today is back to the plan.', 'x');
          window.dispatchEvent(new Event('sport:refresh'));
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
      if (chip.run) { restKeyboard(); loaded.then(() => chip.run(cardApi)); return; }
      setInput(chip.text);
      if (chip.text.endsWith(': ')) { input.focus(); return; } // it needs words of the user's own
      $(root, '[data-region="composer"]').requestSubmit();
      restKeyboard(); // asked without typing: the answer gets the whole card
    });
  });

  // The box grows with the text (up to about six lines, then it scrolls inside), so a long message stays readable.
  function grow() {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }
  // Near the limit a line says how much still fits; past it the text stays whole and Send waits until it is shorter.
  const send = $(root, '[data-region="composer"] [type="submit"]');
  const limit = $(root, '[data-field="limit"]');
  let answering = false;
  const isTooLong = () => input.value.trim().length > MAX_MESSAGE;
  function checkLength() {
    const left = MAX_MESSAGE - input.value.trim().length;
    limit.hidden = left > LIMIT_NOTICE;
    limit.classList.toggle('is-over', left < 0);
    limit.textContent = left < 0 ? `Too long by ${-left} character${left === -1 ? '' : 's'}. Shorten it or send it in two messages.`
      : `${left} character${left === 1 ? '' : 's'} left`;
    send.disabled = answering || left < 0;
  }
  function setAnswering(on) { answering = on; checkLength(); }
  function setInput(text) { input.value = text; grow(); checkLength(); }
  input.addEventListener('input', () => { grow(); checkLength(); });
  grow();
  // With a real keyboard Enter sends and Shift+Enter starts a new line; on a phone Enter is a new line and Send sends.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !matchMedia('(pointer: fine)').matches) return;
    event.preventDefault();
    $(root, '[data-region="composer"]').requestSubmit();
  });
  $$(root, '[data-region="composer"] button').forEach(keepFocus);
  $(root, '[data-region="composer"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text || isTooLong()) return;
    setInput('');
    await loaded; // earlier messages come first
    if (startEl) { startEl.remove(); startEl = null; } // the conversation has started: the way-in card is done
    input.placeholder = 'Ask your coach…';
    bubble('user', text);
    const waiting = thinking();
    toEnd(true);
    setAnswering(true);
    let reply;
    try {
      reply = await api.sendCoachMessage(text);
    } catch (error) {
      // No key, no connection or manual mode: show why, and give the text back to edit.
      waiting.remove();
      setAnswering(false);
      bubble('coach', error.message);
      setInput(text);
      toEnd(true);
      return;
    }
    waiting.remove();
    setAnswering(false);
    const el = bubble('coach', reply.text);
    showReply(el, reply);
    followPlan(reply.job);
  });

  if (params[0] && params[0] !== 'ask') $(root, '[data-region="hello"]').remove(); // the conversation starts by itself
  // Opened from another screen with a prepared message (#/coach/ask/<text>): ready to send or edit.
  if (params[0] === 'ask' && params[1]) setInput(params[1]);

  let history;
  let profile;
  let programData;
  try {
    [history, profile, programData] = await Promise.all([
      api.getCoachMessages(), api.getProfile(), api.getProgram().catch(() => ({ program: null }))]);
  } catch (error) {
    bubble('coach', error.message);
    isLoaded();
    return;
  }

  // The conversation so far; a proposal that still waits for an answer comes with its card.
  history.forEach((m) => {
    if (m.from === 'you') { bubble('user', m.text); return; }
    const last = thread.lastElementChild;
    const el = !m.text && last?.classList.contains('bubble--coach') ? last : bubble('coach', m.text);
    attach(el, m);
  });
  // Earlier messages fold away; a card that still waits for an answer stays in view, with the question before it.
  const old = [...thread.children];
  const cardWaiting = cardWaits(history);
  let keep = 0;
  if (cardWaiting) keep = old.at(-2)?.classList.contains('bubble--user') ? 2 : 1;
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

  // Nothing agreed yet, no program running and no card waiting: greet and offer the two ways in (asking or telling).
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
  if (cardWaiting || startEl) restKeyboard(); // the phone's copy did not know yet
  isLoaded();
  if (params[0] === 'start') renameAddress('#/coach');

  // Opened by a choice that is the question already (components/delete-planned.js): sent at once.
  if (params[0] === 'send' && params[1]) { setInput(params[1]); $(root, '[data-region="composer"]').requestSubmit(); }
  // Opened from Setup (#/coach/approach): the coach reads the goal and suggests the week before planning.
  if (params[0] === 'approach') {
    renameAddress('#/coach'); // a reload must not ask again (`history` is the chat here)
    suggestApproach();
  }

  async function suggestApproach(fromSetup = true) {
    bubble('user', fromSetup ? 'I have set my goal and training days. What did you understand, and what do you suggest for my week?'
      : 'What did you understand, and what do you suggest for my week?');
    const waiting = thinking(READING_GOAL);
    toEnd(true);
    try {
      const reply = await api.proposeApproach();
      waiting.remove();
      const el = bubble('coach', reply.text);
      showReply(el, reply);
    } catch (error) {
      waiting.remove();
      bubble('coach', error.message);
      toEnd(true);
    }
  }

}

// An answer starts with its core as a headline; what comes after a line "Why:" waits behind that word. (The prompt
// asks the coach for this shape, ai/prompts/coach_chat.txt; any other text is shown as it is.)
const CORE_LENGTH = 70;
function renderAnswer(body, text) {
  const [main, why] = String(text ?? '').split(/^[ \t]*\**Why\??:?\**:?[ \t]*$/im, 2);
  const [first, ...rest] = main.trim().split(/\n\s*\n/);
  const core = (rest.length || why?.trim()) && first.length <= CORE_LENGTH && !/\n|^\s*([-*•]|\d+[.)])\s|[?:]$/.test(first);
  body.replaceChildren();
  if (core) {
    const head = document.createElement('div');
    head.className = 'bubble__core';
    renderRichText(head, first.replace(/^#+\s*/, ''));
    body.append(head);
  }
  const more = core ? rest.join('\n\n') : main;
  if (more.trim()) {
    const part = document.createElement('div');
    part.className = 'bubble__part';
    renderRichText(part, more);
    body.append(part);
  }
  if (!why?.trim()) return;
  const box = clone('tpl-why');
  renderRichText($(box, '[data-region="why"]'), why);
  keepFocus($(box, 'summary'));
  body.append(box);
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
