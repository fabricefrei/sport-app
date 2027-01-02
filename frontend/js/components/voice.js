// Says in a few words what comes next, for a phone nobody looks at. Only where the browser can speak (in the Android app
// the phone does it, RunSounds.java); on or off per phone.
const KEY = 'sport-app-voice';
let waits = null;

const here = () => 'speechSynthesis' in window;
export const canSpeak = () => here() || Boolean(window.SportShell?.runSet);
export const voiceOn = () => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
export function setVoice(on) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* this time only */ }
  if (!on && here()) speechSynthesis.cancel();
}

export function say(text, afterMs = 0) {
  clearTimeout(waits);
  if (!here() || !voiceOn()) return;
  waits = setTimeout(() => {
    const words = new SpeechSynthesisUtterance(text);
    words.lang = 'en-US';
    speechSynthesis.cancel();
    speechSynthesis.speak(words);
  }, afterMs);
}
