"""Static catalogues: event name translations, country names, flag codes."""

from __future__ import annotations

import re

# Canonical events (slug -> names + column code used by snooker.org tables).
EVENT_CATALOG: dict[str, dict[str, str]] = {
    "championship-league": {"nameEn": "Championship League", "nameZh": "冠军联赛（排名赛版）", "shortZh": "冠军联赛"},
    "china-open": {"nameEn": "China Open", "nameZh": "中国公开赛", "shortZh": "中国公开赛"},
    "wuhan-open": {"nameEn": "Wuhan Open", "nameZh": "武汉公开赛", "shortZh": "武汉公开赛"},
    "british-open": {"nameEn": "British Open", "nameZh": "英国公开赛", "shortZh": "英国公开赛"},
    "english-open": {"nameEn": "English Open", "nameZh": "英格兰公开赛", "shortZh": "英格兰公开赛"},
    "shenzhen-open": {"nameEn": "Shenzhen Open", "nameZh": "深圳公开赛", "shortZh": "深圳公开赛"},
    "northern-ireland-open": {"nameEn": "Northern Ireland Open", "nameZh": "北爱尔兰公开赛", "shortZh": "北爱公开赛"},
    "international-championship": {"nameEn": "International Championship", "nameZh": "国际锦标赛", "shortZh": "国锦赛"},
    "uk-championship": {"nameEn": "UK Championship", "nameZh": "英国锦标赛", "shortZh": "英锦赛"},
    "shoot-out": {"nameEn": "Shoot Out", "nameZh": "单局限时赛", "shortZh": "限时赛"},
    "scottish-open": {"nameEn": "Scottish Open", "nameZh": "苏格兰公开赛", "shortZh": "苏格兰赛"},
    "german-masters": {"nameEn": "German Masters", "nameZh": "德国大师赛", "shortZh": "德国赛"},
    "welsh-open": {"nameEn": "Welsh Open", "nameZh": "威尔士公开赛", "shortZh": "威尔士赛"},
    "world-grand-prix": {"nameEn": "World Grand Prix", "nameZh": "世界大奖赛", "shortZh": "大奖赛"},
    "players-championship": {"nameEn": "Players Championship", "nameZh": "球员锦标赛", "shortZh": "球员赛"},
    "world-open": {"nameEn": "World Open", "nameZh": "世界公开赛", "shortZh": "世界公开赛"},
    "tour-championship": {"nameEn": "Tour Championship", "nameZh": "巡回锦标赛", "shortZh": "巡回赛"},
    "world-championship": {"nameEn": "World Championship", "nameZh": "世界锦标赛", "shortZh": "世锦赛"},
    # Discontinued ranking events that still carry points in the two-year window
    "saudi-arabia-masters": {"nameEn": "Saudi Arabia Masters", "nameZh": "沙特大师赛", "shortZh": "沙特赛"},
    "xian-grand-prix": {"nameEn": "Xi'an Grand Prix", "nameZh": "西安大奖赛", "shortZh": "西安赛"},
    "masters": {"nameEn": "Masters", "nameZh": "大师赛", "shortZh": "大师赛"},
    "champion-of-champions": {"nameEn": "Champion of Champions", "nameZh": "冠中冠", "shortZh": "冠中冠"},
    "shanghai-masters": {"nameEn": "Shanghai Masters", "nameZh": "上海大师赛", "shortZh": "上海大师赛"},
}

_NAME_INDEX = {v["nameEn"].lower().replace("\u2019", "'"): k for k, v in EVENT_CATALOG.items()}

# Static reference: ranking events that follow the first cut-off of 2026/27.
# The pipeline itself no longer hard-codes this order — the pending deduction sites are
# derived dynamically from the template=35 active column + the current-season calendar.
REMAINING_RANKING_SLUGS = [
    "german-masters",
    "welsh-open",
    "world-grand-prix",
    "players-championship",
    "world-open",
    "tour-championship",
    "world-championship",
]

# Next-season early events whose two-years-prior points are visible on the WGP one-year list.
NEXT_SEASON_PREVIEW_SLUGS = ["british-open", "northern-ireland-open", "uk-championship"]

# Historical ranking event -> current successor (relocated / renamed, NOT discontinued).
# 2026/27: Xi'an Grand Prix moved to Shenzhen and was renamed Shenzhen Open
# (2026-09-28 ~ 2026-10-04, winner prize unchanged at £177,000).
EVENT_RENAMED: dict[str, str] = {
    "xian-grand-prix": "shenzhen-open",
}

# Ranking events explicitly confirmed as discontinued (no successor).  An unmatched historical
# column is only labelled "停办 · 纯扣无补" when its slug is listed here — missing from the
# current calendar alone is not enough (calendar may be incomplete or the event renamed).
EVENT_DISCONTINUED: dict[str, str] = {
    "saudi-arabia-masters": (
        "2026/27 同档期已由中国公开赛（China Open，2026-08-08 ~ 08-16，冠军 £250,000）替代，"
        "奖金低于沙特大师赛（冠军 £500,000）且无历史同档列可补。"
    ),
}


def successor_slug(historical_slug: str | None) -> str | None:
    """Current slug of a relocated/renamed event, or None when it was not renamed."""
    return EVENT_RENAMED.get(historical_slug or "")


def discontinued_reason(historical_slug: str | None) -> str | None:
    """Explicit discontinued note; None means the event is not registered as discontinued."""
    return EVENT_DISCONTINUED.get(historical_slug or "")


def event_slug(name_en: str) -> str | None:
    """Resolve a free-form event name (e.g. calendar / table header) to a catalog slug."""
    if not name_en:
        return None
    cleaned = name_en.strip()
    cleaned = re.sub(r"\s*\(.*\)\s*$", "", cleaned)  # drop trailing "(date)" from column titles
    key = cleaned.lower().replace("\u2019", "'")
    if key in _NAME_INDEX:
        return _NAME_INDEX[key]
    # tolerate sponsor / edition prefixes (never match the short generic "Masters")
    for name, slug in _NAME_INDEX.items():
        if slug == "masters" and key != name:
            continue
        if key.startswith(name) or key.endswith(name):
            return slug
    return None


def event_zh(name_en: str) -> str:
    """Best-effort Chinese label for any calendar entry, falling back to English."""
    raw = (name_en or "").strip()
    m = re.match(r"^Championship League\s*-\s*Group\s*(\d+)$", raw, re.I)
    if m:
        return f"冠军联赛（邀请赛版）第 {m.group(1)} 组"
    if re.match(r"^Championship League\s*-\s*Winners Group$", raw, re.I):
        return "冠军联赛（邀请赛版）冠军组"
    m = re.match(r"^(.+?)\s+Qualifiers?$", raw, re.I)
    if m:
        base = m.group(1)
        slug = event_slug(base)
        if slug:
            return f"{EVENT_CATALOG[slug]['nameZh']}资格赛"
        return f"{base} 资格赛"
    m = re.match(r"^(.+?)\s+Qual$", raw, re.I)
    if m:
        base = m.group(1)
        slug = event_slug(base)
        if slug:
            return f"{EVENT_CATALOG[slug]['nameZh']}资格赛"
    slug = event_slug(raw)
    if slug:
        return EVENT_CATALOG[slug]["nameZh"]
    return raw


def event_short_zh(name_en: str) -> str:
    slug = event_slug(name_en)
    if slug:
        return EVENT_CATALOG[slug]["shortZh"]
    return (name_en or "").strip()


# snooker.org nationality text -> (zh label, flag-icons country code)
COUNTRIES: dict[str, dict[str, str]] = {
    "China": {"zh": "中国", "flag": "cn"},
    "England": {"zh": "英格兰", "flag": "gb-eng"},
    "Scotland": {"zh": "苏格兰", "flag": "gb-sct"},
    "Wales": {"zh": "威尔士", "flag": "gb-wls"},
    "Northern Ireland": {"zh": "北爱尔兰", "flag": "gb-nir"},
    "N.Ireland": {"zh": "北爱尔兰", "flag": "gb-nir"},
    "Ireland": {"zh": "爱尔兰", "flag": "ie"},
    "Australia": {"zh": "澳大利亚", "flag": "au"},
    "Thailand": {"zh": "泰国", "flag": "th"},
    "Iran": {"zh": "伊朗", "flag": "ir"},
    "Belgium": {"zh": "比利时", "flag": "be"},
    "Hong Kong": {"zh": "中国香港", "flag": "hk"},
    "India": {"zh": "印度", "flag": "in"},
    "Ukraine": {"zh": "乌克兰", "flag": "ua"},
    "Poland": {"zh": "波兰", "flag": "pl"},
    "Latvia": {"zh": "拉脱维亚", "flag": "lv"},
    "Austria": {"zh": "奥地利", "flag": "at"},
    "Switzerland": {"zh": "瑞士", "flag": "ch"},
    "Canada": {"zh": "加拿大", "flag": "ca"},
    "Egypt": {"zh": "埃及", "flag": "eg"},
    "Brazil": {"zh": "巴西", "flag": "br"},
    "France": {"zh": "法国", "flag": "fr"},
    "Jamaica": {"zh": "牙买加", "flag": "jm"},
    "Moldova": {"zh": "摩尔多瓦", "flag": "md"},
    "Malta": {"zh": "马耳他", "flag": "mt"},
    "Germany": {"zh": "德国", "flag": "de"},
    "Cyprus": {"zh": "塞浦路斯", "flag": "cy"},
    "Israel": {"zh": "以色列", "flag": "il"},
    "Pakistan": {"zh": "巴基斯坦", "flag": "pk"},
    "Malaysia": {"zh": "马来西亚", "flag": "my"},
    "Singapore": {"zh": "新加坡", "flag": "sg"},
    "United States": {"zh": "美国", "flag": "us"},
}


def normalize_country(country: str) -> str:
    c = (country or "").strip()
    if c in ("N.Ireland", "N. Ireland"):
        return "Northern Ireland"
    return c


def country_zh(country: str) -> str:
    info = COUNTRIES.get((country or "").strip())
    return info["zh"] if info else (country or "")


def flag_code(class_code: str | None, country: str = "") -> str:
    """snooker.org player anchor class (eng/sco/wal/nir/cn/...) -> flag-icons code."""
    code = (class_code or "").strip().lower()
    mapping = {
        "eng": "gb-eng",
        "sco": "gb-sct",
        "wal": "gb-wls",
        "nir": "gb-nir",
        "uk": "gb",
    }
    if code in mapping:
        return mapping[code]
    if len(code) == 2:
        return code
    info = COUNTRIES.get((country or "").strip())
    return info["flag"] if info else "un"
