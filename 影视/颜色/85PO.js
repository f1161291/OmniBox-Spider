// @name 85PO
// @version 1.0.2
// @author omnibox-spider
// @description 85PO（85ro.com / 85po.net / 85po.com 同源镜像，KVS 系统）采集源：多域名容灾，首页/最新/热门/标签/搜索/详情/播放五方法；详情内联 flashvars 解析 video_url(480p)/video_alt_url(720p)/video_alt_url2(1080p)，按分辨率降序，最高档恒为 urls[0]；get_file 直链带 v-acctoken，parse=0 交给播放器跟随 302。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/85PO.js

/**
 * 实站事实（2026-12-15 实测，改代码前先读这段）
 * 1) 站群：85po.com 被 Cloudflare IP 级封禁（403 "Sorry, you have been blocked"）；
 *    85ro.com 同源可达（首页 70KB），85po.net 备用。默认域名池把 85ro.com 放首位，
 *    遇 CF 挑战/403 自动轮换下一个域名。站点是 KVS（Kernel Video Sharing）系统。
 * 2) 列表卡片：<a class="drop-card" href=".../v/{id}.html"> ... <img class="lazy-load"
 *    data-original=".../videos_screenshots/{bucket}/{id}/320x180/1.jpg"> <div class="duration">
 *    时长</div> <div class="card-title">标题</div> ... </a>；img[src] 是 1x1 占位 base64，必须跳过，
 *    真实封面取 data-original。详情 URL 统一归一化成 /v/{id}.html。
 * 3) 路由：首页 /；最新 /latest-updates/{N}/；热门 /most-popular/{N}/；
 *    最赞 /top-rated/{N}/；标签 /tags/{slug}/{N}/；搜索 /search/{urlencode(关键词)}/{N}/。
 *    列表/搜索分页均为路径式 {N}/（实测 /latest-updates/2/、/tags/zi-pai/2/ 都 200）。
 * 4) 详情页 /v/{id}.html：内联 JS 对象 video_url / video_alt_url / video_alt_url2，
 *    对应 video_url_text='480p' / video_alt_url_text='720p' / video_alt_url2_text='1080p'。
 *    URL 形如 /get_file/3/<hash>/<bucket>/<id>/<id>_720p.mp4/?v-acctoken=...，
 *    HEAD 实测 302 跳真实 CDN，脚本不跟随、直接 parse=0 返回。
 *    封面 og:image → .../preview.jpg；时长 <meta property="video:duration" content="秒">；
 *    简介 <meta name="description">；标签 /tags/{slug}/。
 * 5) 日志走 OmniBox.log + stderr 双写，绝不写 stdout；缺 SDK 时 log 安全降级。
 *    缓存走 OmniBox.getCache/setCache，异常安全降级。
 *
 * 【环境变量】
 *  85PO_HOST       站点域名池，逗号分隔，默认 https://www.85ro.com,https://www.85po.net,https://www.85po.com
 *  85PO_CACHE_TTL  页面缓存基准秒数，默认 300；0 关闭
 */

const crypto = require("crypto");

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

const PREFIX = "[85po]";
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
  const env = process.env["85PO_HOST"] || "";
  const arr = String(env).split(",").map(normalizeHost).filter(Boolean);
  return arr.length ? arr : [
    "https://www.85ro.com",
    "https://www.85po.net",
    "https://www.85po.com",
  ];
}
const HOSTS = parseHosts();
let hostCursor = 0;
function currentHost() { return HOSTS[hostCursor % HOSTS.length]; }
function rotateHost() { hostCursor = (hostCursor + 1) % HOSTS.length; return currentHost(); }

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TIMEOUT = 12000;
const DEFAULT_LIMIT = 30;
const BASE_TTL = Math.max(0, Number(process.env["85PO_CACHE_TTL"] || 300) || 0);
const CACHE_PREFIX = "85po:";

function md5(text) {
  try { return crypto.createHash("md5").update(String(text)).digest("hex"); }
  catch (_) { return String(text).replace(/[^a-zA-Z0-9]/g, "").slice(-32).padStart(32, "0"); }
}
function cacheKey(kind, raw) {
  const key = `${CACHE_PREFIX}${kind}:${md5(String(raw || ""))}`;
  return Buffer.byteLength(key, "utf8") <= 200 ? key : `${CACHE_PREFIX}${kind}:${md5(key)}`;
}
async function getCached(key) {
  try {
    if (BASE_TTL > 0 && OmniBox && typeof OmniBox.getCache === "function") {
      const v = await OmniBox.getCache(key);
      if (v != null && String(v).length > 0) return String(v);
    }
  } catch (_) {}
  return "";
}
async function setCached(key, value) {
  try {
    if (BASE_TTL > 0 && OmniBox && typeof OmniBox.setCache === "function") {
      await OmniBox.setCache(key, String(value), BASE_TTL);
    }
  } catch (_) {}
}

function cleanText(v) {
  return String(v == null ? "" : v)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&").replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(Number(d)); } catch (_) { return ""; } })
    .replace(/\s+/g, " ").trim();
}
function absUrl(href, base) {
  const s = String(href || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^\/\//.test(s)) return `https:${s}`;
  return `${base || currentHost()}${s.startsWith("/") ? s : `/${s}`}`;
}
function safeImg(url, base) {
  const s = String(url || "").trim();
  if (!s || /^data:/i.test(s) || /R0lGODlhAQAB/i.test(s)) return "";
  return absUrl(s, base);
}
function toVodId(href) {
  const s = String(href || "").trim().split("#")[0];
  if (!s) return "";
  let p = s;
  if (/^https?:\/\//i.test(s)) { try { p = new URL(s).pathname; } catch (_) { return ""; } }
  else if (/^\/?v\//i.test(s)) p = s.startsWith("/") ? s : `/${s}`;
  else if (/^\d+$/.test(s)) return `/v/${s}.html`;
  const m = String(p).match(/^\/v\/(\d+)/i);
  return m ? `/v/${m[1]}.html` : "";
}
function normalizeVodId(raw) {
  const s = String(raw || "").trim().split("#")[0];
  if (!s) return "";
  const viaPath = toVodId(s);
  if (viaPath) return viaPath;
  const m = s.match(/(\d+)/);
  return m ? `/v/${m[1]}.html` : "";
}

function isBlocked(html, status) {
  if (status === 403 || status === 466) return true;
  const head = String(html || "").slice(0, 6000);
  return /Attention Required|Sorry, you have been blocked|cf-mitigated|challenge-platform|Just a moment/i.test(head);
}

/** 宿主请求（优先 OmniBox.request，本地调试用 node https 兜底） */
function nodeRequest(url) {
  return new Promise((resolve, reject) => {
    let https;
    try { https = require("https"); } catch (e) { reject(e); return; }
    const req = https.get(url, {
      headers: { "User-Agent": UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "zh-TW,zh;q=0.9,en;q=0.8" },
      timeout: TIMEOUT,
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ body: Buffer.concat(chunks).toString("utf8"), status: res.statusCode || 200 }));
    });
    req.on("timeout", () => { try { req.destroy(); } catch (_) {} });
    req.on("error", reject);
  });
}
async function doRequest(url) {
  if (OmniBox && typeof OmniBox.request === "function") {
    try {
      const res = await OmniBox.request(url, {
        method: "GET",
        timeout: TIMEOUT,
        headers: { "User-Agent": UA, "Accept-Language": "zh-TW,zh;q=0.9" },
      });
      if (typeof res === "string") return { body: res, status: 200 };
      const body = res && (res.data != null ? res.data : (res.body != null ? res.body : "")) || "";
      const status = Number((res && (res.statusCode || res.status)) || 200);
      return { body: String(body), status };
    } catch (_) { /* 落到 node 兜底 */ }
  }
  return nodeRequest(url);
}

/** 多域名容灾抓页面：CF 挑战/403 自动轮换域名 */
async function fetchHtml(pathname, ttl) {
  const key = cacheKey("page", pathname);
  const cached = await getCached(key);
  if (cached) return cached;
  let lastLog = "";
  for (let i = 0; i < HOSTS.length; i++) {
    const host = currentHost();
    const url = `${host}${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
    try {
      const { body, status } = await doRequest(url);
      if (isBlocked(body, status)) {
        lastLog = `${host} 被拦截(status=${status})`;
        log("warn", `[fetch] ${lastLog}，轮换域名`);
        rotateHost();
        continue;
      }
      if (status >= 400) {
        lastLog = `${host} HTTP ${status}`;
        rotateHost();
        continue;
      }
      await setCached(key, body);
      return body;
    } catch (e) {
      lastLog = `${host} 请求失败 ${(e && e.message) || e}`;
      rotateHost();
    }
  }
  throw new Error(`所有域名均失败：${lastLog}`);
}

function parsePageCount(html) {
  let max = 1;
  const re = /href=["'][^"']*\/(\d+)\/["'][^>]*>\s*(?:\d+|Next|下一页|末页)/gi;
  let m;
  while ((m = re.exec(String(html || "")))) { const n = Number(m[1]) || 0; if (n > max) max = n; }
  // 兜底：分页区内所有 /N/ 链接取最大
  const all = [...String(html || "").matchAll(/\/(\d+)\/["'][^>]*class=["'][^"']*page/gi)];
  for (const x of all) { const n = Number(x[1]) || 0; if (n > max) max = n; }
  return Math.max(1, max);
}

/** 解析列表卡片（纯正则，零依赖）：主列表 div.item > a[href*="/v/"][title] */
function parseCards(html, base) {
  const list = [];
  const H = String(html || "");
  // 主列表：<a href="/v/123.html" title="标题" ...> ... <img data-original=...> ... <strong class="title">...</strong> ... </a>
  const re = /<a\s+href=["']([^"']*\/v\/\d+\.html)["']\s+title=["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(H))) {
    const href = m[1] || "";
    const vodId = toVodId(href);
    if (!vodId) continue;
    const body = m[3] || "";
    const title = cleanText(m[2] || "") || cleanText((body.match(/<strong\s+class=["']title["'][^>]*>([\s\S]*?)<\/strong>/i) || [])[1] || "");
    if (!title) continue;
    let pic = "";
    const iM = body.match(/data-original=["']([^"']+)["']/i) || body.match(/data-src=["']([^"']+)["']/i);
    if (iM) pic = safeImg(iM[1], base);
    let remarks = "";
    const dM = body.match(/class=["']duration["'][^>]*>([\s\S]*?)<\/div>/i);
    if (dM) remarks = cleanText(dM[1]);
    list.push({ vod_id: vodId, vod_name: title, vod_pic: pic, vod_remarks: remarks });
  }
  // 兜底：首页导航里的 drop-card 推荐（无 title 属性）
  if (!list.length) {
    const re2 = /<a\b(?=[^>]*\bclass=["'][^"']*drop-card\b)([^>]*)>([\s\S]*?)<\/a>/gi;
    while ((m = re2.exec(H))) {
      const hrefM = (m[1] || "").match(/href=["']([^"']+)["']/i);
      const vodId = toVodId(hrefM ? hrefM[1] : "");
      if (!vodId) continue;
      const body = m[2] || "";
      const tM = body.match(/class=["']card-title["'][^>]*>([\s\S]*?)<\/div>/i);
      const title = cleanText(tM ? tM[1] : "");
      if (!title) continue;
      const iM = body.match(/data-original=["']([^"']+)["']/i);
      const dM = body.match(/class=["']duration["'][^>]*>([\s\S]*?)<\/div>/i);
      list.push({ vod_id: vodId, vod_name: title, vod_pic: iM ? safeImg(iM[1], base) : "", vod_remarks: dM ? cleanText(dM[1]) : "" });
    }
  }
  // 去重
  const seen = new Set();
  return list.filter((x) => { if (seen.has(x.vod_id)) return false; seen.add(x.vod_id); return true; });
}

function pageResult(list, page, pagecount, limit) {
  return {
    page: Math.max(1, Number(page) || 1),
    pagecount: Math.max(1, Number(pagecount) || 1),
    total: 0,
    limit: Math.max(1, Number(limit) || DEFAULT_LIMIT),
    list: Array.isArray(list) ? list : [],
  };
}

function buildCategoryPath(typeId, page) {
  const p = Math.max(1, Number(page) || 1);
  let raw = String(typeId || "latest-updates").trim();
  const isTag = /^tag:/i.test(raw) || /\/tags\//i.test(raw);
  let slug = raw.replace(/^tag:/i, "");
  if (/^https?:\/\//i.test(slug)) { try { slug = new URL(slug).pathname; } catch (_) {} }
  slug = slug.replace(/^\/+|\/+$/g, "").replace(/^tags\//i, "");
  const low = slug.toLowerCase();
  const fixed = ["latest-updates", "most-popular", "top-rated", "videos"];
  const inFixed = fixed.includes(low);
  // tag → /tags/{slug}/；固定频道 → /{slug}/；其余 → /categories/{slug}/
  const root = isTag ? `/tags/${slug}/` : (inFixed ? `/${low}/` : `/categories/${slug}/`);
  return p <= 1 ? root : `${root}${p}/`;
}

function buildSearchPath(keyword, page) {
  const p = Math.max(1, Number(page) || 1);
  const q = encodeURIComponent(String(keyword || ""));
  return p <= 1 ? `/search/${q}/` : `/search/${q}/${p}/`;
}

async function home(params, context) {
  try {
    const html = await fetchHtml("/", BASE_TTL);
    const host = currentHost();
    const list = parseCards(html, host);
    // 动态标签分类
    const tags = [];
    const tagRe = /href=["'][^"']*\/tags\/([a-z0-9-]+)\/["'][^>]*>([\s\S]*?)<\/a>/gi;
    let m;
    while ((m = tagRe.exec(html)) && tags.length < 24) {
      const slug = m[1];
      const name = cleanText(m[2]);
      if (!slug || !name || /^( english| japanese|中文|english)$/i.test(name)) continue;
      if (tags.some((t) => t.type_id === `tag:${slug}`)) continue;
      tags.push({ type_id: `tag:${slug}`, type_name: name });
    }
    const cls = [
      { type_id: "latest-updates", type_name: "最新" },
      { type_id: "most-popular", type_name: "热门" },
      { type_id: "top-rated", type_name: "最赞" },
      ...tags,
    ];
    log("info", `[home] 卡片 ${list.length} 条，分类 ${cls.length} 个，host=${host}`);
    return { class: cls, filters: {}, list, ...pageResult(list, 1, 1, DEFAULT_LIMIT) };
  } catch (e) {
    log("error", `[home] 失败: ${(e && e.message) || e}`);
    return { class: [], filters: {}, list: [], ...pageResult([], 1, 1, DEFAULT_LIMIT) };
  }
}

async function category(params, context) {
  try {
    const page = Math.max(1, Number(params.page) || 1);
    const typeId = params.type_id || params.typeId || params.categoryId || "latest-updates";
    const path = buildCategoryPath(typeId, page);
    const html = await fetchHtml(path, BASE_TTL);
    const list = parseCards(html, currentHost());
    const pagecount = parsePageCount(html);
    log("info", `[category] type=${typeId} page=${page} path=${path} 卡片 ${list.length} 条 pagecount=${pagecount}`);
    return pageResult(list, page, pagecount, DEFAULT_LIMIT);
  } catch (e) {
    log("error", `[category] 失败: ${(e && e.message) || e}`);
    return pageResult([], Math.max(1, Number(params.page) || 1), 1, DEFAULT_LIMIT);
  }
}

async function search(params, context) {
  try {
    const keyword = String(params.keyword || params.key || "").trim();
    if (!keyword) return pageResult([], 1, 1, DEFAULT_LIMIT);
    const page = Math.max(1, Number(params.page) || 1);
    const path = buildSearchPath(keyword, page);
    const html = await fetchHtml(path, BASE_TTL);
    const list = parseCards(html, currentHost());
    const pagecount = parsePageCount(html);
    log("info", `[search] kw=${keyword} page=${page} path=${path} 卡片 ${list.length} 条 pagecount=${pagecount}`);
    return pageResult(list, page, pagecount, DEFAULT_LIMIT);
  } catch (e) {
    log("error", `[search] 失败: ${(e && e.message) || e}`);
    return pageResult([], Math.max(1, Number(params.page) || 1), 1, DEFAULT_LIMIT);
  }
}

/** 从详情 flashvars 抠出画质档位，按 height 降序 */
function parseQualities(html) {
  const grab = (key) => {
    const m = String(html).match(new RegExp(`\\b${key}\\s*:\\s*['"]([^'"]+)['"]`));
    return m ? m[1] : "";
  };
  const defs = [
    { field: "video_url2", textField: "video_url2_text", fb: "1080p" },
    { field: "video_alt_url2", textField: "video_alt_url2_text", fb: "1080p" },
    { field: "video_alt_url", textField: "video_alt_url_text", fb: "720p" },
    { field: "video_url", textField: "video_url_text", fb: "480p" },
  ];
  const items = [];
  for (const d of defs) {
    const url = grab(d.field);
    if (!url) continue;
    const text = grab(d.textField) || d.fb;
    const hm = String(text).match(/(\d{3,4})/);
    const height = hm ? Number(hm[1]) : 0;
    items.push({ name: text, key: text, url: absUrl(url, currentHost()), height });
  }
  // 去重（同 URL 保留高度更高的名字）
  const byUrl = new Map();
  for (const it of items) {
    const prev = byUrl.get(it.url);
    if (!prev || it.height > prev.height) byUrl.set(it.url, it);
  }
  return [...byUrl.values()].sort((a, b) => (b.height || 0) - (a.height || 0));
}

async function detail(params, context) {
  try {
    const raw = String(params.videoId || params.video_id || params.vod_id || params.vodId || params.id || params.ids || "").trim();
    const vodId = normalizeVodId(raw);
    if (!vodId) throw new Error(`videoId 无法解析: ${raw.slice(0, 120)}`);
    const html = await fetchHtml(vodId, BASE_TTL);
    const base = currentHost();
    const titleM = html.match(/<title>([\s\S]*?)<\/title>/i);
    const h1M = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const name = cleanText((h1M && h1M[1]) || (titleM && titleM[1]) || vodId);
    const ogM = html.match(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i)
      || html.match(/preview_url\s*:\s*['"]([^'"]+)['"]/i);
    const pic = ogM ? safeImg(ogM[1], base) : "";
    const durM = html.match(/<meta\s+property=["']video:duration["']\s+content=["'](\d+)["']/i);
    let remarks = "";
    if (durM) {
      const sec = Number(durM[1]) || 0;
      const mm = Math.floor(sec / 60), ss = String(sec % 60).padStart(2, "0");
      remarks = `${mm}:${ss}`;
    }
    const descM = html.match(/<meta\s+name=["']description["']\s+content=["']([^"']+)["']/i);
    const content = descM ? cleanText(descM[1]) : "";
    const qualities = parseQualities(html);
    log("info", `[detail] vod_id=${vodId} name=${name} 封面=${pic ? "有" : "无"} 画质 ${qualities.length} 档 [${qualities.map((q) => q.name).join("/")}]`);

    // 每个画质档位作为一条播放线路，供宿主渲染详情页选集
    const sources = qualities.length
      ? qualities.map((q) => ({
          name: q.name,
          episodes: [{ name: "正片", playId: `${vodId}#${encodeURIComponent(q.key || q.name)}` }],
        }))
      : [{ name: "85PO", episodes: [{ name: "正片", playId: vodId }] }];
    const vod = {
      vod_id: vodId,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: remarks,
      vod_content: content,
      vod_tag: "video",
      vod_play_sources: sources,
      // 兼容宿主旧展示链路：多线路用 $$$ 分隔，线路内剧集用 # 分隔
      vod_play_from: sources.map((s) => s.name).join("$$$"),
      vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join("#")).join("$$$"),
    };
    log("info", `[detail] 返回 1 条, 线路=${sources.map((s) => s.name).join(" > ")}`);
    return {
      list: [vod],
      class: [],
      _play_sources_for_scrape: qualities.map((q) => ({ name: q.name, playId: `${vodId}#${encodeURIComponent(q.key || q.name)}` })),
    };
  } catch (e) {
    log("error", `[detail] 失败: ${(e && e.message) || e}`);
    return { list: [], class: [] };
  }
}

async function play(params, context) {
  const flag = params.flag || "85PO";
  const header = { "User-Agent": UA, "Referer": `${currentHost()}/`, "Origin": currentHost() };
  try {
    const raw = String(params.playId || params.videoId || params.video_id || params.vod_id || params.vodId || params.id || params.ids || "").trim();
    if (!raw) throw new Error("playId 为空");
    // 直链透传
    if (/^https?:\/\//i.test(raw) && /\.(m3u8|mp4)|get_file/i.test(raw)) {
      log("info", `[play] 直链透传 ${raw.slice(0, 100)}`);
      return { urls: [{ name: "直链", url: raw }], flag, header, parse: 0 };
    }
    const selectedName = raw.includes("#") ? decodeURIComponent(raw.slice(raw.indexOf("#") + 1)) : "";
    const vodId = normalizeVodId(raw);
    if (!vodId) throw new Error(`playId 无法解析: ${raw.slice(0, 100)}`);
    const html = await fetchHtml(vodId, BASE_TTL);
    let urls = parseQualities(html).map((q) => ({ name: q.name, url: q.url }));
    if (!urls.length) throw new Error("没有可用播放档位");
    if (selectedName) {
      const hit = urls.find((u) => u.name === selectedName);
      if (hit) urls = [hit, ...urls.filter((u) => u !== hit)];
    }
    log("info", `[play] vod_id=${vodId} 用户所选=${selectedName || "(默认最高)"} urls(降序)=${urls.map((u) => u.name).join("/")} 首选=${urls[0].name}`);
    return { urls, flag, header, parse: 0 };
  } catch (e) {
    log("error", `[play] 失败: ${(e && e.message) || e}`);
    return { urls: [], flag, header, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
