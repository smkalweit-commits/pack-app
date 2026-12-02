/* Shopify-Speicher für die Pack-App: gleiche Schnittstelle wie vorher (doc/collection, get/set/update/onSnapshot),
   gespeichert als Metaobjekte vom Typ pack_app_doc. Große Sammlungen (Bestellungen eines Tages) liegen als einzelne Einträge,
   damit zwei Handys sich beim Speichern nicht gegenseitig überschreiben. Änderungen anderer Handys kommen per Abfrage alle paar Sekunden. */
const SDB = (() => {
  const TYPE = 'pack_app_doc', POLL = 4000, WINDOW_DAYS = 45;
  const SPLIT = { tage: ['orders', 'picks', 'batches'], bestand: ['*'] };
  const SKIP = /^ocache\//;
  const ents = new Map();
  const loaded = new Set();
  const docSubs = new Map();
  const colSubs = [];
  let since = '', polling = 0;
  const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
  const clone = v => v == null ? v : JSON.parse(JSON.stringify(v));
  function deep(a, b){ const o = isObj(a) ? Object.assign({}, a) : {}; for (const k in b){ const v = b[k]; o[k] = isObj(v) ? deep(o[k], v) : v; } return o; }
  function h32(s){ let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
  const handleOf = key => (key.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 180) || 'x') + '-' + h32(key);
  const docOf = key => key.split('#')[0];

  async function api(query, variables){
    for (let t = 0; ; t++){
      let j;
      try { const r = await fetch('shopify:admin/api/2026-10/graphql.json', { method:'POST', body: JSON.stringify({ query, variables }) }); j = await r.json(); }
      catch(e){ if (t < 3){ await new Promise(r => setTimeout(r, 800 + 1200 * t)); continue; } throw { code:'timeout', message:String(e && e.message || e) }; }
      const err = (j && j.errors) || null;
      if (err){ const msg = Array.isArray(err) ? err.map(x => x && x.message || '').join(' · ') : String(err.message || err);
        if (/throttl/i.test(msg) && t < 6){ await new Promise(r => setTimeout(r, 1000 + 1000 * t)); continue; }
        throw { code:'gql', message: msg.slice(0, 300) || 'Fehler' }; }
      return j.data;
    }
  }

  const Q = 'query($q:String,$a:String){ metaobjects(type:"' + TYPE + '", first:250, after:$a, sortKey:"updated_at", query:$q){ pageInfo{ hasNextPage endCursor } nodes{ updatedAt key:field(key:"key"){ value } doc:field(key:"doc"){ value } data:field(key:"data"){ value } } } }';
  async function pull(q){
    const touched = new Set(); let a = null, n = 0;
    do {
      const d = await api(Q, { q, a }), c = d.metaobjects;
      for (const m of c.nodes){
        const key = m.key && m.key.value; if (!key) continue;
        let data = null; try { data = m.data && m.data.value != null ? JSON.parse(m.data.value) : null; } catch(e){}
        const old = ents.get(key);
        if (!old || old.upd <= m.updatedAt){ ents.set(key, { key, doc: (m.doc && m.doc.value) || docOf(key), data, upd: m.updatedAt }); touched.add(docOf(key)); }
        if (m.updatedAt > since) since = m.updatedAt;
      }
      a = c.pageInfo.hasNextPage ? c.pageInfo.endCursor : null; n++;
    } while (a && n < 80);
    return touched;
  }
  const qDoc = p => 'fields.doc:"' + p.replace(/"/g, '') + '"';

  function assemble(path){
    const base = ents.get(path); let out = base && isObj(base.data) ? clone(base.data) : null, any = !!(base && base.data != null);
    for (const e of ents.values()){
      if (e.doc !== path || e.key === path || e.data == null) continue;
      const rest = e.key.slice(path.length + 1), i = rest.indexOf('/'), f = rest.slice(0, i), sub = rest.slice(i + 1);
      out = out || {}; any = true;
      if (f){ out[f] = isObj(out[f]) ? out[f] : {}; out[f][sub] = clone(e.data); } else out[sub] = clone(e.data);
    }
    if (any && path.startsWith('tage/')){ out = out || {}; const id = path.slice(5); if (out.d == null && /^\d{4}-\d{2}-\d{2}$/.test(id)) out.d = id; }
    return any ? out || {} : null;
  }
  const snap = path => { const d = assemble(path); return { exists: d != null, id: path.split('/').pop(), data: () => clone(d) }; };

  function notify(docs){
    for (const p of docs){ const s = docSubs.get(p); if (s) s.forEach(cb => { try { cb(snap(p)); } catch(e){} }); }
    for (const c of colSubs) if ([...docs].some(p => p.startsWith(c.col + '/'))) fireCol(c);
  }
  function colDocs(col){ const ids = new Set(); for (const e of ents.values()) if (e.doc.startsWith(col + '/')) ids.add(e.doc); return [...ids]; }
  function fireCol(c){
    let list = colDocs(c.col).map(p => ({ p, d: assemble(p) })).filter(x => x.d);
    if (c.by) list.sort((x, y) => { const a = String(x.d[c.by] || ''), b = String(y.d[c.by] || ''); return c.desc ? (a < b ? 1 : a > b ? -1 : 0) : (a < b ? -1 : a > b ? 1 : 0); });
    if (c.limit) list = list.slice(0, c.limit);
    try { c.cb({ docs: list.map(x => ({ id: x.p.split('/').pop(), exists: true, data: () => clone(x.d) })) }); } catch(e){}
  }

  async function ensure(path){ if (SKIP.test(path) || loaded.has(path)) return; loaded.add(path); try { await pull(qDoc(path)); } catch(e){ loaded.delete(path); throw e; } }

  /* Schreiben: in Einträge aufteilen, sofort lokal übernehmen, dann nacheinander zu Shopify */
  let wq = Promise.resolve();
  function parts(path, patch, replace){
    const sp = SPLIT[path.split('/')[0]] || [], all = sp.includes('*'), out = [], base = {};
    for (const k in patch){
      const v = patch[k];
      if (all) out.push([path + '#/' + k, v]);
      else if (sp.includes(k) && isObj(v)) for (const s in v) out.push([path + '#' + k + '/' + s, v[s]]);
      else base[k] = v;
    }
    if (Object.keys(base).length || replace || (!all && !out.length)) out.unshift([path, base, replace]);
    return out;
  }
  const M = 'mutation($h:MetaobjectHandleInput!,$f:[MetaobjectFieldInput!]!){ metaobjectUpsert(handle:$h, metaobject:{ fields:$f }){ metaobject{ updatedAt } userErrors{ field message code } } }';
  function write(path, patch, replace){
    if (SKIP.test(path)) return Promise.resolve();
    const now = new Date().toISOString(), jobs = [];
    for (const [key, v, rep] of parts(path, patch, replace)){
      const old = ents.get(key), data = v === null ? null : (isObj(v) && !rep ? deep(old && old.data, v) : clone(v));
      ents.set(key, { key, doc: path, data, upd: now });
      jobs.push([key, data]);
    }
    notify(new Set([path]));
    const run = wq.then(async () => {
      for (const [key, data] of jobs){
        const d = await api(M, { h: { type: TYPE, handle: handleOf(key) }, f: [{ key:'key', value:key }, { key:'doc', value:path }, { key:'data', value: JSON.stringify(data == null ? null : data) }] });
        const r = d.metaobjectUpsert; if (r.userErrors && r.userErrors.length) throw { code:'gql', message: r.userErrors.map(x => x.message).join(' · ') };
        const e = ents.get(key); if (e && r.metaobject && r.metaobject.updatedAt) e.upd = r.metaobject.updatedAt;
      }
    });
    wq = run.catch(() => {});
    return run;
  }

  async function tick(){
    if (polling) return; polling = 1;
    try { if (since){ const t = new Date(Date.parse(since) - 3000).toISOString(); const touched = await pull("updated_at:>'" + t + "'"); if (touched.size) notify(touched); } }
    catch(e){} finally { polling = 0; }
  }

  async function init(){
    const from = new Date(Date.now() - WINDOW_DAYS * 864e5).toISOString();
    await Promise.all([pull("updated_at:>'" + from + "'"), ...['einstellungen/main', 'einstellungen/defaults', 'lager/material', 'bestand/geprueft'].map(p => ensure(p).catch(() => {}))]);
    colDocs('tage').forEach(p => loaded.add(p));
    if (!since) since = new Date().toISOString();
    setInterval(() => { if (!document.hidden) tick(); }, POLL);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  }

  return {
    init, api,
    doc(path){
      return {
        get: async () => { await ensure(path); return snap(path); },
        set: v => write(path, v || {}, true),
        update: p => write(path, p || {}, false),
        onSnapshot(cb){ let s = docSubs.get(path); if (!s) docSubs.set(path, s = new Set()); s.add(cb);
          ensure(path).then(() => cb(snap(path)), () => cb(snap(path))); return () => s.delete(cb); }
      };
    },
    collection(col){
      const mk = c => ({ orderBy: (by, dir) => mk(Object.assign({}, c, { by, desc: dir === 'desc' })), limit: n => mk(Object.assign({}, c, { limit: n })),
        onSnapshot(cb){ const x = Object.assign({ col, cb }, c); colSubs.push(x); fireCol(x); return () => { const i = colSubs.indexOf(x); if (i >= 0) colSubs.splice(i, 1); }; } });
      return mk({});
    }
  };
})();
async function adminCall(query, variables){ return SDB.api(query, variables); }
/* Links in den Shopify-Admin aus der eingebetteten App heraus im Admin öffnen */
/* 2.12.: In der Shopify-App am Handy die neue Schreibweise shopify:admin/… nehmen, damit z. B. easyDHL in der App selbst aufgeht statt im Browserfenster */
function shopMobile(){ try { return !!(window.shopify && shopify.environment && shopify.environment.mobile); } catch(e){ return false; } }
function adminHref(u){ const m = /^https:\/\/admin\.shopify\.com\/store\/[^/]+\/(.*)$/.exec(String(u || '')); return m ? (shopMobile() ? 'shopify:admin/' : 'shopify://admin/') + m[1] : ''; }
document.addEventListener('click', e => { const a = e.target.closest && e.target.closest('a[href]'); if (!a) return; const s = adminHref(a.getAttribute('href')); if (!s) return; e.preventDefault(); e.stopPropagation(); window.open(s, '_top'); }, true);
{ const wo = window.open.bind(window); window.open = (u, t, f) => { const s = adminHref(u); return s ? wo(s, '_top') : wo(u, t, f); }; }
