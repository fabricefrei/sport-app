import base64, io, json, os, re, subprocess, sys, threading, time, traceback
import xml.etree.ElementTree as ET
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from PIL import Image

PKG = 'io.github.fabricefrei.sportapp'
log, shots, asked = [], [], []

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, f, *a): asked.append(f % a)
server = ThreadingHTTPServer(('0.0.0.0', 8000), partial(Handler, directory='/tmp/site'))
threading.Thread(target=server.serve_forever, daemon=True).start()

def say(*a): print(*a, flush=True); log.append(' '.join(map(str, a)))
def adb(*a, ok=True):
    r = subprocess.run(['adb', *a], capture_output=True, text=True, timeout=120)
    return (r.stdout + r.stderr).strip()
def sh(c): return adb('shell', c)
def shot():
    d = subprocess.run(['adb', 'exec-out', 'screencap', '-p'], capture_output=True).stdout
    im = Image.open(io.BytesIO(d)).convert('RGB'); im.thumbnail((240, 520)); shots.append(im)
def nodes():
    sh('uiautomator dump /sdcard/u.xml')
    try: return [n.attrib for n in ET.fromstring(adb('exec-out', 'cat', '/sdcard/u.xml')).iter('node')]
    except ET.ParseError: return []
def texts(): return [n.get('text') or n.get('content-desc') for n in nodes() if n.get('text') or n.get('content-desc')]
def find(pattern, wait=40, cls=None):
    end = time.time() + wait
    while time.time() < end:
        for n in nodes():
            t = n.get('text') or n.get('content-desc') or ''
            if (cls and cls in n.get('class', '')) or (not cls and re.search(pattern, t)): return n
        time.sleep(1)
def tap(n):
    x1, y1, x2, y2 = map(int, re.findall(r'\d+', n['bounds'])); sh(f'input tap {(x1+x2)//2} {(y1+y2)//2}')
def release(code):
    with open('/tmp/site/latest.json', 'w') as f:
        json.dump({'tag_name': f'v1.0.{code}', 'assets': [{'name': 'sport-app.apk', 'size': os.path.getsize(f'/tmp/site/{code}.apk'),
                   'browser_download_url': f'http://10.0.2.2:8000/{code}.apk'}]}, f)
def prefs(): return sh(f'cat /data/data/{PKG}/shared_prefs/shell.xml')
def set_prefs(refused=''):
    sh(f'am force-stop {PKG}')
    d = f'/data/data/{PKG}'
    r = f'<string name="updateRefused">{refused}</string>' if refused else ''
    open('/tmp/p.xml', 'w').write(f'<?xml version="1.0" encoding="utf-8"?><map><string name="server">http://10.0.2.2:8000</string>{r}</map>')
    adb('push', '/tmp/p.xml', '/data/local/tmp/p.xml')
    sh(f'mkdir -p {d}/shared_prefs; cp /data/local/tmp/p.xml {d}/shared_prefs/shell.xml; chown -R $(stat -c %u:%g {d}) {d}/shared_prefs; chmod 660 {d}/shared_prefs/shell.xml; restorecon -R {d}')
def start(): sh(f'am start -W -n {PKG}/.MainActivity')
def version(): return re.findall(r'versionCode=(\d+)', sh(f'dumpsys package {PKG}'))[:1]

def check(what, good): say('OK  ' if good else 'FAIL', what); return good
def confirm(code):
    b = find(r'^(Update|Install)$', 60)
    say('  Android asks:', texts()); shot()
    check(f'Android asks before {code}', b)
    if b: tap(b)
    for _ in range(60):
        if version() == [str(code)]: break
        time.sleep(1)
    check(f'installed is {code}: {version()}', version() == [str(code)])

def installer(): return re.findall(r'(?:installerPackageName|initiatingPackageName)=(\S+)', sh(f'dumpsys package {PKG}'))[:2]
try:
    old, new = sys.argv[1], sys.argv[2]
    say(adb('root')); time.sleep(5); adb('wait-for-device')
    for store in ('dev.imranr.obtainium', 'com.android.vending'):
        adb('uninstall', PKG); say('install 35 as', store, adb('install', '-i', store, '/tmp/apks/old.apk'), version(), installer())
        if installer()[:1] == [store]: break
    set_prefs(); start(); time.sleep(20)
    check('from a store: silent', not find('is here', 3)); check('from a store: GitHub not asked', 'updateAsked' not in prefs())
    adb('push', '/tmp/apks/old.apk', '/sdcard/Download/sport-app.apk'); time.sleep(4)
    row = sh("content query --uri content://media/external/file --projection _id:_data --where \"_data like '%sport-app.apk'\""); say(row)
    n = re.search(r'_id=(\d+)', row).group(1)
    say(sh(f'am start -a android.intent.action.VIEW -t application/vnd.android.package-archive --grant-read-uri-permission -d content://media/external/file/{n}'))
    b = find(r'^(Update|Install|Reinstall|Update anyway)$', 60); say('  Android asks:', texts()); shot(); tap(b)
    d = find('^(Done|Open)$', 60); say('  then:', texts()); check('same version installed over it', d)
    say('  installer now', installer(), version()); check('no longer a store', installer()[0] not in ('dev.imranr.obtainium', 'com.android.vending'))
    check('data kept', 'http://10.0.2.2:8000' in prefs())
    sh('input keyevent HOME'); start()
    b = find(f'Version {new} is here', 90); say('  window:', texts()); shot(); check('real GitHub: window', b)
    if not b: say(prefs())
    tap(find('^Update now$')); time.sleep(4); s = find('^Allow from this source$', 20); check('permission screen', s)
    if s: tap(s); time.sleep(2); sh('input keyevent BACK')
    confirm(new.split('.')[-1])
    crash = [l for l in adb('logcat', '-d', '-b', 'crash').splitlines() if PKG in l]
    check('no crash', not crash); say(*crash[:5])
except Exception:
    say(traceback.format_exc()); say(texts()); shot()
print('::notice title=result::' + '%0A'.join(l.replace('%', '%25').replace('\n', '%0A') for l in log))
if shots:
    w = Image.new('RGB', (sum(s.width for s in shots[:4]), max(s.height for s in shots[:4])))
    x = 0
    for s in shots[:4]: w.paste(s, (x, 0)); x += s.width
    out = io.BytesIO(); w.save(out, 'JPEG', quality=22)
    b64 = base64.b64encode(out.getvalue()).decode()
    for i in range(0, min(len(b64), 28000), 4000): print(f'::notice title=picture{i // 4000}::{b64[i:i + 4000]}')
sys.exit(any(l.startswith('FAIL') or 'Traceback' in l for l in log))
