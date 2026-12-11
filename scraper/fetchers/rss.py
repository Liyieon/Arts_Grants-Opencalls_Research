"""RSS / Atom fetcher.

sources.yaml fields: feed (required), include / exclude (optional regex on title + summary).
"""
from __future__ import annotations

import time

import feedparser
from bs4 import BeautifulSoup

from ..common import Http, RawItem, clean, passes_filters


def fetch(source: dict, http: Http) -> list[RawItem]:
    feed_url = source.get("feed")
    if not feed_url:
        raise ValueError("method=rss 需要 feed 欄位")
    parsed = feedparser.parse(http.get(feed_url).content)
    items: list[RawItem] = []
    for e in parsed.entries:
        title = clean(e.get("title"))
        summary = clean(BeautifulSoup(e.get("summary", ""), "lxml").get_text(" "))[:400]
        if not title or not passes_filters(f"{title} {summary}", source.get("include"), source.get("exclude")):
            continue
        t = e.get("published_parsed") or e.get("updated_parsed")
        items.append(RawItem(
            source_id=source["id"],
            title=title,
            url=e.get("link", ""),
            date=time.strftime("%Y-%m-%d", t) if t else "",
            snippet=summary,
        ))
    return items
