/**
 * Booking and follow-up for the Acquisition example pages.
 *
 * A second file in the same Apps Script project as example-pages-apps-script.gs
 * (the container-bound script on the "MIA Acquisition View Leads" sheet). Paste it
 * in as its own file, next to example-pages-booking-config.gs, which is generated
 * from data/booking.json by tools/build-booking.py. Never edit the config file by hand.
 *
 * What it does
 *   setupBooking()           creates the "Demo bookings" tab. Safe to rerun.
 *   installBookingTrigger()  runs bookingFollowUps() every 15 minutes. Safe to rerun.
 *   bookingGet_(e)           GET ?action=slots&slug=water-treatment  -> open times
 *                            GET ?action=lead&id=...                  -> first name and status, for the rebook link
 *   bookingPost_(d)          POST {action:'lead', ...}  saves the lead (status Not booked or Not qualified)
 *                            POST {action:'book', leadId, start}  books the slot on the calendar
 *   bookingFollowUps()       sends the reminder and the not-booked emails when they fall due
 *   bookingTiming()          diagnostic: logs how long the calendar lookup and slot building take
 *
 * Calendar: a niche with calendar_id in data/booking.json reads and books that calendar
 * only (a client's calendar, shared with the script owner with "Make changes to events"),
 * plus any busy_calendars listed with it. Without calendar_id (the demo), it uses the
 * script owner's default calendar plus the calendars in the script
 * property BUSY_CALENDAR_IDS, comma separated.
 *
 * Demo guard rails (script properties):
 *   RESEND_API_KEY           the Resend key. Emails are skipped when it is missing.
 *   BOOKING_TEST_EMAILS      comma-separated addresses. Emails go only to these, and only
 *                            leads with one of these addresses can book.
 *   BOOKING_OPEN             set to "yes" to lift that limit. Only for a real client's
 *                            own calendar, never on the public demo.
 *
 * The flows, the rules and every message are documented in the vault note
 * "Lead Booking & Follow-up System" (MIA Acquisition/_Resources).
 */

var BK_TAB = 'Demo bookings';
var BK_HEADERS = ['Lead ID', 'Created', 'Niche', 'Slug', 'Business', 'Name', 'Phone', 'Email', 'ZIP',
  'Address', 'Answer 1', 'Answer 2', 'Answer 3', 'Answer 4', 'Qualified', 'Status', 'Appointment',
  'Appointment start', 'Event ID', 'Assigned caller', 'Next action', 'Next action date', 'Emails sent',
  'Call notes', 'Page URL', 'UTM Source', 'UTM Medium', 'UTM Campaign'];

function setupBooking() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(BK_TAB) || ss.insertSheet(BK_TAB);
  sh.getRange(1, 1, 1, BK_HEADERS.length).setValues([BK_HEADERS]).setFontWeight('bold');
  sh.setFrozenRows(1);
  sh.getRange(1, 1, sh.getMaxRows(), BK_HEADERS.length).setNumberFormat('@');
  return 'ok';
}

function installBookingTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'bookingFollowUps') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('bookingFollowUps').timeBased().everyMinutes(15).create();
  return 'ok';
}

// ---------- entry points (called from doGet and doPost) ----------

function bookingGet_(e) {
  var p = e.parameter || {};
  if (p.action === 'slots') {
    var cfg = BOOKING_CONFIG.niches[p.slug];
    if (!cfg) return out_({ ok: false, reason: 'unknown niche' });
    // Cached for 2 minutes so page loads are fast. A booking clears the cache, and
    // book_() re-checks the slot against fresh calendar data either way.
    var cache = CacheService.getScriptCache(), key = 'slots:' + p.slug, days = null;
    try { days = JSON.parse(cache.get(key) || 'null'); } catch (err) {}
    if (!days) {
      days = slots_(p.slug);
      cache.put(key, JSON.stringify(days), 120);
    }
    return out_({ ok: true, tz: BOOKING_CONFIG.timezone, tzLabel: BOOKING_CONFIG.tz_label, minutes: cfg.minutes, days: days });
  }
  if (p.action === 'lead') {
    var row = findLead_(p.id);
    if (!row) return out_({ ok: false, reason: 'not found' });
    return out_({ ok: true, first: first_(row.Name), status: row.Status, qualified: row.Qualified === 'Yes', appointment: row.Appointment });
  }
  return out_({ ok: false, reason: 'unknown action' });
}

function bookingPost_(d) {
  if (d.company) return out_({ ok: true }); // honeypot
  if (d.action === 'lead') return saveLead_(d);
  if (d.action === 'book') return book_(d);
  return out_({ ok: false, reason: 'unknown action' });
}

// ---------- leads ----------

function saveLead_(d) {
  var cfg = BOOKING_CONFIG.niches[d.slug];
  if (!cfg || !d.name || !d.phone || !validId_(d.leadId)) return out_({ ok: false, reason: 'missing fields' });
  var dq = disqualified_(cfg, d);
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var sh = sheet_();
    var existing = findLead_(d.leadId);
    var values = {
      'Lead ID': d.leadId, 'Created': existing ? existing.Created : iso_(new Date()), 'Niche': clean_(d.niche),
      'Slug': clean_(d.slug), 'Business': clean_(d.business), 'Name': clean_(d.name), 'Phone': text_(d.phone),
      'Email': clean_(d.email), 'ZIP': text_(d.zip), 'Address': clean_(d.address), 'Answer 1': clean_(d.answer1),
      'Answer 2': clean_(d.answer2), 'Answer 3': clean_(d.answer3), 'Answer 4': clean_(d.answer4),
      'Qualified': dq ? 'No: ' + dq : 'Yes', 'Status': dq ? 'Not qualified' : 'Not booked',
      'Next action': dq ? '' : 'Call 2 (nudge)', 'Next action date': dq ? '' : iso_(new Date()),
      'Page URL': clean_(d.pageUrl), 'UTM Source': clean_(d.utmSource), 'UTM Medium': clean_(d.utmMedium),
      'UTM Campaign': clean_(d.utmCampaign)
    };
    if (existing && existing.Status === 'Booked') return out_({ ok: true, qualified: true, booked: true });
    if (existing) writeRow_(sh, existing._row, values);
    else sh.appendRow(BK_HEADERS.map(function (h) { return values[h] == null ? '' : values[h]; }));
  } finally {
    lock.releaseLock();
  }
  return out_({ ok: true, qualified: !dq });
}

function disqualified_(cfg, d) {
  for (var i = 0; i < (cfg.disqualify || []).length; i++) {
    var rule = cfg.disqualify[i];
    var raw = String(d['answer' + rule.question] || '');
    var value = raw.indexOf(': ') >= 0 ? raw.slice(raw.indexOf(': ') + 2) : raw;
    if (rule.answers.indexOf(value) >= 0) return value;
  }
  return '';
}

// ---------- booking ----------

function book_(d) {
  var lead = findLead_(d.leadId);
  if (!lead) return out_({ ok: false, reason: 'not found' });
  var cfg = BOOKING_CONFIG.niches[lead.Slug];
  if (!cfg || lead.Qualified !== 'Yes') return out_({ ok: false, reason: 'not qualified' });
  if (lead.Status === 'Booked') return out_({ ok: true, already: true, when: lead.Appointment });
  if (!testAddress_(lead.Email)) return out_({ ok: false, reason: 'demo' });

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // Re-check against fresh calendar data, so two people can't take the same slot.
    var open = slots_(lead.Slug).some(function (day) {
      return day.slots.some(function (s) { return s.start === d.start; });
    });
    if (!open) return out_({ ok: false, reason: 'taken' });

    var start = new Date(d.start), end = new Date(start.getTime() + cfg.minutes * 60000);
    var v = vars_(lead, cfg, start);
    var desc = [
      'Booked from the example page (demo).',
      'Name: ' + lead.Name, 'Phone: ' + plain_(lead.Phone), 'Email: ' + lead.Email,
      'ZIP: ' + plain_(lead.ZIP), cfg.visit === 'in-home' ? 'Address: ' + lead.Address : '',
      lead['Answer 1'], lead['Answer 2'], lead['Answer 3'], lead['Answer 4'],
      'Lead ID: ' + lead['Lead ID']
    ].filter(String).join('\n');
    var cal = bookingCalendar_(cfg);
    if (!cal) return out_({ ok: false, reason: 'calendar not shared' });
    var event = cal.createEvent(
      'DEMO · ' + cfg.appointment_title + ' · ' + lead.Name, start, end,
      { description: desc, location: v.where, guests: lead.Email, sendInvites: true });

    writeRow_(sheet_(), lead._row, {
      'Status': 'Booked', 'Appointment': v.when, 'Appointment start': start.toISOString(),
      'Event ID': event.getId(), 'Next action': 'Call 1 (confirm)', 'Next action date': iso_(new Date())
    });
    lead.Status = 'Booked';
    lead['Appointment start'] = start.toISOString();
    CacheService.getScriptCache().removeAll(Object.keys(BOOKING_CONFIG.niches).map(function (k) { return 'slots:' + k; }));
    sendEmail_('booked', lead);
    return out_({ ok: true, when: v.when, whenShort: v.when_short, where: v.where });
  } finally {
    lock.releaseLock();
  }
}

// Open times for a niche over the next days_ahead days, in the business's time zone.
function slots_(slug) {
  var cfg = BOOKING_CONFIG.niches[slug], tz = BOOKING_CONFIG.timezone;
  var now = new Date();
  var earliest = new Date(now.getTime() + cfg.lead_hours * 3600000);
  var rangeEnd = new Date(now.getTime() + (BOOKING_CONFIG.days_ahead + 1) * 86400000);
  var busy = busy_(now, rangeEnd, calendarIds_(cfg));
  var days = [];
  for (var i = 0; i <= BOOKING_CONFIG.days_ahead; i++) {
    var dateStr = Utilities.formatDate(new Date(now.getTime() + i * 86400000), tz, 'yyyy-MM-dd');
    var off = Utilities.formatDate(new Date(dateStr + 'T12:00:00Z'), tz, 'XXX');
    var noon = new Date(dateStr + 'T12:00:00' + off);
    var dow = Number(Utilities.formatDate(noon, tz, 'u')) % 7; // 0 = Sunday
    if (cfg.weekdays.indexOf(dow) < 0) continue;
    var t = new Date(dateStr + 'T' + cfg.start + ':00' + off);
    var close = new Date(dateStr + 'T' + cfg.end + ':00' + off);
    var list = [];
    while (t.getTime() + cfg.minutes * 60000 <= close.getTime()) {
      var e = new Date(t.getTime() + cfg.minutes * 60000);
      if (t >= earliest && !overlaps_(busy, t, e)) {
        list.push({ start: t.toISOString(), label: Utilities.formatDate(t, tz, 'h:mm a').toLowerCase() });
      }
      t = e;
    }
    if (list.length) days.push({ date: dateStr, label: Utilities.formatDate(noon, tz, 'EEE, MMM d'), slots: list });
  }
  return days;
}

// Busy blocks from the owner's calendar plus BUSY_CALENDAR_IDS, in one free/busy
// query through the Google Calendar advanced service (Services > Google Calendar API,
// identifier "Calendar"). Reading events one by one took about 7.5 seconds. Free/busy
// leaves out events marked "free" (Google's default for all-day events) and
// invitations I declined. Without the service, it falls back to reading events.
function busy_(from, to, ids) {
  if (typeof Calendar !== 'undefined') {
    try {
      var res = Calendar.Freebusy.query({ timeMin: from.toISOString(), timeMax: to.toISOString(),
        items: ids.map(function (id) { return { id: id }; }) });
      var cals = res.calendars || {}, out = [];
      Object.keys(cals).forEach(function (id) {
        (cals[id].busy || []).forEach(function (b) {
          out.push([new Date(b.start).getTime(), new Date(b.end).getTime()]);
        });
      });
      return out;
    } catch (err) {
      Logger.log('Freebusy failed, reading events instead: ' + err);
    }
  }
  return busyFromEvents_(from, to, ids);
}

// Which calendars block a niche's times. A client niche with calendar_id checks only
// that calendar (plus its own busy_calendars), never the script owner's, so my own
// events never block a client's bookings. Without calendar_id (the demo), it checks
// the script owner's calendar plus BUSY_CALENDAR_IDS.
function calendarIds_(cfg) {
  if (cfg.calendar_id) return [cfg.calendar_id].concat(cfg.busy_calendars || []);
  return ['primary'].concat(busyIds_());
}

// Where bookings go: the client's shared calendar, or the script owner's for the demo.
// The client shares that calendar with the script owner with "Make changes to events".
function bookingCalendar_(cfg) {
  if (!cfg.calendar_id) return CalendarApp.getDefaultCalendar();
  try { return CalendarApp.getCalendarById(cfg.calendar_id); } catch (err) { return null; }
}

function busyIds_() {
  return String(PropertiesService.getScriptProperties().getProperty('BUSY_CALENDAR_IDS') || '')
    .split(',').map(function (s) { return s.trim(); }).filter(String);
}

// Slow fallback: reads each event on each calendar.
function busyFromEvents_(from, to, ids) {
  var out = [];
  ids.forEach(function (id) {
    var cal;
    try { cal = id === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(id); } catch (err) {}
    if (!cal) return;
    cal.getEvents(from, to).forEach(function (ev) {
      if (ev.isAllDayEvent()) return;
      try { if (ev.getMyStatus() === CalendarApp.GuestStatus.NO) return; } catch (err) {}
      out.push([ev.getStartTime().getTime(), ev.getEndTime().getTime()]);
    });
  });
  return out;
}

function overlaps_(busy, s, e) {
  var a = s.getTime(), b = e.getTime();
  return busy.some(function (x) { return a < x[1] && b > x[0]; });
}

// ---------- follow-up emails ----------

function bookingFollowUps() {
  var sh = sheet_();
  if (sh.getLastRow() < 2) return;
  var now = Date.now();
  var steps = [['nb1', 30 * 60000], ['nb2', 2 * 86400000], ['nb3', 5 * 86400000], ['nb4', 10 * 86400000]];
  rows_(sh).forEach(function (r) {
    var sent = String(r['Emails sent'] || '').split(',').filter(String);
    if (r.Status === 'Booked' && r['Appointment start'] && sent.indexOf('reminder') < 0) {
      var until = new Date(r['Appointment start']).getTime() - now;
      if (until > 0 && until <= 26 * 3600000 && now - new Date(r.Created).getTime() > 2 * 3600000) sendEmail_('reminder', r);
      return;
    }
    if (r.Status !== 'Not booked') return;
    var age = now - new Date(r.Created).getTime();
    for (var i = 0; i < steps.length; i++) {
      if (sent.indexOf(steps[i][0]) >= 0) continue;
      if (age >= steps[i][1]) sendEmail_(steps[i][0], r);
      break; // at most one email per lead per run, in order
    }
  });
}

function sendEmail_(key, lead) {
  var msg = BOOKING_CONFIG.emails[key];
  var cfg = BOOKING_CONFIG.niches[lead.Slug];
  var props = PropertiesService.getScriptProperties();
  var apiKey = props.getProperty('RESEND_API_KEY');
  var status;
  if (!msg || !cfg) status = 'no template';
  else if (!apiKey) status = 'no key';
  else if (!testAddress_(lead.Email)) status = 'skipped (demo)';
  else {
    var start = lead['Appointment start'] ? new Date(lead['Appointment start']) : null;
    var v = vars_(lead, cfg, start);
    var s = BOOKING_CONFIG.sender;
    var res = UrlFetchApp.fetch('https://api.resend.com/emails', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + apiKey },
      payload: JSON.stringify({
        from: lead.Business + ' (demo) <' + s.local + '@' + s.domain + '>',
        to: [lead.Email], reply_to: s.reply_to,
        subject: fill_(msg.subject, v), html: emailHtml_(msg, v), text: emailText_(msg, v)
      })
    });
    status = res.getResponseCode() < 300 ? 'sent' : 'error ' + res.getResponseCode();
  }
  // Record the step even when skipped, so the schedule moves on. The log says why.
  var sent = String(lead['Emails sent'] || '').split(',').filter(String);
  sent.push(key);
  writeRow_(sheet_(), lead._row, { 'Emails sent': sent.join(',') });
  Logger.log(key + ' -> ' + lead.Email + ': ' + status);
  return status;
}

function vars_(lead, cfg, start) {
  var tz = BOOKING_CONFIG.timezone;
  var v = {
    first: first_(lead.Name), business: lead.Business, appointment: cfg.appointment,
    appointment_title: cfg.appointment_title, minutes: String(cfg.minutes), phone: cfg.phone,
    caller: cfg.caller, what_happens: cfg.what_happens, prep: cfg.prep, value_line: cfg.value_line,
    confirm_ask: cfg.confirm_ask,
    where: cfg.visit === 'in-home' ? 'At your home: ' + lead.Address + ' ' + plain_(lead.ZIP)
      : cfg.visit === 'phone' ? 'By phone: we call you on ' + plain_(lead.Phone) : cfg.location,
    book_link: String(lead['Page URL'] || '').split('?')[0] + '?book=1&lead=' + lead['Lead ID'],
    when: '', when_short: '', time: ''
  };
  if (start) {
    v.time = Utilities.formatDate(start, tz, 'h:mm a').toLowerCase();
    v.when = Utilities.formatDate(start, tz, 'EEEE, MMMM d') + ' at ' + v.time + ' ' + BOOKING_CONFIG.tz_label;
    v.when_short = Utilities.formatDate(start, tz, 'EEE, MMM d') + ' at ' + v.time;
  }
  return v;
}

function fill_(s, v) {
  return String(s).replace(/\{(\w+)\}/g, function (m, k) { return v[k] != null ? v[k] : m; });
}

function esc_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function emailHtml_(msg, v) {
  var parts = msg.body.map(function (line) {
    if (line === '[details]') {
      var rows = [['Appointment', v.appointment_title], ['When', v.when], ['Where', v.where], ['Length', 'About ' + v.minutes + ' minutes']];
      return '<table style="border-collapse:collapse;margin:4px 0 16px;width:100%;background:#f4f7fa;border-radius:8px">' +
        rows.map(function (r) {
          return '<tr><td style="padding:8px 12px;color:#5b6b78;font-size:14px;width:110px;vertical-align:top">' + r[0] +
            '</td><td style="padding:8px 12px;font-size:15px;color:#14212b">' + esc_(r[1]) + '</td></tr>';
        }).join('') + '</table>';
    }
    var b = /^\[button:(.+)\|(.+)\]$/.exec(line);
    if (b) {
      return '<p style="margin:8px 0 18px"><a href="' + esc_(fill_(b[2], v)) + '" style="display:inline-block;background:#1f4f7a;color:#fff;' +
        'text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600;font-size:15px">' + esc_(fill_(b[1], v)) + '</a></p>';
    }
    return '<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#14212b">' + esc_(fill_(line, v)) + '</p>';
  });
  return '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px">' + parts.join('') +
    '<p style="margin:24px 0 0;font-size:12px;color:#8a96a0">Demo email from a Marketing In Action example page. The business is made up.</p></div>';
}

function emailText_(msg, v) {
  return msg.body.map(function (line) {
    if (line === '[details]') {
      return 'Appointment: ' + v.appointment_title + '\nWhen: ' + v.when + '\nWhere: ' + v.where + '\nLength: About ' + v.minutes + ' minutes';
    }
    var b = /^\[button:(.+)\|(.+)\]$/.exec(line);
    if (b) return fill_(b[1], v) + ': ' + fill_(b[2], v);
    return fill_(line, v);
  }).join('\n\n');
}

// ---------- sheet helpers ----------

function sheet_() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BK_TAB);
  if (!sh) { setupBooking(); sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(BK_TAB); }
  return sh;
}

function rows_(sh) {
  if (sh.getLastRow() < 2) return [];
  var head = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues().map(function (r, i) {
    var o = { _row: i + 2 };
    head.forEach(function (h, j) { o[h] = r[j] instanceof Date ? r[j].toISOString() : String(r[j]); });
    return o;
  });
}

function findLead_(id) {
  if (!validId_(id)) return null;
  var found = null;
  rows_(sheet_()).some(function (r) { if (r['Lead ID'] === id) { found = r; return true; } return false; });
  return found;
}

// One read and one write per row (the tab is plain text, so values round-trip unchanged).
function writeRow_(sh, rowNum, values) {
  var n = sh.getLastColumn();
  var head = sh.getRange(1, 1, 1, n).getValues()[0];
  var range = sh.getRange(rowNum, 1, 1, n);
  var row = range.getValues()[0];
  Object.keys(values).forEach(function (k) {
    var c = head.indexOf(k);
    if (c >= 0) row[c] = values[k];
  });
  range.setValues([row]);
}

function validId_(id) { return /^[a-z0-9]{10,24}$/.test(String(id || '')); }
function iso_(d) { return d.toISOString(); }
function first_(name) { return String(name || '').trim().split(/\s+/)[0] || 'there'; }
function plain_(v) { return String(v || '').replace(/^'/, ''); }

// Demo guard: only the listed test addresses can book or get emails. Setting the
// property BOOKING_OPEN to "yes" lifts it, for a real client's own calendar only.
function testAddress_(email) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('BOOKING_OPEN') === 'yes') return true;
  var list = String(props.getProperty('BOOKING_TEST_EMAILS') || '')
    .toLowerCase().split(',').map(function (s) { return s.trim(); }).filter(String);
  return list.indexOf(String(email || '').trim().toLowerCase()) >= 0;
}

// Diagnostic: run from the editor to see how long each part of the open-times lookup takes.
function bookingTiming() {
  var t0 = Date.now(), now = new Date();
  var busy = busy_(now, new Date(now.getTime() + 8 * 86400000), calendarIds_(BOOKING_CONFIG.niches.medspa));
  var t1 = Date.now();
  var days = slots_('medspa');
  var t2 = Date.now();
  for (var i = 0; i < 50; i++) Utilities.formatDate(now, BOOKING_CONFIG.timezone, 'h:mm a');
  var t3 = Date.now();
  Logger.log('busy_ ' + (t1 - t0) + ' ms (' + busy.length + ' blocks); slots_ ' + (t2 - t1) + ' ms (' + days.length + ' days); 50 x formatDate ' + (t3 - t2) + ' ms');
}
