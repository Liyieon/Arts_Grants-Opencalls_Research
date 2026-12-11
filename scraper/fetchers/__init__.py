"""Fetcher registry: sources.yaml `method` -> fetch(source, http) -> list[RawItem]."""
from . import html, moc_api, rss

FETCHERS = {
    "rss": rss.fetch,
    "html": html.fetch,
    "moc_api": moc_api.fetch,
}
