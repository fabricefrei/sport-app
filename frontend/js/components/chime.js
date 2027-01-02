// Tones for a clock nobody looks at (stretching: the phone lies on the floor, a buzz is not felt there). Made on the
// spot, no sound files; they mix with music that plays. On or off per phone.
const KEY = 'stretchSound';
const TONES = { // [frequency, start in s, length in s, how loud]: a short soft one when a hold begins, a bell when its time is up
  start: [[659, 0, 0.4, 0.3]],
  change: [[1047, 0, 1.6, 0.6], [2093, 0, 0.9, 0.2], [1047, 0.45, 2, 0.6], [2093, 0.45, 1.1, 0.2]],
  // An endurance workout (endurance-run.js): up means hard, down means easy, so that it says it without a look
  tick: [[880, 0, 0.14, 0.35]],
  hard: [[784, 0, 0.22, 0.5], [988, 0.2, 0.22, 0.5], [1319, 0.4, 0.9, 0.6]],
  easy: [[784, 0, 0.25, 0.5], [523, 0.24, 0.9, 0.5]],
  half: [[659, 0, 0.3, 0.16]], // half of a hold is over (hold-timer.js)
  end: [[784, 0, 1.2, 0.5], [988, 0.3, 1.2, 0.5], [1175, 0.6, 1.4, 0.5], [1568, 0.9, 2.6, 0.6]],
};
let audio = null;

export const soundOn = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
export function setSound(on) { try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* this time only */ } }

// Browsers let a page sound only after a tap: called from taps too.
export function wakeSound() {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch { audio = null; }
  return audio;
}

export function chime(name) {
  if (!soundOn() || !wakeSound()) return;
  TONES[name].forEach(([frequency, at, length, volume]) => {
    const from = audio.currentTime + 0.02 + at;
    const tone = audio.createOscillator();
    const loud = audio.createGain();
    tone.frequency.value = frequency;
    loud.gain.setValueAtTime(0.0001, from);
    loud.gain.exponentialRampToValueAtTime(volume, from + 0.01);
    loud.gain.exponentialRampToValueAtTime(0.0001, from + length);
    tone.connect(loud).connect(audio.destination);
    tone.start(from);
    tone.stop(from + length + 0.05);
  });
}
