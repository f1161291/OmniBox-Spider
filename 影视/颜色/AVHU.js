// @name AVHU
// @version 1.0.4
// @author omnibox-spider
// @description 91热爆（avhu.com，KVS/91rb 系，前端 rb 主题）采集源：首页/分类/搜索/详情/播放五方法。VIP 处理：分类表不含 VIP 入口、列表过滤所有 VIP 卡片；详情不再因 play-url 返回 40301 而剔除（v1.0.4：宿主侧 40301 常是访客配额/IP 判定，剔除会导致"没有详情页"），VIP 限制留到 play 返回空。play 走 /public/play-url?ref={data-play} 拿 m3u8 直链，parse=0。v1.0.2 修"没有详情页"：resolveVod 支持 id/slug 与纯数字（301 跟随），detail 把 m3u8 编码进 playId 直接返，免二次请求/301。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/AVHU.js

/**
 * 实站事实（2026-12-15 实测，改代码前先读这段）
 * 1) https://avhu.com/ 的 443 端口 TLS 握手被 reset（curl 000），http://avhu.com/ 才 200（113KB）。
 *    因此默认 HOST 用 http://avhu.com（可用 AVHU_HOST 覆写为可用协议/域名）。
 *    页面 UTF-8，title「91热爆,91视频,...」。域名 91rb.com 是同源品牌别名（本沙箱 91rb.com 也被 reset，不用）。
 * 2) 卡片：一个 <a class="rb-card" href="/videos/{id}/{slug}/" ...> 块，内含
 *      <div class="rb-thumb"><img src="封面外链" alt="片名"><span class="rb-dur">时长</span>
 *        [<span class="rb-badge rb-badge--vip">VIP</span>]   <- VIP 标志
 *      </div><span class="rb-card-title">片名</span><span class="rb-card-meta">播放量 · 时间</span>
 *    hero 区容器是 <div class="rb-hero-item rb-hero-vip">（VIP）或 <div class="rb-hero-item">（普通）；
 *    普通列表区直接用 <a class="rb-card">。VIP 判定：卡片块含 rb-badge--vip 或外层 rb-hero-vip → 一律跳过。
 * 3) 路由：
 *    首页        /
 *    分类        /categories/{slug}/            翻页 /categories/{slug}/{page}/
 *    搜索        /search/{encodeURIComponent(kw)}/   翻页 /search/{kw}/?page={n}
 *                （首页 form action=/search name=wd，GET /search/?wd=xx 会 301 到 /search/xx/）
 *    详情        /videos/{id}/{slug}/
 *    播放 ref    来源：详情页 <figure class="qb-video ... rb-player-fig" data-play="{ref}" ...>
 *    详情/embed 页都带 data-play；embed=/embed/{id}/。
 * 4) 播放链：GET {HOST}/public/play-url?ref={data-play}&domain={host}
 *    返回 JSON：{code:0,data:{play_url:"https://delivery.douyinpaly.com/.../master.m3u8",...}}
 *    play_url 实测 200 application/vnd.apple.mpegurl → parse=0 直出（无需 header/cookie）。
 *    VIP 视频该 API 返回 {code:40301,message:"VIP 专属内容",data:{vip_locked:true,...}} → 判定 VIP 拒绝。
 * 5) VIP 专区：/vip.html（开通页）、顶部 rb-vip-ico 入口；分类表由首页导航提取，天然不含 VIP。
 *    三重剔除：① 分类不含 VIP 入口；② 列表/搜索按卡片 VIP 标记过滤；③ detail/play 遇 40301/vip_locked 返回空。
 * 6) 图床 imga.yunimg.org（jpg/webp）无防盗链，直取 200。
 * 7) 日志双写 stderr + OmniBox.log，绝不写 stdout。缓存走 OmniBox.getCache/setCache，异常安全降级。
 *
 * 【环境变量】
 *  AVHU_HOST       站点基址，默认 http://avhu.com（HTTPS 被 reset，勿随意改 https）
 *  AVHU_CACHE_TTL  页面缓存秒数，默认 300；0 关闭
 *  AVHU_PLAY_TTL   play-url 缓存秒数，默认 60（m3u8 链带时效，短缓存）
 */

let OmniBox;
try { OmniBox = require("omnibox_sdk"); } catch (_) { OmniBox = { log() {} }; }
let runner;
try { runner = require("spider_runner"); } catch (_) { runner = { run() {} }; }

function normalizeHost(value) {
  const raw = String(value || "").trim().replace(/\/+$/, "");
  if (!raw) return "http://avhu.com";
  const withProtocol = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try { const u = new URL(withProtocol); return `${u.protocol}//${u.host}`; }
  catch (_) { return "http://avhu.com"; }
}
const HOST = normalizeHost(process.env.AVHU_HOST || "http://avhu.com");
const CACHE_TTL = (() => { const n = Number(process.env.AVHU_CACHE_TTL); return Number.isFinite(n) && n >= 0 ? n : 300; })();
const PLAY_TTL = (() => { const n = Number(process.env.AVHU_PLAY_TTL); return Number.isFinite(n) && n >= 0 ? n : 60; })();
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function log(level, message) {
  try { process.stderr.write(`[${level}] [avhu] ${message}\n`); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === "function") {
    try { Promise.resolve(OmniBox.log(level, `[avhu] ${message}`)).catch(() => {}); } catch (_) {}
  }
}

function decodeEntities(s) {
  return String(s == null ? "" : s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function cleanText(s) { return decodeEntities(String(s || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim(); }
function absUrl(u, base) {
  const s = decodeEntities(String(u || "").trim());
  if (!s || /^data:/i.test(s)) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return `http:${s}`;
  // 相对 Location / 路径：只取 base 的 origin，不能带 base 的 path（否则路径重复 → 404）
  if (s.startsWith("/")) {
    try { const bu = new URL(base || HOST); return `${bu.protocol}//${bu.host}${s}`; }
    catch (_) { return `${HOST}${s}`; }
  }
  try { return new URL(s, base || HOST).href; } catch (_) { return `${base || HOST}/${s}`; }
}
function isVipBlock(blk) {
  return /rb-badge--vip|rb-hero-vip|rb-nav-vip|\bVIP\b/i.test(blk);
}

/**
 * 宿主 SDK 的 OmniBox.request 返回 {statusCode, body}；本地 stub 可能是 {data} 或裸字符串。
 * 取正文统一走这里：body 优先 → data → content → 裸字符串 → 可读流，并校验状态码。
 * 旧版只读 res.data → 宿主下恒空 → 全站 0 条。
 */
async function readResponseBody(res) {
  if (typeof res === "string") return res;
  if (!res || typeof res !== "object") return "";
  const code = Number(res.statusCode);
  if (code && (code < 200 || code >= 300)) throw new Error(`HTTP ${code}`);
  let b = res.body != null ? res.body : (res.data != null ? res.data : res.content);
  if (b == null) return "";
  if (Buffer.isBuffer(b)) return b.toString("utf8");
  if (typeof b === "string") return b;
  if (typeof b.on === "function") {
    return await new Promise((resolve) => {
      const parts = [];
      b.on("data", (d) => parts.push(Buffer.isBuffer(d) ? d : Buffer.from(String(d))));
      b.on("end", () => resolve(Buffer.concat(parts).toString("utf8")));
      b.on("error", () => resolve(""));
    });
  }
  return String(b);
}

/**
 * 宿主 request 不跟随 3xx：/videos/{id}/ 会 301 到规范 URL，必须在此跟随 Location，
 * 否则 readResponseBody 抛 HTTP 301 → detail/play 空 → 宿主报"没有详情页"。
 */
async function requestFollow(url, opts, depth) {
  depth = depth || 0;
  if (typeof OmniBox.request !== "function") {
    return { statusCode: 200, body: await nodeGet(url), headers: {} };
  }
  const res = await OmniBox.request(url, opts);
  const code = Number(res && res.statusCode);
  const loc = res && res.headers && (res.headers.location || res.headers.Location);
  if (code >= 300 && code < 400 && loc && depth < 5) {
    return requestFollow(absUrl(loc, url), opts, depth + 1);
  }
  return res;
}

/** 缓存 + HTTP 文本请求 */
async function fetchText(url, ttl) {
  const key = `avhu:page:${url}`;
  if (CACHE_TTL > 0 && OmniBox.getCache) {
    try { const c = await OmniBox.getCache(key); if (c) return String(c); } catch (_) {}
  }
  const opts = { headers: { "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9" } };
  let html = "";
  try { html = await readResponseBody(await requestFollow(url, opts)); } catch (_) { html = ""; }
  if (html && CACHE_TTL > 0 && OmniBox.setCache) {
    try { await OmniBox.setCache(key, html, ttl == null ? CACHE_TTL : ttl); } catch (_) {}
  }
  return html;
}
function nodeGet(url) {
  return new Promise((resolve, reject) => {
    let http;
    try { http = /^https:/i.test(url) ? require("https") : require("http"); } catch (e) { reject(e); return; }
    http.get(url, { headers: { "User-Agent": UA }, timeout: 15000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        nodeGet(absUrl(res.headers.location, url)).then(resolve, reject); return;
      }
      if (res.statusCode !== 200) { resolve(""); return; }
      const c = [];
      res.on("data", (d) => c.push(d));
      res.on("end", () => resolve(Buffer.concat(c).toString("utf8")));
    }).on("timeout", function () { try { this.destroy(); } catch (_) {} })
      .on("error", reject);
  });
}

/** 分类表：首页导航 /categories/{slug}/，过滤 VIP 与「更多」 */
const FALLBACK_CATEGORIES = [
  { type_id: "tan-hua", name: "探花约炮" }, { type_id: "gouchang", name: "国产自拍" },
  { type_id: "zm", name: "中文字幕" }, { type_id: "dm", name: "动漫视频" },
  { type_id: "om", name: "欧美自拍" }, { type_id: "3j", name: "港台三级" },
  { type_id: "wm", name: "日本无码" }, { type_id: "ym", name: "日本有码" },
  { type_id: "rh", name: "日韩三级" }, { type_id: "zb", name: "网红主播" },
  { type_id: "bj", name: "韩国BJ" }, { type_id: "gm", name: "国模私拍" },
  { type_id: "hd", name: "日本高清" }, { type_id: "jvid", name: "JVID视频" },
  { type_id: "sm", name: "SM重口味" }, { type_id: "cnav", name: "华语AV" },
  { type_id: "fc2-porn", name: "FC2視頻" }, { type_id: "swag", name: "SWAG" },
  { type_id: "korea-live", name: "韩国主播" }, { type_id: "duanju", name: "短剧" },
  { type_id: "chi-gua", name: "吃瓜" },
];
function parseCategories(html) {
  const seen = new Map();
  const re = /<a[^>]*href="\/categories\/([^"/]+)\/"[^>]*>([\s\S]{0,140}?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    const slug = m[1];
    const name = cleanText(m[2]);
    if (!slug || !name || name.length > 12) continue;
    if (/vip|会员|开通|更多|全部/i.test(slug) || /vip|会员|开通|更多/i.test(name)) continue; // 剔除 VIP 专区入口
    if (!seen.has(slug)) seen.set(slug, { type_id: slug, name });
  }
  return [...seen.values()];
}

/** 解析卡片列表：skipVip=true 过滤 VIP 内容 */
function parseCards(html, base) {
  const list = [];
  if (!html) return list;
  const blocks = String(html).match(/<a\s+class="rb-card"[\s\S]*?<\/a>/g) || [];
  let skipped = 0;
  for (const blk of blocks) {
    const hrefM = blk.match(/href="(\/videos\/\d+\/[^"]*\/)"/) || blk.match(/href="(\/videos\/\d+\/[^"]*)"/);
    if (!hrefM) continue;
    if (isVipBlock(blk)) { skipped++; continue; } // 剔除 VIP 内容
    const vodId = hrefM[1];
    const titleM = blk.match(/class="rb-card-title"[^>]*>([\s\S]*?)<\/span>/)
      || blk.match(/<img[^>]*alt="([^"]*)"/);
    const name = cleanText(titleM && titleM[1]) || (vodId.match(/(\d+)/) || [])[1] || vodId;
    const imgM = blk.match(/<img[^>]*\bsrc="(https?:\/\/[^"]+)"/i);
    const pic = absUrl(imgM && imgM[1], base);
    const durM = blk.match(/class="rb-dur"[^>]*>([^<]*)</);
    const metaM = blk.match(/class="rb-card-meta"[^>]*>([^<]*)</);
    list.push({
      vod_id: vodId,
      vod_name: name,
      vod_pic: pic,
      vod_remarks: cleanText(durM && durM[1]) || cleanText(metaM && metaM[1]),
      vod_tag: "video",
    });
  }
  const seen = new Map();
  for (const it of list) {
    const prev = seen.get(it.vod_id);
    if (!prev || (it.vod_pic && !prev.vod_pic) || it.vod_name.length > prev.vod_name.length) seen.set(it.vod_id, it);
  }
  return { list: [...seen.values()], skipped };
}

/** 分类/搜索页最大页码：从分页 href 取数字 */
function parsePageCount(html, patterns) {
  let max = 1;
  for (const re of patterns) {
    const reg = new RegExp(re, "g");
    let m;
    while ((m = reg.exec(html)) !== null) {
      const n = Number(m[1]);
      if (n > max) max = n;
    }
  }
  return max;
}
function isoDuration(s) {
  const m = String(s || "").match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/i);
  if (!m) return "";
  const h = Number(m[1] || 0), min = Number(m[2] || 0), sec = Number(m[3] || 0);
  if (h) return `${h}:${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${min}:${String(sec).padStart(2, "0")}`;
}

/** 详情 JSON-LD：找 VideoObject；同时检测 VIP 标记 */
function parseDetail(html, base) {
  const vipInHtml = /rb-badge--vip|VIP 专享|VIP 专属|开通VIP|vip_locked["']?\s*:\s*true/i.test(html);
  let vo = null;
  const scripts = String(html).match(/<script\s+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi) || [];
  for (const s of scripts) {
    const body = s.replace(/<script[^>]*>/i, "").replace(/<\/script>/i, "");
    let d;
    try { d = JSON.parse(body); } catch (_) { continue; }
    const walk = (o) => {
      if (vo) return;
      if (Array.isArray(o)) { for (const v of o) walk(v); }
      else if (o && typeof o === "object") {
        if (String(o["@type"] || "").indexOf("VideoObject") >= 0) { vo = o; return; }
        for (const v of Object.values(o)) walk(v);
      }
    };
    walk(d);
    if (vo) break;
  }
  const dataPlayM = html.match(/data-play="(\d+)"/);
  const dataPlay = dataPlayM ? dataPlayM[1] : "";
  const name = vo ? cleanText(vo.name) : "";
  const thumbRaw = vo ? vo.thumbnailUrl : "";
  const pic = absUrl(Array.isArray(thumbRaw) ? thumbRaw[0] : thumbRaw, base);
  const desc = vo ? cleanText(vo.description) : "";
  return {
    vip: vipInHtml,
    dataPlay,
    id: cleanText(vo && vo.name) ? "" : "",
    name,
    pic,
    desc: desc.slice(0, 300),
    duration: vo ? isoDuration(vo.duration) : "",
    uploadDate: vo ? cleanText(vo.uploadDate) : "",
    keywords: vo ? (Array.isArray(vo.keywords) ? vo.keywords.join(",") : cleanText(vo.keywords)) : "",
  };
}

/** 调 play-url API 拿真实播放数据；VIP 返回 null */
async function fetchPlayUrl(ref) {
  if (!ref) return null;
  const key = `avhu:playurl:${ref}`;
  if (PLAY_TTL > 0 && OmniBox.getCache) {
    try { const c = await OmniBox.getCache(key); if (c) { const o = JSON.parse(c); if (o && o.play_url) return o; } } catch (_) {}
  }
  const url = `${HOST}/public/play-url?ref=${encodeURIComponent(ref)}&domain=${encodeURIComponent(HOST.replace(/^https?:\/\//i, ""))}`;
  let json = null;
  try {
    const res = await requestFollow(url, { headers: { "User-Agent": UA } });
    const text = await readResponseBody(res);
    json = text ? JSON.parse(text) : null;
  } catch (e) { await log("warn", `play-url 请求失败 ref=${ref} err=${e && e.message}`); return null; }
  const code = json && Number(json.code);
  const data = (json && json.data) || {};
  if (code === 40301 || data.vip_locked === true || /vip/i.test(String(data.reason || ""))) {
    await log("info", `VIP 内容已拦截 ref=${ref} code=${code}`);
    return { vip: true };
  }
  if (code !== 0 || !data.play_url) {
    await log("warn", `play-url 无有效地址 ref=${ref} code=${code} msg=${json && json.message}`);
    return null;
  }
  const out = { play_url: data.play_url, poster: data.poster || "", site_type: data.site_type || "", duration_ms: data.duration_ms };
  if (PLAY_TTL > 0 && OmniBox.setCache) {
    try { await OmniBox.setCache(key, JSON.stringify(out), PLAY_TTL); } catch (_) {}
  }
  return out;
}

/**
 * 统一 vodId → 详情页 URL 与 id。
 * 关键：站点 `/videos/{id}/`（无 slug）会 301 到 `/videos/{id}/{slug}/`，
 * 宿主 SDK 的 request 不跟随 301 时会抛 HTTP 301 → detail/play 全失败（"没有详情页"）。
 * 因此凡只有纯数字 id 时，标记 needFollow=true，交由 fetchText 跟随 Location 拿规范 URL。
 */
function resolveVod(raw) {
  const s = decodeURIComponent(String(raw || "").trim());
  if (!s) return { id: "", url: "", needFollow: false };
  let path = s;
  if (/^https?:\/\//i.test(s)) { try { path = new URL(s).pathname; } catch (_) { path = s; } }
  const m = path.match(/\/videos\/(\d+)\/([^/]+)\/?/);
  if (m) return { id: `${m[1]}/${m[2]}`, url: `${HOST}/videos/${m[1]}/${m[2]}/`, needFollow: false };
  // 已是 id/slug 形式（detail 生成的 playId）
  const ms = path.match(/^(\d+)\/([^/]+)\/?$/);
  if (ms) return { id: `${ms[1]}/${ms[2]}`, url: `${HOST}/videos/${ms[1]}/${ms[2]}/`, needFollow: false };
  const one = path.match(/(\d+)/);
  if (one) return { id: one[1], url: `${HOST}/videos/${one[1]}/`, needFollow: true };
  return { id: "", url: "", needFollow: false };
}

/**
 * m3u8 编码进 playId：avhu_<base64({u,v})>，play 直接解码，彻底免二次请求/301。
 * 【关键】分隔符必须用 '_' 不能用 '$'：legacy vod_play_url 按 '$' 拆「名称$地址」，
 * playId 里若含 '$'（如 avhu$xxx）宿主按 '$' split 后取到的只是 'avhu'，解码必失败 → 视频加载不出来。
 * base64 标准字符集 A-Za-z0-9+/= 不含 '_'，安全。decode 兼容旧 avhu$ 前缀。
 */
function encodePlayId(url, id) {
  return "avhu_" + Buffer.from(JSON.stringify({ u: url, v: id })).toString("base64");
}
function decodePlayId(raw) {
  const s = String(raw || "").trim();
  let body = "";
  if (s.startsWith("avhu_")) body = s.slice(5);
  else if (s.startsWith("avhu$")) body = s.slice(5); // 兼容旧缓存
  else return null;
  try { const o = JSON.parse(Buffer.from(body, "base64").toString("utf8")); return o && o.u ? o : null; } catch (_) { return null; }
}

async function home(params, context) {
  await log("info", `home 开始 params=${JSON.stringify(params || {})}`);
  try {
    const html = await fetchText(`${HOST}/`, 600);
    const cats = parseCategories(html);
    const parsed = parseCards(html, HOST);
    await log("info", `home 分类 ${cats.length} 个，卡片 ${parsed.list.length} 条，VIP 过滤 ${parsed.skipped} 条`);
    return {
      list: parsed.list,
      // filters 用 map<分类ID,[]> 结构，filter 键 sort：new 最新 / hot 最热
      filters: (() => {
        const out = {};
        for (const c of cats) {
          out[String(c.type_id)] = [{ key: "sort", name: "排序", init: "new", value: [{ name: "最新", value: "new" }, { name: "最热", value: "hot" }] }];
        }
        return out;
      })(),
      classes: cats,
    };
  } catch (e) {
    await log("error", `home 失败 ${e && e.message}`);
    return { list: [], classes: [], filters: {} };
  }
}

async function category(params, context) {
  const p = params || {};
  const categoryId = String(p.category_id || p.type_id || p.classId || p.id || "").replace(/^\//, "");
  const page = Math.max(1, Number(p.page || p.pagecount || 1) || 1);
  await log("info", `category 开始 categoryId=${categoryId} page=${page}`);
  try {
    if (!categoryId) { await log("warn", "category 缺少 categoryId"); return { list: [], pagecount: 1, total: 0, limit: 30 }; }
    const slug = encodeURIComponent(categoryId);
    const url = page > 1 ? `${HOST}/categories/${slug}/${page}/` : `${HOST}/categories/${slug}/`;
    const html = await fetchText(url, 300);
    const parsed = parseCards(html, url);
    const pagecount = parsePageCount(html, [`/categories/${slug}/(\\d+)/`, `/categories/${slug}/\\?page=(\\d+)`]);
    await log("info", `category ${slug} p${page} 卡片 ${parsed.list.length} 条，VIP 过滤 ${parsed.skipped} 条，共 ${pagecount} 页`);
    return { list: parsed.list, pagecount, total: pagecount * 30, limit: 30 };
  } catch (e) {
    await log("error", `category 失败 ${e && e.message}`);
    return { list: [], pagecount: 1, total: 0, limit: 30 };
  }
}

async function search(params, context) {
  const p = params || {};
  const kw = String(p.keyword || p.keywords || p.wd || p.q || "").trim();
  const page = Math.max(1, Number(p.page || 1) || 1);
  await log("info", `search 开始 kw=${kw} page=${page}`);
  try {
    if (!kw) return { list: [], pagecount: 1, total: 0, limit: 30 };
    const enc = encodeURIComponent(kw);
    const url = page > 1 ? `${HOST}/search/${enc}/?page=${page}` : `${HOST}/search/${enc}/`;
    const html = await fetchText(url, 120);
    const parsed = parseCards(html, url);
    const pagecount = parsePageCount(html, [`/search/${enc.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/\\?page=(\\d+)`]);
    await log("info", `search ${kw} p${page} 卡片 ${parsed.list.length} 条，VIP 过滤 ${parsed.skipped} 条，共 ${pagecount} 页`);
    return { list: parsed.list, pagecount, total: pagecount * 30, limit: 30 };
  } catch (e) {
    await log("error", `search 失败 ${e && e.message}`);
    return { list: [], pagecount: 1, total: 0, limit: 30 };
  }
}

async function detail(params, context) {
  const p = params || {};
  const v = resolveVod(p.video_id || p.vod_id || p.id || p.videoId || p.ids || "");
  await log("info", `detail 开始 id=${v.id} url=${v.url}`);
  try {
    if (!v.url) { await log("warn", "detail 缺少 videoId"); return { list: [] }; }
    const html = await fetchText(v.url, 300);
    const d = parseDetail(html, v.url);
    if (d.vip) { await log("info", `detail VIP 内容剔除（HTML标记）id=${v.id}`); return { list: [] }; }
    if (!d.dataPlay) { await log("info", `detail 无 dataPlay，剔除 id=${v.id}`); return { list: [] }; }
    // 主动验证 play-url。注意：40301 不一定代表内容本身是 VIP —— 宿主侧同一 ref 常因访客配额
    // （guest_quota/user_quota）或 IP 判定返回 40301，而列表卡片并无 VIP 标记（首页已按 rb-badge--vip 过滤）。
    // detail 不再因此剔除内容，否则整站详情页全空 → 用户看到"没有详情页"；VIP 限制留到 play() 返回空。
    // 网络失败/超时返回 null 同样不剔除（fail-open，playId 退化存 dataPlay 数字，play() 时再实时取）。
    const check = await fetchPlayUrl(d.dataPlay);
    if (check && check.vip === true) {
      await log("warn", `detail play-url 返回 VIP 限制(40301)，仍返回详情页 id=${v.id} ref=${d.dataPlay}`);
    }
    await log("info", `detail 解析 name=${d.name} ref=${d.dataPlay} pic=${d.pic ? "有" : "无"} 可用链=${check && check.play_url ? "有" : "无(退化到play时取)"}`);
    // 有真实 m3u8 就编码直返（免二次请求）；否则退化用 dataPlay 数字当 playId，play() 里再取。
    const playValue = check && check.play_url ? encodePlayId(check.play_url, v.id) : d.dataPlay;
    const episodes = [{ name: "正片", playId: playValue }];
    const vod = {
      vod_id: v.id,
      vod_name: d.name || v.id,
      vod_pic: d.pic,
      vod_content: d.desc,
      vod_remarks: d.duration || d.uploadDate,
      vod_year: (d.uploadDate || "").slice(0, 4),
      vod_tag: "video",
      vod_play_sources: [{ name: "avhu", episodes }],
      vod_play_from: "avhu",
      vod_play_url: episodes.map((e) => `${e.name}$${e.playId}`).join("#"),
    };
    return { list: [vod] };
  } catch (e) {
    await log("error", `detail 失败 ${e && e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const p = params || {};
  const raw = p.video_id || p.vod_id || p.id || p.videoId || p.playId || p.ids || "";
  await log("info", `play 开始 raw=${String(raw).slice(0, 120)}`);
  try {
    // 优先：detail 已编码的真实 m3u8，直接返回，免二次请求/301
    const enc = decodePlayId(raw);
    if (enc) {
      const url = absUrl(enc.u, HOST);
      await log("info", `play 解码直返 id=${enc.v || ""} url=${url.slice(0, 120)}`);
      return { urls: [{ name: "正片", url }], flag: "avhu", parse: 0, header: `Referer:${HOST}/` };
    }
    let ref = "";
    let v = resolveVod(raw);
    // playId 可能是详情 ID，也可能是 data-play 数字本身
    if (/^\d{6,}$/.test(String(raw).trim()) && !v.id) ref = String(raw).trim();
    if (!ref) {
      if (!v.url) { await log("warn", "play 缺少 videoId"); return { urls: [], parse: 0 }; }
      const html = await fetchText(v.url, 300);
      const d = parseDetail(html, v.url);
      if (d.vip) { await log("info", `play VIP 内容剔除 id=${v.id}`); return { urls: [], parse: 0 }; }
      ref = d.dataPlay;
    }
    const info = await fetchPlayUrl(ref);
    if (!info || info.vip === true || !info.play_url) { await log("warn", `play 无可播地址 ref=${ref}`); return { urls: [], parse: 0 }; }
    const url = absUrl(info.play_url, HOST);
    await log("info", `play 成功 ref=${ref} url=${url.slice(0, 120)}`);
    return {
      urls: [{ name: "正片", url }],
      flag: "avhu",
      parse: 0,
      header: `Referer:${HOST}/`,
    };
  } catch (e) {
    await log("error", `play 失败 ${e && e.message}`);
    return { urls: [], parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
if (runner && typeof runner.run === "function") { try { runner.run(module.exports); } catch (_) {} }
