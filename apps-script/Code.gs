/**
 * Day Log backend. Paste into the Apps Script editor opened from the sheet
 * (Extensions > Apps Script), run setup() once, then deploy as a web app.
 * This file is not served by GitHub Pages; it lives only in your Google account.
 */
const SHEET_NAME = 'Log';
const BASE_HEADERS = ['id', 'logged_at', 'date', 'time'];

// Daily email reminder (optional). Run enableReminder() once to switch it on.
const REMINDER_HOUR = 20;   // 0-23, in the spreadsheet's time zone; fires within that hour
const APP_URL = '';         // optional: your GitHub Pages URL, added to the email as a link

/** Run once from the editor. Creates the Log tab and prints the token to the execution log. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('TOKEN');
  if (!token) {
    token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('TOKEN', token);
  }
  getSheet_();
  Logger.log('TOKEN: ' + token);
}

/** Run to invalidate the old token (lost phone, etc.), then enter the new one in the app. */
function resetToken() {
  PropertiesService.getScriptProperties().deleteProperty('TOKEN');
  setup();
}

function doGet() {
  return out_({ ok: true });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return out_({ ok: false, error: 'bad_request' });
  }
  const token = PropertiesService.getScriptProperties().getProperty('TOKEN');
  if (!token || !req || req.token !== token) return out_({ ok: false, error: 'unauthorized' });

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (req.action === 'ping') return out_({ ok: true });
    if (req.action === 'upsert' || req.action === 'append') return out_(upsert_(req.entry));
    if (req.action === 'delete') return out_(delete_(req.id));
    if (req.action === 'list') return out_(list_(req.limit));
    return out_({ ok: false, error: 'unknown_action' });
  } catch (err) {
    return out_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, BASE_HEADERS.length).setValues([BASE_HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

/** Row number of the entry with this id, or 0. */
function findRow_(sheet, headers, id) {
  const last = sheet.getLastRow();
  if (last < 2) return 0;
  const ids = sheet.getRange(2, headers.indexOf('id') + 1, last - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === String(id)) return i + 2;
  }
  return 0;
}

/**
 * Adds the entry, or updates the row that already has its id. Only the keys present in
 * the entry are written, so an edit leaves logged_at alone. Safe to repeat: the app
 * retries after a dropped connection.
 */
function upsert_(entry) {
  if (!entry || !entry.id) return { ok: false, error: 'missing_id' };
  const sheet = getSheet_();
  let headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);

  // New keys from the app become new columns, so fields can be added without touching this script.
  const missing = Object.keys(entry).filter(function (k) { return headers.indexOf(k) === -1; });
  if (missing.length) {
    sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing]);
    headers = headers.concat(missing);
  }

  const has = function (h) { return Object.prototype.hasOwnProperty.call(entry, h); };
  const at = findRow_(sheet, headers, entry.id);
  if (at) {
    const range = sheet.getRange(at, 1, 1, headers.length);
    const current = range.getValues()[0];
    range.setValues([headers.map(function (h, i) { return has(h) ? clean_(entry[h]) : current[i]; })]);
    return { ok: true, updated: true };
  }
  const row = headers.map(function (h) { return clean_(entry[h]); });
  sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
  return { ok: true };
}

function delete_(id) {
  if (!id) return { ok: false, error: 'missing_id' };
  const sheet = getSheet_();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const at = findRow_(sheet, headers, id);
  if (at) sheet.deleteRow(at);
  return { ok: true, deleted: !!at };
}

function list_(limit) {
  const n = Math.max(1, Math.min(Number(limit) || 30, 5000));
  const sheet = getSheet_();
  const last = sheet.getLastRow();
  if (last < 2) return { ok: true, rows: [] };
  const cols = sheet.getLastColumn();
  const headers = sheet.getRange(1, 1, 1, cols).getValues()[0].map(String);
  const start = Math.max(2, last - n + 1);
  const data = sheet.getRange(start, 1, last - start + 1, cols).getDisplayValues();
  // Sheets stores the date column as real dates and displays them per locale;
  // send them back as yyyy-MM-dd so the app can chart them.
  const di = headers.indexOf('date');
  if (di !== -1) {
    const raw = sheet.getRange(start, di + 1, last - start + 1, 1).getValues();
    raw.forEach(function (r, i) { data[i][di] = isoDate_(r[0]); });
  }
  const rows = data.map(function (r) {
    const o = {};
    headers.forEach(function (h, i) { o[h] = r[i]; });
    return o;
  }).reverse();
  return { ok: true, rows: rows };
}

function isoDate_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  }
  return String(v);
}

/** Run once to turn on the daily reminder email. Run again after changing REMINDER_HOUR. */
function enableReminder() {
  disableReminder();
  ScriptApp.newTrigger('dailyReminder').timeBased().everyDays(1).atHour(REMINDER_HOUR)
    .inTimezone(SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone()).create();
}

function disableReminder() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'dailyReminder') ScriptApp.deleteTrigger(t);
  });
}

/** Emails you only if today has no entry yet. */
function dailyReminder() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = getSheet_();
  const today = Utilities.formatDate(new Date(), ss.getSpreadsheetTimeZone(), 'yyyy-MM-dd');
  const last = sheet.getLastRow();
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(String);
  const di = headers.indexOf('date');
  if (last > 1 && di !== -1) {
    const start = Math.max(2, last - 49);
    const dates = sheet.getRange(start, di + 1, last - start + 1, 1).getValues();
    for (let i = 0; i < dates.length; i++) {
      if (isoDate_(dates[i][0]) === today) return;
    }
  }
  MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Day Log: no entry yet today',
    'Nothing logged for ' + today + '.' + (APP_URL ? '\n\n' + APP_URL : ''));
}

/** Text that starts like a formula is stored as literal text. */
function clean_(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
