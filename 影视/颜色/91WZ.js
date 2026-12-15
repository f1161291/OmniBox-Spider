// @name 91WZ
// @version 1.0.1
// @author omnibox-spider
// @description 91网址（91wz.life，静态 HTML 站）采集源：首页/分类/搜索/详情/播放五方法；详情 JSON-LD VideoObject.contentUrl 直接给 m3u8 直链，parse=0 交给播放器；分类 /video/Categories/{id}-{page}.html，搜索 /search/keyword/wd/{kw}-{page}.html。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/91WZ.js

/**
 * 实站事实（2026-12-15 实测，改代码前先读这段）
 * 1) https://91wz.life/ 纯静态 HTML（nginx），无 CF、无 JS challenge；带不带 UA 都 200。
 *    页面 UTF-8，标题「91网址91视频,91网站」。
 * 2) 列表卡片：li.nx-card。广告卡片带 <span class="nx-card__ad">广告</span> 且链接站外，必须跳过。
 *    正常卡片：<a class="nx-card__media" href="/video/play/{vid}-{sid}-{nid}.html" title="片名">
 *      <img class="nx-card__img" src="真实封面外链.webp">（非懒加载占位，直接可用）
 *      <span class="nx-card__dur">时长</span><span class="nx-card__type">分类名</span>
 *    h3.nx-card__title a 里是片名；p.nx-card__tags a 是标签（/search/keyword/wd/...）。
 * 3) 路由：
 *    首页                /
 *    分类                /video/Categories/{id}.html
 *    分类翻页            /video/Categories/{id}-{page}.html（实测 1-1376，共 1376 页）
 *    搜索                /search/keyword.html?wd={kw}  或  /search/keyword/wd/{kw}.html
 *    搜索翻页            /search/keyword/wd/{kw}-{page}.html（实测 -2 内容不同；页内无显式 pager 链接）
 *    详情/播放           /video/play/{vid}-{sid}-{nid}.html
 *    nid 只是路由占位：167-1-1 / 167-1-2 / 167-1-3 都返回同一片源，故详情按单集处理。
 * 4) 详情：单个 application/ld+json，@graph 里 @type=VideoObject 的元素含：
 *    name / description / contentUrl(直链 m3u8) / thumbnailUrl(数组) / duration(PT1H26M)
 *    / genre / keywords / uploadDate / url / interactionStatistic(观看数)。
 *    contentUrl 实测 https://m3u8.cdn202608.com/.../index.m3u8 → 200 application/vnd.apple.mpegurl，可直接 parse=0。
 * 5) 封面图床 img.cdn202608.com（webp），无防盗链；详情缩略图与列表一致。
 * 6) 日志双写 stderr + OmniBox.log，绝不写 stdout。缓存走 OmniBox.getCache/setCache，异常安全降级。
 *
 * 【环境变量】
 *  91WZ_HOST       可选，站点基址，默认 https://91wz.life
 *  91WZ_CACHE_TTL  可选，页面缓存秒数，默认 300；0 关闭缓存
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

function normalizeHost(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) return "https://91wz.life";
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try { const u = new URL(withProtocol); return `${u.protocol}//${u.host}`; }
  catch (_) { return "https://91wz.life"; }
}
const HOST = normalizeHost(process.env["91WZ_HOST"] || "https://91wz.life");
const CACHE_TTL = (() => { const n = Number(process.env["91WZ_CACHE_TTL"]); return Number.isFinite(n) && n >= 0 ? n : 300; })();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function log(level, message) {
  try { process.stderr.write(`[${level}] [91wz] ${message}\n`); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === "function") {
    try { Promise.resolve(OmniBox.log(level, `[91wz] ${message}`)).catch(() => {}); } catch (_) {}
  }
}

function absUrl(u, base) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^data:/i.test(s)) return "";
  if (s.startsWith("//")) return `https:${s}`;
  if (s.startsWith("/")) return `${base || HOST}${s}`;
  try { return new URL(s, base || HOST).href; } catch (_) { return `${base || HOST}/${s}`; }
}

function decodeEntities(s) {
  return String(s == null ? "" : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function cleanText(s) { return decodeEntities(String(s || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim(); }

/** 缓存 + HTTP 文本请求 */
async function fetchText(url, ttl) {
  const key = `91wz:page:${url}`;
  if (CACHE_TTL > 0 && OmniBox.getCache) {
    try { const c = await OmniBox.getCache(key); if (c) return String(c); } catch (_) {}
  }
  let html = "";
  const opts = { headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" } };
  if (typeof OmniBox.request === "function") {
    const res = await OmniBox.request(url, opts);
    // 宿主 SDK 返回 {statusCode, body}；本地 stub 可能返回 {data} 或裸字符串。
    // 旧版只读 res.data → 宿主下恒为空 → 列表 0 条。这里全部兼容并校验状态码。
    const code = Number(res && res.statusCode) || 0;
    if (res && code && (code < 200 || code >= 300)) throw new Error(`HTTP ${code} @ ${url}`);
    if (typeof res === "string") html = res;
    else if (res && typeof res === "object") {
      const b = res.body != null ? res.body : (res.data != null ? res.data : res.content);
      html = b == null ? "" : (Buffer.isBuffer(b) ? b.toString("utf8") : String(b));
    }
    // 宿主的 body 有时是一次性可读流
    if (!html && res && typeof res.body === "object" && res.body && typeof res.body.on === "function") {
      html = await new Promise((resolve) => {
        const parts = [];
        res.body.on("data", (d) => parts.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d))));
        res.body.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
        res.body.on("error", () => resolve(""));
      });
    }
  } else {
    html = await nodeGet(url);
  }
  if (html && CACHE_TTL > 0 && OmniBox.setCache) {
    try { await OmniBox.setCache(key, html, ttl == null ? CACHE_TTL : ttl); } catch (_) {}
  }
  return html;
}
function nodeGet(url) {
  return new Promise((resolve, reject) => {
    let https;
    try { https = require("https"); } catch (e) { reject(e); return; }
    https.get(url, { headers: { "User-Agent": UA }, timeout: 15000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        nodeGet(absUrl(res.headers.location, url)).then(resolve, reject); return;
      }
      const c = [];
      res.on("data", (d) => c.push(d));
      res.on("end", () => resolve(Buffer.concat(c).toString("utf8")));
    }).on("timeout", function () { try { this.destroy(); } catch (_) {} })
      .on("error", reject);
  });
}

/** 标准化 vod_id：保留 /video/play/{vid}-{sid}-{nid}.html 路径 */
function normalizeVodId(raw) {
  const s = decodeURIComponent(String(raw || "").trim());
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) {
    try { return new URL(s).pathname; } catch (_) { return s; }
  }
  const m = s.match(/\/video\/play\/\d+-\d+-\d+\.html/);
  if (m) return m[0];
  const id = s.match(/(\d+)-(\d+)-(\d+)/);
  if (id) return `/video/play/${id[1]}-${id[2]}-${id[3]}.html`;
  const one = s.match(/\d+/);
  if (one) return `/video/play/${one[0]}-1-1.html`;
  return "";
}
function detailUrl(vodId) { return absUrl(vodId, HOST); }

/** 分类表（首页导航实测，2026-12-15） */
const CATEGORIES = [
  { type_id: "1", name: "国产" }, { type_id: "2", name: "日韩" },
  { type_id: "3", name: "欧美" }, { type_id: "4", name: "伦理" },
  { type_id: "6", name: "另类" }, { type_id: "9", name: "短剧" },
  { type_id: "11", name: "国产自拍" }, { type_id: "12", name: "吃瓜黑料" },
  { type_id: "13", name: "探花现场" }, { type_id: "14", name: "乱伦系列" },
  { type_id: "15", name: "国产av" }, { type_id: "16", name: "福利姬" },
  { type_id: "18", name: "成人主播" }, { type_id: "19", name: "无码中字" },
  { type_id: "20", name: "JAV自拍" }, { type_id: "21", name: "中文字幕" },
  { type_id: "22", name: "jav无码" }, { type_id: "23", name: "AV解说" },
  { type_id: "24", name: "欧美大片" }, { type_id: "25", name: "黑人专区" },
  { type_id: "26", name: "留学生" }, { type_id: "27", name: "港台三级" },
  { type_id: "28", name: "日韩三级" }, { type_id: "29", name: "欧美三级" },
  { type_id: "34", name: "伪娘" }, { type_id: "51", name: "东南亚三级" },
];

/** 解析卡片列表。skipAd=true 跳过广告卡片 */
function parseCards(html, base) {
  const list = [];
  if (!html) return list;
  // 卡片 class 有四种变体：nx-card / nx-card nx-card--drama / nx-card nx-card--short / nx-card nx-card--ad
  // 旧版只匹配精确 "nx-card"，漏掉 drama/short 两类（约 20 条）。放宽为前缀匹配，广告仍按 nx-card__ad 跳过。
  const blocks = String(html).match(/<li\s+class="nx-card[^"]*"[\s\S]*?<\/li>/g) || [];
  for (const blk of blocks) {
    if (/nx-card__ad/.test(blk)) continue; // 广告
    const hrefM = blk.match(/href="(\/video\/play\/\d+-\d+-\d+\.html)"/);
    if (!hrefM) continue;
    const vodId = hrefM[1];
    const titleM = blk.match(/class="nx-card__media"[^>]*title="([^"]*)"/)
      || blk.match(/class="nx-card__title"[^>]*>[\s\S]*?<a[^>]*>([^<]*)<\/a>/);
    const name = cleanText(titleM && titleM[1]) || vodId.match(/(\d+)-/)[1];
    const imgM = blk.match(/class="nx-card__img"[^>]*src="([^"]*)"/)
      || blk.match(/<img[^>]*src="(https?:\/\/[^"]*\.(?:webp|jpg|jpeg|png)[^"]*)"/i);
    const pic = absUrl(imgM && imgM[1], base);
    const durM = blk.match(/nx-card__dur"[^>]*>([^<]*)</);
    const typeM = blk.match(/nx-card__type"[^>]*>([^<]*)</);
    const tags = [];
    const tagRe = /href="\/search\/keyword\/wd\/[^"]*"[^>]*>([^<]*)<\/a>/g;
    let tm;
    while ((tm = tagRe.exec(blk)) !== null) { const t = cleanText(tm[1]); if (t) tags.push(t); }
    list.push({
      vod_id: vodId,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: cleanText(durM && durM[1]) || (typeM ? cleanText(typeM[1]) : ""),
      vod_tag: "video",
      _type: typeM ? cleanText(typeM[1]) : "",
      _tags: tags,
    });
  }
  // 去重（同 id 保留信息更多的）
  const seen = new Map();
  for (const it of list) {
    const prev = seen.get(it.vod_id);
    if (!prev || (it.vod_pic && !prev.vod_pic) || it.vod_name.length > prev.vod_name.length) seen.set(it.vod_id, it);
  }
  return [...seen.values()];
}

/** 分页最大值：从 nx-pager 链接 {prefix}-{N}.html 取最大 */
function parsePageCount(html, prefix) {
  const re = new RegExp(prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "-(\\d+)\\.html", "g");
  let m, max = 0;
  while ((m = re.exec(html)) !== null) { const n = Number(m[1]); if (n > max) max = n; }
  return max || 1;
}

/** 详情 JSON-LD VideoObject */
function parseVideoObject(html) {
  const scripts = String(html).match(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const s of scripts) {
    const body = s.replace(/<script[^>]*>/i, "").replace(/<\/script>/i, "");
    let d;
    try { d = JSON.parse(body); } catch (_) { continue; }
    let found = null;
    const walk = (o) => {
      if (found) return;
      if (Array.isArray(o)) { for (const v of o) walk(v); }
      else if (o && typeof o === "object") {
        if (o["@type"] === "VideoObject") { found = o; return; }
        for (const v of Object.values(o)) walk(v);
      }
    };
    walk(d);
    if (found) return found;
  }
  return null;
}
function isoDurationToText(iso) {
  const m = String(iso || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return "";
  const h = Number(m[1] || 0), mm = Number(m[2] || 0), ss = Number(m[3] || 0);
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`;
}

async function home(params, context) {
  const p = params || {};
  try {
    const html = await fetchText(`${HOST}/`, 300);
    const list = parseCards(html, HOST);
    await log("info", `home 卡片 ${list.length} 条, host=${HOST}`);
    return { list: list.slice(0, 60), class: CATEGORIES.map((c) => ({ type_id: c.type_id, type_name: c.name })) };
  } catch (e) {
    await log("error", `home 失败: ${(e && e.message) || e}`);
    return { list: [], class: [] };
  }
}

async function category(params, context) {
  const p = params || {};
  try {
    const tid = String(p.type_id || p.typeId || p.id || "1").trim();
    const page = Math.max(1, Number(p.page || 1) || 1);
    const path = page === 1 ? `/video/Categories/${tid}.html` : `/video/Categories/${tid}-${page}.html`;
    const url = absUrl(path, HOST);
    await log("info", `category type=${tid} page=${page} url=${url}`);
    const html = await fetchText(url, 300);
    const list = parseCards(html, HOST);
    const pagecount = parsePageCount(html, `/video/Categories/${tid}`);
    await log("info", `category 卡片 ${list.length} 条 pagecount=${pagecount}`);
    return { list, pagecount, page };
  } catch (e) {
    await log("error", `category 失败: ${(e && e.message) || e}`);
    return { list: [], pagecount: 1, page: 1 };
  }
}

async function search(params, context) {
  const p = params || {};
  try {
    const kw = String(p.keyword || p.kw || p.wd || "").trim();
    const page = Math.max(1, Number(p.page || 1) || 1);
    if (!kw) { await log("warn", "search 关键词为空"); return { list: [], pagecount: 1, page }; }
    const enc = encodeURIComponent(kw);
    const path = page === 1
      ? `/search/keyword/wd/${enc}.html`
      : `/search/keyword/wd/${enc}-${page}.html`;
    const url = absUrl(path, HOST);
    await log("info", `search kw=${kw} page=${page} url=${url}`);
    const html = await fetchText(url, 120);
    const list = parseCards(html, HOST);
    let pagecount = parsePageCount(html, `/search/keyword/wd/${enc}`);
    if (pagecount < page) pagecount = page;
    await log("info", `search 卡片 ${list.length} 条 pagecount=${pagecount}`);
    return { list, pagecount, page };
  } catch (e) {
    await log("error", `search 失败: ${(e && e.message) || e}`);
    return { list: [], pagecount: 1, page: 1 };
  }
}

async function detail(params, context) {
  const p = params || {};
  try {
    const raw = String(p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids || "").trim();
    const vodId = normalizeVodId(raw);
    if (!vodId) { await log("error", `detail videoId 无法解析: ${raw.slice(0, 120)}`); return { list: [], class: [] }; }
    const url = detailUrl(vodId);
    await log("info", `detail vod_id=${vodId} url=${url}`);
    const html = await fetchText(url, 300);
    const vo = parseVideoObject(html);
    if (!vo) { await log("error", "detail 未解析到 VideoObject"); return { list: [], class: [] }; }

    const name = cleanText(vo.name) || vodId;
    const pic = absUrl(Array.isArray(vo.thumbnailUrl) ? vo.thumbnailUrl[0] : vo.thumbnailUrl, HOST);
    const contentUrl = absUrl(vo.contentUrl, HOST);
    const remarks = isoDurationToText(vo.duration);
    const genre = Array.isArray(vo.genre) ? vo.genre.join("/") : cleanText(vo.genre);
    const keywords = cleanText(Array.isArray(vo.keywords) ? vo.keywords.join(",") : vo.keywords);
    let views = "";
    try {
      const stats = vo.interactionStatistic || [];
      const w = (Array.isArray(stats) ? stats : [stats]).find((s) => s && /WatchAction/i.test(JSON.stringify(s)));
      if (w && w.userInteractionCount) views = String(w.userInteractionCount);
    } catch (_) {}

    if (!contentUrl) { await log("error", "detail contentUrl 为空"); return { list: [], class: [] }; }
    const sources = [{ name: "91WZ", episodes: [{ name: "正片", playId: vodId }] }];
    const vod = {
      vod_id: vodId,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: remarks || genre,
      vod_content: [cleanText(vo.description), keywords && `标签:${keywords}`, views && `观看:${views}`].filter(Boolean).join("  "),
      vod_tag: "video",
      vod_play_sources: sources,
      vod_play_from: sources.map((s) => s.name).join("$$$"),
      vod_play_url: sources.map((s) => s.episodes.map((e) => `${e.name}$${e.playId}`).join("#")).join("$$$"),
    };
    await log("info", `detail 返回 1 条 name=${name} m3u8=${contentUrl.slice(0, 70)}`);
    return { list: [vod], class: [] };
  } catch (e) {
    await log("error", `detail 失败: ${(e && e.message) || e}`);
    return { list: [], class: [] };
  }
}

async function play(params, context) {
  const p = params || {};
  const flag = String(p.flag || "91WZ");
  const header = { "User-Agent": UA, "Referer": `${HOST}/`, "Origin": HOST };
  try {
    const raw = String(p.playId || p.play_id || p.videoId || p.video_id || p.vod_id || p.vodId || p.id || p.ids || "").trim();
    if (!raw) throw new Error("playId 为空");
    // 直链透传
    if (/^https?:\/\//i.test(raw) && /\.(m3u8|mp4)/i.test(raw)) {
      await log("info", `play 直链透传 ${raw.slice(0, 90)}`);
      return { urls: [{ name: "91WZ", url: raw }], flag, header, parse: 0 };
    }
    const vodId = normalizeVodId(raw);
    if (!vodId) throw new Error(`playId 无法解析: ${raw.slice(0, 100)}`);
    const url = detailUrl(vodId);
    await log("info", `play vod_id=${vodId} url=${url}`);
    const html = await fetchText(url, 120);
    const vo = parseVideoObject(html);
    const contentUrl = vo && absUrl(vo.contentUrl, HOST);
    if (!contentUrl) throw new Error("play 未解析到 contentUrl");
    await log("info", `play m3u8=${contentUrl.slice(0, 90)}`);
    return { urls: [{ name: "91WZ", url: contentUrl }], flag, header, parse: 0 };
  } catch (e) {
    await log("error", `play 失败: ${(e && e.message) || e}`);
    return { urls: [], flag, header, parse: 1 };
  }
}

module.exports = { home, category, detail, search, play };
runner.run(module.exports);
