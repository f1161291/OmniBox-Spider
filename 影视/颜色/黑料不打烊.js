// @name 黑料不打烊
// @version 1.0.1
// @author omnibox-spider
// @description 黑料不打烊（hlbdy1.com / hlbdy.com 同站群数字镜像，Typecho+Mirages 博客流）采集源：多域名容灾 + 200软拦截页内容特征校验；取网页三通道(宿主SDK→原生fetch→云端reader)；首页/最新分页/搜索/详情/播放五方法；详情内联 DPlayer 配置解析 m3u8（\/ 反转义），parse=0 直出。
// @downloadURL https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/黑料不打烊.js

/**
 * 实站事实（2026-12-17 实测，改代码前先读这段）
 * 1) 站群：用户给的 hlbdy1.com 在多数机房出口被 Cloudflare 拦——沙箱是连接重置(ECONNRESET)，
 *    宿主实测是「HTTP 200 + 54KB 空壳页」(软拦截)，两种都解析不出卡片。同品牌镜像 hlbdy.com 可达
 *    （Typecho + Mirages 主题，IP 108.138.94.x 非 CF），内容同源。hlbdy2.com 也是 CF；hlbdy3.com 是导流页
 *    （跳 bdeakeap.cc，已死）。默认域名池首位放 hlbdy1.com，撞 CF 拦截「或 200 但无内容特征」自动轮换
 *    到 hlbdy.com。可用 HLBDY_HOST 覆盖。
 * 1b) 关键：HTTP 200 ≠ 有效内容。fetchSite 拿到 200 后必过 looksLikeSite() 内容特征校验，
 *     无特征判软拦截+冷却+换域名（#123 教训）。取网页三通道：宿主SDK → 原生fetch → 云端reader，
 *     SDK 返回体兼容 body/data/content/text 多结构（#118/#122 教训）。
 * 2) 站点是纯博客流，无 category/tag 导航（只有「首页 / 关于我们」）。class 只给「最新」，category 走 /page/{N}/。
 * 3) 列表卡片：<article itemtype="schema.org/BlogPosting"> 内 <a href=".../archives/{id}.html">，
 *    封面在 loadBannerDirect('/files/image/{N}/{id}/{id}.jpg',...)，标题 <h2 class="post-card-title">（含
 *    <span class="wraps">热榜 HOT</span> 前缀要剥），日期 itemprop="dateModified"。首页每页 22 条。
 * 4) 详情 /archives/{id}.html：<meta property="og:image"> 封面，og:title 标题，datePublished 日期；
 *    播放在内联 DPlayer 配置："video":{"url":"https:\/\/v.douyinvod.xyz\/m3u8\/5\/5933\/index.m3u8","pic":"","type":"auto"}
 *    ——必须先把 \/ 反转义成 /。规律 https://v.douyinvod.xyz/m3u8/{N}/{id}/index.m3u8，实测 200、
 *    application/vnd.apple.mpegurl、无 AES key、相对 ts 路径 → parse=0 直出。
 * 5) 部分帖子是图文贴（如 id=999/518），无 DPlayer 播放器 → play 返回空 urls。
 * 6) 分页 /page/{N}/（末页 /page/936/）；搜索 /?s={urlencode(kw)}，搜索分页 /page/{N}/?s={kw}（10 条/页）。
 * 7) 日志走 OmniBox.log + stderr 双写，绝不写 stdout；缺 SDK 时安全降级。
 *
 * 【环境变量】
 *  HLBDY_HOST      域名池，逗号分隔，默认 https://hlbdy1.com,https://hlbdy.com
 *  HLBDY_TIMEOUT   单请求超时毫秒，默认 12000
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

const PREFIX = "[hlbdy]";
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
  const env = process.env.HLBDY_HOST || "";
  const arr = String(env).split(",").map(normalizeHost).filter(Boolean);
  return arr.length ? arr : ["https://hlbdy1.com", "https://hlbdy.com"];
}
const HOSTS = parseHosts();
const TIMEOUT = Math.max(3000, Number(process.env.HLBDY_TIMEOUT || 12000) || 12000);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const HEADERS = {
  "User-Agent": UA,
  "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "zh-CN,zh;q=0.9",
};

const hostHealth = Object.create(null);
function hostState(host) {
  return hostHealth[host] || (hostHealth[host] = { fail: 0, blockUntil: 0 });
}
function isBlockedPage(status, body) {
  if (status === 403 || status === 466 || status === 429 || status === 503) return true;
  const head = String(body || "").slice(0, 6000);
  return /Attention Required!|Sorry, you have been blocked|Just a moment|Verify you are human|_cf_chl_opt|challenge-platform/i.test(head);
}
/** 200 响应也须校验是否本站内容页——CF 会用 200 返回软拦截页/异模板落地页，
 *  宿主日志实锤：hlbdy1.com 200/54KB 但 0 卡片。无本站特征即判无效并换域名。 */
function looksLikeSite(body) {
  const s = String(body || "");
  if (/Attention Required|Just a moment|you have been blocked|cf-chl|challenge-platform|Verify you are human/i.test(s)) return false;
  return /schema\.org\/BlogPosting|post-card-title|loadBannerDirect|archives\/\d+\.html|dplayer|\.m3u8|黑料不打烊/i.test(s);
}

function pickHosts() {
  const now = Date.now();
  const healthy = HOSTS.filter(h => {
    const s = hostState(h);
    return !(s.fail >= 2 && s.blockUntil > now);
  });
  const list = healthy.length ? healthy : HOSTS.slice();
  // 把失败次数少的排前
  return list.slice().sort((a, b) => hostState(a).fail - hostState(b).fail);
}

/** 从 SDK/原生返回的多种结构里取正文（宿主 SDK 返回体结构因版本而异，#118/#122 教训） */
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
  if (r == null) return 0;
  if (typeof r === "number") return r;
  return Number(r.statusCode || r.status || r.code) || 0;
}

/** 原生 https 兜底通道（宿主 SDK 不可用时用；Node 18+ 内置 fetch） */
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

/** 云端 reader 兜底（宿主出口被 CF 硬封时，r.jina.ai 等云端代理可能仍可达） */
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
        // r.jina.ai 偶发 ```markdown 围栏
        if (/^\s*```/.test(text)) text = text.replace(/^\s*```[^\n]*\n?/, "").replace(/```\s*$/, "");
        return { statusCode: 200, body: text, headers: {} };
      }
    } catch (_) {}
  }
  return { statusCode: 0, body: "", error: "reader all failed" };
}

/** 三通道串行的取网页：宿主 SDK → 原生 fetch → 云端 reader */
async function requestRaw(url) {
  const trail = [];
  // 通道1：宿主 SDK
  try {
    if (OmniBox && typeof OmniBox.request === "function") {
      const r = await OmniBox.request(url, { method: "GET", headers: HEADERS, timeout: TIMEOUT });
      const sc = statusOf(r), body = bodyOf(r);
      if (sc === 200 && body) return { statusCode: 200, body, headers: r && r.headers || {} };
      trail.push(`sdk:${sc}${isBlockedPage(sc, body) ? "(CF)" : ""}`);
    }
  } catch (e) {
    trail.push(`sdk-err:${String(e && e.message || e).slice(0, 40)}`);
  }
  // 通道2：原生 fetch
  const n = await nativeGet(url);
  if (n.statusCode === 200 && n.body && n.body.length > 200 && !isBlockedPage(200, n.body)) {
    return { statusCode: 200, body: n.body, headers: {} };
  }
  trail.push(`native:${n.statusCode}${n.error ? ":" + n.error.slice(0, 30) : ""}`);
  // 通道3：云端 reader
  const g = await readerGet(url);
  if (g.statusCode === 200 && g.body && g.body.length > 200 && !isBlockedPage(200, g.body)) {
    return { statusCode: 200, body: g.body, headers: {}, viaReader: true };
  }
  trail.push("reader:fail");
  return { statusCode: 0, body: "", error: trail.join(" | ") };
}

/** 抓取站内路径，逐域名容灾；返回 {body, host} 或 null */
async function fetchSite(pathname, tag, needSiteCheck) {
  const hosts = pickHosts();
  const trail = [];
  for (const host of hosts) {
    const url = /^https?:\/\//i.test(pathname) ? pathname : host + pathname;
    const r = await requestRaw(url);
    if (r.statusCode === 200 && r.body && r.body.length > 200 && !isBlockedPage(200, r.body)) {
      // 关键：200 后校验内容特征，避免把 CF 软拦截页/异模板页当成有效结果
      if (needSiteCheck !== false && !looksLikeSite(r.body)) {
        const st = hostState(host);
        st.fail += 1;
        st.blockUntil = Date.now() + 60000; // 该域名软拦截，冷却后重试
        const peek = String(r.body).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 100);
        trail.push(`${host}=200但无内容特征(${peek})`);
        log("warn", `${tag || "fetch"} ${host} ${pathname} 200 len=${r.body.length} 但无本站内容特征，判定软拦截/异模板，换域名；片段="${peek}"`);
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

/** 解析列表页（首页 / page/N / search）的 <article> 卡片 */
function parseList(html, host) {
  const out = [];
  const seen = new Set();
  const re = /<article\b[^>]*itemtype=["']http:\/\/schema\.org\/BlogPosting["'][^>]*>([\s\S]*?)<\/article>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const block = m[1];
    const hrefM = block.match(/href=["']([^"']*\/archives\/(\d+)\.html)["']/i);
    if (!hrefM) continue;
    const id = hrefM[2];
    if (seen.has(id)) continue;
    seen.add(id);

    let title = "";
    const tM = block.match(/<h2[^>]*class=["']post-card-title["'][^>]*>([\s\S]*?)<\/h2>/i);
    if (tM) title = cleanText(tM[1]);
    if (!title) {
      const aM = block.match(/<a[^>]*href=["'][^"']*\/archives\/\d+\.html["'][^>]*title=["']([^"']*)["']/i);
      if (aM) title = decodeEntities(aM[1]);
    }
    title = title.replace(/^(热榜\s*HOT|置顶|HOT)\s*/i, "").trim();

    let pic = "";
    const bM = block.match(/loadBannerDirect\(\s*["']([^"']+)["']/i);
    if (bM) pic = absUrl(host, bM[1]);
    if (!pic) {
      const iM = block.match(/<img[^>]*data-original=["']([^"']+)["']/i) || block.match(/<img[^>]*src=["']([^"']+\.(?:jpg|jpeg|png|webp))["']/i);
      if (iM) pic = absUrl(host, iM[1]);
    }

    let date = "";
    const dM = block.match(/itemprop=["']dateModified["'][^>]*content=["']([^"']*)["']/i)
      || block.match(/itemprop=["']datePublished["'][^>]*content=["']([^"']*)["']/i);
    if (dM) date = String(dM[1]).slice(0, 10);

    out.push({
      vod_id: id,
      vod_name: title || `视频 ${id}`,
      vod_pic: pic,
      type_id: "latest",
      type_name: "最新",
      vod_remarks: date,
      vod_year: date ? date.slice(0, 4) : "",
    });
  }
  // 兜底：宽松匹配 archives 链接
  if (!out.length) {
    const re2 = /href=["']([^"']*\/archives\/(\d+)\.html)["'][^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = re2.exec(html)) !== null) {
      const id = m[2];
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        vod_id: id,
        vod_name: cleanText(m[3]) || `视频 ${id}`,
        vod_pic: "",
        type_id: "latest", type_name: "最新",
      });
    }
  }
  return out;
}

/** 从任意列表页解析末页页码（支持 /page/N/ 与搜索 /search/{kw}/{N}/） */
function parsePageCount(html) {
  let max = 0;
  const patterns = [/\/page\/(\d+)\//gi, /\/search\/[^"'<>]*?\/(\d+)\//gi];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(html)) !== null) { const n = Number(m[1]); if (n > max) max = n; }
  }
  return max;
}

/** 从详情 HTML 解析 m3u8（DPlayer 内联配置，\/ 反转义） */
function parseM3u8(html) {
  let m = html.match(/"video"\s*:\s*\{[^}]*?"url"\s*:\s*"([^"]+)"/i);
  if (!m) m = html.match(/"url"\s*:\s*"(https?:[^"']*\.m3u8[^"']*)"/i);
  if (!m) m = html.match(/(https?:\\\/\\\/[^"' ]+\.m3u8[^"' ]*)/i);
  if (!m) return "";
  return String(m[1]).replace(/\\\//g, "/").replace(/&amp;/g, "&").trim();
}
function videoIdFrom(raw) {
  const s = String(raw || "").trim();
  let m = s.match(/\/archives\/(\d+)\.html/i);
  if (m) return m[1];
  m = s.match(/\/(\d+)\.html$/);
  if (m) return m[1];
  if (/^\d+$/.test(s)) return s;
  return "";
}

async function home(params, context) {
  try {
    log("info", `home 入口 from=${(context && context.from) || "web"}`);
    const r = await fetchSite("/", "home");
    if (!r) return { class: [], list: [] };
    const list = parseList(r.body, r.host);
    log("info", `home 完成 卡片=${list.length} 末页=${parsePageCount(r.body)}`);
    return { class: [{ type_id: "latest", type_name: "最新" }], list };
  } catch (e) {
    log("error", `home 失败 ${e && e.message || e}`);
    return { class: [], list: [] };
  }
}

async function category(params, context) {
  try {
    const page = Math.max(1, Number(params && params.page) || 1);
    log("info", `category 入口 page=${page}`);
    const path = page > 1 ? `/page/${page}/` : "/";
    const r = await fetchSite(path, "category");
    if (!r) return { page, pagecount: 0, total: 0, list: [] };
    const list = parseList(r.body, r.host);
    const pagecount = parsePageCount(r.body);
    const PER = 22;
    log("info", `category 完成 page=${page} 卡片=${list.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * PER, limit: PER, list };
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
    // Typecho 搜索：/?s=kw 会 302 到 /search/{kw}/；分页是 /search/{kw}/{page}/（不是 /page/N/?s=）
    const path = page > 1 ? `/search/${q}/${page}/` : `/search/${q}/`;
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

async function detail(params, context) {
  try {
    const raw = (params && (params.videoId || params.vodId || params.id)) || "";
    const id = videoIdFrom(raw);
    if (!id) { log("warn", `detail 无效 videoId=${raw}`); return { list: [] }; }
    log("info", `detail 入口 id=${id}`);
    const r = await fetchSite(`/archives/${id}.html`, "detail");
    if (!r) return { list: [] };
    const html = r.body;

    let name = metaContent(html, "property", "og:title");
    if (!name) {
      const tM = html.match(/<title>([^<]*)<\/title>/i);
      if (tM) name = cleanText(tM[1]).replace(/\s*-\s*黑料不打烊\s*$/i, "").trim();
    }
    let pic = metaContent(html, "property", "og:image");
    if (pic) pic = absUrl(r.host, pic);

    let date = "";
    const dM = html.match(/itemprop=["']datePublished["'][^>]*content=["']([^"']*)["']/i);
    if (dM) date = String(dM[1]).slice(0, 10);

    let desc = metaContent(html, "name", "description");
    if (!desc) {
      const cM = html.match(/<div[^>]*class=["'][^"']*post-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
      if (cM) desc = cleanText(cM[1]).slice(0, 500);
    }

    const m3u8 = parseM3u8(html);
    const episodes = [];
    if (m3u8) episodes.push({ name: "正片", playId: m3u8 });
    const sources = episodes.length ? [{ name: "hlbdy", episodes }] : [];

    const vod = {
      vod_id: id,
      vod_name: name || `视频 ${id}`,
      vod_pic: pic,
      type_id: "latest",
      type_name: "最新",
      vod_remarks: date,
      vod_year: date ? date.slice(0, 4) : "",
      vod_content: desc,
      vod_play_sources: sources,
      ...buildLegacyPlayFields(sources),
    };
    log("info", `detail 完成 id=${id} title=${vod.vod_name.slice(0, 30)} sources=${sources.length} eps=${episodes.length} m3u8=${m3u8 ? "yes" : "no"}`);
    return { list: [vod] };
  } catch (e) {
    log("error", `detail 失败 ${e && e.message || e}`);
    return { list: [] };
  }
}

/** play 兼容三种 playId：m3u8 直链 / archives id / 完整 URL */
async function play(params, context) {
  try {
    const raw = String((params && (params.playId || params.url || params.id || params.videoId)) || "").trim();
    if (!raw) { log("warn", "play playId 为空"); return { urls: [], flag: "hlbdy", parse: 0 }; }
    log("info", `play 入口 playId=${raw.slice(0, 120)}`);

    let m3u8 = "";
    if (/^https?:\/\//i.test(raw) && /\.m3u8/i.test(raw)) {
      m3u8 = raw;
    } else {
      const id = videoIdFrom(raw);
      if (!id) {
        log("warn", `play 无法识别 playId=${raw}`);
        return { urls: [], flag: "hlbdy", parse: 0 };
      }
      const r = await fetchSite(`/archives/${id}.html`, "play");
      if (r) {
        m3u8 = parseM3u8(r.body);
        if (!m3u8) {
          // 兜底：按站点规律直接拼
          const nMatch = r.body.match(/m3u8\/(\d+)\//);
          const n = nMatch ? nMatch[1] : "5";
          m3u8 = `https://v.douyinvod.xyz/m3u8/${n}/${id}/index.m3u8`;
        }
      }
    }

    if (!m3u8) {
      log("warn", `play 无地址 playId=${raw}`);
      return { urls: [], flag: "hlbdy", parse: 0 };
    }
    log("info", `play 完成 url=${m3u8.slice(0, 120)}`);
    return {
      urls: [{ name: "正片", url: m3u8 }],
      flag: "hlbdy",
      header: { "User-Agent": UA },
      parse: 0,
    };
  } catch (e) {
    log("error", `play 失败 ${e && e.message || e}`);
    return { urls: [], flag: "hlbdy", parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
try { runner.run(module.exports); } catch (_) {}
