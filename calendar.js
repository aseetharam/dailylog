'use strict';

/* Calendar tab: month and year heatmaps for any numeric field. Uses helpers from app.js and trends.js. */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
let calView = store.get('calView', 'month');
let calMetric = store.get('calMetric', SEVERITY.key);
let calCursor = nowLocal().slice(0, 7);      // YYYY-MM being shown
let calSelected = nowLocal().slice(0, 10);

function calFields() { return (symptomFields().length ? [SEVERITY] : []).concat(numericFields()); }
function calField() { return calFields().find((f) => f.key === calMetric) || calFields()[0]; }
function daysIn(year, month) { return new Date(year, month + 1, 0).getDate(); }
function iso(year, month, day) { return year + '-' + String(month + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0'); }

function shiftCursor(step) {
  const y = Number(calCursor.slice(0, 4)), m = Number(calCursor.slice(5, 7)) - 1;
  const d = calView === 'year' ? new Date(y + step, m, 1) : new Date(y, m + step, 1);
  calCursor = isoLocal(d).slice(0, 7);
  renderCalendar();
}

function dayCell(field, days, date, today, label) {
  const b = el('button', { type: 'button', textContent: label || '' });
  b.className = cellClass(field, dayValue(days, date, field)) + (date === today ? ' today' : '') + (date === calSelected ? ' selected' : '') + (date > today ? ' future' : '');
  b.setAttribute('aria-label', shortDate(date) + ': ' + valueLabel(field, dayValue(days, date, field)));
  b.addEventListener('click', () => { calSelected = date; renderCalendar(); });
  return b;
}

function periodSummary(field, days, dates) {
  const vals = dates.map((d) => dayValue(days, d, field)).filter((v) => v !== null);
  const logged = dates.filter((d) => days[d]).length;
  let text = 'Logged ' + logged + ' of ' + dates.length + ' days.';
  if (vals.length) {
    text += ' Average ' + fmt(mean(vals)) + '.';
    if (field.symptom) text += ' Days at ' + EPISODE_THRESHOLD + ' or more: ' + vals.filter((v) => v >= EPISODE_THRESHOLD).length + '.';
  }
  return el('p', { className: 'hint', textContent: text });
}

function monthGrid(field, days, today) {
  const y = Number(calCursor.slice(0, 4)), m = Number(calCursor.slice(5, 7)) - 1;
  const grid = el('div', { className: 'month' });
  ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach((d) => grid.appendChild(el('div', { className: 'dow', textContent: d })));
  for (let i = 0; i < new Date(y, m, 1).getDay(); i++) grid.appendChild(el('div'));
  const dates = [];
  for (let d = 1; d <= daysIn(y, m); d++) {
    dates.push(iso(y, m, d));
    grid.appendChild(dayCell(field, days, iso(y, m, d), today, String(d)));
  }
  return [grid, periodSummary(field, days, dates.filter((d) => d <= today))];
}

function yearGrid(field, days, today) {
  const y = Number(calCursor.slice(0, 4));
  const grid = el('div', { className: 'year' });
  const dates = [];
  MONTHS.forEach((name, m) => {
    grid.appendChild(el('div', { className: 'year-label', textContent: name }));
    const row = el('div', { className: 'year-row' });
    for (let d = 1; d <= 31; d++) {
      if (d > daysIn(y, m)) { row.appendChild(el('div')); continue; }
      dates.push(iso(y, m, d));
      row.appendChild(dayCell(field, days, iso(y, m, d), today));
    }
    grid.appendChild(row);
  });
  const ends = el('div', { className: 'year-row year-ends' }, [el('span', { textContent: '1' }), el('span', { textContent: '31' })]);
  return [grid, el('div', { className: 'year' }, [el('div'), ends]), periodSummary(field, days, dates.filter((d) => d <= today))];
}

function renderCalendar() {
  const box = $('#calendar');
  box.textContent = '';
  const field = calField();
  if (!field) return;
  const today = nowLocal().slice(0, 10);
  const days = byDay(mergedRows());

  const select = el('select');
  calFields().forEach((f) => select.appendChild(el('option', { value: f.key, textContent: f.label, selected: f.key === field.key })));
  select.addEventListener('change', () => { calMetric = select.value; store.set('calMetric', calMetric); renderCalendar(); });

  const views = el('div', { className: 'scale' });
  ['month', 'year'].forEach((v) => {
    const b = el('button', { type: 'button', textContent: v === 'month' ? 'Month' : 'Year', className: v === calView ? 'on' : '' });
    b.addEventListener('click', () => { calView = v; store.set('calView', v); renderCalendar(); });
    views.appendChild(b);
  });

  const prev = el('button', { type: 'button', className: 'nav', textContent: '<' });
  prev.setAttribute('aria-label', 'Previous');
  prev.addEventListener('click', () => shiftCursor(-1));
  const next = el('button', { type: 'button', className: 'nav', textContent: '>' });
  next.setAttribute('aria-label', 'Next');
  next.addEventListener('click', () => shiftCursor(1));
  const title = calView === 'year' ? calCursor.slice(0, 4) : MONTHS[Number(calCursor.slice(5, 7)) - 1] + ' ' + calCursor.slice(0, 4);

  box.appendChild(el('div', { className: 'field' }, [select]));
  box.appendChild(views);
  const body = calView === 'year' ? yearGrid(field, days, today) : monthGrid(field, days, today);
  box.appendChild(el('div', { className: 'chart cal' }, [
    el('div', { className: 'cal-head' }, [prev, el('h3', { textContent: title }), next])
  ].concat(body).concat([legend(field)])));

  const detail = card(new Date(calSelected + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }));
  const entries = days[calSelected] ? days[calSelected].entries : [];
  if (!entries.length) detail.appendChild(el('p', { className: 'hint', textContent: 'No entry for this day.' }));
  entries.forEach((r) => detail.appendChild(entryCard(r, true)));
  if (calSelected <= today) {
    const add = el('button', { type: 'button', className: 'secondary small', textContent: 'Add entry for this day' });
    add.addEventListener('click', () => startNew(calSelected));
    detail.appendChild(add);
  }
  box.appendChild(detail);
}

tabRenderers.calendar = renderCalendar;
