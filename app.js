'use strict';

/*
 * Fields shown on the Log tab. Edit this list to change what you track.
 * Each key becomes a column in the sheet; new keys add new columns automatically.
 *
 * Types
 *   scale   single pick from min..max
 *   choice  single pick from options (scored: true makes it numeric by position, 0 = first option)
 *   chips   multi pick from options
 *   number  numeric input
 *   text    free text
 * Flags
 *   section  heading shown above the field
 *   episode  tag field listed against each episode and in the clinic summary
 *   symptom  counts toward "symptom severity" and episode detection (use a 0-based score)
 */
const FIELDS = [
  { key: 'mood', label: 'Mood', type: 'scale', min: 1, max: 5, hint: '1 low, 5 good', section: 'Mind' },
  { key: 'stress', label: 'Stress (how it felt)', type: 'scale', min: 1, max: 5, hint: '1 calm, 5 high' },

  { key: 'ear_fullness', label: 'Ear fullness', type: 'scale', min: 0, max: 3, hint: '0 none, 3 severe', symptom: true, section: 'Ear' },
  { key: 'hearing_muffled', label: 'Muffled hearing', type: 'scale', min: 0, max: 3, hint: '0 none, 3 severe', symptom: true },
  { key: 'ringing', label: 'Ringing', type: 'scale', min: 0, max: 3, hint: '0 none, 3 severe', symptom: true },
  { key: 'dizziness', label: 'Dizziness', type: 'choice', scored: true, symptom: true,
    options: ['None', 'Lightheaded', 'Off-balance', 'Spinning'] },
  { key: 'dizziness_duration', label: 'Dizziness duration', type: 'choice', episode: true,
    options: ['Seconds', 'Minutes', '20 min to hours', 'Most of the day'] },

  { key: 'context', label: 'Context', type: 'chips', section: 'Day', episode: true, options: [
    'Restaurant or salty meal', 'Cold or allergy congestion', 'Flight or altitude change',
    'Poor hydration', 'New or changed medication', 'Loud noise'
  ] },
  { key: 'body', label: 'Body', type: 'chips', options: [
    'Fine', 'Tired', 'Headache', 'Neck or jaw tension', 'Sore', 'Stomach upset', 'Restless'
  ] },
  { key: 'behavior', label: 'Behavior', type: 'chips', options: [
    'Social time', 'Outdoors', 'Focused work', 'Procrastinated', 'Late screen', 'Irritable', 'Withdrawn'
  ] },
  { key: 'notes', label: 'Notes', type: 'text' }
];

// A day counts as an episode day when any symptom field scores this or higher.
const EPISODE_THRESHOLD = 2;
const FETCH_LIMIT = 2000;
const HISTORY_LIMIT = 30;
const TABS = ['log', 'trends', 'calendar', 'history', 'settings'];

const $ = (s) => document.querySelector(s);
const store = {
  get(k, d) {
    try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }
    catch (e) { return d; }
  },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage unavailable */ } }
};

let values = {};
let editing = null;        // { id } while an existing entry is loaded in the form
let flushing = false;
let activeTab = 'log';
let rowsCache = store.get('rows', null);
const tabRenderers = {};   // filled in by trends.js and calendar.js

function el(tag, props, children) {
  const n = document.createElement(tag);
  Object.assign(n, props || {});
  (children || []).forEach((c) => n.appendChild(c));
  return n;
}

function nowLocal() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function uuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
}

function toNum(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).replace(',', '.'));
  return isNaN(n) ? null : n;
}

/* The sheet may hand dates back as 2026-12-13 or, from an older script version, 12/13/2026. */
function normDate(s) {
  s = String(s || '');
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0') : '';
}

/* Sheets may display a time as 21:05, 21:05:00 or 9:05:00 PM. */
function normTime(s) {
  const m = String(s || '').match(/(\d{1,2}):(\d{2})/);
  if (!m) return '12:00';
  let h = Number(m[1]);
  if (/pm/i.test(s) && h < 12) h += 12;
  if (/am/i.test(s) && h === 12) h = 0;
  return String(h).padStart(2, '0') + ':' + m[2];
}

function setStatus(node, text, warn) {
  node.textContent = text;
  node.classList.toggle('warn', !!warn);
}

/* ---------- form ---------- */

function initialValue(f, row) {
  const raw = row ? row[f.key] : undefined;
  if (f.type === 'chips') return String(raw || '').split(';').map((t) => t.trim()).filter(Boolean);
  if (f.type === 'scale' || f.type === 'number') { const n = toNum(raw); return n === null ? undefined : n; }
  return raw === undefined || raw === null || raw === '' ? undefined : String(raw);
}

function pickGroup(cls, labels, isOn, tap) {
  const box = el('div', { className: cls });
  const refresh = () => Array.from(box.children).forEach((b, i) => b.classList.toggle('on', isOn(labels[i])));
  labels.forEach((l) => {
    const b = el('button', { type: 'button', textContent: String(l) });
    b.addEventListener('click', () => { tap(l); refresh(); });
    box.appendChild(b);
  });
  refresh();
  return box;
}

/* Current form state in the same shape as a sheet row. */
function snapshot() {
  const row = {};
  FIELDS.forEach((f) => {
    let v = values[f.key];
    if (Array.isArray(v)) v = v.join('; ');
    row[f.key] = v === undefined || (typeof v === 'number' && isNaN(v)) ? '' : v;
  });
  return row;
}

function renderForm(row, when) {
  const form = $('#form');
  form.textContent = '';
  values = {};
  FIELDS.forEach((f) => {
    values[f.key] = initialValue(f, row);
    if (f.section) {
      form.appendChild(el('h2', { textContent: f.section }));
      if (f.symptom) {
        const quick = el('button', { type: 'button', className: 'secondary small', textContent: 'No ' + f.section.toLowerCase() + ' symptoms today' });
        quick.addEventListener('click', () => {
          const next = snapshot();
          FIELDS.filter((s) => s.symptom).forEach((s) => { next[s.key] = s.type === 'choice' ? s.options[0] : s.min; });
          renderForm(next, $('#when').value);
        });
        form.appendChild(quick);
      }
    }
    const label = el('span', { className: 'label', textContent: f.label });
    if (f.hint) label.appendChild(el('small', { textContent: f.hint }));
    let control;
    const toggle = (v) => { values[f.key] = values[f.key] === v ? undefined : v; };
    if (f.type === 'scale') {
      const steps = [];
      for (let i = f.min; i <= f.max; i++) steps.push(i);
      control = pickGroup('scale', steps, (v) => values[f.key] === v, toggle);
    } else if (f.type === 'choice') {
      control = pickGroup('chips', f.options, (v) => values[f.key] === v, toggle);
    } else if (f.type === 'chips') {
      control = pickGroup('chips', f.options, (v) => values[f.key].indexOf(v) !== -1, (v) => {
        const at = values[f.key].indexOf(v);
        if (at === -1) values[f.key].push(v); else values[f.key].splice(at, 1);
      });
    } else if (f.type === 'number') {
      control = el('input', { type: 'number', inputMode: 'decimal' });
      if (f.step != null) control.step = f.step;
      if (f.min != null) control.min = f.min;
      if (f.max != null) control.max = f.max;
      if (values[f.key] !== undefined) control.value = values[f.key];
      control.addEventListener('input', () => { values[f.key] = control.value === '' ? undefined : Number(control.value); });
    } else {
      control = el('textarea', { value: values[f.key] || '' });
      control.addEventListener('input', () => { values[f.key] = control.value.trim() || undefined; });
    }
    form.appendChild(el('div', { className: 'field' }, [label, control]));
  });
  $('#when').value = when || nowLocal();
  $('#save').textContent = editing ? 'Update entry' : 'Save entry';
  $('#cancel-edit').hidden = !editing;
}

function buildEntry() {
  const when = $('#when').value || nowLocal();
  const fields = snapshot();
  if (!Object.keys(fields).some((k) => fields[k] !== '')) return null;
  const stamp = new Date().toISOString();
  const head = editing ? { id: editing.id, edited_at: stamp } : { id: uuid(), logged_at: stamp };
  return Object.assign(head, { date: when.slice(0, 10), time: when.slice(11, 16) }, fields);
}

/* Blank form for a given day, used to backfill from the calendar. */
function startNew(date) {
  editing = null;
  showTab('log');
  renderForm(null, date + 'T12:00');
  setStatus($('#status'), 'New entry for ' + date + '.');
  window.scrollTo(0, 0);
}

function startEdit(row) {
  editing = { id: row.id };
  showTab('log');
  renderForm(row, normDate(row.date) + 'T' + normTime(row.time));
  setStatus($('#status'), 'Editing the entry from ' + normDate(row.date) + '.');
  window.scrollTo(0, 0);
}

/* ---------- sheet API ---------- */

function config() { return store.get('config', { url: '', token: '' }); }

async function api(payload) {
  const cfg = config();
  if (!cfg.url || !cfg.token) throw new Error('not_configured');
  const res = await fetch(cfg.url, {
    method: 'POST',
    // text/plain keeps this a "simple" request, so Apps Script needs no CORS preflight.
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ token: cfg.token }, payload)),
    redirect: 'follow'
  });
  if (!res.ok) throw new Error('http_' + res.status);
  let data;
  try { data = await res.json(); } catch (e) { throw new Error('bad_response'); }
  if (!data.ok) { const err = new Error(data.error || 'server_error'); err.server = true; throw err; }
  return data;
}

function explain(err) {
  const m = String(err && err.message);
  if (m === 'not_configured') return 'Add the web app URL and token in Settings.';
  if (m === 'unauthorized') return 'The sheet rejected the token. Check Settings.';
  if (m === 'unknown_action') return 'The sheet script is an older version. Paste the new Code.gs and deploy a new version.';
  if (m === 'bad_response') return 'Unexpected response. Check the URL ends in /exec and access is set to Anyone.';
  if (err && err.server) return 'Sheet error: ' + m;
  return 'No connection to the sheet.';
}

/* ---------- offline queue and local copy ---------- */

// Items are { op: 'upsert', entry } or { op: 'delete', id }. Bare entries are from the first version.
function queue() { return store.get('queue', []).map((q) => (q.op ? q : { op: 'upsert', entry: q })); }
function pushQueue(item) { store.set('queue', queue().concat([item])); }

function updateQueueInfo() {
  const n = queue().length;
  $('#queue-info').textContent = n ? n + ' change' + (n === 1 ? '' : 's') + ' waiting to sync.' : 'Nothing waiting to sync.';
  $('#queue-retry').hidden = !n;
  // A "pending" warning on the Log tab is stale once the queue has drained.
  if (!n && $('#status').classList.contains('warn')) setStatus($('#status'), 'All entries synced.');
}

async function flush() {
  if (flushing) return null;
  flushing = true;
  let error = null;
  try {
    while (queue().length) {
      const next = queue()[0];
      try {
        // Both operations are idempotent on the sheet side, so a retry after a dropped reply is safe.
        await api(next.op === 'delete' ? { action: 'delete', id: next.id } : { action: 'upsert', entry: next.entry });
      } catch (e) { error = e; break; }
      applyToCache(next);
      store.set('queue', queue().slice(1));
    }
  } finally {
    flushing = false;
    updateQueueInfo();
  }
  return error;
}

function applyTo(rows, item, pending) {
  if (item.op === 'delete') return rows.filter((r) => r.id !== item.id);
  const at = rows.findIndex((r) => r.id === item.entry.id);
  const merged = Object.assign({}, at === -1 ? {} : rows[at], item.entry);
  if (pending) merged._pending = true; else delete merged._pending;
  const out = rows.slice();
  if (at === -1) out.unshift(merged); else out[at] = merged;
  return out;
}

function applyToCache(item) {
  if (!rowsCache) return;
  rowsCache = applyTo(rowsCache, item, false);
  store.set('rows', rowsCache);
}

/* Sheet rows plus anything still waiting to sync, newest first. */
function mergedRows() {
  let rows = (rowsCache || []).slice();
  queue().forEach((item) => { rows = applyTo(rows, item, true); });
  const stamp = (r) => normDate(r.date) + ' ' + normTime(r.time);
  return rows.sort((a, b) => (stamp(a) < stamp(b) ? 1 : stamp(a) > stamp(b) ? -1 : 0));
}

async function loadRows() {
  const data = await api({ action: 'list', limit: FETCH_LIMIT });
  rowsCache = data.rows;
  store.set('rows', rowsCache);
  return rowsCache;
}

/* Draw from the copy on this device right away, then refresh from the sheet and draw again. */
async function refreshThen(render, statusNode) {
  render();
  setStatus(statusNode, rowsCache === null ? 'Loading...' : '');
  try {
    await loadRows();
    setStatus(statusNode, '');
  } catch (e) {
    setStatus(statusNode, (rowsCache ? 'Showing the copy saved on this device. ' : '') + explain(e), true);
  }
  render();
}

function updateToday() {
  const today = nowLocal().slice(0, 10);
  const n = mergedRows().filter((r) => normDate(r.date) === today).length;
  $('#today').textContent = n ? 'Logged today (' + n + (n === 1 ? ' entry' : ' entries') + ').' : 'No entry yet today.';
  $('#today').classList.toggle('done', n > 0);
}

async function save() {
  const entry = buildEntry();
  const status = $('#status');
  if (!entry) { setStatus(status, 'Nothing to save yet.', true); return; }
  const wasEdit = !!editing;
  pushQueue({ op: 'upsert', entry: entry });
  editing = null;
  renderForm();
  $('#save').disabled = true;
  setStatus(status, 'Saving...');
  const error = await flush();
  // First save on a device that has not fetched the sheet yet: get the copy so "Logged today" is right.
  if (!error && rowsCache === null) await loadRows().catch(() => {});
  $('#save').disabled = false;
  const n = queue().length;
  if (!error && !n) setStatus(status, wasEdit ? 'Entry updated.' : 'Saved to sheet.');
  else setStatus(status, 'Kept on this device (' + n + ' pending). ' + explain(error), true);
  updateToday();
}

/* ---------- history ---------- */

function entryCard(row, actions) {
  const title = el('h3', { textContent: [normDate(row.date), normTime(row.time)].join(' ') });
  if (row._pending) title.appendChild(el('span', { textContent: 'pending' }));
  const dl = el('dl');
  FIELDS.forEach((f) => {
    const v = row[f.key];
    if (v === undefined || v === null || v === '') return;
    dl.appendChild(el('dt', { textContent: f.label }));
    dl.appendChild(el('dd', { textContent: String(v) }));
  });
  const card = el('div', { className: 'entry' }, [title, dl]);
  if (actions) {
    const edit = el('button', { type: 'button', className: 'link', textContent: 'Edit' });
    edit.addEventListener('click', () => startEdit(row));
    const del = el('button', { type: 'button', className: 'link', textContent: 'Delete' });
    let armed = false;
    del.addEventListener('click', async () => {
      if (!armed) {
        armed = true;
        del.textContent = 'Tap again to delete';
        setTimeout(() => { armed = false; del.textContent = 'Delete'; }, 4000);
        return;
      }
      pushQueue({ op: 'delete', id: row.id });
      card.remove();
      const error = await flush();
      if (error) setStatus($('#history-status'), 'Delete kept on this device. ' + explain(error), true);
      updateToday();
      if (tabRenderers[activeTab]) tabRenderers[activeTab]();
    });
    card.appendChild(el('div', { className: 'actions' }, [edit, del]));
  }
  return card;
}

function renderHistory() {
  const box = $('#history');
  box.textContent = '';
  const rows = mergedRows().slice(0, HISTORY_LIMIT);
  rows.forEach((r) => box.appendChild(entryCard(r, true)));
  if (!rows.length && rowsCache) box.appendChild(el('p', { className: 'hint', textContent: 'No entries yet.' }));
}

/* ---------- settings and tabs ---------- */

async function saveSettings() {
  const status = $('#cfg-status');
  store.set('config', { url: $('#cfg-url').value.trim(), token: $('#cfg-token').value.trim() });
  setStatus(status, 'Testing...');
  try {
    await api({ action: 'ping' });
    setStatus(status, 'Connected.');
    flush();
    loadRows().then(updateToday).catch(() => {});
  } catch (e) {
    setStatus(status, explain(e), true);
  }
}

function showTab(name) {
  activeTab = name;
  TABS.forEach((t) => { $('#tab-' + t).hidden = t !== name; });
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  if (name === 'log') updateToday();
  if (name === 'history') refreshThen(renderHistory, $('#history-status'));
  if (name === 'settings') updateQueueInfo();
  if (tabRenderers[name]) refreshThen(tabRenderers[name], $('#' + name + '-status'));
}

function init() {
  renderForm();
  const cfg = config();
  $('#cfg-url').value = cfg.url;
  $('#cfg-token').value = cfg.token;
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#save').addEventListener('click', save);
  $('#cancel-edit').addEventListener('click', () => { editing = null; renderForm(); setStatus($('#status'), ''); });
  $('#refresh').addEventListener('click', () => refreshThen(renderHistory, $('#history-status')));
  $('#cfg-save').addEventListener('click', saveSettings);
  $('#queue-retry').addEventListener('click', async () => {
    const error = await flush();
    if (error) setStatus($('#cfg-status'), explain(error), true);
  });
  $('#clear-copy').addEventListener('click', () => {
    rowsCache = null;
    store.del('rows');
    setStatus($('#cfg-status'), 'Saved copy removed from this device. The sheet is unchanged.');
  });
  window.addEventListener('online', flush);
  updateQueueInfo();
  updateToday();
  if (!cfg.url || !cfg.token) showTab('settings');
  else {
    if (queue().length) flush();
    loadRows().then(updateToday).catch(() => {});
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', init);
