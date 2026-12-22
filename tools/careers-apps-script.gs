/**
 * Backend for the careers pages at /careers/[role]/ (first: videographer-photographer).
 *
 * Lives as a container-bound Apps Script on the "MIA Careers Applications" Google Sheet
 * in realjaymes@gmail.com (Extensions > Apps Script). This file is the source of truth;
 * paste it into the editor when it changes and redeploy the existing web app
 * (Deploy > Manage deployments > edit > New version) so the URL stays the same.
 *
 * What it does
 *   setup()      creates the "Applications" tab with its headers. Safe to rerun.
 *   doPost(e)    the web app endpoint. The careers form posts JSON here; it appends one
 *                row to "Applications" and emails realjaymes@gmail.com a readable copy,
 *                with the applicant's email as the reply-to address.
 *   doGet()      health check: open the web app URL and it says ok.
 *
 * Deployment: Deploy > New deployment > Web app, Execute as: Me, Who has access: Anyone.
 * The /exec URL goes into ENDPOINT in careers/videographer-photographer/index.html.
 */

var TAB = 'Applications';
var NOTIFY = 'realjaymes@gmail.com';
var HEADERS = ['Timestamp', 'Role', 'Full name', 'Email', 'WhatsApp', 'Area',
  'Travel time to Akowonjo', 'Four or five days a week', 'Days they can come', 'Can travel outside Lagos',
  'Own page', 'Filmed or photographed for', 'Videos edited', 'Photos', 'Own idea (story)',
  'Own idea (link)', 'Kit and editing apps', 'Expected monthly pay', 'Current or last pay',
  'Can start', 'Notes', 'Page URL', 'UTM Source', 'UTM Medium', 'UTM Campaign', 'Status'];

function setup() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(TAB) || ss.insertSheet(TAB);
  sh.getRange(1, 1, 1, sh.getMaxColumns()).clearContent();
  sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  // Plain text after the timestamp, so WhatsApp numbers keep their leading zero.
  sh.getRange(1, 2, sh.getMaxRows(), HEADERS.length - 1).setNumberFormat('@');
  return 'ok';
}

// Cap length and stop a value starting with = + - @ from running as a formula.
function clean_(v, max) {
  var s = String(v == null ? '' : v).slice(0, max || 500);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

// A list of "Name | link" entries, one per line in the cell.
function list_(v) {
  if (!Array.isArray(v)) return clean_(v, 3000);
  return clean_(v.slice(0, 30).map(function (x) { return String(x).slice(0, 300); }).join('\n'), 5000);
}

// Accepts the current form fields, and the older split fields from a page cached before the change.
function normalise_(d) {
  if (!d.fullName) d.fullName = [d.firstName, d.lastName].filter(Boolean).join(' ');
  if (!Array.isArray(d.filmedFor)) d.filmedFor = [].concat(d.personalBrands || [], d.brands || []);
  if (!d.kitApps) d.kitApps = [d.kit, d.apps].filter(Boolean).join('; ');
  return d;
}

function doPost(e) {
  var d = {};
  try { d = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (err) { return out_({ ok: false }); }
  if (d.company) return out_({ ok: true }); // honeypot field filled: a bot
  d = normalise_(d);
  if (!d.fullName || !d.email || !d.whatsapp) return out_({ ok: false });
  var row = [new Date(), clean_(d.role), clean_(d.fullName), clean_(d.email),
    "'" + clean_(d.whatsapp).replace(/^'/, ''), clean_(d.area), clean_(d.travelTime), clean_(d.availability),
    clean_(d.availabilityDays), clean_(d.canTravel), clean_(d.ownPage), list_(d.filmedFor),
    list_(d.editedVideos), list_(d.photos), clean_(d.ideaStory, 3000), clean_(d.ideaLink), clean_(d.kitApps),
    clean_(d.expectedPay), clean_(d.currentPay), clean_(d.startDate), clean_(d.notes, 3000),
    clean_(d.pageUrl), clean_(d.utmSource), clean_(d.utmMedium), clean_(d.utmCampaign), 'New'];
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB);
    if (!sh) { setup(); sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TAB); }
    sh.appendRow(row);
  } finally {
    lock.releaseLock();
  }
  try { notify_(d); } catch (err) { console.error('Email failed: ' + err); }
  return out_({ ok: true });
}

function notify_(d) {
  var lines = function (v) { return Array.isArray(v) && v.length ? v.join('\n') : '(none)'; };
  var body = [
    d.role + ' application', '',
    'Name: ' + d.fullName,
    'Email: ' + d.email,
    'WhatsApp: ' + d.whatsapp,
    'Lives in: ' + d.area + ' (' + d.travelTime + ' to Akowonjo)',
    'Four or five days a week: ' + d.availability + (d.availabilityDays ? ' (' + d.availabilityDays + ')' : ''),
    'Can travel outside Lagos: ' + d.canTravel,
    'Expected monthly pay: ' + d.expectedPay + (d.currentPay ? ' (now or last: ' + d.currentPay + ')' : ''),
    'Can start: ' + d.startDate, '',
    'Own page: ' + (d.ownPage || '(none)'), '',
    'Filmed or photographed for:', lines(d.filmedFor), '',
    'Videos edited:', lines(d.editedVideos), '',
    'Photos:', lines(d.photos), '',
    'Own idea: ' + d.ideaStory, 'Link: ' + d.ideaLink, '',
    'Kit and editing apps: ' + (d.kitApps || '(not given)'),
    'Notes: ' + (d.notes || '(none)'), '',
    'Came from: ' + d.pageUrl,
    'All applications: ' + SpreadsheetApp.getActiveSpreadsheet().getUrl()
  ].join('\n');
  var subject = String(d.role + ' application: ' + d.fullName + ', ' + d.area).slice(0, 200);
  var opts = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(d.email)) ? { replyTo: String(d.email) } : {};
  MailApp.sendEmail(NOTIFY, subject, body, opts);
}

function doGet() { return out_({ ok: true }); }

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
