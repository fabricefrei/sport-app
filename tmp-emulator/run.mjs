// Drives the APK in the emulator with real touches and a real keyboard; prints what the card did in every frame.
import { execFileSync, spawn, execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
const PKG = 'io.github.fabricefrei.sportapp';
const sh = (cmd) => { try { return execFileSync('adb', ['shell', cmd], { encoding: 'utf8' }); } catch (e) { return String(e.stdout ?? '') + String(e.stderr ?? ''); } };
const adb = (...a) => { try { return execFileSync('adb', a, { encoding: 'utf8' }); } catch (e) { return String(e.stderr); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

let ws; let id = 0; const open = new Map();
async function connect() {
  for (let n = 0; n < 12; n += 1) { try { await connectOnce(); if ((await js('return 1')) === 1) return; } catch { /* again */ } await wait(1500); }
  log('NO CONNECTION'); shot('no-connection'); if (alive()) process.exit(0); throw new Error('emulator gone');
}
function shot(name) {
  try { execSync('adb exec-out screencap -p > /tmp/x.png; ffmpeg -v error -y -i /tmp/x.png -vf scale=300:-1 -q:v 6 /tmp/x.jpg'); log(`IMG ${name} ${readFileSync('/tmp/x.jpg').toString('base64')}`); } catch (e) { log('no shot', String(e).slice(0, 200)); }
}
async function connectOnce() {
  const pid = sh(`pidof ${PKG}`).trim();
  adb('forward', '--remove-all'); adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const pages = await (await fetch('http://localhost:9333/json')).json();
  ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { open.get(d.id)?.(d); open.delete(d.id); } };
}
const send = (method, params = {}) => new Promise((r) => { if (ws?.readyState !== 1) { r({}); return; } id += 1; open.set(id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => r({ timeout: true }), 6000); });
async function js(code) {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) log('JS ERROR', JSON.stringify(r.result.exceptionDetails).slice(0, 400));
  return r.result?.result?.value;
}

let dpr; let top;
async function prepareAll() {
sh('wm size 1008x2244'); sh('wm density 360');
sh('settings put secure show_ime_with_hard_keyboard 1');
sh('settings put global hide_error_dialogs 1');
sh('settings put secure stylus_handwriting_enabled 0');
sh('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural');
log('install', adb('install', '-r', '/tmp/app.apk').trim());
adb('reverse', 'tcp:8000', 'tcp:8000');
await wait(4000);
sh(`am start -W -n ${PKG}/.MainActivity`);
await wait(5000);
log('ime', sh('settings get secure default_input_method').trim(), 'webview', (sh('dumpsys webviewupdate').match(/Current WebView package.*/) ?? [''])[0], 'nav', sh('settings get secure navigation_mode').trim());

await connect();
await send('Runtime.evaluate', { expression: "SportShell.saveServer('http://localhost:8000')" });
await wait(6000);
await connect();
log('at', await js('return location.href'));
log('login', await js("const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'alex',password:'testtest1'})}); return r.status"));
await js("location.hash='#/plan'; setTimeout(()=>location.reload(),50)");
await wait(7000);
await connect();
await js("(await import('/js/state.js')).setTheme('flock')");
await wait(1500);

// Where the page starts on the screen
shot('start');
let touch = null;
for (let n = 0; n < 8 && !touch; n += 1) { await js("if(!window.hears){window.hears=1;addEventListener('touchstart',(e)=>{window.lastTouch=[e.touches[0].clientX,e.touches[0].clientY]},{capture:true,passive:true})}"); sh('input tap 500 330'); await wait(1200); touch = await js('return window.lastTouch ?? null'); if (!touch) { log('no touch yet'); if (n < 2) shot(`no-touch-${n}`); sh('input tap 420 1303'); await wait(1500); await js("location.hash='#/plan'"); await wait(800); } }
const [, ty] = touch; dpr = await js('return devicePixelRatio');
top = Math.round(330 - ty * dpr);
log('dpr', dpr, 'page starts at', top, 'inner', await js('return innerHeight'));
await js("location.hash='#/plan'"); await wait(1500);
}
const px = (x, y) => `${Math.round(x * dpr)} ${Math.round(y * dpr + top)}`;
const at = async (sel) => js(`const e=[...document.querySelectorAll(${JSON.stringify(sel)})].find(x=>x.offsetWidth); if(!e) return null; const r=e.getBoundingClientRect(); return [r.left+r.width/2,r.top+r.height/2]`);
const tap = async (sel) => { const p = await at(sel); if (!p) { log('NOT THERE', sel); return; } sh(`input tap ${px(...p)}`); };
const swipe = (x1, y1, x2, y2, ms) => sh(`input swipe ${px(x1, y1)} ${px(x2, y2)} ${ms}`);
const back = () => sh('input swipe 2 1300 420 1300 120'); // the gesture from the left edge

const ime = () => /mInputShown=true/.test(sh('dumpsys input_method'));
const state = async () => js(`const c=[...document.querySelectorAll('.coach-card,.sheet')].at(-1); const b=c?.querySelector('.coachx__composer,[data-input=text]')?.getBoundingClientRect(); const s=document.querySelector('.coachx__scroll');
  return {card:c?[Math.round(c.getBoundingClientRect().top),Math.round(c.getBoundingClientRect().bottom)]:null,box:b?Math.round(b.bottom):null,vh:innerHeight,scroll:s?Math.round(s.scrollTop):null,focus:document.activeElement?.id,typed:c?.querySelector('#coachx-input,[data-input=text]')?.value}`);

async function scene(name, act, after = 1500) {
  await js(`window.rec=[]; const t0=performance.now(); let last=''; window.recOn=true;
    const f=(t)=>{ if(!window.recOn) return; const c=[...document.querySelectorAll('.coach-card,.sheet')].at(-1); const r=c?.getBoundingClientRect(); const b=c?.querySelector('.coachx__composer,[data-input=text]')?.getBoundingClientRect();
      const s=[innerHeight,r?Math.round(r.top):'-',r?Math.round(r.bottom):'-',b?Math.round(b.bottom):'-',document.documentElement.classList.contains('keyboard-open')?'K':'k',document.querySelector('.coachx__scroll')?.scrollTop|0].join('/');
      if(s!==last){window.rec.push(Math.round(t-t0)+':'+s);last=s} requestAnimationFrame(f)}; requestAnimationFrame(f)`);
  sh('rm -f /sdcard/s.mp4'); execSync('rm -f /tmp/s.mp4');
  const video = spawn('adb', ['shell', 'screenrecord --size 504x1122 --bit-rate 6000000 --time-limit 12 /sdcard/s.mp4']);
  await wait(900);
  await act();
  await wait(after);
  sh('pkill -INT screenrecord'); await wait(900); video.kill();
  const rec = await js('window.recOn=false; return window.rec.join(" ")');
  log(`\n=== ${name}\nend`, JSON.stringify(await state()), 'keyboard', ime());
  log('frames (ms:vh/top/bottom/box/kb/scroll)', rec);
  adb('pull', '/sdcard/s.mp4', '/tmp/s.mp4');
  try {
    execSync('rm -f /tmp/s.jpg; ffmpeg -v error -y -i /tmp/s.mp4 -vf "mpdecimate=hi=200:lo=100:frac=0.05,setpts=N/30/TB,fps=30,scale=150:-1,tile=12x3" -frames:v 1 -q:v 6 /tmp/s.jpg');
    if (existsSync('/tmp/s.jpg')) log(`IMG ${name.replace(/\W+/g, '-')} ${readFileSync('/tmp/s.jpg').toString('base64')}`);
  } catch (e) { log('no picture', String(e).slice(0, 200)); }
}

const ensureClosed = async () => { await js("(await import('/js/components/coach-card.js')).closeCoach()"); await wait(900); };
const openIt = async (typing) => {
  if (!(await state()).card) { await tap('#view .coach-icon'); await wait(1800); }
  if (typing === false && ime()) { await js('document.activeElement.blur()'); await wait(1000); }
  if (typing === true && !ime()) { await tap('#coachx-input'); await wait(1300); }
};
const list = [];
const add = (name, prepare, act, after) => list.push({ name, prepare, act, after });

add('open-first', ensureClosed, () => tap('#view .coach-icon'), 2500);
add('back-gesture-typing', () => openIt(true), back, 2000);
add('open-again', ensureClosed, () => tap('#view .coach-icon'), 2000);
add('back-key-typing', async () => { await openIt(true); sh('input text hello'); await wait(500); }, () => sh('input keyevent 4'), 2000);
add('open-draft', ensureClosed, () => tap('#view .coach-icon'), 2000);
add('scroll-hides', async () => { await openIt(true); await js("document.querySelector('[data-action=earlier]')?.click()"); await wait(700); }, () => swipe(200, 220, 200, 400, 350), 1500);
add('type-again', () => openIt(false), () => tap('#coachx-input'), 1800);
add('ime-hide-key', async () => { await openIt(true); }, () => sh('input tap 95 2190'), 1800);
add('drag-head-half', () => openIt(false), async () => { const p = await at('.coach-card__grip'); swipe(p[0], p[1] + 8, p[0], p[1] + 80, 900); }, 900);
add('drag-head-far', () => openIt(false), async () => { const p = await at('.coach-card__grip'); swipe(p[0], p[1] + 8, p[0], p[1] + 420, 600); }, 900);
add('drag-flick', () => openIt(false), async () => { const p = await at('.coach-card__grip'); swipe(p[0], p[1] + 8, p[0], p[1] + 150, 90); }, 900);
add('drag-content-top', async () => { await openIt(false); await js("document.querySelector('[data-action=earlier][aria-pressed=false]')?.click(); document.querySelector('.coachx__scroll').scrollTop=0"); await wait(600); }, () => swipe(200, 300, 200, 560, 500), 900);
add('drag-content-middle', async () => { await openIt(false); await js("document.querySelector('[data-action=earlier][aria-pressed=false]')?.click(); document.querySelector('.coachx__scroll').scrollTop=120"); await wait(600); }, () => swipe(200, 300, 200, 560, 500), 900);
add('drag-hello', async () => { await ensureClosed(); await openIt(false); }, () => swipe(200, 400, 200, 700, 500), 900);
add('drag-typing', async () => { await ensureClosed(); await openIt(true); }, async () => { const p = await at('.coach-card__grip'); swipe(p[0], p[1] + 8, p[0], p[1] + 300, 500); }, 1500);
add('drag-typing-half', async () => { await ensureClosed(); await openIt(true); }, async () => { const p = await at('.coach-card__grip'); swipe(p[0], p[1] + 8, p[0], p[1] + 70, 800); }, 1500);

const row = (text) => js(`[...document.querySelectorAll('.sheet .hand-row')].find(x=>x.textContent.includes(${JSON.stringify(text)})).setAttribute('data-test-row','')`).then(() => tap('[data-test-row]'));
const logOpen = async () => { if (!(await state()).card) { await tap('#view .head-add'); await wait(1500); await row('Already done'); await wait(1500); } };
add('window-open', async () => {}, () => tap('#view .head-add'), 1500);
add('window-already-done', async () => { if (!(await state()).card) { await tap('#view .head-add'); await wait(1500); } }, () => row('Already done'), 1500);
add('window-tap-field', logOpen, () => tap('.sheet [data-input=text]'), 2200);
add('window-type', async () => { await logOpen(); if (!ime()) { await tap('.sheet [data-input=text]'); await wait(2000); } }, async () => { sh('input text yog'); await wait(700); sh('input text a%s60%smin'); }, 1200);
add('window-sport-chip', logOpen, () => tap('.sheet [data-region=sports] .chip'), 1500);
add('window-field-again', logOpen, () => tap('.sheet [data-input=text]'), 2200);
add('window-back', logOpen, back, 1800);

const alive = () => /device/.test(adb('get-state')) && !/error/.test(adb('get-state'));
async function revive() {
  log('EMULATOR GONE, starting it again');
  ws = null;
  spawn(`${process.env.ANDROID_HOME ?? '/usr/local/lib/android/sdk'}/emulator/emulator`, '-port 5554 -avd test -no-window -gpu swiftshader_indirect -noaudio -no-boot-anim -camera-back none -no-snapshot'.split(' '), { detached: true, stdio: 'ignore' }).unref();
  for (let n = 0; n < 60 && sh('getprop sys.boot_completed').trim() !== '1'; n += 1) await wait(2000);
  await wait(8000);
  await prepareAll();
}
let revived = 0; const startedAt = Date.now();
const again = async () => { while (!alive() && revived < 4) { revived += 1; try { await revive(); } catch (e) { log('revive failed', String(e).slice(0, 200)); } } };
try { await prepareAll(); } catch (e) { log('start failed', String(e).slice(0, 200)); await again(); }
const group = process.argv[2];
for (const s of list) {
  if ((s.name.match(/^(drag|window)/)?.[0] ?? 'keyboard') !== group) continue;
  if (Date.now() - startedAt > 11 * 60000) { log('OUT OF TIME'); break; }
  for (let turn = 0; turn < 2; turn += 1) {
    await again();
    try {
      if (!(await state())) { sh(`am start -W -n ${PKG}/.MainActivity`); await wait(2500); await connect(); }
      await s.prepare(); await scene(s.name, s.act, s.after);
    } catch (e) { log('FAILED', s.name, String(e).slice(0, 200)); }
    if (alive()) break;
  }
}
log('\nALL DONE');
process.exit(0);
