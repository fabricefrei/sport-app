// Which version of the app runs here, and how a newer one gets in without the user closing anything (2026-12-24: a web app
// that was only brought back from the background stayed old, also after pulling down). version.txt is written with the web
// image (frontend/Dockerfile): "<date> <commit> <fingerprint>". The service worker keeps the files; asked with { newest },
// it gets what changed on the server and answers with the version that is ready. The page then loads itself again, but
// only on a tab where nothing is lost: no running session, nothing open, typed or waiting for Undo.
import { getActive } from './active-session.js';

const TRIED = 'sport-app-version-tried'; // the version this window loaded itself again for: never twice for the same one
const EVERY_MS = 30 * 1000;
const ON_TAB = /^(#\/(today|progress|plan|profile)(\/.*)?)?$/;
const line = /^(.+) ([0-9a-f]{12})$/;

let running = null; // the version of this page; null in development and before it is known
let ready = null; // a newer one whose files are all here
let asking = null;
let lastAsked = 0;
let typed = false; // on the screen in view
let touches = 0;

const known = fetch('version.txt')
  .then(async (res) => { const text = (await res.text()).trim(); if (res.ok && line.test(text)) running = text; })
  .catch(() => { /* asked again at the next start */ });

// "2026-12-24 74c1225", or '' when this server does not say.
export async function versionName() {
  await known;
  return running ? line.exec(running)[1] : '';
}

const newest = (worker) => new Promise((resolve) => {
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = ({ data }) => resolve(data);
  setTimeout(resolve, 60 * 1000, null); // a worker from before this message says nothing
  worker.postMessage({ newest: true }, [port2]);
});

function ask() {
  asking ??= (async () => {
    await known;
    const worker = navigator.serviceWorker?.controller;
    if (!running || !worker) return;
    lastAsked = Date.now();
    const version = await newest(worker);
    if (version) ready = version === running ? null : version;
  })().finally(() => { asking = null; });
  return asking;
}

export const nothingToLose = () => ON_TAB.test(location.hash) && !typed && !getActive()
  && !document.documentElement.classList.contains('has-coach')
  && !document.querySelector('.sheet-backdrop, [aria-busy="true"], .toast.is-visible.has-action');

function loadAgain() {
  if (!ready || sessionStorage.getItem(TRIED) === ready || !nothingToLose()) return false;
  sessionStorage.setItem(TRIED, ready);
  location.reload();
  return true;
}

// Pulled down: true when the page is about to load again. Waits a moment for the answer, not for a slow connection.
export async function loadNewVersion() {
  await Promise.race([ask(), new Promise((resolve) => { setTimeout(resolve, 3000); })]);
  return loadAgain();
}

// At a start and whenever the app comes back to the front. A page someone has touched meanwhile is left alone until the
// next time.
async function look() {
  if (document.visibilityState !== 'visible') return;
  const before = touches;
  if (Date.now() - lastAsked >= EVERY_MS) await ask();
  if (!ready) return;
  await new Promise((resolve) => { setTimeout(resolve, 700); }); // what waited in the background (Undo) goes first
  if (touches === before && document.visibilityState === 'visible') loadAgain();
}

export function initAppVersion() {
  document.addEventListener('input', () => { typed = true; }, true);
  window.addEventListener('hashchange', () => { typed = false; touches += 1; });
  ['pointerdown', 'keydown', 'wheel'].forEach((name) => window.addEventListener(name, () => { touches += 1; }, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', look);
  look();
}
