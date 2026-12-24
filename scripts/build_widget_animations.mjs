// Builds the moving figures of the "Today" home screen widget (android/, TodayWidget.java) from the web app's own drawing
// code: every movement of sport-art/ as an animated WebP, the person of the ink landscape without the landscape, which the
// web app paints for the phone in the theme's colours (sport-art/still.js). The figures are white with transparency. Plus
// the circle as a single picture, for a phone that does not have a landscape yet.
//
//   NODE_PATH=$(npm root -g) PYTHON=backend/.venv/bin/python node scripts/build_widget_animations.mjs
//
// Needs Playwright with Chromium, and a Python with Pillow (encode_widget_animations.py). Run it again after a movement
// was changed or added, and look at the result; it reaches a phone with the next APK. Names after the command build only
// those movements and leave the others as they are.
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const { chromium } = createRequire(`${process.env.NODE_PATH ?? process.cwd()}/`)('playwright');
const repo = path.resolve(import.meta.dirname, '..');
const res = path.join(repo, 'android/app/src/main/res');
const frames = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-animations-'));

// The page only loads the modules of sport-art/.
const server = http.createServer((request, answer) => {
  if (request.url === '/') { answer.setHeader('content-type', 'text/html'); answer.end('<!doctype html>'); return; }
  answer.setHeader('content-type', 'text/javascript');
  fs.createReadStream(path.join(repo, 'frontend', path.normalize(request.url))).on('error', () => answer.end()).pipe(answer);
}).listen(0, '127.0.0.1');
await once(server, 'listening');
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(`http://127.0.0.1:${server.address().port}/`);

// One loop as PNG pictures. The measures are those of sport-art/still.js, counted from the right edge.
async function render(name, { scale, fps, wide }) {
  const pictures = await page.evaluate(async ({ name, scale, fps, wide }) => {
    const { ink } = await import('/js/components/sport-art/ink/painter.js');
    const { circle } = await import('/js/components/sport-art/ink/circle.js');
    const { MOVEMENTS } = await import('/js/components/sport-art/words.js');
    const H = 176; const info = MOVEMENTS[name]; const count = info ? Math.round(info.seconds * fps) : 1; const white = '#ffffff';
    const canvas = document.createElement('canvas'); canvas.width = wide * scale; canvas.height = H * scale;
    const c = canvas.getContext('2d'); const out = [];
    const s = {
      c, W: wide, H, x: wide - 108, ground: 156, k: (info?.size ?? 1) * 1.06, scale, info, name, time: 30,
      colours: { dark: true, from: '#dddddd', to: white, paper: white, accent: white, partner: white },
    };
    for (let i = 0; i < count; i += 1) {
      c.setTransform(scale, 0, 0, scale, 0, 0); c.clearRect(0, 0, wide, H);
      const rounds = (info?.rest ?? 0) + i / count;
      if (info) ink({ ...s, rounds, phase: rounds % 1 }, 'person'); else circle(s);
      out.push(canvas.toDataURL('image/png').split(',')[1]);
    }
    return out;
  }, { name, scale, fps, wide });
  const folder = path.join(frames, `${name === 'art_circle' ? name : `move_${name.toLowerCase()}`}-${fps}`); fs.mkdirSync(folder);
  pictures.forEach((data, i) => fs.writeFileSync(path.join(folder, `${String(i).padStart(4, '0')}.png`), Buffer.from(data, 'base64')));
}

// These show their still picture: rare, with a rock that would have to come along, or with nobody in them.
const STILL = ['empty', 'climb', 'surf', 'skateboard', 'inline'];
const movements = await page.evaluate(async () => Object.keys((await import('/js/components/sport-art/words.js')).MOVEMENTS));
const chosen = process.argv.slice(2);
if (!chosen.length) await render('art_circle', { scale: 3, fps: 1, wide: 384 });
// No figure reaches further left than this (WidgetPainter.FIGURE_W).
for (const name of movements) if (!STILL.includes(name) && (!chosen.length || chosen.includes(name))) await render(name, { scale: 2.5, fps: 20, wide: 224 });
await browser.close(); server.close();

const done = spawnSync(process.env.PYTHON ?? 'python3', [path.join(repo, 'scripts/encode_widget_animations.py'), frames, res, chosen.length ? 'some' : 'all'], { stdio: 'inherit' });
fs.rmSync(frames, { recursive: true });
process.exit(done.status ?? 1);
