#!/usr/bin/env python3
"""Build the on-page needs assessment forms from data/assessments.json.

Each form's markup is written between <!-- assessment:start --> and
<!-- assessment:end --> on its page. The look lives in
assets/needs-assessment.css and the behaviour (steps, checks, sending) in
assets/needs-assessment.js. Run from the repo root:

    python3 tools/build-assessments.py          # write the pages
    python3 tools/build-assessments.py --check  # fail if a page is out of date
"""
import html, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
START, END = "<!-- assessment:start -->", "<!-- assessment:end -->"
ASSET_V = "20261227"
e = lambda s: html.escape(str(s), quote=True)


def field(f, uid):
    name, label, typ = f["name"], f["label"], f["type"]
    req = f.get("required", True)
    sheet = f.get("sheet", label)
    hint = f'<small>{e(f["hint"])}</small>' if f.get("hint") else ""
    attrs = f' name="{e(name)}" data-label="{e(sheet)}"'
    if req:
        attrs += " required"
    if f.get("msg"):
        attrs += f' data-msg="{e(f["msg"])}"'
    if typ in ("checks", "radio"):
        itype = "checkbox" if typ == "checks" else "radio"
        opts = "".join(
            f'<label><input type="{itype}" name="{e(name)}" value="{e(o)}"> {e(o)}</label>' for o in f["options"])
        other = ""
        if f.get("other"):
            opts += f'<label><input type="{itype}" name="{e(name)}" value="Other" data-other> Other</label>'
            other = (f'<input class="sna-other" type="text" data-other-for="{e(name)}" '
                     f'placeholder="Tell us more" aria-label="{e(label)}: other" hidden>')
        need = f' data-need="{e(name)}"' if req else ""
        msg = f' data-msg="{e(f["msg"])}"' if f.get("msg") else ""
        return (f'<div class="sna-field">{e(label)}{hint}<div class="sna-choice"{need}{msg} '
                f'data-label="{e(sheet)}" role="group" aria-label="{e(label)}">{opts}</div>{other}</div>')
    if typ == "select":
        opts = '<option value="">Choose one</option>' + "".join(f"<option>{e(o)}</option>" for o in f["options"])
        ctrl = f"<select{attrs}>{opts}</select>"
    elif typ == "textarea":
        ctrl = f'<textarea{attrs} rows="3"></textarea>'
    else:
        extra = ""
        if typ == "number":
            extra += f' min="{f.get("min", 0)}" inputmode="numeric"'
        if typ == "tel":
            extra += ' inputmode="tel" autocomplete="tel"'
        if typ == "email":
            extra += ' data-lc="email" autocomplete="email"'
        if typ == "url":
            extra += ' inputmode="url"'
        if f.get("check"):
            extra += f' data-check="{e(f["check"])}"'
        if f.get("placeholder"):
            extra += f' placeholder="{e(f["placeholder"])}"'
        if f.get("auto"):
            extra += f' autocomplete="{e(f["auto"])}"'
        ctrl = f'<input type="{e(typ)}"{attrs}{extra}>'
    return f'<label class="sna-field">{e(label)}{hint}{ctrl}</label>'


def step_html(step):
    out, row = [], []
    def flush():
        if row:
            out.append('<div class="sna-row">' + "".join(row) + "</div>" if len(row) > 1 else row[0])
            row.clear()
    for f in step["fields"]:
        h = field(f, f["name"])
        if f.get("half"):
            row.append(h)
            if len(row) == 2:
                flush()
        else:
            flush()
            out.append(h)
    flush()
    return out


def block(cfg):
    steps = cfg["steps"]
    n = len(steps)
    facts = "".join(f"<li><b>Step {i+1}.</b> {e(s['summary'])}</li>" for i, s in enumerate(steps))
    fs = []
    for i, s in enumerate(steps):
        inner = "\n                  ".join(step_html(s))
        if i == n - 1:
            inner += '\n                  <label class="sna-hp" aria-hidden="true">Leave this empty<input name="hp_field" tabindex="-1" autocomplete="off"></label>'
        fs.append(f'''                <fieldset class="sna-step" data-title="{e(s['title'])}">
                  {inner}
                </fieldset>''')
    fieldsets = "\n".join(fs)
    i = cfg["intro"]
    return f'''{START}
      <!-- Built by tools/build-assessments.py from data/assessments.json. Edit the data file, not this block. -->
      <section id="assessment">
        <div class="wrap">
          <div class="center">
            <h2 class="t">{e(cfg['heading'])}</h2>
            <p class="sub">{e(cfg['sub'])}</p>
          </div>
          <div class="sna-card" data-form="{e(cfg['form'])}" data-event="{e(cfg['event'])}" data-title-field="{e(cfg['title_field'])}">
            <div class="sna-intro">
              <div class="sna-head">
                <span class="sna-count">{e(i['pill'])}</span>
                <h3 class="sna-title">{e(i['title'])}</h3>
                <p class="sna-sub">{e(i['sub'])}</p>
              </div>
              <div class="sna-body">
                <ul class="sna-facts">{facts}</ul>
                <button class="btn btn-lg sna-start" type="button">{e(i['button'])}</button>
              </div>
            </div>
            <form class="sna-form" novalidate hidden>
              <div class="sna-head">
                <span class="sna-count sna-step-count">Step 1 of {n}</span>
                <h3 class="sna-title sna-step-title">{e(steps[0]['title'])}</h3>
              </div>
              <div class="sna-body">
{fieldsets}
                <p class="sna-error" role="alert" hidden></p>
                <div class="sna-actions">
                  <button class="btn btn-ghost sna-back" type="button">Back</button>
                  <button class="btn sna-next" type="button">Next</button>
                  <button class="btn sna-submit" type="submit" hidden>{e(cfg['submit'])}</button>
                </div>
              </div>
            </form>
            <div class="sna-done" hidden>
              <div class="sna-head">
                <span class="sna-count">Done</span>
                <h3 class="sna-title">Thank you</h3>
              </div>
              <div class="sna-body">
                <p class="sna-done-msg">{e(cfg['done'])}</p>
                <p class="sna-note">Questions in the meantime? Email hello@marketinginaction.xyz.</p>
              </div>
            </div>
          </div>
        </div>
      </section>
      <link rel="stylesheet" href="/assets/needs-assessment.css?v={ASSET_V}">
      <script src="/assets/lead-checks.js" defer></script>
      <script src="/assets/needs-assessment.js?v={ASSET_V}" defer></script>
      {END}'''


def main():
    check = "--check" in sys.argv
    data = json.loads((ROOT / "data/assessments.json").read_text())
    stale = []
    for cfg in data["forms"]:
        p = ROOT / cfg["page"]
        s = p.read_text(encoding="utf-8")
        if START not in s or END not in s:
            sys.exit(f"{cfg['page']}: missing {START} / {END} markers")
        new = re.sub(re.escape(START) + r".*?" + re.escape(END), lambda m: block(cfg), s, count=1, flags=re.S)
        if new != s:
            stale.append(cfg["page"])
            if not check:
                p.write_text(new, encoding="utf-8")
    if check and stale:
        sys.exit("Out of date, run python3 tools/build-assessments.py: " + ", ".join(stale))
    print(("checked" if check else "built") + f" {len(data['forms'])} forms" + (f", updated: {', '.join(stale)}" if stale and not check else ""))


if __name__ == "__main__":
    main()
