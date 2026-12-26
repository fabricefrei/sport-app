set -e
S=/tmp/site; mkdir -p $S /tmp/apks; cp -r frontend/. $S/
R=https://github.com/fabricefrei/sport-app/releases
curl -sSfL -o /tmp/apks/old.apk $R/download/v1.0.35/sport-app.apk
curl -sSfI $R/latest | tr -d '\r' | sed -n 's#^location:.*/tag/v##Ip' > /tmp/apks/new; cat /tmp/apks/new
cat > $S/index.html <<'H'
<!doctype html><html lang="en" data-theme="iris"><head><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="css/tokens.css"><link rel="stylesheet" href="css/base.css"><link rel="stylesheet" href="css/components.css"></head>
<body><h1>Test page</h1><script type="module">
import { initAppUpdate } from './js/components/app-update.js';
initAppUpdate();</script></body></html>
H
