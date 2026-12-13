// Coach: one conversation that fills the screen, plan changes as before/after cards.
import { api } from '../api.js';
import { showToast } from '../components/toast.js';
import { getActive, elapsed } from '../active-session.js';
import { $, $$, clone, fill, renderList } from '../utils/dom.js';
import { canRecord, startRecording } from '../components/voice-input.js';
import { renderRichText } from '../utils/rich-text.js';

export async function init(root, params = []) {
  showResume(root);
  const [{ planChange }, history] = await Promise.all([api.getCoachExtras(), api.getCoachMessages()]);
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
      } catch (error) {
        $$(card, 'button').forEach((b) => { b.disabled = false; });
        showToast(error.message);
      }
    });
    $(card, '[data-action="tweak"]').addEventListener('click', () => { setInput('Almost. Please change this: '); input.focus(); });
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
  toEnd();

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

  // Opened from another screen with a prepared message (#/coach/ask/<text>): ready to send or edit.
  if (params[0] === 'ask' && params[1]) { setInput(params[1]); input.focus(); }

  $$(root, '[data-region="composer"] button').forEach(keepFocus);
  $(root, '[data-region="composer"]').addEventListener('submit', async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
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
  });

  setupVoice(root, input, setInput);
}

// Voice input: tap the mic, speak, tap again. The text lands in the box to read and send; nothing is sent by itself.
function setupVoice(root, input, setInput) {
  const composer = $(root, '[data-region="composer"]');
  const mic = $(root, '[data-action="voice"]');
  const send = $(composer, '[type="submit"]');
  const line = $(root, '[data-region="voice-status"]');
  const say = (text, busy = false) => {
    line.hidden = !text;
    line.classList.toggle('is-busy', busy);
    fill(line, { voiceText: text });
  };
  let status = null;   // what the server says (asked once, on the first tap)
  let recording = null;
  const reset = () => {
    recording = null;
    composer.classList.remove('is-recording', 'is-transcribing');
    mic.setAttribute('aria-label', 'Speak instead of typing');
    mic.disabled = false;
    send.disabled = false;
    say('');
  };

  async function start() {
    status ??= await api.getVoiceStatus().catch((error) => ({ available: false, reason: error.message }));
    if (!status.available) { showToast(status.reason); status = null; return; }
    if (!canRecord()) { showToast('This browser cannot record audio. Your keyboard’s microphone key works in the box.'); return; }
    try {
      recording = await startRecording({
        onTick: (s) => say(`Listening ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} · tap ■ to stop`),
        onLimit: () => finish(),
      });
    } catch (error) { showToast(error.message); return; }
    composer.classList.add('is-recording');
    mic.setAttribute('aria-label', 'Stop and turn into text');
    send.disabled = true;
    window.addEventListener('hashchange', () => recording?.cancel(), { once: true });
  }

  async function finish() {
    const current = recording;
    if (!current) return;
    recording = null;
    composer.classList.replace('is-recording', 'is-transcribing');
    mic.disabled = true;
    say('Turning your words into text…', true);
    try {
      const text = await current.stop();
      if (text) setInput(input.value.trim() ? `${input.value.trimEnd()} ${text}` : text);
    } catch (error) {
      showToast(error.message);
    }
    reset();
  }

  mic.addEventListener('click', () => (recording ? finish() : start()));
  $(line, '[data-action="voice-cancel"]').addEventListener('click', () => { recording?.cancel(); reset(); });
  keepFocus($(line, '[data-action="voice-cancel"]'));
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
