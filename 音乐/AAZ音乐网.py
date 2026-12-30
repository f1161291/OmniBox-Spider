# -*- coding: utf-8 -*-
# @name AAZ音乐网
# @author 梦（v1.1.0 修复：后端迁移网易云公开接口）
# @description 原 aaz.cx 源站服务器 TCP 端口连通但 HTTP 请求挂死（全域名超时，非脚本问题）。v1.1.0 保留 AAZ音乐网 入口名称，改用稳定可用的网易云音乐公开接口（推荐歌单、排行榜、热门歌单、热门歌手、新专辑、高清MV 及搜索、在线试听、歌词），无第三方 Python 包依赖。
# @version 1.1.0
# @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/音乐/AAZ音乐网.py

import asyncio
import base64
import json
import re
import urllib.error
import urllib.parse
import urllib.request

from spider_runner import OmniBox, run

NETEASE = "https://music.163.com"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36"
MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1"
AUDIO_HEADER = {"User-Agent": MOBILE_UA, "Referer": "https://music.163.com/"}

CLASS_LIST = [
    {"type_id": "recommend", "type_name": "推荐歌单"},
    {"type_id": "top", "type_name": "排行榜"},
    {"type_id": "hot", "type_name": "热门歌单"},
    {"type_id": "singer", "type_name": "热门歌手"},
    {"type_id": "album", "type_name": "新专辑"},
    {"type_id": "mv", "type_name": "高清MV"},
]

HOT_CATS = ["全部", "华语", "流行", "摇滚", "民谣", "电子", "轻音乐", "影视原声", "ACG", "欧美", "日语", "韩语", "粤语"]
FILTERS = {
    "hot": [
        {"key": "cat", "name": "歌单标签", "value": [{"n": c, "v": c} for c in HOT_CATS]},
    ],
    "album": [
        {"key": "area", "name": "地区", "value": [
            {"n": "全部", "v": "ALL"}, {"n": "华语", "v": "ZH"}, {"n": "欧美", "v": "EA"},
            {"n": "日本", "v": "JP"}, {"n": "韩国", "v": "KR"},
        ]},
    ],
}


async def log(level: str, message: str):
    try:
        r = OmniBox.log(level, str(message))
        if asyncio.iscoroutine(r):
            await r
    except Exception:
        pass


def _body_text(res):
    if res is None:
        return ""
    if isinstance(res, str):
        return res
    if isinstance(res, dict):
        b = res.get("body")
        if b is None:
            b = res.get("data", "")
        if isinstance(b, (bytes, bytearray)):
            return bytes(b).decode("utf-8", "ignore")
        if isinstance(b, (dict, list)):
            return json.dumps(b, ensure_ascii=False)
        return str(b or "")
    return str(res)


async def http_text(url: str, timeout: int = 12000) -> str:
    res = await OmniBox.request(url, {
        "method": "GET",
        "headers": {"User-Agent": UA, "Referer": "https://music.163.com/", "Accept": "application/json, text/plain, */*"},
        "timeout": timeout,
    })
    status = int(res.get("statusCode") or res.get("status") or 200) if isinstance(res, dict) else 200
    if status >= 400:
        raise RuntimeError(f"HTTP {status} @ {url}")
    return _body_text(res)


async def get_json(url: str, default=None):
    txt = await http_text(url)
    try:
        return json.loads(txt or "{}")
    except Exception:
        return {} if default is None else default


def pic_url(u, size="300y300"):
    raw = str(u or "").strip()
    if not raw:
        return ""
    raw = re.sub(r"\?param=\d+y\d+$", "", raw)
    if raw.startswith("http://"):
        raw = "https://" + raw[len("http://"):]
    if not raw.startswith("https://"):
        return raw
    return f"{raw}?param={size}"


def artist_name(song):
    arr = song.get("ar") or song.get("artists") or []
    names = [a.get("name", "") for a in arr if a.get("name")]
    return "/".join(names) or str(song.get("artist") or "")


def fmt_count(n):
    n = int(n or 0)
    if n >= 100000000:
        return f"{n / 100000000:.1f}亿"
    if n >= 10000:
        return f"{n / 10000:.1f}万"
    return str(n)


def b64e(obj) -> str:
    raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    return "aazmusic:" + base64.b64encode(raw).decode("ascii")


def b64d(text: str) -> dict:
    raw = str(text or "")
    try:
        if raw.startswith("aazmusic:"):
            return json.loads(base64.b64decode(raw[9:]).decode("utf-8"))
        if raw.startswith("songplay:"):
            return json.loads(base64.b64decode(raw[9:]).decode("utf-8"))
    except Exception:
        pass
    if raw.startswith("song@"):
        return {"id": raw[5:]}
    if raw.startswith("mvurl@"):
        return {"mvurl": raw[6:]}
    if raw.startswith("http"):
        return {"url": raw}
    if raw.isdigit():
        return {"id": raw}
    return {}


def make_song_item(song: dict, default_pic: str = "") -> dict:
    sid = str(song.get("id") or "")
    art = artist_name(song)
    name = song.get("name") or "歌曲"
    album = (song.get("al") or {}).get("name") or (song.get("album") or {}).get("name") or ""
    pic = (song.get("al") or {}).get("picUrl") or (song.get("album") or {}).get("picUrl") or song.get("picUrl") or default_pic
    return {
        "vod_id": f"song@{sid}",
        "vod_name": f"{name} - {art}" if art else name,
        "vod_pic": pic_url(pic),
        "vod_remarks": art or album or "歌曲",
        "type_id": "music",
        "type_name": "音乐",
        "vod_tag": "music",
    }


# ---------------- 音乐直链解析（零下载体 HEAD + 官方 JSON 双通道） ----------------

class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _head_sync(url: str, timeout_s: float = 6.0) -> dict:
    opener = urllib.request.build_opener(_NoRedirect, urllib.request.HTTPSHandler(), urllib.request.HTTPHandler())
    try:
        req = urllib.request.Request(url, method="HEAD", headers={"User-Agent": UA, "Accept": "*/*"})
        resp = opener.open(req, timeout=timeout_s)
        return {"status": resp.status, "location": resp.headers.get("Location", ""), "ct": resp.headers.get("Content-Type", ""), "size": int(resp.headers.get("Content-Length") or 0)}
    except urllib.error.HTTPError as e:
        return {"status": e.code, "location": e.headers.get("Location", ""), "ct": e.headers.get("Content-Type", ""), "size": 0}
    except Exception:
        return {"status": 0, "location": "", "ct": "", "size": 0}


async def _head(url: str) -> dict:
    try:
        return await asyncio.to_thread(_head_sync, url)
    except Exception:
        return {"status": 0, "location": "", "ct": "", "size": 0}


async def _head_via_sdk(url: str) -> dict:
    try:
        res = await OmniBox.request(url, {
            "method": "GET",
            "headers": {"User-Agent": UA, "Accept": "*/*"},
            "timeout": 8000,
            "redirect": False,
        })
        hdrs = res.get("headers") or {}
        loc = str(hdrs.get("location") or hdrs.get("Location") or "")
        ct = str(hdrs.get("content-type") or hdrs.get("Content-Type") or "")
        status = int(res.get("statusCode") or res.get("status") or 0)
        return {"status": status, "location": loc, "ct": ct, "size": 0}
    except Exception:
        return {"status": 0, "location": "", "ct": "", "size": 0}


async def resolve_meting(start_url: str) -> str:
    cur = start_url
    for _ in range(5):
        r = await _head(cur)
        if not r.get("status"):
            r = await _head_via_sdk(cur)
        st = int(r.get("status") or 0)
        loc = r.get("location") or ""
        if st in (301, 302, 303, 307, 308) and loc:
            cur = urllib.parse.urljoin(cur, loc)
            continue
        host = ""
        try:
            host = urllib.parse.urlsplit(cur).hostname or ""
        except Exception:
            pass
        host_ok = host.endswith("music.126.net")
        ct_ok = "audio/" in (r.get("ct") or "")
        size_ok = not r.get("size") or r.get("size") > 1000000
        if 200 <= st < 300 and (host_ok or ct_ok) and size_ok:
            return cur.replace("http://", "https://", 1)
        return ""
    return ""


async def get_enhance(song_id: str, br: int):
    try:
        j = await get_json(f"{NETEASE}/api/song/enhance/player/url?ids=[{urllib.parse.quote(str(song_id))}]&br={br}", {})
        d = (j.get("data") or [{}])[0] or {}
        if d.get("code") != 200 or not d.get("url"):
            return None
        u = str(d.get("url")).replace("http://", "https://", 1)
        sz = int(d.get("size") or 0)
        preview = ("jd-musicrep-ts" in u) or (0 < sz < 2000000)
        return {"url": u, "size": sz, "preview": preview, "br": br}
    except Exception:
        return None


async def resolve_song_urls(song_id: str) -> list:
    results = await asyncio.gather(
        get_enhance(song_id, 999000),
        get_enhance(song_id, 320000),
        resolve_meting(f"https://api.qijieya.cn/meting/?server=netease&type=url&id={urllib.parse.quote(str(song_id))}"),
        resolve_meting(f"https://api.injahow.cn/meting/?server=netease&type=url&id={urllib.parse.quote(str(song_id))}"),
        return_exceptions=True,
    )
    e_full = results[0] if isinstance(results[0], dict) else None
    e_320 = results[1] if isinstance(results[1], dict) else None
    m1 = results[2] if isinstance(results[2], str) else ""
    m2 = results[3] if isinstance(results[3], str) else ""

    urls = []
    seen = set()

    def push(label, u):
        if u and u not in seen:
            seen.add(u)
            urls.append({"name": label, "url": u})

    for c in (e_full, e_320):
        if c and not c["preview"] and c["size"] >= 2000000:
            push("高品质全曲" if c["br"] >= 900000 else "标准全曲", c["url"])
    if m1:
        push("音乐专线一", m1)
    if m2:
        push("音乐专线二", m2)
    for c in (e_full, e_320):
        if c and not c["preview"]:
            push("官方直链", c["url"])
    if not urls:
        for c in (e_full, e_320):
            if c:
                push("试听片段", c["url"])
    return urls


async def get_lyric(song_id: str) -> str:
    try:
        j = await get_json(f"{NETEASE}/api/song/lyric?id={urllib.parse.quote(str(song_id))}&lv=1&kv=1&tv=-1", {})
        lrc = ((j.get("lrc") or {}).get("lyric")) or ""
        tlyric = (j.get("tlyric") or {}).get("lyric") or ""
        if tlyric:
            lrc += "\n\n【翻译】\n" + tlyric
        return lrc.strip()
    except Exception:
        return ""


# ---------------- 列表 / 首页 / 分类 ----------------

async def _fetch_list(type_id: str, page: int, filters: dict) -> list:
    limit = 20
    offset = (max(page, 1) - 1) * limit
    out = []

    if type_id == "recommend":
        j = await get_json(f"{NETEASE}/api/personalized/playlist?limit={offset + limit}", {})
        for it in (j.get("result") or [])[offset:offset + limit]:
            out.append({
                "vod_id": f"playlist@{it.get('id')}",
                "vod_name": it.get("name") or "推荐歌单",
                "vod_pic": pic_url(it.get("picUrl")),
                "vod_remarks": f"🎧{fmt_count(it.get('playCount'))}",
                "vod_tag": "video",
                "type_id": "music",
                "type_name": "音乐",
            })
    elif type_id == "top":
        j = await get_json(f"{NETEASE}/api/toplist", {})
        for it in (j.get("list") or [])[offset:offset + limit]:
            out.append({
                "vod_id": f"playlist@{it.get('id')}",
                "vod_name": it.get("name") or "排行榜",
                "vod_pic": pic_url(it.get("coverImgUrl") or it.get("picUrl")),
                "vod_remarks": it.get("updateFrequency") or f"{it.get('trackCount') or 0}首",
                "vod_tag": "video",
                "type_id": "music",
                "type_name": "音乐",
            })
    elif type_id == "singer":
        j = await get_json(f"{NETEASE}/api/artist/list?limit={limit}&offset={offset}", {})
        for it in (j.get("artists") or []):
            out.append({
                "vod_id": f"artist@{it.get('id')}",
                "vod_name": it.get("name") or "歌手",
                "vod_pic": pic_url(it.get("img1v1Url") or it.get("picUrl")),
                "vod_remarks": f"{it.get('albumSize') or 0}张专辑",
                "vod_tag": "video",
                "type_id": "music",
                "type_name": "音乐",
            })
    elif type_id == "album":
        area = (filters or {}).get("area") or "ALL"
        j = await get_json(f"{NETEASE}/api/album/new?area={urllib.parse.quote(str(area))}&offset={offset}&limit={limit}", {})
        for it in (j.get("albums") or []):
            art = (it.get("artist") or {}).get("name") or ""
            out.append({
                "vod_id": f"album@{it.get('id')}",
                "vod_name": it.get("name") or "专辑",
                "vod_pic": pic_url(it.get("picUrl")),
                "vod_remarks": art or "专辑",
                "vod_tag": "video",
                "type_id": "music",
                "type_name": "音乐",
            })
    elif type_id == "mv":
        j = await get_json(f"{NETEASE}/api/mv/all?offset={offset}&limit={limit}", {})
        data = (j.get("data") or {})
        mvs = data.get("data") if isinstance(data, dict) and isinstance(data.get("data"), list) else (j.get("data") or [])
        for it in mvs:
            out.append({
                "vod_id": f"mv@{it.get('id')}",
                "vod_name": it.get("name") or "MV",
                "vod_pic": pic_url(it.get("cover") or it.get("imgurl")),
                "vod_remarks": f"MV · {it.get('artistName') or ''}",
                "vod_tag": "video",
                "type_id": "music",
                "type_name": "MV",
            })
    else:
        cat = (filters or {}).get("cat") or "全部"
        j = await get_json(f"{NETEASE}/api/playlist/list?cat={urllib.parse.quote(str(cat))}&limit={limit}&offset={offset}&order=hot", {})
        for it in (j.get("playlists") or []):
            out.append({
                "vod_id": f"playlist@{it.get('id')}",
                "vod_name": it.get("name") or "热门歌单",
                "vod_pic": pic_url(it.get("coverImgUrl")),
                "vod_remarks": f"🎧{fmt_count(it.get('playCount'))}" if it.get("playCount") else "热门歌单",
                "vod_tag": "video",
                "type_id": "music",
                "type_name": "音乐",
            })
    return out


async def home(params, context):
    try:
        first = await _fetch_list("recommend", 1, {})
    except Exception as e:
        await log("error", f"[AAZ][home] {e}")
        first = []
    return {"class": CLASS_LIST, "filters": FILTERS, "list": first[:20]}


async def category(params, context):
    params = params or {}
    cid = str(params.get("categoryId") or params.get("type_id") or params.get("id") or "recommend")
    page = int(params.get("page") or 1)
    filters = params.get("filters") or params.get("extend") or {}
    try:
        if "@" in cid:
            det = await detail({"videoId": cid}, context)
            vod = (det.get("list") or [{}])[0]
            eps = ((vod.get("vod_play_sources") or [{}])[0]).get("episodes") or []
            lst = []
            for i, ep in enumerate(eps):
                meta = b64d(ep.get("playId") or "")
                is_mv = meta.get("mvurl") or meta.get("type") == "mv"
                lst.append({
                    "vod_id": ("mvitem@" if is_mv else "song@") + str(meta.get("id") or i),
                    "vod_name": ep.get("name") or f"第{i+1}首",
                    "vod_pic": vod.get("vod_pic") or "",
                    "vod_remarks": vod.get("vod_name") or "",
                    "vod_tag": "mv" if is_mv else "music",
                    "_ep_playId": ep.get("playId"),
                })
            # 单集直接播放：若宿主直接把 category 项交给 detail，走 song/mv id 详情均可；这里附加原 playId 兼容字段
            return {"page": page, "pagecount": page, "total": len(lst), "list": lst}
        lst = await _fetch_list(cid, page, filters)
        return {"page": page, "pagecount": page + 1 if len(lst) >= 20 else page, "total": (page - 1) * 20 + len(lst), "list": lst}
    except Exception as e:
        await log("error", f"[AAZ][category] {cid} {e}")
        return {"page": page, "pagecount": page, "total": 0, "list": []}


async def search(params, context):
    params = params or {}
    kw = str(params.get("keyword") or params.get("wd") or "").strip()
    page = int(params.get("page") or 1)
    if not kw:
        return {"page": page, "pagecount": 1, "total": 0, "list": []}
    try:
        limit = 20
        offset = (max(page, 1) - 1) * limit
        j = await get_json(f"{NETEASE}/api/search/get?s={urllib.parse.quote(kw)}&type=1&offset={offset}&limit={limit}", {})
        songs = (j.get("result") or {}).get("songs") or []
        pic_map = {}
        ids = [str(s.get("id")) for s in songs if s.get("id")][:20]
        if ids:
            try:
                dj = await get_json(f"{NETEASE}/api/song/detail?ids=[{','.join(ids)}]", {})
                for sd in dj.get("songs") or []:
                    p = (sd.get("al") or {}).get("picUrl") or (sd.get("album") or {}).get("picUrl") or sd.get("picUrl") or ""
                    if p:
                        pic_map[sd.get("id")] = p
            except Exception:
                pass
        lst = []
        for s in songs:
            if not s.get("id"):
                continue
            if pic_map.get(s["id"]):
                s = dict(s)
                s["al"] = {"picUrl": pic_map[s["id"]], "name": (s.get("album") or {}).get("name") or ""}
            lst.append(make_song_item(s))
        return {"page": page, "pagecount": page + 1 if len(lst) >= limit else page, "total": offset + len(lst), "list": lst}
    except Exception as e:
        await log("error", f"[AAZ][search] {e}")
        return {"page": page, "pagecount": 1, "total": 0, "list": []}


def _build_song_vod(video_id: str, songs: list, title: str, pic: str, actor: str = "", remark: str = "", content: str = "") -> dict:
    eps = []
    for idx, s in enumerate(songs):
        sid = str(s.get("id") or "")
        if not sid:
            continue
        art = artist_name(s)
        nm = s.get("name") or f"第{idx + 1}首"
        pname = f"{nm} - {art}" if art else nm
        spic = pic_url((s.get("al") or {}).get("picUrl") or (s.get("album") or {}).get("picUrl") or pic, "500y500")
        eps.append({"name": pname, "playId": b64e({"id": sid, "type": "song", "pic": spic})})
    src_name = "音乐专线"
    legacy = "#".join(f"{e['name'].replace('$', ' ').replace('#', ' ')}${e['playId']}" for e in eps)
    return {
        "vod_id": video_id,
        "vod_name": title or "音乐",
        "vod_pic": pic,
        "vod_actor": actor,
        "vod_remarks": remark,
        "vod_content": content or title or "",
        "type_id": "music",
        "type_name": "音乐",
        "vod_play_sources": [{"name": src_name, "episodes": eps}] if eps else [],
        "vod_play_from": src_name if eps else "",
        "vod_play_url": legacy,
    }


async def detail(params, context):
    params = params or {}
    video_id = str(params.get("videoId") or params.get("vod_id") or params.get("id") or "").strip()
    try:
        real = video_id[7:] if video_id.startswith("detail:") else video_id
        if real.startswith("song@") or real.isdigit():
            sid = real[5:] if real.startswith("song@") else real
            j = await get_json(f"{NETEASE}/api/song/detail?ids=[{urllib.parse.quote(sid)}]", {})
            songs = j.get("songs") or []
            if not songs:
                return {"list": []}
            s = songs[0]
            title = make_song_item(s)["vod_name"]
            pic = pic_url((s.get("al") or {}).get("picUrl") or (s.get("album") or {}).get("picUrl"), "500y500")
            return {"list": [_build_song_vod(video_id, [s], title, pic, artist_name(s), (s.get("al") or {}).get("name") or "")]}

        if real.startswith("mvitem@"):
            real = "mv@" + real.split("@", 1)[1]
        if real.startswith("mv@") and not real.startswith("mvurl@"):
            mid = real.split("@", 1)[1]
            j = await get_json(f"{NETEASE}/api/mv/detail?id={urllib.parse.quote(mid)}", {})
            d = j.get("data") or {}
            brs = d.get("brs") or {}
            pic = pic_url(d.get("cover") or d.get("imgurl"), "500y500")
            title = d.get("name") or "MV"
            artist = d.get("artistName") or ""
            eps = []
            for q in sorted(brs.keys(), key=lambda x: int(x) if str(x).isdigit() else 0, reverse=True):
                u = str(brs[q]).replace("http://", "https://", 1)
                eps.append({"name": f"{title}（{q}P）", "playId": f"mvurl@{u}"})
            legacy = "#".join(f"{e['name'].replace('$', ' ').replace('#', ' ')}${e['playId']}" for e in eps)
            return {"list": [{
                "vod_id": video_id, "vod_name": title, "vod_pic": pic, "vod_actor": artist,
                "vod_content": d.get("briefDesc") or d.get("desc") or title,
                "vod_play_sources": [{"name": "高清MV", "episodes": eps}] if eps else [],
                "vod_play_from": "高清MV" if eps else "", "vod_play_url": legacy,
            }]}

        kind, rid = (real.split("@", 1) + [""])[:2] if "@" in real else ("playlist", real)
        if kind in ("playlist", "top"):
            j = await get_json(f"{NETEASE}/api/v6/playlist/detail?id={urllib.parse.quote(rid)}", {})
            pl = j.get("playlist") or j.get("result") or {}
            tracks = pl.get("tracks") or []
            pic = pic_url(pl.get("coverImgUrl") or pl.get("picUrl"), "500y500")
            return {"list": [_build_song_vod(video_id, tracks, pl.get("name") or "歌单", pic, remark=f"共{len(tracks)}首", content=pl.get("description") or "")]}
        if kind == "artist":
            j = await get_json(f"{NETEASE}/api/artist/{urllib.parse.quote(rid)}", {})
            ar = j.get("artist") or {}
            songs = j.get("hotSongs") or []
            pic = pic_url(ar.get("img1v1Url") or ar.get("picUrl"), "500y500")
            return {"list": [_build_song_vod(video_id, songs, ar.get("name") or "歌手", pic, (ar.get("name") or ""), remark=f"共{len(songs)}首", content=ar.get("briefDesc") or "")]}
        if kind == "album":
            j = await get_json(f"{NETEASE}/api/v1/album/{urllib.parse.quote(rid)}", {})
            alb = j.get("album") or {}
            songs = j.get("songs") or []
            pic = pic_url(alb.get("picUrl"), "500y500")
            art = (alb.get("artist") or {}).get("name") or ""
            return {"list": [_build_song_vod(video_id, songs, alb.get("name") or "专辑", pic, art, remark=f"共{len(songs)}首")]}
        return {"list": []}
    except Exception as e:
        await log("error", f"[AAZ][detail] {video_id} {e}")
        return {"list": []}


async def play(params, context):
    params = params or {}
    play_id = str(params.get("playId") or params.get("id") or "").strip()
    try:
        meta = b64d(play_id)
        direct = meta.get("url") or meta.get("mvurl") or (play_id if play_id.startswith("http") and "meting" not in play_id else "")
        lrc = ""
        pic = meta.get("pic") or ""
        if direct:
            url = str(direct).replace("http://", "https://", 1)
            urls = [{"name": "高清MV" if ".mp4" in url else "播放", "url": url}]
        else:
            sid = str(meta.get("id") or (play_id if play_id.isdigit() else ""))
            if not sid:
                m = re.search(r"[?&]id=(\d+)", play_id)
                sid = m.group(1) if m else ""
            if not sid:
                raise RuntimeError(f"无法解析歌曲 ID: {play_id}")
            lrc, urls = await asyncio.gather(get_lyric(sid), resolve_song_urls(sid))
        if not urls:
            raise RuntimeError("未获取到可用播放地址")
        out = {
            "parse": 0,
            "url": urls[0]["url"],
            "urls": urls,
            "header": dict(AUDIO_HEADER),
        }
        if lrc:
            out["lrc"] = lrc
        if pic:
            out["pic"] = pic
            out["cover"] = pic
        return out
    except Exception as e:
        await log("error", f"[AAZ][play] {play_id} {e}")
        return {"parse": 0, "url": "", "urls": [], "header": dict(AUDIO_HEADER)}


run(
    {
        "home": home,
        "category": category,
        "search": search,
        "detail": detail,
        "play": play,
    }
)
