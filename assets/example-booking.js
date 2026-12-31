/*
 * Booking step for the Acquisition example pages (/acquisition/[niche]/example/).
 *
 * tools/build-example-pages.py adds this script and a BOOKING config to the niches
 * listed in data/booking.json. It is on by default; ?book=0 shows the old "we'll call
 * you" form for comparison. Visits are in-home (asks for the street address),
 * in-clinic or a phone call at the picked time.
 *
 * Flow: steps 1 and 2 are the niche's questions, step 3 is contact details (plus the
 * street address for in-home visits). Submitting step 3 saves the lead to the
 * "Demo bookings" tab and, if they qualify, opens step 4: open times read from the
 * calendar by the Apps Script (tools/example-pages-booking.gs). Picking a time and
 * confirming books it on the calendar and sends the confirmation email.
 *
 * Rebook links (?book=1&lead=ID) carry only the lead ID, never a name, email or
 * phone, so no personal details reach the page address or the ad pixels.
 */
(function () {
  var q = new URLSearchParams(location.search);
  var EB = window.ExampleBooking = { active: false };
  var cfg, endpoint, slotsReq = null;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function setText(root, sel, text) {
    if (!text) return;
    root.querySelectorAll(sel).forEach(function (el) { el.textContent = text; });
  }
  function newId() {
    var a = new Uint8Array(12);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return (b % 36).toString(36); }).join('');
  }
  function first(name) { return String(name || '').trim().split(/\s+/)[0].replace(/[<>&"']/g, ''); }

  EB.prepare = function (tpl, config, ep) {
    if (!config || !tpl) return;
    if (q.get('book') === '0' && !q.get('lead')) return;
    cfg = config; endpoint = ep; EB.active = true;
    var c = tpl.content;

    setText(c, '[data-bk-sub]', cfg.form_sub);
    var submit = c.querySelector('button[type="submit"]');
    if (submit) submit.textContent = cfg.submit + ' →';
    var hide = c.querySelector('[data-bk-hide]');
    if (hide) hide.parentNode.removeChild(hide); // "best time to call" isn't needed when they pick a time
    if (cfg.visit === 'in-home') {
      var addr = c.querySelector('[data-bk-address]');
      if (addr) { addr.hidden = false; addr.querySelector('input').required = true; }
    }

    var p3 = c.querySelector('.mspanel[data-step="3"]');
    var p4 = document.createElement('div');
    p4.className = 'mspanel';
    p4.setAttribute('data-step', '4');
    p4.hidden = true;
    p4.innerHTML =
      '<div class="bk-hello"></div>' +
      '<span class="q">' + esc(cfg.step2_h) + '</span>' +
      '<div class="bk-tz">Times shown in ' + esc(cfg.tz_label) + '.</div>' +
      '<div class="bk-days"></div>' +
      '<div class="bk-slots"><div class="bk-loading">Loading open times…</div></div>' +
      '<div class="err"></div>' +
      '<div class="msnav"><button type="button" class="btn ghost back">← Back</button>' +
      '<button type="button" class="btn bk-confirm" disabled>Confirm booking →</button></div>';
    p3.parentNode.insertBefore(p4, p3.nextSibling);
    var bar = c.querySelector('.msbar');
    if (bar) bar.appendChild(document.createElement('span'));

    // Start loading open times now, while they fill in the form, so step 4 opens with them.
    slotsReq = get({ action: 'slots', slug: cfg.slug });
    setText(document, '[data-bk-lead]', cfg.lead);   // "we'll call to book" lines become "pick your time"
    setText(document, '[data-bk-bookp]', cfg.book_p);
    setText(document, '[data-bk-step2h]', cfg.step2_h);
    setText(document, '[data-bk-step2p]', cfg.step2_p);
    injectCss();
  };

  // Called by the page's submit handler on step 3 instead of showing "thanks".
  // The not-fit rules are checked here, so the time picker opens straight away while
  // the lead saves in the background. Booking waits for the save to finish.
  EB.onLead = function (form, data, btn) {
    var rule = notFitRule(data);
    data.action = 'lead';
    data.slug = cfg.slug;
    data.leadId = form._leadId || (form._leadId = newId());
    btn.disabled = false;
    btn.textContent = cfg.submit + ' →';
    form._data = data;
    form._saved = saveLead(form, rule);
    form._saved.catch(function () {}); // reported when they confirm a time
    if (rule) return notFit(form, rule);
    form._lead = { id: data.leadId, first: first(data.name) };
    openPicker(form);
  };

  // Rebook links land straight on the time picker.
  EB.start = function () {
    if (!EB.active || !q.get('lead')) return;
    var form = document.querySelector('.msform');
    if (!form) return;
    var id = q.get('lead');
    get({ action: 'lead', id: id }).then(function (res) {
      if (!res || !res.ok) return; // unknown lead: leave the normal form in place
      if (res.status === 'Booked') return done(form, { first: res.first, when: res.appointment, already: true });
      if (!res.qualified) return;
      form._lead = { id: id, first: res.first };
      form._rebook = true;
      openPicker(form);
    });
  };

  function saveLead(form, rule) {
    return post(form._data).then(function (res) {
      if (!res || !res.ok) throw new Error('save');
      if (res.qualified === false && !rule) notFit(form, null);
      return res;
    });
  }

  function notFitRule(data) {
    var rules = cfg.disqualify || [];
    for (var i = 0; i < rules.length; i++) {
      var raw = String(data['answer' + rules[i].question] || '');
      var value = raw.indexOf(': ') >= 0 ? raw.slice(raw.indexOf(': ') + 2) : raw;
      if (rules[i].answers.indexOf(value) >= 0) return rules[i];
    }
    return null;
  }

  function openPicker(form) {
    var p4 = form.querySelector('.mspanel[data-step="4"]');
    p4.querySelector('.bk-hello').textContent = form._lead.first ? 'Thanks, ' + form._lead.first + '.' : '';
    if (form._rebook) p4.querySelector('.back').hidden = true;
    if (form._show) form._show(3);
    loadSlots(form);
  }

  function loadSlots(form, note) {
    var p4 = form.querySelector('.mspanel[data-step="4"]');
    var daysEl = p4.querySelector('.bk-days'), slotsEl = p4.querySelector('.bk-slots');
    var confirm = p4.querySelector('.bk-confirm'), err = p4.querySelector('.err');
    confirm.disabled = true;
    err.textContent = note || '';
    daysEl.innerHTML = '';
    slotsEl.innerHTML = '<div class="bk-loading">Loading open times…</div>';
    var req = (!note && slotsReq) || get({ action: 'slots', slug: cfg.slug });
    slotsReq = null; // use the early load once; a retry fetches fresh times
    req.then(function (res) {
      if (!res || !res.ok || !res.days || !res.days.length) {
        slotsEl.innerHTML = '<div class="bk-loading">No open times this week. We\'ll call you to arrange one.</div>';
        return;
      }
      daysEl.innerHTML = res.days.map(function (d, i) {
        return '<button type="button" class="bk-day' + (i === 0 ? ' on' : '') + '" data-i="' + i + '">' + esc(d.label) + '</button>';
      }).join('');
      function showDay(i) {
        daysEl.querySelectorAll('.bk-day').forEach(function (b) { b.classList.toggle('on', Number(b.getAttribute('data-i')) === i); });
        slotsEl.innerHTML = '<div class="taps three">' + res.days[i].slots.map(function (s) {
          return '<label class="tap"><input type="radio" name="bkSlot" value="' + esc(s.start) + '"><span>' + esc(s.label) + '</span></label>';
        }).join('') + '</div>';
        confirm.disabled = true;
      }
      daysEl.querySelectorAll('.bk-day').forEach(function (b) {
        b.addEventListener('click', function () { showDay(Number(b.getAttribute('data-i'))); });
      });
      slotsEl.onchange = function () { confirm.disabled = !slotsEl.querySelector('input:checked'); };
      showDay(0);
    }).catch(function () {
      slotsEl.innerHTML = '<div class="bk-loading">We couldn\'t load open times. Please try again in a moment.</div>';
    });

    confirm.onclick = function () {
      var pick = slotsEl.querySelector('input:checked');
      if (!pick) return;
      confirm.disabled = true;
      confirm.textContent = 'Booking… a few seconds';
      err.textContent = '';
      (form._saved || Promise.resolve()).catch(function () {
        return (form._saved = saveLead(form, null)); // the background save failed: try once more
      }).then(function () {
        return post({ action: 'book', leadId: form._lead.id, start: pick.value });
      }).then(function (res) {
        confirm.textContent = 'Confirm booking →';
        if (res && res.ok) return done(form, { first: form._lead.first, when: res.when, where: res.where, already: res.already });
        if (res && res.reason === 'taken') return loadSlots(form, 'Someone just took that time. Please pick another.');
        if (res && res.reason === 'demo') return demoBlocked(form);
        confirm.disabled = false;
        err.textContent = 'Something went wrong booking that time. Please try again.';
      }).catch(function () {
        confirm.disabled = false;
        confirm.textContent = 'Confirm booking →';
        err.textContent = 'We couldn\'t reach the booking system. Please try again.';
      });
    };
  }

  function done(form, b) {
    form.innerHTML = '<div class="thanks"><div class="thanks-ic">&#10003;</div>' +
      '<h3>' + (b.already ? 'You\'re already booked' : 'You\'re booked') + (b.first ? ', ' + esc(b.first) : '') + '.</h3>' +
      '<div class="bk-card"><div><b>When</b><span>' + esc(b.when || '') + '</span></div>' +
      (b.where ? '<div><b>Where</b><span>' + esc(b.where) + '</span></div>' : '') + '</div>' +
      '<p>We\'ve emailed your confirmation, and a calendar invite is on its way. We\'ll call you shortly to confirm.</p>' +
      '<p class="muted">Example page: this demo books onto a real test calendar.</p></div>';
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function notFit(form, rule) {
    form.innerHTML = '<div class="thanks"><h3>Thanks for asking.</h3><p>' +
      esc(rule ? rule.message : 'This service isn\'t a fit for your answers, but we\'ve saved your details and may be in touch.') + '</p></div>';
  }

  function demoBlocked(form) {
    form.innerHTML = '<div class="thanks"><h3>Demo limit</h3><p>This example page only books for test email addresses. ' +
      'On a real page, you\'d be booked now and get your confirmation email.</p></div>';
  }

  function panelError(form, msg) {
    var panels = form.querySelectorAll('.mspanel');
    for (var i = 0; i < panels.length; i++) {
      if (!panels[i].hidden) { var e = panels[i].querySelector('.err'); if (e) e.textContent = msg; return; }
    }
  }

  function post(body) {
    return fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }
  function get(params) {
    return fetch(endpoint + '?' + new URLSearchParams(params).toString()).then(function (r) { return r.json(); });
  }

  function injectCss() {
    var css =
      '.bk-hello{font-weight:700;color:var(--ex-deep);margin-top:.4rem}' +
      '.bk-tz{font-size:.8rem;color:#7b8b96;margin:-.2rem 0 .6rem}' +
      '.bk-days{display:flex;gap:8px;overflow-x:auto;padding-bottom:6px;margin-bottom:10px;scrollbar-width:thin}' +
      '.bk-day{flex:none;border:1.5px solid var(--ex-line);background:#fbfcfd;border-radius:999px;padding:8px 14px;font:inherit;font-size:.86rem;font-weight:600;color:var(--ex-ink);cursor:pointer;white-space:nowrap}' +
      '.bk-day.on{background:var(--ex-accent);border-color:var(--ex-accent);color:#fff}' +
      '.bk-slots{min-height:120px}' +
      '.bk-loading{font-size:.9rem;color:#7b8b96;padding:18px 0}' +
      '.bk-card{text-align:left;background:color-mix(in srgb,var(--ex-accent) 8%,#fff);border-radius:12px;padding:12px 16px;margin:.6rem 0 1rem}' +
      '.bk-card div{display:flex;gap:12px;padding:4px 0;font-size:.95rem}' +
      '.bk-card b{flex:none;width:58px;color:var(--ex-deep)}' +
      '.bk-card span{color:var(--ex-ink)}';
    var s = document.createElement('style');
    s.textContent = css;
    document.head.appendChild(s);
  }
})();
