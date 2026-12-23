#!/usr/bin/env python3
"""Write example rows for a niche tab of the MIA Acquisition View Leads sheet.

Why this exists
---------------
Every niche has a tab of 30 made-up leads in the "MIA Acquisition View Leads"
Google Sheet, shown to prospects on the strategy call as examples of what the
ads deliver. The rows must match that niche's example page
(/acquisition/[slug]/example/): columns F, G and H are the page's first three
form questions with the same answer options, Source is the made-up business
name plus " LP" (landing page), and Page URL is the example page with ad
parameters, so a click lands on the page that "produced" the lead.

This script builds those rows from data/example-pages.json, so a new niche's
tab is one command instead of hand-typed data.

Usage::

    python3 tools/view-leads-rows.py kitchen-remodeling            # TSV to stdout
    python3 tools/view-leads-rows.py siding --rows 30 --end 2026-11-20

Paste the output into a duplicated niche tab at A1 (it includes the header
row). UTM Campaign values are 18 digits, so the column must be plain text or
Sheets rounds them; the script prefixes them with an apostrophe when --typed is
given, for typing straight into cells.

Rows are seeded by slug, so the same niche always gets the same rows.
"""
import argparse
import datetime as dt
import json
import pathlib
import random

ROOT = pathlib.Path(__file__).resolve().parent.parent
DATA = ROOT / "data" / "example-pages.json"

# (area code, ZIP list) pairs for US metros already used across the sheet.
METROS = [
    ("619", ["92111", "92117", "92123"]), ("813", ["33613", "33647", "33626"]),
    ("904", ["32275", "32256", "32224"]), ("317", ["46211", "46226", "46236"]),
    ("972", ["75072", "75023", "75093"]), ("512", ["78727", "78759", "78745"]),
    ("615", ["37221", "37215", "37211"]), ("480", ["85258", "85255", "85248"]),
    ("919", ["27647", "27615", "27609"]), ("704", ["28277", "28226", "28210"]),
    ("303", ["80265", "80220", "80231"]), ("614", ["43235", "43221", "43229"]),
    ("770", ["30078", "30062", "30097"]), ("757", ["23462", "23454", "23320"]),
    ("612", ["55410", "55419", "55408"]), ("216", ["44124", "44118", "44120"]),
    ("412", ["15237", "15241", "15228"]), ("816", ["64151", "64114", "64118"]),
]
FIRST = ["Linda", "Robert", "Patricia", "Michael", "Susan", "David", "Karen", "James",
         "Nancy", "William", "Lisa", "Richard", "Sandra", "Thomas", "Donna", "Mark",
         "Carol", "Steven", "Michelle", "Paul", "Laura", "Kevin", "Deborah", "Brian",
         "Sharon", "Jason", "Angela", "Eric", "Melissa", "Daniel", "Amy", "Gary",
         "Rebecca", "Timothy", "Kathleen", "Jeffrey", "Stephanie", "Scott", "Heather"]
LAST = ["Anderson", "Bennett", "Carter", "Diaz", "Edwards", "Foster", "Graham", "Hayes",
        "Jenkins", "Kelly", "Lopez", "Mitchell", "Nguyen", "Owens", "Parker", "Reed",
        "Sanders", "Turner", "Walsh", "Brooks", "Coleman", "Fisher", "Hughes", "Morris",
        "Patel", "Russell", "Simmons", "Wagner", "Price", "Murphy", "Ross", "Ward"]
DOMAINS = ["gmail.com", "gmail.com", "gmail.com", "yahoo.com", "hotmail.com", "aol.com",
           "outlook.com", "icloud.com"]
HEADER = ["Timestamp", "Name", "Phone", "Email", "Town/ZIP", None, None, None, "Source",
          "Page URL", "UTM Source", "UTM Medium", "UTM Campaign", "Status", "Notes"]


def email_for(rng, first, last):
    f, l = first.lower(), last.lower()
    style = rng.choice(["{f}{l}", "{f}.{l}", "{f}_{l}", "{f}{l}{n}", "{f}.{l}{n}", "{f}{li}{n}"])
    return style.format(f=f, l=l, li=l[0], n=rng.randint(10, 89)) + "@" + rng.choice(DOMAINS)


def build(slug, rows, end, typed):
    pages = {p["slug"]: p for p in json.loads(DATA.read_text())}
    page = pages[slug]
    qs = page["questions"][:3]
    rng = random.Random(slug)
    head = [h if h else qs[i - 5]["label"] for i, h in enumerate(HEADER)]
    out = [head]
    t = dt.datetime.combine(end, dt.time(23, 0))
    used = set()
    for _ in range(rows):
        t -= dt.timedelta(minutes=rng.randint(180, 900))
        while True:
            first, last = rng.choice(FIRST), rng.choice(LAST)
            if (first, last) not in used:
                used.add((first, last))
                break
        area, zips = rng.choice(METROS)
        src = rng.choice(["fb", "fb", "fb", "ig"])
        camp = str(rng.randint(10**17, 10**18 - 1))
        fbclid = "IwZXh0bgNhZW0BMABhZGlkAasD" + str(rng.randint(10**9, 10**10 - 1))
        url = (f"https://marketinginaction.xyz/acquisition/{slug}/example/?fbclid={fbclid}"
               f"&utm_medium=paid&utm_source={src}&utm_id={camp}&utm_campaign={camp}")
        answers = [rng.choice(q["options"]) for q in qs]
        out.append([
            f"{t.month}/{t.day}/{t.year} {t.hour}:{t.minute:02d}:31",
            f"{first} {last}", f"{area}5550{rng.randint(100, 199)}",
            email_for(rng, first, last), rng.choice(zips), *answers,
            page["business"] + " LP", url, src, "paid",
            ("'" + camp) if typed else camp, "New", "",
        ])
    return out


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("slug")
    ap.add_argument("--rows", type=int, default=30)
    ap.add_argument("--end", type=dt.date.fromisoformat, default=dt.date.today())
    ap.add_argument("--typed", action="store_true", help="prefix UTM Campaign with an apostrophe")
    a = ap.parse_args()
    for r in build(a.slug, a.rows, a.end, a.typed):
        print("\t".join(r))


if __name__ == "__main__":
    main()
