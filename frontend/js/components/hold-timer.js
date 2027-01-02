// The timer of an exercise held for time (the owner's pick of 2027-01-02: a ring in the exercise's card, in the place of
// its current set). It runs through all sets by itself: get ready, hold, the other side, rest, the next set; tones say
// what comes, because nobody looks at a phone in a side plank. The rules are in js/hold-clock.js; gym-list.js puts `el`
// into the list and writes down the sets. Markup: `tpl-hold` in pages/session.html.
import { advance, begin, moreRest, press, restBefore, shown } from '../hold-clock.js';
import { stayAwake } from '../stay-awake.js';
import { buzz } from './press.js';
import { chime, setSound, soundOn, wakeSound } from './chime.js';
import { $, $$, clone, fill } from '../utils/dom.js';

const RING = 2 * Math.PI * 46;
const WARN_S = 3; // tones before it starts
const HALF_FROM_S = 20; // a shorter hold needs no sign at half time

const flag = (key, or) => ({
  on: () => { try { return (localStorage.getItem(key) ?? or) === 'on'; } catch { return or === 'on'; } },
  set: (on) => { try { localStorage.setItem(key, on ? 'on' : 'off'); } catch { /* this time only */ } },
});
const byItself = flag('holdNext', 'on');
const past = flag('holdPast', 'off');

// Per phone, in the exercise's "More". In a superset the partner comes next, not the next set.
const SWITCHES = [
  { label: 'Tones', note: 'Start, half time and time’s up', on: soundOn, set: setSound },
  { label: 'Next set by itself', note: 'After the rest', on: byItself.on, set: byItself.set, aloneOnly: true },
  { label: 'Count past the target', note: 'Until you tap', on: past.on, set: past.set },
];
export const holdSwitches = ({ alone = true } = {}) => SWITCHES.filter((x) => alone || !x.aloneOnly).map(({ label, note, on, set }) => {
  const row = fill(clone('tpl-hold-switch'), { label, note });
  const show = () => row.setAttribute('aria-checked', String(on()));
  row.addEventListener('click', () => { set(!on()); show(); });
  show();
  return row;
});

// onDone(id, set, seconds): a set was held. onOver(text): the clock ended without one, with what to say, if anything.
// onAway(ms): the screen was left during a rest that still has `ms` to go. All three are called with the clock off.
export function holdTimer({ onDone, onOver, onAway }) {
  const el = clone('tpl-hold');
  let run = null;
  let timer = 0;
  let said = 0; // the last second that had its tone
  let half = false;

  const off = () => { run = null; clearInterval(timer); };
  const draw = () => {
    const { phase, side, sides, seconds, set } = run;
    const sideText = sides > 1 ? ['Left side', 'Right side'][side] : '';
    const holding = phase === 'hold' || phase === 'past';
    el.dataset.phase = phase;
    const text = { ready: side ? 'Change sides' : 'Get ready', hold: 'Hold', past: `Past ${seconds} s`, rest: 'Rest' }[phase];
    const below = phase === 'rest' ? `then set ${set + 1}` : sideText || `${phase === 'ready' ? 'then' : 'of'} ${seconds} s`;
    const go = holding ? 'Stop' : phase === 'rest' ? 'Next set' : 'Start now';
    fill(el, { phase: text, below, go });
    $(el, '.hold__clock').setAttribute('aria-label', go);
    $(el, '.btn[data-action="press"]').classList.toggle('btn--primary', !holding);
    $$(el, '[data-by]').forEach((b) => { b.hidden = phase !== 'rest'; });
    $(el, '[data-action="close"]').hidden = holding;
    $(el, '[data-region="said"]').textContent = `${text}, ${below}`;
    paint();
  };
  const paint = () => {
    const now = shown(run, Date.now());
    const long = run.phase === 'rest' && now.seconds > 59;
    $(el, '[data-region="number"]').textContent = long ? `${Math.floor(now.seconds / 60)}:${String(now.seconds % 60).padStart(2, '0')}` : now.seconds;
    $(el, '.stretch__ring-now').style.strokeDashoffset = String(RING * (1 - now.share));
  };

  const happened = (news) => {
    if (!news) return;
    said = 0;
    half = false;
    stayAwake(); // nobody touches the phone meanwhile
    if (news.what === 'hold') { chime('start'); buzz(80); }
    if (['target', 'switch', 'done'].includes(news.what)) { chime('change'); buzz([120, 80, 120]); }
    const { id, set } = run;
    if (news.what === 'done') { off(); onDone(id, set, news.seconds); return; }
    if (news.what === 'lost') { off(); onOver('The timer stopped while the phone was away.'); return; }
    if (news.what === 'early') { off(); onOver('Under 3 seconds: not counted.'); return; }
    draw();
  };
  const tick = () => {
    if (!el.isConnected) {
      const left = run.phase === 'rest' ? run.end - Date.now() : 0;
      off();
      if (left > 0) onAway(left);
      return;
    }
    const news = advance(run, Date.now());
    if (news) { happened(news); return; }
    paint();
    const { seconds } = shown(run, Date.now());
    if ((run.phase === 'ready' || run.phase === 'rest') && seconds <= WARN_S && seconds > 0 && seconds !== said) { said = seconds; chime('tick'); }
    if (run.phase === 'hold' && !half && run.seconds >= HALF_FROM_S && seconds <= run.seconds / 2) { half = true; chime('half'); }
  };
  const go = (next) => {
    clearInterval(timer);
    run = next;
    timer = setInterval(tick, 100);
    said = 0;
    half = false;
    stayAwake();
    draw();
  };

  $$(el, '[data-action="press"]').forEach((b) => b.addEventListener('click', () => { wakeSound(); happened(press(run, Date.now())); }));
  $$(el, '[data-by]').forEach((b) => b.addEventListener('click', () => { moreRest(run, Date.now(), Number(b.dataset.by)); paint(); }));
  $(el, '[data-action="close"]').addEventListener('click', () => { off(); onOver(''); });

  return {
    el,
    // plan: { id, set, seconds, sides, rest }
    start: (plan) => { wakeSound(); go(begin({ ...plan, past: past.on() }, Date.now())); },
    // After a set: the rest in the ring and then the next one, unless the user wants to start each set.
    goOn: (plan) => { if (byItself.on()) go(restBefore({ ...plan, past: past.on() }, Date.now())); return byItself.on(); },
    isAt: (id, set) => run?.id === id && run.set === set,
    get run() { return run; },
    stop: off,
  };
}
