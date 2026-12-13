// Voice input: records a short clip in the browser and has the server turn it into text.
// Where the audio goes is set on the server (.env: a self-hosted Whisper on the NAS or a Swiss/EU host);
// the browser's own speech recognition is not used, because on iPhone it sends the audio to Apple and
// does not work in a web app added to the Home Screen.
import { api } from '../api.js';

const LANGUAGE_KEY = 'voiceLanguage';
export const MAX_SECONDS = 120;

// '' = the model detects it, 'de' or 'en'. Saved on this device.
export const getVoiceLanguage = () => localStorage.getItem(LANGUAGE_KEY) ?? '';
export const setVoiceLanguage = (value) => localStorage.setItem(LANGUAGE_KEY, value);

export const canRecord = () => Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);

// Safari on iPhone records MP4/AAC, Chrome and Firefox WebM/Opus; the server takes all of them.
function pickType() {
  return ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
    .find((t) => MediaRecorder.isTypeSupported?.(t)) ?? '';
}

// Starts recording at once. Returns { stop(): Promise<string>, cancel() }; onTick(seconds) runs every second.
// Stops by itself after MAX_SECONDS (then onLimit is called, and stop() still returns the text).
export async function startRecording({ onTick = () => {}, onLimit = () => {} } = {}) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (error) {
    const denied = error?.name === 'NotAllowedError' || error?.name === 'SecurityError';
    throw new Error(denied
      ? 'The microphone is blocked for this app. Allow it in the browser’s settings for this site, then try again.'
      : 'No microphone could be opened.');
  }
  const type = pickType();
  const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
  const chunks = [];
  recorder.addEventListener('dataavailable', (event) => { if (event.data.size) chunks.push(event.data); });
  const stopped = new Promise((resolve) => recorder.addEventListener('stop', resolve, { once: true }));
  const started = Date.now();
  let cancelled = false;

  const release = () => {
    clearInterval(tick);
    stream.getTracks().forEach((t) => t.stop());
  };
  const tick = setInterval(() => {
    const seconds = Math.floor((Date.now() - started) / 1000);
    onTick(seconds);
    if (seconds >= MAX_SECONDS && recorder.state === 'recording') { recorder.stop(); onLimit(); }
  }, 1000);
  recorder.start();
  onTick(0);

  return {
    async stop() {
      if (recorder.state === 'recording') recorder.stop();
      await stopped;
      release();
      if (cancelled) return '';
      const blob = new Blob(chunks, { type: (recorder.mimeType || type || 'audio/mp4').split(';')[0] });
      if (Date.now() - started < 700 || !blob.size) throw new Error('Too short. Tap the mic, speak, then tap it again.');
      const { text } = await api.transcribeVoice(blob, getVoiceLanguage());
      return text;
    },
    cancel() {
      cancelled = true;
      if (recorder.state === 'recording') recorder.stop();
      release();
    },
  };
}
