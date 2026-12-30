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
import { readdirSync, copyFileSync } from 'node:fs';
const files = () => sh('ls -l "/sdcard/Download/Sport App/" 2>&1').trim();
const page = () => js("return document.querySelector('[data-region=backup]')?.innerText.replace(/\\s+/g,' ')");
const signIn = async () => { log('login', await js("const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'alex',password:'testtest1'})}); return r.status")); };
const start = async () => { log('start', sh(`am start -W -n ${PKG}/.MainActivity`).match(/Status.*/)?.[0]); await wait(6000); await connect(); };
const setUp = async () => { log('install', adb('install', '-r', '/tmp/app.apk').trim()); await start(); await js("setTimeout(()=>SportShell.saveServer('http://localhost:8000'),50)"); await wait(8000); await connect(); await signIn(); };
sh('settings put global hide_error_dialogs 1'); adb('reverse', 'tcp:8000', 'tcp:8000');
await setUp(); log('API', api, await js('return navigator.userAgent.match(/Chrome.[0-9]+/)[0]'), 'works', await js('return SportShell.backupWorks()'));
log('server', await js("const {api}=await import('/js/api.js'); await api.makeBackup(); return JSON.stringify(await api.setBackupPassword('emulator-test'))"));
log('files before', files());
await js("setTimeout(()=>location.reload(),50)"); await wait(16000); await connect(); // the look at the start brings it
log('1 files after a start', files()); log('list', await ask('backupList'));
await js("location.hash='#/settings/backup'"); await wait(6000); log('page', await page()); shot('backup-' + api);
const name = readdirSync('/tmp/files/backups').find((n) => /^sport.*zip$/.test(n));
for (let d = 1; d <= 12; d += 1) { const day = new Date(Date.now() - d * 864e5 * (d > 9 ? 9 : 1)).toISOString().slice(0, 10); copyFileSync(`/tmp/files/backups/${name}`, `/tmp/files/backups/sport-${day}-0300.zip`); await ask('backupLoad', `sport-${day}-0300`); }
log('2 with old ones', files().split('\n').length, 'lines');
await js("const {copyToPhone}=await import('/js/components/phone-backup.js'); const {api}=await import('/js/api.js'); await copyToPhone(await api.getBackup()); return 1"); log('tidied', await ask('backupList'));
log('wrong name', await ask('backupLoad', '../x'), 'not there', await ask('backupLoad', 'sport-2020-01-01-0300')); log('nothing half-made', sh('ls -la "/sdcard/Download/Sport App/" | grep -c pending').trim());
log('3 update', adb('install', '-r', '/tmp/app.apk').trim()); await start(); log('still seen', await ask('backupList'));
const kept = files(); log('4 uninstall', adb('uninstall', PKG).trim()); await wait(3000); log('same files', files() === kept, files());
await setUp(); log('5 new app sees', await ask('backupList')); await js("setTimeout(()=>location.reload(),50)"); await wait(16000); await connect(); log('loads anew', await ask('backupList')); log(files());
await js("const {copyToPhone}=await import('/js/components/phone-backup.js'); const {api}=await import('/js/api.js'); await copyToPhone(await api.getBackup()); return 1"); log('not a second time', files().split('\n').length, 'lines');
log('dropped', await ask('backupDrop', name.replace('.zip', ''))); log(files());
log('6 pull', adb('pull', `/sdcard/Download/Sport App/${name.replace('.zip', '.backup')}`, '/tmp/copy.backup').trim());
const crash = adb('logcat', '-d', '-b', 'crash'); log('crashes', crash.includes('fabricefrei') ? crash.slice(0, 2500) : 'none');
log('ALL DONE'); process.exit(0);
// second run: the restore
