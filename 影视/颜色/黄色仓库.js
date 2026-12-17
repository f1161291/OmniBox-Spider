// @name 黄色仓库
// @version 1.0.0
// @author omnibox-spider
// @description 黄色仓库（hscangku.com 发布页 → 落地 444.015hsck.cc，苹果CMS 伪装自定义路由）采集源：首页/分类/搜索/详情/播放五方法。详情 JS 下发 AK 密钥，POST /static/count.php 拿 base64 播放地址，解码得 m3u8 直链（parse=0）。
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/影视/颜色/黄色仓库.js
// @dependencies http, https, zlib, crypto

/**
 * ============ 黄色仓库（hscangku.com）OmniBox 采集源 ============
 * 【站点事实（2026-12-17 实测）】
 *  1) 入口 http://hscangku.com/ （HTTPS 被 RST）返回 423B JS 跳转页：
 *     https://32d233.com:8899/?u=<当前URL>&p=<path>  →  302 到落地站 https://444.015hsck.cc/
 *     落地站为苹果CMS 伪装 + 自定义路由，stui 模板，UTF-8，无 CF。
 *  2) 路由：
 *     首页      /
 *     分类      /vodtype/{id}.html  翻页 /vodtype/{id}-{page}.html（末页如 1-5154）
 *     搜索      /vodsearch/-------------.html?wd={encodeURIComponent(kw)}
 *     详情/播放 /v5/{id}-{sid}-{nid}.html
 *  3) 卡片：<a class="stui-vodlist__thumb lazyload" href="/v5/{id}-{sid}-{nid}.html"
 *           data-original="{封面}"><span class="pic-text text-right">{时长}</span>
 *           <h4 class="title"><a href="...">{片名}</a>
 *     注意：首页混大量 target="blank" 站外广告卡片，必须跳过（只收 href 以 /v5/ 开头的站内卡片）。
 *     封面图床 23.225.11.173:8443（.jpg），无防盗链。
 *  4) 播放（关键）：详情页内 JS 含 AK='<48位hex>'（绑定视频 id，稳定）；
 *     POST /static/count.php  application/x-www-form-urlencoded
 *       body: id={id}&sid={sid}&nid={nid}&tk={AK}&g=1&x={手势X}&y={手势Y}&dt={毫秒}
 *             &sw={屏宽}&sh={屏高}&tz={时区}&t={Date.now()}
 *       header: Referer={详情页URL}, X-Requested-With: XMLHttpRequest
 *     返回 {"ok":true,"u":"base64(...)"}；base64 解码即 m3u8 直链。
 *     m3u8 实测 https://t36.cdn2020.com/.../index.m3u8 → 200，相对 ts，无 AES 加密。
 *  5) 日志双写 stderr + OmniBox.log，绝不写 stdout。
 *
 * 【环境变量】
 *  HSC_HOST       落地站基址，默认 https://444.015hsck.cc
 *  HSC_ENTRY      发布页入口，默认 http://hscangku.com
 *  HSC_CACHE_TTL  页面缓存秒数，默认 300；0 关闭
 *  HSC_TIMEOUT    单请求超时毫秒，默认 15000
 */

let OmniBox;
try { OmniBox = require("omnibox_sdk"); } catch (_) { OmniBox = { log() {} }; }
let runner;
try { runner = require("spider_runner"); } catch (_) { runner = { run() {} }; }
const http = require("http");
const https = require("https");
const zlib = require("zlib");

const PREFIX = "[hsc]";
const HOST = String(process.env.HSC_HOST || "https://444.015hsck.cc").trim().replace(/\/+$/, "");
const ENTRY = String(process.env.HSC_ENTRY || "http://hscangku.com").trim().replace(/\/+$/, "");
const CACHE_TTL = (() => { const n = Number(process.env.HSC_CACHE_TTL); return Number.isFinite(n) && n >= 0 ? n : 300; })();
const TIMEOUT = Math.max(5000, Number(process.env.HSC_TIMEOUT || 15000) || 15000);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

async function log(level, message) {
  const line = `${PREFIX} ${message}`;
  try { process.stderr.write(`[${level}] ${line}\n`); } catch (_) {}
  if (OmniBox && typeof OmniBox.log === "function") {
    try { Promise.resolve(OmniBox.log(level, line)).catch(() => {}); } catch (_) {}
  }
}

function decodeEntities(s) {
  return String(s == null ? "" : s)
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}
function clean(s) { return decodeEntities(String(s || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim(); }
function absUrl(u, base) {
  const s = String(u || "").trim();
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (s.startsWith("//")) return `https:${s}`;
  if (s.startsWith("/")) return `${base || HOST}${s}`;
  try { return new URL(s, base || HOST).href; } catch (_) { return `${base || HOST}/${s}`; }
}

/** 带重试的请求：落地站 CDN 节点间歇 RST，瞬断自动重试 */
async function requestRetry(urlStr, opts = {}, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await rawRequest(urlStr, opts);
      if (r && r.status && r.status >= 200 && r.status < 600) return r;
      last = new Error(`HTTP ${r && r.status}`);
    } catch (e) { last = e; }
    if (i < tries - 1) await new Promise(res => setTimeout(res, 400 * (i + 1)));
  }
  throw last;
}

/** 原生 HTTP(S) 请求（跟随 3xx，解压 gzip/deflate/br），返回 {status, body:Buffer, headers, url} */
function rawRequest(urlStr, opts = {}, redirect = 0) {
  return new Promise((resolve, reject) => {
    if (redirect > 5) return reject(new Error("重定向过多"));
    let u;
    try { u = new URL(urlStr); } catch (e) { return reject(e); }
    const client = u.protocol === "https:" ? https : http;
    const headers = Object.assign({
      "User-Agent": UA, "Accept-Language": "zh-CN,zh;q=0.9",
      "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Encoding": "gzip, deflate",
    }, opts.headers || {});
    const req = client.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search, method: opts.method || "GET", headers, timeout: TIMEOUT,
      rejectUnauthorized: false,
    }, (res) => {
      const code = res.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(code) && res.headers.location) {
        res.resume();
        const next = new URL(res.headers.location, u.href).href;
        return resolve(rawRequest(next, opts, redirect + 1));
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        let raw = Buffer.concat(chunks);
        const enc = (res.headers["content-encoding"] || "").toLowerCase();
        const finish = (buf) => resolve({ status: code, body: buf, headers: res.headers, url: u.href });
        if (enc === "gzip") zlib.gunzip(raw, (e, x) => finish(e ? raw : x));
        else if (enc === "deflate") zlib.inflate(raw, (e, x) => finish(e ? raw : x));
        else if (enc === "br" && zlib.brotliDecompress) zlib.brotliDecompress(raw, (e, x) => finish(e ? raw : x));
        else finish(raw);
      });
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("请求超时")));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/** 解析落地站：从发布页入口跟到真正的落地域名（带缓存） */
let resolvedHost = HOST;
let resolvedAt = 0;
async function ensureHost() {
  if (process.env.HSC_HOST) return HOST; // 显式配置直接用
  if (resolvedHost && Date.now() - resolvedAt < 6 * 3600 * 1000) return resolvedHost;
  try {
    const r = await requestRetry(ENTRY + "/", {}, 2);
    let final = HOST; // 默认落地站；分发失败时兜底这里，绝不回退到入口域名
    // 入口是 JS 跳转页：<script> 里 strU="https://32dXXX.com:8899/?u="+location+"&p="+pathname
    // 提取完整的分发 URL（含 ?u=...&p=...），rawRequest 会跟随 302 到真正落地站
    const body = (r.body || Buffer.alloc(0)).toString("utf8");
    const dm = body.match(/strU\s*=\s*"([^"]+)"/) || body.match(/(https?:\/\/[^"'\s]+:8899\/\?u=[^"'\s]+)/);
    if (dm) {
      const uVal = encodeURIComponent(ENTRY + "/");
      const pVal = encodeURIComponent("/");
      let dispatch = dm[1]
        .replace(/"\s*\+\s*window\.location\+.*$/, "")  // 去掉 JS 拼接尾巴
        .replace(/"\s*\+\s*window\.location\.pathname.*$/, "")
        .replace(/\+\s*window\.location(\.pathname)?\s*\+\s*window\.location\.search.*$/, "");
      // 若提取到的只是前缀（以 ?u= 结尾或含未闭合拼接），补全参数
      if (dispatch.indexOf("?u=") >= 0 && !/[?&]u=[^&]+/.test(dispatch)) dispatch += uVal;
      if (dispatch.indexOf("&p=") >= 0 && !/[?&]p=[^&]+/.test(dispatch)) dispatch += "&p=" + pVal;
      try {
        const r2 = await rawRequest(dispatch, {}, 0);
        const u2 = new URL(r2.url || dispatch);
        // 若停在 :8899 跳板，尝试用 Location 再跟一次
        if (/:8899/.test(u2.port) || /32d\d+\.com/.test(u2.hostname)) {
          const loc = r2.headers && r2.headers.location;
          if (loc) final = new URL(loc, dispatch).href;
        } else {
          final = r2.url || final;
        }
      } catch (e) {
        // 分发 URL 请求失败，看响应头 Location 兜底
        await log("warn", `分发请求异常: ${e.message}`);
      }
    }
    const u = new URL(final);
    if (/^https?:$/.test(u.protocol) && u.hostname && !/:8899/.test(u.port)) {
      resolvedHost = `${u.protocol}//${u.host}`;
      resolvedAt = Date.now();
      await log("info", `落地站解析: ${ENTRY} → ${resolvedHost}`);
    }
  } catch (e) {
    await log("warn", `落地站解析失败，用默认 ${HOST}: ${e.message}`);
    resolvedHost = HOST;
  }
  return resolvedHost;
}

async function fetchHtml(path, ttl) {
  const key = `hsc:page:${path}`;
  if (CACHE_TTL > 0 && OmniBox.getCache) {
    try { const c = await OmniBox.getCache(key); if (c) return String(c); } catch (_) {}
  }
  const base = await ensureHost();
  const r = await requestRetry(absUrl(path, base), {});
  const html = (r.body || Buffer.alloc(0)).toString("utf8");
  if (r.status !== 200) throw new Error(`HTTP ${r.status} @ ${path}`);
  if (html && CACHE_TTL > 0 && OmniBox.setCache) {
    try { await OmniBox.setCache(key, html, ttl == null ? CACHE_TTL : ttl); } catch (_) {}
  }
  return html;
}

const CATEGORIES = [
  { type_id: "1", type_name: "日韩AV" }, { type_id: "2", type_name: "国产系列" },
  { type_id: "3", type_name: "欧美" }, { type_id: "4", type_name: "成人动漫" },
  { type_id: "7", type_name: "96812日本有码" }, { type_id: "8", type_name: "5113无码中文字幕" },
  { type_id: "9", type_name: "36184有码中文字幕" }, { type_id: "10", type_name: "22011日本无码" },
  { type_id: "15", type_name: "48401国产视频" }, { type_id: "21", type_name: "47291欧美高清" },
  { type_id: "22", type_name: "261动漫剧情" }, { type_id: "26", type_name: "46029骑兵破解" },
];

/** 从首页解析卡片：只收 href 以 /v5/ 开头的站内卡片，跳过 target=blank 站外广告 */
function parseCards(html) {
  const list = [];
  const re = /<a[^>]*class="[^"]*stui-vodlist__thumb[^"]*"[^>]*href="([^"]+)"([^>]*)>([\s\S]{0,400}?)<\/a>/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    let href = m[1], attrs = m[2], inner = m[3];
    if (/\btarget\s*=\s*["']?_blank/i.test(attrs)) continue; // 站外广告
    href = decodeEntities(href).trim();
    if (!/^\/v\/?\d+-\d+-\d+\.html/i.test(href) && !/^\/v5\/\d+-\d+-\d+\.html/i.test(href)) continue;
    const imgM = m[0].match(/data-original="([^"]+)"|src="([^"]+)"/);
    const pic = imgM ? decodeEntities(imgM[1] || imgM[2] || "") : "";
    const durM = inner.match(/pic-text[^>]*>([^<]+)</);
    const dur = durM ? clean(durM[1]) : "";
    // 片名取 thumb 之后同级 h4.title 里的 a
    let name = "";
    const tail = html.slice(re.lastIndex, re.lastIndex + 500);
    const nm = tail.match(/<h4[^>]*class="title"[^>]*>\s*<a[^>]*>([\s\S]*?)<\/a>/);
    if (nm) name = clean(nm[1]);
    if (!name) name = clean((inner.match(/title="([^"]+)"/) || [])[1] || "");
    if (!name) name = href;
    list.push({ href, pic, dur, name });
  }
  return list;
}

function toVod(card) {
  const idm = card.href.match(/\/v5?\/(\d+-\d+-\d+)\.html/i);
  const vid = idm ? idm[1] : card.href;
  return {
    vod_id: vid,
    vod_name: card.name,
    vod_pic: card.pic,
    vod_remarks: card.dur,
  };
}

function parsePageCount(html, curPage) {
  let max = curPage;
  const re = /\/vodtype\/\d+-(\d+)\.html/g;
  let m;
  while ((m = re.exec(html)) !== null) { const n = Number(m[1]); if (n > max) max = n; }
  return max;
}

/** 详情 + 播放：解析 AK，POST count.php 拿 m3u8 */
async function resolvePlay(vid) {
  const base = await ensureHost();
  const detailUrl = `${base}/v5/${vid}.html`;
  const html = await fetchHtml(`/v5/${vid}.html`, 120);
  const akM = html.match(/AK\s*=\s*'([0-9a-f]+)'/i);
  const idParts = String(vid).split("-");
  if (!akM || idParts.length < 3) throw new Error("详情缺少 AK 或非标准 v5 链接");
  const ak = akM[1];
  const body = [
    `id=${encodeURIComponent(idParts[0])}`, `sid=${encodeURIComponent(idParts[1])}`, `nid=${encodeURIComponent(idParts[2])}`,
    `tk=${encodeURIComponent(ak)}`, "g=1", `x=${640 + Math.floor(Math.random()*100)}`, `y=${360 + Math.floor(Math.random()*100)}`,
    `dt=${100 + Math.floor(Math.random()*900)}`, `sw=${1920}`, `sh=${1080}`, `tz=${-new Date().getTimezoneOffset()}`,
    `t=${Date.now()}`,
  ].join("&");
  const r = await requestRetry(`${base}/static/count.php`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
      "Referer": detailUrl,
      "Origin": base,
    },
    body,
  }, 4);
  const txt = (r.body || Buffer.alloc(0)).toString("utf8").trim();
  let j;
  try { j = JSON.parse(txt); } catch (_) { throw new Error(`count.php 非 JSON: ${txt.slice(0, 80)}`); }
  if (!j || !j.ok || !j.u) throw new Error(`count.php 拒绝: ${txt.slice(0, 80)}`);
  let m3u8;
  try { m3u8 = Buffer.from(j.u, "base64").toString("utf8"); } catch (_) { throw new Error("播放地址 base64 解码失败"); }
  if (!/^https?:\/\//i.test(m3u8)) m3u8 = absUrl(m3u8, base);
  return { m3u8, html };
}

async function home(params, context) {
  await log("info", `home 入口 from=${(context && context.from) || "web"}`);
  try {
    const html = await fetchHtml("/", 300);
    const cards = parseCards(html).map(toVod);
    await log("info", `home 返回 class=${CATEGORIES.length} list=${cards.length}`);
    return { class: CATEGORIES, list: cards, filters: {} };
  } catch (e) {
    await log("error", `home 失败: ${e.message}`);
    return { class: [], list: [] };
  }
}

async function category(params, context) {
  const cid = String((params && (params.categoryId ?? params.type_id ?? params.t ?? params.id)) || "").trim();
  const page = Math.max(1, Number((params && (params.page ?? params.pg)) || 1) || 1);
  await log("info", `category 入口 cid=${cid} page=${page}`);
  if (!cid) return { page: 1, pagecount: 0, total: 0, list: [] };
  try {
    const path = page <= 1 ? `/vodtype/${cid}.html` : `/vodtype/${cid}-${page}.html`;
    const html = await fetchHtml(path, 300);
    const cards = parseCards(html).map(toVod);
    const pagecount = parsePageCount(html, page);
    await log("info", `category 返回 cid=${cid} page=${page} list=${cards.length} pagecount=${pagecount}`);
    return { page, pagecount, total: pagecount * 40, limit: 40, list: cards };
  } catch (e) {
    await log("error", `category 失败: ${e.message}`);
    return { page, pagecount: 0, total: 0, list: [] };
  }
}

async function search(params, context) {
  const kw = String((params && (params.keyword ?? params.wd ?? params.kw ?? params.search)) || "").trim();
  const page = Math.max(1, Number((params && (params.page ?? params.pg)) || 1) || 1);
  await log("info", `search 入口 kw=${kw} page=${page}`);
  if (!kw) return { page: 1, pagecount: 0, total: 0, list: [] };
  try {
    const path = `/vodsearch/-------------.html?wd=${encodeURIComponent(kw)}${page > 1 ? `&page=${page}` : ""}`;
    const html = await fetchHtml(path, 120);
    const cards = parseCards(html).map(toVod);
    await log("info", `search 返回 kw=${kw} list=${cards.length}`);
    return { page, pagecount: cards.length ? page + 1 : page, total: cards.length, list: cards };
  } catch (e) {
    await log("error", `search 失败: ${e.message}`);
    return { page: 1, pagecount: 0, total: 0, list: [] };
  }
}

async function detail(params, context) {
  const vid = String((params && (params.videoId ?? params.vod_id ?? params.video_id ?? params.id ?? params.ids)) || "").trim();
  await log("info", `detail 入口 vid=${vid}`);
  if (!vid) return { list: [] };
  try {
    const html = await fetchHtml(`/v5/${vid}.html`, 120);
    const cards = parseCards(html);
    const self = cards.find(c => c.href.indexOf(vid) >= 0) || cards[0];
    // 标题：详情 h1 / title
    let name = "";
    const nm = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || html.match(/<title>([\s\S]*?)<\/title>/);
    if (nm) name = clean(nm[1].replace(/黄色仓库|hsck\.pw|在线观看|免费观看/g, ""));
    if (!name && self) name = self.name;
    const pic = (self && self.pic) || (html.match(/data-original="([^"]+)"[^>]*style="display:block/) || [])[1] || "";
    const intro = clean((html.match(/class="[^"]*vod_content[^"]*"[^>]*>([\s\S]*?)<\/div>/) || [])[1] || "");
    // 尝试预解析播放地址（失败不影响详情返回）
    let sources = [];
    try {
      const { m3u8 } = await resolvePlay(vid);
      sources = [{ name: "默认线路", episodes: [{ name: "正片", playId: `${m3u8}|||${vid}` }] }];
    } catch (e) {
      await log("warn", `detail 预解析播放失败: ${e.message}`);
      sources = [{ name: "默认线路", episodes: [{ name: "正片", playId: vid }] }];
    }
    const vod = {
      vod_id: vid, vod_name: name || vid, vod_pic: pic, vod_content: intro,
      vod_remarks: (self && self.dur) || "", vod_play_sources: sources,
    };
    await log("info", `detail 返回 vid=${vid} name=${(name||"").slice(0,20)} sources=${sources.length}`);
    return { list: [vod] };
  } catch (e) {
    await log("error", `detail 失败: ${e.message}`);
    return { list: [] };
  }
}

async function play(params, context) {
  const raw = String((params && (params.playId ?? params.url ?? params.id)) || "").trim();
  const flag = String((params && params.flag) || "hsc");
  const base = await ensureHost();
  const header = { "User-Agent": UA, "Referer": `${base}/`, "Origin": base };
  await log("info", `play 入口 raw=${raw.slice(0, 100)}`);
  if (!raw) return { urls: [], flag, header, parse: 0 };
  try {
    const parts = raw.split("|||");
    let url = parts[0];
    const vid = parts[1] || (raw.match(/\/v5\/(\d+-\d+-\d+)\.html/) || [])[1] || "";
    if (/^https?:\/\//i.test(url)) {
      // 已是直链
    } else if (vid) {
      url = (await resolvePlay(vid)).m3u8;
    } else if (/^\d+-\d+-\d+$/.test(raw)) {
      url = (await resolvePlay(raw)).m3u8;
    } else {
      url = absUrl(raw, base);
    }
    const parse = /\.(m3u8|mp4)(\?|$)/i.test(url) ? 0 : 1;
    await log("info", `play 输出 parse=${parse} url=${url.slice(0, 110)}`);
    return { urls: [{ name: "正片", url }], url, flag, header, parse };
  } catch (e) {
    await log("error", `play 失败: ${e.message}`);
    return { urls: [], flag, header, parse: 0 };
  }
}

module.exports = { home, category, detail, search, play };
if (runner && typeof runner.run === "function") runner.run(module.exports);
