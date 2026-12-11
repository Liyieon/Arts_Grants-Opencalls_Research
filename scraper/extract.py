"""Rule-based field extraction from a detail page (free base layer)."""
from __future__ import annotations

import re
from datetime import date

from bs4 import BeautifulSoup

from .common import clean
from .taxonomy import ELIGIBILITY, classify

MAX_TEXT = 8000


# ── page text ──
def page_text(html: str) -> str:
    """Main readable text of a page, one block per line, nav/footer stripped."""
    soup = BeautifulSoup(html, "lxml")
    for tag in soup(["script", "style", "noscript", "nav", "header", "footer", "aside", "form", "svg", "iframe"]):
        tag.decompose()
    root = (soup.select_one("main") or soup.select_one("article") or soup.select_one("[role=main]")
            or soup.select_one("#content, .content, #main, .main") or soup.body or soup)
    out, seen = [], set()
    for line in (clean(l) for l in root.get_text("\n").split("\n")):
        if len(line) < 2 or line in seen:
            continue
        seen.add(line)
        out.append(line)
    return "\n".join(out)[:MAX_TEXT]


# ── dates ──
MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], 1)}
_MON = r"(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
DATE_RX = [
    # 2027-01-15 / 2027/1/15 / 2027.01.15 / 2027年1月15日
    (re.compile(r"(20\d{2})\s*[/.\-年]\s*(\d{1,2})\s*[/.\-月]\s*(\d{1,2})"), lambda m: (int(m[1]), int(m[2]), int(m[3]))),
    # 民國 116/01/18 / 116年1月18日
    (re.compile(r"(?<!\d)(1[01]\d)\s*[/.\-年]\s*(\d{1,2})\s*[/.\-月]\s*(\d{1,2})"), lambda m: (int(m[1]) + 1911, int(m[2]), int(m[3]))),
    # January 15, 2027 / Jan 15 2027
    (re.compile(_MON + r"\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})", re.I), lambda m: (int(m[3]), MONTHS[m[1][:3].lower()], int(m[2]))),
    # 15 January 2027
    (re.compile(r"(\d{1,2})(?:st|nd|rd|th)?\s+" + _MON + r",?\s+(20\d{2})", re.I), lambda m: (int(m[3]), MONTHS[m[2][:3].lower()], int(m[1]))),
    # 15.01.2027 (European)
    (re.compile(r"(?<!\d)(\d{1,2})\.(\d{1,2})\.(20\d{2})"), lambda m: (int(m[3]), int(m[2]), int(m[1]))),
]


def find_dates(text: str) -> list[tuple[int, str]]:
    found = []
    for rx, conv in DATE_RX:
        for m in rx.finditer(text):
            try:
                y, mo, d = conv(m)
                found.append((m.start(), date(y, mo, d).isoformat()))
            except (ValueError, KeyError):
                pass
    return sorted(found)


DEADLINE_KW = re.compile(
    r"截止|收件|申請期間|受理期間|受理申請|報名期間|徵件期間|deadline|due\b|apply by|submit by|closes|closing date|"
    r"applications? (?:close|open)|submission period|application period|until", re.I)


def extract_deadline(text: str) -> tuple[str, str]:
    """(open_date, deadline) from keyword windows; ranges give both. '' when unknown."""
    dates = find_dates(text)
    if not dates:
        return "", ""
    for m in DEADLINE_KW.finditer(text):
        window = [d for pos, d in dates if m.start() <= pos <= m.end() + 90]
        if window:
            if len(window) >= 2 and window[0] < window[1]:
                return window[0], window[1]
            return "", window[0]
    return "", ""


# ── amount ──
AMOUNT_RX = re.compile(
    r"(?:新臺幣|新台幣)\s?[〇零一二兩三四五六七八九十百千萬億]+元"
    r"|(?:新臺幣|新台幣|NT\$|NTD)\s?[\d,]+(?:\.\d+)?\s*(?:萬)?元?"
    r"|[\d,]+(?:\.\d+)?\s*萬元"
    r"|(?:US\$|USD|EUR|GBP|JPY|€|£|¥|\$)\s?[\d][\d,.]*(?:\s?[kK])?"
    r"|[\d][\d,.]*\s?(?:EUR|USD|GBP|euros?|dollars)")
FEE_CONTEXT = re.compile(r"fee|報名費|審查費", re.I)


def extract_amount(text: str) -> str:
    """First money amount not in a fee context; returns its short line, else the bare value."""
    for m in AMOUNT_RX.finditer(text):
        if FEE_CONTEXT.search(text[max(0, m.start() - 40):m.start()]):
            continue
        val = clean(m.group())
        if re.search(r"\d{2,}", val.replace(",", "")) or re.search(r"[萬千百]", val):
            line_start = text.rfind("\n", 0, m.start()) + 1
            line_end = text.find("\n", m.end())
            line = clean(text[line_start: line_end if line_end != -1 else None])
            return line if len(line) <= 60 else val
    return ""


# ── summary ──
def make_summary(text: str, title: str) -> str:
    lines = text.split("\n")
    key = title[:12]
    start = next((i + 1 for i, l in enumerate(lines) if key and key in l), 0)
    picked, total = [], 0
    for l in lines[start:]:
        if len(l) < 25 or (key and key in l) or re.match(r"^(home|首頁|menu|share|分享|login|登入)", l, re.I):
            continue
        picked.append(l)
        total += len(l)
        if total >= 140:
            break
    s = " ".join(picked)
    return s[:180] + ("…" if len(s) > 180 else "")


def is_latin(s: str) -> bool:
    letters = [c for c in s if c.isalpha()]
    return bool(letters) and sum(c.isascii() for c in letters) / len(letters) > 0.8


def _add(tags: list[str], tag: str) -> list[str]:
    return [t for t in ELIGIBILITY if t in tags or t == tag]


ADMIN_LINE = re.compile(r"^[\w\-（）()]{2,30}(?:司|署|局|處|組|科|室|中心|生活美學館)$")
# agency names that contain field words (影視…) — removed wherever they appear
AGENCY_NAMES = re.compile(r"(?:文化部)?[-‐]?影視及流行音樂(?:產業局|發展司)")


def strip_admin(text: str, unit: str) -> str:
    """Drop office/agency names (e.g. 文化部影視及流行音樂產業局) so they don't trigger field tags."""
    text = AGENCY_NAMES.sub("", text)
    return "\n".join(l for l in text.split("\n")
                     if not (unit and unit in l and len(l) <= len(unit) + 6) and not ADMIN_LINE.match(l))


def rule_record(raw: dict, text: str, source: dict, today: str = "") -> dict:
    """Build the rule-based record for one raw item plus its detail-page text."""
    extra = raw.get("extra") or {}
    text = strip_admin(text, extra.get("unit", ""))
    tags = classify(raw["title"], text, source)
    open_d, dl = extract_deadline(text)
    if extra.get("deadline"):          # structured list data beats regex
        dl, open_d = extra["deadline"], extra.get("open_date") or open_d
    elif source.get("method") == "moc_api" and dl and today and dl < today:
        dl = ""                        # listed as 開放申請中, so a past date is a mis-read (old period)
    elig = tags["eligibility"]
    applicant = extra.get("applicant", "")
    if re.search(r"個人|自然人", applicant):
        elig = _add(elig, "個人")
    if re.search(r"團體|公司|法人", applicant):
        elig = _add(elig, "團體")
    org = source["name"]
    unit = extra.get("unit", "")
    if unit:
        org = f"文化部 {unit.removeprefix('文化部-')}" if re.search(r"[組司處]$", unit) or unit.startswith("文化部") else unit
    title = raw["title"]
    return {
        "title": title,
        "title_en": "",
        "org": org,
        "type": tags["type"],
        "fields": tags["fields"],
        "region": tags["region"],
        "eligibility": elig,
        "deadline": dl or None,
        "open_date": open_d or None,
        "amount": extract_amount(text),
        "fee": tags["fee"],
        "summary": make_summary(text, title) if text else "",
        "relevant": tags["relevant"],
        "lang": "en" if is_latin(title) else "zh",
    }
