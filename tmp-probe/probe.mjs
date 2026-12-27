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

log('API', api, sh('getprop ro.product.cpu.abi').trim(), 'health apps:', sh('pm list packages | grep -iE "health"').trim() || 'none', sh('pm list features | grep -i health').trim());
sh('settings put global hide_error_dialogs 1');
log('install', adb('install', '-r', '/tmp/app.apk').trim()); adb('reverse', 'tcp:8000', 'tcp:8000');
log('start', sh(`am start -W -n ${PKG}/.MainActivity`).match(/Status.*/)?.[0]); await wait(6000);
if (await connect()) {
  log('status on setup page', await js('return [SportShell.healthStatus?.(), SportShell.healthAvailable(), navigator.userAgent].join(" | ")'));
  await js("setTimeout(()=>SportShell.saveServer('http://localhost:8000'),50)"); await wait(8000); await connect();
  log('login', await js("const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'alex',password:'testtest1'})}); return r.status"));
  await js("setTimeout(()=>location.reload(),50)"); await wait(8000); await connect();
  await js("location.hash='#/settings/connections'"); await wait(4000);
  log('support', await js("return (await import('/js/components/health-sync.js')).healthSupport()"));
  const openSheet = async () => { log('sheet', await js("const b=[...document.querySelectorAll('#view button, #view a')].find((x)=>/health connect/i.test(x.closest('li,.card__row,article,div').textContent)&&/connect|manage/i.test(x.textContent)); b?.click(); await new Promise((r)=>setTimeout(r,2500)); return JSON.stringify([...document.querySelectorAll('.sheet button, .sheet [data-region=health-missing]')].filter((x)=>x.offsetParent).map((x)=>x.textContent.trim()))")); };
  await openSheet(); shot(`sheet-${api}`);
  const status = await js("return SportShell.healthStatus ? SportShell.healthStatus() : SportShell.healthAvailable() ? 'ready' : 'none'");
  if (status === 'missing') {
    await js("document.querySelector('[data-action=health-install]').click()"); await wait(6000); log('after Get Health Connect', top()); shot(`store-${api}`);
    sh('input keyevent 4'); await wait(1500); sh(`am start -n ${PKG}/.MainActivity`); await wait(1500);
  }
  if (status === 'ready') {
    log('seed', adb('install', '-r', '/tmp/seed.apk').trim());
    sh(`am start -n ${SEED}/io.github.fabricefrei.sportapp.SeedActivity`); await wait(5000); await tapText(/^Get started$/i); await tapText(/^Allow all/i); await tapText(/^Allow$/i); await wait(4000);
    log('seeded', sh('logcat -d -s SEED').slice(-900)); sh(`am start -n ${PKG}/.MainActivity`); await wait(2000);
    log('granted before', await ask('healthGranted'), await ask('healthExportGranted'));
    // The button of the sheet: permission screen, then the first sync
    await js("document.querySelector('[data-action=health-connect]').click()"); await wait(5000);
    log('permission screen', top(), JSON.stringify(texts()).slice(0, 700)); shot(`ask-${api}`);
    await tapText(/^Get started$/i); log('then', JSON.stringify(texts()).slice(0,600)); await tapText(/^Allow all/i); shot(`ask2-${api}`); if (!await tapText(/^Allow$/i)) log('no Allow button', texts().join('|').slice(0, 400)); await wait(9000);
    log('after', top()); shot(`after-${api}`);
    log('granted', await ask('healthGranted'));
    log('list', await ask('healthList'));
    log('details', (await js(`const {askPhone}=await import('/js/components/health-sync.js'); const out=[]; for (const s of await askPhone('healthList')) { const d=await askPhone('healthDetails', s.id); for (const k of ['hr','speed','power']) d[k]=[d[k]?.length, d[k]?.[0], d[k]?.at(-1)]; out.push(d);} return JSON.stringify(out)`)));
    log('imported', await js("const r=await (await fetch('/api/activities/weeks')).json().catch(()=>null); const t=JSON.stringify(r); return ['Seeded run','Boulders','Something','Strength training'].map((x)=>x+':'+t.includes(x)).join(' ')"));
    // The other way
    await js("await fetch('/api/body-weight',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({weight:75, kg:75, value:75})})");
    await js("(await import('/js/components/health-sync.js')).askPhone('healthExportAsk').then((x)=>{window.exportAsked=x},(e)=>{window.exportAsked=String(e)}); return 1"); await wait(4000);
    log('export screen', JSON.stringify(texts()).slice(0, 500)); await tapText(/^Allow all/i); await tapText(/^Allow$/i); await wait(3000);
    log('export granted', await js('return String(window.exportAsked)'));
    const now = Date.now(); const iso = (h, m = 0) => new Date(now - h * 3600e3 + m * 60e3).toISOString().replace('Z', '+00:00');
    const since = iso(27 * 24); const seedDay = Math.floor((now - 3 * 86400e3) / 3600e3) * 3600e3; const at = (ms) => new Date(ms).toISOString().replace('Z', '+00:00');
    const items = [
      { id: 'sport-1', type: 45, title: 'Pull day', start: iso(200), end: iso(200, 50), kcal: 210, byHand: false },
      { id: 'sport-2', type: 29, title: 'Climbing', start: iso(220), end: iso(220, 90), kcal: 400, byHand: true },
      { id: 'sport-3', type: 33, title: 'The seeded run again', start: at(seedDay), end: at(seedDay + 2400e3), kcal: 300, byHand: false },
      { id: 'sport-4', type: 58, title: 'Other', start: iso(240), end: iso(240, 60), kcal: 100, byHand: true },
    ];
    const write = (list) => ask('healthExport', JSON.stringify({ since, items: list }));
    log('write 1 (3 shared, sport-3 left out)', await write(items));
    log('write 2 (same)', await write(items));
    const counted = (label) => log(label, sh(`content query --uri x 2>/dev/null; true`).trim());
    log('own records hidden from the list', await ask('healthList'));
    // Read back as another app: the seed build lists them
    log('write 3 (one changed, one gone)', await write([{ ...items[0], kcal: 230 }, items[1]]));
    for (const p of ['READ_EXERCISE', 'READ_ACTIVE_CALORIES_BURNED']) sh(`pm grant ${SEED} android.permission.health.${p}`);
    sh('logcat -c'); sh(`am start -S -n ${SEED}/io.github.fabricefrei.sportapp.LookActivity`); await wait(6000); log('seen by another app', sh('logcat -d -s SEED').slice(-2500));
    sh(`am start -n ${PKG}/.MainActivity`); await wait(1500);
    // The user's way: finish a gym session, answer Always on its page; the next one goes out by itself
    const look = async (label) => { sh('logcat -c'); sh(`am start -S -n ${SEED}/io.github.fabricefrei.sportapp.LookActivity`); await wait(5000); log(label, sh('logcat -d -s SEED').slice(-1800)); sh(`am start -n ${PKG}/.MainActivity`); await wait(1500); };
    const session = async (label) => {
      const sid = await js("const {api}=await import('/js/api.js'); const e=(await (await fetch('/api/exercises?limit=600')).json()); const one=(e.items??e.exercises??e).find((x)=>/bench press/i.test(x.name)); const r=await api.trainNow({exercises:[{id:one.id}]}); return r.id");
      log(label, sid, await js(`const {api}=await import('/js/api.js'); const r=await api.finishSession('${sid}',{durationSeconds:3000}); location.hash='#/done/${sid}'; return JSON.stringify(r)?.slice(0,200)`)); await wait(9000);
      log('page says', await js("return document.querySelector('#view .share')?.textContent.replace(/\\s+/g,' ')"));
    };
    await session('session 1'); shot(`done1-${api}`);
    await js("document.querySelector('#view .share [data-answer=always]').click()"); await wait(9000);
    log('after Always', await js("return document.querySelector('#view .share')?.textContent.replace(/\\s+/g,' ')")); shot(`done2-${api}`); await look('another app sees');
    await session('session 2'); await look('another app sees');
    sh('logcat -c'); await js('SportShell.healthSettings()'); await wait(4000); log('settings page', sh('logcat -d | grep -E "Permission Denial|SecurityException|START u0" | tail -5'), top(), JSON.stringify(texts()).slice(0, 300)); shot(`settings-${api}`);
  }
  log('privacy page', sh('cmd package query-activities --brief -a androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE').trim());
}
const crash = adb('logcat', '-d', '-b', 'crash'); log('crashes', crash.includes('fabricefrei') ? crash.slice(0, 2500) : 'none');
log('ALL DONE'); process.exit(0);
