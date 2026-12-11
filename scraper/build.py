"""Build the site dataset from scraped candidates.

    python -m scraper.build               # fetch missing detail pages, rule-extract, merge AI, diff
    python -m scraper.build --no-fetch    # reuse cached detail text only (e.g. after AI enrichment)

Inputs : data/raw/*.json (from scraper.main), data/details/<key>.txt (cache), data/ai/<key>.json (AI layer)
Outputs: data/opportunities.json   relevant items for the site
         data/excluded.json        items judged off-topic (for auditing the rules)
         data/enrich_queue.json    items the AI layer should (re)process
         data/changelog/<date>.json  new / updated / removed this run
AI results win over rules only while their text_hash matches the current detail text.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import yaml

from .common import BlockedByRobots, Http, sha
from .extract import page_text, rule_record

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
RAW, DETAILS, AI, CHANGELOG = DATA / "raw", DATA / "details", DATA / "ai", DATA / "changelog"
INBOX = DATA / "inbox"   # teammate submissions (scraper.inbox), already validated
OPPS, EXCLUDED, QUEUE = DATA / "opportunities.json", DATA / "excluded.json", DATA / "enrich_queue.json"
SOURCES = ROOT / "sources" / "sources.yaml"

TW = timezone(timedelta(hours=8))
TRACKED = {"title": "標題", "deadline": "截止日", "open_date": "開始日", "amount": "金額", "fee": "費用"}
KEEP_MISSING_DAYS = 56          # keep an item that vanished from its list (no deadline) this long
KEEP_AFTER_DEADLINE_DAYS = 30   # keep closed items this long so the site can show them as 已截止


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def detail_text(item: dict, http: Http | None, budget: list[int]) -> tuple[str, str | None]:
    """Cached detail text for an item; fetch when allowed. Returns (text, error)."""
    path = DETAILS / f"{item['key']}.txt"
    if path.exists():
        return path.read_text(encoding="utf-8"), None
    if http is None or budget[0] <= 0 or not item.get("url"):
        return "", None
    budget[0] -= 1
    try:
        text = page_text(http.get(item["url"]).text)
    except BlockedByRobots:
        return "", "robots.txt 不允許"
    except Exception as e:
        return "", f"{type(e).__name__}: {str(e)[:100]}"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return text, None


AI_FIELDS = ("title", "title_en", "org", "type", "fields", "region", "eligibility",
             "deadline", "open_date", "amount", "fee", "summary")


def merge_ai(rule: dict, ai: dict | None, text_hash: str) -> tuple[dict, bool]:
    if not ai or ai.get("text_hash") != text_hash:
        return rule, False
    merged = dict(rule)
    for k in AI_FIELDS:
        if ai.get(k) not in (None, "", []):
            merged[k] = ai[k]
    if isinstance(ai.get("relevant"), bool):
        merged["relevant"] = ai["relevant"]
    return merged, True


def change_note(prev: dict, cur: dict) -> str:
    notes = []
    for k, label in TRACKED.items():
        a, b = prev.get(k) or "", cur.get(k) or ""
        if a != b:
            notes.append(f"{label}由「{a}」改為「{b or '未填'}」" if a else f"新增{label}「{b}」")
    return "；".join(notes)


def run(fetch: bool, max_fetch: int) -> int:
    now = datetime.now(TW).replace(microsecond=0)
    today = now.date().isoformat()
    sources = {s["id"]: s for s in yaml.safe_load(SOURCES.read_text(encoding="utf-8"))["sources"]}
    prev_doc = load_json(OPPS, {})
    prev = {} if prev_doc.get("sample") else {it["key"]: it for it in prev_doc.get("items", []) if "key" in it}

    http = Http() if fetch else None
    budget = [max_fetch]
    items, excluded, queue, fetch_errors = {}, [], [], 0
    seen_keys = {r["key"] for f in RAW.glob("*.json") for r in load_json(f, {}).get("items", [])}
    new_ids, updated = [], []
    try:
        for raw_file in sorted(RAW.glob("*.json")):
            doc = load_json(raw_file, {})
            source = sources.get(doc.get("source_id"))
            if not source:
                continue
            for raw in doc.get("items", []):
                key = raw["key"]
                text, err = detail_text(raw, http, budget)
                if err:
                    fetch_errors += 1
                    print(f"  詳情頁失敗 {source['id']}: {raw['title'][:40]} — {err}")
                text_hash = sha(f"{raw['title']}\n{text}")
                rule = rule_record(raw, text, source, today)
                if source.get("trust_relevance"):   # list is already a curated open-call category
                    rule["relevant"] = True
                rec, enriched = merge_ai(rule, load_json(AI / f"{key}.json", None), text_hash)

                if not enriched:
                    queue.append({"key": key, "source_id": source["id"], "source_name": source["name"],
                                  "title": raw["title"], "url": raw["url"],
                                  "detail_path": f"data/details/{key}.txt" if text else None,
                                  "list_extra": raw.get("extra") or {}, "text_hash": text_hash,
                                  "rule": {k: v for k, v in rule.items() if k != "lang"}})
                if not rec.get("relevant"):
                    excluded.append({"key": key, "source_id": source["id"], "title": raw["title"],
                                     "url": raw["url"], "by": "ai" if enriched else "rule"})
                    continue

                old = prev.get(key)
                out = {
                    "id": f"{source['id']}-{key[:8]}", "key": key,
                    **{k: rec[k] for k in ("title", "title_en", "org")},
                    "source_id": source["id"], "url": raw["url"],
                    **{k: rec[k] for k in ("type", "fields", "region", "eligibility", "deadline",
                                           "open_date", "amount", "fee", "summary")},
                    "first_seen": old["first_seen"] if old else today,
                    "last_changed": old["last_changed"] if old else today,
                    "change_note": old.get("change_note", "") if old else "",
                    "last_seen": today, "enriched": enriched, "origin": "scraper",
                }
                if old is None:
                    new_ids.append(out["id"])
                elif old.get("enriched") != enriched:
                    pass    # AI just corrected rule fields; not a change at the source
                else:
                    note = change_note(old, out)
                    if note:
                        out["last_changed"], out["change_note"] = today, note
                        updated.append({"id": out["id"], "note": note})
                items[key] = out
    finally:
        if http:
            http.close()

    # teammate submissions: kept until 30 days past deadline (or 8 weeks if none), like scraped items
    for f in sorted(INBOX.glob("*.json")):
        sub = load_json(f, None)
        if not sub:
            continue
        key = f"inbox-{sub['issue']}"
        seen_keys.add(key)
        last = sub["deadline"] or (datetime.fromisoformat(sub["submitted_at"]).date()
                                   + timedelta(days=KEEP_MISSING_DAYS - KEEP_AFTER_DEADLINE_DAYS)).isoformat()
        if last < (now.date() - timedelta(days=KEEP_AFTER_DEADLINE_DAYS)).isoformat():
            continue
        old = prev.get(key)
        items[key] = {
            "id": key, "key": key,
            **{k: sub[k] for k in ("title", "title_en", "org")}, "source_id": "inbox", "url": sub["url"],
            **{k: sub[k] for k in ("type", "fields", "region", "eligibility", "deadline", "open_date",
                                   "amount", "fee", "summary")},
            "first_seen": old["first_seen"] if old else sub["submitted_at"],
            "last_changed": old["last_changed"] if old else sub["submitted_at"],
            "change_note": "", "last_seen": today, "enriched": True,
            "origin": "inbox", "via": sub.get("via", "手動"),
        }
        if old is None:
            new_ids.append(key)

    # keep items that dropped off their list page for a while (lists rotate; deadlines matter)
    removed = []
    cutoff_seen = (now.date() - timedelta(days=KEEP_MISSING_DAYS)).isoformat()
    cutoff_deadline = (now.date() - timedelta(days=KEEP_AFTER_DEADLINE_DAYS)).isoformat()
    for key, old in prev.items():
        if key in items:
            continue
        if key in seen_keys or old.get("origin") == "inbox":   # off-topic now, or submission deleted/expired
            removed.append(old["id"])
            continue
        if old.get("deadline"):
            keep = old["deadline"] >= cutoff_deadline
        else:
            keep = old.get("last_seen", today) >= cutoff_seen
        if keep:
            items[key] = old
        else:
            removed.append(old["id"])

    ordered = sorted(items.values(), key=lambda it: (it.get("deadline") or "9999", it["title"]))
    write_json(OPPS, {"generated_at": now.isoformat(), "sample": False, "items": ordered})
    write_json(EXCLUDED, {"generated_at": now.isoformat(), "items": excluded})
    # rule-relevant items first, so a capped AI run spends effort where it matters
    queue.sort(key=lambda q: (not q["rule"]["relevant"], q["source_id"]))
    write_json(QUEUE, {"generated_at": now.isoformat(), "items": queue})
    if new_ids or updated or removed:
        # merge with an earlier run the same day (e.g. scrape, then AI pass, then rebuild)
        log = load_json(CHANGELOG / f"{today}.json", {"date": today, "new": [], "updated": [], "removed": []})
        log["new"] = list(dict.fromkeys(log["new"] + new_ids))
        seen = {u["id"]: u for u in log["updated"]}
        seen.update({u["id"]: u for u in updated})
        log["updated"] = list(seen.values())
        log["removed"] = list(dict.fromkeys(log["removed"] + removed))
        write_json(CHANGELOG / f"{today}.json", log)

    print(f"收錄 {len(ordered)} 筆（新增 {len(new_ids)}、變更 {len(updated)}、移除 {len(removed)}）"
          f"；排除 {len(excluded)} 筆；待 AI 整理 {len(queue)} 筆；詳情頁失敗 {fetch_errors} 筆")
    if fetch and budget[0] <= 0:
        print(f"注意：已達本次詳情頁抓取上限 {max_fetch}，其餘下次補抓")
    return 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="整理爬取結果成網站資料")
    ap.add_argument("--no-fetch", action="store_true", help="不抓詳情頁，只用快取")
    ap.add_argument("--max-fetch", type=int, default=200, help="本次最多抓幾個詳情頁（預設 200）")
    args = ap.parse_args()
    sys.exit(run(not args.no_fetch, args.max_fetch))


if __name__ == "__main__":
    main()
