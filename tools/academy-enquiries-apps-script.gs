/**
 * Backend for the on-page needs assessment forms: /academy/schools/,
 * /academy/corporate/ and /academy/sme/team-training/ (assets/needs-assessment.js).
 *
 * Lives as a container-bound Apps Script on the "MIA Academy Enquiries" Google Sheet
 * in realjaymes@gmail.com (Extensions > Apps Script). This file is the source of truth;
 * paste it into the editor when it changes and redeploy the existing web app
 * (Deploy > Manage deployments > edit > Version: New version) so the URL stays the same.
 *
 * What it does
 *   setup()      creates the Schools, Corporate and SME Team tabs with their first
 *                columns. Safe to rerun. Run it once from the editor to grant access.
 *   doPost(e)    the web app endpoint. A form posts JSON with its tab name and its
 *                answers as label and value pairs. The script appends one row to that
 *                tab, adds a column for any question it has not seen before, and emails
 *                NOTIFY a readable copy with the enquirer's email as the reply-to address.
 *   doGet()      health check: open the web app URL and it says ok.
 *
 * Deployment: Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
 * The /exec URL goes into ENDPOINT in assets/needs-assessment.js.
 */

var TABS = ['Schools', 'Corporate', 'SME Team'];
var NOTIFY = 'realjaymes@gmail.com';
var FIRST = ['Timestamp', 'Status'];
var LAST = ['Page URL', 'UTM Source', 'UTM Medium', 'UTM Campaign'];

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  TABS.forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    if (!sh.getRange(1, 1).getValue()) {
      sh.getRange(1, 1, 1, FIRST.length).setValues([FIRST]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });
  var blank = ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
  return 'ok';
}

// Cap length and stop a value starting with = + - @ from running as a formula.
function clean_(v, max) {
  var s = String(v == null ? '' : v).slice(0, max || 3000);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

// The column for a header, adding it at the end of row 1 when it is new.
function col_(sh, headers, label) {
  var i = headers.indexOf(label);
  if (i >= 0) return i + 1;
  headers.push(label);
  sh.getRange(1, headers.length).setValue(label).setFontWeight('bold');
  return headers.length;
}

function doPost(e) {
  var d = {};
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return out_({ ok: false }); }
  if (d.hp_field) return out_({ ok: true }); // honeypot filled: a bot
  var tab = String(d.form || '');
  if (TABS.indexOf(tab) < 0 || !Array.isArray(d.answers) || !d.email) return out_({ ok: false });
  var answers = d.answers.slice(0, 60).map(function (a) {
    return { label: clean_(a && a.label, 200).replace(/^'/, ''), value: clean_(a && a.value) };
  }).filter(function (a) { return a.label; });
  var meta = [['Page URL', d.pageUrl], ['UTM Source', d.utmSource], ['UTM Medium', d.utmMedium], ['UTM Campaign', d.utmCampaign]];

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sh = ss.getSheetByName(tab);
    if (!sh) { setup(); sh = ss.getSheetByName(tab); }
    var lastCol = Math.max(sh.getLastColumn(), 1);
    var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
    while (headers.length && !headers[headers.length - 1]) headers.pop();
    if (!headers[0]) { headers = FIRST.slice(); sh.getRange(1, 1, 1, FIRST.length).setValues([FIRST]).setFontWeight('bold'); sh.setFrozenRows(1); }
    var row = [];
    row[col_(sh, headers, 'Timestamp') - 1] = new Date();
    row[col_(sh, headers, 'Status') - 1] = 'New';
    answers.forEach(function (a) {
      var c = col_(sh, headers, a.label) - 1;
      // Plain text for phone numbers so the leading zero stays.
      row[c] = /phone|whatsapp/i.test(a.label) && a.value ? "'" + a.value.replace(/^'/, '') : a.value;
    });
    meta.forEach(function (m) { row[col_(sh, headers, m[0]) - 1] = clean_(m[1], 1000); });
    for (var i = 0; i < headers.length; i++) if (row[i] === undefined) row[i] = '';
    sh.appendRow(row);
  } finally {
    lock.releaseLock();
  }
  try { notify_(tab, d, answers, meta); } catch (err) { console.error('Email failed: ' + err); }
  return out_({ ok: true });
}

function notify_(tab, d, answers, meta) {
  var body = [tab + ' needs assessment', '']
    .concat(answers.map(function (a) { return a.label + ': ' + (a.value || '(blank)'); }))
    .concat([''], meta.map(function (m) { return m[0] + ': ' + (m[1] || ''); }))
    .concat(['', 'All enquiries: ' + SpreadsheetApp.getActiveSpreadsheet().getUrl()]).join('\n');
  var subject = String(tab + ' needs assessment: ' + (d.title || '') + (d.name ? ', ' + d.name : '')).slice(0, 200);
  var opts = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(d.email)) ? { replyTo: String(d.email) } : {};
  MailApp.sendEmail(NOTIFY, subject, body, opts);
}

function doGet() { return out_({ ok: true }); }

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
