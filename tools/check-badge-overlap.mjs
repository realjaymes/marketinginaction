#!/usr/bin/env node
/*
Check that badges sit fully inside their card, clear of its border.

Why this exists
---------------
The "Rate locked for your term" badge (.seal) on the Academy pages hung off
the corner of the hero card on desktop and, on phones, sat flush on the
card's bottom border, where the rounded corner cut into it. MIA cards keep
every chip and badge inside the border with clear space around it, so this
script measures each badge in a real headless browser and fails when one
crosses or touches its card's edge.

Usage
-----
  node tools/check-badge-overlap.mjs URL [URL ...]
  node tools/check-badge-overlap.mjs --widths 390,768,1280 --sel ".seal" URL

The local server must already be running (python3 -m http.server 8000).

For each URL and width it finds every element matching --sel (default
".seal"), finds its card (the nearest ancestor with a visible border), and
reports:
  hidden   the badge is not shown at this width
  ok       the badge, with its shadow, is at least --gap px (default 8) inside
           the card's border on every side and clear of the rounded corners
  OVERLAP  the badge crosses or touches the card edge, with the side and the
           measured distance
Exit code 1 when any badge overlaps.
*/
import { spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { existsSync, readdirSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
let widths = [390, 768, 1280];
let sel = ".seal";
let gap = 8;
const urls = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--widths") widths = args[++i].split(",").map(Number);
  else if (args[i] === "--sel") sel = args[++i];
  else if (args[i] === "--gap") gap = Number(args[++i]);
  else urls.push(args[i]);
}
if (!urls.length) {
  console.error('usage: node tools/check-badge-overlap.mjs [--widths 390,768,1280] [--sel ".seal"] [--gap 8] URL [URL ...]');
  process.exit(2);
}

function findChrome() {
  const base = join(homedir(), "Library/Caches/ms-playwright");
  for (const dir of readdirSync(base).filter((d) => d.startsWith("chromium_headless_shell"))) {
    for (const sub of readdirSync(join(base, dir))) {
      const bin = join(base, dir, sub, "chrome-headless-shell");
      if (existsSync(bin)) return bin;
    }
  }
  throw new Error("Playwright chromium_headless_shell not found under " + base);
}

const profile = mkdtempSync(join(tmpdir(), "badge-check-"));
const chrome = spawn(findChrome(), [
  "--headless", "--disable-gpu", "--hide-scrollbars",
  `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cdpTarget() {
  for (let i = 0; i < 50; i++) {
    try {
      const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(200);
  }
  throw new Error("Chrome DevTools endpoint did not come up");
}

function connect(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else listeners.forEach((fn) => fn(msg));
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      pending.set(n, { resolve, reject });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const opened = new Promise((r) => (ws.onopen = r));
  return { ws, send, opened, on: (fn) => listeners.push(fn) };
}

// Runs in the page. Returns one result per badge.
const measure = (sel, gap) => {
  const px = (v) => parseFloat(v) || 0;
  return [...document.querySelectorAll(sel)].map((el) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (cs.display === "none" || cs.visibility === "hidden" || r.width === 0) return { state: "hidden" };
    let card = el.parentElement;
    while (card && px(getComputedStyle(card).borderBottomWidth) === 0) card = card.parentElement;
    if (!card) return { state: "no card" };
    const ccs = getComputedStyle(card);
    const c = card.getBoundingClientRect();
    const bw = px(ccs.borderBottomWidth);
    const rad = px(ccs.borderBottomLeftRadius);
    // Badge box plus its hard shadow (offset shadows only grow right and down).
    const sh = (cs.boxShadow.match(/(-?\d+(?:\.\d+)?)px\s+(-?\d+(?:\.\d+)?)px/) || [0, 0, 0]).slice(1).map(Number);
    const b = { l: r.left, t: r.top, r: r.right + Math.max(0, sh[0]), btm: r.bottom + Math.max(0, sh[1]) };
    const ins = { left: b.l - c.left - bw, right: c.right - bw - b.r, top: b.t - c.top - bw, bottom: c.bottom - bw - b.btm };
    const bad = Object.entries(ins).filter(([, v]) => v < gap).map(([k, v]) => `${k} ${v.toFixed(1)}px`);
    // Rounded bottom corners: a badge corner inside the curve's square must stay inside the curve with the gap to spare.
    const corner = (cx, cy, x, y, left) => {
      if (y <= cy || (left ? x >= cx : x <= cx)) return Infinity;
      return rad - bw - Math.hypot(x - cx, y - cy);
    };
    const cl = corner(c.left + rad, c.bottom - rad, b.l, b.btm, true);
    const cr = corner(c.right - rad, c.bottom - rad, b.r, b.btm, false);
    if (cl < gap) bad.push(`bottom-left corner ${cl.toFixed(1)}px`);
    if (cr < gap) bad.push(`bottom-right corner ${cr.toFixed(1)}px`);
    return bad.length ? { state: "OVERLAP", detail: bad.join(", ") } : { state: "ok" };
  });
};

async function main() {
  const c = connect(await cdpTarget());
  await c.opened;
  await c.send("Page.enable");
  await c.send("Runtime.enable");
  let failed = false;
  for (const url of urls) {
    for (const width of widths) {
      await c.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 600 });
      const loaded = new Promise((r) => c.on((m) => m.method === "Page.loadEventFired" && r()));
      await c.send("Page.navigate", { url });
      await Promise.race([loaded, sleep(15000)]);
      await sleep(1200); // let entry animations finish
      const res = await c.send("Runtime.evaluate", {
        expression: `(${measure.toString()})(${JSON.stringify(sel)}, ${gap})`,
        returnByValue: true,
      });
      const list = res.result.value || [];
      if (!list.length) { console.log(`${url} @${width}: no ${sel}`); continue; }
      list.forEach((m, i) => {
        if (m.state === "OVERLAP") failed = true;
        console.log(`${url} @${width}${list.length > 1 ? ` #${i + 1}` : ""}: ${m.state}${m.detail ? " (" + m.detail + ")" : ""}`);
      });
    }
  }
  c.ws.close();
  return failed ? 1 : 0;
}

main()
  .then((code) => done(code))
  .catch((e) => { console.error(e.message); done(1); });

function done(code) {
  chrome.kill();
  setTimeout(() => { rmSync(profile, { recursive: true, force: true }); process.exit(code); }, 300);
}
