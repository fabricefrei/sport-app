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
  const r = await send('Runtime.evaluate', { expression: `(async()=>{${code}})()`, awaitPromise: true, returnByValue: true, userGesture: true });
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
const signIn = async () => { log('login', await js("const r=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'alex',password:'testtest1'})}); return r.status")); };
const start = async () => { log('start', sh(`am start -W -n ${PKG}/.MainActivity`).match(/Status.*/)?.[0]); await wait(6000); await connect(); };
const setUp = async () => { log('install', adb('install', '-r', '/tmp/app.apk').trim()); await start(); await js("setTimeout(()=>SportShell.saveServer('http://localhost:8000'),50)"); await wait(8000); await connect(); await signIn(); };
sh('settings put global hide_error_dialogs 1'); adb('reverse', 'tcp:8000', 'tcp:8000');
const files = () => sh('ls -l /sdcard/Download/ 2>&1').trim();
const page = () => js("return document.querySelector('[data-region=backup]')?.innerText.replace(/\\s+/g,' ')");
const weigh = (kg) => js(`const {api}=await import('/js/api.js'); return JSON.stringify((await api.addBodyWeight({kg:${kg}})).latest)`);
const kg = () => js("const {api}=await import('/js/api.js'); return JSON.stringify((await api.getBodyWeight()).latest)");
const click = (s) => js(`document.querySelector(${JSON.stringify(s)}).click(); return 1`);
const press = async (label, re) => { for (let n = 0; n < 5; n += 1) { if (await tapText(re)) { log(label, 'tapped'); return true; } await wait(2000); } log(label, 'NOT FOUND', JSON.stringify(texts()).slice(0, 500)); shot(label); return false; };
await setUp(); log('API', api, 'weight', await weigh(80));
await js("const {api}=await import('/js/api.js'); await api.makeBackup(); return 1"); log('weight', await weigh(90));
await js("setTimeout(()=>location.reload(),50)"); await wait(16000); await connect();
log('1 list after a start', await ask('backupList')); log('nothing outside the app', files());
await js("location.hash='#/settings/backup'"); await wait(5000); await click('[data-region=backup-phone] summary'); await wait(1500); log('page', await page()); shot('page');
await click('[data-region=backup-copies] button'); await wait(4000); shot('export'); log('window', JSON.stringify(texts()).slice(0, 300)); await press('export', /^save$/i); await wait(2000);
log('2 exported', files());
log('wrong name', await ask('backupLoad', '../x')); await js("SportShell.backupSave('../../x'); return 1"); await wait(1500); log('still in the app', top());
log('3 update', adb('install', '-r', '/tmp/app.apk').trim()); await start(); log('still there', await ask('backupList'));
await js("setTimeout(()=>SportShell.saveServer('http://localhost:9999'),50)"); await wait(6000); await connect();
log('4 server gone', await js('return document.body.innerText.replace(/\\s+/g," ")')); shot('gone'); await click('#copy-save'); await wait(4000); await press('export-gone', /^save$/i); await wait(2000); log('exported there', files());
await js("setTimeout(()=>SportShell.saveServer('http://localhost:8000'),50)"); await wait(8000); await connect(); await js("location.hash='#/settings/backup'"); await wait(5000);
await click('[data-region=backup-import] summary'); await wait(1000); await click('[data-action=backup-choose]'); await wait(5000); shot('picker'); log('picker', JSON.stringify(texts()).slice(0, 500));
await press('pick', /^sport-[-0-9]+\.zip$/); await wait(5000); log('5 page', await page()); shot('import');
await click('[data-action=backup-import]'); await wait(500); await click('[data-action=backup-import]'); await wait(12000); log('after', await js('return location.hash')); shot('after');
await signIn(); log('weight, 80 is right', await kg()); await js("setTimeout(()=>location.reload(),50)"); await wait(16000); await connect(); log('list', await ask('backupList'));
await js("location.hash='#/settings/backup'"); await wait(4000); await click('[data-region=backup-server] summary'); await wait(1000); log('page', await page());
log('6 uninstall', adb('uninstall', PKG).trim()); await setUp(); log('new app sees', await ask('backupList')); log('exported files stay', files());
log('pull', readdirSync('/tmp').length, adb('pull', sh('ls /sdcard/Download/sport*.zip').split('\n')[0].trim(), '/tmp/copy.backup').trim());
const crash = adb('logcat', '-d', '-b', 'crash'); log('crashes', crash.includes('fabricefrei') ? crash.slice(0, 2500) : 'none');
log('ALL DONE'); process.exit(0);
