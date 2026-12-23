// Weekly planning runs on the server in the background. These helpers start it and wait for the result.
import { api, sayChanged } from '../api.js';

const PAUSE_MS = 3000;
const MAX_WAIT_MS = 15 * 60 * 1000;

// Polls until the planning job is no longer running. Stops quietly when `alive()` says the screen is gone.
// `onStep(job)` hears every answer while it runs (job.steps: [{ label, state }] while the coach writes a program).
// Resolves with the job ({ status: 'done' | 'error' | 'none', message }) or null when stopped.
export async function waitForPlan(alive = () => true, onStep = () => {}) {
  const started = Date.now();
  while (Date.now() - started < MAX_WAIT_MS) {
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    if (!alive()) return null;
    let job;
    try {
      job = await api.getPlanJob();
    } catch {
      continue; // a dropped connection in the gym: keep waiting
    }
    if (job.status !== 'running') { sayChanged(); return job; }
    onStep(job);
  }
  return { status: 'error', message: 'Planning is taking unusually long. Look again in a few minutes.' };
}

// week: 'this' | 'next'. Rejects with the server's message when planning cannot start.
export async function startPlan(week = 'this', note = '') {
  return api.generatePlan(week, note);
}
