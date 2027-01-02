import pathlib, shutil, subprocess, json, re, hashlib, sys, argparse, zipfile
W = pathlib.Path(__file__).resolve().parent
B = W.parent
ap = argparse.ArgumentParser(); ap.add_argument('--config'); ap.add_argument('--out', default=str(W/'site')); ap.add_argument('--fake', action='store_true')
a = ap.parse_args()
out = pathlib.Path(a.out)
if out.exists(): shutil.rmtree(out)
(out/'fonts').mkdir(parents=True)

# 1. the page: the same app as the Claude version, with its own head
html = (B/'app'/'index.html').read_text(encoding='utf-8')
html, n = re.subn(r'<link[^>]*(fonts\.googleapis|fonts\.gstatic)[^>]*>\n?', '', html); assert n >= 2
html, n = re.subn(r'<meta name="claude:search"[^>]*>\n?', '', html); assert n == 1
html, n = re.subn(r'<title>[^<]*</title>', '<title>Workbench</title>', html); assert n == 1
# the standalone app's name; the Claude version keeps its own
for old, new in [('<h1 id="title">Job book</h1>', '<h1 id="title">Workbench</h1>'), ("file:'job-book-'+today(), title:'Job book: everything'", "file:'workbench-'+today(), title:'Workbench: everything'")]:
    assert html.count(old) == 1, old; html = html.replace(old, new)
head = ('<link rel="manifest" href="manifest.webmanifest">\n'
        '<meta name="theme-color" content="#e8ece9" media="(prefers-color-scheme: light)">\n'
        '<meta name="theme-color" content="#0f1412" media="(prefers-color-scheme: dark)">\n'
        '<meta name="robots" content="noindex">\n'
        '<link rel="icon" href="logo-192.png">\n'
        '<link rel="stylesheet" href="fonts.css">\n<link rel="stylesheet" href="web.css">\n</head>')
assert html.count('</head>') == 1; html = html.replace('</head>', head)
mark = '<script id="parsha"'; assert html.count(mark) == 1
html = html.replace(mark, '<script src="config.js"></script>\n<script src="app.js"></script>\n' + mark)
(out/'index.html').write_text(html, encoding='utf-8')

# 2. fonts kept with the app, so it looks the same with no signal
css = []
for pkg, weights in [('barlow', [400, 500, 600]), ('barlow-semi-condensed', [600, 700]), ('frank-ruhl-libre', [500, 700])]:
    base = W/'node_modules'/'@fontsource'/pkg
    for wt in weights:
        for block in re.findall(r'(?:/\*[^*]*\*/\s*)?@font-face\s*\{[^}]*\}', (base/f'{wt}.css').read_text()):
            m = re.search(r"url\(\./files/([\w-]+\.woff2)\)", block)
            if not m or 'vietnamese' in m.group(1): continue
            shutil.copy(base/'files'/m.group(1), out/'fonts'/m.group(1))
            css.append(re.sub(r'src:[^;]+;', f"src: url(fonts/{m.group(1)}) format('woff2');", block))
(out/'fonts.css').write_text('\n'.join(css))

# 3. the standalone code
colls = re.search(r"const COLLS = (\[[^\]]*\]);", html).group(1).replace("'", '"'); json.loads(colls)
cmd = [str(W/'node_modules'/'.bin'/'esbuild'), str(W/'src'/'main.js'), '--bundle', '--format=iife', '--minify', '--target=es2020', '--charset=utf8', '--loader:.gs=text',
       f'--define:__COLLS__={colls}', '--define:process.env.NODE_ENV="production"', f'--outfile={out/"app.js"}', '--log-level=warning']
if a.fake:
    cmd += [f'--alias:firebase/{m}={W/"test"/"fake"/(m+".js")}' for m in ('app', 'auth', 'firestore')]
subprocess.run(cmd, check=True, cwd=W)
for f in ('web.css',): shutil.copy(W/'src'/f, out/f)
for f in ('logo-192.png', 'logo-512.png', 'logo-maskable-512.png'): shutil.copy(W/'icons'/f, out/f)

# 4. the database settings
cfg = 'null'; gmail = ''
if a.config:
    text = pathlib.Path(a.config).read_text(encoding='utf-8')
    pairs = dict(re.findall(r'["\']?(\w+)["\']?\s*:\s*["\']([^"\'\n]*)["\']', text))
    keep = {k: pairs[k] for k in ('apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId') if k in pairs}
    assert {'apiKey', 'projectId', 'appId'} <= keep.keys(), 'settings block is missing something: ' + ','.join(keep)
    cfg = json.dumps(keep, indent=2)
    gmail = pairs.get('gmailClientId', '')
    assert not gmail or gmail.endswith('.apps.googleusercontent.com'), 'that is not a Google client ID'
(out/'config.js').write_text(f'window.FIREBASE_CONFIG = {cfg};\nwindow.GMAIL_CLIENT_ID = {json.dumps(gmail)};\n')

# 5. installable, and works with no signal
(out/'manifest.webmanifest').write_text(json.dumps({
    'name': 'Workbench', 'short_name': 'Workbench', 'id': './', 'start_url': './', 'scope': './', 'display': 'standalone',
    'background_color': '#e8ece9', 'theme_color': '#e8ece9',
    'icons': [{'src': 'logo-192.png', 'sizes': '192x192', 'type': 'image/png'}, {'src': 'logo-512.png', 'sizes': '512x512', 'type': 'image/png'},
              {'src': 'logo-maskable-512.png', 'sizes': '512x512', 'type': 'image/png', 'purpose': 'maskable'}]}, indent=1))
files = sorted(str(p.relative_to(out)) for p in out.rglob('*') if p.is_file())
version = hashlib.sha256(b''.join((out/f).read_bytes() for f in files)).hexdigest()[:12]
sw = (W/'src'/'sw.js').read_text().replace('__VERSION__', version).replace('__FILES__', json.dumps(['./'] + files))
(out/'sw.js').write_text(sw)
print('site', out, version, len(files)+1, 'files', sum(p.stat().st_size for p in out.rglob('*') if p.is_file())//1024, 'KB')
