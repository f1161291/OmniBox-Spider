// @name 西瓜短剧
// @author 梦
// @description 西瓜短剧 xgshort.com（Vue SPA + Express API）：首页模块/分类/搜索/详情选集/播放。接口需 Bearer token + cf_clearance，支持 XGSHORT_PROXY 走代理绕 Cloudflare 地区封禁。
// @version 1.2.0
// @downloadURL https://gh-proxy.org/https://github.com/f1161291/OmniBox-Spider/raw/refs/heads/main/短剧/西瓜短剧.js
// @dependencies axios

/**
 * ============ 西瓜短剧（xgshort.com）OmniBox 采集源 ============
 * 【站点事实（2026-12-07 实抓浏览器请求确认）】
 *   - 前端 Vue SPA，后端 Express（x-powered-by: Express），全站挂在 Cloudflare 后面。
 *   - 首页模块：GET /api/home/gethomemodules?channeid=1
 *       → { code:200, msg:"success", data:{ list:[ 模块... ] } }
 *       模块 type: 0=轮播图(banners[]) 1001=搜索过滤器(filters[]) -1=广告 3=视频列表(list[], 含 total/totalPage/page/size/hasMore)
 *       视频卡片字段：id / shortId / coverUrl / title / score / playCount / url / type
 *                     / isSerial / upStatus / upCount / author / description / cidMapper / isRecommend / createdAt
 *   - 选集：GET /api/video/episodes?seriesShortId={shortId}&page=1&size=5000
 *       实测 200（浏览器带 Authorization + cf_clearance 时）；不带鉴权返回 401「登录信息无效或已过期」。
 *   - 鉴权：authorization: Bearer <JWT>；cookie: cf_clearance=...; __cf_bm=...
 *   - 【重要】Cloudflare 按出口 IP/地区拦截：本机机房 IP（colo=AMS, loc=CN）直接 403
 *       "Sorry, you have been blocked"；用户本地经代理（colo=HKG）可正常访问。
 *       所以脚本必须支持 XGSHORT_PROXY 走可用代理，否则任何请求都是 403。
 * 环境变量：
 *   XGSHORT_HOST             自定义主域（默认 https://www.xgshort.com）
 *   XGSHORT_TOKEN            Bearer JWT（不填用内置默认值）
 *   XGSHORT_COOKIE           cf_clearance 等 cookie 串（不填用内置默认值）
 *   XGSHORT_PROXY            代理，支持 http://host:port 或 socks5://host:port（强烈建议配置）
 *   XGSHORT_CHANNEL          首页频道 id，默认 1
 *   XGSHORT_SIZE             选集单页条数，默认 5000
 *   XGSHORT_UA               自定义 UA
 *   XGSHORT_FLARESOLVERR_URL 可选 FlareSolverr 地址（代理不可用时的兜底）
 * 【stdout 纪律】宿主通过 stdout 读 handler 返回的 JSON，脚本绝不向 stdout 写日志。
 */

const OmniBox = require("omnibox_sdk");
const runner = require("spider_runner");
let axios = null;
try { axios = require("axios"); } catch (_) { axios = null; }

const PREFIX = "[西瓜短剧]";
const HOST = String(process.env.XGSHORT_HOST || "https://www.xgshort.com").replace(/\/+$/, "");
const HOST_LIST = Array.from(new Set([HOST, "https://www.xgshort.com", "https://m.xgshort.com"].filter(Boolean)));

// 内置默认凭据（用户 2026-12-07 提供的有效登录态；可用环境变量覆盖）
const DEFAULT_TOKEN = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxNzk2NjA2Mjg4MDY2IiwiaWF0IjoxNzk2NjM3NTY2LCJleHAiOjE3OTcyNDIzNjZ9.TCtAB2Yh9FVz7rbN-qJTQJ8CSonnL9lcLbaCGTc5cTc";
const DEFAULT_COOKIE = "cf_clearance=CnB9lSs1VuISQoscn5bOWUAEbqmAmSt1KJNy2YjhfwHLCLpoBVjgNd5NGwIAgZvbstVr8oLYUO-MkJbvsYKP4UofeFpzPkidIbLH1TLBX_XLUg0vukR0KAPC7bWL2rDuvYy-ubK4cy2YkGaXb_pyHfvlEDarJ6PGeSkGj_nlAgU3XjCC5kKroHciOvuyTdS7jt8mSKC_dT2PYyj6CnH2zj8tCTNGv2AwjNxVWuXSyJ8YpTXXmMO9bqFYO--Bijdkv5futH1YBVNNU3ND2LnpXdGV0KdvHVMk1AnXFtmdlDzlhzrTto7Q";

const TOKEN = String(process.env.XGSHORT_TOKEN || DEFAULT_TOKEN).trim();
const COOKIE = String(process.env.XGSHORT_COOKIE || DEFAULT_COOKIE).trim();
const PROXY = String(process.env.XGSHORT_PROXY || "").trim();
const CHANNEL = String(process.env.XGSHORT_CHANNEL || "1").trim();
const EP_SIZE = Math.max(50, parseInt(process.env.XGSHORT_SIZE || "5000", 10) || 5000);
const TIMEOUT = Math.max(8000, parseInt(process.env.XGSHORT_TIMEOUT || "25000", 10) || 25000);
const UA = String(process.env.XGSHORT_UA || "").trim()
  || "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
const FLARE_URL = String(process.env.XGSHORT_FLARESOLVERR_URL || process.env.FLARESOLVERR_URL || "").trim().replace(/\/+$/, "");
const FLARE_SESSION = String(process.env.XGSHORT_FLARESOLVERR_SESSION || "xgshort").trim();
const FLARE_TIMEOUT = Math.max(10000, parseInt(process.env.XGSHORT_FLARESOLVERR_TIMEOUT || "60000", 10) || 60000);

const CLASS_LIST = [
  { type_id: "1", type_name: "短剧" },
  { type_id: "2", type_name: "电影" },
  { type_id: "3", type_name: "电视剧" },
  { type_id: "4", type_name: "动漫" },
];

module.exports = { home, category, detail, search, play };
runner.run(module.exports);

/* ---------------- 基础工具 ---------------- */

function text(v) { return String(v == null ? "" : v).trim(); }
function log(level, msg) {
  const line = `${PREFIX} ${msg}`;
  try {
    const p = OmniBox.log(level, line);
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch (_) {
    try { process.stderr.write(`${line}\n`); } catch (_) {}
  }
}

function bodyText(res) {
  const b = res && typeof res === "object" && "body" in res ? res.body : res;
  if (Buffer.isBuffer(b) || b instanceof Uint8Array) return b.toString("utf8");
  if (b && typeof b === "object") { try { return JSON.stringify(b); } catch (_) { return ""; } }
  return String(b || "");
}

function isBlocked(status, body) {
  if (status === 403 || status === 429 || status === 503) return true;
  return /Attention Required!|Sorry, you have been blocked|Just a moment|cf-chl-|cf_chl_|Enable JavaScript and cookies/i.test(String(body || ""));
}

function absUrl(u, base) {
  const s = text(u);
  if (!s) return "";
  if (/^https?:\/\//i.test(s)) return s;
  if (/^\/\//.test(s)) return `https:${s}`;
  try { return new URL(s, base || `${HOST}/`).href; } catch (_) { return ""; }
}

/** 解析代理串，供 axios 使用；socks5 交给 axios 的 socks 代理（需 axios 支持） */
function parseProxy(raw) {
  const s = text(raw);
  if (!s) return null;
  try {
    const u = new URL(/^[a-z0-9+.-]+:\/\//i.test(s) ? s : `http://${s}`);
    return {
      protocol: u.protocol.replace(":", ""),
      host: u.hostname,
      port: Number(u.port) || (u.protocol === "socks5:" || u.protocol === "socks4:" ? 1080 : 8080),
      auth: u.username ? { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) } : undefined,
    };
  } catch (_) { return null; }
}
const PROXY_CONF = parseProxy(PROXY);

function buildHeaders(extra) {
  const h = {
    "User-Agent": UA,
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    Referer: `${HOST}/`,
    Origin: HOST,
    "sec-ch-ua": '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
    "sec-ch-ua-mobile": "?0",
    "sec-ch-ua-platform": '"Windows"',
    "Sec-Fetch-Dest": "empty",
    "Sec-Fetch-Mode": "cors",
    "Sec-Fetch-Site": "same-origin",
    DNT: "1",
    Priority: "u=1, i",
  };
  if (TOKEN) h.Authorization = /^Bearer\s/i.test(TOKEN) ? TOKEN : `Bearer ${TOKEN}`;
  if (COOKIE) h.Cookie = COOKIE;
  return Object.assign(h, extra || {});
}

/* ---------------- 请求层 ---------------- */

/** axios 直连/走代理请求 */
async function axiosGet(url) {
  if (!axios) throw new Error("axios 不可用");
  const cfg = {
    url,
    method: "GET",
    headers: buildHeaders(),
    timeout: TIMEOUT,
    validateStatus: () => true,
    responseType: "text",
    transformResponse: [(d) => d],
    maxRedirects: 5,
    decompress: true,
  };
  if (PROXY_CONF) {
    if (PROXY_CONF.protocol === "socks5" || PROXY_CONF.protocol === "socks5h") {
      // axios 需 socks-proxy-agent 才支持 socks；缺依赖时退化为 http 代理写法
      try {
        const SocksProxyAgent = require("socks-proxy-agent");
        cfg.httpsAgent = new SocksProxyAgent(`socks5://${PROXY_CONF.host}:${PROXY_CONF.port}`);
        cfg.proxy = false;
      } catch (_) {
        cfg.proxy = { host: PROXY_CONF.host, port: PROXY_CONF.port, protocol: "http" };
      }
    } else {
      cfg.proxy = { host: PROXY_CONF.host, port: PROXY_CONF.port, protocol: PROXY_CONF.protocol === "https" ? "https" : "http" };
    }
  }
  const res = await axios(cfg);
  return { statusCode: Number(res.status) || 0, body: text(res.data) };
}

/** 宿主 SDK 请求（无 axios 或代理不可用时兜底） */
async function sdkGet(url) {
  if (typeof OmniBox.request !== "function") throw new Error("OmniBox.request 不可用");
  const res = await OmniBox.request(url, { method: "GET", headers: buildHeaders(), timeout: TIMEOUT });
  return { statusCode: Number(res && res.statusCode) || 0, body: bodyText(res) };
}

/** FlareSolverr 兜底 */
async function flareGet(url) {
  if (!FLARE_URL || !axios) throw new Error("未配置 FlareSolverr");
  const res = await axios.post(FLARE_URL, { cmd: "request.get", url, maxTimeout: FLARE_TIMEOUT, session: FLARE_SESSION }, { timeout: FLARE_TIMEOUT + 5000 });
  const d = res && res.data;
  if (!d || d.status !== "ok" || !d.solution) throw new Error(`FlareSolverr ${d && d.status} ${text(d && d.message)}`);
  return { statusCode: 200, body: text(d.solution.response) };
}

/** 打印出口 IP/colo，用于判断是否被 CF 按地区拦截 */
async function logTrace() {
  try {
    const r = await sdkGet(`${HOST}/cdn-cgi/trace`);
    if (r.statusCode === 200 && r.body) {
      const pick = (k) => (String(r.body).match(new RegExp(`^${k}=(.*)$`, "m")) || [])[1] || "";
      await log("info", `[trace] ip=${pick("ip")} loc=${pick("loc")} colo=${pick("colo")} warp=${pick("warp")}`);
    }
  } catch (_) {}
}

/** 统一 GET：按 直连/代理 → 宿主SDK → FlareSolverr 顺序尝试 */
async function apiGet(path) {
  const p = path.startsWith("/") ? path : `/${path}`;
  let lastErr = null;
  for (const host of HOST_LIST) {
    const url = `${host}${p}`;
    await log("info", `[request] ${url}${PROXY_CONF ? ` via ${PROXY_CONF.protocol}://${PROXY_CONF.host}:${PROXY_CONF.port}` : ""}`);
    for (const fn of [axiosGet, sdkGet, flareGet]) {
      try {
        const r = await fn(url);
        if (r.statusCode === 200 && r.body && !isBlocked(r.statusCode, r.body)) return r.body;
        if (isBlocked(r.statusCode, r.body)) {
          lastErr = new Error(`CF blocked status=${r.statusCode}`);
          await log("warn", `[request] ${fn.name} CF 拦截 status=${r.statusCode}`);
          continue;
        }
        if (r.statusCode === 401 || /登录信息无效或已过期/.test(r.body)) {
          lastErr = new Error("401 登录态失效");
          await log("warn", `[request] ${fn.name} 401 登录信息无效或已过期（请更新 XGSHORT_TOKEN / XGSHORT_COOKIE）`);
          continue;
        }
        lastErr = new Error(`HTTP ${r.statusCode}`);
        await log("warn", `[request] ${fn.name} HTTP ${r.statusCode} len=${r.body.length}`);
      } catch (e) {
        lastErr = e;
        await log("warn", `[request] ${fn.name} 异常: ${(e && e.message) || e}`);
      }
    }
  }
  await logTrace();
  throw lastErr || new Error(`请求失败 ${p}`);
}

function parseJson(body, url) {
  const s = String(body || "").replace(/^\uFEFF/, "").trim();
  try { return JSON.parse(s); } catch (_) {}
  const m = s.match(/(\{[\s\S]*\}|\[[\s\S]*\])/);
  if (m) { try { return JSON.parse(m[1]); } catch (_) {} }
  throw new Error(`非 JSON @ ${url}: ${s.slice(0, 120)}`);
}

async function getJson(path) {
  const body = await apiGet(path);
  return parseJson(body, path);
}

/* ---------------- 解析工具 ---------------- */

function pick(obj, keys) {
  for (const k of keys) {
    const v = obj && obj[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return null;
}

function firstArray(...vals) {
  for (const v of vals) if (Array.isArray(v) && v.length) return v;
  return [];
}

/** 视频卡片 → OmniBox VodItem（字段名按实抓 JSON 精确映射） */
function mapVod(it) {
  const o = it || {};
  const shortId = text(pick(o, ["shortId", "url", "seriesShortId", "seriesId", "id"]));
  const name = text(pick(o, ["title", "name", "seriesName"]));
  const cover = absUrl(pick(o, ["coverUrl", "cover", "image", "poster", "pic"]));
  const remarks = [text(o.upStatus), o.upCount ? `更新至${o.upCount}集` : "", o.score ? `${o.score}分` : "", o.playCount ? `${o.playCount}播放` : ""]
    .filter(Boolean).join(" · ");
  return {
    vod_id: shortId,
    vod_name: name,
    vod_pic: cover,
    vod_remarks: remarks,
    vod_content: text(o.description),
    vod_year: text(o.createdAt).slice(0, 4),
    vod_area: "中国",
    type_id: text(o.cidMapper) || CHANNEL,
    type_name: text(o.type) || "短剧",
  };
}

/** 从模块响应里抽视频列表 */
function extractModules(obj) {
  const data = obj && obj.data !== undefined ? obj.data : obj;
  return firstArray(data && data.list, data && data.modules, Array.isArray(data) ? data : []);
}

function moduleVideos(modules) {
  const out = [];
  const seen = new Set();
  for (const m of modules) {
    if (!m || typeof m !== "object") continue;
    const arr = firstArray(m.list, m.videos, m.items, m.seriesList);
    for (const it of arr) {
      const v = mapVod(it);
      if (!v.vod_id || !v.vod_name || seen.has(v.vod_id)) continue;
      seen.add(v.vod_id);
      out.push(v);
    }
  }
  return out;
}

function modulePaging(modules) {
  let page = 1, pagecount = 1, hasMore = false;
  for (const m of modules) {
    if (!m || typeof m !== "object") continue;
    if (m.page != null) page = Number(m.page) || page;
    if (m.totalPage != null) pagecount = Number(m.totalPage) || pagecount;
    if (m.hasMore === true) hasMore = true;
  }
  return { page, pagecount, hasMore };
}

/* ---------------- 五个 handler ---------------- */

async function home() {
  try {
    const obj = await getJson(`/api/home/gethomemodules?channeid=${encodeURIComponent(CHANNEL)}`);
    const modules = extractModules(obj);
    const list = moduleVideos(modules);
    // 动态分类：取轮播图/模块里出现过的 type，保持内置兜底
    const classes = CLASS_LIST.slice();
    await log("info", `home modules=${modules.length} list=${list.length} channel=${CHANNEL}`);
    return { class: classes, list };
  } catch (e) {
    await log("error", `home ${(e && e.message) || e}`);
    return { class: CLASS_LIST.slice(), list: [] };
  }
}

async function category(params) {
  const p = params || {};
  const tid = text(p.categoryId || p.type_id || CHANNEL) || CHANNEL;
  const page = Math.max(1, parseInt(p.page || 1, 10) || 1);
  try {
    const qs = `channeid=${encodeURIComponent(tid)}&page=${page}`;
    const obj = await getJson(`/api/home/gethomemodules?${qs}`);
    const modules = extractModules(obj);
    const list = moduleVideos(modules);
    const pg = modulePaging(modules);
    await log("info", `category tid=${tid} page=${page} list=${list.length} pagecount=${pg.pagecount}`);
    return {
      page,
      pagecount: pg.pagecount || page + (pg.hasMore ? 1 : 0),
      total: list.length,
      limit: list.length,
      list,
    };
  } catch (e) {
    await log("error", `category ${(e && e.message) || e}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

/** 选集接口：/api/video/episodes?seriesShortId=X&page=1&size=5000（实抓确认） */
function mapEpisodes(obj) {
  const data = obj && obj.data !== undefined ? obj.data : obj;
  const arr = firstArray(
    data && data.list,
    data && data.episodes,
    data && data.episodeList,
    data && data.videoList,
    data && data.videos,
    Array.isArray(data) ? data : []
  );
  return arr.map((ep, i) => {
    const e = ep || {};
    const url = text(pick(e, ["playUrl", "videoUrl", "url", "m3u8", "mp4", "downloadUrl", "src", "video_url", "play_url"]));
    const name = text(pick(e, ["title", "name", "episodeTitle", "episodeName"])) || `第${i + 1}集`;
    return { name, url: absUrl(url) || url };
  }).filter((x) => x.url);
}

async function detail(params) {
  const p = (typeof params === "string") ? { videoId: params } : (params || {});
  const id = text(p.videoId || p.vod_id || p.id);
  if (!id) return { list: [] };
  try {
    const obj = await getJson(`/api/video/episodes?seriesShortId=${encodeURIComponent(id)}&page=1&size=${EP_SIZE}`);
    const data = obj && obj.data !== undefined ? obj.data : obj;
    const meta = (data && (data.series || data.seriesInfo || data.info)) || data || {};
    const eps = mapEpisodes(obj);
    const title = text(pick(meta, ["title", "name", "seriesName"])) || `西瓜短剧 ${id}`;
    const pic = absUrl(pick(meta, ["coverUrl", "cover", "image", "poster"]));
    const sources = eps.length
      ? [{ name: "西瓜短剧", episodes: eps.map((e) => ({ name: e.name, playId: e.url })) }]
      : [];
    await log("info", `detail id=${id} title=${title.slice(0, 30)} episodes=${eps.length}`);
    return {
      list: [{
        vod_id: id,
        vod_name: title,
        vod_pic: pic,
        vod_content: text(pick(meta, ["description", "desc", "intro"])),
        vod_remarks: eps.length ? `共${eps.length}集` : "",
        vod_play_sources: sources,
        vod_play_from: sources.length ? "西瓜短剧" : "",
        vod_play_url: eps.length ? eps.map((e) => `${e.name}$${e.url}`).join("#") : "",
      }],
    };
  } catch (e) {
    await log("error", `detail ${(e && e.message) || e}`);
    return { list: [] };
  }
}

async function search(params) {
  const p = params || {};
  const kw = text(p.keyword || p.wd || p.key || p.q);
  const page = Math.max(1, parseInt(p.page || 1, 10) || 1);
  if (!kw) return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  const q = encodeURIComponent(kw);
  // 站点搜索接口路径未公开，按常见写法轮询；全失败则退化为首页列表本地过滤
  const paths = [
    `/api/search/search?keyword=${q}&page=${page}`,
    `/api/search?keyword=${q}&page=${page}`,
    `/api/home/search?keyword=${q}&page=${page}`,
    `/api/video/search?keyword=${q}&page=${page}`,
    `/api/search/result?keyword=${q}&page=${page}`,
  ];
  for (const path of paths) {
    try {
      const obj = await getJson(path);
      const modules = extractModules(obj);
      let list = moduleVideos(modules);
      if (!list.length) {
        const data = obj && obj.data !== undefined ? obj.data : obj;
        const arr = firstArray(data && data.list, data && data.records, data && data.items, Array.isArray(data) ? data : []);
        list = arr.map(mapVod).filter((v) => v.vod_id && v.vod_name);
      }
      if (list.length) {
        const pg = modulePaging(modules);
        await log("info", `search kw=${kw} page=${page} list=${list.length} via ${path.split("?")[0]}`);
        return { page, pagecount: pg.pagecount || page, total: list.length, limit: list.length, list };
      }
    } catch (_) {}
  }
  // 兜底：拉首页全量做本地关键词过滤
  try {
    const obj = await getJson(`/api/home/gethomemodules?channeid=${encodeURIComponent(CHANNEL)}`);
    const all = moduleVideos(extractModules(obj));
    const hit = all.filter((v) => v.vod_name.includes(kw));
    await log("info", `search kw=${kw} 本地过滤 ${hit.length}/${all.length}`);
    return { page, pagecount: 1, total: hit.length, limit: hit.length, list: hit };
  } catch (e) {
    await log("error", `search ${(e && e.message) || e}`);
    return { page, pagecount: 0, total: 0, limit: 0, list: [] };
  }
}

async function play(params) {
  const p = (typeof params === "string") ? { playId: params } : (params || {});
  const pid = text(p.playId || p.url || p.id);
  if (!pid) return { urls: [], flag: "西瓜短剧", header: {}, parse: 0 };
  // playId 已是媒体直链
  if (/^https?:\/\//i.test(pid)) {
    await log("info", `play 直链 ${pid.slice(0, 90)}`);
    return {
      urls: [{ name: "西瓜短剧", url: pid }],
      flag: "西瓜短剧",
      header: { "User-Agent": UA, Referer: `${HOST}/` },
      parse: 0,
    };
  }
  // playId 是剧集 shortId：现取选集拿第一集
  try {
    const obj = await getJson(`/api/video/episodes?seriesShortId=${encodeURIComponent(pid)}&page=1&size=${EP_SIZE}`);
    const eps = mapEpisodes(obj);
    if (eps.length) {
      await log("info", `play series=${pid} 取首集 ${eps[0].url.slice(0, 90)}`);
      return {
        urls: eps.map((e) => ({ name: e.name, url: e.url })),
        flag: "西瓜短剧",
        header: { "User-Agent": UA, Referer: `${HOST}/` },
        parse: 0,
      };
    }
  } catch (e) {
    await log("error", `play ${(e && e.message) || e}`);
  }
  return { urls: [], flag: "西瓜短剧", header: {}, parse: 0 };
}
