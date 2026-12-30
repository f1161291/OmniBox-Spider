# -*- coding: utf-8 -*-
# @name 海角社区
# @version 1.5.3
# @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/海角论坛.py
# 域名策略：主域 + 内置域名池轮换；已移除发布页动态发现，固定访问主站（翻墙直连）；成功置顶、连续失败软隔离。
# 【1.5.3】修复封面不显示：新封面路径 /rk66/upload-images/.../*.bnc 未命中旧 /upload_ 判定导致把密文裸链交给前端；新增 .bnc AES-128-ECB 解密（key 默认 525202f9149e061d，HJSQN_BNC_KEY 可改）与 libcrypto 多库名加载 + 纯 Python AES 兜底；封面统一走可达镜像 xi.imkrq.com/xi.dzuxta.cn（避开 ECONNRESET 的 imgpublic 与 0 字节 expose）并支持路径级缓存；详情封面补 og:image 回退。
# 可选环境变量：HJSQN_BNC_KEY（.bnc ECB 密钥）、HJSQN_COVER_HOSTS（封面镜像，逗号分隔）、HJSQN_COVER_CONCURRENCY（封面并发，默认 8）

import asyncio
import base64
import ctypes
import hashlib
import ctypes.util
import html
import json
import math
import os
import re
import time
import threading
import tempfile
import urllib.request
from urllib.parse import quote, urljoin, urlsplit

from spider_runner import OmniBox, run

HOST = os.environ.get("HJSQN_HOST", "https://hjsqn.com").rstrip("/")

BACKUP_HOSTS = [
    "https://beside.bu5du.cc",
    "https://basic.bu5du.cc",
    "https://by.bu5du.cc",
    "https://066.bdpuodp.com",
    # hjsqn.com 为发布页兼视频站（实测 200/211KB，同构），主域不可用时的硬兜底
    "https://hjsqn.com",
]

# ---------------------------------------------------------------------------
# 域名池持久化（成功置顶 / 失败软隔离）：
#   active / hosts / dead 落 SDK 缓存，跨进程复用，避免死域名拖慢每轮请求。
# ---------------------------------------------------------------------------
_HOSTS_CACHE_KEY = "haijiao:py:hosts:v1"
# 单次请求硬超时（秒）：宿主 OmniBox.request 在网络卡住时会挂很久且无视自身超时，
# 这里用 asyncio.wait_for 兜底，保证能轮到域名切换。
_REQUEST_HARD_TIMEOUT = max(3.0, float(os.environ.get("HJSQN_REQUEST_TIMEOUT") or 12))


# 成功域置顶 / 失败软隔离（不使用发布页，域名只来自主域 + BACKUP_HOSTS + HJSQN_HOSTS）
_ACTIVE_HOST = ""
# 已判定失效的域名（连续失败 2 次），下次启动不再优先尝试
_DEAD_HOSTS = set()
_HOST_FAIL_COUNT = {}


HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/138.0.0.0 Safari/537.36"
    ),
    "Accept": (
        "text/html,application/xhtml+xml,application/xml;q=0.9,"
        "image/avif,image/webp,*/*;q=0.8"
    ),
    "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
    "Accept-Encoding": "identity",
    "Cache-Control": "no-cache",
    "Pragma": "no-cache",
    "Connection": "keep-alive",
    "Upgrade-Insecure-Requests": "1",
    "Sec-Fetch-Dest": "document",
    "Sec-Fetch-Mode": "navigate",
    "Sec-Fetch-Site": "none",
    "Sec-Fetch-User": "?1",
}

CLASSES = [
    {"type_name": "全部更新", "type_id": "/"},
    {"type_name": "海角原创", "type_id": "/category/hjyc/"},
    {"type_name": "海角乱伦", "type_id": "/category/hjll/"},
    {"type_name": "海角吃瓜", "type_id": "/category/hjcg/"},
    {"type_name": "海角探花", "type_id": "/category/hjth/"},
    {"type_name": "海角网黄", "type_id": "/category/hjwh/"},
]


def _to_int(value, default=0):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _strip_tags(value):
    return re.sub(r"<[^>]+>", " ", value or "")


def _clean(value):
    return re.sub(r"\s+", " ", html.unescape(_strip_tags(str(value or "")))).strip()


def _attr(tag, name):
    match = re.search(
        r'\b%s\s*=\s*(["\'])(.*?)\1' % re.escape(name), tag or "", re.I | re.S
    )
    return match.group(2) if match else ""


def _post_id(value):
    match = re.search(r"/archives/(\d+)", str(value or ""))
    return match.group(1) if match else ""


def _json(value):
    try:
        return json.loads(html.unescape(str(value or "")))
    except Exception:
        return {}


def _clean_url(value, page_url):
    url = html.unescape(str(value or "")).replace("\\/", "/").strip()
    return urljoin(page_url, url) if url else ""


def _category_url(path, page):
    path = "/" + str(path or "/").strip("/") + "/"
    if page <= 1:
        return HOST + path
    return HOST + path + "page/%d/" % page


def _page_count(html_text, current):
    values = [current]
    for match in re.finditer(r'/page/(\d+)/?', html_text or ""):
        values.append(_to_int(match.group(1), current))
    return max(values)


COVER_HOLDER_PATH = "/themes/haijiao_sns/static/__base/images/holder.png"
MEDIA_KEY = b"f5d965df75336270"
MEDIA_IV = b"97b60394abc2fbe1"
MEDIA_ECB_KEY = b"525202f9149e061d"
_DEFAULT_COVER_MIRRORS = ["https://xi.dzuxta.cn", "https://xi.imkrq.com"]
_DEAD_COVER_HOSTS = {"imgpublic.ycomesc.live", "expose.eisees.com"}
_COVER_CACHE = {}
_COVER_FAIL = {}
_COVER_SEM = None
_COVER_DISK_DIR = os.environ.get("HJSQN_COVER_CACHE") or os.path.join(tempfile.gettempdir(), "hjsq_cover_cache")
_COVER_EVP = None
_COVER_EVP_FAILED = False

# 纯 Python AES-128 逆 S 盒与 GF 乘法（无 libcrypto 环境下的兜底）
_AES_INV_SBOX = None


def _gf_mul(a, b):
    p = 0
    for _ in range(8):
        if b & 1:
            p ^= a
        hi = a & 0x80
        a = (a << 1) & 0xFF
        if hi:
            a ^= 0x1B
        b >>= 1
    return p


def _aes_tables():
    global _AES_INV_SBOX
    if _AES_INV_SBOX is not None:
        return _AES_INV_SBOX
    sbox = [0] * 256
    def ginv(x):
        if x == 0:
            return 0
        r = 1
        for _ in range(254):
            r = _gf_mul(r, x)
        return r
    inv = [ginv(x) for x in range(256)]
    for x in range(256):
        b = inv[x]
        s = b ^ ((b << 1) | (b >> 7)) ^ ((b << 2) | (b >> 6)) ^ ((b << 3) | (b >> 5)) ^ ((b << 4) | (b >> 4))
        sbox[x] = (s ^ 0x63) & 0xFF
    isbox = [0] * 256
    for i, v in enumerate(sbox):
        isbox[v] = i
    _AES_INV_SBOX = isbox
    return isbox


def _py_aes_expand_key(key):
    isbox = _aes_tables()
    # 前向 sbox = inv_sbox 的反表
    sbox = [0] * 256
    for i, v in enumerate(isbox):
        sbox[v] = i
    w = [list(key[i:i + 4]) for i in range(0, 16, 4)]
    rcon = 1
    for i in range(4, 44):
        t = list(w[i - 1])
        if i % 4 == 0:
            t = t[1:] + t[:1]
            t = [sbox[b] for b in t]
            t[0] ^= rcon
            rcon = _gf_mul(rcon, 2)
        w.append([w[i - 4][j] ^ t[j] for j in range(4)])
    return [sum(w[4 * r:4 * r + 4], []) for r in range(11)]


_MUL_TABLES = None


def _mul_tables():
    global _MUL_TABLES
    if _MUL_TABLES is None:
        _MUL_TABLES = tuple([[ _gf_mul(b, m) for b in range(256)] for m in (14, 11, 13, 9)])
    return _MUL_TABLES


def _py_aes_block(block, rk):
    isbox = _aes_tables()
    t14, t11, t13, t9 = _mul_tables()

    def add_rk(s, k):
        return [s[i] ^ k[i] for i in range(16)]

    s = add_rk(list(block), rk[10])
    for rnd in range(9, 0, -1):
        s = [isbox[b] for b in s]
        s = [s[(i * 13) % 16] for i in range(16)]
        s = add_rk(s, rk[rnd])
        out = []
        for c in range(4):
            a0, a1, a2, a3 = s[c * 4:c * 4 + 4]
            out += [
                t14[a0] ^ t11[a1] ^ t13[a2] ^ t9[a3],
                t9[a0] ^ t14[a1] ^ t11[a2] ^ t13[a3],
                t13[a0] ^ t9[a1] ^ t14[a2] ^ t11[a3],
                t11[a0] ^ t13[a1] ^ t9[a2] ^ t14[a3],
            ]
        s = out
    s = [isbox[b] for b in s]
    s = [s[(i * 13) % 16] for i in range(16)]
    return bytes(add_rk(s, rk[0]))


def _py_aes_decrypt(data, key, mode, iv=None):
    if len(data) == 0 or len(data) % 16 != 0:
        return b""
    rk = _py_aes_expand_key(key)
    out = bytearray()
    prev = iv if mode == "cbc" else None
    for i in range(0, len(data), 16):
        chunk = data[i:i + 16]
        dec = _py_aes_block(chunk, rk)
        if mode == "cbc":
            dec = bytes(a ^ b for a, b in zip(dec, prev))
            prev = chunk
        out.extend(dec)
    return _strip_pkcs7(bytes(out))


def _strip_pkcs7(raw):
    if raw and 1 <= raw[-1] <= 16 and raw[-raw[-1]:] == bytes([raw[-1]]) * raw[-1]:
        return raw[:-raw[-1]]
    return b""


def _bnc_key():
    k = str(os.environ.get("HJSQN_BNC_KEY") or "").strip()
    return k.encode("utf-8") if len(k) == 16 else MEDIA_ECB_KEY


def _cover_mirrors():
    env = str(os.environ.get("HJSQN_COVER_HOSTS") or "").strip()
    extra = [h.strip().rstrip("/") for h in env.split(",") if h.strip()] if env else []
    out = []
    for h in extra + _DEFAULT_COVER_MIRRORS:
        if h and h not in out:
            out.append(h)
    return out


def _cover_mode():
    mode = str(os.environ.get("HJSQN_COVER_MODE") or "data").strip().lower()
    if os.environ.get("HJSQN_RAW_COVER") == "1":
        mode = "raw"
    return mode if mode in ("data", "placeholder", "raw", "off") else "data"


def _is_encrypted_image(url):
    parsed = urlsplit(str(url or ""))
    path = parsed.path or ""
    low = path.lower()
    if low.endswith((".jpg", ".jpeg", ".png", ".gif", ".webp")) and "/upload-images/" not in low:
        return False
    if (low.endswith(".bnc") or "/upload-images/" in low or "/upload_" in low
            or low.startswith("/hc") or low.startswith("/rk") or low.startswith("/yp")):
        return True
    host = (parsed.hostname or "").lower()
    return host in ("xi.imkrq.com", "xi.dzuxta.cn", "expose.eisees.com", "imgpublic.ycomesc.live")


def _cover_candidates(url):
    parsed = urlsplit(str(url or ""))
    path_q = (parsed.path or "") + (("?" + parsed.query) if parsed.query else "")
    origin = "%s://%s" % (parsed.scheme or "https", parsed.netloc) if parsed.netloc else ""
    mirrors = _cover_mirrors()
    # 两个健康镜像覆盖全部封面路径且速度稳定，优先走镜像，原始域名作为最后兜底
    out = []
    for m in mirrors + [origin]:
        if not m:
            continue
        cand = m + path_q
        if cand not in out:
            out.append(cand)
    return out


def _normalize_image_url(url):
    if not _is_encrypted_image(url):
        return url
    cands = _cover_candidates(url)
    return cands[0] if cands else url


def _cover_url(url, base_url):
    mode = _cover_mode()
    if mode == "off":
        return ""
    if mode == "raw":
        return url
    if mode == "placeholder" and _is_encrypted_image(url):
        return _clean_url(COVER_HOLDER_PATH, base_url)
    return url


def _evp():
    global _COVER_EVP, _COVER_EVP_FAILED
    if _COVER_EVP is not None or _COVER_EVP_FAILED:
        return _COVER_EVP
    candidates = []
    found = ctypes.util.find_library("crypto")
    if found:
        candidates.append(found)
    candidates += [
        "libcrypto.so.3", "libcrypto.so.1.1", "libcrypto.so",
        "libcrypto.3.dylib", "libcrypto.dylib",
        "libcrypto-3-x64.dll", "libcrypto-1_1-x64.dll", "libeay32.dll",
    ]
    for name in candidates:
        try:
            lib = ctypes.CDLL(name)
            lib.EVP_CIPHER_CTX_new.restype = ctypes.c_void_p
            lib.EVP_aes_128_cbc.restype = ctypes.c_void_p
            lib.EVP_aes_128_ecb.restype = ctypes.c_void_p
            lib.EVP_DecryptInit_ex.argtypes = [
                ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p,
                ctypes.c_char_p, ctypes.c_char_p,
            ]
            lib.EVP_DecryptUpdate.argtypes = [
                ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int),
                ctypes.c_char_p, ctypes.c_int,
            ]
            lib.EVP_DecryptFinal_ex.argtypes = [
                ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(ctypes.c_int),
            ]
            lib.EVP_CIPHER_CTX_set_padding.argtypes = [ctypes.c_void_p, ctypes.c_int]
            lib.EVP_CIPHER_CTX_free.argtypes = [ctypes.c_void_p]
            _COVER_EVP = lib
            return lib
        except Exception:
            continue
    _COVER_EVP_FAILED = True
    return None


def _evp_once(lib, data, cipher, key, iv):
    ctx = lib.EVP_CIPHER_CTX_new()
    if not ctx:
        return b""
    try:
        if lib.EVP_DecryptInit_ex(ctx, cipher, None, key, iv) != 1:
            return b""
        out = ctypes.create_string_buffer(len(data) + 32)
        out_len = ctypes.c_int(0)
        final_len = ctypes.c_int(0)
        if lib.EVP_DecryptUpdate(ctx, out, ctypes.byref(out_len), data, len(data)) != 1:
            return b""
        if lib.EVP_DecryptFinal_ex(ctx, ctypes.byref(out, out_len.value), ctypes.byref(final_len)) != 1:
            return b""
        return out.raw[: out_len.value + final_len.value]
    finally:
        lib.EVP_CIPHER_CTX_free(ctx)


def _aes_decrypt(data):
    if not data or len(data) % 16 != 0:
        return None
    lib = _evp()
    if lib is not None:
        for cipher, key, iv in (
            (lib.EVP_aes_128_ecb(), _bnc_key(), None),
            (lib.EVP_aes_128_cbc(), MEDIA_KEY, MEDIA_IV),
            (lib.EVP_aes_128_ecb(), MEDIA_KEY, None),
        ):
            try:
                out = _evp_once(lib, data, cipher, key, iv)
            except Exception:
                out = b""
            if out and _image_mime(out):
                return out
    # 纯 Python 兜底（优先 ECB .bnc）
    for mode, key, iv in (
        ("ecb", _bnc_key(), None),
        ("cbc", MEDIA_KEY, MEDIA_IV),
    ):
        try:
            out = _py_aes_decrypt(data, key, mode, iv)
        except Exception:
            out = b""
        if out and _image_mime(out):
            return out
    return None


def _image_mime(data):
    if not data:
        return ""
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return ""


def _fetch_image(url):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": HEADERS["User-Agent"],
            "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
            "Accept-Language": HEADERS["Accept-Language"],
            "Accept-Encoding": "identity",
            "Referer": urlsplit(url).scheme + "://" + urlsplit(url).netloc + "/",
        },
    )
    with urllib.request.urlopen(req, timeout=12) as response:
        if getattr(response, "status", 200) and int(response.status or 200) >= 400:
            raise RuntimeError("HTTP %s" % response.status)
        return response.read()


def _cover_key(url):
    # 按路径作为缓存 key，同一图片在不同镜像域名间共享缓存
    return urlsplit(str(url or "")).path or str(url or "")


def _cover_disk_path(key):
    name = hashlib.md5(key.encode("utf-8")).hexdigest() + ".txt"
    return os.path.join(_COVER_DISK_DIR, name)


def _decode_cover(url):
    key = _cover_key(url)
    cached_mem = _COVER_CACHE.get(key) or _COVER_CACHE.get(url)
    if cached_mem:
        return cached_mem
    fail_at = _COVER_FAIL.get(key) or 0
    if fail_at and time.time() - fail_at < 120:
        return None
    disk_path = _cover_disk_path(key)
    try:
        with open(disk_path, "r", encoding="utf-8") as cache_file:
            cached = cache_file.read().strip()
        if cached.startswith("data:image/") and len(cached) > 200:
            _COVER_CACHE[key] = cached
            return cached
    except Exception:
        pass
    for candidate in _cover_candidates(url):
        try:
            raw = _fetch_image(candidate)
            if not raw:
                continue
            mime = _image_mime(raw)
            payload = raw
            if not mime:
                payload = _aes_decrypt(raw)
                mime = _image_mime(payload or b"")
            if not mime or not payload:
                continue
            result = "data:%s;base64,%s" % (
                mime, base64.b64encode(payload).decode("ascii")
            )
            _COVER_CACHE[key] = result
            _COVER_CACHE[url] = result
            try:
                os.makedirs(_COVER_DISK_DIR, exist_ok=True)
                tmp_path = disk_path + ".%d.tmp" % threading.get_ident()
                with open(tmp_path, "w", encoding="utf-8") as cache_file:
                    cache_file.write(result)
                os.replace(tmp_path, disk_path)
            except Exception:
                pass
            return result
        except Exception:
            continue
    _COVER_FAIL[key] = time.time()
    return None


async def _cover_for(url, base_url):
    url = str(url or "").strip()
    if not url:
        return ""
    mode = _cover_mode()
    if mode != "data":
        return _cover_url(url, base_url)
    global _COVER_SEM
    if _COVER_SEM is None:
        _COVER_SEM = asyncio.Semaphore(max(1, _to_int(os.environ.get("HJSQN_COVER_CONCURRENCY"), 8)))
    async with _COVER_SEM:
        loop = asyncio.get_running_loop()
        result = await loop.run_in_executor(None, _decode_cover, url)
    return result or _clean_url(COVER_HOLDER_PATH, base_url)


async def _fill_covers(videos, base_url):
    if not videos:
        return
    if _cover_mode() != "data":
        for item in videos:
            item["vod_pic"] = _cover_url(item.get("vod_pic"), base_url)
        return
    covers = await asyncio.gather(
        *[_cover_for(item.get("vod_pic"), base_url) for item in videos]
    )
    for item, cover in zip(videos, covers):
        item["vod_pic"] = cover


def _parse_cards(html_text, base_url=None):
    base_url = base_url or (HOST + "/")
    videos = []
    seen = set()
    blocks = re.split(
        r'(?=<div[^>]*\bclass="xqbj-list-rows(?:\s[^"]*)?")',
        html_text or "",
    )
    for block in blocks:
        anchor = re.search(
            r'<a\b[^>]*\bhref="([^"]*?/archives/\d+/?)"[^>]*>',
            block,
            re.I | re.S,
        )
        if not anchor:
            continue
        href = anchor.group(1)
        post_id = _post_id(href)
        if not post_id or post_id in seen:
            continue

        title = _clean(_attr(anchor.group(0), "title"))
        if not title:
            title_match = re.search(
                r'class="[^"]*xqbj-list-rows-image-title[^"]*"[^>]*>(.*?)</div>',
                block,
                re.I | re.S,
            )
            title = _clean(title_match.group(1)) if title_match else ""
        if not title:
            continue
        seen.add(post_id)

        image = re.search(
            r'<img\b[^>]*?(?<![\w:-])z-image-loader-url\s*=\s*(["\'])(.*?)\1',
            block,
            re.I | re.S,
        )
        pic = _clean_url(image.group(2), base_url) if image else ""

        category_match = re.search(
            r'<a\b[^>]*\bhref="(/category/[^"]*)"[^>]*>(.*?)</a>',
            block,
            re.I | re.S,
        )
        category = _clean(category_match.group(2)) if category_match else ""

        count_match = re.search(
            r'<div\b[^>]*class="[^"]*list-text-play[^"]*"[^>]*>(.*?)</div>',
            block,
            re.I | re.S,
        )
        count = _clean(count_match.group(1)) if count_match else ""

        date_match = re.search(
            r'<div\b[^>]*class="[^"]*is-desktop[^"]*"[^>]*>(.*?)</div>',
            block,
            re.I | re.S,
        )
        date = _clean(date_match.group(1)) if date_match else ""

        remark = category
        if count and count.isdigit():
            remark = ("%s · " % category if category else "") + count + "项"
        elif date:
            remark = ("%s · " % category if category else "") + date

        videos.append(
            {
                "vod_id": _clean_url(href, base_url),
                "vod_name": title,
                "vod_pic": pic,
                "vod_remarks": remark,
                "style": {"type": "rect", "ratio": 1.33},
            }
        )
    return videos


def _content_image_urls(html_text, page_url):
    start = (html_text or "").find("text text-content")
    scope = html_text[start:] if start >= 0 else (html_text or "")
    result = []
    for match in re.finditer(
        r'<img\b[^>]*?(?<![\w:-])z-image-loader-url\s*=\s*(["\'])(.*?)\1',
        scope,
        re.I | re.S,
    ):
        raw = match.group(2).strip().strip("`")
        absolute = _clean_url(raw, page_url)
        if not absolute or absolute in result:
            continue
        low = absolute.lower()
        if not low.startswith(("http://", "https://")):
            continue
        if any(
            item in low
            for item in ("default-avatar", "/logo", "/icon", "loading", "qrcode")
        ):
            continue
        result.append(absolute)
    return result


_HOSTS_CACHE_RESTORED = False


async def restore_hosts_cache():
    """从 SDK 缓存恢复 active / dead（成功置顶、失败软隔离），不拉取任何发布页。"""
    global _HOSTS_CACHE_RESTORED
    if _HOSTS_CACHE_RESTORED:
        return
    _HOSTS_CACHE_RESTORED = True
    try:
        saved = await OmniBox.getCache(_HOSTS_CACHE_KEY)
        if isinstance(saved, str):
            try:
                saved = json.loads(saved)
            except Exception:
                saved = None
        if isinstance(saved, dict):
            for d in (saved.get("dead") or []):
                if isinstance(d, str):
                    _DEAD_HOSTS.add(d.rstrip("/"))
            act = str(saved.get("active") or "").strip().rstrip("/")
            if act and act not in _DEAD_HOSTS:
                globals()["_ACTIVE_HOST"] = act
    except Exception:
        pass


def _site_hosts():
    """候选域名：成功域置顶、判死剔除。来源 = 主域 + HJSQN_HOSTS + BACKUP_HOSTS（固定池，无发布页发现）。"""
    raw = [HOST]
    for item in str(os.environ.get("HJSQN_HOSTS") or "").split(","):
        item = item.strip().rstrip("/")
        if item and item not in raw:
            raw.append(item)
    for item in BACKUP_HOSTS:
        if item not in raw:
            raw.append(item)

    # 剔除判死的域（但如果全死光了，就保留全部，避免彻底不可用）
    alive = [h for h in raw if h not in _DEAD_HOSTS]
    if not alive:
        alive = raw
        _DEAD_HOSTS.clear()

    if _ACTIVE_HOST and _ACTIVE_HOST in alive:
        alive.remove(_ACTIVE_HOST)
        alive.insert(0, _ACTIVE_HOST)
    return alive


def _mark_host_ok(host):
    """域名可用：清零失败、设为当前域、并触发持久化。"""
    global _ACTIVE_HOST
    if not host:
        return
    _HOST_FAIL_COUNT[host] = 0
    _DEAD_HOSTS.discard(host)
    _ACTIVE_HOST = host
    _schedule_persist_hosts()


def _mark_host_dead(host, reason=""):
    """域名失败：连续 2 次判死并移出候选池。"""
    if not host:
        return
    n = _HOST_FAIL_COUNT.get(host, 0) + 1
    _HOST_FAIL_COUNT[host] = n
    if n >= 2 and host not in _DEAD_HOSTS:
        _DEAD_HOSTS.add(host)
        _PERSIST_DEAD[host] = str(reason or "")[:120]
        _schedule_persist_hosts()


_PERSIST_DEAD = {}
_PERSIST_TIMER = None


def _schedule_persist_hosts():
    """把 active / hosts / dead 落 SDK 缓存（去抖 0.5s）。"""
    global _PERSIST_TIMER
    if _PERSIST_TIMER is not None:
        return

    async def _flush():
        global _PERSIST_TIMER
        _PERSIST_TIMER = None
        try:
            await OmniBox.setCache(
                _HOSTS_CACHE_KEY,
                {
                    "at": time.time(),
                    "active": _ACTIVE_HOST or HOST,
                    "hosts": _site_hosts(),
                    "dead": sorted(_DEAD_HOSTS),
                },
                30 * 24 * 3600,
            )
        except Exception:
            pass

    try:
        loop = asyncio.get_event_loop()
        _PERSIST_TIMER = loop.call_later(0.5, lambda: asyncio.ensure_future(_flush()))
    except Exception:
        _PERSIST_TIMER = None


def _candidate_urls(url):
    hosts = _site_hosts()
    base = ""
    for host in hosts:
        if url == host or url.startswith(host + "/"):
            base = host
            break
    if not base and url.startswith("https://www.hjsqn.com"):
        base = "https://www.hjsqn.com"

    urls = []
    for host in hosts:
        candidate = host + url[len(base):] if base else url
        if candidate not in urls:
            urls.append(candidate)
    return urls


async def _request_ex(url, attempts=2):
    """遍历主域 + 内置域名池请求；固定池，全部不可达时直接轮换报错。"""
    await restore_hosts_cache()
    last_error = None

    async def _try_all():
        nonlocal last_error
        for index, candidate in enumerate(_candidate_urls(url)):
            max_attempts = attempts if index == 0 else 1
            for attempt in range(1, max_attempts + 1):
                try:
                    await OmniBox.log(
                        "info",
                        "[hjsq][request] %s (try %d)" % (candidate, attempt),
                    )
                    res = await asyncio.wait_for(
                        OmniBox.request(candidate, {"method": "GET", "headers": HEADERS}),
                        timeout=_REQUEST_HARD_TIMEOUT,
                    )
                    if not isinstance(res, dict):
                        raise RuntimeError("返回结构异常")
                    if res.get("statusCode") != 200:
                        raise RuntimeError(
                            "HTTP %s: %s" % (res.get("statusCode"), candidate)
                        )
                    body = res.get("body", "")
                    if body:
                        parsed = urlsplit(candidate)
                        _mark_host_ok("%s://%s" % (parsed.scheme, parsed.netloc))
                        return body, candidate
                    raise RuntimeError("空响应")
                except Exception as exc:
                    last_error = exc
                    parsed_fail = urlsplit(candidate)
                    _mark_host_dead(
                        "%s://%s" % (parsed_fail.scheme, parsed_fail.netloc), exc
                    )
                    is_timeout = isinstance(exc, asyncio.TimeoutError)
                    await OmniBox.log(
                        "warn",
                        "[hjsq][request] %s(%s, 第%d次): %s"
                        % ("超时" if is_timeout else "失败", candidate, attempt,
                           "超过 %.0fs 未返回" % _REQUEST_HARD_TIMEOUT if is_timeout else exc),
                    )
                    if attempt < max_attempts:
                        await asyncio.sleep(float(attempt))
        return None

    hit = await _try_all()
    if hit:
        return hit

    # 所有域名 ECONNRESET/超时 = 宿主网络出口被 RST，不是脚本解析问题。
    err = str(last_error or "")
    if re.search(r"ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|timed out|超时|reset by peer", err, re.I):
        await OmniBox.log(
            "error",
            "[hjsq][request] 域名池全部网络不可达(%s)。脚本解析正常：本机 curl 测试 hjsqn.com/066.bdpuodp.com 均 200；这是宿主网络出口被 RST。处理：换网络(WIFI/4G/5G)或给 Omnibox 宿主配代理/科学上网后重试。" % err,
        )
    raise RuntimeError("请求失败: %s" % last_error)


async def home(params, context):
    try:
        html_text, final_url = await _request_ex(HOST + "/")
        videos = _parse_cards(html_text, final_url)
        await _fill_covers(videos, final_url)
        await OmniBox.log("info", "[hjsq][home] count=%d" % len(videos))
        return {"class": CLASSES, "list": videos}
    except Exception as exc:
        await OmniBox.log("error", "[hjsq][home] %s" % exc)
        return {"class": CLASSES, "list": []}


async def category(params, context):
    params = params or {}
    page = max(1, _to_int(params.get("page"), 1))
    category_id = str(
        params.get("categoryId") or params.get("category_id") or "/"
    ).strip()
    try:
        url = _category_url(category_id, page)
        await OmniBox.log(
            "info",
            "[hjsq][category] categoryId=%s, page=%d, url=%s"
            % (category_id, page, url),
        )
        html_text, final_url = await _request_ex(url)
        videos = _parse_cards(html_text, final_url)
        await _fill_covers(videos, final_url)
        page_count = _page_count(html_text, page)
        await OmniBox.log(
            "info",
            "[hjsq][category] count=%d, pagecount=%d"
            % (len(videos), page_count),
        )
        return {
            "list": videos,
            "page": page,
            "pagecount": page_count,
            "limit": len(videos) or 20,
            "total": page_count * (len(videos) or 20),
        }
    except Exception as exc:
        await OmniBox.log("error", "[hjsq][category] %s" % exc)
        return {
            "list": [],
            "page": page,
            "pagecount": page,
            "limit": 20,
            "total": 0,
        }


async def detail(params, context):
    params = params or {}
    raw_id = str(params.get("videoId") or params.get("video_id") or "").strip()
    if not raw_id:
        return {"list": []}
    try:
        page_url = urljoin(HOST + "/", raw_id)
        await OmniBox.log("info", "[hjsq][detail] page_url=%s" % page_url)
        html_text, page_url = await _request_ex(page_url)
        await OmniBox.log("info", "[hjsq][detail] final_url=%s" % page_url)

        title_match = re.search(
            r'<h1\b[^>]*\bclass="[^"]*novel-title[^"]*"[^>]*>(.*?)</h1>',
            html_text,
            re.I | re.S,
        )
        if not title_match:
            title_match = re.search(
                r"<h1\b[^>]*>(.*?)</h1>", html_text, re.I | re.S
            )
        title = _clean(title_match.group(1)) if title_match else "海角帖子"

        configs = []
        for match in re.finditer(
            r'<div\b[^>]*\bdata-config\s*=\s*(["\'])(.*?)\1',
            html_text,
            re.I | re.S,
        ):
            if "dplayer" not in match.group(0).lower():
                continue
            config = _json(match.group(2))
            video = config.get("video") if isinstance(config, dict) else {}
            if isinstance(video, dict):
                configs.append(video)

        plays = []
        used_urls = set()
        total = len(configs)
        for index, video in enumerate(configs, start=1):
            h264 = _clean_url(video.get("url", ""), page_url)
            h265 = _clean_url(
                video.get("h_265") or video.get("h265") or "", page_url
            )
            await OmniBox.log(
                "info",
                "[hjsq][detail] player%d h264=%s h265=%s"
                % (index, h264[:80], h265[:80]),
            )
            if h264 and h264 not in used_urls:
                used_urls.add(h264)
                name = "视频%d H264" % index if total > 1 else "H264原画"
                plays.append({"name": name, "playId": h264})
            if h265 and h265 not in used_urls:
                used_urls.add(h265)
                name = "视频%d H265" % index if total > 1 else "H265原画"
                plays.append({"name": name, "playId": h265})

        await OmniBox.log("info", "[hjsq][detail] video_plays=%d" % len(plays))
        if not plays:
            return {"list": []}

        desc_match = re.search(
            r'<div\b[^>]*\bclass="[^"]*detail-info-desc[^"]*"[^>]*>(.*?)</div>',
            html_text,
            re.I | re.S,
        )
        desc = desc_match.group(1) if desc_match else ""
        category_match = re.search(
            r'<a\b[^>]*\bhref="(/category/[^"]*)"[^>]*>(.*?)</a>',
            desc,
            re.I | re.S,
        )
        category = _clean(category_match.group(2)) if category_match else ""

        author = ""
        novel_index = html_text.find("novel-info")
        if novel_index >= 0:
            author_match = re.search(
                r"<h2\b[^>]*>(.*?)</h2>",
                html_text[novel_index:novel_index + 4000],
                re.I | re.S,
            )
            author = _clean(author_match.group(1)) if author_match else ""

        images = _content_image_urls(html_text, page_url)
        cover = await _cover_for(images[0], page_url) if images else ""
        holder_url = _clean_url(COVER_HOLDER_PATH, page_url)
        if not cover or cover == holder_url:
            og_match = re.search(
                r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']',
                html_text, re.I, re.S,
            )
            if not og_match:
                og_match = re.search(
                    r'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']',
                    html_text, re.I, re.S,
                )
            if og_match:
                alt_cover = await _cover_for(html.unescape(og_match.group(1)).strip(), page_url)
                if alt_cover and alt_cover != holder_url:
                    cover = alt_cover
        remark = _clean(desc)

        vod = {
            "vod_id": page_url,
            "vod_name": title,
            "vod_pic": cover,
            "vod_remarks": category or "视频",
            "vod_actor": author,
            "vod_content": remark or title,
            "vod_play_sources": [{"name": "海角视频", "episodes": plays}],
        }
        return {"list": [vod]}
    except Exception as exc:
        await OmniBox.log("error", "[hjsq][detail] %s" % exc)
        return {"list": []}


async def search(params, context):
    params = params or {}
    page = max(1, _to_int(params.get("page"), 1))
    keyword = str(params.get("keyword") or params.get("wd") or "").strip()
    if not keyword:
        return {"list": [], "page": page, "pagecount": page, "limit": 20, "total": 0}

    limit = 20
    try:
        url = (
            "%s/Searchs/searchpagination/?keyword=%s&type=posts&page=%d&limit=%d"
            % (HOST, quote(keyword, safe=""), page, limit)
        )
        await OmniBox.log(
            "info", "[hjsq][search] keyword=%s, page=%d" % (keyword, page)
        )
        body, final_url = await _request_ex(url)
        parsed_url = urlsplit(final_url)
        base_url = "%s://%s" % (parsed_url.scheme, parsed_url.netloc)

        payload = json.loads(body or "{}")
        raw_list = payload.get("list") if isinstance(payload, dict) else []
        if isinstance(raw_list, dict):
            raw_list = raw_list.get("posts") or []

        videos = []
        for item in raw_list if isinstance(raw_list, list) else []:
            if not isinstance(item, dict):
                continue
            post_id = str(item.get("cid") or "").strip()
            title = _clean(item.get("title"))
            if not post_id or not title:
                continue

            raw_pic = str(item.get("imageUrl") or "")
            thumbnails = item.get("thumbnails") or []
            if thumbnails and isinstance(thumbnails[0], dict):
                raw_pic = thumbnails[0].get("url") or raw_pic

            category = _clean(item.get("category_name"))
            views = _to_int(item.get("view", item.get("viewsNum")), 0)
            remark = category + ((" · %s浏览" % views) if views else "")
            videos.append(
                {
                    "vod_id": "%s/archives/%s/" % (base_url, post_id),
                    "vod_name": title,
                    "vod_pic": raw_pic,
                    "vod_remarks": remark,
                    "style": {"type": "rect", "ratio": 1.33},
                }
            )

        await _fill_covers(videos, base_url)
        total = max(0, _to_int(payload.get("total"), len(videos)))
        page_count = max(page, int(math.ceil(float(total) / limit))) if total else page
        await OmniBox.log(
            "info",
            "[hjsq][search] count=%d, total=%d" % (len(videos), total),
        )
        return {
            "list": videos,
            "page": page,
            "pagecount": page_count,
            "limit": limit,
            "total": total,
        }
    except Exception as exc:
        await OmniBox.log("error", "[hjsq][search] %s" % exc)
        return {
            "list": [],
            "page": page,
            "pagecount": page,
            "limit": limit,
            "total": 0,
        }


async def play(params, context):
    params = params or {}
    value = html.unescape(
        str(params.get("playId") or params.get("play_id") or "").strip()
    )
    flag = params.get("flag") or "海角视频"
    await OmniBox.log(
        "info", "[hjsq][play] flag=%s, playId=%s" % (flag, value[:120])
    )
    if not value.startswith(("http://", "https://")):
        await OmniBox.log("error", "[hjsq][play] playId 不是有效 URL: %s" % value)
        return {"urls": [], "flag": flag, "header": {}, "parse": 0}

    parsed = urlsplit(value)
    origin = "%s://%s" % (parsed.scheme, parsed.netloc)
    header = {
        "User-Agent": HEADERS["User-Agent"],
        "Accept": "*/*",
        "Accept-Language": "zh-CN,zh;q=0.9,en;q=0.8",
        "Accept-Encoding": "identity",
        "Referer": origin + "/",
        "Origin": origin,
        "Connection": "keep-alive",
    }
    await OmniBox.log("info", "[hjsq][play] origin=%s" % origin)
    result = {
        "parse": 0,
        "playUrl": "",
        "url": value,
        "urls": [{"name": flag, "url": value}],
        "flag": flag,
        "header": header,
    }
    if ".m3u8" in value.lower():
        result["type"] = "m3u8"
        result["format"] = "application/x-mpegURL"
        result["contentType"] = "application/x-mpegURL"
    return result


if __name__ == "__main__":
    run(
        {
            "home": home,
            "category": category,
            "detail": detail,
            "search": search,
            "play": play,
        }
    )
