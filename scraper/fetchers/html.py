"""Generic HTML list-page fetcher.

sources.yaml fields:
  list_url     page that lists announcements (default: url)
  list_urls    several such pages (same item selector); used instead of list_url
  item         CSS selector for each item: an <a>, or a container holding one
  title_strip  optional regex removed from the title (e.g. a leading date/category)
  include / exclude  optional regex filters on the item text
  max_items    optional cap (default 60)
Links pointing to the same URL are merged; the longest text wins (drops "See more ->" duplicates).
"""
from __future__ import annotations

import re
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from ..common import Http, RawItem, clean, find_date, passes_filters


def fetch(source: dict, http: Http) -> list[RawItem]:
    selector = source.get("item")
    if not selector:
        raise ValueError("method=html 需要 item（CSS selector）欄位")
    pages = source.get("list_urls") or [source.get("list_url") or source["url"]]
    by_url: dict[str, RawItem] = {}
    for page in pages:
        _collect(http.get(page), selector, source, by_url)
    return list(by_url.values())[: int(source.get("max_items", 60))]


def _collect(resp, selector: str, source: dict, by_url: dict[str, RawItem]) -> None:
    soup = BeautifulSoup(resp.text, "lxml")
    for node in soup.select(selector):
        a = node if node.name == "a" else node.find("a", href=True)
        if a is None or not a.get("href") or a["href"].startswith(("javascript:", "#", "mailto:")):
            continue
        url = urljoin(str(resp.url), a["href"])
        text = clean(node.get_text(" "))
        if not text:
            continue
        date = find_date(text)
        title = text
        if source.get("title_strip"):
            title = clean(re.sub(source["title_strip"], "", title))
        if not passes_filters(text, source.get("include"), source.get("exclude")):
            continue
        prev = by_url.get(url)
        if prev is None or len(title) > len(prev.title):
            by_url[url] = RawItem(source_id=source["id"], title=title, url=url,
                                  date=date or (prev.date if prev else ""))
