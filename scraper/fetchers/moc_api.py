"""文化部獎補助資訊網 (grants.moc.gov.tw) — 「開放申請中」列表。

The list page loads items from API/PointListData.jsp (POST JSON, returns an HTML fragment).
We send the same body the site's own page sends, paging 50 at a time.
"""
from __future__ import annotations

from urllib.parse import urljoin

from bs4 import BeautifulSoup

from ..common import Http, RawItem, clean, find_date, passes_filters

API = "https://grants.moc.gov.tw/Web/API/PointListData.jsp"
BASE = "https://grants.moc.gov.tw/Web/"
PAGE = 200  # offset counts sub-programme rows, not cards
OPEN_TAB = 1  # 1 開放申請中, 2 尚未開放, 3 已截止


def _body(offset: int) -> dict:
    return {
        "OP": "pointList", "perSize": PAGE, "offset": offset, "DataStatus": OPEN_TAB,
        "keyWord": "", "unitKeyWord": "", "typeKeyWord": "", "onlineStatus": "",
        "orderType": "date0", "targetVal": "", "startDate": "", "endDate": "",
    }


def fetch(source: dict, http: Http) -> list[RawItem]:
    items: list[RawItem] = []
    offset = 0
    for _ in range(20):  # hard cap: 1000 items
        data = http.post(API, json=_body(offset), headers={"Referer": BASE + "PointList.jsp"}).json()
        if str(data.get("Result")) != "Success":
            break
        soup = BeautifulSoup(data.get("HtmlContent", ""), "lxml")
        cards = soup.select("div.item")
        for card in cards:
            head = card.select_one("p.h5 a[href]")
            if head is None:
                continue
            parent = clean(head.get_text())
            unit = clean(card.select_one("small").get_text()) if card.select_one("small") else ""
            # each 要點 may hold several sub-programmes, each with its own period / applicant
            for row in card.select("li.list-group-item") or [card]:
                sub_a = row.select_one("div.col-lg-5 a[href]")
                sub = clean(sub_a.get_text()) if sub_a else ""
                title = parent if not sub or sub in parent else f"{parent}｜{sub}"
                t = row.select_one("time")
                period = clean(t.select_one("span").get_text()) if t and t.select_one("span") else ""
                start, _, end = period.partition("~")
                applicant = row.select_one("div.col-lg-2")
                extra = {
                    "unit": unit,
                    "applicant": clean(applicant.get_text()) if applicant else "",
                    "open_date": find_date(start),
                    "deadline": (find_date(t.get("data-countdown", "")) if t else "") or find_date(end),
                }
                if not passes_filters(f"{title} {unit}", source.get("include"), source.get("exclude")):
                    continue
                href = (sub_a or head)["href"]
                items.append(RawItem(source_id=source["id"], title=title, url=urljoin(BASE, href),
                                     date=extra["open_date"], extra=extra))
        new_offset = int(data.get("Offset", 0))
        total = int((data.get("pointCountMap") or {}).get("DataStatus4", 0))
        if not cards or new_offset <= offset or new_offset >= total:
            break
        offset = new_offset
    # Exact repeats (split across pages) are dropped. Same title with a different period/applicant
    # is a distinct sub-programme: suffix the applicant so each title (the item key) stays unique.
    seen, titles, unique = set(), set(), []
    for it in items:
        k = (it.title, it.extra.get("deadline"), it.extra.get("applicant"))
        if k in seen:
            continue
        seen.add(k)
        if it.title in titles:
            it.title = f"{it.title}（{it.extra.get('applicant') or it.extra.get('deadline')}）"
        titles.add(it.title)
        unique.append(it)
    return unique
