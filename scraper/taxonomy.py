"""Tag dictionary and rule-based classifier (the free base layer; AI enrichment may override).

Tag values must match the site's facet values in site/app.js (FACETS[].order).
"""
from __future__ import annotations

import re

I = re.I

TYPES = ["徵件", "補助", "駐村", "合作/委託", "獎項", "展演徵件"]
FIELDS = ["新媒體", "影像/錄像", "動態影像/動畫", "聲音", "互動/裝置", "AI/生成", "XR/沉浸", "科技藝術", "跨域"]
REGIONS = ["台灣", "亞洲", "歐洲", "北美", "全球/線上"]
ELIGIBILITY = ["個人", "團體", "學生/青年", "限國籍", "不限"]
FEES = ["免報名費", "需報名費"]

# type: checked in this order, title first then body; first hit wins
TYPE_RULES = [
    ("駐村", re.compile(r"駐村|駐地創作|駐館|residenc|\bAIR\b", I)),
    ("補助", re.compile(r"補助|獎助|資助|\bgrants?\b|funding|\bfund\b|fellowship|stipend|bursar", I)),
    ("獎項", re.compile(r"(?<![補獎])獎(?![助補])|prize|award|competition|比賽|競賽", I)),
    ("合作/委託", re.compile(r"委託|合作提案|共製|commission|collaborat|co-?production", I)),
    ("展演徵件", re.compile(r"展覽徵件|展演|exhibition|festival|screening|放映|展出", I)),
    ("徵件", re.compile(r"徵件|徵選|徵求|open call|call for|submission", I)),
]

FIELD_RULES = {
    "新媒體": re.compile(r"新媒體|數位藝術|數位內容|new media|digital art|media art|net art", I),
    "影像/錄像": re.compile(r"影像|錄像|電影|影視|影片|紀錄片|攝影|\bfilm|video|moving image|cinema|documentar|photograph", I),
    "動態影像/動畫": re.compile(r"動畫|animat|motion graphic", I),
    "聲音": re.compile(r"聲音藝術|聲響|音像|sound art|\bsound\b|sonic|audio", I),
    "互動/裝置": re.compile(r"互動|裝置|installation|interactive", I),
    "AI/生成": re.compile(r"人工智慧|生成式|生成藝術|machine learning|generative|\bA\.?I\.?\b", 0),
    "XR/沉浸": re.compile(r"虛擬實境|擴增實境|延展實境|沉浸|immersive|metaverse|\b[VAX]R\b", 0),
    "科技藝術": re.compile(r"科技藝術|藝術與科技|藝術科技|art (?:and|&) (?:science|technology)|art-?tech|creative technolog", I),
    "跨域": re.compile(r"跨域|跨領域|跨界|interdisciplinary|transdisciplinary|cross-?disciplinary|hybrid art", I),
}

REGION_RULES = {
    "台灣": re.compile(r"台灣|臺灣|Taiwan|臺北|台北|高雄|臺中|台中|臺南|台南", I),
    "亞洲": re.compile(r"Japan|日本|Korea|韓國|Hong Kong|香港|Singapore|新加坡|Thailand|泰國|Indonesia|Philippines|Vietnam|India\b|Asia|亞洲", I),
    "歐洲": re.compile(r"Europe|European|German|Berlin|France|Paris|Netherlands|Dutch|Amsterdam|Rotterdam|United Kingdom|\bUK\b|London|Ireland|Dublin|Ital|Spain|Austria|Linz|Belgi|Switzerland|Swed|Norw|Denmark|Finland|Poland|Portugal|歐洲|德國|法國|荷蘭|英國", I),
    "北美": re.compile(r"United States|\bUSA\b|\bU\.S\.|New York|California|Canada|Toronto|Michigan|Chicago|美國|加拿大", I),
    "全球/線上": re.compile(r"\bonline\b|remote|virtual residency|worldwide|全球|線上", I),
}

ELIG_RULES = {
    "個人": re.compile(r"個人|自然人|individual artist|individuals", I),
    "團體": re.compile(r"團體|公司|法人|組織|團隊|collective|organi[sz]ation|\bgroups?\b", I),
    "學生/青年": re.compile(r"學生|青年|新銳|\b3[05]\s*歲|student|emerging|early[- ]career|young artist|under \d\d", I),
    "限國籍": re.compile(r"設籍|國籍|citizens?\b|nationals?\b|residents? of|only open to|僅限", I),
    "不限": re.compile(r"open to all|any nationality|regardless of nationality|不限國籍|不限資格", I),
}

FEE_FREE = re.compile(r"no (?:entry|application|submission) fee|free to (?:apply|enter|submit)|free of charge|免報名費|免費報名|不收(?:取)?報名費|no fee", I)
FEE_PAID = re.compile(r"(?:entry|application|submission|reading|jury(?:ing)?) fee|報名費|審查費", I)

ART = re.compile(r"藝術|藝文|創作|策展|視覺|表演藝術|artist|\barts?\b|curat|visual|performance|creative", I)
OFF_TOPIC = re.compile(r"流行音樂|出版|圖書|書店|文學|小說|語言|社區營造|學位論文|人才培訓|產業發展|修繕|設備|營運|雜誌|工藝|古蹟|文資|博物館|國家人權|"
                       r"倉儲|購票|票券|急難|品牌團隊|節慶|研究補助|青年席位|青春票|數位傳播|金曲|金音", I)


def classify(title: str, text: str, source: dict) -> dict:
    """Rule-based tags for one item. `text` is detail-page text (may be '')."""
    both = f"{title}\n{text}"

    item_type = next((t for t, rx in TYPE_RULES if rx.search(title)), None) \
        or next((t for t, rx in TYPE_RULES if rx.search(text)), None) \
        or next((t for t in source.get("default_tags", []) if t in TYPES), "徵件")

    fields = [f for f, rx in FIELD_RULES.items() if rx.search(both)]

    region = source.get("region") or "全球/線上"
    if region == "全球/線上":
        hits = {r: len(rx.findall(both)) for r, rx in REGION_RULES.items() if r != "全球/線上"}
        best = max(hits, key=hits.get) if hits else None
        if best and hits[best]:
            region = best

    eligibility = [e for e, rx in ELIG_RULES.items() if rx.search(both)]

    if FEE_FREE.search(both):
        fee = "免報名費"
    elif FEE_PAID.search(both):
        fee = "需報名費"
    elif source.get("category") == "gov":
        fee = "免報名費"
    else:
        fee = ""

    # relevance: a field named in the title always counts; otherwise body matches (fields or general
    # art words) count only when the title isn't clearly off-topic (body text mentions are noisy)
    title_field = any(rx.search(title) for rx in FIELD_RULES.values())
    relevant = title_field or ((bool(fields) or bool(ART.search(both))) and not OFF_TOPIC.search(title))
    for t in source.get("default_tags", []):
        if t in FIELDS and t not in fields:
            fields.append(t)

    return {"type": item_type, "fields": fields, "region": region,
            "eligibility": eligibility, "fee": fee, "relevant": relevant}
