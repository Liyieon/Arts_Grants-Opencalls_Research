"""Turn a teammate's submit-call Issue into data/inbox/<issue>.json.

    ISSUE_NUMBER=12 ISSUE_BODY="..." ISSUE_USER=name python -m scraper.inbox

The issue body comes from .github/ISSUE_TEMPLATE/submit-call.yml (GitHub issue-form markdown:
"### <label>\n\n<value>"). It is untrusted text: only known fields are kept and each is validated.
Prints a short result line; exits 1 when required fields are missing or invalid.
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .taxonomy import ELIGIBILITY, FEES, FIELDS, REGIONS, TYPES

INBOX = Path(__file__).resolve().parent.parent / "data" / "inbox"
TW = timezone(timedelta(hours=8))

LABELS = {  # issue-form label -> field
    "標題": "title", "原始連結": "url", "主辦單位": "org", "類型": "type", "領域": "fields",
    "地區": "region", "資格": "eligibility", "截止日": "deadline", "金額": "amount",
    "報名費": "fee", "摘要": "summary", "消息來源": "via",
}
VIA = ["Muse 整理", "手動", "其他"]


def parse_form(body: str) -> dict[str, str]:
    out, label = {}, None
    for line in body.replace("\r\n", "\n").split("\n"):
        m = re.match(r"^###\s+(.+?)\s*$", line)
        if m:
            label = LABELS.get(m[1].strip())
            if label:
                out[label] = ""
            continue
        if label:
            out[label] += line + "\n"
    return {k: ("" if v.strip() == "_No response_" else v.strip()) for k, v in out.items()}


def pick(value: str, allowed: list[str]) -> list[str]:
    return [v for v in (x.strip() for x in value.split(",")) if v in allowed]


def build_record(form: dict[str, str], number: int, user: str) -> tuple[dict | None, str]:
    title = form.get("title", "")[:200]
    url = form.get("url", "").split()[0] if form.get("url") else ""
    if not title:
        return None, "缺少標題"
    if not re.match(r"^https?://[^\s<>\"']+$", url):
        return None, "原始連結必須是 http(s) 網址"
    deadline = form.get("deadline", "")
    if deadline and not re.match(r"^20\d\d-\d\d-\d\d$", deadline):
        return None, "截止日格式應為 YYYY-MM-DD（常態受理請留空）"
    today = datetime.now(TW).date().isoformat()
    types = pick(form.get("type", ""), TYPES)
    regions = pick(form.get("region", ""), REGIONS)
    fees = pick(form.get("fee", ""), FEES)
    via = pick(form.get("via", ""), VIA)
    return {
        "issue": number, "submitted_by": user, "via": via[0] if via else "手動",
        "title": title, "title_en": "", "org": form.get("org", "")[:100], "url": url,
        "type": types[0] if types else "徵件",
        "fields": pick(form.get("fields", ""), FIELDS),
        "region": regions[0] if regions else "全球/線上",
        "eligibility": pick(form.get("eligibility", ""), ELIGIBILITY),
        "deadline": deadline or None, "open_date": None,
        "amount": form.get("amount", "")[:80], "fee": fees[0] if fees else "",
        "summary": form.get("summary", "")[:400],
        "submitted_at": today,
    }, "ok"


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    number = int(os.environ["ISSUE_NUMBER"])
    rec, msg = build_record(parse_form(os.environ.get("ISSUE_BODY", "")), number, os.environ.get("ISSUE_USER", ""))
    if rec is None:
        print(f"未收錄：{msg}")
        sys.exit(1)
    INBOX.mkdir(parents=True, exist_ok=True)
    (INBOX / f"{number}.json").write_text(json.dumps(rec, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"已收錄：{rec['title']}")


if __name__ == "__main__":
    main()
