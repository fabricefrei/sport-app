// Builds the looping pictures of the "Today" home screen widget (android/, TodayWidget.java) from the web app's own
// drawing code: every movement of sport-art/ as an animated WebP, plus the circle and its birds, which all of them share.
// Everything is white with transparency; the widget gives circle and birds the colour of the theme.
//
//   NODE_PATH=$(npm root -g) PYTHON=backend/.venv/bin/python node scripts/build_widget_animations.mjs
//
// Needs Playwright with Chromium, and a Python with Pillow (encode_widget_animations.py). Run it again after a movement
// was changed or added, and look at the result; it reaches a phone with the next APK.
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

// One loop as PNG pictures. The measures are those of sport-art/still.js, so both kinds of picture lie the same way.
async function render(name, only, { scale, fps, left = 0 }) {
  const pictures = await page.evaluate(async ({ name, only, scale, fps, left }) => {
    const { painter } = await import('/js/components/sport-art/brush.js');
    const { MOVEMENTS } = await import('/js/components/sport-art/words.js');
    const W = 384; const H = 176; const FLIGHT = 10; // seconds until every bird is back where it was
    const person = only === 'person'; const info = MOVEMENTS[person ? name.slice('move_'.length) : 'unknown'];
    const seconds = person ? info.seconds : FLIGHT; const count = only === 'circle' ? 1 : Math.round(seconds * fps);
    const canvas = document.createElement('canvas'); canvas.width = (W - left) * scale; canvas.height = H * scale;
    const c = canvas.getContext('2d'); const paint = painter(); const out = [];
    for (let i = 0; i < count; i += 1) {
      const u = i / count;
      c.setTransform(scale, 0, 0, scale, -left * scale, 0); c.clearRect(0, 0, W, H);
      paint({
        c, W: W + 60, H, x: 276, ground: 156, k: (info.size ?? 1) * 1.06, scale, info, only, still: false, loop: FLIGHT,
        way: 146.6 * u, // a wheel turns once
        colours: { dark: true, from: '#dddddd', to: '#ffffff', paper: '#ffffff', accent: '#ffffff', partner: '#ffffff' },
        clock: { time: 30 + (person ? 0 : u * FLIGHT), phase: person ? (info.rest + u) % 1 : info.rest, pace: 1, way: 0 },
      });
      out.push(canvas.toDataURL('image/png').split(',')[1]);
    }
    return out;
  }, { name, only, scale, fps, left });
  const folder = path.join(frames, `${name.toLowerCase()}-${fps}`); fs.mkdirSync(folder);
  pictures.forEach((data, i) => fs.writeFileSync(path.join(folder, `${String(i).padStart(4, '0')}.png`), Buffer.from(data, 'base64')));
}

const movements = await page.evaluate(async () => Object.keys((await import('/js/components/sport-art/words.js')).MOVEMENTS));
await render('art_circle', 'circle', { scale: 3, fps: 1 });
await render('art_circle_birds', 'circleBirds', { scale: 2, fps: 16 });
await render('art_loose_birds', 'looseBirds', { scale: 2, fps: 16 });
// No figure reaches further left than this (WidgetPainter.FIGURE_X).
for (const name of movements) await render(`move_${name}`, 'person', { scale: 2.5, fps: 20, left: 160 });
await browser.close(); server.close();

const done = spawnSync(process.env.PYTHON ?? 'python3', [path.join(repo, 'scripts/encode_widget_animations.py'), frames, res], { stdio: 'inherit' });
fs.rmSync(frames, { recursive: true });
process.exit(done.status ?? 1);
