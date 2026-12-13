'use strict';

/* Data helpers and the Trends tab. Loaded after app.js; calendar.js builds on the helpers here. */

const RANGES = [7, 30, 90, 365];
const SVG_NS = 'http://www.w3.org/2000/svg';
// Worst symptom score of the day, as a field of its own for charts and the calendar.
const SEVERITY = { key: '_severity', label: 'Symptom severity', type: 'scale', min: 0, max: 3, symptom: true };
let trendRange = store.get('trendRange', 30);

function svg(tag, attrs) {
  const n = document.createElementNS(SVG_NS, tag);
  Object.keys(attrs || {}).forEach((k) => n.setAttribute(k, attrs[k]));
  return n;
}

/* ---------- dates and numbers ---------- */

function isoLocal(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function addDays(iso, n) {
  const d = new Date(iso + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return isoLocal(d);
}
function dayDiff(a, b) { return Math.round((new Date(b + 'T12:00:00') - new Date(a + 'T12:00:00')) / 86400000); }
function dateList(end, n) {
  const out = [];
  for (let i = n - 1; i >= 0; i--) out.push(addDays(end, -i));
  return out;
}
function shortDate(iso) {
  return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function fmt(n) { return n === null ? 'n/a' : (Math.round(n * 10) / 10).toFixed(1); }
function signed(n) { const t = fmt(n); return (Number(t) > 0 ? '+' : '') + (Number(t) === 0 ? '0.0' : t); }
function mean(a) { return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; }

/* ---------- fields ---------- */

function numericFields() {
  return FIELDS.filter((f) => f.type === 'scale' || f.type === 'number' || (f.type === 'choice' && f.scored));
}
function tagFields() { return FIELDS.filter((f) => f.type === 'chips' || (f.type === 'choice' && !f.scored)); }
function symptomFields() { return FIELDS.filter((f) => f.symptom); }
function fieldRange(f) {
  if (f.type === 'choice') return [0, f.options.length - 1];
  return [f.min == null ? 0 : f.min, f.max == null ? null : f.max];
}
function numValue(f, raw) {
  if (f.type !== 'choice') return toNum(raw);
  const i = f.options.indexOf(String(raw));
  return i < 0 ? null : i;
}
function valueLabel(f, v) {
  if (v === null || v === undefined) return 'no entry';
  if (f.type === 'choice') return f.options[Math.round(v)];
  return Number.isInteger(v) ? String(v) : fmt(v);
}

/* One record per calendar day. Symptoms keep the day's worst score; other numbers are averaged. */
function byDay(rows) {
  const nums = numericFields(), tags = tagFields();
  const raw = {};
  rows.forEach((r) => {
    const date = normDate(r.date);
    if (!date) return;
    const day = raw[date] || (raw[date] = { nums: {}, tags: {}, entries: [] });
    day.entries.push(r);
    nums.forEach((f) => {
      const v = numValue(f, r[f.key]);
      if (v !== null) (day.nums[f.key] || (day.nums[f.key] = [])).push(v);
    });
    tags.forEach((f) => {
      const set = day.tags[f.key] || (day.tags[f.key] = new Set());
      String(r[f.key] || '').split(';').map((t) => t.trim()).filter(Boolean).forEach((t) => set.add(t));
    });
  });
  const days = {};
  Object.keys(raw).forEach((date) => {
    const out = { nums: {}, tags: raw[date].tags, entries: raw[date].entries, severity: null };
    nums.forEach((f) => {
      const list = raw[date].nums[f.key];
      if (!list) return;
      out.nums[f.key] = f.symptom ? Math.max.apply(null, list) : mean(list);
      if (f.symptom) out.severity = Math.max(out.severity === null ? 0 : out.severity, out.nums[f.key]);
    });
    days[date] = out;
  });
  return days;
}

function dayValue(days, date, f) {
  const day = days[date];
  if (!day) return null;
  const v = f.key === SEVERITY.key ? day.severity : day.nums[f.key];
  return v === undefined ? null : v;
}

function streak(days, today) {
  let d = days[today] ? today : addDays(today, -1);
  let n = 0;
  while (days[d]) { n++; d = addDays(d, -1); }
  return n;
}

/* Runs of consecutive days at or above EPISODE_THRESHOLD, oldest first. */
function findEpisodes(days) {
  const all = Object.keys(days).sort();
  const out = [];
  let cur = null;
  all.forEach((d) => {
    const hit = days[d].severity !== null && days[d].severity >= EPISODE_THRESHOLD;
    if (hit && cur && addDays(cur.end, 1) === d) cur.end = d;
    else if (hit) { cur = { start: d, end: d }; out.push(cur); }
  });
  out.forEach((ep) => {
    ep.length = dayDiff(ep.start, ep.end) + 1;
    ep.peaks = {};
    ep.tags = {};
    // Tags from two days before onset through the end, since a trigger may precede symptoms.
    dateList(ep.end, ep.length + 2).forEach((d) => {
      if (!days[d]) return;
      if (d >= ep.start) {
        symptomFields().forEach((f) => {
          const v = days[d].nums[f.key];
          if (v !== undefined) ep.peaks[f.key] = Math.max(ep.peaks[f.key] || 0, v);
        });
      }
      tagFields().forEach((f) => {
        if (!days[d].tags[f.key]) return;
        const set = ep.tags[f.key] || (ep.tags[f.key] = new Set());
        days[d].tags[f.key].forEach((t) => set.add(t));
      });
    });
  });
  return out;
}

function episodeRange(ep) {
  return ep.length === 1 ? shortDate(ep.start) : shortDate(ep.start) + ' to ' + shortDate(ep.end);
}
function episodePeaks(ep) {
  return symptomFields().filter((f) => ep.peaks[f.key]).map((f) => f.label.toLowerCase() + ' ' + valueLabel(f, ep.peaks[f.key])).join(', ');
}
function episodeTags(ep) {
  return tagFields().filter((f) => f.episode && ep.tags[f.key] && ep.tags[f.key].size)
    .map((f) => f.label + ': ' + Array.from(ep.tags[f.key]).join(', ')).join('. ');
}

/* Heat cell class: hollow for no entry, neutral for a logged zero, one blue ramp for the rest. */
function cellClass(f, v) {
  if (v === null) return 'cell none';
  const r = fieldRange(f);
  const lo = r[0], hi = r[1] === null ? Math.max(lo + 1, v) : r[1];
  if (lo === 0 && v === 0) return 'cell zero';
  return 'cell seq-' + Math.max(0, Math.min(4, Math.round((v - lo) / (hi - lo) * 4)));
}

/* ---------- pieces ---------- */

function tile(label, value, sub) {
  return el('div', { className: 'tile' }, [
    el('div', { className: 'tile-label', textContent: label }),
    el('div', { className: 'tile-value', textContent: value }),
    el('div', { className: 'tile-sub', textContent: sub || '' })
  ]);
}

function card(title, children) {
  return el('div', { className: 'chart' }, [el('h3', { textContent: title })].concat(children || []));
}

/* Symptom rows by day: shows at a glance which symptoms travel together. */
function heatStrip(fields, dates, days) {
  const box = card('Symptoms by day');
  const readout = el('p', { className: 'readout', textContent: 'Tap a day for its values.' });
  const describe = (d) => {
    const parts = fields.map((f) => f.label + ' ' + valueLabel(f, dayValue(days, d, f)));
    readout.textContent = shortDate(d) + ': ' + (days[d] ? parts.join(', ') : 'no entry');
  };
  fields.forEach((f) => {
    const row = el('div', { className: 'strip' + (dates.length > 60 ? ' dense' : '') });
    dates.forEach((d) => {
      const c = el('div', { className: cellClass(f, dayValue(days, d, f)) });
      c.addEventListener('pointerenter', () => describe(d));
      c.addEventListener('click', () => describe(d));
      row.appendChild(c);
    });
    box.appendChild(el('div', { className: 'strip-row' }, [el('div', { className: 'strip-label', textContent: f.label }), row]));
  });
  box.appendChild(el('div', { className: 'strip-row axis-row' }, [
    el('div', { className: 'strip-label' }),
    el('div', { className: 'strip-ends' }, [el('span', { textContent: shortDate(dates[0]) }), el('span', { textContent: shortDate(dates[dates.length - 1]) })])
  ]));
  box.appendChild(legend(SEVERITY));
  box.appendChild(readout);
  return box;
}

function legend(f) {
  const r = fieldRange(f);
  const box = el('div', { className: 'legend' });
  box.appendChild(el('span', { className: 'cell none' }));
  box.appendChild(el('span', { textContent: 'no entry' }));
  for (let v = r[0]; v <= r[1]; v++) {
    box.appendChild(el('span', { className: cellClass(f, v) }));
    box.appendChild(el('span', { textContent: String(v) }));
  }
  return box;
}

function episodeCard(episodes, today) {
  const box = card('Episodes');
  box.appendChild(el('p', { className: 'hint', textContent: 'Consecutive days with any symptom at ' + EPISODE_THRESHOLD + ' or more.' }));
  if (!episodes.length) {
    box.appendChild(el('p', { textContent: 'None in this range.' }));
    return box;
  }
  episodes.slice().reverse().forEach((ep) => {
    const head = episodeRange(ep) + ' (' + ep.length + (ep.length === 1 ? ' day' : ' days') + (ep.end === today ? ', ongoing' : '') + ')';
    const item = el('div', { className: 'episode' }, [
      el('strong', { textContent: head }),
      el('div', { textContent: 'Peak: ' + episodePeaks(ep) })
    ]);
    const tags = episodeTags(ep);
    if (tags) item.appendChild(el('div', { className: 'hint', textContent: tags }));
    box.appendChild(item);
  });
  return box;
}

/* Bars for 0-based scores (magnitude from a baseline); a line for everything else. */
function metricChart(field, dates, days) {
  const range = fieldRange(field);
  const bars = range[0] === 0 && field.type !== 'number';
  const W = 340, H = 132, L = 26, R = bars ? 10 : 52, T = 10, B = 20;
  const vals = dates.map((d) => dayValue(days, d, field));
  const present = vals.filter((v) => v !== null);
  const box = card(field.label);
  if (!present.length) {
    box.appendChild(el('p', { className: 'hint', textContent: 'No values in this range.' }));
    return box;
  }
  const lo = range[0];
  const hi = range[1] === null ? Math.max(4, Math.ceil(Math.max.apply(null, present) / 4) * 4) : range[1];
  const ticks = bars ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [lo, (lo + hi) / 2, hi];
  const slot = (W - L - R) / dates.length;
  const x = bars ? (i) => L + (i + 0.5) * slot : (i) => L + (dates.length === 1 ? 0.5 : i / (dates.length - 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img' });
  s.setAttribute('aria-label', field.label + ' by day, ' + shortDate(dates[0]) + ' to ' + shortDate(dates[dates.length - 1]));

  ticks.forEach((t) => {
    s.appendChild(svg('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: 'grid' }));
    const tx = svg('text', { x: L - 6, y: y(t) + 4, 'text-anchor': 'end', class: 'axis' });
    tx.textContent = String(t);
    s.appendChild(tx);
  });
  [[0, 'start'], [dates.length - 1, 'end']].forEach((p) => {
    const tx = svg('text', { x: p[0] ? W - R : L, y: H - 4, 'text-anchor': p[1], class: 'axis' });
    tx.textContent = shortDate(dates[p[0]]);
    s.appendChild(tx);
  });

  let note = '';
  if (bars) {
    const w = Math.max(1.5, Math.min(24, slot - (slot > 4 ? 2 : 0.5)));
    const r = Math.min(4, w / 2);
    vals.forEach((v, i) => {
      if (v === null) return;
      if (v === 0) { s.appendChild(svg('circle', { cx: x(i), cy: y(0), r: Math.min(1.5, w / 2), class: 'zero-mark' })); return; }
      const x0 = x(i) - w / 2, top = y(v), base = y(0);
      s.appendChild(svg('path', { class: 'bar-mark',
        d: 'M' + x0 + ' ' + base + 'V' + (top + r) + 'Q' + x0 + ' ' + top + ' ' + (x0 + r) + ' ' + top +
           'H' + (x0 + w - r) + 'Q' + (x0 + w) + ' ' + top + ' ' + (x0 + w) + ' ' + (top + r) + 'V' + base + 'Z' }));
    });
    const above = present.filter((v) => v > 0).length;
    note = above + ' of ' + present.length + ' logged days above 0. Grey dots are logged zeros.';
  } else {
    const avg = mean(present);
    s.appendChild(svg('line', { x1: L, x2: W - R, y1: y(avg), y2: y(avg), class: 'ref' }));
    const at = svg('text', { x: W - R + 6, y: y(avg) + 4, class: 'axis' });
    at.textContent = 'avg ' + fmt(avg);
    s.appendChild(at);
    const smooth = dates.length >= 30;
    // Missing days break the line instead of being interpolated across.
    const trace = (series) => {
      let d = '';
      series.forEach((v, i) => {
        if (v === null) return;
        d += (i > 0 && series[i - 1] !== null ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
      });
      return d;
    };
    s.appendChild(svg('path', { d: trace(vals), class: smooth ? 'series faint' : 'series' }));
    if (smooth) {
      const rolled = vals.map((_, i) => {
        const win = vals.slice(Math.max(0, i - 6), i + 1).filter((v) => v !== null);
        return win.length >= 3 ? mean(win) : null;
      });
      s.appendChild(svg('path', { d: trace(rolled), class: 'series' }));
      note = 'Bold line: 7-day average. Thin line: daily values.';
    }
    const dots = [];
    vals.forEach((v, i) => {
      if (v === null) return;
      const alone = (i === 0 || vals[i - 1] === null) && (i === vals.length - 1 || vals[i + 1] === null);
      if (dates.length <= 14 || alone) dots.push(i);
    });
    dots.forEach((i) => s.appendChild(svg('circle', { cx: x(i), cy: y(vals[i]), r: 4, class: 'dot' })));
  }

  // Hover layer: the crosshair snaps to the nearest day that has a value.
  const cross = svg('line', { y1: T, y2: H - B, class: 'cross', visibility: 'hidden' });
  const focus = svg('circle', { r: 5, class: 'dot', visibility: 'hidden' });
  const hit = svg('rect', { x: 0, y: 0, width: W, height: H, fill: 'transparent' });
  s.appendChild(cross); s.appendChild(focus); s.appendChild(hit);
  const tip = el('div', { className: 'tip', hidden: true });
  const move = (ev) => {
    const box2 = s.getBoundingClientRect();
    const px = (ev.clientX - box2.left) / box2.width * W;
    let best = -1;
    vals.forEach((v, i) => {
      if (v !== null && (best === -1 || Math.abs(x(i) - px) < Math.abs(x(best) - px))) best = i;
    });
    cross.setAttribute('x1', x(best)); cross.setAttribute('x2', x(best));
    focus.setAttribute('cx', x(best)); focus.setAttribute('cy', y(vals[best]));
    cross.setAttribute('visibility', 'visible'); focus.setAttribute('visibility', 'visible');
    tip.textContent = '';
    tip.appendChild(el('strong', { textContent: valueLabel(field, vals[best]) }));
    tip.appendChild(el('span', { textContent: ' ' + shortDate(dates[best]) }));
    tip.hidden = false;
    const frac = x(best) / W;
    tip.style.left = (frac * 100) + '%';
    tip.style.transform = 'translateX(' + (frac > 0.6 ? '-105%' : '8px') + ')';
  };
  const leave = () => {
    cross.setAttribute('visibility', 'hidden'); focus.setAttribute('visibility', 'hidden'); tip.hidden = true;
  };
  hit.addEventListener('pointermove', move);
  hit.addEventListener('pointerdown', move);
  hit.addEventListener('pointerleave', leave);
  box.appendChild(el('div', { className: 'plot' }, [s, tip]));
  if (note) box.appendChild(el('p', { className: 'hint', textContent: note }));
  return box;
}

function tagCounts(field, dates, days) {
  const counts = {};
  dates.forEach((d) => {
    if (!days[d] || !days[d].tags[field.key]) return;
    days[d].tags[field.key].forEach((t) => { counts[t] = (counts[t] || 0) + 1; });
  });
  return Object.keys(counts).map((t) => ({ tag: t, n: counts[t] })).sort((a, b) => b.n - a.n);
}

function tagBars(field, dates, days) {
  const list = tagCounts(field, dates, days).slice(0, 8);
  if (!list.length) return null;
  const box = card(field.label + ' (days logged)');
  const max = list[0].n;
  const grid = el('div', { className: 'bars' });
  list.forEach((item) => {
    const bar = el('div', { className: 'bar', title: item.tag + ': ' + item.n + ' day' + (item.n === 1 ? '' : 's') });
    bar.style.width = (item.n / max * 100) + '%';
    grid.appendChild(el('div', { className: 'bar-label', textContent: item.tag }));
    grid.appendChild(el('div', { className: 'bar-track' }, [bar]));
    grid.appendChild(el('div', { className: 'bar-value', textContent: String(item.n) }));
  });
  box.appendChild(grid);
  return box;
}

/* Mean of the target on days where a tag was logged that day or the day before, versus other days. */
function tagAssociation(dates, days) {
  const target = symptomFields().length ? SEVERITY : numericFields()[0];
  if (!target) return null;
  const scored = dates.filter((d) => dayValue(days, d, target) !== null);
  const rows = [];
  // Chips only: a detail like dizziness duration is logged because of symptoms, so it would always correlate.
  tagFields().filter((f) => f.type === 'chips').forEach((f) => {
    tagCounts(f, dates, days).forEach((item) => {
      const withTag = [], without = [];
      scored.forEach((d) => {
        const has = [d, addDays(d, -1)].some((k) => days[k] && days[k].tags[f.key] && days[k].tags[f.key].has(item.tag));
        (has ? withTag : without).push(dayValue(days, d, target));
      });
      if (withTag.length < 3 || without.length < 3) return;
      rows.push({ tag: item.tag, n: withTag.length, a: mean(withTag), b: mean(without) });
    });
  });
  if (!rows.length) return null;
  rows.sort((p, q) => Math.abs(q.a - q.b) - Math.abs(p.a - p.b));
  const table = el('table');
  table.appendChild(el('tr', {}, ['Tag', 'Days', 'With', 'Without', 'Diff'].map((h) => el('th', { textContent: h }))));
  rows.slice(0, 8).forEach((r) => {
    table.appendChild(el('tr', {}, [r.tag, String(r.n), fmt(r.a), fmt(r.b), signed(r.a - r.b)].map((c) => el('td', { textContent: c }))));
  });
  return card(target.label + ' with and without a tag', [
    table,
    el('p', { className: 'hint', textContent: '"With" counts days where the tag was logged that day or the day before. Association only, not cause; needs 3 days on each side.' })
  ]);
}

function dayTable(fields, dates, days) {
  const table = el('table');
  table.appendChild(el('tr', {}, [el('th', { textContent: 'Date' })].concat(fields.map((f) => el('th', { textContent: f.label })))));
  dates.slice().reverse().filter((d) => days[d]).forEach((d) => {
    table.appendChild(el('tr', {}, [el('td', { textContent: shortDate(d) })].concat(
      fields.map((f) => { const v = dayValue(days, d, f); return el('td', { textContent: v === null ? '' : valueLabel(f, v) }); }))));
  });
  return el('details', { className: 'chart' }, [el('summary', { textContent: 'Daily values as a table' }), el('div', { className: 'scroll-x' }, [table])]);
}

/* Plain-text summary to paste into a patient portal message or read out at a visit. */
function clinicSummary(dates, days, episodes) {
  const logged = dates.filter((d) => days[d]);
  const lines = [
    'Symptom log, ' + shortDate(dates[0]) + ' to ' + shortDate(dates[dates.length - 1]) + ' ' + dates[dates.length - 1].slice(0, 4) +
      ' (' + logged.length + ' of ' + dates.length + ' days logged)',
    'Scores: 0 none to 3 severe. Episode = consecutive days with any symptom at ' + EPISODE_THRESHOLD + ' or more.',
    '',
    'Episodes: ' + episodes.length
  ];
  episodes.forEach((ep, i) => {
    lines.push((i + 1) + '. ' + episodeRange(ep) + ' (' + ep.length + (ep.length === 1 ? ' day' : ' days') + '). Peak: ' + episodePeaks(ep) + '.');
    const tags = episodeTags(ep);
    if (tags) lines.push('   From 2 days before onset: ' + tags + '.');
  });
  lines.push('');
  lines.push('Days with any symptom: ' + logged.filter((d) => days[d].severity > 0).length);
  symptomFields().forEach((f) => {
    const n = logged.filter((d) => days[d].nums[f.key] > 0).length;
    lines.push('Days with ' + f.label.toLowerCase() + ': ' + n);
  });
  numericFields().filter((f) => !f.symptom).forEach((f) => {
    const v = logged.map((d) => days[d].nums[f.key]).filter((x) => x !== undefined);
    if (v.length) lines.push('Average ' + f.label.toLowerCase() + ': ' + fmt(mean(v)) + ' (scale ' + f.min + ' to ' + f.max + ')');
  });
  return lines.join('\n');
}

function summaryCard(text) {
  const area = el('textarea', { value: text, readOnly: true, className: 'summary' });
  const status = el('span', { className: 'hint' });
  const copy = el('button', { type: 'button', className: 'secondary small', textContent: 'Copy' });
  copy.addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(text); status.textContent = ' Copied.'; }
    catch (e) { area.select(); status.textContent = ' Select the text and copy it.'; }
  });
  const buttons = [copy];
  if (navigator.share) {
    const share = el('button', { type: 'button', className: 'secondary small', textContent: 'Share' });
    share.addEventListener('click', () => { navigator.share({ title: 'Symptom log', text: text }).catch(() => {}); });
    buttons.push(share);
  }
  return el('details', { className: 'chart' }, [
    el('summary', { textContent: 'Summary for a clinic visit' }), area, el('div', { className: 'actions' }, buttons.concat([status]))
  ]);
}

/* ---------- tab ---------- */

function renderRangePicker() {
  const box = $('#range');
  box.textContent = '';
  RANGES.forEach((n) => {
    const b = el('button', { type: 'button', textContent: n === 365 ? '1 year' : n + ' days', className: n === trendRange ? 'on' : '' });
    b.addEventListener('click', () => { trendRange = n; store.set('trendRange', n); renderTrends(); });
    box.appendChild(b);
  });
}

function renderTrends() {
  renderRangePicker();
  const box = $('#trends');
  box.textContent = '';
  const rows = mergedRows();
  if (!rows.length) {
    if (rowsCache) box.appendChild(el('p', { className: 'hint', textContent: 'No entries yet.' }));
    return;
  }
  const today = nowLocal().slice(0, 10);
  const days = byDay(rows);
  const dates = dateList(today, trendRange);
  const prior = dateList(addDays(today, -trendRange), trendRange);
  const logged = dates.filter((d) => days[d]).length;
  const symptoms = symptomFields();
  const allEpisodes = findEpisodes(days);
  const episodes = allEpisodes.filter((ep) => ep.end >= dates[0]);

  const tiles = el('div', { className: 'tiles' });
  tiles.appendChild(tile('Days logged', logged + ' of ' + trendRange, ''));
  const run = streak(days, today);
  tiles.appendChild(tile('Logging streak', run + (run === 1 ? ' day' : ' days'), ''));
  if (symptoms.length) {
    const last = allEpisodes[allEpisodes.length - 1];
    const gap = last ? dayDiff(last.end, today) : null;
    tiles.appendChild(tile('Episodes', String(episodes.length), 'in this range'));
    tiles.appendChild(tile('Since last episode', gap === null ? 'none yet' : gap === 0 ? 'ongoing' : gap + (gap === 1 ? ' day' : ' days'), last && gap > 0 ? 'ended ' + shortDate(last.end) : ''));
    const symptomDays = dates.filter((d) => days[d] && days[d].severity > 0).length;
    const before = prior.filter((d) => days[d] && days[d].severity > 0).length;
    tiles.appendChild(tile('Symptom days', String(symptomDays), before + ' in prior ' + trendRange + ' d'));
  }
  numericFields().filter((f) => !f.symptom).forEach((f) => {
    const pick = (list) => list.map((d) => dayValue(days, d, f)).filter((v) => v !== null);
    const now = mean(pick(dates)), was = mean(pick(prior));
    tiles.appendChild(tile(f.label.replace(/\s*\(.*\)/, '') + ' avg', fmt(now), now !== null && was !== null ? signed(now - was) + ' vs prior ' + trendRange + ' d' : ''));
  });
  box.appendChild(tiles);

  if (symptoms.length) {
    box.appendChild(heatStrip(symptoms, dates, days));
    box.appendChild(episodeCard(episodes, today));
    box.appendChild(summaryCard(clinicSummary(dates, days, episodes)));
    box.appendChild(metricChart(SEVERITY, dates, days));
  }
  numericFields().forEach((f) => box.appendChild(metricChart(f, dates, days)));
  tagFields().forEach((f) => { const c = tagBars(f, dates, days); if (c) box.appendChild(c); });
  const assoc = tagAssociation(dates, days);
  if (assoc) box.appendChild(assoc);
  if (logged) box.appendChild(dayTable(numericFields(), dates, days));
}

tabRenderers.trends = renderTrends;
