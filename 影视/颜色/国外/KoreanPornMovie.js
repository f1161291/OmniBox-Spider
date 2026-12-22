// @name Korean Porn Movie
// @version 1.0.3
// @author omnibox-spider (基于 宝宝巴士 v1.0.1 重写)
// @description KoreanPornMovie(koreanpornmovie.com，WordPress+Cloudflare)采集源：首页/最新分页/tag分类/搜索/详情/播放五方法；列表解析 <article> 卡片，详情从 meta itemprop=contentUrl 提取 koreanporn.stream mp4 直链(206 Range)，parse=0 直出。三通道取网页(宿主SDK→原生fetch→云端reader) + 200软拦截内容特征校验；vod_id 用页面 slug，标题/封面解码 HTML 实体；detail/play 入参全兼容(videoId/video_id/vod_id/vodId/id/ids)。日志走 OmniBox.log + stderr 双写。
// @downloadURL https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/国外/KoreanPornMovie.js

/**
 * 实站事实（2026-12-18 实测，改代码前先读这段）
 * 1) 主域 koreanpornmovie.com，Cloudflare，DNS 仅 IPv6(2606:4700::) 但出口可达；HTTP 200 ~138KB。
 *    可用 KPM_HOST 覆盖（逗号分隔域名池）。server=cloudflare，未见 CF 挑战页。
 * 2) 列表卡片：<article data-video-id data-main-thumb data-post-id="ID" class="loop-video ...">
 *    内 <a href="https://koreanpornmovie.com/{slug}/" title="标题"> + <img class=video-main-thumb src alt>
 *    + <span class="duration"><i .../>01:14:50</span>。详情 URL 是 /{slug}/（slug 即 vod_id，无数字 id）。
 *    卡片标题优先 a[title]，其次 img[alt]；封面优先 img.video-main-thumb[src]，其次 data-main-thumb。
 * 3) 主列表容器 <div class="videos-list">；首页 75 卡片/页。搜索页顶部有演员结果区(<li wpst-search-actor>)，
 *    不是 <article>，按 article 解析不会混入。按 href/data-post-id 去重。
 * 4) 详情 /{slug}/：og:title 标题；封面 itemprop=thumbnailUrl(或 og:image)；时长 itemprop=duration(ISO8601
 *    如 P0DT1H39M35S)；**播放地址在 <meta itemprop="contentUrl" content="https://koreanporn.stream/...mp4">**，
 *    iframe srcdoc 内 <source src> 与之一致。mp4 直链实测 200/206 Range、无鉴权 → parse=0 直出。
 *    部分图文帖无 contentUrl → play 返回空 urls。
 * 5) 分类走 tag：/tag/{slug}/ + /tag/{slug}/page/{N}/（如 /tag/korean/page/12/）。tag 页 62 卡片/页。
 *    home.class 给最新 + 常用 tag(korean/milf/asian/amateur/18-movies/4k)。
 * 6) 搜索 /?s={urlencode(kw)}，分页 /page/{N}/?s={kw}（标题 "You searched for X | Page 2 of 11"）。
 *    解析主列表 article，pagecount 取 /page/N/ 最大值。
 * 7) 日志走 OmniBox.log + stderr 双写，绝不写 stdout；缺 SDK 时安全降级。
 *
 * 【环境变量】
 *  KPM_HOST      域名池，逗号分隔，默认 https://koreanpornmovie.com
 *  KPM_TIMEOUT   单请求超时毫秒，默认 15000
 */

let OmniBox;
try {
  OmniBox = require("omnibox_sdk");
} catch (_) {
  OmniBox = { log() {} };
}
let runner;
try {
  runner = require("spider_runner");
} catch (_) {
  runner = { run() {} };
}

const SCRIPT_VERSION = "1.0.2";
const PREFIX = "[kpm]";
function log(level, message) {
  const line = `${PREFIX} ${message}`;
  try {
    if (OmniBox && typeof OmniBox.log === "function") {
      const p = OmniBox.log(level, line);
      if (p && typeof p.catch === "function") p.catch(() => {});
      return;
    }
  } catch (_) {}
  try { process.stderr.write(`[${level}] ${line}\n`); } catch (_) {}
}

function normalizeHost(raw) {
  const s = String(raw || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
  try { const u = new URL(withProto); return `${u.protocol}//${u.host}`; }
  catch (_) { return ""; }
}
function parseHosts() {
  const env = process.env.KPM_HOST || "";
  const arr = String(env).split(",").map(normalizeHost).filter(Boolean);
  return arr.length ? arr : ["https://koreanpornmovie.com"];
}
const HOSTS = parseHosts();
const TIMEOUT = Math.max(3000, Number(process.env.KPM_TIMEOUT || 15000) || 15000);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const HEADERS = {
  "User-Agent": UA,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
};

const hostHealth = Object.create(null);
function hostState(host) {
  return hostHealth[host] || (hostHealth[host] = { fail: 0, blockUntil: 0 });
}
function isBlockedPage(status, body) {
  if (status === 403 || status === 444 || status === 429) return true;
  if (/Attention Required!|Cloudflare Ray ID|cf-browser-verification|Just a moment/i.test(String(body || "").slice(0, 4000))) return true;
  return false;
}
function looksLikeSite(body) {
  const s = String(body || "");
  if (/Attention Required|Just a moment|you have been blocked|cf-chl|challenge-platform|Verify you are human/i.test(s)) return false;
  return /videos-list|data-post-id|wpst-search|koreanpornmovie|itemprop=["']contentUrl/i.test(s);
}
function pickHosts() {
  const now = Date.now();
  const healthy = HOSTS.filter(h => {
    const s = hostState(h);
    return !(s.fail >= 2 && s.blockUntil > now);
  });
  const list = healthy.length ? healthy : HOSTS.slice();
  return list.slice().sort((a, b) => hostState(a).fail - hostState(b).fail);
}

function bodyOf(r) {
  if (r == null) return "";
  if (typeof r === "string") return r;
  if (Buffer.isBuffer(r)) return r.toString("utf8");
  for (const k of ["body", "data", "content", "text"]) {
    if (r[k] != null) return typeof r[k] === "string" ? r[k] : String(r[k]);
  }
  return "";
}
function statusOf(r) {
  if (!r) return 0;
  return Number(r.statusCode || r.status || r.code) || 0;
}

async function nativeGet(url) {
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), TIMEOUT);
    let r;
    try {
      r = await fetch(url, { method: "GET", headers: HEADERS, signal: ctl.signal, redirect: "follow" });
    } finally {
      clearTimeout(timer);
    }
    const text = await r.text();
    return { statusCode: r.status, body: text, headers: {} };
  } catch (e) {
    return { statusCode: 0, body: "", error: String(e && e.message || e) };
  }
}

async function readerGet(url) {
  const targets = [
    u => `https://r.jina.ai/${u}`,
    u => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
  ];
  for (const build of targets) {
    try {
      const r = await nativeGet(build(url));
      if (r.statusCode === 200 && r.body && r.body.length > 200) {
        let text = r.body;
        if (/^\s*```/.test(text)) text = text.replace(/^\s*```[^\n]*\n?/, "").replace(/```\s*$/, "");
        return { statusCode: 200, body: text, headers: {} };
      }
    } catch (_) {}
  }
  return { statusCode: 0, body: "", error: "reader all failed" };
}

/** 三通道串行取网页：宿主 SDK → 原生 fetch → 云端 reader */
async function requestRaw(url) {
  const trail = [];
  try {
    if (OmniBox && typeof OmniBox.request === "function") {
      const r = await OmniBox.request(url, { method: "GET", headers: HEADERS, timeout: TIMEOUT });
      const sc = statusOf(r), body = bodyOf(r);
      if (sc === 200 && body && !isBlockedPage(200, body)) return { statusCode: 200, body, headers: (r && r.headers) || {} };
      trail.push(`sdk:${sc}${isBlockedPage(sc, body) ? "(CF)" : ""}`);
    }
  } catch (e) {
    trail.push(`sdk-err:${String(e && e.message || e).slice(0, 40)}`);
  }
  const n = await nativeGet(url);
  if (n.statusCode === 200 && n.body && n.body.length > 200 && !isBlockedPage(200, n.body)) {
    return { statusCode: 200, body: n.body, headers: {} };
  }
  trail.push(`native:${n.statusCode}${n.error ? ":" + n.error.slice(0, 30) : ""}`);
  const g = await readerGet(url);
  if (g.statusCode === 200 && g.body && g.body.length > 200 && !isBlockedPage(200, g.body)) {
    return { statusCode: 200, body: g.body, headers: {}, viaReader: true };
  }
  trail.push("reader:fail");
  return { statusCode: 0, body: "", error: trail.join(" | ") };
}

async function fetchSite(pathname, tag, needSiteCheck) {
  const hosts = pickHosts();
  const trail = [];
  for (const host of hosts) {
    const url = /^https?:\/\//i.test(pathname) ? pathname : host + pathname;
    const r = await requestRaw(url);
    if (r.statusCode === 200 && r.body && r.body.length > 200 && !isBlockedPage(200, r.body)) {
      if (needSiteCheck !== false && !looksLikeSite(r.body)) {
        const st = hostState(host);
        st.fail += 1;
        st.blockUntil = Date.now() + 60000;
        const peek = String(r.body).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
        trail.push(`${host}=200但无内容特征(${peek})`);
        log("warn", `${tag || "fetch"} ${host} ${pathname} 200 len=${r.body.length} 但无本站内容特征，换域名；片段="${peek}"`);
        continue;
      }
      hostState(host).fail = 0;
      log("info", `${tag || "fetch"} ${host} ${pathname} 200 len=${r.body.length}${r.viaReader ? " viaReader" : ""}`);
      return { body: r.body, host, url };
    }
    const st = hostState(host);
    st.fail += 1;
    if (isBlockedPage(r.statusCode, r.body)) st.blockUntil = Date.now() + 60000;
    const why = r.error ? `ERR:${r.error}` : `HTTP:${r.statusCode}${isBlockedPage(r.statusCode, r.body) ? "(CF拦截)" : ""}`;
    trail.push(`${host}=${why}`);
    log("warn", `${tag || "fetch"} ${host} ${pathname} ${why}`);
  }
  log("error", `${tag || "fetch"} 全部域名失败 ${pathname} :: ${trail.join("; ")}`);
  return null;
}

function absUrl(host, maybeUrl) {
  const u = String(maybeUrl || "").trim();
  if (!u) return "";
  if (/^https?:\/\//i.test(u)) return u;
  try { return new URL(u, host).href; } catch (_) { return host + u; }
}
function cleanText(v) {
  return String(v == null ? "" : v)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#160;|&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ").trim();
}
function decodeEntities(s) {
  return String(s || "")
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch (_) { return _; } })
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch (_) { return _; } })
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ");
}
function metaContent(html, attr, name) {
  const re = new RegExp(`<meta[^>]*${attr}=["']${name}["'][^>]*content=["']([^"']*)["']`, "i");
  const m = html.match(re);
  if (m) return decodeEntities(m[1]);
  const re2 = new RegExp(`<meta[^>]*content=["']([^"']*)["'][^>]*${attr}=["']${name}["']`, "i");
  const m2 = html.match(re2);
  return m2 ? decodeEntities(m2[1]) : "";
}

/** 从卡片/URL 提取 slug（详情 URL 形如 /{slug}/，slug 即 vod_id） */
function videoIdFrom(raw) {
  const s = String(raw || "").trim();
  if (/\.(m3u8|mp4)(\?|$)/i.test(s)) return "";
  let m = s.match(/koreanpornmovie\.com\/([^\/?#]+)/i);
  if (m) return decodeURIComponent(m[1]);
  m = s.match(/\/([^\/?#]+)\/?$/);
  if (m) return decodeURIComponent(m[1]);
  return s;
}

/** 主列表卡片解析：article 块内 a[href]+title / img.video-main-thumb[src] / span.duration */
function parseList(html, host) {
  const out = [];
  const seen = Object.create(null);
  const blocks = String(html || "").match(/<article\b[\s\S]*?<\/article>/gi) || [];
  for (const block of blocks) {
    let href = "", title = "";
    const aM1 = block.match(/<a[^>]+href=["']([^"']+)["'][^>]*title=["']([^"']*)["']/i);
    if (aM1) { href = aM1[1]; title = aM1[2]; }
    else {
      const aM2 = block.match(/<a[^>]+title=["']([^"']*)["'][^>]*href=["']([^"']+)["']/i);
      if (aM2) { title = aM2[1]; href = aM2[2]; }
    }
    if (!href) {
      const h = block.match(/<a[^>]+href=["'](https?:\/\/[^"']+\/[^"']+\/)["']/i);
      if (h) href = h[1];
    }
    if (!href || !/\/[^/]+\/?$/.test(href)) continue;
    // 排除非视频导航链接
    if (/\/(page|tag|actor|actors|tags|category|feed|comments|contact|dmca)\//i.test(href)) continue;
    const id = videoIdFrom(href);
    if (!id || seen[id]) continue;
    seen[id] = 1;

    let pic = "";
    const imgM = block.match(/<img[^>]+class=["'][^"']*video-main-thumb[^"']*["'][^>]*src=["']([^"']+)["']/i)
      || block.match(/<img[^>]+src=["']([^"']+)["'][^>]*class=["'][^"']*video-main-thumb/i);
    if (imgM) pic = imgM[1];
    if (!pic) {
      const dm = block.match(/data-main-thumb=["']([^"']+)["']/i);
      if (dm) pic = dm[1];
    }
    if (!pic) {
      const anyImg = block.match(/<img[^>]+src=["']([^"']+\.(?:jpg|jpeg|png|webp))["']/i);
      if (anyImg) pic = anyImg[1];
    }

    if (!title) {
      const altM = block.match(/<img[^>]+alt=["']([^"']+)["']/i);
      if (altM) title = altM[1];
    }
    const durM = block.match(/class=["']duration["'][^>]*>([\s\S]*?)<\/span>/i);
    const dur = durM ? cleanText(durM[1]) : "";

    out.push({
      vod_id: id,
      vod_name: decodeEntities(title).trim() || id,
      vod_pic: absUrl(host, pic),
      type_id: "latest",
      type_name: "最新",
      vod_remarks: dur,
    });
  }
  return out;
}

/** pagecount：取 /page/N/ 链接最大值 */
function parsePageCount(html) {
  const s = String(html || "");
  let max = 1;
  const re = /\/page\/(\d+)\//gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    const n = Number(m[1]);
    if (n > max) max = n;
  }
  return max;
}

/** 详情播放地址：<meta itemprop="contentUrl" content="mp4直链">，iframe srcdoc 内 source src 兜底 */
function parseContentUrl(html) {
  const s = String(html || "");
  let m = s.match(/<meta[^>]*itemprop=["']contentUrl["'][^>]*content=["']([^"']+)["']/i)
    || s.match(/<meta[^>]*content=["']([^"']+)["'][^>]*itemprop=["']contentUrl["']/i);
  if (m) return decodeEntities(m[1]).replace(/&quot;/g, "");
  // 兜底1：iframe srcdoc 里的 <source src="...">（HTML 实体双重转义）
  let dec = s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  m = dec.match(/<source[^>]+src=["']([^"']+\.(?:mp4|m3u8)[^"']*)["']/i);
  if (m) return decodeEntities(m[1]);
  // 兜底2：任意 mp4/m3u8 直链（排除 trailer 预览）
  m = s.match(/(https?:\/\/[^"' <>]+\.(?:mp4|m3u8)[^"' <>]*)/i);
  if (m && !/videopreview|trailer/i.test(m[1])) return decodeEntities(m[1]);
  return "";
}

/** ISO8601 时长 P0DT1H39M35S → 秒 */
function isoDurationToSec(v) {
  const s = String(v || "");
  if (!s || s[0] !== "P") return 0;
  const h = (s.match(/(\d+)H/) || [])[1] || 0;
  const m = (s.match(/(\d+)M/) || [])[1] || 0;
  const sec = (s.match(/(\d+)S/) || [])[1] || 0;
  const d = (s.match(/(\d+)D/) || [])[1] || 0;
  return Number(d) * 86400 + Number(h) * 3600 + Number(m) * 60 + Number(sec);
}

const CATEGORY_DEFS = [
  { type_id: "latest", type_name: "最新" },
  { type_id: "korean", type_name: "韩国" },
  { type_id: "milf", type_name: "熟女" },
  { type_id: "asian", type_name: "亚洲" },
  { type_id: "amateur", type_name: "素人" },
  { type_id: "18-movies", type_name: "18+" },
  { type_id: "4k", type_name: "4K" },
];

function buildLegacyPlayFields(sources) {
  const from = [], url = [];
  for (const s of sources || []) {
    const eps = (s.episodes || []).map(ep => `${ep.name}$${ep.playId}`).join("#");
    if (!eps) continue;
    from.push(s.name || "默认");
    url.push(eps);
  }
  return { vod_play_from: from.join("$$$"), vod_play_url: url.join("$$$") };
}

async function home(params, context) {
  try {
    log("info", `home 入口 v=${SCRIPT_VERSION} from=${(context && context.from) || "web"}`);
    const r = await fetchSite("/", "home");
    if (!r) return { class: [], list: [] };
    const list = parseList(r.body, r.host);
    log("info", `home 完成 卡片=${list.length} 末页=${parsePageCount(r.body)}`);
    return { class: CATEGORY_DEFS, list };
  } catch (e) {
    log("error", `home 失败 ${e && e.message || e}`);
    return { class: [], list: [] };
  }
}

async function category(params, context) {
  try {
    const page = Math.max(1, Number(params && params.page) || 1);
    const tid = String((params && (params.type_id || params.typeId || params.id || params.categoryId)) || "latest").trim() || "latest";
    log("info", `category 入口 type=${tid} page=${page}`);
    let path;
    if (tid === "latest" || tid === "all") {
      path = page > 1 ? `/page/${page}/` : "/";
    } else {
      const tag = encodeURIComponent(tid);
      path = page > 1 ? `/tag/${tag}/page/${page}/` : `/tag/${tag}/`;
    }
    const r = await fetchSite(path, "category");
    if (!r) return { page, pagecount: 0, total: 0, list: [] };
    const list = parseList(r.body, r.host);
    const pagecount = parsePageCount(r.body);
    log("info", `category 完成 type=${tid} page=${page} 卡片=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * list.length, limit: list.length || 30, list };
  } catch (e) {
    log("error", `category 失败 ${e && e.message || e}`);
    const page = Math.max(1, Number(params && params.page) || 1);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function search(params, context) {
  try {
    const kw = String((params && (params.keyword || params.wd)) || "").trim();
    const page = Math.max(1, Number(params && params.page) || 1);
    if (!kw) return { page: 1, pagecount: 0, total: 0, list: [] };
    log("info", `search 入口 kw=${kw} page=${page}`);
    const q = encodeURIComponent(kw);
    const path = page > 1 ? `/page/${page}/?s=${q}` : `/?s=${q}`;
    const r = await fetchSite(path, "search");
    if (!r) return { page, pagecount: 0, total: 0, list: [] };
    const list = parseList(r.body, r.host);
    const pagecount = Math.max(1, parsePageCount(r.body));
    log("info", `search 完成 kw=${kw} 卡片=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * list.length, list };
  } catch (e) {
    log("error", `search 失败 ${e && e.message || e}`);
    return { page: 1, pagecount: 0, total: 0, list: [] };
  }
}

/** 抓详情并整理成 vod（detail/play 共用） */
async function loadDetail(id, host) {
  const r = await fetchSite(`/${encodeURIComponent(id)}/`, "detail");
  if (!r) return null;
  const html = r.body;
  let name = metaContent(html, "property", "og:title");
  if (!name) {
    const tM = html.match(/<title>([^<]*)<\/title>/i);
    if (tM) name = cleanText(tM[1]).replace(/\s*\|\s*Korean Porn\s*$/i, "").trim();
  }
  let pic = metaContent(html, "itemprop", "thumbnailUrl");
  if (!pic || /social|logo|placeholder/i.test(pic)) pic = metaContent(html, "property", "og:image");
  if (pic) pic = absUrl(r.host, pic);

  const durM = html.match(/itemprop=["']duration["'][^>]*content=["']([^"']*)["']/i);
  const durSec = durM ? isoDurationToSec(durM[1]) : 0;
  const dateM = html.match(/itemprop=["']uploadDate["'][^>]*content=["']([^"']*)["']/i);
  const date = dateM ? String(dateM[1]).slice(0, 10) : "";

  let desc = metaContent(html, "name", "description");
  if (!desc) desc = "";

  const playUrl = parseContentUrl(html);
  return { id, name: name || id, pic, durSec, date, desc, playUrl, host: r.host };
}

async function detail(params, context) {
  try {
    const raw = String((params && (params.videoId || params.video_id || params.vod_id || params.vodId || params.id || params.ids)) || "").trim();
    const id = videoIdFrom(raw);
    if (!id) { log("warn", `detail 无效 videoId=${raw}`); return { list: [] }; }
    log("info", `detail 入口 id=${id}`);
    const d = await loadDetail(id);
    if (!d) return { list: [] };

    const episodes = [];
    if (d.playUrl) episodes.push({ name: "正片", playId: d.playUrl });
    const sources = episodes.length ? [{ name: "kpm", episodes }] : [];

    const vod = {
      vod_id: id,
      vod_name: d.name,
      vod_pic: d.pic,
      type_id: "latest",
      type_name: "最新",
      vod_remarks: d.durSec ? `${Math.round(d.durSec / 60)}分钟` : d.date,
      vod_year: d.date ? d.date.slice(0, 4) : "",
      vod_content: d.desc,
      vod_play_sources: sources,
      ...buildLegacyPlayFields(sources),
    };
    log("info", `detail 完成 id=${id} title=${vod.vod_name.slice(0, 40)} eps=${episodes.length} playUrl=${d.playUrl ? "yes" : "no"}`);
    return { list: [vod] };
  } catch (e) {
    log("error", `detail 失败 ${e && e.message || e}`);
    return { list: [] };
  }
}

async function play(params, context) {
  try {
    const raw = String((params && (params.playId || params.url || params.videoId || params.video_id || params.vod_id || params.vodId || params.id || params.ids)) || "").trim();
    if (!raw) { log("warn", "play playId 为空"); return { urls: [], flag: "kpm", parse: 0 }; }
    log("info", `play 入口 playId=${raw.slice(0, 120)}`);

    let url = "";
    if (/^https?:\/\//i.test(raw) && /\.(mp4|m3u8)(\?|$)/i.test(raw)) {
      url = raw;
    } else {
      const id = videoIdFrom(raw);
      if (!id) {
        log("warn", `play 无法识别 playId=${raw}`);
        return { urls: [], flag: "kpm", parse: 0 };
      }
      const d = await loadDetail(id);
      if (d) url = d.playUrl;
    }

    if (!url) {
      log("warn", `play 无地址 playId=${raw}`);
      return { urls: [], flag: "kpm", parse: 0 };
    }
    const header = { "User-Agent": UA, "Referer": HOSTS[0] + "/" };
    log("info", `play 完成 url=${url.slice(0, 120)} parse=0`);
    return { urls: [{ name: "正片", url }], flag: "kpm", header, parse: 0 };
  } catch (e) {
    log("error", `play 失败 ${e && e.message || e}`);
    return { urls: [], flag: "kpm", parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };

if (runner && typeof runner.run === "function") {
  runner.run(module.exports);
} else if (require.main === module) {
  const method = process.argv[2] || "home";
  const arg = process.argv[3] || "";
  const fn = module.exports[method];
  if (typeof fn === "function") {
    let parsed = {};
    try { parsed = arg ? JSON.parse(arg) : {}; } catch (_) { parsed = { keyword: arg }; }
    Promise.resolve(fn(parsed, { from: "web" })).then(r => {
      process.stderr.write(`RESULT ${method} ${JSON.stringify(r)}\n`);
    });
  }
}
