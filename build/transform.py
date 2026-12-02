"""Macht aus der Claude-Version der Pack-App (work.html) die Shopify-Version.
Aufruf: python3 transform.py <quelle.html> <ziel.html> <defaults.json>
- Regeln (DEF) kommen aus dem Code raus und werden in <defaults.json> geschrieben (landen in Shopify).
- Shopify-Abfragen laufen über App Bridge statt über Claude.
- Speicher: Shopify-Metaobjekte (sdb.js) statt Claude-Speicher.
- Bilder direkt von Shopify statt aus den Bild-Paketen.
"""
import json, re, sys, os
src, dst, dfile = sys.argv[1:4]
h = open(src, encoding='utf8').read()
here = os.path.dirname(os.path.abspath(__file__))
CLIENT_ID = '94c42ea6e577af0ae6f920286657563a'

def rep(a, b, n=1):
    global h
    c = h.count(a)
    if c != n: sys.exit('Stelle nicht gefunden (%d×): %s' % (c, a[:90]))
    h = h.replace(a, b)

# 1) App Bridge als erstes Skript
rep('<head>', '<head>\n<meta name="shopify-api-key" content="%s">\n<script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>' % CLIENT_ID)

# 2) Regeln aus dem Code holen
i = h.index('const DEF = {'); j = h.index('\n};', i) + 3
body = h[i + len('const DEF = '): j - 1]
js = re.sub(r'(\n\s*)([A-Za-z0-9_]+):', r'\1"\2":', body)
js = re.sub(r'\{\s*([A-Za-z0-9_]+):', r'{"\1":', js)
js = re.sub(r',\s*([A-Za-z0-9_]+):', r',"\1":', js)
defs = json.loads(js)
json.dump(defs, open(dfile, 'w', encoding='utf8'), ensure_ascii=False, indent=1)
h = h[:i] + 'let DEF = {};' + h[j:]

# 3) Bild-Pakete weg, Bilder kommen direkt von Shopify
lines = h.split('\n')
lines = [('const PIMG = {};' if l.startswith('const PIMG = {') else 'const PCH = {}, VCHK = {}, VIX = { VM:{}, VC:{} };' if l.startswith('const PCH = {}, VCHK = {}, VIX = {') else l) for l in lines]
h = '\n'.join(lines)

# 4) Shopify über App Bridge
rep("const r = await mcp.callTool('Shopify', tool, { query, variables }); return parseRes(r);", 'return await adminCall(query, variables);')

# 5) Fehlertexte ohne Claude
rep("return 'Die Shopify-Verbindung ist abgelaufen. Bitte in claude.ai unter Einstellungen → Konnektoren Shopify neu verbinden.';", "return 'Die Anmeldung ist abgelaufen. Bitte die App neu öffnen.';")
rep("return 'Auf diesem Konto ist Shopify nicht verbunden. Bitte in claude.ai unter Einstellungen → Konnektoren Shopify hinzufügen.';", "return 'Kein Zugriff auf Shopify. Bitte die App im Shopify-Admin öffnen.';")
rep("return 'Die App darf Shopify auf diesem Handy noch nicht lesen. Tippe auf „Neu laden“ und erlaube den Zugriff.';", "return 'Die App darf Shopify noch nicht lesen. Bitte Sarah Bescheid geben.';")
rep("return 'Hier kommt die App nicht an Shopify. Öffne sie in der Claude-App oder auf claude.ai, angemeldet mit dem Konto dieses Handys.';", "return 'Hier kommt die App nicht an Shopify. Bitte im Shopify-Admin oder in der Shopify-App unter Apps öffnen.';")
rep("toast('Dieses Konto darf hier nicht speichern. Bitte als Mitwirkende freigeben.');", "toast('Speichern hat nicht geklappt. Bitte die App neu öffnen.');")

# 6) Start: Speicher und Regeln aus Shopify
sdb = open(os.path.join(here, 'sdb.js'), encoding='utf8').read()
rep("""  const C = window.claude;
  if (C && typeof C.use === 'function'){
    try { mcp = await C.use('mcp'); } catch(e){ mcp = null; }
    try { db = await C.use('db'); } catch(e){ db = null; }
  }""", """  mcp = true; db = SDB;
  try { await SDB.init(); const g = await SDB.doc('einstellungen/defaults').get(); DEF = g.exists ? g.data() : {}; SET = Object.assign({}, DEF); recat && S.orders.length && recat(); }
  catch(e){ S.err = errText(e); render(); return; }""")
rep('/* ---------- Start ---------- */', sdb + '\n/* ---------- Start ---------- */')

# 7) Kompakte Ansicht am Handy: Shopify legt oben und unten eigene Leisten um die App.
#    Weniger Abstand, Tippflächen bleiben mindestens 40 px hoch. Steht am Ende, damit es Vorrang hat.
rep('</body>', '''<style>@media (max-width:600px){
main{padding-top:6px!important;padding-bottom:84px!important}
body.hasnav main{padding-bottom:84px!important}
.top{min-height:40px!important;padding-block:2px!important}
.top button,.top .pill,.top .ico{min-height:36px!important;padding-block:4px!important}
.back{min-height:40px!important;margin-bottom:6px!important;padding-block:4px!important}
.nav{margin-bottom:4px!important}.nav .arr,.nav button{min-height:40px!important}
.head{margin-bottom:8px!important}h1{margin-bottom:6px!important}
.dhead{margin:2px 0 10px!important}
.bn{padding:2px 4px max(4px,calc(env(safe-area-inset-bottom) - 68px))!important}
.bn button{min-height:40px!important;gap:0!important;font-size:11px!important}
.bn button span{height:24px!important}
.bar{padding-top:8px!important;padding-bottom:max(6px,calc(env(safe-area-inset-bottom) - 68px))!important}
.bar .sb{min-height:50px!important}
}</style>
</body>''')

# 8) Am Handy: Kopfzeile (Name, Schriftgröße, Hilfe) wandert ins Menü „Mehr“, Begrüßung auf „Heute“ klein
rep("""  let h = '<h1 class="dhead">Mehr</h1><div class="card">' +""", """  let fsv = 'm'; try { fsv = localStorage.getItem('pc_pack_fs') || 'm'; } catch(e){}
  let h = '<h1 class="dhead">Mehr</h1><div class="card mehr-me">' + rowLink('name', '', 'Name: ' + esc(S.name || '–'), 'Tippen zum Ändern') +
    '<div class="fsrow"><span>Schriftgröße</span><span class="fs fsm" role="group" aria-label="Schriftgröße">' + ['s','m','l'].map(k => '<button data-fs="' + k + '" class="' + (k === fsv ? 'on' : '') + '" aria-label="Schrift ' + ({s:'klein',m:'mittel',l:'groß'})[k] + '">A</button>').join('') + '</span></div></div><div class="card" style="margin-top:12px">' +""")
rep('</body>', '''<style>.mehr-me{display:none}
.fsrow{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-top:1px solid var(--line);font-weight:600}
.fsm{position:static!important;opacity:1!important;margin:0!important;box-shadow:none!important}
.fsm button{height:34px!important;padding:0 14px!important}
@media (max-width:600px){
.top{display:none!important}
.mehr-me{display:block}
.hlogo{display:none!important}
.dhead{font-size:21px!important;margin:4px 0 2px!important}
.dhead + .lead{margin:0 0 10px!important;font-size:13px!important}
.bar:has(.sent){position:static!important;margin:14px 0 0!important;border-radius:22px!important;padding:12px!important;box-shadow:var(--pc-shadow)!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important}
main:has(.bar .sent){padding-bottom:16px!important}
}</style>
</body>''')

# Ersatzzahlen für Regeln aus dem Code nehmen (Werte kommen aus Shopify)
h = re.sub(r"SET\.(wpEuro|wpTeile|wpPos|stdG|kpEuro|paketEuro|paketG|stdLabels|stdMix|stdKL|kompaktTeile|dickeAb|bundMax) \|\| [0-9.]+", r"SET.\1 || 0", h)
assert 'window.claude' not in h, 'window.claude noch drin'
open(dst, 'w', encoding='utf8').write(h)
print('ok', len(h), 'Zeichen,', len(defs), 'Regeln ausgelagert')
