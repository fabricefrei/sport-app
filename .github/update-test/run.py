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

try:
    say(adb('root')); time.sleep(5); adb('wait-for-device')
    say('install 100', adb('install', '/tmp/apks/100.apk'), version())
    # 1. signed with another key
    release(102); set_prefs(); start(); time.sleep(20)
    check('another key: nothing offered', not find('Version', 3))
    check('another key: remembered', 'v1.0.102' in prefs())
    check('another key: no APK kept', '.apk' not in sh(f'ls /data/data/{PKG}/cache'))
    n = len([a for a in asked if '102.apk' in a]); set_prefs('v1.0.102'); start(); time.sleep(8)
    check('another key: not loaded again', n == len([a for a in asked if '102.apk' in a]) == 1)
    # 2. a good one, first time (permission)
    release(101); set_prefs(); start()
    b = find('Version 1.0.101 is here', 60); say('  window:', texts()); shot()
    check('window with the version', b); t = ' '.join(texts())
    check('only the new line', 'Second line' in t and 'come by themselves' not in t)
    q = len([a for a in asked if 'latest' in a]); sh('input keyevent HOME'); time.sleep(2); start(); time.sleep(5)
    check('opened again within 3 h: GitHub not asked', q == len([a for a in asked if 'latest' in a]))
    tap(find('^Update now$')); time.sleep(4); say('  permission:', texts()); shot()
    s = find('^Allow from this source$', 20); check('permission screen', s)
    if s: tap(s); time.sleep(2); sh('input keyevent BACK')
    confirm(101)
    # 3. afterwards
    start(); time.sleep(10); say('  after:', texts())
    check('data kept', 'http://10.0.2.2:8000' in prefs()); check('no window any more', not find('Version', 3))
    check('no APK kept', '.apk' not in sh(f'ls /data/data/{PKG}/cache'))
    say('  ', re.findall(r'installerPackageName=\S+|initiatingPackageName=\S+', sh(f'dumpsys package {PKG}')))
    # 4. the next one: Cancel first, then from a quiet window again
    release(103); set_prefs(); start()
    check('next version offered', find('Version 1.0.103 is here', 60)); say('  window:', texts())
    tap(find('^Update now$')); c = find('^Cancel$', 30); check('no permission screen this time', c); tap(c); time.sleep(3)
    say('  cancelled:', texts()); check('still 101', version() == ['101'])
    sh(f'pm clear {PKG}'); sh(f'appops set {PKG} REQUEST_INSTALL_PACKAGES allow'); set_prefs(); start()
    b = find('Version 1.0.103 is here', 60); check('offered again', b); tap(find('^Update now$')); confirm(103)
    # 5. no connection
    server.shutdown(); server.server_close(); set_prefs(); start(); time.sleep(10); say('  offline:', texts())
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
