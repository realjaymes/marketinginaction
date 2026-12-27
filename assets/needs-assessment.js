/*
 * needs-assessment.js: the on-page needs assessment forms on the schools,
 * Corporate and SME Team Training pages. Markup is built by
 * tools/build-assessments.py from data/assessments.json.
 *
 * Each .sna-card is one form: an intro with a Start button, then steps with
 * Back, Next and Send. Every link to #assessment on the page opens it. Each
 * step is checked before moving on (required fields, at least one choice,
 * email typos through lead-checks.js, phone numbers). Answers post as JSON to
 * the Apps Script in tools/academy-enquiries-apps-script.gs, which writes one
 * row to the form's tab in the MIA Academy Enquiries sheet and emails James.
 * With no ENDPOINT the answers open as an email to hello@ instead.
 *
 * dataLayer events: <event>_start when the form opens, <event>_submit when sent.
 */
(function () {
  // The Apps Script web app on realjaymes@gmail.com. Empty until it is deployed.
  var ENDPOINT = 'https://script.google.com/macros/s/AKfycbxWQrce_BEF3ZBNbnI9KhV5Mt7bHBa_JJFywd1NJkrjjLQWIPkzXkxeFtYeP6MH4SdD/exec';
  var MAIL = 'hello@marketinginaction.xyz';

  function push(o) { (window.dataLayer = window.dataLayer || []).push(o); }
  // A Nigerian mobile number: 0803..., 803... or +234 803...
  function ngOk(v) { var d = v.replace(/\D/g, ''); if (d.indexOf('234') === 0) d = d.slice(3); if (d.charAt(0) === '0') d = d.slice(1); return /^[789][01]\d{8}$/.test(d); }
  // Any phone number with a country code or a local number: 7 to 15 digits.
  function intlOk(v) { var d = v.replace(/\D/g, ''); return d.length >= 7 && d.length <= 15 && !/^(\d)\1+$/.test(d); }
  function urlOk(v) { return /^(https?:\/\/)?[^\s.]+\.[^\s]{2,}$/i.test(v.trim()); }
  function mark(el, bad) { el.setAttribute('aria-invalid', bad ? 'true' : 'false'); }

  function setup(card) {
    var form = card.querySelector('.sna-form'), intro = card.querySelector('.sna-intro'), done = card.querySelector('.sna-done');
    var steps = [].slice.call(form.querySelectorAll('.sna-step'));
    var back = form.querySelector('.sna-back'), next = form.querySelector('.sna-next'), submit = form.querySelector('.sna-submit');
    var errBox = form.querySelector('.sna-error'), event = card.dataset.event, current = 0, started = false;
    if (window.LeadChecks) window.LeadChecks.attach(form);

    function top() { card.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
    function open() {
      if (!done.hidden) return;
      intro.hidden = true; form.hidden = false; show(current);
      if (!started) { started = true; push({ event: event + '_start' }); }
    }
    function show(i) {
      current = i;
      steps.forEach(function (s, k) { s.classList.toggle('is-on', k === i); });
      form.querySelector('.sna-step-count').textContent = 'Step ' + (i + 1) + ' of ' + steps.length;
      form.querySelector('.sna-step-title').textContent = steps[i].dataset.title;
      next.hidden = i === steps.length - 1;
      submit.hidden = i !== steps.length - 1;
      errBox.hidden = true;
    }
    function fail(m) { errBox.textContent = m; errBox.hidden = false; }

    // "Other" shows a text box, which is then required.
    form.addEventListener('change', function (e) {
      var t = e.target, box = t.closest('.sna-choice');
      if (!box) return;
      var otherIn = box.parentNode.querySelector('.sna-other');
      if (otherIn) {
        var on = !!box.querySelector('[data-other]:checked');
        otherIn.hidden = !on; otherIn.required = on;
        if (on && t.hasAttribute('data-other')) otherIn.focus();
      }
      if (box.querySelector('input:checked')) mark(box, false);
    });

    function checkStep(i) {
      var step = steps[i], problem = '';
      step.querySelectorAll('input, select, textarea').forEach(function (el) {
        if (el.type === 'checkbox' || el.type === 'radio' || el.closest('.sna-hp') || el.hidden) return;
        var v = el.value.trim(), bad = !el.checkValidity();
        if (el.required && !v) bad = true;
        if (v && el.dataset.check === 'ng' && !ngOk(v)) bad = true;
        if (v && el.dataset.check === 'intl' && !intlOk(v)) bad = true;
        if (v && el.type === 'url') { if (!/^https?:\/\//i.test(v) && urlOk(v)) el.value = 'https://' + v; bad = !urlOk(el.value); }
        mark(el, bad);
        if (bad && !problem) {
          problem = el.type === 'email' && window.LeadChecks ? window.LeadChecks.msg(el) || 'Please check your email address.'
            : el.dataset.check === 'ng' ? 'Please check your WhatsApp number, for example 0803 000 0000.'
            : el.dataset.check === 'intl' ? 'Please check your phone number, for example +234 812 654 6251.'
            : el.type === 'url' ? 'Please check your website address.'
            : el.dataset.msg || (el.classList.contains('sna-other') ? 'Please tell us what "Other" means.' : 'Please fill in every field that is not marked optional.');
        }
      });
      step.querySelectorAll('[data-need]').forEach(function (box) {
        var bad = !box.querySelector('input:checked');
        mark(box, bad);
        if (bad && !problem) problem = box.dataset.msg || 'Please choose at least one option for "' + box.getAttribute('aria-label') + '".';
      });
      return problem;
    }

    // Answers in page order, as label and value pairs, so the sheet can add a column for any new question.
    function answers() {
      var out = [];
      form.querySelectorAll('[data-label]').forEach(function (el) {
        var v;
        if (el.classList.contains('sna-choice')) {
          var otherIn = el.parentNode.querySelector('.sna-other');
          v = [].slice.call(el.querySelectorAll('input:checked')).map(function (c) {
            return c.hasAttribute('data-other') && otherIn && otherIn.value.trim() ? 'Other: ' + otherIn.value.trim() : c.value;
          }).join(', ');
        } else v = el.value.trim();
        out.push({ name: el.getAttribute('name') || '', label: el.dataset.label, value: v });
      });
      return out;
    }

    card.querySelector('.sna-start').addEventListener('click', function () { open(); top(); });
    document.querySelectorAll('a[href="#assessment"]').forEach(function (a) {
      a.addEventListener('click', function (e) { e.preventDefault(); open(); top(); });
    });
    if (location.hash === '#assessment') open();
    next.addEventListener('click', function () { var p = checkStep(current); if (p) return fail(p); show(current + 1); top(); });
    back.addEventListener('click', function () {
      if (current === 0) { form.hidden = true; intro.hidden = false; top(); return; }
      show(current - 1); top();
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      for (var i = 0; i < steps.length; i++) { var p = checkStep(i); if (p) { show(i); return fail(p); } }
      if (form.querySelector('[name="hp_field"]').value) return;
      var q = new URLSearchParams(location.search), list = answers(), by = {};
      list.forEach(function (a) { by[a.name] = a.value; });
      var ref = (function () { try { return document.referrer ? new URL(document.referrer).hostname : ''; } catch (_) { return ''; } })();
      var data = {
        form: card.dataset.form,
        title: by[card.dataset.titleField] || '',
        name: by.name || '',
        email: by.email || '',
        answers: list,
        pageUrl: location.href.split('#')[0],
        utmSource: q.get('utm_source') || ref, utmMedium: q.get('utm_medium') || '', utmCampaign: q.get('utm_campaign') || ''
      };
      var finish = function () {
        form.hidden = true; done.hidden = false; top();
        push({ event: event + '_submit', form: data.form });
      };
      if (!ENDPOINT) {
        var body = list.filter(function (a) { return a.value; }).map(function (a) { return a.label + ': ' + a.value; }).join('\n');
        location.href = 'mailto:' + MAIL + '?subject=' + encodeURIComponent(data.form + ' needs assessment: ' + data.title) + '&body=' + encodeURIComponent(body);
        card.querySelector('.sna-done-msg').textContent = 'Your email app should open with your answers. Press send to finish.';
        return finish();
      }
      submit.disabled = true; var label = submit.textContent; submit.textContent = 'Sending...';
      fetch(ENDPOINT, { method: 'POST', mode: 'no-cors', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(data) })
        .then(finish)
        .catch(function () { submit.disabled = false; submit.textContent = label; fail("Your answers didn't send. Check your connection and try again."); });
    });
  }

  function init() { document.querySelectorAll('.sna-card[data-form]').forEach(setup); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
