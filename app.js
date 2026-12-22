// Weekly checklist: repeating items per weekday + one-off items per date, with sub-items.
// Local-first (localStorage); syncs to Supabase when configured and signed in.

const CFG = window.CHECKLIST_CONFIG || {};
const KEY = 'checklist-v2';
const app = document.getElementById('app');

// ---------- dates (all local, as 'YYYY-MM-DD') ----------
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return ymd(d); };
const weekday = s => parseDate(s).getDay();
const fmt = (s, o) => parseDate(s).toLocaleDateString(undefined, o);
const minDate = (a, b) => (a < b ? a : b);
const now = () => new Date().toISOString();
const ts = s => (s ? Date.parse(String(s).replace(/(\.\d{3})\d+/, '$1')) : 0);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- store ----------
const ITEM_FIELDS = ['id', 'kind', 'weekday', 'start_on', 'end_on', 'date', 'done_on', 'parent_id', 'text', 'position', 'deleted', 'updated_at'];
const CHECK_FIELDS = ['item_id', 'date', 'done', 'updated_at'];
const pick = (o, fields) => Object.fromEntries(fields.map(k => [k, o[k] ?? null]));
const checkKey = c => c.item_id + '|' + c.date;

const blank = () => ({ items: {}, checks: {}, dirty: { items: {}, checks: {} }, cursor: {}, settings: { carry: true } });
let S = load();
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.items) return { ...blank(), ...s };
  } catch {}
  return blank();
}
let syncTimer;
function persist() {
  localStorage.setItem(KEY, JSON.stringify(S));
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, 800);
}
function putItem(it) {
  it = { ...it, updated_at: now() };
  S.items[it.id] = it;
  S.dirty.items[it.id] = 1;
  buildIndex();
  persist();
  return it;
}
function setCheck(item_id, date, done) {
  const c = { item_id, date, done, updated_at: now() };
  S.checks[checkKey(c)] = c;
  S.dirty.checks[checkKey(c)] = 1;
  persist();
}

// ---------- item logic ----------
let childIdx = {};
function buildIndex() {
  childIdx = {};
  for (const it of Object.values(S.items)) if (it.parent_id) (childIdx[it.parent_id] ||= []).push(it);
}
const byPos = (a, b) => a.position - b.position;
const allKids = it => childIdx[it.id] || [];
const kids = (it, X) => allKids(it).filter(c => visibleOn(c, X, it)).sort(byPos);
const topItems = X => Object.values(S.items).filter(i => !i.parent_id && visibleOn(i, X)).sort(byPos);

function visibleOn(it, X, parent) {
  if (it.deleted) return false;
  if (it.kind === 'repeat')
    return it.weekday === weekday(X) && (!it.start_on || it.start_on <= X) && (!it.end_on || X < it.end_on);
  if (parent) return it.date === X || (parent.kind === 'oneoff' && it.date === parent.date);
  if (it.date === X) return true;
  // unfinished one-offs from earlier days carry over to today
  if (S.settings.carry && X === today() && it.date < X) { const d = lastDoneOn(it); return !d || d === X; }
  return false;
}
function lastDoneOn(it) {
  const k = allKids(it).filter(c => !c.deleted && c.kind === 'oneoff');
  if (!k.length) return it.done_on;
  if (k.some(c => !c.done_on)) return null;
  return k.map(c => c.done_on).sort().pop();
}
function isDone(it, X) {
  const k = kids(it, X);
  if (k.length) return k.every(c => isDone(c, X));
  return it.kind === 'repeat' ? !!S.checks[it.id + '|' + X]?.done : !!it.done_on;
}
function setDone(it, X, v) {
  const k = kids(it, X);
  if (k.length) { k.forEach(c => setDone(c, X, v)); return; }
  if (it.kind === 'repeat') setCheck(it.id, X, v);
  else if (!!it.done_on !== v) putItem({ ...it, done_on: v ? X : null });
}
function nextPos() { return Math.max(0, ...Object.values(S.items).map(i => i.position)) + 1; }
function addItem(text, kind, X, parent) {
  const it = { id: crypto.randomUUID(), kind, parent_id: parent?.id || null, text, position: nextPos(),
    weekday: null, start_on: null, end_on: null, date: null, done_on: null, deleted: false };
  if (kind === 'repeat') { it.weekday = weekday(X); it.start_on = minDate(X, today()); }
  else it.date = parent && parent.kind === 'oneoff' ? parent.date : X;
  putItem(it);
}
function removeItem(it, X) {
  const end = minDate(X, today());
  for (const x of [it, ...allKids(it)]) {
    if (x.kind === 'repeat') { if (!x.end_on || x.end_on > end) putItem({ ...x, end_on: end }); } // keeps history
    else if (!x.deleted) putItem({ ...x, deleted: true });
  }
}
function move(it, X, dir) {
  const sib = it.parent_id ? kids(S.items[it.parent_id], X) : topItems(X);
  const i = sib.findIndex(s => s.id === it.id), j = i + dir;
  if (j < 0 || j >= sib.length) return;
  const a = sib[i], b = sib[j];
  let pa = a.position, pb = b.position;
  if (pa === pb) pb += dir * 0.001;
  putItem({ ...a, position: pb });
  putItem({ ...b, position: pa });
}

// ---------- view state ----------
let editing = false;
let addKind = 'repeat';
const viewDate = () => (location.hash.match(/^#d\/(\d{4}-\d{2}-\d{2})$/) || [])[1] || today();
const kindLabel = (kind, X) => kind === 'repeat'
  ? `Every ${fmt(X, { weekday: 'short' })}`
  : X === today() ? 'Just today' : `Just ${fmt(X, { weekday: 'short', day: 'numeric' })}`;

const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';

function render() {
  buildIndex();
  if (location.hash === '#settings') renderSettings();
  else renderDay(viewDate());
}
let pendingRender = false;
function safeRender() { // don't yank the keyboard away mid-typing when a sync lands
  const a = document.activeElement;
  if (a && a.tagName === 'INPUT' && app.contains(a)) { pendingRender = true; return; }
  render();
}
app.addEventListener('focusout', () => {
  if (!pendingRender) return;
  setTimeout(() => {
    const a = document.activeElement;
    if (!(a && a.tagName === 'INPUT' && app.contains(a))) { pendingRender = false; render(); }
  }, 350);
});

function renderDay(X) {
  const T = today();
  const top = topItems(X);
  let n = 0, d = 0;
  for (const it of top) {
    const k = kids(it, X), leaves = k.length ? k : [it];
    n += leaves.length; d += leaves.filter(l => isDone(l, X)).length;
  }
  const monday = addDays(X, -((weekday(X) + 6) % 7));
  const week = [...Array(7)].map((_, i) => addDays(monday, i));
  const dayName = fmt(X, { weekday: 'long' });

  app.innerHTML = `
    <header class="bar">
      ${X !== T && !editing ? `<button data-go="${T}">Today</button>` : '<span></span>'}
      <span class="bar-right">
        <button data-act="edit">${editing ? '<b>Done</b>' : 'Edit'}</button>
        ${editing ? '' : `<button data-act="settings" aria-label="Settings">${GEAR}</button>`}
      </span>
    </header>
    <nav class="week">
      <button class="arrow" data-go="${addDays(X, -7)}" aria-label="Previous week">‹</button>
      ${week.map(s => `<button class="wd ${s === X ? 'sel' : ''} ${s === T ? 'today' : ''}" data-go="${s}">
        <small>${fmt(s, { weekday: 'narrow' })}</small><span>${parseDate(s).getDate()}</span></button>`).join('')}
      <button class="arrow" data-go="${addDays(X, 7)}" aria-label="Next week">›</button>
    </nav>
    <h1>${dayName}</h1>
    <p class="muted" style="margin:0">${fmt(X, { day: 'numeric', month: 'long', year: X.slice(0, 4) === T.slice(0, 4) ? undefined : 'numeric' })}${X === T ? ' · Today' : ''}</p>
    <div class="progress"><div style="width:${n ? d / n * 100 : 0}%"></div></div>
    <p class="muted">${n ? (d === n ? 'All done 🎉' : `${d} of ${n} done`) : 'Nothing here yet'}</p>
    <ul class="group">
      ${top.map(it => itemRows(it, X)).join('')}
      <li class="row"><span class="plus">+</span>
        <input id="newItem" placeholder="Add item" enterkeyhint="enter" autocomplete="off">
        <button class="pill" data-pill="main" data-kind="${addKind}">${kindLabel(addKind, X)}</button></li>
    </ul>
    ${editing ? `<p class="note">Changes to repeating items apply to every ${dayName}. Items marked “Just …” only exist on their own day.</p>` : ''}`;
}

function itemRows(it, X, parent) {
  const k = parent ? [] : kids(it, X);
  const done = isDone(it, X);
  const kd = k.filter(c => isDone(c, X)).length;
  const cls = `row ${parent ? 'child' : ''} ${done ? 'done' : kd ? 'partial' : ''}`;
  let tag = '';
  if (it.kind === 'oneoff' && !(parent && parent.kind === 'oneoff'))
    tag = it.date === X ? 'Just this day' : `From ${fmt(it.date, { weekday: 'short', day: 'numeric', month: 'short' })}`;
  const tagHTML = tag ? `<span class="tag">${tag}</span>` : '';

  let html = editing
    ? `<li class="${cls}">
        <button class="del" data-del="${it.id}" aria-label="Delete">−</button>
        <input data-text="${it.id}" value="${esc(it.text)}" autocomplete="off" enterkeyhint="done">${tagHTML}
        <button class="mv" data-move="-1" data-id="${it.id}" aria-label="Move up">↑</button>
        <button class="mv" data-move="1" data-id="${it.id}" aria-label="Move down">↓</button></li>`
    : `<li class="${cls} tap" data-toggle="${it.id}">
        <span class="check"></span><span class="grow text">${esc(it.text)}${tagHTML}</span>
        ${k.length ? `<span class="meta">${kd}/${k.length}</span>` : ''}</li>`;
  html += k.map(c => itemRows(c, X, it)).join('');
  if (editing && !parent) {
    const kind = it.kind === 'repeat' ? 'repeat' : 'oneoff';
    html += `<li class="row child"><span class="plus">+</span>
      <input data-addsub="${it.id}" placeholder="Add sub-item" enterkeyhint="enter" autocomplete="off">
      ${it.kind === 'repeat' ? `<button class="pill" data-pill="sub" data-kind="${kind}">${kindLabel(kind, X)}</button>` : ''}</li>`;
  }
  return html;
}

function renderSettings() {
  const configured = !!sb;
  let sync;
  if (!configured) {
    sync = `<li class="row plain"><span class="grow meta">Sync isn’t set up, so checklists are saved on this device only. Add your Supabase details to <b>config.js</b> to turn it on.</span></li>`;
  } else if (session) {
    sync = `
      <li class="row plain"><span class="grow">Signed in as <b>${esc(session.user.email || '')}</b><br>
        <span class="meta">${syncError ? `⚠️ ${esc(syncError)}` : syncing ? 'Syncing…' : lastSync ? `Last synced ${lastSync.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Not synced yet'}</span></span></li>
      <li class="row plain nav" data-act="syncnow"><span class="grow action">Sync now</span></li>
      <li class="row plain nav" data-act="signout"><span class="grow danger">Sign out</span></li>`;
  } else {
    sync = `
      <li class="row plain"><input id="email" type="email" placeholder="Email" autocomplete="username" enterkeyhint="next" value="${esc(authEmail)}"></li>
      <li class="row plain"><input id="password" type="password" placeholder="Password" autocomplete="current-password" enterkeyhint="go"></li>
      <li class="row plain nav" data-act="signin"><span class="grow action">Sign in</span></li>`;
  }
  app.innerHTML = `
    <header class="bar"><button data-go="${today()}">‹ Back</button></header>
    <h1 style="margin-bottom:20px">Settings</h1>
    <p class="label">Sync</p>
    <ul class="group">${sync}</ul>
    ${authMsg ? `<p class="note">${esc(authMsg)}</p>` : ''}
    <p class="label">Options</p>
    <ul class="group"><li class="row plain"><span class="grow">Carry unfinished one-offs over to today</span>
      <input type="checkbox" class="switch" id="carry" ${S.settings.carry ? 'checked' : ''}></li></ul>
    <p class="label">Backup</p>
    <ul class="group">
      <li class="row plain nav" data-act="export"><span class="grow action">Export checklists</span></li>
      <li class="row plain nav" data-act="import"><span class="grow action">Import from backup</span></li>
    </ul>
    <input type="file" id="importFile" accept=".json,application/json" hidden>`;
}

// ---------- events ----------
app.addEventListener('click', e => {
  const t = e.target.closest('[data-go],[data-act],[data-del],[data-move],[data-pill],[data-toggle]');
  if (!t) return;
  const X = viewDate(), ds = t.dataset;
  if (ds.go) { if (editing) finishEditing(X); location.hash = ds.go === today() ? '' : 'd/' + ds.go; return; }
  if (ds.del) { removeItem(S.items[ds.del], X); render(); return; }
  if (ds.move) { move(S.items[ds.id], X, +ds.move); render(); return; }
  if (ds.pill) {
    const kind = ds.kind === 'repeat' ? 'oneoff' : 'repeat';
    t.dataset.kind = kind; t.textContent = kindLabel(kind, X);
    if (ds.pill === 'main') addKind = kind;
    return;
  }
  switch (ds.act) {
    case 'edit': editing ? finishEditing(X) : (editing = true); render(); return;
    case 'settings': location.hash = 'settings'; return;
    case 'export': exportData(); return;
    case 'import': document.getElementById('importFile').click(); return;
    case 'signin': signIn(); return;
    case 'syncnow': sync(); return;
    case 'signout': signOut(); return;
  }
  if (ds.toggle && !editing) { const it = S.items[ds.toggle]; setDone(it, X, !isDone(it, X)); render(); }
});

app.addEventListener('input', e => {
  const id = e.target.dataset.text;
  if (id) putItem({ ...S.items[id], text: e.target.value });
});

app.addEventListener('change', e => {
  if (e.target.id === 'carry') { S.settings.carry = e.target.checked; persist(); }
  if (e.target.id === 'importFile' && e.target.files[0]) importData(e.target.files[0]);
});

app.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  const el = e.target, v = el.value?.trim(), X = viewDate();
  if (el.id === 'newItem' && v) {
    addItem(v, addKind, X, null); render();
    document.getElementById('newItem').focus(); // keep the keyboard up for rapid entry
  } else if (el.dataset.addsub && v) {
    const parent = S.items[el.dataset.addsub];
    const kind = el.parentElement.querySelector('.pill')?.dataset.kind || 'oneoff';
    addItem(v, kind, X, parent); render();
    document.querySelector(`[data-addsub="${parent.id}"]`)?.focus();
  } else if (el.id === 'email') document.getElementById('password')?.focus();
  else if (el.id === 'password') signIn();
  else if (el.dataset.text) el.blur();
});

function finishEditing(X) {
  for (const it of Object.values(S.items))
    if (!it.text.trim() && visibleOn(it, X, it.parent_id ? S.items[it.parent_id] : undefined)) removeItem(it, X);
    else if (it.text !== it.text.trim()) putItem({ ...it, text: it.text.trim() });
  editing = false;
}

window.addEventListener('hashchange', () => { editing = false; render(); scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { safeRender(); sync(); } }); // picks up a new day
window.addEventListener('online', () => sync());
setInterval(() => { if (!document.hidden) sync(); }, 30000);

// ---------- backup ----------
async function exportData() {
  const name = `checklists-${today()}.json`;
  const data = { app: 'checklist', version: 2, exported: now(), items: Object.values(S.items), checks: Object.values(S.checks) };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) { // iPhone: share sheet → Save to Files
    try { await navigator.share({ files: [file] }); } catch {}
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importData(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch {}
  const ok = data && data.app === 'checklist' && Array.isArray(data.items) && Array.isArray(data.checks) &&
    data.items.every(i => i && typeof i.id === 'string' && ['repeat', 'oneoff'].includes(i.kind) && typeof i.text === 'string') &&
    data.checks.every(c => c && typeof c.item_id === 'string' && typeof c.date === 'string');
  if (!ok) { alert('That file isn’t a checklist backup.'); return; }
  if (!confirm(`Import ${data.items.length} items from this backup? Where an item exists in both, the more recently changed version is kept.`)) return;
  for (const [t, rows, key, fields] of [['items', data.items, r => r.id, ITEM_FIELDS], ['checks', data.checks, checkKey, CHECK_FIELDS]])
    for (const r of rows) {
      const k = key(r), local = S[t][k];
      if (local && ts(local.updated_at) >= ts(r.updated_at)) continue;
      S[t][k] = { ...pick(r, fields), deleted: t === 'items' ? !!r.deleted : undefined, updated_at: r.updated_at || now() };
      if (t === 'checks') delete S[t][k].deleted;
      S.dirty[t][k] = 1;
    }
  persist(); render();
}

// ---------- sync (Supabase) ----------
let sb = null, session = null, syncing = false, lastSync = null, syncError = null;
let authEmail = '', authMsg = '';

if (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase) {
  sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  sb.auth.onAuthStateChange((_event, s) => {
    session = s;
    setTimeout(() => { sync(); safeRender(); }, 0); // don't call Supabase inside this callback
  });
}

async function signIn() {
  const email = document.getElementById('email')?.value.trim();
  const password = document.getElementById('password')?.value;
  if (!email || !password) return;
  authEmail = email; authMsg = 'Signing in…'; render();
  const { error } = await sb.auth.signInWithPassword({ email, password });
  authMsg = error ? error.message : '';
  render();
}
async function signOut() {
  if (!confirm('Sign out? Your checklists stay on this device but stop syncing.')) return;
  await sb.auth.signOut();
  S.cursor = {}; persist(); // a later sign-in pulls everything again
  render();
}

async function sync() {
  if (!sb || !session || syncing || !navigator.onLine) return;
  syncing = true; syncError = null;
  try {
    const uid = session.user.id;
    // push local changes
    for (const [t, fields, conflict] of [['items', ITEM_FIELDS, 'id'], ['checks', CHECK_FIELDS, 'user_id,item_id,date']]) {
      const keys = Object.keys(S.dirty[t]).filter(k => S[t][k]);
      for (let i = 0; i < keys.length; i += 500) {
        const batch = keys.slice(i, i + 500);
        const sent = batch.map(k => S[t][k].updated_at);
        const { error } = await sb.from(t).upsert(batch.map(k => ({ ...pick(S[t][k], fields), user_id: uid })), { onConflict: conflict });
        if (error) throw error;
        batch.forEach((k, j) => { if (S[t][k].updated_at === sent[j]) delete S.dirty[t][k]; }); // unless edited meanwhile
      }
    }
    // pull changes from other devices
    let changed = false;
    for (const [t, fields, key] of [['items', ITEM_FIELDS, r => r.id], ['checks', CHECK_FIELDS, checkKey]]) {
      let from = S.cursor[t] ? new Date(ts(S.cursor[t]) - 60000).toISOString() : null; // 1 min overlap for in-flight writes
      for (;;) {
        let q = sb.from(t).select('*').order('server_updated_at', { ascending: true }).limit(1000);
        if (from) q = q.gte('server_updated_at', from);
        const { data, error } = await q;
        if (error) throw error;
        for (const r of data) {
          const k = key(r), local = S[t][k];
          const rec = { ...pick(r, fields), updated_at: new Date(ts(r.updated_at)).toISOString() };
          if (local && ts(local.updated_at) > ts(rec.updated_at)) continue; // ours is newer; it'll be pushed
          if (!local || local.updated_at !== rec.updated_at) changed = true;
          S[t][k] = rec;
          delete S.dirty[t][k];
        }
        if (data.length) { from = data[data.length - 1].server_updated_at; S.cursor[t] = from; }
        if (data.length < 1000) break;
      }
    }
    localStorage.setItem(KEY, JSON.stringify(S));
    lastSync = new Date();
    if (changed) buildIndex();
  } catch (err) {
    syncError = err.message || String(err);
  } finally {
    syncing = false;
    safeRender();
  }
}

render();
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
