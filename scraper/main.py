"""Weekly scrape entry point.

    python -m scraper.main                 # all configured sources
    python -m scraper.main --source ncaf   # one (repeatable)
    python -m scraper.main --dry-run       # fetch and report, write nothing

For each source: fetch list-page candidates -> data/raw/<id>.json, and record health in
data/sources_status.json. A page_hash over (title, date, deadline) tells whether the list changed
since last run, so later stages can skip unchanged sources. One failing source never stops the rest.
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import yaml

from .common import BlockedByRobots, Http, sha
from .fetchers import FETCHERS

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ROOT / "sources" / "sources.yaml"
DATA = ROOT / "data"
RAW = DATA / "raw"
STATUS = DATA / "sources_status.json"

REQUIRED = {"rss": "feed", "html": "item"}


def now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def load_json(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def item_key(d: dict) -> str:
    return sha(f"{d['source_id']}|{d['title']}")


def page_hash(items: list[dict]) -> str:
    lines = sorted(f"{d['title']}|{d['date']}|{d.get('extra', {}).get('deadline', '')}" for d in items)
    return sha("\n".join(lines))


def run(selected: list[str], dry_run: bool) -> int:
    all_sources = yaml.safe_load(SOURCES.read_text(encoding="utf-8"))["sources"]
    sources = all_sources
    if selected:
        unknown = set(selected) - {s["id"] for s in all_sources}
        if unknown:
            print(f"未知來源：{', '.join(sorted(unknown))}", file=sys.stderr)
            return 2
        sources = [s for s in all_sources if s["id"] in selected]

    prev_status = {s["id"]: s for s in load_json(STATUS, {}).get("sources", [])}
    http = Http()
    rows, attempted, failures = [], 0, 0
    try:
        for src in sources:
            sid, method = src["id"], src.get("method")
            prev = prev_status.get(sid, {})
            row = {k: src.get(k) for k in ("id", "name", "category", "region", "url", "method")}
            row.update(verified=bool(src.get("verified")), last_run=now_iso(), last_ok=prev.get("last_ok"),
                       error=None, note=src.get("note"), item_count=prev.get("item_count"),
                       page_hash=prev.get("page_hash"), changed=False)

            fetch = FETCHERS.get(method)
            need = REQUIRED.get(method)
            if fetch is None or (need and not src.get(need)):
                row["note"] = row["note"] or ("人工提交" if method == "manual" else "待設定抓取規則")
                row.update(last_ok=None, item_count=None, page_hash=None)   # not scraped: no stale "OK"
                print(f"- {sid:18} 略過（{row['note']}）")
                rows.append(row)
                continue

            attempted += 1
            try:
                items = [i.to_dict() for i in fetch(src, http)]
            except BlockedByRobots as e:
                row["error"] = f"robots.txt 不允許：{e}"
            except Exception as e:  # isolate per source
                row["error"] = f"{type(e).__name__}: {str(e)[:160]}"
            if row["error"]:
                failures += 1
                print(f"x {sid:18} 失敗：{row['error']}")
                rows.append(row)
                continue

            for d in items:
                d["key"] = item_key(d)
            h = page_hash(items)
            old_keys = {d["key"] for d in load_json(RAW / f"{sid}.json", {}).get("items", [])}
            new_keys = {d["key"] for d in items}
            added, removed = len(new_keys - old_keys), len(old_keys - new_keys)
            row.update(last_ok=row["last_run"], item_count=len(items), page_hash=h,
                       changed=h != prev.get("page_hash"))
            print(f"✓ {sid:18} {len(items):>3} 筆  {'有變動' if row['changed'] else '無變動'}  +{added} -{removed}")
            if dry_run:
                for d in items[:5]:
                    print(f"     {d['date'] or '—':10}  {d['title'][:70]}")
            else:
                write_json(RAW / f"{sid}.json", {"source_id": sid, "fetched_at": row["last_run"],
                                                 "page_hash": h, "items": items})
            rows.append(row)
    finally:
        http.close()

    if not dry_run:
        ran = {r["id"] for r in rows}
        merged = {**{k: v for k, v in prev_status.items() if k not in ran}, **{r["id"]: r for r in rows}}
        write_json(STATUS, {
            "generated_at": now_iso(),
            "note": "由 scraper/main.py 依 sources/sources.yaml 產生。",
            "sources": [merged[s["id"]] for s in all_sources if s["id"] in merged],
        })
    print(f"\n完成：抓取 {attempted} 個來源，{failures} 個失敗{'（dry-run，未寫檔）' if dry_run else ''}")
    return 1 if attempted and failures == attempted else 0


def main() -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="抓取徵件/補助來源列表")
    ap.add_argument("--source", action="append", default=[], help="只跑指定來源 id（可重複）")
    ap.add_argument("--dry-run", action="store_true", help="只抓取與顯示，不寫入 data/")
    args = ap.parse_args()
    sys.exit(run(args.source, args.dry_run))


if __name__ == "__main__":
    main()
