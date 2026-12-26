set -e
S=/tmp/site; mkdir -p $S /tmp/apks; cp -r frontend/. $S/
R=https://github.com/fabricefrei/sport-app/releases
curl -sSfL -o /tmp/apks/old.apk $R/download/v1.0.35/sport-app.apk
curl -sSfI $R/latest | tr -d '\r' | sed -n 's#^location:.*/tag/v##Ip' > /tmp/apks/new; cat /tmp/apks/new
sed -i 's#https://api.github.com/repos/fabricefrei/sport-app/releases/latest#http://10.0.2.2:8000/latest.json#' android/app/src/main/java/io/github/fabricefrei/sportapp/Updater.java
export SPORTAPP_KEYSTORE_PASSWORD=throwaway SPORTAPP_KEY_ALIAS=k
for k in one two; do keytool -genkeypair -keystore /tmp/$k.jks -alias k -keyalg RSA -keysize 2048 -validity 100 -storepass throwaway -keypass throwaway -dname CN=$k 2>/dev/null; done
build() { (cd android && SPORTAPP_KEYSTORE=/tmp/$2.jks gradle -q assembleRelease -PversionCode=$1); cp android/app/build/outputs/apk/release/app-release.apk /tmp/apks/$1.apk; }
build 100 one
build 102 two
echo "- Second line, new in 101." >> android/app/src/main/assets/whats-new.txt
build 101 one
cp /tmp/apks/10[012].apk $S/
cat > $S/index.html <<'H'
<!doctype html><html lang="en" data-theme="iris"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="css/tokens.css"><link rel="stylesheet" href="css/base.css"><link rel="stylesheet" href="css/components.css"></head>
<body><h1>Test page</h1><p id="v"></p><button class="btn" id="b">Search now</button><p id="r">-</p><script type="module">
import { androidVersion, initAppUpdate, searchUpdate, showUpdate } from './js/components/app-update.js';
initAppUpdate();
const say = (id, text) => { document.getElementById(id).textContent = text; };
say('v', `Installed: ${androidVersion()}`);
document.getElementById('b').onclick = () => { say('r', 'busy'); searchUpdate().then(
  (u) => { say('r', u ? `found ${u.version}` : 'up to date'); if (u) showUpdate(u); }, (e) => say('r', e.message)); };
</script></body></html>
H
