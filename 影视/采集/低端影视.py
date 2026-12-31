# -*- coding: utf-8 -*-
# @name 低端影视
# @author 梦
# @description 影视站：https://ddys.app ，Python版（官方 Cookie 池过访客闸门），支持首页分类、分类列表、搜索、详情与播放
# @version 1.0.14
# @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/采集/低端影视.py

import inspect
import json
import os
import random
import re
from urllib.parse import quote, urljoin

from spider_runner import OmniBox, run

# ==================== 配置区域 ====================
HOST = os.environ.get("DDYS_HOST", "https://ddys.app").rstrip("/")
UA = os.environ.get(
    "DDYS_UA",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
)
DEFAULT_LIMIT = max(1, int(os.environ.get("DDYS_DEFAULT_LIMIT", "24") or 24))
DDYS_COOKIE = os.environ.get("DDYS_COOKIE", "").strip()
COOKIE_POOL_URLS = [
    u.strip()
    for u in (
        os.environ.get(
            "DDYS_COOKIE_POOL_URL",
            "https://raw.githubusercontent.com/qoli/syncnextPlugin/main/plugin_ddys/cookie.json",
        )
    ).split("|")
    if u.strip()
]

CLASS_LIST = [
    {"type_id": "movie", "type_name": "所有电影"},
    {"type_id": "airing", "type_name": "连载剧集"},
    {"type_id": "anime", "type_name": "动画"},
    {"type_id": "documentary", "type_name": "纪录片"},
    {"type_id": "variety", "type_name": "综艺"},
]

SITE_FILTERS = {}

# 运行期 cookie 缓存（避免每次请求都拉远程池）
_cookie_state = {"cookies": [], "good": "", "loaded": False}


async def log(level, msg):
    try:
        r = OmniBox.log(level, msg)
        if inspect.isawaitable(r):
            await r
    except Exception:
        pass


def safe_text(v):
    return "" if v is None else str(v).strip()


def is_gate_page(text: str) -> bool:
    if not text:
        return True
    return (
        "ddys-protect-gate" in text
        or "ddys_protect_password" in text
        or "ddys_protect_altcha_gate" in text
        or "ddys_protect_rest_blocked" in text
    )


async def _fetch_pool_once(url: str):
    try:
        sep = "&" if "?" in url else "?"
        res = await OmniBox.request(
            f"{url}{sep}_={random.randint(100000, 999999)}",
            {
                "method": "GET",
                "headers": {
                    "User-Agent": UA,
                    "Accept": "application/json, text/plain, */*",
                    "Cache-Control": "no-cache",
                },
                "timeout": 12000,
            },
        )
        code = res.get("statusCode") or res.get("status") or 0
        body = res.get("body") or res.get("text") or ""
        if code != 200 or not body:
            return []
        data = json.loads(body)
        cookies = []
        if isinstance(data, dict):
            for entry in data.get("cookies") or []:
                if isinstance(entry, dict):
                    ck = safe_text(entry.get("cookie"))
                    valid_until = safe_text(entry.get("validUntil"))
                    if ck and "ddys_protect_" in ck and "\n" not in ck and "\r" not in ck:
                        # ISO 时间比较（同格式 UTC 字符串可直接比较）
                        import datetime
                        now_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                        if not valid_until or valid_until > now_iso:
                            cookies.append(ck)
        return cookies
    except Exception as e:
        await log("warn", f"[低端影视] 拉取 Cookie 池失败 {url}: {e}")
        return []


async def _ensure_cookies():
    if DDYS_COOKIE:
        return [DDYS_COOKIE]
    if _cookie_state["loaded"] and _cookie_state["cookies"]:
        return _cookie_state["cookies"]
    cookies = []
    for u in COOKIE_POOL_URLS:
        cookies = await _fetch_pool_once(u)
        if cookies:
            break
    random.shuffle(cookies)
    _cookie_state["cookies"] = cookies
    _cookie_state["loaded"] = True
    return cookies


async def _cache_set(key, value):
    try:
        fn = getattr(OmniBox, "setCache", None) or getattr(OmniBox, "set_cache", None)
        if fn:
            r = fn(key, value)
            if inspect.isawaitable(r):
                await r
    except Exception:
        pass


async def request_text(url: str, referer: str = "") -> str:
    cookies = await _ensure_cookies()
    order = []
    if _cookie_state["good"]:
        order.append(_cookie_state["good"])
    for ck in cookies:
        if ck not in order:
            order.append(ck)
    tried = 0
    for ck in order:
        if tried >= 6:
            break
        tried += 1
        headers = {
            "User-Agent": UA,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
            "Referer": referer or (HOST + "/"),
            "Cookie": ck,
        }
        try:
            res = await OmniBox.request(
                url,
                {"method": "GET", "headers": headers, "timeout": 12000},
            )
            code = res.get("statusCode") or res.get("status") or 0
            body = res.get("body") or res.get("text") or ""
            if code == 200 and not is_gate_page(body):
                _cookie_state["good"] = ck
                await _cache_set("ddys:last_good_cookie", ck)
                return body
            await log("info", f"[低端影视] 请求未通过 (HTTP {code}, gate={is_gate_page(body)}): {url}")
        except Exception as e:
            await log("warn", f"[低端影视] 请求异常 {url}: {e}")
    raise RuntimeError(f"请求失败或仍被闸门拦截: {url}")


def decode_entities(value: str) -> str:
    import html as _html
    return _html.unescape(value or "")


def strip_html(value: str) -> str:
    v = re.sub(r"<br\s*/?>", " ", value or "", flags=re.I)
    v = re.sub(r"<[^>]+>", " ", v)
    return re.sub(r"\s+", " ", decode_entities(v)).strip()


def attr(fragment: str, name: str) -> str:
    m = re.search(r"\b" + re.escape(name) + r"\s*=\s*([\"'])([\s\S]*?)\1", fragment or "", re.I)
    return decode_entities(m.group(2)).strip() if m else ""


def abs_url(href: str) -> str:
    href = safe_text(href)
    if not href:
        return ""
    if href.startswith("//"):
        return "https:" + href
    return urljoin(HOST + "/", href)


def build_video_card_from_article(attrs: str, body: str):
    cls = attr(attrs, "class")
    if not re.search(r"(?:^|\s)(?:post-box|post)(?:\s|$)", cls):
        return None
    tm = re.search(
        r"<h2\b[^>]*class=([\"'])[^\"']*\bpost-(?:box-)?title\b[^\"']*\1[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)</a>",
        body,
        re.I,
    )
    if not tm:
        return None
    title = strip_html(tm.group(3))
    detail_url = abs_url(attr(attrs, "data-href") or attr(tm.group(2), "href"))
    if not title or not detail_url:
        return None
    sm = re.search(r"background-image\s*:\s*url\(\s*([\"']?)([^\"')]+)\1\s*\)", body, re.I)
    cover = abs_url(decode_entities(sm.group(2))) if sm else ""
    if not cover:
        im = re.search(r"<img\b[^>]*\bsrc=([\"'])([^\"']+)\1", body, re.I)
        cover = abs_url(im.group(2)) if im else ""
    dm = re.search(
        r"<div\b[^>]*class=([\"'])[^\"']*\bpost-box-text\b[^\"']*\1[^>]*>[\s\S]*?<p\b[^>]*>([\s\S]*?)</p>",
        body,
        re.I,
    )
    desc = strip_html(dm.group(2)) if dm else ""
    return {
        "vod_id": detail_url,
        "vod_name": title,
        "vod_pic": cover,
        "vod_remarks": "",
        "vod_year": "",
        "vod_area": "",
        "vod_content": desc,
    }


def extract_cards(text: str):
    items = []
    seen = set()
    for m in re.finditer(r"<article\b([^>]*)>([\s\S]*?)</article>", text or "", re.I):
        card = build_video_card_from_article(m.group(1), m.group(2))
        if card and card["vod_id"] not in seen:
            seen.add(card["vod_id"])
            items.append(card)
    return items


def build_category_url(tid: str, page: int) -> str:
    known = {c["type_id"] for c in CLASS_LIST}
    cat = tid if tid in known else "movie"
    if page <= 1:
        return f"{HOST}/category/{cat}/"
    return f"{HOST}/category/{cat}/page/{page}/"


async def home(params=None, context=None):
    try:
        text = await request_text(f"{HOST}/")
        videos = extract_cards(text)[:24]
        await log("info", f"[低端影视][home] count={len(videos)}")
        return {"class": CLASS_LIST, "filters": SITE_FILTERS, "list": videos}
    except Exception as e:
        await log("error", f"[低端影视][home] {e}")
        return {"class": CLASS_LIST, "filters": SITE_FILTERS, "list": []}


async def category(params, context):
    try:
        params = params or {}
        tid = safe_text(params.get("categoryId") or params.get("type_id") or "movie")
        page = max(1, int(params.get("page") or 1))
        url = build_category_url(tid, page)
        text = await request_text(url)
        videos = extract_cards(text)
        await log("info", f"[低端影视][category] tid={tid} page={page} count={len(videos)}")
        return {
            "page": page,
            "pagecount": page + 1 if videos else page,
            "limit": DEFAULT_LIMIT,
            "total": (page - 1) * DEFAULT_LIMIT + len(videos),
            "list": videos,
        }
    except Exception as e:
        await log("error", f"[低端影视][category] {e}")
        return {"page": 1, "pagecount": 1, "limit": DEFAULT_LIMIT, "total": 0, "list": []}


async def search(params, context):
    try:
        params = params or {}
        keyword = safe_text(params.get("wd") or params.get("keyword"))
        page = max(1, int(params.get("page") or 1))
        if not keyword:
            return {"page": 1, "pagecount": 1, "limit": DEFAULT_LIMIT, "total": 0, "list": []}
        url = f"{HOST}/?s={quote(keyword)}&post_type=post"
        if page > 1:
            url = f"{HOST}/page/{page}/?s={quote(keyword)}&post_type=post"
        text = await request_text(url, referer=HOST + "/")
        videos = extract_cards(text)
        await log("info", f"[低端影视][search] keyword={keyword} count={len(videos)}")
        return {"page": page, "pagecount": page + 1 if videos else page, "limit": DEFAULT_LIMIT, "total": len(videos), "list": videos}
    except Exception as e:
        await log("error", f"[低端影视][search] {e}")
        return {"page": 1, "pagecount": 1, "limit": DEFAULT_LIMIT, "total": 0, "list": []}


def resolve_track_url(track: dict) -> str:
    src = safe_text(track.get("src")).replace("\\", "/")
    server = safe_text(track.get("server")).lower()
    if src.startswith("http://") or src.startswith("https://"):
        return src
    if not server or not re.match(r"^[a-z0-9-]+$", server):
        return ""
    if not src.startswith("/"):
        src = "/" + src
    return f"https://{server}.ddys.app{src}"


async def detail(params, context):
    try:
        params = params or {}
        raw_id = safe_text(params.get("videoId") or params.get("vod_id") or params.get("id"))
        url = abs_url(raw_id)
        text = await request_text(url)
        tm = re.search(r"<h1[^>]*>([\s\S]*?)</h1>", text, re.I)
        title = strip_html(tm.group(1)) if tm else ""
        im = re.search(r"property=[\"']og:image[\"'][^>]*content=[\"']([^\"']+)[\"']", text, re.I)
        if not im:
            im = re.search(r"content=[\"']([^\"']+)[\"'][^>]*property=[\"']og:image[\"']", text, re.I)
        pic = abs_url(im.group(1)) if im else ""
        cm = re.search(r"property=[\"']og:description[\"'][^>]*content=[\"']([^\"']*)[\"']", text, re.I)
        content = decode_entities(cm.group(1)) if cm else ""

        episodes = []
        sources_map = {}
        pm = re.search(
            r"<script[^>]*class=([\"'])[^\"']*\bddys-playlist-data\b[^\"']*\1[^>]*>([\s\S]*?)</script>",
            text,
            re.I,
        )
        if pm:
            playlist = json.loads(pm.group(2).strip())
            seasons = playlist.get("seasons") or []
            multi_season = len(seasons) > 1
            for s_idx, season in enumerate(seasons):
                s_num = season.get("season") or (s_idx + 1)
                tracks = season.get("tracks") or []
                for t_idx, tr in enumerate(tracks):
                    media_url = resolve_track_url(tr)
                    if not media_url:
                        continue
                    ep_num = tr.get("episode") or (t_idx + 1)
                    t_title = safe_text(tr.get("title")) or f"第{ep_num}集"
                    ep_name = f"S{s_num}E{ep_num} {t_title}" if multi_season else t_title
                    s_key = safe_text(tr.get("server")) or "默认线路"
                    sources_map.setdefault(s_key, []).append({"name": ep_name, "playId": media_url})

        vod_play_sources = []
        vod_play_from = []
        vod_play_url = []
        for idx, (sname, eps) in enumerate(sources_map.items()):
            label = sname if sname != "默认线路" else "默认线路"
            vod_play_sources.append({"name": label, "episodes": eps})
            vod_play_from.append(label)
            vod_play_url.append("#".join(f"{e['name']}${e['playId']}" for e in eps))

        if not vod_play_url:
            # 兜底：直接找页面内 m3u8/mp4 直链
            raw_links = []
            for u in re.findall(r"https?://[^\s\"'<>\\]+\.(?:m3u8|mp4)(?:\?[^\s\"'<>\\]*)?", text, re.I):
                if u not in raw_links:
                    raw_links.append(u)
            if raw_links:
                eps = [{"name": f"第{i+1}集", "playId": u} for i, u in enumerate(raw_links)]
                vod_play_sources.append({"name": "默认线路", "episodes": eps})
                vod_play_from.append("默认线路")
                vod_play_url.append("#".join(f"{e['name']}${e['playId']}" for e in eps))

        item = {
            "vod_id": url,
            "vod_name": title,
            "vod_pic": pic,
            "vod_content": content,
            "vod_play_sources": vod_play_sources,
            "vod_play_from": "|".join(vod_play_from) or "默认线路",
            "vod_play_url": "|".join(vod_play_url),
            "vod_remarks": f"共{sum(len(v['episodes']) for v in vod_play_sources)}集" if vod_play_sources else "",
        }
        await log("info", f"[低端影视][detail] {title} sources={len(vod_play_sources)}")
        return {"list": [item] if vod_play_url else []}
    except Exception as e:
        await log("error", f"[低端影视][detail] {e}")
        return {"list": []}


async def play(params, context):
    try:
        params = params or {}
        raw_url = safe_text(params.get("playId") or params.get("url") or params.get("id"))
        await log("info", f"[低端影视][play] {raw_url}")
        header = {
            "User-Agent": UA,
            "Accept": "*/*",
            "Referer": f"{HOST}/",
        }
        return {
            "parse": 0,
            "playUrl": "",
            "url": raw_url,
            "header": header,
            "urls": [{"name": "播放", "url": raw_url}],
        }
    except Exception as e:
        await log("error", f"[低端影视][play] {e}")
        return {"parse": 0, "playUrl": "", "url": "", "urls": [], "header": {}}


run(
    {
        "home": home,
        "category": category,
        "search": search,
        "detail": detail,
        "play": play,
    }
)
