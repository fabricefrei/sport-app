// node local.mjs groups [cpu] [only]
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { play, AT } from './play.mjs';
const { chromium } = createRequire(import.meta.url)('/opt/node22/lib/node_modules/playwright');
const [, , names, cpu = '4', only = ''] = process.argv;
const O = process.env.O ?? 'http://localhost:8000';
const b = await chromium.launch(); const c = await b.newContext({ viewport: { width: 403, height: 816 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
await c.request.post(`${O}/api/auth/login`, { data: { username: process.env.WHO ?? 'alex', password: 'testtest1' } });
await c.addInitScript({ content: readFileSync(new URL('./page.js', import.meta.url), 'utf8') });
const p = await c.newPage(); await p.goto(`${O}/#/today`); await p.waitForTimeout(5000);
await p.evaluate(async () => (await import('/js/state.js')).setTheme(new URLSearchParams(location.search).get('t') ?? 'flock'));
const s = await c.newCDPSession(p); await s.send('Emulation.setCPUThrottlingRate', { rate: +cpu });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (code) => p.evaluate(`(async()=>{${code}})()`);
const touch = (type, x, y) => s.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
const press = async ([x, y]) => { await touch('touchStart', x, y); await wait(40); await touch('touchEnd'); };
const d = { js, wait, missing: [], at: async (sel) => { const a = await js(AT(sel)); if (!a) d.missing.push(sel); return a; },
  tap: async (sel) => { const a = await d.at(sel); if (a) await press(a); }, tapFast: (sel) => d.tap(sel),
  doubleTap: async (sel) => { const a = await d.at(sel); if (a) { await press(a); await wait(110); await press(a); } },
  swipe: async (x1, y1, x2, y2, ms) => { await touch('touchStart', x1, y1); const n = Math.max(1, Math.round(ms / 16)); for (let i = 1; i <= n; i += 1) { await wait(16); if (x1 !== x2 || y1 !== y2) await touch('touchMove', x1 + (x2 - x1) * i / n, y1 + (y2 - y1) * i / n); } await touch('touchEnd'); },
  back: () => js('if(!(window.sportBack&&window.sportBack())) history.back()'), type: async (t) => { for (const k of t) { await p.keyboard.type(k); await wait(30); } }, hideKeyboard: () => js('document.activeElement.blur()'),
  endVideo: async (n) => { if (process.env.SHOTS) { mkdirSync(process.env.SHOTS, { recursive: true }); await p.screenshot({ path: `${process.env.SHOTS}/${n.replace(/\W+/g, '-')}.jpg`, type: 'jpeg', quality: 60, scale: 'css' }); } } };
await play(d, names.split(','), console.log, only);
await b.close();
