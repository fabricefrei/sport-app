// node emulator.mjs groups film|numbers [only]
import { execFileSync, spawn, execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { play, AT } from './play.mjs';
const [, , names, mode = 'film', only = ''] = process.argv;
const PKG = 'io.github.fabricefrei.sportapp';
const adb = (...a) => { try { return execFileSync('adb', a, { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `error ${String(e.stdout ?? '')}${String(e.stderr ?? '')}`; } };
const sh = (cmd) => adb('shell', cmd);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);
const PAGE = readFileSync(new URL('./page.js', import.meta.url), 'utf8');
const alive = () => /device/.test(adb('get-state')) && !/error/.test(adb('get-state'));

let ws; let id = 0; const open = new Map();
async function connectOnce() {
  const pid = sh(`pidof ${PKG}`).trim();
  adb('forward', '--remove-all'); adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
  const pages = await (await fetch('http://localhost:9333/json')).json();
  ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { open.get(d.id)?.(d); open.delete(d.id); } };
  await send('Page.enable'); await send('Page.addScriptToEvaluateOnNewDocument', { source: PAGE }); await send('Runtime.evaluate', { expression: PAGE });
}
async function connect() {
  for (let n = 0; n < 12; n += 1) { try { await connectOnce(); if ((await js('return 1')) === 1) return; } catch { /* again */ } await wait(1500); }
  throw Object.assign(new Error('no connection to the page'), { fatal: true });
}
const send = (method, params = {}) => new Promise((r) => { if (ws?.readyState !== 1) { r({}); return; } id += 1; open.set(id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => r({ timeout: true }), 9000); });
async function js(code) {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) log('  JS ERROR', JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails).slice(0, 300));
  return r.result?.result?.value;
}
let dpr = 1; let top = 0;
const X = (v) => Math.round(v * dpr); const Y = (v) => Math.round(v * dpr + top);
function shot(name) { try { execSync('adb exec-out screencap -p > /tmp/x.png; ffmpeg -v error -y -i /tmp/x.png -vf scale=360:-1:flags=lanczos -q:v 5 /tmp/x.jpg'); log(`IMG ${name.replace(/\W+/g, '-')} ${readFileSync('/tmp/x.jpg').toString('base64')}`); } catch { log('no shot'); } }

async function prepare() {
  sh('wm size 504x1122'); sh('wm density 200');
  sh('settings put secure show_ime_with_hard_keyboard 1'); sh('settings put global hide_error_dialogs 1'); sh('settings put secure stylus_handwriting_enabled 0');
  sh('cmd overlay enable-exclusive --category com.android.internal.systemui.navbar.gestural');
  log('install', adb('install', '-r', '/tmp/app.apk').trim());
  adb('reverse', 'tcp:8000', 'tcp:8000');
  await wait(5000);
  sh(`am start -W -n ${PKG}/.MainActivity`); await wait(5000);
  await connect();
  await send('Runtime.evaluate', { expression: "SportShell.saveServer('http://localhost:8000')" }); await wait(6000);
  await connect();
  log('login', await js("const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'alex',password:'testtest1'})}); return r.status"));
  await js("localStorage.setItem('sport-app-update-later', JSON.stringify({version:'x',at:Date.now()})); location.hash='#/today'; setTimeout(()=>location.reload(),50)"); await wait(9000);
  await connect();
  await js("(await import('/js/state.js')).setTheme('flock')"); await wait(3000);
  let touch = null;
  for (let n = 0; n < 8 && !touch; n += 1) { await js("if(!window.hears){window.hears=1;addEventListener('touchstart',(e)=>{window.lastTouch=[e.touches[0].clientX,e.touches[0].clientY]},{capture:true,passive:true})}"); await d.before(); sh('input tap 250 165'); await wait(1200); touch = await js('return window.lastTouch ?? null'); }
  dpr = await js('return devicePixelRatio'); top = Math.round(165 - touch[1] * dpr);
  log('dpr', dpr, 'page from', top, await js('return [innerWidth,innerHeight].join("x")'), (sh('dumpsys webviewupdate').match(/Current WebView package.*/) ?? [''])[0]);
  shot(`start-${names}`);
}

const input = (cmd) => sh(cmd);
let video;
const d = { js, wait, missing: [],
  at: async (sel) => { let a = await js(AT(sel)); for (let n = 0; !a && n < 8; n += 1) { await wait(500); a = await js(AT(sel)); } if (!a) d.missing.push(sel); return a; },
  tap: async (sel) => { const a = await d.at(sel); if (a) input(`input tap ${X(a[0])} ${Y(a[1])}`); },
  tapFast: async (sel) => d.tap(sel),
  doubleTap: async (sel) => { const a = await d.at(sel); if (a) input(`input tap ${X(a[0])} ${Y(a[1])} & sleep 0.12; input tap ${X(a[0])} ${Y(a[1])}; wait`); },
  swipe: async (x1, y1, x2, y2, ms) => input(`input swipe ${X(x1)} ${Y(y1)} ${X(x2)} ${Y(y2)} ${ms}`),
  back: async () => input('input swipe 1 650 210 650 120'),
  type: async (t) => { for (const w of t.split(/( )/)) input(w === ' ' ? 'input keyevent 62' : `input text '${w}'`); },
  hideKeyboard: async () => input('input keyevent 111'),
  ime: async () => /mInputShown=true/.test(sh('dumpsys input_method')),
};
if (mode === 'film') {
  d.startVideo = async () => { sh('rm -f /sdcard/s.mp4'); execSync('rm -f /tmp/s.mp4 /tmp/s.jpg'); video = spawn('adb', ['shell', 'screenrecord --size 504x1122 --bit-rate 6000000 --time-limit 14 /sdcard/s.mp4'], { stdio: 'ignore' }); await wait(700); };
  d.endVideo = async (name) => {
    sh('pkill -INT screenrecord'); await wait(700); video?.kill();
    adb('pull', '/sdcard/s.mp4', '/tmp/s.mp4');
    try {
      execSync('ffmpeg -v error -y -i /tmp/s.mp4 -vf "mpdecimate=hi=200:lo=100:frac=0.02,setpts=N/30/TB,fps=30,scale=168:-1,tile=10x3" -frames:v 1 -q:v 6 /tmp/s.jpg', { stdio: 'ignore' });
      if (existsSync('/tmp/s.jpg')) log(`IMG ${name.replace(/\W+/g, '-')} ${readFileSync('/tmp/s.jpg').toString('base64')}`);
    } catch { log('  no picture'); }
  };
}
// "Pixel Launcher isn't responding" lies over the app on a slow machine: Wait
const hangs = () => /Application Not Responding/.test(sh('dumpsys window windows | grep -E "Window #"'));
d.before = async () => {
  if (!hangs()) return;
  log('  another app hangs, waiting');
  sh('input tap 160 633'); await wait(1500);
  if (hangs()) { sh('input tap 195 957'); await wait(1000); }
  await d.js('getSelection().removeAllRanges()'); await wait(400); // a slow tap selected text of the page
};
async function revive() {
  log('EMULATOR GONE, starting it again'); ws = null;
  spawn(`${process.env.ANDROID_HOME ?? '/usr/local/lib/android/sdk'}/emulator/emulator`, '-port 5554 -avd test -no-window -gpu swiftshader_indirect -noaudio -no-boot-anim -camera-back none -no-snapshot'.split(' '), { detached: true, stdio: 'ignore' }).unref();
  for (let n = 0; n < 60 && sh('getprop sys.boot_completed').trim() !== '1'; n += 1) await wait(2000);
  await wait(8000);
}
for (let n = 0; n < 4; n += 1) { try { if (!alive()) await revive(); await prepare(); break; } catch (e) { log('start failed', String(e).slice(0, 300)); shot('start-failed'); } }
// How slow the machine itself is: one plain box gliding over an empty layer
log('calibration', await js("const b=document.createElement('div');b.style.cssText='position:fixed;inset:0;background:#fff;z-index:99';b.innerHTML='<i style=\"position:absolute;width:300px;height:300px;background:#888\"></i>';document.body.append(b);const a=b.firstChild.animate([{transform:'none'},{transform:'translateY(400px)'}],{duration:1500});const f=[];let on=1;const t=(x)=>{f.push(x);on&&requestAnimationFrame(t)};requestAnimationFrame(t);await a.finished;on=0;b.remove();const s=f.slice(1).map((x,i)=>x-f[i]);return `frames ${s.length} late ${s.filter(x=>x>34).length} worst ${Math.round(Math.max(...s))}`"));
d.gone = async () => !alive() || (await js('return 1')) !== 1;
d.revive = async () => { for (let n = 0; n < 3; n += 1) { try { if (!alive()) await revive(); await prepare(); return; } catch (x) { log('no way back', String(x).slice(0, 200)); } } };
await play(d, names.split(','), log, only);
log('page errors at the end', JSON.stringify(await js('return window.__p?.errors')));
const crash = adb('logcat', '-d', '-b', 'crash'); if (crash.includes(PKG)) log('CRASH', crash.slice(0, 1500));
log('ALL DONE'); process.exit(0);
