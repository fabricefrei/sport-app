import { execFileSync, execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
const PKG = 'io.github.fabricefrei.sportapp'; const SEED = 'io.github.fabricefrei.seed'; const HC = 'com.google.android.apps.healthdata';
const adb = (...a) => { try { return execFileSync('adb', a, { encoding: 'utf8', timeout: 90000, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return `error ${e.stdout ?? ''}${e.stderr ?? ''}`; } };
const sh = (c) => adb('shell', c); const wait = (ms) => new Promise((r) => setTimeout(r, ms)); const log = console.log;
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
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true });
  if (r.result?.exceptionDetails) return `JS ERROR ${JSON.stringify(r.result.exceptionDetails.exception?.description ?? '').slice(0, 400)}`;
  return r.timeout ? 'TIMEOUT' : r.result?.result?.value;
}
const shot = (n) => { try { execSync(`adb exec-out screencap -p > /tmp/x.png; python3 -c "from PIL import Image; i=Image.open('/tmp/x.png').convert('RGB'); i.thumbnail((400,900)); i.save('/tmp/x.jpg',quality=60)"`); log(`IMG ${n} ${readFileSync('/tmp/x.jpg').toString('base64')}`); } catch { log('no shot'); } };
const top = () => sh('dumpsys activity activities | grep -E "ResumedActivity" | head -2').trim().replace(/\s+/g, ' ');
const ui = () => { sh('uiautomator dump /sdcard/u.xml'); return sh('cat /sdcard/u.xml'); };
const texts = () => [...ui().matchAll(/text="([^"]+)"/g)].map((m) => m[1]);
const tapText = async (re) => { const m = [...ui().matchAll(/<node[^>]*?text="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g)].find((x) => re.test(x[1])); if (!m) return false; sh(`input tap ${(+m[2] + +m[4]) / 2} ${(+m[3] + +m[5]) / 2}`); await wait(2500); return true; };
const ask = (method, ...args) => js(`const {askPhone}=await import('/js/components/health-sync.js'); return JSON.stringify(await askPhone('${method}'${args.map((a) => `,${JSON.stringify(a)}`).join('')}))`);


sh('settings put global hide_error_dialogs 1');
log('install', adb('install', '-r', '/tmp/app.apk').trim(), adb('install', '-r', '/tmp/seed.apk').trim()); adb('reverse', 'tcp:8000', 'tcp:8000');
for (const p of ['WRITE_EXERCISE', 'WRITE_ACTIVE_CALORIES_BURNED', 'READ_ACTIVE_CALORIES_BURNED', 'READ_EXERCISE']) for (const k of [PKG, SEED]) log(p, sh(`pm grant ${k} android.permission.health.${p}`).trim());
sh(`am start -W -n ${PKG}/.MainActivity`); await wait(6000); await connect();
await js("setTimeout(()=>SportShell.saveServer('http://localhost:8000'),50)"); await wait(8000); await connect();
log('login', await js("const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'alex',password:'testtest1'})}); return r.status"));
await js("setTimeout(()=>location.reload(),50)"); await wait(8000); await connect();
log('granted', await ask('healthExportGranted'));
const H = 3600e3; const now = Date.now(); const noon = (d) => { const t = new Date(now - d * 24 * H); t.setUTCHours(12, 0, 0, 0); return t.getTime(); };
const at = (ms) => new Date(ms).toISOString().replace('Z', '+00:00');
const since = at(now - 27 * 24 * H);
const it = (n, type, start, min, kcal, more = {}) => ({ id: `sport-${n}`, type, title: '', start: at(start), end: at(start + min * 60e3), kcal, byHand: false, recording: null, ...more });
const span = (start, min) => ({ start: at(start), end: at(start + min * 60e3) });
const S = (type, start, min) => `S_${type}_${start}_${start + min * 60e3}`; const K = (kcal, start, min) => `K_${kcal}_${start}_${start + min * 60e3}`;
const seed = async (...w) => { sh('logcat -c'); sh(`am start -S -n ${SEED}/io.github.fabricefrei.sportapp.SeedActivity --es what ${w.join('--')}`); await wait(4000); log('  seed', sh('logcat -d -s SEED').split('\n').filter((l) => /SEED *:/.test(l)).join(' | ').slice(0, 600)); sh(`am start -n ${PKG}/.MainActivity`); await wait(1500); };
const seen = async () => { sh('logcat -c'); sh(`am start -S -n ${SEED}/io.github.fabricefrei.sportapp.LookActivity`); await wait(4000); const out = sh('logcat -d -s SEED'); sh(`am start -n ${PKG}/.MainActivity`); await wait(1500); return { ok: /looked/.test(out), has: [...out.matchAll(/(session|kcal) (sport-\d+ ?\d*)/g)].map((m) => `${m[1][0]} ${m[2].trim()}`).sort() }; };
let bad = 0;
const check = async (label, list, want) => {
  const answer = await ask('healthExport', JSON.stringify({ since, items: list })); const s = await seen();
  const good = s.ok && JSON.stringify(s.has) === JSON.stringify([...want].sort()); if (!good) bad += 1;
  log(good ? 'OK  ' : 'BAD ', label, '\n   ', answer, '\n    there:', s.has.join(', '), good ? '' : `\n    want:  ${[...want].sort().join(', ')}`);
};
const d = [0, 2, 3, 4, 5, 6, 7, 8, 9].map(noon);
const items = [
  it(1, 45, d[1], 60, 200),                                             // recorded with calories, less than ours
  it(2, 33, d[2], 40, 400),                                             // recorded without calories
  it(3, 45, d[3], 60, 200),                                             // nobody else
  it(4, 33, d[4], 40, 400, { byHand: true, recording: span(d[4], 40) }), // the server knows of the recording, calories only
  it(5, 29, d[5], 60, 300), it(6, 29, d[5] + 5 * H, 60, 300),           // two of a sport, the watch recorded the second
  it(7, 45, d[6], 60, 200),                                             // a day's sum of 100
  it(8, 45, d[7], 60, 200, { recording: span(d[7], 55) }),              // recorded, but nothing of it in Health Connect
  it(9, 45, d[8], 60, 200),                                             // a day's sum of 900
];
await check('nothing there from others', items, items.flatMap((x) => [`s ${x.id}`, `k ${x.id} ${x.kcal}`]));
await seed(S(45, d[1] + 5 * 60e3, 55), K(120, d[1] + 5 * 60e3, 55), S(33, d[2], 40), K(350, d[4], 40), S(29, d[5] + 5 * H, 60), K(250, d[5] + 5 * H, 60), K(100, d[6] - 6 * H, 14 * 60), K(900, d[8] - 6 * H, 14 * 60));
const now2 = ['k sport-2 400', 's sport-3', 'k sport-3 200', 's sport-5', 'k sport-5 300', 's sport-7', 'k sport-7 100', 's sport-8', 'k sport-8 200', 's sport-4', 's sport-9'];
await check('others wrote', items, now2);
await check('again, the same', items, now2);
await seed(K(380, d[2], 40), S(45, d[3], 58), K(8, d[3], 58), S(45, d[7], 55), K(150, d[7], 55), S(33, d[4], 40));
await check('calories come later; a few steps are not the workout', items, ['k sport-3 192', 's sport-5', 'k sport-5 300', 's sport-7', 'k sport-7 100', 's sport-9']);
await check('one deleted in the app', items.filter((x) => x.id !== 'sport-5'), ['k sport-3 192', 's sport-7', 'k sport-7 100', 's sport-9']);
const crash = adb('logcat', '-d', '-b', 'crash'); log('crashes', crash.includes('fabricefrei') ? crash.slice(0, 2500) : 'none');
log(bad ? `::notice::${bad} checks BAD` : '::notice::all checks OK'); log('ALL DONE'); process.exit(0);
