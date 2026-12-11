"""Shared helpers: polite HTTP client, robots.txt check, raw item model, text utils."""
from __future__ import annotations

import hashlib
import re
import time
from dataclasses import dataclass, field, asdict
from urllib import robotparser
from urllib.parse import urlsplit

import httpx

USER_AGENT = "Mozilla/5.0 (compatible; ArtsOpenCallsBot/0.1; +https://github.com/)"
ROBOTS_AGENT = "ArtsOpenCallsBot"
TIMEOUT = 30.0


@dataclass
class RawItem:
    """One candidate announcement as found on a source's list page (before AI extraction)."""
    source_id: str
    title: str
    url: str
    date: str = ""          # YYYY-MM-DD when the list shows one (publish or open date)
    snippet: str = ""       # short text from the list page, if any
    extra: dict = field(default_factory=dict)

    def to_dict(self) -> dict:
        return asdict(self)


class BlockedByRobots(Exception):
    pass


class Http:
    """httpx client that honours robots.txt and per-host crawl-delay."""

    def __init__(self) -> None:
        self.client = httpx.Client(
            headers={"User-Agent": USER_AGENT, "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8"},
            timeout=TIMEOUT,
            follow_redirects=True,
        )
        self._robots: dict[str, robotparser.RobotFileParser | None] = {}
        self._last_hit: dict[str, float] = {}

    def _robots_for(self, url: str) -> robotparser.RobotFileParser | None:
        parts = urlsplit(url)
        host = f"{parts.scheme}://{parts.netloc}"
        if host not in self._robots:
            rp = robotparser.RobotFileParser()
            try:
                r = self.client.get(host + "/robots.txt")
                if r.status_code >= 400:
                    rp = None  # no robots.txt: everything allowed
                else:
                    rp.parse(r.text.splitlines())
            except httpx.HTTPError:
                rp = None
            self._robots[host] = rp
        return self._robots[host]

    def _wait_politely(self, url: str) -> None:
        rp = self._robots_for(url)
        if rp is not None and not rp.can_fetch(ROBOTS_AGENT, url):
            raise BlockedByRobots(url)
        host = urlsplit(url).netloc
        delay = (rp.crawl_delay(ROBOTS_AGENT) if rp else None) or 1.0
        last = self._last_hit.get(host)
        if last is not None:
            wait = float(delay) - (time.monotonic() - last)
            if wait > 0:
                time.sleep(wait)
        self._last_hit[host] = time.monotonic()

    def get(self, url: str, **kw) -> httpx.Response:
        self._wait_politely(url)
        r = self.client.get(url, **kw)
        r.raise_for_status()
        return r

    def post(self, url: str, **kw) -> httpx.Response:
        self._wait_politely(url)
        r = self.client.post(url, **kw)
        r.raise_for_status()
        return r

    def close(self) -> None:
        self.client.close()


def clean(text: str | None) -> str:
    return " ".join((text or "").split())


def sha(text: str, n: int = 16) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:n]


_DATE_PATTERNS = [
    (re.compile(r"(20\d{2})[/.\-](\d{1,2})[/.\-](\d{1,2})"), lambda m: (int(m[1]), int(m[2]), int(m[3]))),
    # 民國年 e.g. 115/12/11
    (re.compile(r"\b(1\d{2})[/.\-](\d{1,2})[/.\-](\d{1,2})\b"), lambda m: (int(m[1]) + 1911, int(m[2]), int(m[3]))),
    # European day.month.year, e.g. 07.12.2026
    (re.compile(r"\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b"), lambda m: (int(m[3]), int(m[2]), int(m[1]))),
]


def find_date(text: str) -> str:
    """Return the first date in text as YYYY-MM-DD (supports 西元 and 民國), else ''."""
    for pat, conv in _DATE_PATTERNS:
        m = pat.search(text or "")
        if m:
            y, mo, d = conv(m)
            if 1 <= mo <= 12 and 1 <= d <= 31:
                return f"{y:04d}-{mo:02d}-{d:02d}"
    return ""


def passes_filters(text: str, include: str | None, exclude: str | None) -> bool:
    if include and not re.search(include, text, re.I):
        return False
    if exclude and re.search(exclude, text, re.I):
        return False
    return True
