#!/usr/bin/env python3
"""Run after build-apk.sh. Fills release/, which displays read from GitHub's main branch.
Only bump ui/VERSION for a change to the page: displays then update by themselves.
Bump versionCode in AndroidManifest.xml too for a change to the Android part: that needs a tap on each display."""
import hashlib, json, pathlib, re, shutil
R = pathlib.Path(__file__).parent; O = R / 'release'; O.mkdir(exist_ok=True)
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
old = json.loads((O / 'latest.json').read_text()) if (O / 'latest.json').exists() else None
page = int((R / 'ui/VERSION').read_text()); app = int(re.search(r'versionCode="(\d+)"', (R / 'android/AndroidManifest.xml').read_text())[1])
html, apk = R / 'build/app.html', R / 'build/weather.apk'
if old and old['page']['version'] == page and old['page']['sha256'] != sha(html): raise SystemExit('The page changed: raise ui/VERSION first.')
shutil.copy(html, O / f'app-{page}.html')
for f in O.glob('app-*.html'):
    if f.name != f'app-{page}.html': f.unlink()
if not old or old['app']['version'] != app: shutil.copy(apk, O / 'weather.apk')
latest = {'page': {'version': page, 'file': f'app-{page}.html', 'sha256': sha(html), 'needsApp': 3},
          'app': {'version': app, 'file': 'weather.apk', 'sha256': sha(O / 'weather.apk')}}
(O / 'latest.json').write_text(json.dumps(latest, indent=2) + '\n'); print(json.dumps(latest))
