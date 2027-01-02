import { execFileSync, execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
const PKG = 'io.github.fabricefrei.sportapp'; const SEED = 'io.github.fabricefrei.seed'; const HC = 'com.google.android.apps.healthdata';
const adb = (...a) => { try { return execFileSync('adb', a, { encoding: 'utf8', timeout: 90000, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `error ${e.stdout ?? ''}${e.stderr ?? ''}`; } };
const sh = (c) => adb('shell', c); const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const log = console.log;
const direct = process.argv[2] === 'direct'; // the image's WebView is too old for the web app: the phone's part alone
const api = Number(sh('getprop ro.build.version.sdk'));
let ws; let id = 0; const open = new Map();
const send = (method, params = {}) => new Promise((r) => { id += 1; const n = id; open.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); setTimeout(() => r({ timeout: true }), 20000); });
async function connect() {
  for (let n = 0; n < 12; n += 1) { try {
    const pid = sh(`pidof ${PKG}`).trim(); adb('forward', '--remove-all'); adb('forward', 'tcp:9333', `localabstract:webview_devtools_remote_${pid}`);
    const pages = await (await fetch('http://localhost:9333/json')).json();
    ws = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    ws.onmessage = (m) => { const d = JSON.parse(m.data); open.get(d.id)?.(d); open.delete(d.id); };
    return true; } catch { await wait(2000); } }
  log('NO PAGE'); return false;
}
async function js(code) {
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.result?.exceptionDetails) return `JS ERROR ${JSON.stringify(r.result.exceptionDetails.exception?.description ?? '').slice(0, 400)}`;
  return r.timeout ? 'TIMEOUT' : r.result?.result?.value;
}
const shot = (n) => { try { execSync(`adb exec-out screencap -p > /tmp/x.png; python3 -c "from PIL import Image; i=Image.open('/tmp/x.png').convert('RGB'); i.thumbnail((400,900)); i.save('/tmp/x.jpg',quality=60)"`); log(`IMG ${n} ${readFileSync('/tmp/x.jpg').toString('base64')}`); } catch { log('no shot'); } };
const top = () => sh('dumpsys activity activities | grep -E "ResumedActivity" | head -2').trim().replace(/\s+/g, ' ');
const ui = () => { sh('uiautomator dump /sdcard/u.xml'); return sh('cat /sdcard/u.xml'); };
const texts = () => [...ui().matchAll(/text="([^"]+)"/g)].map((m) => m[1]);
const tapText = async (re) => { const m = [...ui().matchAll(/<node[^>]*?text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].find((x) => re.test(x[1])); if (!m) return false; sh(`input tap ${(+m[2] + +m[4]) / 2} ${(+m[3] + +m[5]) / 2}`); await wait(2500); return true; };

const signIn = async () => { log('login', await js("const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'alex',password:'testtest1'})}); return r.status")); };
const start = async () => { log('start', sh(`am start -W -n ${PKG}/.MainActivity`).match(/Status.*/)?.[0]); await wait(6000); await connect(); };
sh('settings put global hide_error_dialogs 1'); adb('reverse', 'tcp:8000', 'tcp:8000');
log('API', api, 'install', adb('install', '-r', '/tmp/app.apk').trim());
await start(); await js("setTimeout(()=>SportShell.saveServer('http://localhost:8000'),50)"); await wait(8000); await connect(); await signIn();
const click = (s) => js(`document.querySelector(${JSON.stringify(s)}).click(); return 1`);
const said = (label) => { const out = sh('logcat -d -s SPORTRUN:I').split('\n').filter((l) => /SPORTRUN/.test(l)).map((l) => l.replace(/^\S+ (\S+).*SPORTRUN: /, '$1 ')); sh('logcat -c'); log(label, JSON.stringify(out)); };
const run = () => js("const a=JSON.parse(localStorage['sport-app-active-session']??'null')?.run; return a? JSON.stringify({i:a.i,visit:a.visit,rev:a.rev,end:a.end&&Math.round((a.end-Date.now())/1000),left:a.left,waiting:a.waiting,over:a.over}):'none'");
const service = () => sh('dumpsys activity services io.github.fabricefrei.sportapp | grep -E "isForeground|foregroundId|types=" | head -3').trim().replace(/\s+/g, ' ');
const locked = () => /mDreamingLockscreen=true|isKeyguardShowing=true|KeyguardShowing=true/.test(sh('dumpsys window | grep -iE "mDreamingLockscreen|KeyguardShowing"'));
const size = sh('wm size').match(/(\d+)x(\d+)/).slice(1).map(Number); const dp = Number(sh('wm density').match(/(\d+)/)[1]) / 160;
log('size', size, 'dp', dp);
const S = (kind, minutes, zone, label) => ({ kind, minutes, zone, label, target: '' });
const steps = [S('warmup', 1, 2, 'Warm-up'), S('work', 1, 5, 'Interval 1'), S('recover', 1, 1, 'Recovery'), S('work', 2, 5, 'Interval 2'), S('cooldown', 1, 1, 'Cool-down')];
log('plan', await js(`const r=await fetch('/api/workouts/ride-long/plan',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({steps:${JSON.stringify(steps)}})}); await fetch('/api/heart-rate',{method:'PUT',headers:{'Content-Type':'application/json'},body:'{"max":187}'}); return r.status`));
await js("setTimeout(()=>{location.hash='#/workout/ride-long';setTimeout(()=>location.reload(),50)},50)"); await wait(12000); await connect();
sh('logcat -c');
await click('[data-action=start]'); await wait(5000); shot('1-permission'); log('asks', JSON.stringify(texts()).slice(0, 300));
if (api >= 33) log('allow', await tapText(/^allow$/i));
if (direct) { const c = await import(`${process.env.GITHUB_WORKSPACE}/frontend/js/interval-clock.js`); const run = { ...c.begin(steps, Date.now()), rev: 1 };
  await js(`SportShell.runSet(${JSON.stringify(JSON.stringify({ id: 'ride-long', title: 'Long ride', run, sound: true, voice: true, large: false, floors: [94, 112, 131, 150, 168] }))}); return 1`); }
await js("SportShell.fakeStrap(true); return 1"); await wait(6000);
log('run', await run(), 'service', service()); shot('2-page'); said('sounds at the start');
log('sdk packages', sh('getprop ro.build.version.release').trim());

// C: locked while the app is in front
sh('locksettings set-pin 1234'); await wait(1500);
sh('input keyevent 26'); await wait(3000); const t0 = Date.now();
sh('input keyevent 26'); await wait(4000); log('locked', locked(), top()); shot('3-cover');
sh('input keyevent 26'); await wait(52000); said('sounds while the screen is off'); log('service', service());
sh('input keyevent 26'); await wait(3000); shot('4-cover-hard');
const h = Number(sh('dumpsys window displays | grep -oE "app=[0-9]+x[0-9]+" | head -1').match(/x(\d+)/)?.[1] ?? size[1]);
const barBottom = Number(sh('dumpsys window | grep -oE "navigationBars.*frame=\\[[0-9,]+\\]\\[[0-9,]+\\]" | head -1').match(/\[(\d+),(\d+)\]\[/)?.[2] ?? size[1]);
log('bottom', h, barBottom);
const tapCover = async (up) => { sh(`input tap ${size[0] / 2} ${Math.min(h, barBottom) - up * dp}`); await wait(2000); };
await tapCover(84); shot('5-cover-paused'); said('after pause'); await wait(3000); await tapCover(84); said('after go on');
sh('input tap 200 500'); await wait(800); // on the page below there is the clock: must do nothing
shot('6-cover-after-stray-tap');
await tapCover(20); await wait(1500); shot('7-pin'); sh('input text 1234'); sh('input keyevent 66'); await wait(4000); shot('8-unlocked'); log('locked', locked()); await connect(); log('page has', await run());

// B: another app in front
sh('am start -a android.settings.SETTINGS'); await wait(3000); sh('input keyevent 26'); await wait(2500); sh('input keyevent 26'); await wait(5000); shot('9-lock-screen'); log('notice', JSON.stringify(texts()).slice(0, 400));
await tapText(/pause/i) && shot('10-after-pause'); log('log', JSON.stringify(said('paused there')));
await js("SportShell.fakeStrap(false); return 1"); await tapText(/go on/i); await wait(9000); shot('11-without-strap');
sh('dumpsys notification --noredact > /sdcard/n.txt'); log('flags', sh('grep -E "pkg=io.github.fabricefrei" -A12 /sdcard/n.txt | grep -E "flags|template|promot" | head -8').trim().replace(/\s+/g, ' '));
// unlock, back to the app, to the end
sh('input keyevent 82'); await wait(1500); sh('input swipe 300 1500 300 300 200'); await wait(1500); sh('input text 1234'); sh('input keyevent 66'); await wait(3000); shot('12-shade-before'); sh('cmd statusbar expand-notifications'); await wait(3000); shot('13-shade'); log('tap pause', await tapText(/^pause$/i)); shot('13b-shade-paused'); said('paused in the shade'); log('tap go on', await tapText(/^go on$/i)); said('went on in the shade'); sh('cmd statusbar collapse'); await wait(1000);
await start(); log('page has', await run()); shot('14-page');
for (let k = 0; k < 4; k += 1) { const r = await run(); if (/"over":\d/.test(r)) break; await click('[data-action=skip]'); await wait(1500); }
await wait(3000); said('the end'); log('page has', await run(), 'service', service() || 'gone'); shot('15-over'); log('pulse', await js("return SportShell.runPulse('ride-long')"));
if (direct) { await js('SportShell.runClear(); return 1'); await wait(2000); }
await click('[data-action=save]'); await wait(5000); shot('16-saved'); log('after save', await run(), 'native', await js("return SportShell.runPulse('ride-long')"), 'notices', sh('dumpsys notification | grep -c "pkg=io.github.fabricefrei.sportapp"').trim());
log('server', await js("const w=await (await fetch('/api/workouts/ride-long')).json(); return JSON.stringify([w.status,w.actual?.stats])"));
// Stop takes the notification away; the process killed on the way goes on
await js("location.hash='#/workouts'; return 1");
const crash = adb('logcat', '-d', '-b', 'crash'); log('crashes', crash.includes('fabricefrei') ? crash.slice(0, 2500) : 'none');
log('ALL DONE'); process.exit(0);
