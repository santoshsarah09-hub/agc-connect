/**
 * AGC Connect Hub — backend (Google Apps Script)
 *
 * Runs as YOU, so everything lives in YOUR Google Drive:
 *   My Drive / Executive Assistant Workspace / AGC Connect /
 *       AGC Connect - Hub Data          (Google Sheet: announcements, songs, events, fellowship board, leaders)
 *       Leader Resources /              (put documents here; leaders see them in the app)
 *
 * First-time setup: run setup() once (see SETUP.md).
 * Separate from the Prayer Chain script, so the Prayer Chain keeps working untouched.
 */

var CONFIG = {
  TZ: 'America/Chicago',
  ROOT_FOLDER: 'Executive Assistant Workspace',
  APP_FOLDER: 'AGC Connect',
  RES_FOLDER: 'Leader Resources',
  DATA_NAME: 'AGC Connect - Hub Data',
  TOKEN_SECONDS: 21600,        // a leader stays signed in for 6 hours (the most Google's cache allows)
  MAX_FAILS: 5,                // wrong PINs allowed per leader ...
  LOCK_SECONDS: 900,           // ... before that leader is locked for 15 minutes
  BOARD_PER_HOUR: 5,           // fellowship posts one phone may make per hour
  BOARD_ALL_PER_HOUR: 40,      // fellowship posts from everyone together per hour (stops fake-phone spam)
  PROG_PER_DEVICE_HOUR: 120,   // progress updates one phone may send per hour
  FAM_PER_DEVICE_HOUR: 10,     // family registrations one phone may send per hour
  FAM_ALL_PER_HOUR: 100,       // family registrations from everyone together per hour
  PROG_ALL_PER_HOUR: 1500,     // progress updates from everyone together per hour
  BOARD_KEEP: 60,              // newest posts shown
  FEED_CACHE_SECONDS: 20,
  KEEP_PROGRESS_DAYS: 400,     // monthly cleanup deletes child progress rows older than this
  KEEP_BOARD_DAYS: 180,        // Fellowship posts
  KEEP_ASG_DAYS: 400,          // assignments (by due date)
  KEEP_EVENTS_DAYS: 400,       // events (by date)
  KEEP_ANN_DAYS: 400,          // announcements (pinned ones stay)
  KEEP_WEEKLY_DAYS: 800,       // old weekly verses/lessons (the newest per group always stays)
  ALERTS: true,                // email the owner when a leader posts something (set false to turn off)
  ALERTS_PER_WINDOW: 15,       // most alert emails in any 6 hours, so a mistake can never flood the inbox
  APP_URL: 'https://santoshsarah09-hub.github.io/agc-connect/',
  STALE_POST_DAYS: 14          // the monthly email warns when a group has no new weekly verse/lesson for this long
};

var H = {
  leaders: ['id', 'name', 'role', 'areas', 'salt', 'pinHash', 'active', 'created'],
  ann: ['id', 'scope', 'titleEn', 'titleNe', 'bodyEn', 'bodyNe', 'link', 'pinned', 'created', 'by'],
  songs: ['id', 'titleNe', 'titleEn', 'category', 'link', 'audio', 'songKey', 'created', 'by'],
  events: ['id', 'date', 'time', 'minutes', 'titleEn', 'titleNe', 'place', 'link', 'notes', 'area', 'created', 'by'],
  board: ['id', 'name', 'text', 'status', 'created', 'deviceId'],
  lboard: ['id', 'area', 'text', 'by', 'created'],
  res: ['id', 'title', 'desc', 'category', 'url', 'created', 'by'],
  asg: ['id', 'grp', 'title', 'titleNe', 'detail', 'detailNe', 'due', 'ref', 'created', 'by'],
  prog: ['id', 'grp', 'name', 'week', 'stars', 'learned', 'steps', 'games', 'hwDone', 'hwTotal', 'updated', 'deviceId'],
  weekly: ['id', 'grp', 'verse', 'verseEn', 'verseNe', 'lessonEn', 'lessonNe', 'created', 'by'],
  fam: ['id', 'grp', 'childFirst', 'lastInitial', 'parentEmail', 'parentPhone', 'consent', 'created', 'updated', 'deviceId']
};
var AREAS = ['kids', 'youth', 'worship'];     // what a leader can be given access to
var RES_SUBFOLDERS = ['All Leaders', 'Kids', 'Youth', 'Worship'];
var SHEETS = { leaders: 'Leaders', ann: 'Announcements', songs: 'Songs', events: 'Events', board: 'Fellowship', lboard: 'LeaderBoard', res: 'Resources', asg: 'Assignments', prog: 'Progress', weekly: 'Weekly', fam: 'Families' };

/* ---------------------------------------------------------------- setup */

function setup() {
  var props = PropertiesService.getScriptProperties();
  var root = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.ROOT_FOLDER);
  var app = getOrCreateFolder_(root, CONFIG.APP_FOLDER);
  var resFolder = getOrCreateFolder_(app, CONFIG.RES_FOLDER);
  RES_SUBFOLDERS.forEach(function (n) { getOrCreateFolder_(resFolder, n); });
  if (!props.getProperty('SHEET_ID')) {
    var ss = SpreadsheetApp.create(CONFIG.DATA_NAME);
    DriveApp.getFileById(ss.getId()).moveTo(app);
    var first = ss.getSheets()[0];
    first.setName(SHEETS.leaders); prepSheet_(first, H.leaders);
    Object.keys(SHEETS).forEach(function (k) { if (k !== 'leaders') ensureSheet_(ss, SHEETS[k], H[k]); });
    props.setProperty('SHEET_ID', ss.getId());
  } else {
    var ss2 = SpreadsheetApp.openById(props.getProperty('SHEET_ID'));
    Object.keys(SHEETS).forEach(function (k) { ensureSheet_(ss2, SHEETS[k], H[k]); });
  }
  if (!props.getProperty('ADMIN_PIN')) {
    var pin = String(Math.floor(100000 + Math.random() * 900000));
    props.setProperty('ADMIN_PIN', pin);
    Logger.log('YOUR ADMIN PIN IS: ' + pin + '  (change it any time in Project Settings > Script properties > ADMIN_PIN)');
  } else {
    Logger.log('Admin PIN already set (see Project Settings > Script properties).');
  }
  if (!props.getProperty('ADMIN_NAME')) props.setProperty('ADMIN_NAME', 'Admin');
  Logger.log('Setup finished. Data sheet: ' + SpreadsheetApp.openById(props.getProperty('SHEET_ID')).getUrl());
}

function prepSheet_(sheet, headers) {
  sheet.getRange(1, 1, sheet.getMaxRows(), Math.max(sheet.getMaxColumns(), headers.length)).setNumberFormat('@');
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
}
function ensureSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); prepSheet_(sh, headers); }
  return sh;
}
function getOrCreateFolder_(parent, name) {
  var it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}
function sheets_() {
  var id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('Run setup() first.');
  var ss = SpreadsheetApp.openById(id), o = {};
  Object.keys(SHEETS).forEach(function (k) { o[k] = ensureSheet_(ss, SHEETS[k], H[k]); });
  return o;
}

/* ------------------------------------------------------------ web entry */

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if (p.action === 'hub') return json_(getFeed_());
    if (p.action === 'calendar') return json_(churchCalendar_());
    return json_({ ok: true, app: 'AGC Connect Hub' });
  } catch (err) { return json_({ error: String(err.message || err) }); }
}

/* ------------------------------------------------ church calendar (read only) */

// The app's Calendar tab reads the public AGC Google Calendar through this. Private events are left out.
// The first time after you deploy this, Google asks you to allow the hub to read your calendars.
var CHURCH_CAL_ID = 'agchurch4e@gmail.com';
// Run this once from the editor (pick allowCalendar, then Run) so Google asks you to let the hub read the church calendar.
function allowCalendar() { var c = CalendarApp.getCalendarById(CHURCH_CAL_ID); Logger.log(c ? 'Church calendar found: ' + c.getName() : 'Church calendar not found'); }
function churchCalendar_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('churchcal');
  if (hit) return JSON.parse(hit);
  var cal = CalendarApp.getCalendarById(CHURCH_CAL_ID);
  if (!cal) return { ok: false, error: 'Church calendar not found' };
  var tz = 'America/Chicago', now = new Date(), from = new Date(now.getTime() - 864e5), to = new Date(now.getTime() + 120 * 864e5);
  var events = cal.getEvents(from, to).filter(function (ev) {
    var vis = ev.getVisibility();
    return vis !== CalendarApp.Visibility.PRIVATE && vis !== CalendarApp.Visibility.CONFIDENTIAL;
  }).map(function (ev) {
    var all = ev.isAllDayEvent(), s = ev.getStartTime(), e = ev.getEndTime(), title = String(ev.getTitle() || '').trim();
    var notes = String(ev.getDescription() || '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
    var m = notes.match(/https:\/\/[^\s"<>]*zoom\.us\/[^\s"<>]+/) || notes.match(/https:\/\/[^\s"<>]+/);
    return { date: Utilities.formatDate(s, tz, 'yyyy-MM-dd'), start: all ? '' : Utilities.formatDate(s, tz, 'HH:mm'), end: all ? '' : Utilities.formatDate(e, tz, 'HH:mm'),
      allDay: all, title: title, place: String(ev.getLocation() || ''), notes: notes.slice(0, 300), link: m ? m[0] : '', off: /^(no|cancel+ed)\b/i.test(title) };
  });
  var out = { ok: true, events: events, updated: new Date().toISOString() };
  try { cache.put('churchcal', JSON.stringify(out), 900); } catch (x) { /* too big to cache */ }
  return out;
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    var body = JSON.parse(e.postData.contents);
    var fn = ACTIONS[body.action];
    if (!fn) throw new Error('Unknown action');
    lock.waitLock(15000);
    var res = fn(body);
    notify_(body, res);
    if (['progSend', 'progForget', 'famRegister', 'famForget'].indexOf(body.action) < 0) dropFeedCache_();
    return json_(res);
  } catch (err) {
    var msg = String(err.message || err);
    if (/lock/i.test(msg) && !/PIN|locked/i.test(msg)) msg = 'The server is busy right now. Please try again in a moment.';
    return json_({ error: msg });
  } finally {
    try { lock.releaseLock(); } catch (x) { /* not held */ }
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* -------------------------------------------------------------- helpers */

function rows_(sheet) {
  var v = sheet.getDataRange().getValues();
  if (!v.length) return [];
  var head = v[0].map(String), tz = CONFIG.TZ;
  var fmt = head.map(function (h) { return h === 'date' ? 'yyyy-MM-dd' : h === 'time' ? 'HH:mm' : null; });
  var out = [];
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][0]) === '') continue;
    var o = { row: i + 1 };
    head.forEach(function (h, c) {
      var x = v[i][c];
      if (x instanceof Date) x = fmt[c] ? Utilities.formatDate(x, tz, fmt[c]) : x.toISOString();
      o[h] = x === undefined || x === null ? '' : String(x);
    });
    out.push(o);
  }
  return out;
}
function appendObj_(sheet, headers, obj) {
  var r = sheet.getLastRow() + 1, rng = sheet.getRange(r, 1, 1, headers.length);
  rng.setNumberFormat('@');
  rng.setValues([headers.map(function (h) { return String(obj[h] === undefined ? '' : obj[h]); })]);
}
function writeObj_(sheet, headers, row, obj) {
  var rng = sheet.getRange(row, 1, 1, headers.length);
  rng.setNumberFormat('@');
  rng.setValues([headers.map(function (h) { return String(obj[h] === undefined ? '' : obj[h]); })]);
}
function findById_(sheet, id) {
  var all = rows_(sheet);
  for (var i = 0; i < all.length; i++) if (all[i].id === String(id)) return all[i];
  return null;
}
function newId_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 10); }
function nowIso_() { return new Date().toISOString(); }

// Text from outside is never trusted: control characters removed, never starts like a spreadsheet formula.
function txt_(s, max) {
  s = String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/<[^>]*>/g, ' ').trim();
  s = s.replace(/^[=+\-@]+/, '');
  return Array.from(s).slice(0, max || 500).join('');
}
function firstName_(raw) {
  var s = txt_(raw, 40).replace(/[<>&"'`\\]/g, ' ').trim().split(/\s+/)[0] || '';
  s = Array.from(s).slice(0, 20).join('');
  if (!s) throw new Error('Please enter your first name.');
  return s;
}
function link_(raw) {
  var s = String(raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\/[^\s<>"']+$/i.test(s)) throw new Error('A link must start with http:// or https://');
  return s.slice(0, 500);
}
function noLinks_(s) { return String(s).replace(/(https?:\/\/|www\.)\S+/gi, '[link removed]'); }
function dateOk_(d) { return /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')); }
function timeOk_(t) { return t === '' || /^([01]\d|2[0-3]):[0-5]\d$/.test(String(t || '')); }

/* ---------------------------------------------------------- PIN + tokens */

function hex_(bytes) {
  return bytes.map(function (b) { var h = (b < 0 ? b + 256 : b).toString(16); return h.length < 2 ? '0' + h : h; }).join('');
}
function hashPin_(salt, pin) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + ':' + String(pin), Utilities.Charset.UTF_8));
}
function newPin_() { return String(Math.floor(100000 + Math.random() * 900000)); }

function failKey_(id) { return 'fail:' + id; }
function login_(b) {
  var cache = CacheService.getScriptCache(), props = PropertiesService.getScriptProperties();
  var id = String(b.leader || ''), pin = String(b.pin || '').trim();
  if (!id || !pin) throw new Error('Choose your name and type your PIN.');
  if (Number(cache.get(failKey_(id))) >= CONFIG.MAX_FAILS) throw new Error('Too many wrong PINs. This sign-in is locked for 15 minutes.');
  var who = null;
  if (id === 'admin') {
    var real = props.getProperty('ADMIN_PIN');
    if (real && pin === real) who = { id: 'admin', name: props.getProperty('ADMIN_NAME') || 'Admin', role: 'Admin', admin: true, areas: AREAS.slice() };
  } else {
    var row = findById_(sheets_().leaders, id);
    if (row && row.active === 'yes' && hashPin_(row.salt, pin) === row.pinHash) who = { id: row.id, name: row.name, role: row.role, admin: false, areas: areasOf_(row) };
  }
  if (!who) {
    cache.put(failKey_(id), String((Number(cache.get(failKey_(id))) || 0) + 1), CONFIG.LOCK_SECONDS);
    throw new Error('That name and PIN do not match.');
  }
  cache.put(failKey_(id), '0', CONFIG.LOCK_SECONDS);
  var token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
  cache.put('tok:' + token, JSON.stringify(who), CONFIG.TOKEN_SECONDS);
  return { ok: true, token: token, name: who.name, role: who.role, admin: who.admin, areas: who.areas };
}
function who_(b) {
  var raw = CacheService.getScriptCache().get('tok:' + String(b.token || ''));
  if (!raw) throw new Error('Please sign in again.');
  var w = JSON.parse(raw);
  if (w.id !== 'admin') {                       // a removed leader loses access at once
    var row = findById_(sheets_().leaders, w.id);
    if (!row || row.active !== 'yes') throw new Error('Please sign in again.');
    w.areas = areasOf_(row);                    // access changes apply at once
  } else { w.areas = AREAS.slice(); }
  return w;
}
function areasOf_(row) { return String(row.areas || '').split(',').map(function (x) { return x.trim(); }).filter(function (x) { return AREAS.indexOf(x) >= 0; }); }
function cleanAreas_(list) {
  if (!Array.isArray(list)) list = String(list || '').split(',');
  var out = [];
  list.forEach(function (x) { x = String(x).trim().toLowerCase(); if (AREAS.indexOf(x) >= 0 && out.indexOf(x) < 0) out.push(x); });
  return out;
}
// area: 'all' = admin only; 'leaders' = every signed-in leader; kids / youth / worship = leaders given that area (admin has all)
function can_(w, area) {
  if (w.admin) return true;
  if (area === 'all') return false;
  if (area === 'leaders') return true;
  return w.areas.indexOf(area) >= 0;
}
function need_(w, area) { if (!can_(w, area)) throw new Error('You do not have access to do that. Ask the pastor.'); }
function catKey_(cat) {
  var first = String(cat || '').split(' / ')[0].trim().toLowerCase();
  return (first === '' || first === 'all leaders') ? 'leaders' : (AREAS.indexOf(first) >= 0 ? first : 'private');
}
function seesCat_(w, cat) { var k = catKey_(cat); return w.admin || k === 'leaders' || (k !== 'private' && w.areas.indexOf(k) >= 0); }
function admin_(b) { var w = who_(b); if (!w.admin) throw new Error('Only the admin can do that.'); return w; }

/* ------------------------------------------------------------ public feed */

function dropFeedCache_() { try { CacheService.getScriptCache().remove('feed'); } catch (e) { /* optimization only */ } }

/* ------------------------------------------ preaching calendar (follows your Drive document) */
// Reads the Google Docs named like "2026 Preaching Calendar" or "2027 Preaching & Teaching Calendar" and shares each Sunday's title and Scripture on the Home page.
// Two layouts are understood:
//   2026 style: one row per month (Month | Theme | ... | "Wk 1: Title (Ref)" lines). Week 1 to 4 means the 1st to 4th Sunday (a 5th Sunday has no entry).
//   2027 style: one row per week (Wk | Wednesday | Sunday "Jan 3" | Title | Scripture | Notes), with the month heading ("January — New Creation (EXALT)") just above each table.
// This year's and next year's documents are both read, so the last days of December can already show the first Sunday of January.
var MONTHS_ = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function nthSunday_(year, month, n) {
  var first = (7 - new Date(Date.UTC(year, month - 1, 1)).getUTCDay()) % 7 + 1, day = first + (n - 1) * 7;
  if (n < 1 || day > new Date(Date.UTC(year, month, 0)).getUTCDate()) return '';
  return year + '-' + (month < 10 ? '0' : '') + month + '-' + (day < 10 ? '0' : '') + day;
}
function monthNum_(s) { return MONTHS_[String(s || '').replace(/[^A-Za-z]/g, '').slice(0, 3).toLowerCase()] || 0; }
function cleanTitle_(s) { return txt_(String(s || '').replace(/\\/g, '').replace(/\[[^\]\n]*\]/g, ' ').replace(/\s+/g, ' '), 100); }
function themeFromHeading_(h) {
  var m = /^\s*([A-Za-z]+)\s*[\u2014\u2013-]+\s*([^(\u00b7\n]+)/.exec(String(h || ''));
  return m && monthNum_(m[1]) ? txt_(m[2], 80) : '';
}
// rows: arrays of cell texts; heads (optional): the heading just above the table each row came from.
function parsePreaching_(rows, year, heads) {
  var out = [], weekly = null;
  rows.forEach(function (c, i) {
    var lower = c.map(function (x) { return String(x || '').replace(/[*\\]/g, '').trim().toLowerCase(); });
    if (lower.indexOf('sunday') >= 0 && lower.indexOf('scripture') >= 0) { weekly = { sun: lower.indexOf('sunday'), title: lower.indexOf('title'), ref: lower.indexOf('scripture') }; return; }
    if (weekly && c.length > weekly.ref) {
      var sd = /([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})/.exec(String(c[weekly.sun] || '')), mo = sd ? monthNum_(sd[1]) : 0;
      if (!mo) return;
      var day = Number(sd[2]), d = year + '-' + (mo < 10 ? '0' : '') + mo + '-' + (day < 10 ? '0' : '') + day;
      var title = cleanTitle_(c[weekly.title]), ref = txt_(String(c[weekly.ref] || '').replace(/\s+/g, ' '), 40);
      if (title && ref && new Date(d + 'T12:00:00Z').getUTCDay() === 0) out.push({ date: d, month: mo, theme: themeFromHeading_(heads && heads[i]), title: title, ref: ref });
      return;
    }
    var m = monthNum_(c[0]);
    if (!m || c.length < 2) return;
    var theme = txt_(c[1], 80), text = String(c[c.length - 1] || ''), re = /Wk\s*(\d)\s*:\s*([^\n(]+?)\s*\(([^)\n]+)\)/g, x;
    while ((x = re.exec(text))) {
      var dd = nthSunday_(year, m, Number(x[1]));
      if (dd) out.push({ date: dd, month: m, theme: theme, title: txt_(x[2], 100), ref: txt_(x[3], 40) });
    }
  });
  return out;
}
function findPreachingFile_(year) {
  var it = DriveApp.searchFiles("title contains 'Preaching' and title contains 'Cal' and mimeType = 'application/vnd.google-apps.document' and trashed = false"), best = null;
  while (it.hasNext()) { var f = it.next(), n = f.getName(); if (n.indexOf(String(year)) >= 0 && /preaching/i.test(n) && /cal/i.test(n) && (!best || f.getLastUpdated() > best.getLastUpdated())) best = f; }
  return best;
}
// Reads every table of a document, remembering the heading just above each table.
function readPreachingDoc_(id, year) {
  var body = DocumentApp.openById(id).getBody(), rows = [], heads = [];
  var add = function (t, head) { for (var r = 0; r < t.getNumRows(); r++) { var row = t.getRow(r), cells = []; for (var c = 0; c < row.getNumCells(); c++) cells.push(row.getCell(c).getText()); rows.push(cells); heads.push(head); } };
  if (typeof body.getNumChildren === 'function') {
    var head = '';
    for (var i = 0; i < body.getNumChildren(); i++) {
      var el = body.getChild(i), type = String(el.getType());
      if (type === 'TABLE') add(el.asTable(), head);
      else if (type === 'PARAGRAPH') { var tx = el.asParagraph().getText(); if (themeFromHeading_(tx)) head = tx; }
    }
  } else body.getTables().forEach(function (t) { add(t, ''); });
  return parsePreaching_(rows, year, heads);
}
function preachingFromDrive_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('preach');
  if (hit) return JSON.parse(hit);
  var out = [];
  try {
    var year = Number(Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy')), seen = {};
    [year, year + 1].forEach(function (y) {
      var f = findPreachingFile_(y);
      if (!f) return;
      try { readPreachingDoc_(f.getId(), y).forEach(function (w) { if (!seen[w.date]) { seen[w.date] = 1; out.push(w); } }); } catch (e) { /* skip this document */ }
    });
    out.sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; });
  } catch (e) { out = []; }
  try { cache.put('preach', JSON.stringify(out), out.length ? 21600 : 600); } catch (e) { /* ignore */ }
  return out;
}
// Run this once from the editor to approve the new permission and to see what the Hub found.
function checkPreachingCalendar() {
  cacheClearPreach_();
  var list = preachingFromDrive_();
  Logger.log(list.length ? 'Found ' + list.length + ' Sundays in your preaching calendar. First: ' + list[0].date + ' ' + list[0].title + ' (' + list[0].ref + ')' : 'No preaching calendar found. Check that a Google Doc with "Preaching", "Calendar" and this year in its name is in your Drive.');
}
function cacheClearPreach_() { try { CacheService.getScriptCache().remove('preach'); CacheService.getScriptCache().remove('feed'); } catch (e) { /* ignore */ } }

function getFeed_() {
  var cache = CacheService.getScriptCache(), hit = cache.get('feed');
  if (hit) return JSON.parse(hit);
  var S = sheets_(), today = Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy-MM-dd');
  var ann = rows_(S.ann).filter(function (r) { return r.scope !== 'leaders'; }).map(annOut_);
  ann.sort(function (a, b) { return (b.pinned - a.pinned) || (a.created < b.created ? 1 : -1); });
  var songs = rows_(S.songs).map(function (r) { return { id: r.id, ne: r.titleNe, en: r.titleEn, cat: r.category, link: r.link, audio: r.audio, key: r.songKey }; });
  var events = rows_(S.events).filter(function (r) { return r.date >= addDays_(today, -1); }).map(function (r) {
    return { id: r.id, date: r.date, time: r.time, minutes: Number(r.minutes) || 60, en: r.titleEn, ne: r.titleNe, place: r.place, link: r.link, notes: r.notes, area: r.area || 'all', created: r.created };
  });
  events.sort(function (a, b) { return (a.date + a.time) < (b.date + b.time) ? -1 : 1; });
  var board = rows_(S.board).filter(function (r) { return r.status === 'ok'; }).map(function (r) { return { id: r.id, name: r.name, text: r.text, created: r.created }; });
  board.sort(function (a, b) { return a.created < b.created ? 1 : -1; });
  var leaders = rows_(S.leaders).filter(function (r) { return r.active === 'yes'; }).map(function (r) { return { id: r.id, name: r.name, role: r.role }; });
  leaders.unshift({ id: 'admin', name: PropertiesService.getScriptProperties().getProperty('ADMIN_NAME') || 'Admin', role: 'Admin' });
  var asg = rows_(S.asg).filter(function (r) { return r.due === '' || String(r.due) >= addDays_(today, -30); }).map(function (r) { return { id: r.id, group: r.grp, title: r.title, title_ne: r.titleNe, detail: r.detail, detail_ne: r.detailNe, due: r.due, ref: r.ref }; });
  var weekly = {};
  rows_(S.weekly).sort(function (a, c) { return a.created < c.created ? -1 : 1; }).forEach(function (r) { weekly[r.grp] = { id: r.id, verse: r.verse, verseEn: r.verseEn, verseNe: r.verseNe, lessonEn: r.lessonEn, lessonNe: r.lessonNe, created: r.created, by: r.by }; });
  var out = { ok: true, weekly: weekly, assignments: asg, announcements: ann, songs: songs, events: events, board: board.slice(0, CONFIG.BOARD_KEEP), leaders: leaders, preaching: preachingFromDrive_(), now: nowIso_() };
  try { cache.put('feed', JSON.stringify(out), CONFIG.FEED_CACHE_SECONDS); } catch (e) { /* too big to cache */ }
  return out;
}
function annOut_(r) {
  return { id: r.id, scope: r.scope, en: r.titleEn, ne: r.titleNe, bodyEn: r.bodyEn, bodyNe: r.bodyNe, link: r.link, pinned: r.pinned === 'yes' ? 1 : 0, created: r.created, by: r.by };
}
function addDays_(dateStr, n) {
  var p = dateStr.split('-').map(Number), d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + n));
  return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
}

/* ------------------------------------------------- fellowship (everyone) */

function boardPost_(b) {
  var name = firstName_(b.name), text = noLinks_(txt_(b.text, 280));
  var device = txt_(b.deviceId, 40);
  if (!text) throw new Error('Please type a message.');
  if (!device) throw new Error('Missing device.');
  var cache = CacheService.getScriptCache(), k = 'bp:' + device, n = Number(cache.get(k)) || 0;
  if (n >= CONFIG.BOARD_PER_HOUR) throw new Error('You have posted a lot in the last hour. Please try again later.');
  var gk = 'bp:all:' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMddHH'), g = Number(cache.get(gk)) || 0;
  if (g >= CONFIG.BOARD_ALL_PER_HOUR) throw new Error('The board is very busy right now. Please try again in a little while.');
  cache.put(gk, String(g + 1), 3600);
  cache.put(k, String(n + 1), 3600);
  appendObj_(sheets_().board, H.board, { id: newId_(), name: name, text: text, status: 'ok', created: nowIso_(), deviceId: device });
  return { ok: true };
}
function boardReport_(b) {
  var S = sheets_(), r = findById_(S.board, b.id);
  if (r && r.status === 'ok') { r.status = 'reported'; writeObj_(S.board, H.board, r.row, r); }
  return { ok: true };
}

/* ----------------------------------------------------- leaders: content */

function leaderData_(b) {
  var w = who_(b), S = sheets_();
  var ann = rows_(S.ann).filter(function (r) { return r.scope === 'all' || r.scope === 'leaders' || can_(w, r.scope); }).map(function (r) { var o = annOut_(r); o.canEdit = can_(w, r.scope); return o; });
  ann.sort(function (a, c) { return a.created < c.created ? 1 : -1; });
  var lb = rows_(S.lboard).filter(function (r) { return (r.area || 'leaders') === 'leaders' || can_(w, r.area); }).map(function (r) { return { id: r.id, area: r.area || 'leaders', text: r.text, by: r.by, created: r.created }; });
  lb.sort(function (a, c) { return a.created < c.created ? 1 : -1; });
  var res = rows_(S.res).filter(function (r) { return seesCat_(w, r.category); }).map(function (r) { return { id: r.id, title: r.title, desc: r.desc, cat: r.category, url: r.url, by: r.by }; });
  var flagged = rows_(S.board).filter(function (r) { return r.status !== 'ok'; }).map(function (r) { return { id: r.id, name: r.name, text: r.text, status: r.status, created: r.created }; });
  var team = w.admin ? rows_(S.leaders).map(function (r) { return { id: r.id, name: r.name, role: r.role, areas: areasOf_(r), active: r.active === 'yes' }; }) : [];
  return { ok: true, me: { name: w.name, role: w.role, admin: w.admin, areas: w.areas }, announcements: ann.slice(0, 80), lboard: lb.slice(0, 80), resources: res, files: driveFiles_(w), flagged: flagged, team: team };
}

function driveFiles_(w) {
  try {
    var props = PropertiesService.getScriptProperties(), id = props.getProperty('RES_FOLDER_ID');
    var folder;
    if (id) folder = DriveApp.getFolderById(id);
    else {
      var root = getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.ROOT_FOLDER);
      folder = getOrCreateFolder_(getOrCreateFolder_(root, CONFIG.APP_FOLDER), CONFIG.RES_FOLDER);
      props.setProperty('RES_FOLDER_ID', folder.getId());
    }
    var out = [];
    collect_(folder, '', out, 0);
    out = out.filter(function (f) { return seesCat_(w, f.cat); });
    out.sort(function (a, b) { return a.updated < b.updated ? 1 : -1; });
    return out.slice(0, 200);
  } catch (e) { Logger.log("driveFiles_ failed: " + e); return []; }
}
function collect_(folder, cat, out, depth) {
  var files = folder.getFiles();
  while (files.hasNext() && out.length < 300) {
    var f = files.next();
    out.push({ name: f.getName(), url: f.getUrl(), type: String(f.getMimeType()).split('/').pop().slice(0, 30), updated: f.getLastUpdated().toISOString(), cat: cat });
  }
  if (depth >= 2) return;
  var subs = folder.getFolders();
  while (subs.hasNext()) { var s = subs.next(); collect_(s, cat ? cat + ' / ' + s.getName() : s.getName(), out, depth + 1); }
}

function annSave_(b) {
  var w = who_(b), S = sheets_();
  var scope = ['all', 'leaders', 'worship', 'kids', 'youth'].indexOf(b.scope) >= 0 ? b.scope : 'all';
  need_(w, scope);
  var o = { scope: scope, titleEn: txt_(b.titleEn, 120), titleNe: txt_(b.titleNe, 120), bodyEn: txt_(b.bodyEn, 1000), bodyNe: txt_(b.bodyNe, 1000), link: link_(b.link), pinned: b.pinned ? 'yes' : 'no' };
  if (!o.titleEn && !o.titleNe) throw new Error('Please type a title.');
  var ex = b.id ? findById_(S.ann, b.id) : null;
  if (ex) { need_(w, ex.scope); o.id = ex.id; o.created = ex.created; o.by = ex.by; writeObj_(S.ann, H.ann, ex.row, o); return { ok: true, id: ex.id }; }
  o.id = newId_(); o.created = nowIso_(); o.by = w.name;
  appendObj_(S.ann, H.ann, o);
  return { ok: true, id: o.id };
}
function deleteRow_(key, b) {
  var w = who_(b), S = sheets_(), r = findById_(S[key], b.id);
  if (!r) return { ok: true };
  var area = key === 'ann' ? r.scope : key === 'songs' ? 'worship' : key === 'events' ? (r.area || 'all') : 'all';
  need_(w, area);
  S[key].deleteRow(r.row);
  return { ok: true };
}
function asgSave_(b) {
  var w = who_(b), S = sheets_();
  var grp = b.group === 'youth' ? 'youth' : 'kids';
  need_(w, grp);
  var o = { grp: grp, title: txt_(b.title, 80), titleNe: txt_(b.titleNe, 80), detail: txt_(b.detail, 300), detailNe: txt_(b.detailNe, 300), due: b.due ? String(b.due) : '', ref: txt_(b.ref, 60) };
  if (!o.title && !o.titleNe) throw new Error('Please type a title.');
  if (o.due && !dateOk_(o.due)) throw new Error('Please choose a valid due date.');
  o.id = newId_(); o.created = nowIso_(); o.by = w.name;
  appendObj_(S.asg, H.asg, o);
  return { ok: true, id: o.id };
}
function asgDelete_(b) {
  var w = who_(b), S = sheets_(), r = findById_(S.asg, b.id);
  if (!r) return { ok: true };
  need_(w, r.grp === 'youth' ? 'youth' : 'kids');
  S.asg.deleteRow(r.row);
  return { ok: true };
}
function numIn_(x, max) { x = Math.floor(Number(x)); return isFinite(x) && x > 0 ? Math.min(x, max) : 0; }
function progSend_(b) {
  var grp = b.group === 'youth' ? 'youth' : 'kids', cid = txt_(b.childId, 40).replace(/[^A-Za-z0-9_-]/g, ''), device = txt_(b.deviceId, 40);
  var name = firstName_(b.name), week = String(b.week || '');
  if (!cid || !device || !name) throw new Error('Missing details.');
  if (!dateOk_(week)) throw new Error('Bad week.');
  var cache = CacheService.getScriptCache(), dk = 'pg:' + device, n = Number(cache.get(dk)) || 0;
  var ak = 'pg:all:' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMddHH'), a = Number(cache.get(ak)) || 0;
  if (n >= CONFIG.PROG_PER_DEVICE_HOUR || a >= CONFIG.PROG_ALL_PER_HOUR) throw new Error('Too many updates. Try again later.');
  cache.put(dk, String(n + 1), 3600); cache.put(ak, String(a + 1), 3600);
  var S = sheets_(), id = cid + '|' + week, ex = findById_(S.prog, id);
  var o = { id: id, grp: grp, name: name, week: week, stars: numIn_(b.stars, 9999), learned: numIn_(b.learned, 999), steps: numIn_(b.steps, 999), games: numIn_(b.games, 999), hwDone: numIn_(b.hwDone, 999), hwTotal: numIn_(b.hwTotal, 999), updated: nowIso_(), deviceId: device };
  if (ex) { if (ex.deviceId !== device) throw new Error('Not allowed.'); writeObj_(S.prog, H.prog, ex.row, o); } else appendObj_(S.prog, H.prog, o);
  return { ok: true };
}
function progForget_(b) {
  var cid = txt_(b.childId, 40).replace(/[^A-Za-z0-9_-]/g, ''), device = txt_(b.deviceId, 40);
  if (!cid || !device) throw new Error('Missing details.');
  var S = sheets_(), all = rows_(S.prog), del = 0;
  for (var i = all.length - 1; i >= 0; i--) if (all[i].deviceId === device && all[i].id.indexOf(cid + '|') === 0) { S.prog.deleteRow(all[i].row); del++; }
  return { ok: true, removed: del };
}
function progList_(b) {
  var w = who_(b), S = sheets_(), grp = b.group === 'youth' ? 'youth' : 'kids';
  need_(w, grp);
  var today = Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy-MM-dd'), min = addDays_(today, -63);
  var out = rows_(S.prog).filter(function (r) { return r.grp === grp && r.week >= min; }).map(function (r) {
    return { cid: r.id.split('|')[0], name: r.name, week: r.week, stars: Number(r.stars) || 0, learned: Number(r.learned) || 0, steps: Number(r.steps) || 0, games: Number(r.games) || 0, hwDone: Number(r.hwDone) || 0, hwTotal: Number(r.hwTotal) || 0, updated: r.updated };
  });
  return { ok: true, rows: out };
}
function progRemove_(b) {
  var w = who_(b), S = sheets_(), grp = b.group === 'youth' ? 'youth' : 'kids', cid = String(b.cid || '').replace(/[^A-Za-z0-9_-]/g, '');
  need_(w, grp);
  if (!cid) throw new Error('Missing child.');
  var all = rows_(S.prog);
  for (var i = all.length - 1; i >= 0; i--) if (all[i].grp === grp && all[i].id.indexOf(cid + '|') === 0) S.prog.deleteRow(all[i].row);
  return { ok: true };
}
function weeklySave_(b) {
  var w = who_(b), S = sheets_(), grp = b.group === 'youth' ? 'youth' : 'kids';
  need_(w, grp);
  var o = { grp: grp, verse: txt_(b.verse, 60), verseEn: txt_(b.verseEn, 800), verseNe: txt_(b.verseNe, 800), lessonEn: txt_(b.lessonEn, 3000), lessonNe: txt_(b.lessonNe, 3000) };
  if (!o.verse && !o.lessonEn && !o.lessonNe) throw new Error('Please type a verse or a lesson.');
  o.id = newId_(); o.created = nowIso_(); o.by = w.name;
  appendObj_(S.weekly, H.weekly, o);
  return { ok: true, id: o.id };
}
function songSave_(b) {
  var w = who_(b), S = sheets_();
  need_(w, 'worship');
  var o = { titleNe: txt_(b.titleNe, 120), titleEn: txt_(b.titleEn, 120), category: txt_(b.category, 40), link: link_(b.link), audio: link_(b.audio), songKey: txt_(b.songKey, 10) };
  if (!o.titleNe && !o.titleEn) throw new Error('Please type the song name.');
  var ex = b.id ? findById_(S.songs, b.id) : null;
  if (ex) { o.id = ex.id; o.created = ex.created; o.by = ex.by; writeObj_(S.songs, H.songs, ex.row, o); return { ok: true, id: ex.id }; }
  o.id = newId_(); o.created = nowIso_(); o.by = w.name;
  appendObj_(S.songs, H.songs, o);
  return { ok: true, id: o.id };
}
function eventSave_(b) {
  var w = who_(b), S = sheets_();
  var area = ['all', 'kids', 'youth', 'worship'].indexOf(b.area) >= 0 ? b.area : 'all';
  need_(w, area);
  var o = { date: String(b.date || ''), time: String(b.time || ''), minutes: Math.max(5, Math.min(1440, Number(b.minutes) || 60)), area: area, titleEn: txt_(b.titleEn, 120), titleNe: txt_(b.titleNe, 120), place: txt_(b.place, 120), link: link_(b.link), notes: txt_(b.notes, 500) };
  if (!dateOk_(o.date)) throw new Error('Please choose a date.');
  if (!timeOk_(o.time)) throw new Error('Time must look like 18:30.');
  if (!o.titleEn && !o.titleNe) throw new Error('Please type a title.');
  var ex = b.id ? findById_(S.events, b.id) : null;
  if (ex) { need_(w, ex.area || 'all'); o.id = ex.id; o.created = ex.created; o.by = ex.by; writeObj_(S.events, H.events, ex.row, o); return { ok: true, id: ex.id }; }
  o.id = newId_(); o.created = nowIso_(); o.by = w.name;
  appendObj_(S.events, H.events, o);
  return { ok: true, id: o.id };
}
function boardSet_(b) {
  who_(b);
  var S = sheets_(), r = findById_(S.board, b.id);
  if (!r) return { ok: true };
  if (b.status === 'delete') S.board.deleteRow(r.row);
  else { r.status = b.status === 'ok' ? 'ok' : 'hidden'; writeObj_(S.board, H.board, r.row, r); }
  return { ok: true };
}
function lboardPost_(b) {
  var w = who_(b), text = txt_(b.text, 1000), area = (b.area === 'kids' || b.area === 'youth' || b.area === 'worship') ? b.area : 'leaders';
  need_(w, area);
  if (!text) throw new Error('Please type a message.');
  appendObj_(sheets_().lboard, H.lboard, { id: newId_(), area: area, text: text, by: w.name, created: nowIso_() });
  return { ok: true };
}
function lboardDelete_(b) {
  var w = who_(b), S = sheets_(), r = findById_(S.lboard, b.id);
  if (r && (w.admin || (r.by === w.name && can_(w, r.area || 'leaders')))) S.lboard.deleteRow(r.row);
  return { ok: true };
}
function resSave_(b) {
  var w = admin_(b), S = sheets_();
  var o = { title: txt_(b.title, 120), desc: txt_(b.desc, 300), category: txt_(b.category, 40), url: link_(b.url) };
  if (!o.title || !o.url) throw new Error('Please type a title and a link.');
  o.id = newId_(); o.created = nowIso_(); o.by = w.name;
  appendObj_(S.res, H.res, o);
  return { ok: true, id: o.id };
}

/* ------------------------------------------------------- admin: leaders */

function leaderAdd_(b) {
  admin_(b);
  var S = sheets_(), name = firstName_(b.name), role = txt_(b.role, 40) || 'Leader', pin = newPin_(), salt = newId_(), areas = cleanAreas_(b.areas);
  var id = newId_();
  appendObj_(S.leaders, H.leaders, { id: id, name: name, role: role, areas: areas.join(','), salt: salt, pinHash: hashPin_(salt, pin), active: 'yes', created: nowIso_() });
  return { ok: true, id: id, name: name, areas: areas, pin: pin };
}
function leaderReset_(b) {
  admin_(b);
  var S = sheets_(), r = findById_(S.leaders, b.id);
  if (!r) throw new Error('Leader not found.');
  var pin = newPin_(); r.salt = newId_(); r.pinHash = hashPin_(r.salt, pin); r.active = 'yes';
  writeObj_(S.leaders, H.leaders, r.row, r);
  CacheService.getScriptCache().put(failKey_(r.id), '0', CONFIG.LOCK_SECONDS);
  return { ok: true, name: r.name, pin: pin };
}
function leaderAreas_(b) {
  admin_(b);
  var S = sheets_(), r = findById_(S.leaders, b.id);
  if (!r) throw new Error('Leader not found.');
  r.areas = cleanAreas_(b.areas).join(',');
  if (b.role !== undefined) r.role = txt_(b.role, 40) || r.role;
  writeObj_(S.leaders, H.leaders, r.row, r);
  return { ok: true };
}
function leaderRemove_(b) {
  admin_(b);
  var S = sheets_(), r = findById_(S.leaders, b.id);
  if (r) { r.active = 'no'; writeObj_(S.leaders, H.leaders, r.row, r); }
  return { ok: true };
}
/* Family registration: a parent leaves a contact for one child. Only the admin can read it. */
function famEmail_(raw) {
  var e = txt_(raw, 100).toLowerCase();
  if (!/^[^\s@<>"',;()\\]+@[^\s@<>"',;()\\]+\.[^\s@<>"',;()\\]{2,}$/.test(e)) throw new Error('Please check the email address.');
  return e;
}
function famPhone_(raw) {
  var d = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
  if (d.length === 10) return '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6);
  if (d.length >= 7 && d.length <= 15) return 'Intl ' + d;
  throw new Error('Please enter a phone number with the area code.');
}
function famRegister_(b) {
  var grp = b.group === 'youth' ? 'youth' : 'kids', cid = txt_(b.childId, 40).replace(/[^A-Za-z0-9_-]/g, ''), device = txt_(b.deviceId, 40);
  if (!cid || !device) throw new Error('Missing details.');
  if (b.consent !== true) throw new Error('Please tick the box to agree.');
  var first = firstName_(b.childFirst);
  var li = (String(b.lastInitial || '').match(/[A-Za-zÀ-ɏऀ-ॿ]/) || [''])[0].toUpperCase();
  if (!li) throw new Error("Please enter the first letter of your child's last name.");
  var email = famEmail_(b.email), phone = famPhone_(b.phone);
  var cache = CacheService.getScriptCache(), dk = 'fm:' + device, n = Number(cache.get(dk)) || 0;
  var ak = 'fm:all:' + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyyMMddHH'), a = Number(cache.get(ak)) || 0;
  if (n >= CONFIG.FAM_PER_DEVICE_HOUR || a >= CONFIG.FAM_ALL_PER_HOUR) throw new Error('Too many tries. Please try again later.');
  cache.put(dk, String(n + 1), 3600); cache.put(ak, String(a + 1), 3600);
  var S = sheets_(), ex = findById_(S.fam, cid), now = nowIso_();
  var o = { id: cid, grp: grp, childFirst: first, lastInitial: li, parentEmail: email, parentPhone: phone, consent: 'yes ' + now, created: ex ? ex.created : now, updated: now, deviceId: device };
  if (ex) { if (ex.deviceId !== device) throw new Error('Not allowed.'); writeObj_(S.fam, H.fam, ex.row, o); } else appendObj_(S.fam, H.fam, o);
  return { ok: true };
}
function famForget_(b) {
  var cid = txt_(b.childId, 40).replace(/[^A-Za-z0-9_-]/g, ''), device = txt_(b.deviceId, 40);
  if (!cid || !device) throw new Error('Missing details.');
  var S = sheets_(), all = rows_(S.fam), del = 0;
  for (var i = all.length - 1; i >= 0; i--) if (all[i].id === cid && all[i].deviceId === device) { S.fam.deleteRow(all[i].row); del++; }
  return { ok: true, removed: del };
}
function famList_(b) {
  admin_(b);
  var out = rows_(sheets_().fam).map(function (r) { return { id: r.id, grp: r.grp, childFirst: r.childFirst, lastInitial: r.lastInitial, parentEmail: r.parentEmail, parentPhone: r.parentPhone, created: r.created }; });
  out.sort(function (x, y) { return x.created < y.created ? 1 : -1; });
  return { ok: true, rows: out };
}
function famRemove_(b) {
  admin_(b);
  var S = sheets_(), r = findById_(S.fam, b.id);
  if (r) S.fam.deleteRow(r.row);
  return { ok: true };
}
/* Alert emails: the owner hears when a LEADER posts. Titles only, never children's data; the owner's own posts do not email. */
var NOTIFY = { annSave: 'an announcement', asgSave: 'an assignment', weeklySave: 'the weekly verse and lesson', songSave: 'a song', eventSave: 'an event' };
function alert_(subject, lines) {
  try {
    if (!CONFIG.ALERTS) return;
    var cache = CacheService.getScriptCache(), n = Number(cache.get('alert:n')) || 0;
    if (n >= CONFIG.ALERTS_PER_WINDOW) return;
    cache.put('alert:n', String(n + 1), 21600);
    MailApp.sendEmail(adminEmail_(), subject, lines.join('\n') + '\n\nOpen AGC Connect: ' + CONFIG.APP_URL + '\n(To stop these emails, set ALERTS to false at the top of the Hub script.)');
  } catch (e) { /* an alert must never break a post */ }
}
function notify_(b, res) {
  try {
    var what = NOTIFY[b.action]; if (!what || !res || !res.ok) return;
    var w = who_(b); if (w.admin) return;
    var area = b.action === 'songSave' ? 'worship' : (b.action === 'asgSave' || b.action === 'weeklySave') ? (b.group === 'youth' ? 'youth' : 'kids') : (b.scope || b.area || 'all');
    var title = txt_(b.title || b.titleEn || b.titleNe || b.verse || '', 80);
    alert_('AGC Connect: ' + w.name + (b.id ? ' updated ' : ' posted ') + what + ' (' + area + ')', ['Who: ' + w.name + (w.role ? ' (' + w.role + ')' : ''), 'Where: ' + area, 'What: ' + what + (title ? ': ' + title : '')]);
  } catch (e) { /* ignore */ }
}
function logout_(b) { try { CacheService.getScriptCache().remove('tok:' + String(b.token || '')); } catch (e) { /* gone */ } return { ok: true }; }

var ACTIONS = {
  post: boardPost_, report: boardReport_, login: login_, logout: logout_,
  leaderData: leaderData_, annSave: annSave_, annDelete: function (b) { return deleteRow_('ann', b); },
  asgSave: asgSave_, asgDelete: asgDelete_,
  progSend: progSend_, progForget: progForget_, progList: progList_, progRemove: progRemove_, weeklySave: weeklySave_,
  famRegister: famRegister_, famForget: famForget_, famList: famList_, famRemove: famRemove_,
  songSave: songSave_, songDelete: function (b) { return deleteRow_('songs', b); },
  eventSave: eventSave_, eventDelete: function (b) { return deleteRow_('events', b); },
  boardSet: boardSet_, lboardPost: lboardPost_, lboardDelete: lboardDelete_,
  resSave: resSave_, resDelete: function (b) { admin_(b); var S = sheets_(), r = findById_(S.res, b.id); if (r) S.res.deleteRow(r.row); return { ok: true }; },
  leaderAdd: leaderAdd_, leaderAreas: leaderAreas_, leaderReset: leaderReset_, leaderRemove: leaderRemove_
};


/* ------------------------------------------------ monthly upkeep + report */

// Run installTriggers once from the editor. It sets up one monthly job (1st of each month, about 6 AM).
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'monthlyMaintenance') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('monthlyMaintenance').timeBased().onMonthDay(1).atHour(6).create();
  Logger.log('Monthly upkeep is on. A report will be emailed to ' + adminEmail_() + ' on the 1st of each month. Run monthlyMaintenance now to test it.');
}
function adminEmail_() {
  return PropertiesService.getScriptProperties().getProperty('ADMIN_EMAIL') || Session.getEffectiveUser().getEmail();
}
function daysAgoIso_(n) { return new Date(Date.now() - n * 86400000).toISOString(); }
function daysAgoDate_(n) { return Utilities.formatDate(new Date(Date.now() - n * 86400000), CONFIG.TZ, 'yyyy-MM-dd'); }
function purge_(sheet, rows, shouldDelete) {
  var n = 0;
  rows.slice().sort(function (a, b) { return b.row - a.row; }).forEach(function (r) { if (shouldDelete(r)) { sheet.deleteRow(r.row); n++; } });
  return n;
}
var BACKUP_PREFIX = 'AGC Connect - Hub Data backup ', BACKUPS_KEPT = 6;
// Copies the data sheet into the AGC Connect folder before any cleanup, and keeps the newest 6 copies.
function backup_() {
  var props = PropertiesService.getScriptProperties();
  var app = getOrCreateFolder_(getOrCreateFolder_(DriveApp.getRootFolder(), CONFIG.ROOT_FOLDER), CONFIG.APP_FOLDER);
  var name = BACKUP_PREFIX + Utilities.formatDate(new Date(), CONFIG.TZ, 'yyyy-MM');
  DriveApp.getFileById(props.getProperty('SHEET_ID')).makeCopy(name, app);
  var list = [], it = app.getFiles();
  while (it.hasNext()) { var f = it.next(); if (String(f.getName()).indexOf(BACKUP_PREFIX) === 0) list.push(f); }
  list.sort(function (a, b) { return a.getName() < b.getName() ? 1 : -1; });
  for (var i = BACKUPS_KEPT; i < list.length; i++) list[i].setTrashed(true);
  return name;
}
function cleanup_() {
  var S = sheets_(), out = {};
  var pDate = daysAgoDate_(CONFIG.KEEP_PROGRESS_DAYS), iso;
  out.progress = purge_(S.prog, rows_(S.prog), function (r) { return r.week < pDate; });
  iso = daysAgoIso_(CONFIG.KEEP_BOARD_DAYS);
  out.fellowship = purge_(S.board, rows_(S.board), function (r) { return r.created < iso; });
  var aDate = daysAgoDate_(CONFIG.KEEP_ASG_DAYS), aIso = daysAgoIso_(CONFIG.KEEP_ASG_DAYS);
  out.assignments = purge_(S.asg, rows_(S.asg), function (r) { return r.due ? r.due < aDate : r.created < aIso; });
  var eDate = daysAgoDate_(CONFIG.KEEP_EVENTS_DAYS);
  out.events = purge_(S.events, rows_(S.events), function (r) { return r.date < eDate; });
  iso = daysAgoIso_(CONFIG.KEEP_ANN_DAYS);
  out.announcements = purge_(S.ann, rows_(S.ann), function (r) { return r.pinned !== 'yes' && r.created < iso; });
  var wRows = rows_(S.weekly), newest = {};
  wRows.forEach(function (r) { if (!newest[r.grp] || r.created > newest[r.grp]) newest[r.grp] = r.created; });
  iso = daysAgoIso_(CONFIG.KEEP_WEEKLY_DAYS);
  out.weekly = purge_(S.weekly, wRows, function (r) { return r.created < iso && r.created !== newest[r.grp]; });
  dropFeedCache_();
  return out;
}
function monthlyMaintenance() {
  var to = adminEmail_(), lines = [], flags = [];
  try {
    try { lines.push('Backup saved: ' + backup_() + ' (the newest ' + BACKUPS_KEPT + ' are kept in the AGC Connect folder).'); } catch (be) { flags.push('The backup failed: ' + String(be.message || be) + '. Cleanup still ran.'); }
    var removed = cleanup_(), S = sheets_(), feed = getFeed_();
    var recent = daysAgoIso_(14), sharing = { kids: {}, youth: {} };
    rows_(S.prog).forEach(function (r) { if (r.updated >= recent && sharing[r.grp]) sharing[r.grp][r.id.split('|')[0]] = 1; });
    var nKids = Object.keys(sharing.kids).length, nYouth = Object.keys(sharing.youth).length;
    ['kids', 'youth'].forEach(function (g) {
      var w = feed.weekly[g], label = g === 'kids' ? 'Kids' : 'Youth';
      if (!w) flags.push(label + ': no weekly verse or lesson has been posted yet.');
      else { var age = Math.floor((Date.now() - new Date(w.created).getTime()) / 86400000); if (age > CONFIG.STALE_POST_DAYS) flags.push(label + ': the last weekly verse/lesson was posted ' + age + ' days ago (' + w.verse + ').'); }
    });
    var flagged = rows_(S.board).filter(function (r) { return r.status !== 'ok'; }).length;
    if (flagged) flags.push('Fellowship: ' + flagged + ' reported post(s) are waiting for you in Leaders > Post.');
    var fams = rows_(S.fam), fk = fams.filter(function (r) { return r.grp === 'kids'; }).length, fy = fams.length - fk;
    lines.push('Families registered with a parent contact: Kids ' + fk + ', Youth ' + fy + '. (See Leaders > Families.)');
    lines.push('Children sharing progress in the last 2 weeks: Kids ' + nKids + ', Youth ' + nYouth + '.');
    if (!nKids && !nYouth) lines.push('(No parents have turned on automatic sharing yet.)');
    lines.push('Active leaders: ' + (feed.leaders.length - 1) + '. Songs saved: ' + feed.songs.length + '. Upcoming events: ' + feed.events.length + '.');
    var rm = Object.keys(removed).filter(function (k) { return removed[k]; }).map(function (k) { return removed[k] + ' old ' + k; });
    lines.push('Cleanup: ' + (rm.length ? 'removed ' + rm.join(', ') + '.' : 'nothing was old enough to remove.'));
  } catch (err) {
    flags.push('The Hub hit a problem while checking itself: ' + String(err.message || err) + '. Open the Hub script > Executions to see details.');
  }
  var subject = 'AGC Connect monthly report: ' + (flags.length ? 'needs attention' : 'all is well');
  var body = (flags.length ? 'NEEDS ATTENTION\n- ' + flags.join('\n- ') + '\n\n' : 'All checks passed.\n\n') + lines.join('\n') +
    '\n\nYour own monthly check: open the app, sign in, post and delete a test announcement, and look at Kids and Youth > Teacher.\n(How-To Book: Drive > Executive Assistant Workspace > AGC Connect.)';
  MailApp.sendEmail(to, subject, body);
  return { ok: true, flags: flags.length };
}
