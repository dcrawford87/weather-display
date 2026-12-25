#!/usr/bin/env python3
"""Joins ui/ into single-file pages: build/app.html (in the APK, live data) and build/preview.html (sample data)."""
import base64, pathlib
R = pathlib.Path(__file__).parent; B = R / 'build'; B.mkdir(exist_ok=True)
rd = lambda p: (R / p).read_text('utf-8')
font = 'data:font/woff2;base64,' + base64.b64encode((R / 'ui/figtree-latin-wght-normal.woff2').read_bytes()).decode()
page = rd('ui/index.html').replace('/*CSS*/', rd('ui/style.css').replace('FONT', font)).replace('/*JS*/', rd('ui/app.js'))
meta = '<meta name="claude:search" content="Interactive preview of a weather app for a wall or desk display. Shows current conditions, an hourly strip and a seven-day forecast over an illustrated landscape, with sample data and buttons to switch the sky. Also known as a weather dashboard or forecast mockup.">'
(B / 'app.html').write_text(page.replace('<!--HEAD-->\n', '').replace('<!--PREVIEW-->\n', ''), 'utf-8')
(B / 'preview.html').write_text(page.replace('<title>Weather</title>', '<title>Weather display preview</title>').replace('<!--HEAD-->', meta).replace('<!--PREVIEW-->', rd('preview/preview.html')), 'utf-8')

# Page version and update address, read by the Android shell.
import os
version = int(rd('ui/VERSION')); url = os.environ.get('UPDATE_URL', rd('android/update-url.txt').strip())
V = R / 'android/res/values'; V.mkdir(exist_ok=True)
(V / 'generated.xml').write_text(f'<resources><integer name="page_version">{version}</integer><string name="update_url" translatable="false">{url}</string></resources>\n')
