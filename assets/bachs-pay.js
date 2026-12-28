/* MIA Academy: Bachs checkout for the programs that live in the learning app.
 *
 * The program sales pages keep their Selar buy links and their prefill modal. This script sits behind the modal.
 * After the buyer's details are captured (and every analytics event has fired), the page calls miaBachsPay().
 * It asks the learning app for a Bachs checkout (POST /checkout) and sends the buyer to the Bachs payment page.
 * If the app cannot make one within 8 seconds, the buyer goes to the program's Selar link instead, so no sale is lost.
 *
 * A link stays on Selar when it carries a coupon or an affiliate code, because the app sells at list price only.
 * Selar slug -> app catalog id is the table below. The app (mia-academy-app, src/bachs-catalog.js) holds the prices.
 */
(function () {
  'use strict';
  var API = 'https://academy.marketinginaction.xyz/checkout';
  var TIMEOUT_MS = 8000;
  var ON_BACHS = {
    onlinemarketingbundle: 'mentorship',
    marketingprogram: 'bootcamp-pro',
    digitalincomemadeeasy: 'dime',
    dimemasterclass: 'dime-masterclass',
    dollarblueprint: 'blueprint'
  };
  var SHEET = 'https://script.google.com/macros/s/AKfycbxLVrPk0NzVImYcPVo5X_IONzaGzEmwLUpANs-OD2hMCUfMNNZ_WK6QmdSEd0venQc/exec';
  var SELAR_ONLY_PARAM = /(^|&)(coupon|ref|aff|affiliate|discount|promo)=/i;

  /* Christmas half price. Until its program's end time every buy link carries its Selar coupon, so the buyer pays half on Selar,
   * and a strip at the top of the page says so. After that the script does nothing here and the links go back to Bachs at list
   * price on their own. Each end is 10:59 PM Lagos, the end time the Selar dashboard shows for that coupon, so a page never offers
   * a coupon Selar has stopped accepting. */
  var DEC31 = { at: Date.parse('2026-12-31T22:59:00+01:00'), label: '31 December' };
  var OFFER = {
    digitalincomemadeeasy: { code: 'DIME50', now: '₦22,500', was: '₦45,000', end: DEC31 },
    dimemasterclass: { code: 'MASTERCLASS50', now: '₦5,000', was: '₦10,000', end: DEC31 },
    dollarblueprint: { code: 'BLUEPRINT50', now: '₦10,000', was: '₦20,000', end: DEC31 },
    marketingprogram: { code: 'BOOTCAMP50', now: '₦37,500', was: '₦75,000', note: 'Bootcamp Pro', end: DEC31 },
    onlinemarketingbundle: { code: 'MENTORSHIP50', now: '₦22,500', was: '₦45,000', end: DEC31 }
  };
  function offerFor(href) {
    var m = /selar\.(?:com|co)\/([^/?#]+)/i.exec(href || '');
    var o = m && OFFER[m[1].toLowerCase()];
    return o && Date.now() < o.end.at ? o : null;
  }

  /* Giveaway places. A winner's link (marketinginaction.xyz/book/?gift=MIAGIFT) turns the gift on in that browser until the
   * Selar coupon ends. While it is on, every program buy link carries the one store-wide 100% coupon MIAGIFT in place of the
   * half price one, so the place costs nothing on Selar, and the book page sends the winner to the program sales pages. The
   * coupon ends 10:59 PM Lagos on 4 January. Only the five program links get it. */
  var GIFT = {
    code: 'MIAGIFT', until: Date.parse('2027-01-04T22:59:00+01:00'),
    programs: ['digitalincomemadeeasy', 'dimemasterclass', 'dollarblueprint', 'marketingprogram', 'onlinemarketingbundle']
  };
  function giftOn() {
    if (Date.now() >= GIFT.until) return false;
    var q = '';
    try { q = new URLSearchParams(window.location.search).get('gift') || ''; } catch (err) {}
    if (q.toUpperCase() === GIFT.code) { try { window.localStorage.setItem('miaGift', GIFT.code); } catch (err) {} return true; }
    try { return window.localStorage.getItem('miaGift') === GIFT.code; } catch (err) { return false; }
  }
  window.miaGift = function () { return giftOn() ? GIFT.code : ''; };
  function useCoupon(href, code) {
    return /[?&]coupon=/i.test(href) ? href.replace(/([?&])coupon=[^&#]*/i, '$1coupon=' + code) : href.replace(/add_to_cart=1/i, 'add_to_cart=1&coupon=' + code);
  }
  function sayCheckoutOnSelar() {
    var walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null), t;
    while ((t = walk.nextNode())) {
      if (t.nodeValue.indexOf('checkout on Bachs') > -1) t.nodeValue = t.nodeValue.split('checkout on Bachs').join('checkout on Selar');
    }
  }
  function topBar() {
    var s = document.querySelector('.announcement-bar');
    if (!s) {
      s = document.createElement('div');
      s.style.cssText = 'background:#1C1C1C;color:#fff;text-align:center;font-weight:700;font-size:.9rem;line-height:1.4;padding:10px 16px;';
      document.body.insertBefore(s, document.body.firstChild);
    }
    s.id = 'miaXmasStrip';
    return s;
  }
  function applyGift() {
    var given = false;
    Array.prototype.forEach.call(document.querySelectorAll('a[href*="selar.com"][href*="add_to_cart"]'), function (a) {
      var m = /selar\.(?:com|co)\/([^/?#]+)/i.exec(a.href);
      if (!m || GIFT.programs.indexOf(m[1].toLowerCase()) < 0) return;
      a.href = useCoupon(a.href, GIFT.code);
      given = true;
    });
    if (!given) return;
    // A winner came to claim a free place, so nothing pops up over the page: no exit-intent popup, no purchase notifications.
    var calm = document.createElement('style');
    calm.textContent = '#exitOverlay,.exit-overlay,#purchaseNotification,.purchase-notification{display:none!important}';
    document.head.appendChild(calm);
    sayCheckoutOnSelar();
    topBar().textContent = 'Your free place from the Christmas giveaway: your gift code is applied at checkout on Selar, so you pay nothing.';
  }

  function applyOffer() {
    if (giftOn()) { applyGift(); return; }
    var shown = null;
    Array.prototype.forEach.call(document.querySelectorAll('a[href*="selar.com"][href*="add_to_cart"]'), function (a) {
      var o = offerFor(a.href);
      if (!o || /[?&]coupon=/i.test(a.href)) return;
      a.href = a.href.replace(/add_to_cart=1/i, 'add_to_cart=1&coupon=' + o.code);
      shown = shown || o;
    });
    if (!shown || byId('miaXmasStrip')) return;
    /* The coupon checkout is on Selar, so the page's trust lines say Selar while the offer runs. The page's own announcement bar
     * names the list price, so its text is replaced for the offer, or a bar is added when none exists. */
    sayCheckoutOnSelar();
    topBar().textContent = 'Christmas half price: ' + (shown.note ? shown.note + ' is ' : '') + shown.now + ' instead of ' + shown.was +
      ' until ' + shown.end.label + '. The discount is applied at checkout.';
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', applyOffer); else applyOffer();

  /* The catalog id for a Selar buy link, or '' when the link stays on Selar. */
  function route(href) {
    var m = /selar\.(?:com|co)\/([^/?#]+)/i.exec(href || '');
    var program = m && ON_BACHS[m[1].toLowerCase()];
    if (!program) return '';
    var query = (String(href).split('#')[0].split('?')[1]) || '';
    return SELAR_ONLY_PARAM.test(query) ? '' : program;
  }

  /* +234... for a Nigerian number, or the number as typed when it starts with + or 00. */
  function e164(raw) {
    var s = String(raw || '').trim(), d = s.replace(/\D/g, '');
    if (!d) return '';
    if (s.charAt(0) === '+') return '+' + d;
    if (d.indexOf('00') === 0) return '+' + d.slice(2);
    if (d.indexOf('234') === 0 && d.length >= 13) return '+' + d;
    if (d.charAt(0) === '0') return '+234' + d.slice(1);
    return '+234' + d;
  }
  function phoneOk(raw) { var n = e164(raw).replace(/\D/g, ''); return n.length >= 8 && n.length <= 15; }

  /* The Checkout Intents row for this buy click, as the JSON the page posts to the sheet. The row says which checkout the buyer is
   * heading to: `checkout` is bachs or selar, and a Bachs row also carries checkout=bachs on its Page URL, the one column the sheet's
   * script writes for sure. Bachs carts reach Brevo from the learning app when Bachs reports the checkout expired, so a Zap that adds
   * cart rows to Brevo must skip rows whose Page URL contains checkout=bachs. A Selar row keeps its plain Page URL. */
  var selarRow = null;
  window.miaBachsIntent = function (selarHref, row) {
    var bachs = !!route(selarHref);
    selarRow = bachs ? { name: row.name, email: row.email, phone: row.phone, product: row.product, pageUrl: row.pageUrl, checkout: 'selar' } : null;
    row.checkout = bachs ? 'bachs' : 'selar';
    if (bachs) { try { var u = new URL(row.pageUrl); u.searchParams.set('checkout', 'bachs'); row.pageUrl = u.toString(); } catch (err) {} }
    return JSON.stringify(row);
  };
  /* The buyer goes to Selar after all, so the cart is Selar's: log a second row without the Bachs tag. */
  function logSelarFallback() {
    if (!selarRow) return;
    var row = selarRow; selarRow = null;
    try { fetch(SHEET, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(row) }); } catch (err) {}
  }

  function byId(id) { return document.getElementById(id); }
  var labelHtml = null;
  /* The modal's phone field is required on the Bachs route (the payment page needs a number) and optional on Selar. */
  function setMode(bachs) {
    var input = byId('prefillPhone'), label = input && input.parentNode && input.parentNode.querySelector('label');
    if (input) { if (bachs) input.setAttribute('required', ''); else input.removeAttribute('required'); }
    if (label) {
      if (labelHtml === null) labelHtml = label.innerHTML;
      label.innerHTML = bachs ? 'Phone Number (WhatsApp) *' : labelHtml;
    }
    var trust = document.querySelector('.prefill-modal__trust');
    if (trust) trust.textContent = bachs ? 'Secure checkout on Bachs' : 'Secure checkout on Selar';
  }
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest && e.target.closest('a[href*="selar.com"][href*="add_to_cart"]');
    if (a) setMode(!!route(a.href));
  }, true);

  function openModal() {
    var m = byId('prefillModal');
    if (m && !m.classList.contains('open')) { m.classList.add('open'); document.body.style.overflow = 'hidden'; }
  }
  function note(msg) {
    var input = byId('prefillPhone'), n = byId('prefillPhoneNote');
    if (!input) return;
    if (!n) {
      n = document.createElement('p'); n.id = 'prefillPhoneNote'; n.setAttribute('role', 'alert');
      n.style.cssText = 'margin:6px 0 0;font-size:.8rem;font-weight:700;color:#B3261E;';
      input.parentNode.appendChild(n);
    }
    n.textContent = msg; n.style.display = msg ? '' : 'none';
  }

  /* Called at the top of the page's submit. Returns true when the buyer must add a phone number first. */
  window.miaBachsGate = function (selarHref, phoneRaw) {
    if (!route(selarHref)) return false;
    var input = byId('prefillPhone'), typed = input ? input.value : phoneRaw;
    if (phoneOk(typed)) { note(''); return false; }
    setMode(true); openModal();
    note('Add your WhatsApp number so we can send your access.');
    try { input.focus(); } catch (err) {}
    return true;
  };

  function busy(on) {
    var b = document.querySelector('#prefillForm .prefill-modal__btn');
    if (!b) return;
    if (on) { b.setAttribute('data-label', b.innerHTML); b.innerHTML = 'Opening checkout...'; b.disabled = true; }
    else { if (b.hasAttribute('data-label')) b.innerHTML = b.getAttribute('data-label'); b.disabled = false; }
  }
  window.addEventListener('pageshow', function (e) { if (e.persisted) busy(false); });

  /* Sends the buyer to Bachs, or to the Selar link on any failure. Returns true when the program is on Bachs. */
  window.miaBachsPay = function (selarHref, name, email, selarFallbackUrl) {
    var program = route(selarHref);
    if (!program) return false;
    var input = byId('prefillPhone'), phone = e164(input ? input.value : '');
    var left = false;
    function go(u) { if (left) return; left = true; window.location.href = u; }
    function fallback() { if (!left) logSelarFallback(); go(selarFallbackUrl); }
    openModal(); busy(true);
    var timer = setTimeout(fallback, TIMEOUT_MS);
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    try {
      fetch(API, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctl ? ctl.signal : undefined,
        body: JSON.stringify({ program: program, name: name, email: email, phone: phone })
      }).then(function (r) {
        return r.json().then(function (j) { if (!r.ok || !j || typeof j.checkout_url !== 'string') throw j; return j; });
      }).then(function (j) {
        var host = ''; try { host = new URL(j.checkout_url).hostname; } catch (err) {}
        if (!/(^|\.)bachs\.io$/.test(host)) throw j;
        clearTimeout(timer);
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({ event: 'bachs_checkout_open', item_id: program, value: Number(j.amount), currency: j.currency, transaction_id: j.order_id });
        go(j.checkout_url);
      }).catch(function () { clearTimeout(timer); if (ctl) { try { ctl.abort(); } catch (err) {} } fallback(); });
    } catch (err) { clearTimeout(timer); fallback(); }
    return true;
  };
})();
