// Opens every screen of the app and its windows in a browser and says what is broken: a list that stays empty, a page that
// did not load, an error in the code, a part that is not there. What is opened stands in screens.mjs.
//
//   node backend/tests/screens/check.mjs [part of a group's name]
//
// Needs the backend set up with its dev packages (.venv), PostgreSQL 16 and Playwright with Chromium: installed globally, or
// its folder in NODE_PATH. It starts the app itself (serve.py). OUT is the folder for the pictures of what is broken, with ALL=1
// of every step, and then it also says how long each took and which templates were never drawn. The last lines are the
// result; in GitHub Actions (.github/workflows/screens.yml) it also stands on the pull request.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { callTool } from './mcp.mjs';
import { groups, NOT_OPENED } from './screens.mjs';
import { problemsInPage, seen, watchTemplates } from './in-page.mjs';

const { chromium } = createRequire(`${process.env.NODE_PATH || path.resolve(process.execPath, '../../lib/node_modules')}/`)('playwright');
const BACKEND = path.resolve(import.meta.dirname, '../..');
const FRONTEND = path.resolve(BACKEND, '../frontend');
const OUT = process.env.OUT || path.join(os.tmpdir(), 'screens');
const AT_ONCE = Number(process.env.AT_ONCE) || Math.max(2, Math.min(4, os.cpus().length));
const PATIENCE = 12000; // a part that is not there after that is missing
const TRIES = 2; // a group with a problem runs once more as another user: what is broken stays broken
const NOT_HERE = /\/(version|files)\.txt$/; // only the web image has them
const SIZES = { phone: { width: 390, height: 844 }, computer: { width: 1280, height: 860 } };

const only = process.argv[2] ?? '';
const chosen = groups.filter((g) => g.name.includes(only));
if (!chosen.length) throw new Error(`No group is called ${only}: ${groups.map((g) => g.name).join(', ')}`);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const app = await startApp();
const browser = await chromium.launch();
const templates = new Set(); // every <template> that was drawn
const screens = new Set(); // every screen that was in view
const failed = [];
const second = []; // fine only at the second try
const waiting = [...chosen];
await Promise.all(Array.from({ length: AT_ONCE }, async () => {
  for (let g = waiting.shift(); g; g = waiting.shift()) {
    for (let n = 1; n <= TRIES; n += 1) {
      const began = Date.now();
      const problems = await play(g, n);
      console.log(`${problems.length ? 'BROKEN' : 'ok    '} ${g.name} (${g.steps.length} steps, ${Math.round((Date.now() - began) / 1000)} s)${n > 1 ? `, try ${n}` : ''}`);
      problems.forEach((x) => console.log(`       ${x}`));
      if (!problems.length) { if (n > 1) second.push(g.name); break; }
      if (n === TRIES) failed.push(...problems.map((x) => `${g.name}: ${x}`));
    }
  }
}));
await browser.close();
app.stop();
if (!only && !failed.length) failed.push(...notCovered()); // what is broken keeps the steps after it closed
report();

// The app with one user per group and try, always on the Saturday of this week (serve.py).
async function startApp() {
  const users = chosen.flatMap((g) => Array.from({ length: TRIES }, (_, n) => `${userOf(g, n + 1)}${g.empty ? ':empty' : ''}`));
  const server = spawn('.venv/bin/python', ['-m', 'tests.screens.serve', ...users], { cwd: BACKEND, stdio: ['pipe', 'pipe', 'pipe'] });
  let said = '';
  server.stderr.on('data', (text) => { said += text; });
  const first = await Promise.race([
    new Promise((resolve) => { createInterface(server.stdout).once('line', resolve); }),
    new Promise((_, reject) => { server.once('exit', () => reject(new Error(`The app did not start:\n${said}`))); }),
  ]);
  return { ...JSON.parse(first), said: () => said, stop: () => server.stdin.end() };
}
function userOf(g, n) { return `${g.name.replace(/\W+/g, '-')}-${n}`; }

// Plays one group from its first to its last step and returns what is broken. After a problem it goes on with the next
// step that opens an address of its own.
async function play(g, n) {
  const context = await browser.newContext({ viewport: SIZES[g.size ?? 'phone'], hasTouch: g.size !== 'computer', isMobile: g.size !== 'computer',
    serviceWorkers: 'block', timezoneId: 'Europe/Zurich', locale: 'en-GB' });
  const problems = [];
  let errors = [];
  let open = 0; // questions the server has not answered yet
  try {
    await context.addInitScript(watchTemplates, app.aheadMs);
    const signedIn = await context.request.post(`${app.url}/api/auth/login`, { data: { username: userOf(g, n), password: app.password } });
    if (!signedIn.ok()) return [`Signing in answered ${signedIn.status()}`];
    const page = await context.newPage();
    page.on('pageerror', (error) => errors.push(`Error in the code: ${(error.stack ?? String(error)).split('\n').slice(0, 3).join(' ').replaceAll(app.url, '')}`));
    page.on('console', (line) => { if (line.type() === 'error' && !line.text().startsWith('Failed to load resource')) errors.push(`Error in the console: ${line.text().slice(0, 300).replaceAll(app.url, '')}`); });
    page.on('request', () => { open += 1; });
    page.on('requestfinished', () => { open -= 1; });
    page.on('requestfailed', () => { open -= 1; });
    page.on('response', (r) => { if (r.status() >= 400 && !NOT_HERE.test(r.url())) errors.push(`The server answered ${r.status()} to ${r.request().method()} ${r.url().replace(app.url, '')}`); });
    const quiet = async (ms = 5000) => {
      let still = 0;
      for (const end = Date.now() + ms; Date.now() < end && still < 3; await page.waitForTimeout(80)) still = open > 0 ? 0 : still + 1;
    };
    if (g.before) await g.before(context.request, app.url);
    await page.goto(`${app.url}/#/${g.steps[0].at}`);
    let lost = false;
    for (const step of g.steps) {
      if (lost && step.at === undefined) continue;
      lost = false;
      errors = [];
      const from = Date.now();
      let found = [];
      try {
        if (step.at !== undefined) await goTo(page, step.at);
        await step.do?.({ ...hand(page), user: userOf(g, n), password: app.password,
          get: async (address) => (await context.request.get(`${app.url}/api${address}`)).json(),
          tool: (name, args) => callTool(context.request, app.url, name, args) });
        found = await page.waitForFunction(seen, step.see ?? {}, { timeout: PATIENCE }).then(() => [], () => page.evaluate(seen, { ...step.see, '?': 1 }));
        await quiet();
        const ask = { mayBeEmpty: step.mayBeEmpty ?? [], gone: step.gone ?? false };
        for (let i = 0; i < 10; i += 1) { // what is drawn after the answer came
          const now = await page.evaluate(problemsInPage, ask);
          if (!now.length || i === 9) { found.push(...now); break; }
          await page.waitForTimeout(250);
        }
      } catch (error) {
        found.push(String(error.message ?? error).split('\n').filter((l) => l.trim() && !l.includes('Call log')).slice(0, 2).join(' ').slice(0, 300));
      }
      screens.add(await page.evaluate(() => document.getElementById('view').dataset.key?.split('/')[0]));
      found.push(...errors.filter((x) => ![...(step.answers ?? []), ...(step.gone ? [404] : [])].some((status) => x.includes(` answered ${status} `))));
      if (process.env.ALL) console.log(`${g.name}: ${step.name}, ${Date.now() - from} ms`);
      if (process.env.ALL) await page.screenshot({ path: path.join(OUT, `${userOf(g, n)}-${String(g.steps.indexOf(step)).padStart(2, '0')}.jpg`), type: 'jpeg', quality: 60 });
      if (!found.length) continue;
      const picture = `${userOf(g, n)}-${step.name.replace(/\W+/g, '-')}.png`;
      await page.screenshot({ path: path.join(OUT, picture) }).catch(() => {});
      problems.push(...new Set(found.map((x) => `${step.name}: ${x}`)));
      lost = true;
    }
    for (const id of await page.evaluate(() => [...globalThis.drawnTemplates])) templates.add(id);
  } catch (error) {
    problems.push(String(error.message ?? error).split('\n')[0]);
  } finally {
    await context.close();
  }
  return problems;
}

// Every step that names an address starts from a page without a window over it.
async function goTo(page, address) {
  await page.evaluate(async (to) => {
    for (let i = 0; i < 6 && window.sportBack?.(); i += 1) await new Promise((r) => { setTimeout(r, 300); });
    document.getElementById('toast').replaceChildren();
    if (location.hash === to) window.dispatchEvent(new Event('sport:refresh')); else location.hash = to;
  }, `#/${address}`);
  await page.waitForTimeout(300);
}

// What a step can do. A tap waits until the part is in view, stands still and nothing lies over it.
function hand(page) {
  const at = (selector) => page.locator(selector).filter({ visible: true }).first();
  const ready = async () => { if (await page.locator('.sheet-backdrop, .coach-card').count()) await page.waitForTimeout(450); }; // a window takes no taps while it comes
  const act = async (what, job) => {
    try { await job(); } catch (error) {
      const why = /intercepts pointer events/.test(error.message) ? 'something lies over it' : /not enabled/.test(error.message) ? 'it is switched off' : 'it is not there';
      throw new Error(`Could not ${what}: ${why}`);
    }
  };
  return {
    page,
    tap: async (selector) => { await ready(); await act(`tap ${selector}`, () => at(selector).click({ timeout: PATIENCE })); },
    hold: async (selector) => { await ready(); await act(`hold ${selector}`, () => at(selector).click({ timeout: PATIENCE, button: 'right' })); },
    type: async (selector, text) => { await ready(); await act(`type into ${selector}`, () => at(selector).fill(text, { timeout: PATIENCE })); },
    choose: async (selector, value) => { await ready(); await act(`choose ${value} in ${selector}`, () => at(selector).selectOption(value, { timeout: PATIENCE })); },
    wait: (ms) => page.waitForTimeout(ms),
  };
}

// A new screen or window that this check does not open would go unnoticed, so that is a problem too.
function notCovered() {
  const pages = fs.readdirSync(path.join(FRONTEND, 'pages'), { recursive: true }).filter((f) => f.endsWith('.html'));
  const problems = [];
  for (const f of pages.filter((x) => !x.includes('partials'))) {
    const name = path.basename(f, '.html');
    if (!screens.has(name) && name !== 'coach') problems.push(`The screen ${name} is never opened. Add it to backend/tests/screens/screens.mjs.`);
  }
  for (const f of pages) {
    const html = fs.readFileSync(path.join(FRONTEND, 'pages', f), 'utf8');
    for (const [, id, inside] of html.matchAll(/<template id="([^"]+)">([\s\S]*?)<\/template>/g)) {
      if (process.env.ALL && !templates.has(id)) console.log(`never drawn: ${id} (${f})`);
      const isWindow = /class="(sheet|pad)"/.test(inside) || /^tpl-hand-|-card$/.test(id);
      if (isWindow && !templates.has(id) && !(id in NOT_OPENED)) problems.push(`The window or card ${id} (pages/${f}) is never opened. Add a step to backend/tests/screens/screens.mjs, or the reason why not to NOT_OPENED there.`);
    }
  }
  return problems;
}

function report() {
  const steps = chosen.reduce((sum, g) => sum + g.steps.length, 0);
  const title = failed.length ? `${failed.length} ${failed.length === 1 ? 'problem' : 'problems'} on the app's screens` : `All ${steps} steps through the app's screens are fine`;
  const lines = [`## ${title}`, '', ...failed.map((x) => `- ${x.replaceAll('<', '&lt;')}`),
    ...second.map((x) => `- Fine only at the second try: ${x}`)];
  console.log(`\n${lines.join('\n')}`);
  if (failed.length) {
    console.log(`\nPictures: ${OUT}`);
    const trace = app.said().split('\n').filter((l) => /Error|File "\/.*app\//.test(l)).slice(-12);
    if (trace.length) console.log(`\nThe server said:\n${trace.join('\n')}`);
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  if (process.env.GITHUB_ACTIONS) failed.slice(0, 10).forEach((x) => console.log(`::error title=Screen check::${x.replaceAll('%', '%25').replaceAll('\n', ' ')}`));
  process.exitCode = failed.length ? 1 : 0;
}
